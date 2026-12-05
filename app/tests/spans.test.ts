import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Graph, Span } from '../src/graph';
import { docToSpans, sameSpans, spansToDoc } from '../src/spans';

const fixtureDir = path.resolve(import.meta.dirname, '../../fixtures');
const graphs: Graph[] = readdirSync(fixtureDir)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(path.join(fixtureDir, name), 'utf8')));

function allSpanLists(graph: Graph): Span[][] {
  const lists: Span[][] = [];
  for (const node of Object.values(graph.nodes)) {
    for (const field of ['inline', 'caption', 'citation']) {
      const value = node[field];
      if (Array.isArray(value)) lists.push(value as Span[]);
    }
  }
  return lists;
}

describe('spans ⇄ ProseMirror', () => {
  it('round-trips every span list in the fixtures without losing text, marks or inline nodes', () => {
    let count = 0;
    for (const graph of graphs) {
      for (const spans of allSpanLists(graph)) {
        const back = docToSpans(spansToDoc(spans, graph.assets));
        expect(sameSpans(back, spans)).toBe(true);
        expect(back.map((s) => ('text' in s ? s.text : '')).join('')).toBe(spans.map((s) => ('text' in s ? s.text : '')).join(''));
        count++;
      }
    }
    expect(count).toBeGreaterThan(1000);
  });

  it('keeps links, marks, footnote references and line breaks', () => {
    const spans: Span[] = [
      { text: 'Bold link', marks: ['strong'], href: 'https://example.org' },
      { text: ' plain\nsecond line ' },
      { type: 'footnoteRef', note: 'n1', label: '1' },
      { text: 'marked', marks: ['highlight:hot', 'em'] },
    ];
    const back = docToSpans(spansToDoc(spans));
    expect(back[0]).toEqual({ text: 'Bold link', marks: ['strong'], href: 'https://example.org' });
    expect(back[1]).toEqual({ text: ' plain\nsecond line ' });
    expect(back[2]).toEqual({ type: 'footnoteRef', note: 'n1', label: '1' });
    expect(sameSpans(back, spans)).toBe(true);
  });
});
