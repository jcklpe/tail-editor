<script setup lang="ts">
  // One ProseMirror editor per text block. The block layer around it (selection, moving, settings) lives in BlockItem and the editor actions.
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { baseKeymap, toggleMark } from 'prosemirror-commands';
  import { keymap } from 'prosemirror-keymap';
  import { EditorState, Plugin, Selection, TextSelection } from 'prosemirror-state';
  import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
  import type { GraphNode } from '../graph';
  import { docToSpans, sameSpans, schema, spansToDoc } from '../spans';
  import { filterKinds, SHORTCUTS, type BlockKind } from '../blocks';
  import { FRAGMENT_TYPE, parseFragment } from '../clipboard';
  import { parseRichPaste } from '../paste';
  import {
    changedByBrowserHistory,
    chooseBlockKind,
    convertBlock,
    crossSelectionRangeFor,
    ensureFootnoteAndInsert,
    extendTextSelection,
    focusNeighbour,
    indentItem,
    mediaSrc,
    mergeWithPrevious,
    openLinkEditor,
    outdentItem,
    pasteFragment,
    pasteLines,
    redo,
    redrawEditor,
    registerEditorView,
    registerToolbarHandler,
    select,
    selectAllBlocks,
    setLastCursor,
    setSlashPicker,
    splitBlock,
    state,
    undo,
    unregisterEditorView,
    unregisterToolbarHandler,
    updateText,
    uploadMediaFile,
  } from '../editor';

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

  function pickSlash(kind: BlockKind) {
    const slash = slashHere();
    if (!view || !slash) return;
    view.dispatch(view.state.tr.delete(slash.from, Math.max(slash.from + 1, view.state.selection.from)));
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

  // ⌘K: link the selected text, or edit the link the cursor is in.
  function editLink(s: EditorState) {
    if (!view) return true;
    const { from, to, empty } = s.selection;
    const around = empty ? linkAround(s, from) : null;
    const range = around ?? { from, to, href: '' };
    if (range.from === range.to) return true;
    if (!around) s.doc.nodesBetween(from, to, (child) => {
      const mark = schema.marks.link!.isInSet(child.marks);
      if (mark && !range.href) range.href = mark.attrs.href;
    });
    const box = view.coordsAtPos(range.from);
    openLinkEditor({ id: props.node.id, href: range.href, x: box.left, y: box.bottom }, (href) => {
      if (!view) return;
      const link = schema.marks.link!;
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
    const count = filterKinds(slash.query).length;
    if (count) slash.index = (slash.index + delta + count) % count;
    return true;
  }

  function chooseSlash() {
    const slash = slashHere();
    if (!slash) return false;
    const item = filterKinds(slash.query)[slash.index];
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
        crossSelectionPlugin,
        slashKeys,
        keymap({
          Enter: (s) => {
            const before = docToSpans(s.doc.cut(0, s.selection.from));
            const after = docToSpans(s.doc.cut(s.selection.to));
            void splitBlock(props.node.id, before, after);
            return true;
          },
          'Shift-Enter': (s, dispatch) => {
            dispatch?.(s.tr.replaceSelectionWith(schema.nodes.hard_break!.create()).scrollIntoView());
            return true;
          },
          Backspace: (s) => {
            if (!atStart(s)) return false;
            // Like Notion: Backspace at the start of a heading, pullquote, or list item first turns it into a plain paragraph.
            if (props.node.type !== 'paragraph') void convertBlock(props.node.id, 'paragraph', docToSpans(s.doc));
            else void mergeWithPrevious(props.node.id, docToSpans(s.doc));
            return true;
          },
          // Shift-↑/↓ on the first or last line extends a cross-block text selection; whole-block ranges start via Esc then Shift-↑/↓.
          'Shift-ArrowUp': (s, _d, v) => (v?.endOfTextblock('up') ? extendTextSelection(props.node.id, s.selection.anchor, -1) : false),
          'Shift-ArrowDown': (s, _d, v) => (v?.endOfTextblock('down') ? extendTextSelection(props.node.id, s.selection.anchor, 1) : false),
          // A second ⌘A, once all of this block's text is selected, selects every block.
          'Mod-a': (s) => (s.selection.from === 0 && s.selection.to === s.doc.content.size ? (selectAllBlocks(), true) : false),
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
        if (tr.selectionSet) setLastCursor(props.node.id, view.state.selection.anchor);
        if (tr.docChanged || tr.selectionSet) {
          updateSlash();
          updateToolbar();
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
        const before = from === 0 ? '' : textOf(editor.state, from - 1, from);
        if (text === '/' && (from === 0 || /\s/.test(before))) {
          const box = editor.coordsAtPos(from);
          state.slash = { id: props.node.id, from, query: '', x: box.left, y: box.bottom, index: 0 };
          setSlashPicker(pickSlash);
          return false;
        }
        // Markdown shortcuts: a known prefix at the very start of a paragraph or heading, then a space.
        const kind = text === ' ' && editor.state.selection.empty ? SHORTCUTS[textOf(editor.state, 0, from)] : undefined;
        if (kind && (props.node.type === 'paragraph' || props.node.type === 'heading')) {
          void convertBlock(props.node.id, kind, docToSpans(editor.state.doc.cut(to)));
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        focus: () => {
          select(props.node.id);
          if (view) setLastCursor(props.node.id, view.state.selection.anchor);
          updateToolbar();
          return false;
        },
        blur: () => {
          if (slashHere()) state.slash = null;
          if (state.toolbar?.id === props.node.id) state.toolbar = null;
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
          view.focus();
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
      const selection = view.state.selection;
      view.updateState(createState());
      const pos = Math.min(selection.from, view.state.doc.content.size);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    },
  );

  function applyFocus() {
    const target = state.focus;
    if (!view || !target || target.id !== props.node.id) return;
    state.focus = null;
    const doc = view.state.doc;
    const selection =
      target.pos === 'start'
        ? Selection.atStart(doc)
        : target.pos === 'end'
          ? Selection.atEnd(doc)
          : TextSelection.create(doc, Math.min(target.pos, doc.content.size));
    view.dispatch(view.state.tr.setSelection(selection));
    view.focus();
  }

  watch(() => state.focus, applyFocus);
</script>

<template>
  <component :is="tag" ref="host" class="text-block" :data-placeholder="node.type === 'heading' ? 'Heading' : node.type === 'listItem' ? 'List item' : 'Type / for blocks'" />
</template>
