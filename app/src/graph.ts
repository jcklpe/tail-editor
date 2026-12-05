// Content graph types as seen by the editor. The format is documented in docs/content-graph.md; the Rust store is authoritative.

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
export const TEXT_TYPES = new Set(['paragraph', 'heading', 'listItem']);

export function siblingsOf(graph: Graph, id: string): { parent: string | null; list: string[] } {
  const parent = graph.nodes[id]?.parent ?? null;
  const list = parent === null ? graph.doc.children : (graph.nodes[parent]?.children ?? []);
  return { parent, list };
}

const prefixes: Record<string, string> = { paragraph: 'p' };

// IDs are readable and fixed at creation: type prefix plus the first words of the text, or a short random tail for empty blocks.
export function newNodeId(graph: Graph, type: string, text: string): string {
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
  for (let n = 2; graph.nodes[id]; n++) id = `${base}-${n}`;
  return id;
}

export function plainText(spans: Span[] = []): string {
  return spans.map((span) => ('text' in span ? span.text : 'label' in span ? span.label : '')).join('');
}
