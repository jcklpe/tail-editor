<script setup lang="ts">
  // The block menu opened by typing `/`. Keys are handled by the text block that opened it; this only draws the choices and takes clicks.
  import { computed } from 'vue';
  import { pickFromSlash, slashChoices, state } from '../editor';
  import Icon from './Icon.vue';

  const items = computed(() => (state.slash ? slashChoices(state.slash.query) : []));
  const position = computed(() => {
    const slash = state.slash;
    if (!slash) return {};
    const below = slash.y + 340 < window.innerHeight;
    const left = Math.max(12, Math.min(slash.x, window.innerWidth - 360));
    return below ? { left: `${left}px`, top: `${slash.y + 6}px` } : { left: `${left}px`, bottom: `${window.innerHeight - slash.y + 28}px` };
  });

  function iconForKind(kind: string): string {
    const icons: Record<string, string> = {
      link: 'link',
      footnote: 'footnote',
      image: 'image',
      gallery: 'grid',
      video: 'video',
      audio: 'audio',
      file: 'file',
      embed: 'embed',
      table: 'table',
      details: 'details',
      accordion: 'accordion',
      group: 'group',
      repeater: 'layout-rows',
      collection: 'masonry',
      pullquote: 'quote',
      footnotes: 'footnote',
    };
    return icons[kind] ?? 'group';
  }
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
      <Icon class="slash-item-icon" :name="iconForKind(item.kind)" :size="16" />
      <span class="slash-item-copy">
        <span class="slash-item-label">{{ item.label }}</span>
        <small class="slash-item-hint">{{ item.hint }}</small>
      </span>
    </button>
  </div>
</template>
