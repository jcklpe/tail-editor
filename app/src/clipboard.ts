// Copying and pasting blocks. A copy carries three forms: the blocks themselves as graph JSON (so a paste into tailless brings back the same structure, styles and images), Markdown as plain text, and HTML for other apps.
import { newNodeId, plainText, type Graph, type GraphAsset, type GraphNode, type Op, type Span } from './graph';
import { orderedTextRange, type TextRangeSelection } from './selection';
import { sliceSpans, spanLength } from './spans';

export const FRAGMENT_TYPE = 'application/x-tailless-blocks+json';

export interface Fragment {
  roots: string[];
  nodes: Record<string, GraphNode>;
  assets: Record<string, GraphAsset>;
  // Notes of a copied footnotes block, so references to them can be kept.
  notes: string[];
}

// Plain JSON copies: the editor's graph is a Vue reactive object, which structuredClone refuses.
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const isSpan = (value: unknown): value is Span => typeof value === 'object' && value !== null && ('text' in value || 'type' in value);
const spanLists = (node: GraphNode) => Object.values(node).filter((value): value is Span[] => Array.isArray(value) && value.length > 0 && value.every(isSpan));

// The blocks `ids` and everything inside them, with the assets they use.
export function fragmentOf(graph: Graph, ids: string[]): Fragment {
  const nodes: Record<string, GraphNode> = {};
  const assets: Record<string, GraphAsset> = {};
  const notes: string[] = [];
  const useAsset = (id: unknown) => {
    if (typeof id === 'string' && graph.assets[id]) assets[id] = clone(graph.assets[id]!);
  };
  const visit = (id: string) => {
    const node = graph.nodes[id];
    if (!node) return;
    nodes[id] = clone(node);
    useAsset(node.asset);
    for (const spans of spanLists(node)) for (const span of spans) if (span.type === 'inlineImage') useAsset(span.asset);
    if (node.type === 'footnotes') for (const note of (node.notes as { id?: string }[] | undefined) ?? []) if (note.id) notes.push(note.id);
    node.children?.forEach(visit);
  };
  ids.forEach(visit);
  return { roots: [...ids], nodes, assets, notes };
}

// Builds a fragment for a partial cross-block text selection: the selected tail of `start`, complete blocks between, and the selected head of `end`.
export function crossBlockFragmentOf(graph: Graph, sel: TextRangeSelection): Fragment | null {
  const ordered = orderedTextRange(graph, sel);
  if (!ordered) return null;
  const { start, end, betweenRoots } = ordered;
  const startNode = graph.nodes[start.id];
  const endNode = graph.nodes[end.id];
  if (!startNode || !endNode) return null;

  const base = fragmentOf(graph, betweenRoots);
  const startSpans = sliceSpans(startNode.inline ?? [], start.pos, spanLength(startNode.inline ?? [], graph.assets), graph.assets);
  const endSpans = sliceSpans(endNode.inline ?? [], 0, end.pos, graph.assets);

  const collectInlineAssets = (spans: Span[]) => {
    for (const span of spans) {
      if (span.type === 'inlineImage' && graph.assets[span.asset]) base.assets[span.asset] = clone(graph.assets[span.asset]!);
    }
  };
  collectInlineAssets(startSpans);
  collectInlineAssets(endSpans);

  const startCopy: GraphNode = { ...clone(startNode), inline: startSpans };
  delete startCopy.parent;
  delete startCopy.children;
  if (startCopy.type === 'listItem') startCopy.type = 'paragraph';

  const endCopy: GraphNode = { ...clone(endNode), inline: endSpans };
  delete endCopy.parent;
  delete endCopy.children;
  if (endCopy.type === 'listItem') endCopy.type = 'paragraph';

  base.nodes[startCopy.id] = startCopy;
  base.nodes[endCopy.id] = endCopy;
  base.roots = [startCopy.id, ...betweenRoots, endCopy.id];
  return base;
}

export function parseFragment(text: string): Fragment | null {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value?.roots) && value.nodes && value.assets ? { notes: [], ...value } : null;
  } catch {
    return null;
  }
}

// Operations that insert a copy of `fragment` at `index` in `parent`. Every node gets a new ID; an asset is reused when the document already has it, and added otherwise. A footnote reference whose note the document will not have becomes its plain label.
export function pasteOps(graph: Graph, fragment: Fragment, parent: string | null, index: number): { ops: Op[]; roots: string[] } {
  const ops: Op[] = [];
  const taken = new Set<string>();
  const assetIds: Record<string, string> = {};
  for (const [id, asset] of Object.entries(fragment.assets)) {
    const existing = graph.assets[id];
    if (existing && existing.src === asset.src) {
      assetIds[id] = id;
      continue;
    }
    let fresh = id;
    for (let n = 2; graph.assets[fresh]; n++) fresh = `${id}-${n}`;
    assetIds[id] = fresh;
    const { id: _id, ...fields } = asset;
    ops.push({ op: 'setAsset', id: fresh, asset: fields });
  }

  const docNotes = new Set(
    Object.values(graph.nodes)
      .filter((node) => node.type === 'footnotes')
      .flatMap((node) => ((node.notes as { id?: string }[] | undefined) ?? []).map((note) => note.id)),
  );
  const notesChecked = docNotes.size > 0 || fragment.notes.length > 0;
  const keepsNote = (note: string) => !notesChecked || docNotes.has(note) || fragment.notes.includes(note);
  const fixSpans = (spans: Span[]): Span[] =>
    spans.map((span) => {
      if (span.type === 'inlineImage') return { ...span, asset: assetIds[span.asset] ?? span.asset };
      if (span.type === 'footnoteRef' && !keepsNote(span.note)) return { text: span.label };
      return span;
    });

  const roots: string[] = [];
  const place = (id: string, into: string | null, at: number) => {
    const node = fragment.nodes[id];
    if (!node) return;
    const fresh: GraphNode = { ...clone(node), id: newNodeId(graph, node.type, plainText(node.inline ?? []), taken) };
    delete fresh.parent;
    for (const [key, value] of Object.entries(fresh)) {
      if (Array.isArray(value) && value.length && value.every(isSpan)) fresh[key] = fixSpans(value as Span[]);
    }
    if (typeof fresh.asset === 'string') fresh.asset = assetIds[fresh.asset] ?? fresh.asset;
    if (node.children) fresh.children = [];
    ops.push({ op: 'insert', node: fresh, parent: into, index: at });
    if (into === parent) roots.push(fresh.id);
    node.children?.forEach((child, i) => place(child, fresh.id, i));
  };
  fragment.roots.forEach((id, i) => place(id, parent, index + i));
  return { ops, roots };
}

// Plain text that reads as Markdown, so pasting into a text editor or chat keeps headings, lists and quotes recognisable.
export function toMarkdown(fragment: Fragment): string {
  const out: string[] = [];
  const text = (spans: Span[] | undefined) => markdownSpans(spans ?? []);
  const visit = (id: string, indent: string, prefix = ''): void => {
    const node = fragment.nodes[id];
    if (!node) return;
    switch (node.type) {
      case 'heading':
        out.push(`${'#'.repeat(Number(node.level ?? 2))} ${text(node.inline)}`);
        return;
      case 'list':
        node.children?.forEach((child, i) => visit(child, indent, node.ordered ? `${i + 1}. ` : '- '));
        return;
      case 'listItem':
        out.push(`${indent}${prefix}${text(node.inline)}`);
        node.children?.forEach((child) => visit(child, `${indent}  `));
        return;
      case 'quote': {
        const inner = toMarkdown({ ...fragment, roots: node.children ?? [] });
        out.push(inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n'));
        return;
      }
      case 'code':
        out.push(`\`\`\`${node.language ?? ''}\n${node.text ?? ''}\n\`\`\``);
        return;
      case 'separator':
        out.push('---');
        return;
      case 'image': {
        const asset = fragment.assets[String(node.asset ?? '')];
        if (asset) out.push(`![${asset.alt ?? ''}](${asset.src})`);
        if (Array.isArray(node.caption) && node.caption.length) out.push(`*${plainText(node.caption as Span[])}*`);
        return;
      }
      default:
        if (node.inline) out.push(`${indent}${text(node.inline)}`);
        node.children?.forEach((child) => visit(child, indent));
    }
  };
  fragment.roots.forEach((id) => visit(id, ''));
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n');
}

export function markdownSpans(spans: Span[]): string {
  return spans
    .map((span) => {
      if (span.type === 'footnoteRef') return `[${span.label}]`;
      if (span.type === 'inlineImage') return '';
      let text = span.text;
      const marks = span.marks ?? [];
      if (marks.includes('code')) text = `\`${text}\``;
      if (marks.includes('em')) text = `*${text}*`;
      if (marks.includes('strong')) text = `**${text}**`;
      if (span.href) text = `[${text}](${span.href})`;
      return text;
    })
    .join('');
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HTML_MARKS: Record<string, string> = { strong: 'strong', em: 'em', code: 'code', s: 's', underline: 'u', sup: 'sup', sub: 'sub', highlight: 'mark', kbd: 'kbd' };

export function htmlSpans(spans: Span[], fragment: Pick<Fragment, 'assets'> = { assets: {} }): string {
  return spans
    .map((span) => {
      if (span.type === 'footnoteRef') return `<sup>${escapeHtml(span.label)}</sup>`;
      if (span.type === 'inlineImage') {
        const asset = fragment.assets[span.asset];
        return asset ? `<img src="${escapeHtml(asset.src)}" alt="${escapeHtml(asset.alt ?? '')}">` : '';
      }
      let html = escapeHtml(span.text).replace(/\n/g, '<br>');
      for (const mark of span.marks ?? []) if (HTML_MARKS[mark]) html = `<${HTML_MARKS[mark]}>${html}</${HTML_MARKS[mark]}>`;
      if (span.href) html = `<a href="${escapeHtml(span.href)}">${html}</a>`;
      return html;
    })
    .join('');
}

export function toHtml(fragment: Fragment): string {
  const render = (id: string): string => {
    const node = fragment.nodes[id];
    if (!node) return '';
    const inline = htmlSpans((node.inline as Span[] | undefined) ?? [], fragment);
    const inner = (node.children ?? []).map(render).join('');
    switch (node.type) {
      case 'paragraph':
        return `<p>${inline}</p>`;
      case 'heading':
        return `<h${node.level ?? 2}>${inline}</h${node.level ?? 2}>`;
      case 'list':
        return node.ordered ? `<ol>${inner}</ol>` : `<ul>${inner}</ul>`;
      case 'listItem':
        return `<li>${inline}${inner}</li>`;
      case 'quote':
        return `<blockquote>${inner}</blockquote>`;
      case 'pullquote':
        return `<blockquote>${inline}</blockquote>`;
      case 'code':
        return `<pre><code>${escapeHtml(String(node.text ?? ''))}</code></pre>`;
      case 'separator':
        return '<hr>';
      case 'image': {
        const asset = fragment.assets[String(node.asset ?? '')];
        if (!asset) return '';
        const caption = Array.isArray(node.caption) && node.caption.length ? `<figcaption>${htmlSpans(node.caption as Span[], fragment)}</figcaption>` : '';
        return `<figure><img src="${escapeHtml(asset.src)}" alt="${escapeHtml(asset.alt ?? '')}">${caption}</figure>`;
      }
      default:
        return inline ? `<p>${inline}</p>${inner}` : inner;
    }
  };
  return fragment.roots.map(render).join('');
}

// Pasted plain text with line breaks: one paragraph per non-empty line.
export function linesOf(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n');
}
