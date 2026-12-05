<script setup lang="ts">
  // The ⌘K link field. Enter applies, an empty address removes the link, Escape cancels.
  import { nextTick, ref, watch } from 'vue';
  import { applyLink, state } from '../editor';

  const input = ref<HTMLInputElement | null>(null);
  const value = ref('');

  watch(
    () => state.link,
    async (link) => {
      if (!link) return;
      value.value = link.href;
      await nextTick();
      input.value?.focus();
      input.value?.select();
    },
  );

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyLink(value.value.trim());
    } else if (event.key === 'Escape') {
      event.preventDefault();
      applyLink(null);
    }
  }
</script>

<template>
  <div v-if="state.link" class="link-editor" :style="{ left: `${state.link.x}px`, top: `${state.link.y + 6}px` }">
    <input ref="input" v-model="value" type="url" placeholder="Paste or type a link" spellcheck="false" @keydown.stop="onKeydown" />
    <button title="Apply (Enter)" @click="applyLink(value.trim())">Link</button>
    <button v-if="state.link.href" class="danger" title="Remove the link" @click="applyLink('')">Remove</button>
  </div>
</template>
