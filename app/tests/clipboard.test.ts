// Block ranges and pasting copied blocks. Paste operations are applied with the real store, so a paste that would leave the document invalid fails here as it would in the editor.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, fixturesDir } from './cli';
import { crossBlockFragmentOf, fragmentOf, parseFragment, pasteOps, toHtml, toMarkdown } from '../src/clipboard';
import type { Graph, Op } from '../src/graph';
import { applyLocal, plainText } from '../src/graph';
import { blockRange, orderedTextRange, replaceCrossBlockTextOps, stepHead } from '../src/selection';

const dir = mkdtempSync(path.join(tmpdir(), 'tailless-clipboard-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function copyOf(fixture: string) {
  const file = path.join(dir, `${fixture}-${Math.random().toString(16).slice(2)}.json`);
  copyFileSync(path.join(fixturesDir, `${fixture}.json`), file);
  return file;
}
const read = (file: string): Graph => JSON.parse(cli(['read', file])).graph;
const apply = (file: string, ops: Op[]) => cli(['apply', file, '-'], JSON.stringify(ops));

const USCIS = 'design-system-operations-at-uscis';
const nodeOf = (graph: Graph, test: (node: Graph['nodes'][string]) => boolean) => Object.values(graph.nodes).find(test)!;

describe('blockRange', () => {
  const graph = read(copyOf(USCIS));
  const top = graph.doc.children;

  it('selects the siblings between two top-level blocks, in either direction', () => {
    expect(blockRange(graph, top[1]!, top[3]!)).toEqual(top.slice(1, 4));
    expect(blockRange(graph, top[3]!, top[1]!)).toEqual(top.slice(1, 4));
  });

  it('widens a nested end to the block that contains it', () => {
    const nested = nodeOf(graph, (n) => !!n.parent && !graph.nodes[n.parent]!.parent);
    const outer = nested.parent!;
    const other = top[top.indexOf(outer) + 1]!;
    expect(blockRange(graph, nested.id, other)).toEqual([outer, other]);
  });

  it('steps the free end of a range', () => {
    expect(stepHead(graph, top.slice(1, 3), top[1]!, 1)).toBe(top[3]);
    expect(stepHead(graph, top.slice(1, 3), top[2]!, -1)).toBe(top[0]);
  });
});

describe('pasting copied blocks', { timeout: 120_000 }, () => {
  it('pastes a copy with new IDs into the same document', () => {
    const file = copyOf(USCIS);
    const before = read(file);
    const blocks = before.doc.children.slice(0, 4);
    const fragment = parseFragment(JSON.stringify(fragmentOf(before, blocks)))!;
    const { ops, roots } = pasteOps(before, fragment, null, 4);
    apply(file, ops);
    const after = read(file);
    expect(after.doc.children.slice(4, 8)).toEqual(roots);
    expect(roots.some((id) => blocks.includes(id))).toBe(false);
    expect(roots.map((id) => after.nodes[id]!.type)).toEqual(blocks.map((id) => before.nodes[id]!.type));
    expect(applyLocal(before, ops)).toEqual(after);
  });

  it('pastes images and lists into another document, bringing their assets', () => {
    const source = read(copyOf(USCIS));
    const image = nodeOf(source, (n) => n.type === 'image' && !n.parent);
    const list = nodeOf(source, (n) => n.type === 'list' && !n.parent);
    const fragment = fragmentOf(source, [image.id, list.id]);
    expect(Object.keys(fragment.assets)).toContain(image.asset);
    const file = copyOf('design-operations-at-travis-county');
    const target = read(file);
    const { ops } = pasteOps(target, fragment, null, 0);
    apply(file, ops);
    const after = read(file);
    const pasted = after.nodes[after.doc.children[0]!]!;
    expect(after.assets[pasted.asset as string]?.src).toBe(source.assets[image.asset as string]!.src);
    expect(after.nodes[after.doc.children[1]!]!.children).toHaveLength(list.children!.length);
  });

  it('turns footnote references into their labels when the notes do not come along', () => {
    const source = read(copyOf('building-enzo-ff87e5fd67f1'));
    const withRef = nodeOf(source, (n) => (n.inline ?? []).some((span) => span.type === 'footnoteRef'));
    const ref = withRef.inline!.find((span) => span.type === 'footnoteRef') as { note: string; label: string };
    const file = copyOf('design-principles-for-enzo-a4f9af10cd03');
    const target = read(file);
    const notes = Object.values(target.nodes).flatMap((n) => ((n.notes as { id: string }[] | undefined) ?? []).map((note) => note.id));
    expect(notes.length).toBeGreaterThan(0);
    expect(notes).not.toContain(ref.note);
    const { ops, roots } = pasteOps(target, fragmentOf(source, [withRef.id]), null, 0);
    apply(file, ops);
    const pasted = read(file).nodes[roots[0]!]!;
    expect((pasted.inline ?? []).some((span) => span.type === 'footnoteRef')).toBe(false);
    expect(JSON.stringify(pasted.inline)).toContain(ref.label);
  });

  it('keeps footnote references when pasting within the same document', () => {
    const file = copyOf('building-enzo-ff87e5fd67f1');
    const graph = read(file);
    const withRef = nodeOf(graph, (n) => (n.inline ?? []).some((span) => span.type === 'footnoteRef'));
    const { ops, roots } = pasteOps(graph, fragmentOf(graph, [withRef.id]), null, 0);
    apply(file, ops);
    expect((read(file).nodes[roots[0]!]!.inline ?? []).some((span) => span.type === 'footnoteRef')).toBe(true);
  });
});

describe('copy formats', () => {
  const graph = read(copyOf(USCIS));
  it('writes Markdown and HTML that keep headings and lists', () => {
    const heading = nodeOf(graph, (n) => n.type === 'heading' && !n.parent);
    const list = nodeOf(graph, (n) => n.type === 'list' && !n.parent);
    const fragment = fragmentOf(graph, [heading.id, list.id]);
    const markdown = toMarkdown(fragment);
    expect(markdown.startsWith('#')).toBe(true);
    expect(markdown).toMatch(/\n(- |1\. )/);
    const html = toHtml(fragment);
    expect(html).toMatch(/^<h\d>/);
    expect(html).toMatch(/<(ul|ol)><li>/);
  });
});

describe('cross-block partial text selection', { timeout: 120_000 }, () => {
  it('orders backwards selections and collects complete blocks strictly between ends', () => {
    const graph = read(copyOf(USCIS));
    const ordered = orderedTextRange(graph, {
      anchor: { id: graph.doc.children[3]!, pos: 5 },
      head: { id: graph.doc.children[0]!, pos: 3 },
    });
    expect(ordered).not.toBeNull();
    expect(ordered!.start.id).toBe(graph.doc.children[0]);
    expect(ordered!.end.id).toBe(graph.doc.children[3]);
    expect(ordered!.betweenRoots).toEqual(graph.doc.children.slice(1, 3));
  });

  it('copies partial start/end text plus whole intermediate blocks', () => {
    const graph = read(copyOf(USCIS));
    const p1 = graph.doc.children.find((id) => graph.nodes[id]!.type === 'paragraph')!;
    const idx = graph.doc.children.indexOf(p1);
    const p2 = graph.doc.children.slice(idx + 1).find((id) => graph.nodes[id]!.type === 'paragraph')!;
    const t1 = plainText(graph.nodes[p1]!.inline);
    const t2 = plainText(graph.nodes[p2]!.inline);
    const fragment = crossBlockFragmentOf(graph, {
      anchor: { id: p1, pos: 4 },
      head: { id: p2, pos: Math.min(6, t2.length) },
    })!;
    expect(plainText(fragment.nodes[p1]!.inline)).toBe(t1.slice(4));
    expect(plainText(fragment.nodes[p2]!.inline)).toBe(t2.slice(0, Math.min(6, t2.length)));
    expect(fragment.roots.length).toBeGreaterThanOrEqual(2);
  });

  it('replaces selected text across blocks, joins ends, and validates in the real store', () => {
    const file = copyOf(USCIS);
    const before = read(file);
    const p1 = before.doc.children.find((id) => before.nodes[id]!.type === 'paragraph')!;
    const p1Idx = before.doc.children.indexOf(p1);
    const p2 = before.doc.children.slice(p1Idx + 2).find((id) => before.nodes[id]!.type === 'paragraph')!;
    const t1 = plainText(before.nodes[p1]!.inline);
    const t2 = plainText(before.nodes[p2]!.inline);
    const plan = replaceCrossBlockTextOps(
      before,
      { anchor: { id: p1, pos: 3 }, head: { id: p2, pos: 5 } },
      [{ text: 'X' }],
    )!;
    apply(file, plan.ops);
    const after = read(file);
    expect(applyLocal(before, plan.ops)).toEqual(after);
    expect(plainText(after.nodes[p1]!.inline)).toBe(t1.slice(0, 3) + 'X' + t2.slice(5));
    expect(after.nodes[p2]).toBeUndefined();
    expect(plan.cursorPos).toBe(4);
  });

  it('prunes an emptied list when cross-block delete consumes its only item', () => {
    const file = copyOf(USCIS);
    const before = read(file);
    const list = nodeOf(before, (n) => n.type === 'list' && !n.parent);
    const firstP = before.doc.children.find((id) => before.nodes[id]!.type === 'paragraph')!;
    const items = list.children!;
    const ops: Op[] = items.slice(1).map((node) => ({ op: 'delete', node }));
    apply(file, ops);
    const oneItemGraph = read(file);
    const plan = replaceCrossBlockTextOps(oneItemGraph, {
      anchor: { id: firstP, pos: 2 },
      head: { id: items[0]!, pos: 3 },
    })!;
    apply(file, plan.ops);
    const after = read(file);
    expect(after.nodes[list.id]).toBeUndefined();
    expect(applyLocal(oneItemGraph, plan.ops)).toEqual(after);
  });
});
