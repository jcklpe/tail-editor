// Tests for block conversions (blocks.ts) and rich external paste (paste.ts) against the real tailless store CLI.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, fixturesDir } from './cli';
import { turnInto, type BlockKind } from '../src/blocks';
import { pasteOps } from '../src/clipboard';
import { applyLocal, type Graph, type Op } from '../src/graph';
import { parseMarkdownFragment, parseHtmlFragment } from '../src/paste';

const dir = mkdtempSync(path.join(tmpdir(), 'tailless-blocks-paste-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function freshDoc() {
  const file = path.join(dir, `doc-${Math.random().toString(16).slice(2)}.json`);
  copyFileSync(path.join(fixturesDir, 'skonk-works-e879e84fec25.json'), file);
  return file;
}
const read = (file: string): Graph => JSON.parse(cli(['read', file])).graph;
const apply = (file: string, ops: Op[]) => cli(['apply', file, '-'], JSON.stringify(ops));

describe('turnInto all block kinds', { timeout: 120_000 }, () => {
  const kinds: BlockKind[] = [
    'heading1',
    'heading4',
    'heading6',
    'pullquote',
    'code',
    'gallery',
    'group',
    'repeater',
    'collection',
    'video',
    'audio',
    'file',
    'table',
    'details',
    'accordion',
    'embed',
    'footnotes',
  ];

  for (const kind of kinds) {
    it(`converts/inserts ${kind} and validates in the real store`, () => {
      const file = freshDoc();
      const before = read(file);
      const p = before.doc.children.find((id) => before.nodes[id]!.type === 'paragraph')!;
      const conv = turnInto(before, p, kind, [], kind === 'code' ? { language: 'ts' } : undefined);
      expect(conv).toBeDefined();
      apply(file, conv!.ops);
      const after = read(file);
      expect(applyLocal(before, conv!.ops)).toEqual(after);
    });
  }

  it('unwraps quoted paragraph and empty code block back into plain paragraph', () => {
    const file = freshDoc();
    const before = read(file);
    const p = before.doc.children.find((id) => before.nodes[id]!.type === 'paragraph')!;

    const quoteConv = turnInto(before, p, 'quote', [{ text: 'Quoted' }])!;
    apply(file, quoteConv.ops);
    const quoted = read(file);
    const unwrapQuote = turnInto(quoted, p, 'paragraph', [{ text: 'Quoted' }])!;
    apply(file, unwrapQuote.ops);
    expect(read(file).nodes[p]!.parent).toBeUndefined();

    const codeConv = turnInto(read(file), p, 'code', [], { language: 'enzo' })!;
    apply(file, codeConv.ops);
    const coded = read(file);
    expect(coded.nodes[codeConv.select!]!.language).toBe('enzo');
    const unwrapCode = turnInto(coded, codeConv.select!, 'paragraph', [])!;
    apply(file, unwrapCode.ops);
    const finalDoc = read(file);
    expect(finalDoc.nodes[codeConv.select!]!.type).toBe('paragraph');
    expect(finalDoc.nodes[codeConv.select!]!.language).toBeUndefined();
  });
});

describe('rich paste parsing', { timeout: 120_000 }, () => {
  it('parses Markdown blocks and inline marks into valid store ops', () => {
    const md = [
      '# Section Title',
      '',
      'Intro with **bold**, *italic*, `code`, and [a link](https://example.org).',
      '',
      '- First item',
      '- Second item',
      '',
      '> Quoted line',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '---',
    ].join('\n');
    const fragment = parseMarkdownFragment(md)!;
    expect(fragment).not.toBeNull();
    expect(fragment.roots.length).toBe(6);

    const file = freshDoc();
    const before = read(file);
    const { ops, roots } = pasteOps(before, fragment, null, 0);
    apply(file, ops);
    const after = read(file);
    expect(after.doc.children.slice(0, roots.length)).toEqual(roots);
    expect(after.nodes[roots[0]!]!.type).toBe('heading');
    expect(after.nodes[roots[2]!]!.type).toBe('list');
    expect(after.nodes[roots[3]!]!.type).toBe('quote');
    expect(after.nodes[roots[4]!]!.type).toBe('code');
    expect(after.nodes[roots[5]!]!.type).toBe('separator');
  });

  it('parses multi-block HTML into valid store ops', () => {
    const html = '<h2>Subhead</h2><p>Hello <strong>world</strong> and <code>x</code></p><ul><li>One</li><li>Two</li></ul>';
    const fragment = parseHtmlFragment(html)!;
    expect(fragment).not.toBeNull();
    const file = freshDoc();
    const before = read(file);
    const { ops, roots } = pasteOps(before, fragment, null, 0);
    apply(file, ops);
    const after = read(file);
    expect(after.nodes[roots[0]!]!.type).toBe('heading');
    expect(after.nodes[roots[1]!]!.type).toBe('paragraph');
    expect(after.nodes[roots[2]!]!.type).toBe('list');
  });
});
