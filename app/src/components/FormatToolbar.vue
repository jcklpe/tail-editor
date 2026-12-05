<script setup lang="ts">
  // Floating formatting toolbar shown above a non-empty text selection inside a text block.
  import { computed, ref } from 'vue';
  import { runToolbarAction, state, uploadMediaFile } from '../editor';

  const fileInput = ref<HTMLInputElement | null>(null);
  const position = computed(() => {
    const bar = state.toolbar;
    if (!bar) return {};
    const top = Math.max(8, bar.y - 42);
    const left = Math.max(12, Math.min(bar.x, window.innerWidth - 430));
    return { left: `${left}px`, top: `${top}px` };
  });

  const markButtons = [
    { mark: 'strong', label: 'B', title: 'Bold (⌘B)' },
    { mark: 'em', label: 'I', title: 'Italic (⌘I)' },
    { mark: 'underline', label: 'U', title: 'Underline (⌘U)' },
    { mark: 's', label: 'S', title: 'Strikethrough (⌘⇧X)' },
    { mark: 'code', label: '</>', title: 'Code (⌘E)' },
    { mark: 'kbd', label: 'kbd', title: 'Keyboard key (⌘⇧K)' },
    { mark: 'sup', label: 'x²', title: 'Superscript' },
    { mark: 'sub', label: 'x₂', title: 'Subscript' },
    { mark: 'highlight', label: 'Hi', title: 'Highlight (⌘⇧H)' },
  ];

  function onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file && state.toolbar) void uploadMediaFile(file, { kind: 'inlineImage', blockId: state.toolbar.id });
  }
</script>

<template>
  <div v-if="state.toolbar" class="format-toolbar" :style="position" @mousedown.prevent>
    <button
      v-for="btn in markButtons"
      :key="btn.mark"
      :class="{ 'is-active': state.toolbar.marks[btn.mark] }"
      :title="btn.title"
      @click="runToolbarAction({ kind: 'mark', mark: btn.mark })"
    >
      {{ btn.label }}
    </button>
    <span class="toolbar-sep" />
    <button :class="{ 'is-active': state.toolbar.hasLink }" title="Link (⌘K)" @click="runToolbarAction({ kind: 'link' })">Link</button>
    <button title="Insert footnote" @click="runToolbarAction({ kind: 'footnote' })">fn</button>
    <button title="Insert inline image" @click="fileInput?.click()">Img</button>
    <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />
  </div>
</template>
