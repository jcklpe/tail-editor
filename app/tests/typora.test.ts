// Tests for Typora-style live Markdown input rules, marker reveal/collapse, and heading prefix editing.
import { describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { BLOCK_KINDS } from '../src/blocks';
import type { Span } from '../src/graph';
import { docToSpans, schema, spansToDoc } from '../src/spans';
import {
  buildDelimiters,
  canonicalCursorPos,
  createTyporaPlugin,
  findCompletedInlineMatch,
  parseDelimiterPair,
  typoraKey,
} from '../src/typora';

function typeText(state: EditorState, text: string, pos = state.selection.from): EditorState {
  let next = state;
  for (const ch of text) {
    const at = next.selection.from;
    next = next.apply(next.tr.insertText(ch, pos === state.selection.from ? at : at));
  }
  return next;
}

describe('Typora Markdown matching helpers', () => {
  it('matches completed inline syntax without false positives on snake_case or spaced delimiters', () => {
    expect(findCompletedInlineMatch('This is *important*')).toEqual({
      from: 8,
      to: 19,
      text: 'important',
      mark: 'em',
    });
    expect(findCompletedInlineMatch('This is **bold**')).toEqual({
      from: 8,
      to: 16,
      text: 'bold',
      mark: 'strong',
    });
    expect(findCompletedInlineMatch('See `enzo`')).toEqual({
      from: 4,
      to: 10,
      text: 'enzo',
      mark: 'code',
    });
    expect(findCompletedInlineMatch('Cut ~~old~~')).toEqual({
      from: 4,
      to: 11,
      text: 'old',
      mark: 's',
    });
    expect(findCompletedInlineMatch('Note ==key==')).toEqual({
      from: 5,
      to: 12,
      text: 'key',
      mark: 'highlight',
    });
    expect(findCompletedInlineMatch('Read [the guide](https://example.org/a(1))')).toEqual({
      from: 5,
      to: 42,
      text: 'the guide',
      mark: 'link',
      href: 'https://example.org/a(1)',
    });
    expect(findCompletedInlineMatch('Read [about](/about/) ')).toEqual({
      from: 5,
      to: 22,
      text: 'about',
      suffix: ' ',
      mark: 'link',
      href: '/about/',
    });
    expect(findCompletedInlineMatch('snake_case_identifier_')).toBeNull();
    expect(findCompletedInlineMatch('2 * 3 *')).toBeNull();
    expect(findCompletedInlineMatch('**half*')).toBeNull();
    expect(findCompletedInlineMatch('```')).toBeNull();
  });

  it('builds and parses stacked delimiters and rejects broken delimiter pairs', () => {
    const stacked = buildDelimiters(['strong', 'em'], 'https://example.org');
    expect(stacked).toEqual({ open: '[***', close: '***](https://example.org)' });
    expect(parseDelimiterPair(stacked.open, stacked.close)).toEqual({
      marks: ['strong', 'em'],
      href: 'https://example.org',
    });
    expect(parseDelimiterPair('**', '*')).toBeNull();
    expect(parseDelimiterPair('[', '](https://example.org')).toBeNull();
  });

  it('keeps the + / / picker limited to structured media, container, pullquote, link, and footnotes inserts', () => {
    const kinds = BLOCK_KINDS.map((k) => k.kind);
    expect(kinds).toEqual([
      'link',
      'footnote',
      'image',
      'gallery',
      'video',
      'audio',
      'file',
      'embed',
      'table',
      'details',
      'accordion',
      'group',
      'repeater',
      'collection',
      'pullquote',
      'footnotes',
    ]);
  });
});

describe('Typora ProseMirror plugin state transitions', () => {
  function focusedState(spans: Span[] = [{ text: '' }], headingLevel: number | null = null, events?: { level?: number; unwrapped?: boolean }) {
    let state = EditorState.create({
      doc: spansToDoc(spans),
      plugins: [
        createTyporaPlugin({
          headingLevel: () => headingLevel,
          onHeadingLevel: (level) => {
            if (events) events.level = level;
          },
          onHeadingToParagraph: () => {
            if (events) events.unwrapped = true;
          },
        }),
      ],
    });
    state = state.apply(state.tr.setMeta('typoraFocus', true));
    return state;
  }

  it('converts typed inline Markdown cleanly, hides markers until caret re-enters, and unwraps on deleted delimiter', () => {
    let state = focusedState([]);
    state = typeText(state, 'Hello *world*!');
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('Hello world!');
    expect(docToSpans(state.doc)).toEqual([
      { text: 'Hello ' },
      { text: 'world', marks: ['em'] },
      { text: '!' },
    ]);

    // Move caret back inside `world` -> reveals `*world*` while serialized spans stay clean!
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 8)));
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('Hello *world*!');
    expect(typoraKey.getState(state)?.expanded?.marks).toEqual(['em']);
    expect(docToSpans(state.doc)).toEqual([
      { text: 'Hello ' },
      { text: 'world', marks: ['em'] },
      { text: '!' },
    ]);

    // Delete closing `*` -> unwraps `em` mark back into plain literal `*world`!
    const expanded = typoraKey.getState(state)!.expanded!;
    state = state.apply(state.tr.delete(expanded.closeTo - 1, expanded.closeTo));
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('Hello *world!');
    expect(docToSpans(state.doc)).toEqual([{ text: 'Hello *world!' }]);
  });

  it('edits link labels and URLs inline inside revealed `[label](href)` markers', () => {
    let state = focusedState([{ text: 'See ' }, { text: 'docs', href: 'https://old.example' }]);
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('See docs');

    // Step inside `docs` -> reveals `[docs](https://old.example)`
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 6)));
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('See [docs](https://old.example)');

    // Replace `old` with `new` inside the URL
    const text = state.doc.textBetween(0, state.doc.content.size);
    const oldStart = text.indexOf('old');
    state = state.apply(state.tr.insertText('new', oldStart, oldStart + 3));
    expect(docToSpans(state.doc)).toEqual([{ text: 'See ' }, { text: 'docs', href: 'https://new.example' }]);

    // Move caret outside -> collapses markers cleanly with updated href!
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)));
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('See docs');
    expect(docToSpans(state.doc)).toEqual([{ text: 'See ' }, { text: 'docs', href: 'https://new.example' }]);
  });

  it('reveals heading `# ` prefix while focused, preserves canonical spans, and signals level/unwrap edits', async () => {
    const events: { level?: number; unwrapped?: boolean } = {};
    let state = focusedState([{ text: 'Problems solved' }], 2, events);

    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('## Problems solved');
    expect(docToSpans(state.doc)).toEqual([{ text: 'Problems solved' }]);
    expect(canonicalCursorPos(state, 3)).toBe(0);

    // Delete one `#` -> signals level 1 while serialized spans stay without `#`
    state = state.apply(state.tr.delete(1, 2));
    await Promise.resolve();
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('# Problems solved');
    expect(docToSpans(state.doc)).toEqual([{ text: 'Problems solved' }]);
    expect(events.level).toBe(1);

    // Delete the remaining `#` -> strips separator space and signals unwrap to paragraph
    state = state.apply(state.tr.delete(0, 1));
    await Promise.resolve();
    expect(docToSpans(state.doc)).toEqual([{ text: 'Problems solved' }]);
    expect(events.unwrapped).toBe(true);
  });

  it('collapses all transient mdSyntax markers on blur cleanly', () => {
    let state = focusedState([{ text: 'Hello ' }, { text: 'world', marks: ['strong'] }], 2);
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 12)));
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('## Hello **world**');

    state = state.apply(state.tr.setMeta('typoraFocus', false));
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('Hello world');
    expect(state.doc.rangeHasMark(0, state.doc.content.size, schema.marks.mdSyntax!)).toBe(false);
  });
});
