// Block kinds the editor can create or convert to, and the store operations each conversion needs. Conversions keep the block's ID where the node survives, because agents and compositions refer to blocks by ID.
import type { SiteBlockContract } from './backend';
import { newNodeId, plainText, siblingsOf, type Graph, type GraphNode, type Op, type Span } from './graph';

export type BlockKind =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6'
  | 'bulleted'
  | 'numbered'
  | 'quote'
  | 'pullquote'
  | 'code'
  | 'separator'
  | 'image'
  | 'gallery'
  | 'group'
  | 'repeater'
  | 'collection'
  | 'video'
  | 'audio'
  | 'file'
  | 'table'
  | 'details'
  | 'accordion'
  | 'embed'
  | 'footnotes'
  | 'link'
  | 'footnote';

// Only non-Markdown media/container inserts belong in the + / / menu; headings, lists, quotes, code, and separators are written inline with Markdown.
export const BLOCK_KINDS: { kind: BlockKind; label: string; hint: string; keywords: string }[] = [
  { kind: 'link', label: 'Link', hint: 'Link to page, post, or URL', keywords: 'link href url internal post page case study' },
  { kind: 'footnote', label: 'Footnote', hint: 'Insert margin note marker [*]', keywords: 'footnote fn margin note citation' },
  { kind: 'image', label: 'Image', hint: 'URL or file', keywords: 'picture photo img figure' },
  { kind: 'gallery', label: 'Gallery', hint: 'Grid or masonry media', keywords: 'photos images videos grid masonry gallery collection' },
  { kind: 'video', label: 'Video', hint: 'MP4, WebM or URL', keywords: 'video movie clip' },
  { kind: 'audio', label: 'Audio', hint: 'MP3, WAV or URL', keywords: 'audio sound podcast music mp3' },
  { kind: 'file', label: 'File', hint: 'Downloadable PDF or file', keywords: 'file pdf download attachment button' },
  { kind: 'embed', label: 'Embed', hint: 'YouTube, Vimeo, Sketchfab', keywords: 'youtube vimeo sketchfab iframe embed' },
  { kind: 'table', label: 'Table', hint: 'Rows and columns', keywords: 'table grid data spreadsheet cells' },
  { kind: 'details', label: 'Details', hint: 'Collapsible disclosure', keywords: 'details summary disclosure toggle spoiler' },
  { kind: 'accordion', label: 'Accordion', hint: 'Expandable sections', keywords: 'accordion faq sections toggle' },
  { kind: 'group', label: 'Group', hint: 'Stacked or side-by-side container', keywords: 'group columns layout media text container' },
  { kind: 'repeater', label: 'Repeater', hint: 'Structured items (list, grid, specs, tabs)', keywords: 'repeater cards grid specs tabs items table list' },
  { kind: 'collection', label: 'Collection', hint: 'Dynamic list of posts, case studies, or pages', keywords: 'collection query posts case studies recent list grid' },
  { kind: 'pullquote', label: 'Pullquote', hint: 'Highlighted quote', keywords: 'pullquote callout quote' },
  { kind: 'footnotes', label: 'Footnotes', hint: 'Numbered endnotes', keywords: 'notes citations footnotes' },
];

export interface SlashChoice {
  kind: string;
  label: string;
  hint: string;
  keywords: string;
}

// Markdown-style prefixes typed at the start of a paragraph or heading, followed by a space.
export const SHORTCUTS: Record<string, BlockKind> = {
  '#': 'heading1',
  '##': 'heading2',
  '###': 'heading3',
  '####': 'heading4',
  '#####': 'heading5',
  '######': 'heading6',
  '-': 'bulleted',
  '*': 'bulleted',
  '1.': 'numbered',
  '>': 'quote',
  '```': 'code',
  '---': 'separator',
};

export function filterKinds(query: string, contracts: SiteBlockContract[] = []): SlashChoice[] {
  const custom: SlashChoice[] = contracts.map((contract) => ({
    kind: `contract:${contract.name}`,
    label: contract.label || contract.name,
    hint: contract.hint || `${contract.fields.length} fields · contract`,
    keywords: `${contract.name} ${contract.label} ${contract.hint ?? ''} contract block group`.toLowerCase(),
  }));
  const all: SlashChoice[] = [...BLOCK_KINDS, ...custom];
  const q = query.trim().toLowerCase();
  if (!q) return all;
  return all.filter((item) => item.label.toLowerCase().includes(q) || item.keywords.includes(q));
}

export interface Conversion {
  ops: Op[];
  // The block to focus or select afterwards.
  focus?: string;
  select?: string;
}

const headingLevel = (kind: BlockKind) =>
  ({ heading1: 1, heading2: 2, heading3: 3, heading4: 4, heading5: 5, heading6: 6 })[kind as 'heading1'];
const isTextBlock = (node: GraphNode) => node.type === 'paragraph' || node.type === 'heading' || node.type === 'pullquote';

// Turns block `id`, whose text is now `spans`, into `kind`. Returns undefined when the conversion does not apply to this block.
export function turnInto(graph: Graph, id: string, kind: BlockKind, spans: Span[], options?: { language?: string }): Conversion | undefined {
  const node = graph.nodes[id];
  if (!node) return undefined;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id);
  const text: Op = { op: 'setInline', node: id, inline: spans };

  if (kind === 'paragraph' || kind === 'pullquote' || headingLevel(kind)) {
    const type = kind === 'paragraph' ? 'paragraph' : kind === 'pullquote' ? 'pullquote' : 'heading';
    const level = headingLevel(kind) ?? null;
    if (kind === 'paragraph' && node.type === 'paragraph' && parent && graph.nodes[parent]?.type === 'quote') {
      const quoteNode = graph.nodes[parent]!;
      const outer = siblingsOf(graph, parent);
      const at = outer.list.indexOf(parent) + (index === 0 ? 0 : 1);
      const ops: Op[] = [{ op: 'move', node: id, parent: outer.parent, index: at }, text];
      if ((quoteNode.children?.length ?? 0) <= 1) ops.push({ op: 'delete', node: parent });
      return { ops, focus: id };
    }
    if (node.type === 'code') {
      return {
        ops: [{ op: 'setType', node: id, type: 'paragraph' }, { op: 'setFields', node: id, fields: { text: null, language: null } }, text],
        focus: id,
      };
    }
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
    const code: GraphNode = {
      id: newNodeId(graph, 'code', plainText(spans)),
      type: 'code',
      text: plainText(spans),
      ...(options?.language ? { language: options.language } : {}),
    };
    return { ops: [{ op: 'insert', node: code, parent, index }, { op: 'delete', node: id }], focus: code.id, select: code.id };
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

  if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'embed') {
    const fresh: GraphNode = { id: newNodeId(graph, kind, '', taken), type: kind };
    return { ops: [...prefixOps, { op: 'insert', node: fresh, parent, index: insertAt }, ...tailDelete], select: fresh.id };
  }

  if (kind === 'file') {
    const fresh: GraphNode = { id: newNodeId(graph, 'file', '', taken), type: 'file', buttonLabel: 'Download' };
    return { ops: [...prefixOps, { op: 'insert', node: fresh, parent, index: insertAt }, ...tailDelete], select: fresh.id };
  }

  if (kind === 'table') {
    const fresh: GraphNode = {
      id: newNodeId(graph, 'table', '', taken),
      type: 'table',
      head: [{ cells: [{ inline: [{ text: 'Column 1' }], tag: 'th' }, { inline: [{ text: 'Column 2' }], tag: 'th' }] }],
      body: [
        { cells: [{ inline: [] }, { inline: [] }] },
        { cells: [{ inline: [] }, { inline: [] }] },
      ],
    };
    return { ops: [...prefixOps, { op: 'insert', node: fresh, parent, index: insertAt }, ...tailDelete], select: fresh.id };
  }

  if (kind === 'details') {
    const detailsId = newNodeId(graph, 'details', plainText(spans), taken);
    const pId = newNodeId(graph, 'paragraph', '', taken);
    const summary: Span[] = empty ? [{ text: 'Details' }] : spans;
    const fresh: GraphNode = { id: detailsId, type: 'details', inline: summary, children: [] };
    return {
      ops: [
        { op: 'insert', node: fresh, parent, index: insertAt },
        { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: detailsId, index: 0 },
        ...tailDelete,
      ],
      focus: pId,
    };
  }

  if (kind === 'accordion') {
    const accId = newNodeId(graph, 'accordion', '', taken);
    const itemId = newNodeId(graph, 'accordionItem', '', taken);
    const pId = newNodeId(graph, 'paragraph', '', taken);
    return {
      ops: [
        ...prefixOps,
        { op: 'insert', node: { id: accId, type: 'accordion', children: [] }, parent, index: insertAt },
        { op: 'insert', node: { id: itemId, type: 'accordionItem', inline: [{ text: 'Accordion item' }], children: [] }, parent: accId, index: 0 },
        { op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: itemId, index: 0 },
        ...tailDelete,
      ],
      focus: pId,
    };
  }

  if (kind === 'gallery') {
    const galId = newNodeId(graph, kind, '', taken);
    const img: GraphNode = { id: newNodeId(graph, 'image', '', taken), type: 'image' };
    const gal: GraphNode = { id: galId, type: kind, children: [] };
    return {
      ops: [...prefixOps, { op: 'insert', node: gal, parent, index: insertAt }, { op: 'insert', node: img, parent: galId, index: 0 }, ...tailDelete],
      select: galId,
    };
  }

  if (kind === 'group') {
    const boxId = newNodeId(graph, kind, '', taken);
    const pId = newNodeId(graph, 'paragraph', '', taken);
    const box: GraphNode = { id: boxId, type: kind, children: [] };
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

  if (kind === 'repeater') {
    const repId = newNodeId(graph, 'repeater', '', taken);
    const fresh: GraphNode = {
      id: repId,
      type: 'repeater',
      view: 'list',
      fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'link', label: 'Link', type: 'link' },
      ],
      items: [{ title: '' }],
    };
    return {
      ops: [...prefixOps, { op: 'insert', node: fresh, parent, index: insertAt }, ...tailDelete],
      select: repId,
    };
  }

  if (kind === 'collection') {
    const colId = newNodeId(graph, 'collection', '', taken);
    const fresh: GraphNode = {
      id: colId,
      type: 'collection',
      kind: 'post',
      limit: 4,
      sort: 'date_desc',
      view: 'list',
    };
    return {
      ops: [...prefixOps, { op: 'insert', node: fresh, parent, index: insertAt }, ...tailDelete],
      select: colId,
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

export function turnIntoContract(graph: Graph, id: string, contract: SiteBlockContract, spans: Span[]): Conversion | undefined {
  const node = graph.nodes[id];
  if (!node) return undefined;
  const { parent, list } = siblingsOf(graph, id);
  const index = list.indexOf(id);
  const empty = !plainText(spans).trim();
  const insertAt = empty ? index : index + 1;
  const taken = new Set<string>();
  const prefixOps: Op[] = empty ? [] : [{ op: 'setInline', node: id, inline: spans }];
  const tailDelete: Op[] = empty ? [{ op: 'delete', node: id }] : [];

  const boxId = newNodeId(graph, contract.name || 'group', '', taken);
  const fieldsObj: Record<string, unknown> = {};
  for (const field of contract.fields) {
    if (field.type === 'boolean') fieldsObj[field.key] = false;
    else if (field.type === 'text' || field.type === 'date' || field.type === 'select') fieldsObj[field.key] = '';
  }
  const box: GraphNode = {
    id: boxId,
    type: 'group',
    contract: contract.name,
    fields: fieldsObj,
    children: [],
  };
  const ops: Op[] = [...prefixOps, { op: 'insert', node: box, parent, index: insertAt }];
  let focus: string | undefined;
  if (!contract.children || contract.children.length === 0 || contract.children.includes('paragraph')) {
    const pId = newNodeId(graph, 'paragraph', '', taken);
    ops.push({ op: 'insert', node: { id: pId, type: 'paragraph', inline: [] }, parent: boxId, index: 0 });
    focus = pId;
  }
  ops.push(...tailDelete);
  return { ops, focus, select: focus ? undefined : boxId };
}

// Prose conversions (headings, lists, quotes, code) happen via Markdown syntax directly in text.
export function convertibleTargets(_node: GraphNode): { kind: BlockKind; label: string }[] {
  return [];
}
