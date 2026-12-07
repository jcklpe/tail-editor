// Unit tests for semantic group presets and unified gallery helpers.
import { describe, expect, it } from 'vitest';
import { GROUP_ROLE_PRESETS } from '../src/editor';
import { turnInto } from '../src/blocks';
import type { Graph } from '../src/graph';

describe('group role presets', () => {
  it('includes semantic page-section roles for Home and content pages', () => {
    const roles = GROUP_ROLE_PRESETS.map((preset) => preset.value);
    expect(roles).toContain('hero');
    expect(roles).toContain('testimonials');
    expect(roles).toContain('side-projects');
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
