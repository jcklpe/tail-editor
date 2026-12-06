// Unit tests for dynamic reading-order footnote renumbering and list reordering.
import { describe, expect, it } from 'vitest';
import { applyLocal, type Graph } from '../src/graph';
import { renumberFootnoteOps } from '../src/editor';

function makeDocWithTwoNotes(): Graph {
  return {
    doc: {
      schema: 'content-graph/0.1',
      id: 'post-notes',
      kind: 'post',
      slug: 'notes',
      title: 'Notes',
      children: ['p-second-later', 'p-first-earlier', 'footnotes-1'],
    },
    nodes: {
      'p-second-later': {
        id: 'p-second-later',
        type: 'paragraph',
        inline: [{ text: 'First paragraph with ref ' }, { type: 'footnoteRef', note: 'fn-b', label: '2' }],
      },
      'p-first-earlier': {
        id: 'p-first-earlier',
        type: 'paragraph',
        inline: [{ text: 'Second paragraph with ref ' }, { type: 'footnoteRef', note: 'fn-a', label: '1' }],
      },
      'footnotes-1': {
        id: 'footnotes-1',
        type: 'footnotes',
        children: ['fn-a', 'fn-b'],
      },
      'fn-a': { id: 'fn-a', type: 'footnote', parent: 'footnotes-1', children: ['p-fn-a'] },
      'p-fn-a': { id: 'p-fn-a', type: 'paragraph', parent: 'fn-a', inline: [{ text: 'Note A' }] },
      'fn-b': { id: 'fn-b', type: 'footnote', parent: 'footnotes-1', children: ['p-fn-b'] },
      'p-fn-b': { id: 'p-fn-b', type: 'paragraph', parent: 'fn-b', inline: [{ text: 'Note B' }] },
    },
    assets: {},
  };
}

describe('dynamic footnote renumbering', () => {
  it('renumbers footnoteRef labels and reorders footnote children in reading order', () => {
    const graph = makeDocWithTwoNotes();
    const ops = renumberFootnoteOps(graph);
    expect(ops.length).toBeGreaterThan(0);
    const next = applyLocal(graph, ops);
    expect((next.nodes['p-second-later']!.inline as { label?: string }[])[1]!.label).toBe('1');
    expect((next.nodes['p-first-earlier']!.inline as { label?: string }[])[1]!.label).toBe('2');
    expect(next.nodes['footnotes-1']!.children).toEqual(['fn-b', 'fn-a']);
  });

  it('renumbers legacy notes arrays when refs change order', () => {
    const legacy: Graph = {
      doc: {
        schema: 'content-graph/0.1',
        id: 'post-legacy',
        kind: 'post',
        slug: 'legacy',
        title: 'Legacy',
        children: ['p-1', 'p-2', 'footnotes-1'],
      },
      nodes: {
        'p-1': { id: 'p-1', type: 'paragraph', inline: [{ type: 'footnoteRef', note: 'n2', label: '2' }] },
        'p-2': { id: 'p-2', type: 'paragraph', inline: [{ type: 'footnoteRef', note: 'n1', label: '1' }] },
        'footnotes-1': {
          id: 'footnotes-1',
          type: 'footnotes',
          notes: [
            { id: 'n1', inline: [{ text: 'One' }] },
            { id: 'n2', inline: [{ text: 'Two' }] },
          ],
        },
      },
      assets: {},
    };
    const next = applyLocal(legacy, renumberFootnoteOps(legacy));
    expect((next.nodes['p-1']!.inline as { label?: string }[])[0]!.label).toBe('1');
    expect((next.nodes['p-2']!.inline as { label?: string }[])[0]!.label).toBe('2');
    expect((next.nodes['footnotes-1']!.notes as { id: string }[]).map((n) => n.id)).toEqual(['n2', 'n1']);
  });

  it('repairs stale high labels like 7 on the first footnote in reading order', () => {
    const graph = makeDocWithTwoNotes();
    graph.doc.children = ['p-second-later', 'footnotes-1'];
    delete graph.nodes['p-first-earlier'];
    graph.nodes['footnotes-1']!.children = ['fn-b'];
    delete graph.nodes['fn-a'];
    delete graph.nodes['p-fn-a'];
    graph.nodes['p-second-later']!.inline = [{ text: 'Lead paragraph.' }, { type: 'footnoteRef', note: 'fn-b', label: '7' }];
    const ops = renumberFootnoteOps(graph);
    expect(ops.length).toBeGreaterThan(0);
    const repaired = applyLocal(graph, ops);
    expect((repaired.nodes['p-second-later']!.inline as { label?: string }[])[1]!.label).toBe('1');
  });
});
