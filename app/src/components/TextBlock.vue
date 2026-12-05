<script setup lang="ts">
  // One ProseMirror editor per text block. The block layer around it (selection, moving, settings) lives in BlockItem and the editor actions.
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { baseKeymap, toggleMark } from 'prosemirror-commands';
  import { keymap } from 'prosemirror-keymap';
  import { EditorState, Selection, TextSelection } from 'prosemirror-state';
  import { EditorView } from 'prosemirror-view';
  import type { GraphNode } from '../graph';
  import { docToSpans, sameSpans, schema, spansToDoc } from '../spans';
  import { focusNeighbour, mergeWithPrevious, redo, select, splitBlock, state, undo, updateText } from '../editor';

  const props = defineProps<{ node: GraphNode; tag: string }>();
  const host = ref<HTMLElement | null>(null);
  let view: EditorView | null = null;
  // Span lists this editor produced itself. Saves echo them back later; anything else came from outside (an agent, a merge) and replaces the content.
  const emitted = new Set<string>();

  const atStart = (s: EditorState) => s.selection.empty && s.selection.from === 0;
  const atEnd = (s: EditorState) => s.selection.empty && s.selection.to === s.doc.content.size;

  function createState() {
    return EditorState.create({
      doc: spansToDoc(props.node.inline, state.graph?.assets),
      plugins: [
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
            void mergeWithPrevious(props.node.id, docToSpans(s.doc));
            return true;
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
        view.updateState(view.state.apply(tr));
        if (tr.docChanged) {
          const spans = docToSpans(view.state.doc);
          emitted.add(JSON.stringify(spans));
          updateText(props.node.id, spans);
        }
      },
      handleDOMEvents: {
        focus: () => {
          select(props.node.id);
          return false;
        },
      },
    });
    applyFocus();
  });

  onBeforeUnmount(() => {
    view?.destroy();
    view = null;
  });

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
  <component :is="tag" ref="host" class="text-block" :data-placeholder="node.type === 'heading' ? 'Heading' : 'Type something'" />
</template>
