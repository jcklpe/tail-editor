// Undo operations and the editor's local apply are checked against the real store: each edit is applied with the CLI, then its undo and redo must restore the exact earlier file contents.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Graph, Op } from '../src/graph';
import { applyLocal } from '../src/graph';
import { restoreOps } from '../src/history';

const root = path.resolve(import.meta.dirname, '../..');
const dir = mkdtempSync(path.join(tmpdir(), 'tailless-history-'));
const file = path.join(dir, 'doc.json');
copyFileSync(path.join(root, 'fixtures/design-system-operations-at-uscis.json'), file);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const cli = (args: string[], input?: string) =>
  execFileSync('cargo', ['run', '-q', '-p', 'tailless-cli', '--', ...args], { cwd: root, input, encoding: 'utf8' });
const read = (): Graph => JSON.parse(cli(['read', file])).graph;
const apply = (ops: Op[]) => cli(['apply', file, '-'], JSON.stringify(ops));

function checkUndoRedo(edit: (graph: Graph) => Op[]) {
  const before = read();
  const ops = edit(before);
  const sent = JSON.stringify(ops);
  const local = applyLocal(before, ops);
  expect(JSON.stringify(ops)).toBe(sent);
  apply(ops);
  const after = read();
  expect(after).not.toEqual(before);
  // The editor's local preview of the same operations matches what the store saved.
  expect(local).toEqual(after);
  apply(restoreOps(after, before));
  expect(read()).toEqual(before);
  apply(restoreOps(before, after));
  expect(read()).toEqual(after);
}

const first = (graph: Graph, test: (node: Graph['nodes'][string]) => boolean) => Object.values(graph.nodes).find(test)!.id;

describe('restoreOps', { timeout: 120_000 }, () => {
  it('undoes text changes', () =>
    checkUndoRedo((g) => [{ op: 'setInline', node: first(g, (n) => n.type === 'paragraph'), inline: [{ text: 'Changed' }] }]));

  it('undoes deleting a container with its subtree', () =>
    checkUndoRedo((g) => [{ op: 'delete', node: first(g, (n) => n.type === 'group' && (n.children?.length ?? 0) > 2) }]));

  it('undoes moves across parents', () =>
    checkUndoRedo((g) => [{ op: 'move', node: first(g, (n) => n.type === 'paragraph' && !!n.parent), parent: null, index: 0 }]));

  it('undoes type changes', () =>
    checkUndoRedo((g) => {
      const id = first(g, (n) => n.type === 'heading');
      return [
        { op: 'setType', node: id, type: 'paragraph' },
        { op: 'setFields', node: id, fields: { level: null } },
      ];
    }));

  it('undoes metadata changes', () => checkUndoRedo(() => [{ op: 'setDoc', fields: { title: 'Another title' } }]));

  it('undoes adding an image with a new asset', () =>
    checkUndoRedo(() => [
      { op: 'setAsset', id: 'asset-new', asset: { src: 'https://example.org/a.png', alt: '' } },
      { op: 'insert', node: { id: 'image-new', type: 'image', asset: 'asset-new' }, parent: null, index: 2 },
    ]));

  it('undoes wrapping a paragraph in a new list', () =>
    checkUndoRedo((g) => {
      const id = g.doc.children.find((child) => g.nodes[child]!.type === 'paragraph')!;
      return [
        { op: 'insert', node: { id: 'list-wrap', type: 'list', children: [] }, parent: null, index: 0 },
        { op: 'move', node: id, parent: 'list-wrap', index: 0 },
        { op: 'setType', node: id, type: 'listItem' },
      ];
    }));

  it('undoes inserting a list with an item', () =>
    checkUndoRedo(() => [
      { op: 'insert', node: { id: 'list-new', type: 'list', children: [] }, parent: null, index: 1 },
      { op: 'insert', node: { id: 'listItem-new', type: 'listItem', inline: [{ text: 'Item' }] }, parent: 'list-new', index: 0 },
    ]));
});
