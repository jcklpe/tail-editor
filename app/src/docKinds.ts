import type { DocumentSummary, SiteContentType } from './backend';

const DEFAULT_KIND_ICONS: Record<string, string> = {
  page: 'doc-page',
  post: 'doc-post',
  caseStudy: 'doc-case-study',
};

const ICON_ALIASES: Record<string, string> = {
  page: 'doc-page',
  'doc-page': 'doc-page',
  post: 'doc-post',
  'doc-post': 'doc-post',
  caseStudy: 'doc-case-study',
  'case-study': 'doc-case-study',
  'doc-case-study': 'doc-case-study',
  briefcase: 'briefcase',
  book: 'book',
  bookmark: 'bookmark',
  layers: 'layers',
  tag: 'tag',
  spark: 'spark',
  globe: 'globe',
  calendar: 'calendar',
  code: 'code',
  table: 'table',
  quote: 'quote',
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
  grid: 'grid',
  edit: 'edit',
  folder: 'folder',
  settings: 'settings',
  link: 'link',
};

export function normalizeDocKind(kind: string): string {
  return kind === 'case-study' ? 'caseStudy' : kind;
}

/** Resolve left-sidebar icon for built-in types and optional `site-theme/0.1` custom content types. */
export function iconForDocKind(kind: string, contentTypes: SiteContentType[] = []): string | null {
  const normalized = normalizeDocKind(kind);
  const manifest = contentTypes.find((ct) => normalizeDocKind(ct.kind) === normalized);
  const customIcon = manifest?.icon?.trim();
  if (customIcon && customIcon in ICON_ALIASES) {
    return ICON_ALIASES[customIcon]!;
  }
  return DEFAULT_KIND_ICONS[normalized] ?? null;
}

/** Collect built-in content kinds plus any custom kinds from loaded site-theme manifests or documents. */
export function listDocKindOptions(contentTypes: SiteContentType[] = [], docs: DocumentSummary[] = []): string[] {
  const ordered = ['post', 'caseStudy', 'page'];
  const seen = new Set(ordered);
  for (const ct of contentTypes) {
    const k = normalizeDocKind(ct.kind);
    if (k && k !== 'settings' && !seen.has(k)) {
      seen.add(k);
      ordered.push(k);
    }
  }
  for (const doc of docs) {
    const k = normalizeDocKind(doc.kind);
    if (k && k !== 'settings' && !seen.has(k)) {
      seen.add(k);
      ordered.push(k);
    }
  }
  return ordered;
}
