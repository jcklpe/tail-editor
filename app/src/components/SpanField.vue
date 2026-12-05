<script setup lang="ts">
  // A small rich-text field for a span list other than a block's main text, such as an image caption. It has the same marks as text blocks but no block keys: Enter leaves the field.
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { baseKeymap, toggleMark } from 'prosemirror-commands';
  import { keymap } from 'prosemirror-keymap';
  import { EditorState } from 'prosemirror-state';
  import { EditorView } from 'prosemirror-view';
  import type { Span } from '../graph';
  import { docToSpans, sameSpans, schema, spansToDoc } from '../spans';
  import { createTyporaPlugin } from '../typora';
  import { changedByBrowserHistory, redrawEditor, select, setFields, state } from '../editor';

  const props = defineProps<{ nodeId: string; field: string; placeholder: string; value?: Span[] }>();
  const emit = defineEmits<{ save: [spans: Span[]] }>();
  const host = ref<HTMLElement | null>(null);
  let view: EditorView | null = null;
  let timer: number | undefined;

  const spans = () => props.value ?? (state.graph?.nodes[props.nodeId]?.[props.field] as Span[] | undefined) ?? [];
  const create = () =>
    EditorState.create({
      doc: spansToDoc(spans(), state.graph?.assets),
      plugins: [
        createTyporaPlugin(),
        keymap({
          Enter: () => (view?.dom.blur(), true),
          Escape: () => (view?.dom.blur(), true),
          'Mod-b': toggleMark(schema.marks.strong!),
          'Mod-i': toggleMark(schema.marks.em!),
          'Mod-u': toggleMark(schema.marks.underline!),
          'Mod-e': toggleMark(schema.marks.code!),
          'Shift-Mod-x': toggleMark(schema.marks.s!),
        }),
        keymap(baseKeymap),
      ],
    });

  function save() {
    window.clearTimeout(timer);
    if (!view) return;
    const next = docToSpans(view.state.doc);
    if (!sameSpans(next, spans())) {
      if (props.value !== undefined) emit('save', next);
      else void setFields(props.nodeId, { [props.field]: next.length ? next : null });
    }
  }

  onMounted(() => {
    view = new EditorView({ mount: host.value! }, {
      state: create(),
      attributes: { class: 'span-field' },
      dispatchTransaction(tr) {
        if (!view) return;
        if (tr.docChanged && changedByBrowserHistory()) return redrawEditor(view);
        view.updateState(view.state.apply(tr));
        if (tr.docChanged) {
          window.clearTimeout(timer);
          timer = window.setTimeout(save, 600);
        }
      },
      handleDOMEvents: {
        focus: () => (select(props.nodeId), false),
        blur: () => (save(), false),
      },
    });
  });

  onBeforeUnmount(() => {
    save();
    view?.destroy();
    view = null;
  });

  // Outside changes (undo, an agent) replace the content when the field is not being edited.
  watch(spans, (incoming) => {
    if (view && !view.hasFocus() && !sameSpans(incoming, docToSpans(view.state.doc))) view.updateState(create());
  });
</script>

<template>
  <div ref="host" class="span-field-host" :data-placeholder="placeholder" @click.stop />
</template>
