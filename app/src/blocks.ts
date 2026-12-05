// Block kinds the editor can create or convert to, and the store operations each conversion needs. Conversions keep the block's ID where the node survives (paragraph to heading, paragraph to list item, wrapping in a quote), because agents and compositions refer to blocks by ID.
import { newNodeId, plainText, siblingsOf, type Graph, type GraphNode, type Op, type Span } from './graph';

export type BlockKind = 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bulleted' | 'numbered' | 'quote' | 'code' | 'separator' | 'image';

export const BLOCK_KINDS: { kind: BlockKind; label: string; hint: string; keywords: string }[] = [
  { kind: 'paragraph', label: 'Text', hint: 'Plain paragraph', keywords: 'paragraph text p' },
  { kind: 'heading1', label: 'Heading 1', hint: '#', keywords: 'h1 title heading' },
  { kind: 'heading2', label: 'Heading 2', hint: '##', keywords: 'h2 subtitle heading' },
  { kind: 'heading3', label: 'Heading 3', hint: '###', keywords: 'h3 heading' },
  { kind: 'bulleted', label: 'Bulleted list', hint: '-', keywords: 'ul unordered list bullet' },
  { kind: 'numbered', label: 'Numbered list', hint: '1.', keywords: 'ol ordered list number' },
  { kind: 'quote', label: 'Quote', hint: '>', keywords: 'blockquote citation' },
  { kind: 'code', label: 'Code', hint: '```', keywords: 'pre snippet' },
  { kind: 'separator', label: 'Separator', hint: '---', keywords: 'hr divider rule line' },
  { kind: 'image', label: 'Image', hint: 'From a URL', keywords: 'picture photo img figure' },
];

// Markdown-style prefixes typed at the start of a paragraph, followed by a space.
export const SHORTCUTS: Record<string, BlockKind> = {
  '#': 'heading1',
  '##': 'heading2',
  '###': 'heading3',
  '-': 'bulleted',
  '*': 'bulleted',
  '1.': 'numbered',
  '>': 'quote',
  '```': 'code',
  '---': 'separator',
};

export function filterKinds(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return BLOCK_KINDS;
  return BLOCK_KINDS.filter((item) => item.label.toLowerCase().includes(q) || item.keywords.includes(q));
}

export interface Conversion {
  ops: Op[];
  // The block to focus or select afterwards.
  focus?: string;
  select?: string;
}

const headingLevel = (kind: BlockKind) => ({ heading1: 1, heading2: 2, heading3: 3 })[kind as 'heading1'];
const isTextBlock = (node: GraphNode) => node.type === 'paragraph' || node.type === 'heading';

// Turns block `id`, whose text is now `spans`, into `kind`. Returns undefined when the conversion does not apply to this block.
export function turnInto(graph: Graph, id: string, kind: BlockKind, spans: Span[]): Conversion | undefined {
  const node = graph.nodes[id];
  if (!node) return undefined;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id);
  const text: Op = { op: 'setInline', node: id, inline: spans };

  if (kind === 'paragraph' || headingLevel(kind)) {
    const type = kind === 'paragraph' ? 'paragraph' : 'heading';
    const level = headingLevel(kind) ?? null;
    if (isTextBlock(node)) {
      const ops: Op[] = [text];
      if (node.type !== type) ops.push({ op: 'setType', node: id, type });
      if ((node.level ?? null) !== level) ops.push({ op: 'setFields', node: id, fields: { level } });
      return { ops, focus: id };
    }
    if (node.type === 'listItem' && parent && !node.children?.length) {
      // Out of the list: the item becomes a block just before or after its list (middle items go after it).
      const listNode = graph.nodes[parent]!;
      const outer = siblingsOf(graph, parent);
      const at = outer.list.indexOf(parent) + (index === 0 ? 0 : 1);
      const ops: Op[] = [{ op: 'move', node: id, parent: outer.parent, index: at }, text, { op: 'setType', node: id, type }];
      if (level) ops.push({ op: 'setFields', node: id, fields: { level } });
      if ((listNode.children?.length ?? 0) <= 1) ops.push({ op: 'delete', node: parent });
      return { ops, focus: id };
    }
    return undefined;
  }

  if (kind === 'bulleted' || kind === 'numbered') {
    const ordered = kind === 'numbered' ? true : null;
    if (node.type === 'listItem' && parent) {
      return { ops: [text, { op: 'setFields', node: parent, fields: { ordered } }], focus: id };
    }
    if (!isTextBlock(node)) return undefined;
    const asItem: Op[] = [text, { op: 'setType', node: id, type: 'listItem' }, { op: 'setFields', node: id, fields: { level: null } }];
    // Join a matching list right above instead of starting a new one.
    const above = graph.nodes[list[index - 1] ?? ''];
    if (above?.type === 'list' && Boolean(above.ordered) === Boolean(ordered)) {
      return { ops: [{ op: 'move', node: id, parent: above.id, index: above.children?.length ?? 0 }, ...asItem], focus: id };
    }
    const listId = newNodeId(graph, 'list', plainText(spans));
    const fresh: GraphNode = { id: listId, type: 'list', children: [] };
    if (ordered) fresh.ordered = true;
    return {
      ops: [{ op: 'insert', node: fresh, parent, index }, { op: 'move', node: id, parent: listId, index: 0 }, ...asItem],
      focus: id,
    };
  }

  if (kind === 'quote') {
    if (!isTextBlock(node)) return undefined;
    const quoteId = newNodeId(graph, 'quote', plainText(spans));
    return {
      ops: [{ op: 'insert', node: { id: quoteId, type: 'quote', children: [] }, parent, index }, { op: 'move', node: id, parent: quoteId, index: 0 }, text],
      focus: id,
    };
  }

  if (kind === 'code') {
    const code: GraphNode = { id: newNodeId(graph, 'code', plainText(spans)), type: 'code', text: plainText(spans) };
    return { ops: [{ op: 'insert', node: code, parent, index }, { op: 'delete', node: id }], select: code.id };
  }

  // Separators and images go in place of an empty block, or after a block with text.
  const empty = !plainText(spans).trim();
  const fresh: GraphNode =
    kind === 'separator' ? { id: newNodeId(graph, 'separator', ''), type: 'separator' } : { id: newNodeId(graph, 'image', ''), type: 'image' };
  if (empty) {
    const ops: Op[] = [{ op: 'insert', node: fresh, parent, index }];
    if (kind === 'image') return { ops: [...ops, { op: 'delete', node: id }], select: fresh.id };
    return { ops: [...ops, text], focus: id };
  }
  const ops: Op[] = [text, { op: 'insert', node: fresh, parent, index: index + 1 }];
  if (kind === 'image') return { ops, select: fresh.id };
  const after: GraphNode = { id: newNodeId(graph, 'paragraph', ''), type: 'paragraph', inline: [] };
  return { ops: [...ops, { op: 'insert', node: after, parent, index: index + 2 }], focus: after.id };
}
