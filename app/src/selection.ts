// Selecting several blocks at once. A range is always a run of siblings: when its two ends sit at different depths, it widens to the blocks that contain them at the level where they meet, as Notion does.
import { siblingsOf, type Graph } from './graph';

// The block itself, then each container up to the top level.
function lineage(graph: Graph, id: string): string[] {
  const out: string[] = [];
  for (let node = graph.nodes[id]; node; node = node.parent ? graph.nodes[node.parent] : undefined) out.push(node.id);
  return out;
}

// The siblings from `anchor` to `head`, in document order, after widening both to the level where they share a parent.
export function blockRange(graph: Graph, anchor: string, head: string): string[] {
  if (!graph.nodes[anchor] || !graph.nodes[head]) return [];
  const up = lineage(graph, anchor);
  const down = lineage(graph, head);
  for (const a of up) {
    const parent = graph.nodes[a]!.parent ?? null;
    const h = down.find((id) => (graph.nodes[id]!.parent ?? null) === parent);
    if (!h) continue;
    const { list } = siblingsOf(graph, a);
    const [from, to] = [list.indexOf(a), list.indexOf(h)].sort((x, y) => x - y) as [number, number];
    return list.slice(from, to + 1);
  }
  return [];
}

// The next head when a range grows or shrinks by one sibling, or undefined at the end of the list. `anchor` is the range's fixed end, one of its blocks.
export function stepHead(graph: Graph, range: string[], anchor: string, direction: -1 | 1): string | undefined {
  if (!range.length) return undefined;
  const head = range[0] === anchor ? range.at(-1)! : range[0]!;
  const { list } = siblingsOf(graph, head);
  return list[list.indexOf(head) + direction];
}
