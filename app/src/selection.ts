// Selecting several blocks at once, plus partial text ranges that start and end inside different text blocks.
import { siblingsOf, TEXT_TYPES, type Graph, type Op, type Span } from './graph';
import { sliceSpans, spanLength } from './spans';

export interface TextEndpoint {
  id: string;
  pos: number;
}

export interface TextRangeSelection {
  anchor: TextEndpoint;
  head: TextEndpoint;
}

export interface OrderedTextRange {
  start: TextEndpoint;
  end: TextEndpoint;
  // Text block IDs touched from start through end, in reading order.
  textBlocks: string[];
  // Complete sibling/container subtrees strictly between start and end, for fragment copying.
  betweenRoots: string[];
}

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

export function allNodesInOrder(graph: Graph): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    const node = graph.nodes[id];
    if (!node) return;
    out.push(id);
    node.children?.forEach(visit);
  };
  graph.doc.children.forEach(visit);
  return out;
}

export function textBlocksInOrder(graph: Graph): string[] {
  return allNodesInOrder(graph).filter((id) => TEXT_TYPES.has(graph.nodes[id]?.type ?? ''));
}

function isAncestor(graph: Graph, candidate: string, target: string): boolean {
  for (let node = graph.nodes[target]; node?.parent; node = graph.nodes[node.parent]) {
    if (node.parent === candidate) return true;
  }
  return false;
}

// Normalizes a cross-block text selection into reading order and finds complete subtrees between the two ends.
export function orderedTextRange(graph: Graph, sel: TextRangeSelection): OrderedTextRange | null {
  const textOrder = textBlocksInOrder(graph);
  const aIdx = textOrder.indexOf(sel.anchor.id);
  const hIdx = textOrder.indexOf(sel.head.id);
  if (aIdx < 0 || hIdx < 0 || aIdx === hIdx) return null;
  const [start, end, fromTextIdx, toTextIdx] =
    aIdx < hIdx ? [sel.anchor, sel.head, aIdx, hIdx] : [sel.head, sel.anchor, hIdx, aIdx];

  const order = allNodesInOrder(graph);
  const startIdx = order.indexOf(start.id);
  const endIdx = order.indexOf(end.id);
  const betweenRoots: string[] = [];
  const collect = (ids: string[]) => {
    for (const id of ids) {
      const idx = order.indexOf(id);
      if (id === start.id) {
        collect(graph.nodes[id]?.children ?? []);
        continue;
      }
      if (id === end.id) continue;
      if (isAncestor(graph, id, start.id) || isAncestor(graph, id, end.id)) {
        collect(graph.nodes[id]?.children ?? []);
        continue;
      }
      if (idx > startIdx && idx < endIdx) betweenRoots.push(id);
    }
  };
  collect(graph.doc.children);

  return {
    start,
    end,
    textBlocks: textOrder.slice(fromTextIdx, toTextIdx + 1),
    betweenRoots,
  };
}

// Builds store operations to replace a cross-block text selection with `replacement` spans, merging the surviving prefix and suffix into the starting block and pruning any emptied containers on the way.
export function replaceCrossBlockTextOps(
  graph: Graph,
  sel: TextRangeSelection,
  replacement: Span[] = [],
): { ops: Op[]; focusId: string; cursorPos: number } | null {
  const ordered = orderedTextRange(graph, sel);
  if (!ordered) return null;
  const { start, end } = ordered;
  const startNode = graph.nodes[start.id];
  const endNode = graph.nodes[end.id];
  if (!startNode || !endNode) return null;

  const prefix = sliceSpans(startNode.inline ?? [], 0, start.pos, graph.assets);
  const endSize = spanLength(endNode.inline ?? [], graph.assets);
  const suffix = sliceSpans(endNode.inline ?? [], end.pos, endSize, graph.assets);
  const merged = [...prefix, ...replacement, ...suffix];

  const order = allNodesInOrder(graph);
  const startIdx = order.indexOf(start.id);
  const endIdx = order.indexOf(end.id);
  const ops: Op[] = [{ op: 'setInline', node: start.id, inline: merged }];

  // Returns true when every child of `id` was removed by this edit.
  const prune = (ids: string[]): boolean => {
    let allRemoved = true;
    for (const id of ids) {
      const idx = order.indexOf(id);
      if (id === start.id) {
        allRemoved = false;
        const children = graph.nodes[id]?.children ?? [];
        if (children.length) prune(children);
        continue;
      }
      if (id === end.id) {
        ops.push({ op: 'delete', node: id });
        continue;
      }
      if (isAncestor(graph, id, start.id)) {
        allRemoved = false;
        prune(graph.nodes[id]?.children ?? []);
        continue;
      }
      if (isAncestor(graph, id, end.id)) {
        const savedLen = ops.length;
        const emptied = prune(graph.nodes[id]?.children ?? []);
        if (emptied) {
          ops.length = savedLen;
          ops.push({ op: 'delete', node: id });
        } else {
          allRemoved = false;
        }
        continue;
      }
      if (idx > startIdx && idx < endIdx) {
        ops.push({ op: 'delete', node: id });
      } else {
        allRemoved = false;
      }
    }
    return allRemoved;
  };
  prune(graph.doc.children);

  const cursorPos = spanLength([...prefix, ...replacement], graph.assets);
  return { ops, focusId: start.id, cursorPos };
}
