<script setup lang="ts">
  // One ProseMirror editor per text block. The block layer around it (selection, moving, settings) lives in BlockItem and the editor actions.
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { baseKeymap, toggleMark } from 'prosemirror-commands';
  import { keymap } from 'prosemirror-keymap';
  import { EditorState, Plugin, TextSelection } from 'prosemirror-state';
  import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
  import type { GraphNode } from '../graph';
  import { docToSpans, sameSpans, schema, spansToDoc } from '../spans';
  import { SHORTCUTS, type BlockKind } from '../blocks';
  import { FRAGMENT_TYPE, parseFragment } from '../clipboard';
  import { parseRichPaste } from '../paste';
  import {
    changedByBrowserHistory,
    chooseBlockKind,
    convertBlock,
    crossSelectionRangeFor,
    ensureFootnoteAndInsert,
    extendTextSelection,
    findFootnotesNodeId,
    focusNeighbour,
    indentItem,
    mediaSrc,
    mergeWithPrevious,
    openFootnoteModal,
    openLinkEditor,
    outdentItem,
    pasteFragment,
    pasteLines,
    redo,
    redrawEditor,
    registerEditorView,
    registerToolbarHandler,
    select,
    setHeadingLevel,
    setLastCursor,
    setSlashPicker,
    slashChoices,
    splitBlock,
    state,
    undo,
    unregisterEditorView,
    unregisterToolbarHandler,
    updateText,
    uploadMediaFile,
  } from '../editor';
  import { canonicalCursorPos, createTyporaPlugin, focusWithTypora, typoraKey } from '../typora';

  const props = defineProps<{ node: GraphNode; tag: string }>();
  const host = ref<HTMLElement | null>(null);
  let view: EditorView | null = null;
  // Span lists this editor produced itself. Saves echo them back later; anything else came from outside (an agent, a merge) and replaces the content.
  const emitted = new Set<string>();

  const atStart = (s: EditorState) => s.selection.empty && s.selection.from === 0;
  const textOf = (s: EditorState, from: number, to: number) => s.doc.textBetween(from, to, '', '\ufffc');
  const slashHere = () => (state.slash?.id === props.node.id ? state.slash : null);

  // Slash menu: `/` typed at the start or after a space opens it; the text typed after the slash filters it.
  function updateSlash() {
    const slash = slashHere();
    if (!view || !slash) return;
    const { selection } = view.state;
    const pos = selection.from;
    if (!selection.empty || pos <= slash.from || textOf(view.state, slash.from, slash.from + 1) !== '/') {
      state.slash = null;
      return;
    }
    const query = textOf(view.state, slash.from + 1, pos);
    if (query.length > 24 || query.includes('  ')) state.slash = null;
    else if (query !== slash.query) Object.assign(slash, { query, index: 0 });
  }

  function pickSlash(kind: string) {
    const slash = slashHere();
    if (!view || !slash) return;
    const from = slash.from;
    const to = Math.max(slash.from + 1, view.state.selection.from);
    view.dispatch(view.state.tr.delete(from, to));
    state.slash = null;
    if (kind === 'link') {
      editLink(view.state);
      return;
    }
    if (kind === 'footnote') {
      ensureFootnoteAndInsert((note, label) => {
        if (!view) return;
        const refNode = schema.nodes.footnoteRef!.create({ note, label });
        view.dispatch(view.state.tr.insert(from, refNode));
      });
      return;
    }
    void chooseBlockKind(props.node.id, kind, docToSpans(view.state.doc));
  }

  // The span of a link around `pos`, for editing a link with the cursor inside it.
  // The whole link around `pos`: neighbouring pieces with the same address count as one link, even when other marks (bold, say) split it.
  function linkAround(s: EditorState, pos: number): { from: number; to: number; href: string } | null {
    const link = schema.marks.link!;
    const runs: { from: number; to: number; href: string }[] = [];
    s.doc.descendants((child, start) => {
      const mark = link.isInSet(child.marks);
      const last = runs.at(-1);
      if (!mark) return;
      const end = start + child.nodeSize;
      if (last && last.to === start && last.href === mark.attrs.href) last.to = end;
      else runs.push({ from: start, to: end, href: mark.attrs.href });
    });
    return runs.find((run) => run.from <= pos && pos <= run.to) ?? null;
  }

  // ⌘K or /link: link the selected text, edit the link at cursor, or insert a new link at an empty cursor.
  function editLink(s: EditorState) {
    if (!view) return true;
    const { from, to, empty } = s.selection;
    const around = empty ? linkAround(s, from) : null;
    const range = around ?? { from, to, href: '' };
    if (!around) s.doc.nodesBetween(from, to, (child) => {
      const mark = schema.marks.link!.isInSet(child.marks);
      if (mark && !range.href) range.href = mark.attrs.href;
    });
    const box = view.coordsAtPos(range.from);
    const isEmpty = range.from === range.to;
    openLinkEditor({ id: props.node.id, href: range.href, x: box.left, y: box.bottom, empty: isEmpty }, (href, label) => {
      if (!view) return;
      const link = schema.marks.link!;
      if (isEmpty) {
        if (href) {
          const text = label?.trim() || href;
          const node = schema.text(text, [link.create({ href })]);
          view.dispatch(view.state.tr.insert(range.from, node));
        }
        view.focus();
        return;
      }
      let tr = view.state.tr.removeMark(range.from, range.to, link);
      if (href) tr = tr.addMark(range.from, range.to, link.create({ href }));
      view.dispatch(tr);
      view.focus();
    });
    return true;
  }

  const slashKeys = keymap({
    ArrowDown: () => moveSlash(1),
    ArrowUp: () => moveSlash(-1),
    Enter: () => chooseSlash(),
    Tab: () => chooseSlash(),
    Escape: () => {
      if (!slashHere()) return false;
      state.slash = null;
      return true;
    },
  });

  function moveSlash(delta: number) {
    const slash = slashHere();
    if (!slash) return false;
    const count = slashChoices(slash.query).length;
    if (count) slash.index = (slash.index + delta + count) % count;
    return true;
  }

  function chooseSlash() {
    const slash = slashHere();
    if (!slash) return false;
    const item = slashChoices(slash.query)[slash.index];
    if (!item) {
      state.slash = null;
      return false;
    }
    pickSlash(item.kind);
    return true;
  }
  const crossSelectionPlugin = new Plugin({
    props: {
      decorations(s) {
        const range = crossSelectionRangeFor(props.node.id);
        if (!range || range.from >= range.to) return DecorationSet.empty;
        return DecorationSet.create(s.doc, [Decoration.inline(range.from, range.to, { class: 'cross-selection' })]);
      },
    },
  });
  const atEnd = (s: EditorState) => s.selection.empty && s.selection.to === s.doc.content.size;

  function syncTextScope() {
    if (!view || !view.hasFocus()) {
      if (state.textSelectionScope?.id === props.node.id) state.textSelectionScope = null;
      return;
    }
    const { from, to } = view.state.selection;
    const prefixLen = typoraKey.getState(view.state)?.headingPrefixLen ?? 0;
    const start = Math.min(prefixLen, view.state.doc.content.size);
    const allSelected = to > start && from <= start && to >= view.state.doc.content.size;
    state.textSelectionScope = { id: props.node.id, allSelected };
  }

  function updateToolbar() {
    if (!view || !view.hasFocus() || view.state.selection.empty || state.textRange || state.range.length) {
      if (state.toolbar?.id === props.node.id) state.toolbar = null;
      return;
    }
    const { from, to } = view.state.selection;
    const marks: Record<string, boolean> = {};
    for (const name of ['strong', 'em', 'underline', 's', 'code', 'kbd', 'sup', 'sub', 'highlight'] as const) {
      const m = schema.marks[name]!;
      marks[name] = view.state.doc.rangeHasMark(from, to, m);
    }
    const linkMark = schema.marks.link!;
    const hasLink = view.state.doc.rangeHasMark(from, to, linkMark);
    const box = view.coordsAtPos(from);
    state.toolbar = { id: props.node.id, x: box.left, y: box.top, marks, highlightClass: '', hasLink };
  }

  function createState() {
    return EditorState.create({
      doc: spansToDoc(props.node.inline, state.graph?.assets, mediaSrc),
      plugins: [
        createTyporaPlugin({
          headingLevel: () => (props.node.type === 'heading' ? Number(props.node.level ?? 2) : null),
          onHeadingLevel: (level, cursorOffset) => {
            if (!view) return;
            setHeadingLevel(props.node.id, level, docToSpans(view.state.doc), cursorOffset);
          },
          onHeadingToParagraph: (cursorOffset) => {
            if (!view) return;
            void convertBlock(props.node.id, 'paragraph', docToSpans(view.state.doc), { pos: cursorOffset });
          },
        }),
        crossSelectionPlugin,
        slashKeys,
        keymap({
          Enter: (s) => {
            const fullText = textOf(s, 0, s.doc.content.size);
            if (props.node.type === 'paragraph' && s.selection.empty) {
              const fence = /^```([a-zA-Z0-9_-]*)$/.exec(fullText);
              if (fence) {
                void convertBlock(props.node.id, 'code', [], fence[1] ? { language: fence[1] } : undefined);
                return true;
              }
              if (/^---+$/.test(fullText)) {
                void convertBlock(props.node.id, 'separator', []);
                return true;
              }
            }
            const prefixLen = typoraKey.getState(s)?.headingPrefixLen ?? 0;
            const from = Math.max(prefixLen, s.selection.from);
            const to = Math.max(prefixLen, s.selection.to);
            const before = docToSpans(s.doc.cut(0, from));
            const after = docToSpans(s.doc.cut(to));
            void splitBlock(props.node.id, before, after);
            return true;
          },
          'Shift-Enter': (s, dispatch) => {
            dispatch?.(s.tr.replaceSelectionWith(schema.nodes.hard_break!.create()).scrollIntoView());
            return true;
          },
          Backspace: (s) => {
            const prefixLen = typoraKey.getState(s)?.headingPrefixLen ?? 0;
            if (props.node.type === 'heading' && s.selection.empty && (s.selection.from === 0 || s.selection.from === prefixLen)) {
              const afterPrefix = prefixLen ? docToSpans(s.doc.cut(prefixLen)) : docToSpans(s.doc);
              void convertBlock(props.node.id, 'paragraph', afterPrefix, { pos: 0 });
              return true;
            }
            if (!atStart(s)) return false;
            // Backspace at the start of a heading, pullquote, list item, or quoted paragraph unwraps it into a top-level paragraph.
            if (props.node.type !== 'paragraph') {
              void convertBlock(props.node.id, 'paragraph', docToSpans(s.doc), { pos: 0 });
              return true;
            }
            const spans = docToSpans(s.doc);
            if (!mergeWithPrevious(props.node.id, spans)) {
              const parent = props.node.parent ? state.graph?.nodes[props.node.parent] : undefined;
              if (parent?.type === 'quote') void convertBlock(props.node.id, 'paragraph', spans, { pos: 0 });
            }
            return true;
          },
          // Shift-↑/↓ on the first or last line extends a cross-block text selection; whole-block ranges start via Esc then Shift-↑/↓.
          'Shift-ArrowUp': (s, _d, v) => (v?.endOfTextblock('up') ? extendTextSelection(props.node.id, canonicalCursorPos(s, s.selection.anchor), -1) : false),
          'Shift-ArrowDown': (s, _d, v) => (v?.endOfTextblock('down') ? extendTextSelection(props.node.id, canonicalCursorPos(s, s.selection.anchor), 1) : false),
          // A second ⌘A, once all of this block's text is selected, selects the whole block itself so ⌘C/⌘V duplicates it cleanly.
          'Mod-a': (s) => {
            const prefixLen = typoraKey.getState(s)?.headingPrefixLen ?? 0;
            const start = Math.min(prefixLen, s.doc.content.size);
            if (s.selection.from <= start && s.selection.to >= s.doc.content.size) {
              if (state.textSelectionScope?.id === props.node.id) state.textSelectionScope = null;
              view?.dom.blur();
              select(props.node.id);
              return true;
            }
            return false;
          },
          ArrowUp: (s) => (atStart(s) ? (focusNeighbour(props.node.id, -1), true) : false),
          ArrowLeft: (s) => (atStart(s) ? (focusNeighbour(props.node.id, -1), true) : false),
          ArrowDown: (s) => (atEnd(s) ? (focusNeighbour(props.node.id, 1), true) : false),
          ArrowRight: (s) => (atEnd(s) ? (focusNeighbour(props.node.id, 1), true) : false),
          Escape: () => {
            view?.dom.blur();
            select(props.node.id);
            return true;
          },
          'Mod-b': toggleMark(schema.marks.strong!),
          'Mod-i': toggleMark(schema.marks.em!),
          'Mod-u': toggleMark(schema.marks.underline!),
          'Mod-e': toggleMark(schema.marks.code!),
          'Shift-Mod-x': toggleMark(schema.marks.s!),
          'Shift-Mod-k': toggleMark(schema.marks.kbd!),
          'Shift-Mod-h': toggleMark(schema.marks.highlight!),
          'Mod-k': editLink,
          // In a list item Tab nests and Shift-Tab un-nests; elsewhere they keep their usual meaning.
          Tab: (s) => props.node.type === 'listItem' && (indentItem(props.node.id, s.selection.from) || true),
          'Shift-Tab': (s) => props.node.type === 'listItem' && (outdentItem(props.node.id, s.selection.from) || true),
          // Undo is document-wide, so it also covers splits, merges and moves; the block's own text history is not used.
          'Mod-z': () => (void undo(), true),
          'Shift-Mod-z': () => (void redo(), true),
          'Mod-y': () => (void redo(), true),
        }),
        keymap(baseKeymap),
      ],
    });
  }

  onMounted(() => {
    view = new EditorView({ mount: host.value! }, {
      state: createState(),
      attributes: { class: 'text-editor', spellcheck: 'true' },
      dispatchTransaction(tr) {
        if (!view) return;
        if (tr.docChanged && changedByBrowserHistory()) return redrawEditor(view);
        view.updateState(view.state.apply(tr));
        if (tr.docChanged) {
          const spans = docToSpans(view.state.doc);
          emitted.add(JSON.stringify(spans));
          updateText(props.node.id, spans);
        }
        if (tr.selectionSet) setLastCursor(props.node.id, canonicalCursorPos(view.state, view.state.selection.anchor));
        if (tr.docChanged || tr.selectionSet) {
          updateSlash();
          updateToolbar();
          syncTextScope();
        }
      },
      handlePaste(editor, event) {
        const data = event.clipboardData;
        if (!data) return false;
        const imageFile = [...(data.files ?? [])].find((f) => f.type.startsWith('image/'));
        if (imageFile) {
          void uploadMediaFile(imageFile, { kind: 'inlineImage', blockId: props.node.id });
          return true;
        }
        const { from, to } = editor.state.selection;
        const plainPaste = data.getData('text/plain').trim();
        if (from < to && /^(?:https?:\/\/\S+|\/\S+)$/.test(plainPaste) && !plainPaste.includes('\n')) {
          const link = schema.marks.link!;
          editor.dispatch(editor.state.tr.removeMark(from, to, link).addMark(from, to, link.create({ href: plainPaste })));
          return true;
        }
        const before = docToSpans(editor.state.doc.cut(0, from));
        const after = docToSpans(editor.state.doc.cut(to));
        const fragment = parseFragment(data.getData(FRAGMENT_TYPE)) ?? parseRichPaste(data.getData('text/html'), data.getData('text/plain'));
        if (fragment) {
          pasteFragment(props.node.id, fragment, before, after);
          return true;
        }
        // Several lines of text become several blocks; a single line pastes normally, keeping its formatting.
        const lines = data
          .getData('text/plain')
          .replace(/\r\n?/g, '\n')
          .replace(/^\n+|\n+$/g, '')
          .split(/\n+/);
        if (lines.length < 2) return false;
        pasteLines(props.node.id, before, after, lines);
        return true;
      },
      handleTextInput(editor, from, to, text) {
        // Typing `[*]` inserts a note marker at the cursor and opens the margin-note modal immediately.
        if (text === ']' && from >= 2 && textOf(editor.state, from - 2, from) === '[*') {
          const insertAt = from - 2;
          ensureFootnoteAndInsert((note, label) => {
            const refNode = schema.nodes.footnoteRef!.create({ note, label });
            editor.dispatch(editor.state.tr.replaceWith(insertAt, to, refNode));
          });
          return true;
        }
        const before = from === 0 ? '' : textOf(editor.state, from - 1, from);
        if (text === '/' && (from === 0 || /\s/.test(before))) {
          const box = editor.coordsAtPos(from);
          state.slash = { id: props.node.id, from, query: '', x: box.left, y: box.bottom, index: 0 };
          setSlashPicker(pickSlash);
          return false;
        }
        // Markdown shortcuts: a known prefix at the very start of a paragraph, then a space.
        const kind = text === ' ' && editor.state.selection.empty ? SHORTCUTS[textOf(editor.state, 0, from)] : undefined;
        if (kind && props.node.type === 'paragraph') {
          void convertBlock(props.node.id, kind, docToSpans(editor.state.doc.cut(to)));
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        mousedown: (_editorView, event) => {
          const targetEl = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
          const fnEl = targetEl?.closest<HTMLElement>('sup.fn[data-note]');
          const noteId = fnEl?.dataset.note;
          const footnotesId = noteId ? findFootnotesNodeId() : undefined;
          if (noteId && footnotesId) {
            event.preventDefault();
            event.stopPropagation();
            openFootnoteModal(footnotesId, noteId);
            return true;
          }
          return false;
        },
        click: (_editorView, event) => {
          const targetEl = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
          const fnEl = targetEl?.closest<HTMLElement>('sup.fn[data-note]');
          const noteId = fnEl?.dataset.note;
          const footnotesId = noteId ? findFootnotesNodeId() : undefined;
          if (noteId && footnotesId) {
            event.preventDefault();
            event.stopPropagation();
            openFootnoteModal(footnotesId, noteId);
            return true;
          }
          return false;
        },
        focus: () => {
          select(props.node.id);
          if (view) setLastCursor(props.node.id, canonicalCursorPos(view.state, view.state.selection.anchor));
          updateToolbar();
          syncTextScope();
          return false;
        },
        blur: () => {
          if (slashHere()) state.slash = null;
          if (state.toolbar?.id === props.node.id) state.toolbar = null;
          if (state.textSelectionScope?.id === props.node.id) state.textSelectionScope = null;
          return false;
        },
      },
    });
    registerEditorView(props.node.id, view);
    registerToolbarHandler(props.node.id, (action) => {
      if (!view) return;
      if (action.kind === 'mark') {
        const markType = schema.marks[action.mark];
        if (!markType) return;
        toggleMark(markType, action.className ? { className: action.className } : undefined)(view.state, view.dispatch);
        view.focus();
        updateToolbar();
      } else if (action.kind === 'link') {
        editLink(view.state);
      } else if (action.kind === 'footnote') {
        const pos = view.state.selection.to;
        ensureFootnoteAndInsert((note, label) => {
          if (!view) return;
          const refNode = schema.nodes.footnoteRef!.create({ note, label });
          view.dispatch(view.state.tr.insert(pos, refNode));
        });
      } else if (action.kind === 'inlineImage' && action.assetId) {
        const pos = view.state.selection.to;
        const imgNode = schema.nodes.inlineImage!.create({ asset: action.assetId, src: mediaSrc(action.src) });
        view.dispatch(view.state.tr.insert(pos, imgNode));
        view.focus();
      }
    });
    applyFocus();
  });

  onBeforeUnmount(() => {
    if (view) unregisterEditorView(props.node.id, view);
    unregisterToolbarHandler(props.node.id);
    if (state.toolbar?.id === props.node.id) state.toolbar = null;
    view?.destroy();
    view = null;
  });

  watch(
    () => state.textRange,
    () => {
      if (view) view.dispatch(view.state.tr.setMeta('crossSelection', true));
    },
    { deep: true },
  );

  // Replace the editor content only for changes that came from elsewhere (an agent, a merge), never for echoes of our own typing.
  watch(
    () => props.node.inline,
    (incoming) => {
      if (!view) return;
      const current = docToSpans(view.state.doc);
      if (sameSpans(incoming, current)) {
        emitted.clear();
        return;
      }
      if (emitted.has(JSON.stringify(incoming))) return;
      emitted.clear();
      const wasFocused = view.hasFocus();
      const canonical = canonicalCursorPos(view.state, view.state.selection.from);
      view.updateState(createState());
      if (wasFocused) {
        focusWithTypora(view, canonical, props.node.type === 'heading' ? Number(props.node.level ?? 2) : null);
      } else {
        const pos = Math.min(canonical, view.state.doc.content.size);
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      }
    },
  );

  function applyFocus() {
    const target = state.focus;
    if (!view || !target || target.id !== props.node.id) return;
    state.focus = null;
    const level = props.node.type === 'heading' ? Number(props.node.level ?? 2) : null;
    focusWithTypora(view, target.pos, level);
  }

  watch(() => state.focus, applyFocus);
</script>

<template>
  <component :is="tag" ref="host" class="text-block" :data-placeholder="node.type === 'heading' ? 'Heading' : node.type === 'listItem' ? 'List item' : 'Write Markdown, or / for media'" />
</template>
