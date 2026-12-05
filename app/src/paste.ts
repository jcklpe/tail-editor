// Parses external rich HTML or multi-block Markdown from the clipboard into a tailless Fragment.
import type { Fragment } from './clipboard';
import type { GraphAsset, GraphNode, Span } from './graph';

const MARK_TAGS: Record<string, string> = {
  STRONG: 'strong',
  B: 'strong',
  EM: 'em',
  I: 'em',
  U: 'underline',
  S: 's',
  DEL: 's',
  CODE: 'code',
  KBD: 'kbd',
  SUP: 'sup',
  SUB: 'sub',
  MARK: 'highlight',
};

function pushSpan(out: Span[], span: Span) {
  const prev = out.at(-1);
  if (
    prev &&
    prev.type === undefined &&
    span.type === undefined &&
    prev.href === span.href &&
    JSON.stringify(prev.marks ?? []) === JSON.stringify(span.marks ?? [])
  ) {
    prev.text += span.text;
  } else {
    out.push(span);
  }
}

function htmlToSpans(root: ParentNode): Span[] {
  const spans: Span[] = [];
  const walk = (node: Node, marks: string[], href?: string) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.textContent ?? '';
        if (text) pushSpan(spans, { text, ...(marks.length ? { marks: [...marks] } : {}), ...(href ? { href } : {}) });
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const tag = el.tagName;
      if (tag === 'BR') {
        pushSpan(spans, { text: '\n' });
      } else if (tag === 'A') {
        walk(el, marks, el.getAttribute('href') ?? href);
      } else if (MARK_TAGS[tag]) {
        const mark = MARK_TAGS[tag]!;
        walk(el, marks.includes(mark) ? marks : [...marks, mark], href);
      } else {
        walk(el, marks, href);
      }
    }
  };
  walk(root, []);
  return spans;
}

const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'HR', 'FIGURE', 'IMG']);

export function parseHtmlFragment(html: string): Fragment | null {
  if (!html || typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const body = doc.body;
  if (!body.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,hr,figure,img')) return null;

  const nodes: Record<string, GraphNode> = {};
  const assets: Record<string, GraphAsset> = {};
  const roots: string[] = [];
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-paste-${seq++}`;

  const addAsset = (src: string, alt = ''): string => {
    const existing = Object.values(assets).find((a) => a.src === src);
    if (existing) return existing.id;
    const id = nextId('asset');
    assets[id] = { id, src, alt };
    return id;
  };

  const addNode = (node: GraphNode, parent?: string): string => {
    if (parent) node.parent = parent;
    nodes[node.id] = node;
    return node.id;
  };

  const visitElement = (el: Element, parent?: string): string | null => {
    const tag = el.tagName;
    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const inline = htmlToSpans(el);
      return addNode({ id: nextId('heading'), type: 'heading', level, inline }, parent);
    }
    if (tag === 'P') {
      const img = el.querySelector('img');
      if (img && !el.textContent?.trim()) {
        const src = img.getAttribute('src');
        if (src) return addNode({ id: nextId('image'), type: 'image', asset: addAsset(src, img.getAttribute('alt') ?? '') }, parent);
      }
      const inline = htmlToSpans(el);
      if (!inline.length) return null;
      return addNode({ id: nextId('p'), type: 'paragraph', inline }, parent);
    }
    if (tag === 'UL' || tag === 'OL') {
      const listId = nextId('list');
      const children: string[] = [];
      for (const li of el.children) {
        if (li.tagName !== 'LI') continue;
        const clone = li.cloneNode(true) as Element;
        const nestedLists = [...clone.querySelectorAll(':scope > ul, :scope > ol')];
        nestedLists.forEach((n) => n.remove());
        const itemId = nextId('listItem');
        const itemChildren: string[] = [];
        for (const nl of nestedLists) {
          const nid = visitElement(nl, itemId);
          if (nid) itemChildren.push(nid);
        }
        addNode(
          {
            id: itemId,
            type: 'listItem',
            inline: htmlToSpans(clone),
            ...(itemChildren.length ? { children: itemChildren } : {}),
          },
          listId,
        );
        children.push(itemId);
      }
      if (!children.length) return null;
      return addNode({ id: listId, type: 'list', ordered: tag === 'OL', children }, parent);
    }
    if (tag === 'BLOCKQUOTE') {
      const quoteId = nextId('quote');
      const children: string[] = [];
      for (const child of el.children) {
        const cid = visitElement(child, quoteId);
        if (cid) children.push(cid);
      }
      if (!children.length) {
        const inline = htmlToSpans(el);
        if (!inline.length) return null;
        children.push(addNode({ id: nextId('p'), type: 'paragraph', inline }, quoteId));
      }
      return addNode({ id: quoteId, type: 'quote', children }, parent);
    }
    if (tag === 'PRE') {
      const codeEl = el.querySelector('code');
      const text = (codeEl ?? el).textContent ?? '';
      return addNode({ id: nextId('code'), type: 'code', text }, parent);
    }
    if (tag === 'HR') return addNode({ id: nextId('separator'), type: 'separator' }, parent);
    if (tag === 'IMG') {
      const src = el.getAttribute('src');
      return src ? addNode({ id: nextId('image'), type: 'image', asset: addAsset(src, el.getAttribute('alt') ?? '') }, parent) : null;
    }
    if (tag === 'FIGURE') {
      const img = el.querySelector('img');
      if (!img) return null;
      const src = img.getAttribute('src');
      if (!src) return null;
      const cap = el.querySelector('figcaption');
      const caption = cap ? htmlToSpans(cap) : undefined;
      return addNode(
        {
          id: nextId('image'),
          type: 'image',
          asset: addAsset(src, img.getAttribute('alt') ?? ''),
          ...(caption?.length ? { caption } : {}),
        },
        parent,
      );
    }
    // Wrapper div/section/article: flatten block children.
    const innerBlocks = [...el.children].filter((c) => BLOCK_TAGS.has(c.tagName) || c.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,hr,img'));
    if (innerBlocks.length) {
      for (const child of innerBlocks) {
        const cid = visitElement(child, parent);
        if (cid && !parent) roots.push(cid);
      }
      return null;
    }
    const inline = htmlToSpans(el);
    return inline.length ? addNode({ id: nextId('p'), type: 'paragraph', inline }, parent) : null;
  };

  for (const child of body.children) {
    const rid = visitElement(child);
    if (rid) roots.push(rid);
  }
  return roots.length ? { roots, nodes, assets, notes: [] } : null;
}

export function inlineMarkdownToSpans(text: string): Span[] {
  const spans: Span[] = [];
  const pattern = /(\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|~~([^~]+)~~)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > last) pushSpan(spans, { text: text.slice(last, idx) });
    if (match[2] && match[3]) pushSpan(spans, { text: match[2], href: match[3] });
    else if (match[4]) pushSpan(spans, { text: match[4], marks: ['strong'] });
    else if (match[5]) pushSpan(spans, { text: match[5], marks: ['code'] });
    else if (match[6]) pushSpan(spans, { text: match[6], marks: ['em'] });
    else if (match[7]) pushSpan(spans, { text: match[7], marks: ['s'] });
    last = idx + match[0].length;
  }
  if (last < text.length) pushSpan(spans, { text: text.slice(last) });
  return spans;
}

export function parseMarkdownFragment(text: string): Fragment | null {
  const normalized = text.replace(/\r\n?/g, '\n');
  const hasBlockSyntax = /(^|\n)(#{1,6}\s|[-*]\s|\d+\.\s|>\s|```|---+$|!\[[^\]]*\]\([^)]+\))/m.test(normalized);
  if (!hasBlockSyntax) return null;

  const nodes: Record<string, GraphNode> = {};
  const assets: Record<string, GraphAsset> = {};
  const roots: string[] = [];
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-md-${seq++}`;
  const lines = normalized.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!)) {
        codeLines.push(lines[i]!);
        i++;
      }
      i++;
      const id = nextId('code');
      nodes[id] = { id, type: 'code', text: codeLines.join('\n'), ...(fence[1] ? { language: fence[1] } : {}) };
      roots.push(id);
      continue;
    }
    if (/^---+\s*$/.test(line)) {
      const id = nextId('separator');
      nodes[id] = { id, type: 'separator' };
      roots.push(id);
      i++;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const id = nextId('heading');
      nodes[id] = { id, type: 'heading', level: heading[1]!.length, inline: inlineMarkdownToSpans(heading[2]!) };
      roots.push(id);
      i++;
      continue;
    }
    const image = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (image) {
      const assetId = nextId('asset');
      assets[assetId] = { id: assetId, src: image[2]!, alt: image[1]! };
      const id = nextId('image');
      nodes[id] = { id, type: 'image', asset: assetId };
      roots.push(id);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quoteId = nextId('quote');
      const children: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) {
        const inner = lines[i]!.replace(/^>\s?/, '');
        if (inner.trim()) {
          const pId = nextId('p');
          nodes[pId] = { id: pId, type: 'paragraph', parent: quoteId, inline: inlineMarkdownToSpans(inner) };
          children.push(pId);
        }
        i++;
      }
      if (children.length) {
        nodes[quoteId] = { id: quoteId, type: 'quote', children };
        roots.push(quoteId);
      }
      continue;
    }
    if (/^([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\d+\.\s+/.test(line);
      const listId = nextId('list');
      const children: string[] = [];
      while (i < lines.length && (ordered ? /^\d+\.\s+/ : /^[-*]\s+/).test(lines[i]!)) {
        const itemText = lines[i]!.replace(/^([-*]|\d+\.)\s+/, '');
        const itemId = nextId('listItem');
        nodes[itemId] = { id: itemId, type: 'listItem', parent: listId, inline: inlineMarkdownToSpans(itemText) };
        children.push(itemId);
        i++;
      }
      nodes[listId] = { id: listId, type: 'list', ordered, children };
      roots.push(listId);
      continue;
    }
    const id = nextId('p');
    nodes[id] = { id, type: 'paragraph', inline: inlineMarkdownToSpans(line) };
    roots.push(id);
    i++;
  }
  return roots.length ? { roots, nodes, assets, notes: [] } : null;
}

export function parseRichPaste(html: string, text: string): Fragment | null {
  return parseMarkdownFragment(text) ?? parseHtmlFragment(html);
}
