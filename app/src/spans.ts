// Spans ⇄ ProseMirror. Each text block edits a tiny ProseMirror document whose top node holds inline content directly.
import { Schema, type Mark, type Node as PMNode } from 'prosemirror-model';
import type { Graph, Span } from './graph';

// Mark order here is the order marks are written back to spans.
export const schema = new Schema({
  nodes: {
    doc: { content: 'inline*' },
    text: { group: 'inline' },
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      toDOM: () => ['br'],
      parseDOM: [{ tag: 'br' }],
    },
    footnoteRef: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { note: {}, label: {} },
      toDOM: (node) => ['sup', { class: 'fn', 'data-note': node.attrs.note }, node.attrs.label],
      parseDOM: [{ tag: 'sup.fn', getAttrs: (dom) => ({ note: (dom as HTMLElement).dataset.note, label: dom.textContent }) }],
    },
    inlineImage: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { asset: {}, src: { default: '' } },
      toDOM: (node) => ['img', { class: 'inline-image', src: node.attrs.src, 'data-asset': node.attrs.asset }],
    },
  },
  marks: {
    link: {
      attrs: { href: {} },
      inclusive: false,
      toDOM: (mark) => ['a', { href: mark.attrs.href, title: mark.attrs.href }, 0],
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute('href') }) }],
    },
    strong: { toDOM: () => ['strong', 0], parseDOM: [{ tag: 'strong' }, { tag: 'b' }] },
    em: { toDOM: () => ['em', 0], parseDOM: [{ tag: 'em' }, { tag: 'i' }] },
    underline: { toDOM: () => ['u', 0], parseDOM: [{ tag: 'u' }] },
    s: { toDOM: () => ['s', 0], parseDOM: [{ tag: 's' }, { tag: 'del' }] },
    code: { toDOM: () => ['code', 0], parseDOM: [{ tag: 'code' }] },
    kbd: { toDOM: () => ['kbd', 0], parseDOM: [{ tag: 'kbd' }] },
    sup: { excludes: 'sub', toDOM: () => ['sup', 0], parseDOM: [{ tag: 'sup' }] },
    sub: { excludes: 'sup', toDOM: () => ['sub', 0], parseDOM: [{ tag: 'sub' }] },
    highlight: {
      attrs: { className: { default: '' } },
      toDOM: (mark) => ['mark', mark.attrs.className ? { class: mark.attrs.className } : {}, 0],
      parseDOM: [{ tag: 'mark', getAttrs: (dom) => ({ className: (dom as HTMLElement).className }) }],
    },
    // Transient Typora marker characters revealed while editing a formatted span or focused heading; never serialized into graph spans.
    mdSyntax: {
      attrs: { role: { default: 'marker' }, group: { default: '' } },
      inclusive: false,
      excludes: 'strong em underline s code kbd sup sub highlight link mdSyntax',
      toDOM: (mark) => ['span', { class: `md-syntax md-syntax--${mark.attrs.role}` }, 0],
      parseDOM: [{ tag: 'span.md-syntax' }],
    },
  },
});

function marksFor(span: { marks?: string[]; href?: string }): Mark[] {
  const marks: Mark[] = [];
  if (span.href) marks.push(schema.marks.link!.create({ href: span.href }));
  for (const name of span.marks ?? []) {
    const [type, className] = name.split(':');
    const markType = schema.marks[type ?? ''];
    if (!markType || type === 'link') continue;
    marks.push(type === 'highlight' ? markType.create({ className: className ?? '' }) : markType.create());
  }
  return marks;
}

export function spansToDoc(
  spans: Span[] = [],
  assets: Graph['assets'] = {},
  resolveSrc: (src: string) => string = (src) => src,
): PMNode {
  const content: PMNode[] = [];
  for (const span of spans) {
    if (span.type === 'footnoteRef') {
      content.push(schema.nodes.footnoteRef!.create({ note: span.note, label: span.label }));
    } else if (span.type === 'inlineImage') {
      content.push(schema.nodes.inlineImage!.create({ asset: span.asset, src: resolveSrc(assets[span.asset]?.src ?? '') }));
    } else {
      const marks = marksFor(span);
      // Line breaks inside a span become hard_break nodes.
      span.text.split('\n').forEach((part, index) => {
        if (index > 0) content.push(schema.nodes.hard_break!.create());
        if (part) content.push(schema.text(part, marks));
      });
    }
  }
  return schema.nodes.doc!.create(null, content);
}

function spanMarks(marks: readonly Mark[]): { marks?: string[]; href?: string } {
  const out: { marks?: string[]; href?: string } = {};
  const names: string[] = [];
  for (const mark of marks) {
    if (mark.type.name === 'link') out.href = mark.attrs.href;
    else if (mark.type.name === 'highlight') names.push(mark.attrs.className ? `highlight:${mark.attrs.className}` : 'highlight');
    else names.push(mark.type.name);
  }
  if (names.length) out.marks = names;
  return out;
}

export function docToSpans(doc: PMNode): Span[] {
  const spans: Span[] = [];
  const pushText = (text: string, marks: { marks?: string[]; href?: string }) => {
    const prev = spans.at(-1);
    if (prev && prev.type === undefined && sameMarks(prev, marks)) prev.text += text;
    else spans.push({ text, ...marks });
  };
  doc.forEach((child) => {
    if (child.isText) {
      if (!schema.marks.mdSyntax!.isInSet(child.marks)) pushText(child.text ?? '', spanMarks(child.marks));
    } else if (child.type.name === 'hard_break') pushText('\n', spans.at(-1)?.type === undefined ? pickMarks(spans.at(-1)) : {});
    else if (child.type.name === 'footnoteRef') spans.push({ type: 'footnoteRef', note: child.attrs.note, label: child.attrs.label });
    else if (child.type.name === 'inlineImage') spans.push({ type: 'inlineImage', asset: child.attrs.asset });
  });
  return spans;
}

function pickMarks(span: Span | undefined): { marks?: string[]; href?: string } {
  if (!span || span.type !== undefined) return {};
  const out: { marks?: string[]; href?: string } = {};
  if (span.marks) out.marks = span.marks;
  if (span.href) out.href = span.href;
  return out;
}

function sameMarks(a: { marks?: string[]; href?: string }, b: { marks?: string[]; href?: string }): boolean {
  return a.href === b.href && JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? []);
}

// Spans compared by meaning: mark order and span boundaries do not count as differences.
export function sameSpans(a: Span[] = [], b: Span[] = []): boolean {
  return spansToDoc(a).eq(spansToDoc(b));
}

export function spanLength(spans: Span[] = [], assets: Graph['assets'] = {}): number {
  return spansToDoc(spans, assets).content.size;
}

export function sliceSpans(spans: Span[] = [], from: number, to: number, assets: Graph['assets'] = {}): Span[] {
  const doc = spansToDoc(spans, assets);
  const start = Math.max(0, Math.min(from, doc.content.size));
  const end = Math.max(start, Math.min(to, doc.content.size));
  if (start === end) return [];
  return docToSpans(doc.cut(start, end));
}
