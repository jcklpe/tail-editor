// Content graph types as seen by the editor. The format is documented in tailless-core/tailless-spec/content-graph.md; the Rust store is authoritative.

export interface TableCell {
  inline: Span[];
  tag?: 'th' | 'td';
  align?: 'left' | 'center' | 'right';
}

export interface TableRow {
  cells: TableCell[];
}

export type Span =
  | { type?: undefined; text: string; marks?: string[]; href?: string }
  | { type: 'footnoteRef'; note: string; label: string }
  | { type: 'inlineImage'; asset: string };

export interface GraphNode {
  id: string;
  type: string;
  parent?: string;
  children?: string[];
  inline?: Span[];
  style?: Record<string, unknown>;
  [field: string]: unknown;
}

export interface GraphAsset {
  id: string;
  src: string;
  alt?: string;
  [field: string]: unknown;
}

export interface Graph {
  doc: {
    schema: string;
    id: string;
    kind: string;
    slug: string;
    title: string;
    children: string[];
    [field: string]: unknown;
  };
  nodes: Record<string, GraphNode>;
  assets: Record<string, GraphAsset>;
  // Other top-level fields, such as a converter's report, which the store keeps untouched.
  [field: string]: unknown;
}

export type Op =
  | { op: 'setInline'; node: string; inline: Span[] }
  | { op: 'setFields'; node: string; fields: Record<string, unknown> }
  | { op: 'insert'; node: GraphNode; parent: string | null; index: number }
  | { op: 'move'; node: string; parent: string | null; index: number }
  | { op: 'delete'; node: string }
  | { op: 'setType'; node: string; type: string }
  | { op: 'setDoc'; fields: Record<string, unknown> }
  | { op: 'setAsset'; id: string; asset: Record<string, unknown> | null };

// Block types whose text is edited inline with ProseMirror.
export const TEXT_TYPES = new Set(['paragraph', 'heading', 'listItem', 'pullquote']);

export function siblingsOf(graph: Graph, id: string): { parent: string | null; list: string[] } {
  const parent = graph.nodes[id]?.parent ?? null;
  const list = parent === null ? graph.doc.children : (graph.nodes[parent]?.children ?? []);
  return { parent, list };
}

const prefixes: Record<string, string> = { paragraph: 'p' };

// IDs are readable and fixed at creation: type prefix plus the first words of the text, or a short random tail for empty blocks.
export function newNodeId(graph: Graph, type: string, text: string, taken?: Set<string>): string {
  const words = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join('-')
    .replace(/_/g, '-')
    .slice(0, 40);
  const base = `${prefixes[type] ?? type}-${words || Math.random().toString(16).slice(2, 8)}`;
  let id = base;
  for (let n = 2; graph.nodes[id] || taken?.has(id); n++) id = `${base}-${n}`;
  taken?.add(id);
  return id;
}

export function plainText(spans: Span[] = []): string {
  return spans.map((span) => ('text' in span ? span.text : 'label' in span ? span.label : '')).join('');
}

// Mirrors the store's leaf list (tailless-core/crates/tailless-store/src/graph.rs).
export const LEAF_TYPES = new Set([
  'paragraph',
  'heading',
  'pullquote',
  'image',
  'code',
  'embed',
  'video',
  'audio',
  'file',
  'table',
  'separator',
  'collection',
  'raw',
]);

// Applies operations to a copy of the graph, the way the store does, so the editor can show a change before the store has saved it. The store stays authoritative: it validates the batch and its result replaces this one. Untouched nodes are shared, not copied. Throws when an operation does not apply.
export function applyLocal(graph: Graph, ops: Op[]): Graph {
  const nodes = { ...graph.nodes };
  const assets = { ...graph.assets };
  let doc = { ...graph.doc, children: [...graph.doc.children] };
  const touched = new Set<string>();
  const edit = (id: string): GraphNode => {
    const node = nodes[id];
    if (!node) throw new Error(`no node ${id}`);
    if (!touched.has(id)) {
      nodes[id] = { ...node, ...(node.children ? { children: [...node.children] } : {}) };
      touched.add(id);
    }
    return nodes[id]!;
  };
  const childList = (parent: string | null): string[] => {
    if (parent === null) return doc.children;
    const node = edit(parent);
    if (LEAF_TYPES.has(node.type)) throw new Error(`${parent} cannot hold children`);
    return (node.children ??= []);
  };
  const subtree = (id: string): string[] => {
    const out = [id];
    for (let i = 0; i < out.length; i++) out.push(...(nodes[out[i]!]?.children ?? []));
    return out;
  };
  const setOrRemove = (target: Record<string, unknown>, fields: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(fields)) {
      if (value === null) delete target[key];
      else target[key] = value;
    }
  };

  for (const op of ops) {
    switch (op.op) {
      case 'setInline':
        edit(op.node).inline = op.inline;
        break;
      case 'setFields':
        setOrRemove(edit(op.node), op.fields);
        break;
      case 'insert': {
        if (nodes[op.node.id]) throw new Error(`node ${op.node.id} already exists`);
        const list = childList(op.parent);
        list.splice(Math.min(op.index, list.length), 0, op.node.id);
        // Copy the child list: later operations in the batch fill it, and the operation itself must stay as sent.
        const fresh: GraphNode = { ...op.node, ...(op.node.children ? { children: [...op.node.children] } : {}) };
        if (op.parent === null) delete fresh.parent;
        else fresh.parent = op.parent;
        nodes[op.node.id] = fresh;
        touched.add(op.node.id);
        break;
      }
      case 'move': {
        const node = edit(op.node);
        if (op.parent !== null && subtree(op.node).includes(op.parent)) throw new Error(`cannot move ${op.node} inside itself`);
        const old = childList(node.parent ?? null);
        old.splice(old.indexOf(op.node), 1);
        const list = childList(op.parent);
        list.splice(Math.min(op.index, list.length), 0, op.node);
        if (op.parent === null) delete node.parent;
        else node.parent = op.parent;
        break;
      }
      case 'delete': {
        const node = nodes[op.node];
        if (!node) throw new Error(`no node ${op.node}`);
        const list = childList(node.parent ?? null);
        list.splice(list.indexOf(op.node), 1);
        for (const id of subtree(op.node)) delete nodes[id];
        break;
      }
      case 'setType': {
        const node = edit(op.node);
        if (node.children?.length && LEAF_TYPES.has(op.type)) throw new Error(`${op.node} has children`);
        node.type = op.type;
        if (LEAF_TYPES.has(op.type)) delete node.children;
        break;
      }
      case 'setDoc':
        doc = { ...doc };
        setOrRemove(doc, op.fields);
        break;
      case 'setAsset':
        if (op.asset === null) delete assets[op.id];
        else assets[op.id] = { ...op.asset, id: op.id, src: String(op.asset.src ?? '') };
        break;
    }
  }
  return { ...graph, doc, nodes, assets };
}
