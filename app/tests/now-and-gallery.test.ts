// Unit tests for structured About `nowBlocks` / `nowContent` conversions and unified gallery helpers.
import { describe, expect, it } from 'vitest';
import { buildNowFields, readNowParagraphs } from '../src/now';
import { turnInto } from '../src/blocks';
import type { Graph } from '../src/graph';

describe('now blocks conversion', () => {
  it('parses legacy WP/Vue HTML paragraphs cleanly into Markdown paragraphs and back', () => {
    const legacy = {
      nowContent:
        '<p class="" data-v-fabb861f="">Updated June 2026 from Austin.</p>\n<p class="">Read <a href="https://nownownow.com/about" data-type="link">Derek’s /now idea</a>.</p>',
    };
    const paras = readNowParagraphs(legacy);
    expect(paras).toEqual([
      'Updated June 2026 from Austin.',
      'Read [Derek’s /now idea](https://nownownow.com/about).',
    ]);

    const rebuilt = buildNowFields(paras);
    expect(rebuilt.nowBlocks).toEqual([
      { type: 'paragraph', inline: [{ text: 'Updated June 2026 from Austin.' }] },
      {
        type: 'paragraph',
        inline: [
          { text: 'Read ' },
          { text: 'Derek’s /now idea', href: 'https://nownownow.com/about' },
          { text: '.' },
        ],
      },
    ]);
    expect(rebuilt.nowContent).toBe(
      '<p>Updated June 2026 from Austin.</p>\n<p>Read <a href="https://nownownow.com/about">Derek’s /now idea</a>.</p>',
    );
  });

  it('prefers structured nowBlocks when present', () => {
    const doc = {
      nowBlocks: [
        { type: 'paragraph', inline: [{ text: 'Structured ', marks: ['strong'] }, { text: 'text' }] },
      ],
      nowContent: '<p>Stale fallback</p>',
    };
    expect(readNowParagraphs(doc)).toEqual(['**Structured **text']);
  });
});

describe('gallery conversion', () => {
  it('inserts a unified gallery node with a placeholder image child', () => {
    const graph: Graph = {
      doc: { schema: 'content-graph/0.1', id: 'd1', kind: 'post', slug: 'd1', title: '', children: ['p1'] },
      nodes: { p1: { id: 'p1', type: 'paragraph', inline: [] } },
      assets: {},
    };
    const res = turnInto(graph, 'p1', 'gallery', []);
    expect(res?.ops.some((op) => op.op === 'insert' && op.node.type === 'gallery')).toBe(true);
    expect(res?.ops.some((op) => op.op === 'insert' && op.node.type === 'image')).toBe(true);
  });
});
