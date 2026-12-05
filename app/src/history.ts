// Undo and redo as store operations. Each saved change keeps the operations that turn the document back into its previous state, worked out by comparing the graph before and after; undoing sends them through the same write path as any other edit.
import type { Graph, GraphNode, Op } from './graph';

const TREE_KEYS = new Set(['id', 'type', 'parent', 'children']);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Operations that turn `from` into `to`. Only nodes that differ are touched, so changes made elsewhere (by an agent, say) are left alone.
export function restoreOps(from: Graph, to: Graph): Op[] {
  const ops: Op[] = [];
  // Assets `to` needs exist before nodes refer to them; assets it lacks are removed at the end, once nothing refers to them.
  for (const [id, asset] of Object.entries(to.assets)) {
    if (!same(from.assets[id], asset)) {
      const { id: _id, ...fields } = asset;
      ops.push({ op: 'setAsset', id, asset: fields });
    }
  }
  // Type changes into a container come first so children can be placed inside; changes into a leaf come after its children have moved out.
  const retyped = Object.keys(to.nodes).filter((id) => from.nodes[id] && from.nodes[id]!.type !== to.nodes[id]!.type);
  for (const id of retyped.filter((id) => to.nodes[id]!.children)) ops.push({ op: 'setType', node: id, type: to.nodes[id]!.type });
  const childrenIn = (graph: Graph, parent: string | null) => (parent === null ? graph.doc.children : (graph.nodes[parent]?.children ?? []));

  // Nodes that `to` has and `from` lacks, parents before children, each added as a leaf and placed by the moves below.
  for (const id of preorder(to)) {
    if (from.nodes[id]) continue;
    const node = to.nodes[id]!;
    const fresh: GraphNode = { ...withoutTree(node), id, type: node.type };
    if (node.children) fresh.children = [];
    ops.push({ op: 'insert', node: fresh, parent: node.parent ?? null, index: Number.MAX_SAFE_INTEGER });
  }

  // Put every child list that differs back in order. Moving each child to its index in turn handles reordering and reparenting alike.
  const parents: (string | null)[] = [null, ...preorder(to).filter((id) => to.nodes[id]!.children)];
  for (const parent of parents) {
    const wanted = childrenIn(to, parent);
    const current = parent !== null && !from.nodes[parent] ? [] : childrenIn(from, parent);
    if (same(wanted, current)) continue;
    wanted.forEach((child, index) => ops.push({ op: 'move', node: child, parent, index }));
  }

  // Nodes that only `from` has: delete the topmost of each removed branch.
  for (const id of preorder(from)) {
    if (to.nodes[id]) continue;
    const parent = from.nodes[id]!.parent;
    if (parent && !to.nodes[parent]) continue;
    ops.push({ op: 'delete', node: id });
  }

  for (const id of retyped.filter((id) => !to.nodes[id]!.children)) ops.push({ op: 'setType', node: id, type: to.nodes[id]!.type });

  for (const id of Object.keys(to.nodes)) {
    const before = from.nodes[id];
    const after = to.nodes[id]!;
    if (!before) continue;
    const fields = fieldChanges(withoutTree(before), withoutTree(after));
    if (fields) ops.push({ op: 'setFields', node: id, fields });
  }

  const { schema: _s, id: _i, children: _c, ...docBefore } = from.doc;
  const { schema: _s2, id: _i2, children: _c2, ...docAfter } = to.doc;
  const docFields = fieldChanges(docBefore, docAfter);
  if (docFields) ops.push({ op: 'setDoc', fields: docFields });
  for (const id of Object.keys(from.assets)) if (!to.assets[id]) ops.push({ op: 'setAsset', id, asset: null });
  return ops;
}

function withoutTree(node: GraphNode): Record<string, unknown> {
  return Object.fromEntries(Object.entries(node).filter(([key]) => !TREE_KEYS.has(key)));
}

// Fields to set so `before` becomes `after`; a null removes a field. Undefined when nothing differs.
function fieldChanges(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> | undefined {
  const changes: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!same(before[key], after[key])) changes[key] = key in after ? after[key] : null;
  }
  return Object.keys(changes).length ? changes : undefined;
}

function preorder(graph: Graph): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    if (!graph.nodes[id]) return;
    out.push(id);
    graph.nodes[id]!.children?.forEach(visit);
  };
  graph.doc.children.forEach(visit);
  return out;
}

export interface HistoryEntry {
  undo: Op[];
  redo: Op[];
  // Lets consecutive typing in one block collapse into a single undo step.
  textNode?: string;
  at: number;
}

const LIMIT = 200;
const MERGE_MS = 1500;
export const undoStack: HistoryEntry[] = [];
export const redoStack: HistoryEntry[] = [];

export function record(before: Graph, after: Graph, textNode?: string) {
  const undo = restoreOps(after, before);
  if (!undo.length) return;
  const entry: HistoryEntry = { undo, redo: restoreOps(before, after), textNode, at: Date.now() };
  const top = undoStack[undoStack.length - 1];
  if (textNode && top?.textNode === textNode && entry.at - top.at < MERGE_MS) {
    top.redo = entry.redo;
    top.at = entry.at;
  } else {
    undoStack.push(entry);
    if (undoStack.length > LIMIT) undoStack.shift();
  }
  redoStack.length = 0;
}

export function clearHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
}
