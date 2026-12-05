// Structured helpers for About-page `nowBlocks` (`[{ type: 'paragraph', inline }]`) and clean `nowContent` HTML fallback.
import type { Span } from './graph';
import { htmlSpans, markdownSpans } from './clipboard';
import { inlineMarkdownToSpans, parseHtmlFragment } from './paste';

export interface NowParagraphBlock {
  type: 'paragraph';
  inline: Span[];
}

export function readNowParagraphs(doc: Record<string, unknown>): string[] {
  const blocks = doc.nowBlocks;
  if (Array.isArray(blocks) && blocks.length) {
    return blocks.map((block) => markdownSpans(((block as { inline?: Span[] }).inline ?? [])).replace(/\u00a0/g, ' '));
  }
  const html = typeof doc.nowContent === 'string' ? doc.nowContent.trim() : '';
  if (!html) return [];
  const fragment = parseHtmlFragment(html);
  if (!fragment) return [html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()].filter(Boolean);
  return fragment.roots
    .map((id) => markdownSpans((fragment.nodes[id]?.inline as Span[] | undefined) ?? []).replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);
}

export function buildNowFields(paragraphs: string[]): { nowBlocks: NowParagraphBlock[]; nowContent: string | null } {
  const normalized = paragraphs.map((line) => line.replace(/\u00a0/g, ' '));
  const nowBlocks: NowParagraphBlock[] = normalized.map((line) => ({
    type: 'paragraph',
    inline: line.trim() ? inlineMarkdownToSpans(line.trim()) : [],
  }));
  const nonEmpty = nowBlocks.filter((block) => block.inline.length > 0);
  const nowContent = nonEmpty.length ? nonEmpty.map((block) => `<p>${htmlSpans(block.inline)}</p>`).join('\n') : null;
  return { nowBlocks, nowContent };
}
