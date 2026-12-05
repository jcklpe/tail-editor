// Block kinds the editor can create or convert to, and the store operations each conversion needs. Conversions keep the block's ID where the node survives, because agents and compositions refer to blocks by ID.
import { newNodeId, plainText, siblingsOf, type Graph, type GraphNode, type Op, type Span } from './graph';

export type BlockKind =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulleted'
  | 'numbered'
  | 'quote'
  | 'pullquote'
  | 'code'
  | 'separator'
  | 'image'
  | 'gallery'
  | 'megaGallery'
  | 'columns'
  | 'group'
  | 'mediaText'
  | 'video'
  | 'embed'
  | 'footnotes';

export const BLOCK_KINDS: { kind: BlockKind; label: string; hint: string; keywords: string }[] = [
  { kind: 'paragraph', label: 'Text', hint: 'Plain paragraph', keywords: 'paragraph text p' },
  { kind: 'heading1', label: 'Heading 1', hint: '#', keywords: 'h1 title heading' },
  { kind: 'heading2', label: 'Heading 2', hint: '##', keywords: 'h2 subtitle heading' },
  { kind: 'heading3', label: 'Heading 3', hint: '###', keywords: 'h3 heading' },
  { kind: 'bulleted', label: 'Bulleted list', hint: '-', keywords: 'ul unordered list bullet' },
  { kind: 'numbered', label: 'Numbered list', hint: '1.', keywords: 'ol ordered list number' },
  { kind: 'quote', label: 'Quote', hint: '>', keywords: 'blockquote citation' },
  { kind: 'pullquote', label: 'Pullquote', hint: 'Highlight quote', keywords: 'pullquote callout quote' },
  { kind: 'code', label: 'Code', hint: '```', keywords: 'pre snippet' },
  { kind: 'separator', label: 'Separator', hint: '---', keywords: 'hr divider rule line' },
  { kind: 'image', label: 'Image', hint: 'URL or file', keywords: 'picture photo img figure' },
  { kind: 'gallery', label: 'Gallery', hint: 'Images in reading order', keywords: 'photos images grid' },
  { kind: 'megaGallery', label: 'Mega Gallery', hint: 'Masonry + lightbox', keywords: 'masonry gallery photos videos' },
  { kind: 'columns', label: 'Entries', hint: 'Ordered groups of blocks', keywords: 'layout grid split columns' },
  { kind: 'group', label: 'Group', hint: 'Related blocks', keywords: 'container section panel group' },
  { kind: 'mediaText', label: 'Media & Text', hint: 'Image and related text', keywords: 'media text split image' },
  { kind: 'video', label: 'Video', hint: 'MP4, WebM or URL', keywords: 'video movie clip' },
  { kind: 'embed', label: 'Embed', hint: 'YouTube, Vimeo, Sketchfab', keywords: 'youtube vimeo sketchfab iframe embed' },
  { kind: 'footnotes', label: 'Footnotes', hint: 'Numbered endnotes', keywords: 'notes citations footnotes' },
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
const isTextBlock = (node: GraphNode) => node.type === 'paragraph' || node.type === 'heading' || node.type === 'pullquote';

// Turns block `id`, whose text is now `spans`, into `kind`. Returns undefined when the conversion does not apply to this block.
export function turnInto(graph: Graph, id: string, kind: BlockKind, spans: Span[]): Conversion | undefined {
  const node = graph.nodes[id];
  if (!node) return undefined;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id);
  const text: Op = { op: 'setInline', node: id, inline: spans };

  if (kind === 'paragraph' || kind === 'pullquote' || headingLevel(kind)) {
    const type = kind === 'paragraph' ? 'paragraph' : kind === 'pullquote' ? 'pullquote' : 'heading';
    const level = headingLevel(kind) ?? null;
    if (isTextBlock(node)) {
      const ops: Op[] = [text];
      if (node.type !== type) ops.push({ op: 'setType', node: id, type });
      if ((node.level ?? null) !== level) ops.push({ op: 'setFields', node: id, fields: { level } });
      return { ops, focus: id };
    }
    if (node.type === 'listItem' && parent && !node.children?.length) {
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
    const ops: Op[] = [{ op: 'insert', node: { id: quoteId, type: 'quote', children: [] }, parent, index }];
    if (node.type !== 'paragraph') ops.push({ op: 'setType', node: id, type: 'paragraph' }, { op: 'setFields', node: id, fields: { level: null } });
    ops.push({ op: 'move', node: id, parent: quoteId, index: 0 }, text);
    return { ops, focus: id };
  }

  if (kind === 'code') {
    const code: GraphNode = { id: newNodeId(graph, 'code', plainText(spans)), type: 'code', text: plainText(spans) };
    return { ops: [{ op: 'insert', node: code, parent, index }, { op: 'delete', node: id }], select: code.id };
  }

  const empty = !plainText(spans).trim();
  const insertAt = empty ? index : index + 1;
  const taken = new Set<string>();
  const prefixOps: Op[] = empty ? [] : [text];
  const tailDelete: Op[] = empty ? [{ op: 'delete', node: id }] : [];

  if (kind === 'separator') {
    const sep: GraphNode = { id: newNodeId(graph, 'separator', '', taken), type: 'separator' };
    if (empty) return { ops: [{ op: 'insert', node: sep, parent, index }, text], focus: id };
    const after: GraphNode = { id: newNodeId(graph, 'paragraph', '', taken), type: 'paragraph', inline: [] };
    return {
      ops: [text, { op: 'insert', node: sep, parent, index: index + 1 }, { op: 'insert', node: after, parent, index: index + 2 }],
      focus: after.id,
    };
  }

  if (kind === 'image' || kind === 'video' || kind === 'embed') {
    const fresh: GraphNode = { id: newNodeId(graph, kind, '', taken), type: kind };
    return { ops: [...prefixOps, { op: 'insert', node: fresh, parent, index: insertAt }, ...tailDelete], select: fresh.id };
  }

  if (kind === 'gallery' || kind === 'megaGallery') {
    if (node.type === 'gallery' || node.type === 'megaGallery') {
      return { ops: node.type === kind ? [] : [{ op: 'setType', node: id, type: kind }], select: id };
    }
    const galId = newNodeId(graph, kind, '', taken);
    const img: GraphNode = { id: newNodeId(graph, 'image', '', taken), type: 'image' };
    const gal: GraphNode = { id: galId, type: kind, style: { columns: 3 }, children: [] };
    return {
      ops: [...prefixOps, { op: 'insert', node: gal, parent, index: insertAt }, { op: 'insert', node: img, parent: galId, index: 0 }, ...tailDelete],
      select: galId,
    };
  }

  if (kind === 'columns') {
    const colsId = newNodeId(graph, 'columns', '', taken);
    const c1 = newNodeId(graph, 'column', '', taken);
    const c2 = newNodeId(graph, 'column', '', taken);
    const p1 = newNodeId(graph, 'paragraph', '', taken);
    const p2 = newNodeId(graph, 'paragraph', '', taken);
    return {
      ops: [
        ...prefixOps,
        { op: 'insert', node: { id: colsId, type: 'columns', children: [] }, parent, index: insertAt },
        { op: 'insert', node: { id: c1, type: 'column', children: [] }, parent: colsId, index: 0 },
        { op: 'insert', node: { id: c2, type: 'column', children: [] }, parent: colsId, index: 1 },
        { op: 'insert', node: { id: p1, type: 'paragraph', inline: [] }, parent: c1, index: 0 },
        { op: 'insert', node: { id: p2, type: 'paragraph', inline: [] }, parent: c2, index: 0 },
        ...tailDelete,
      ],
      focus: p1,
    };
  }

  if (kind === 'group' || kind === 'mediaText') {
    const boxId = newNodeId(graph, kind, '', taken);
    const pId = newNodeId(graph, 'paragraph', '', taken);
    const box: GraphNode = { id: boxId, type: kind, children: [] };
    if (kind === 'mediaText') box.style = { mediaWidth: 50 };
    return {
      ops: [
        ...prefixOps,
        { op: 'insert', node: box, parent, index: insertAt },
        { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: boxId, index: 0 },
        ...tailDelete,
      ],
      focus: pId,
    };
  }

  if (kind === 'footnotes') {
    const existing = Object.values(graph.nodes).find((n) => n.type === 'footnotes');
    if (existing) return { ops: [], select: existing.id };
    const fnId = newNodeId(graph, 'footnotes', '', taken);
    return {
      ops: [
        ...prefixOps,
        { op: 'insert', node: { id: fnId, type: 'footnotes', notes: [{ id: `fn-${Date.now().toString(36)}`, inline: [] }] }, parent, index: insertAt },
        ...tailDelete,
      ],
      select: fnId,
    };
  }

  return undefined;
}

// Available target conversions for an existing block (used by the Inspector and block handle menu).
export function convertibleTargets(node: GraphNode): { kind: BlockKind; label: string }[] {
  if (isTextBlock(node)) {
    return [
      { kind: 'paragraph', label: 'Paragraph' },
      { kind: 'heading1', label: 'Heading 1' },
      { kind: 'heading2', label: 'Heading 2' },
      { kind: 'heading3', label: 'Heading 3' },
      { kind: 'bulleted', label: 'Bulleted list' },
      { kind: 'numbered', label: 'Numbered list' },
      { kind: 'quote', label: 'Quote' },
      { kind: 'pullquote', label: 'Pullquote' },
      { kind: 'code', label: 'Code' },
    ];
  }
  if (node.type === 'listItem') {
    return [
      { kind: 'paragraph', label: 'Paragraph' },
      { kind: 'heading2', label: 'Heading 2' },
      { kind: 'pullquote', label: 'Pullquote' },
    ];
  }
  if (node.type === 'gallery' || node.type === 'megaGallery') {
    return [
      { kind: 'gallery', label: 'Gallery' },
      { kind: 'megaGallery', label: 'Mega Gallery' },
    ];
  }
  return [];
}
