<script setup lang="ts">
  // The document title, edited in place. It saves on blur or Enter; Enter then moves into the first text block.
  import { ref, watch } from 'vue';
  import { focusBlock, setTitle, state } from '../editor';
  import { TEXT_TYPES } from '../graph';

  const el = ref<HTMLElement | null>(null);
  const title = () => state.graph?.doc.title ?? '';

  // Only rewrite the text when it is not being edited, so the cursor never jumps.
  watch(title, (value) => {
    if (el.value && document.activeElement !== el.value && el.value.textContent !== value) el.value.textContent = value;
  });

  function save() {
    const text = (el.value?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text) setTitle(text);
    else if (el.value) el.value.textContent = title();
  }

  function onEnter() {
    save();
    const first = state.graph?.doc.children.find((id) => TEXT_TYPES.has(state.graph!.nodes[id]?.type ?? ''));
    if (first) focusBlock({ id: first, pos: 'start' });
  }
</script>

<template>
  <h1
    ref="el"
    class="document-title"
    contenteditable="plaintext-only"
    spellcheck="true"
    data-placeholder="Untitled"
    @blur="save"
    @keydown.enter.prevent="onEnter"
    @keydown.esc.prevent="($event.target as HTMLElement).blur()"
    v-text="title()"
  />
</template>
