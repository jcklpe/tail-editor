<script setup lang="ts">
  // The block menu opened by typing `/`. Keys are handled by the text block that opened it; this only draws the choices and takes clicks.
  import { computed } from 'vue';
  import { filterKinds } from '../blocks';
  import { pickFromSlash, state } from '../editor';

  const items = computed(() => (state.slash ? filterKinds(state.slash.query) : []));
  const position = computed(() => {
    const slash = state.slash;
    if (!slash) return {};
    const below = slash.y + 320 < window.innerHeight;
    return below ? { left: `${slash.x}px`, top: `${slash.y + 6}px` } : { left: `${slash.x}px`, bottom: `${window.innerHeight - slash.y + 28}px` };
  });
</script>

<template>
  <div v-if="state.slash" class="slash-menu" :style="position" role="listbox" @mousedown.prevent>
    <p v-if="!items.length" class="slash-empty">No matching blocks</p>
    <button
      v-for="(item, index) in items"
      :key="item.kind"
      class="slash-item"
      :class="{ 'is-active': index === state.slash.index }"
      role="option"
      :aria-selected="index === state.slash.index"
      @mouseenter="state.slash.index = index"
      @click="pickFromSlash(item.kind)"
    >
      <span>{{ item.label }}</span>
      <small>{{ item.hint }}</small>
    </button>
  </div>
</template>
