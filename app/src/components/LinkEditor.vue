<script setup lang="ts">
  // The ⌘K link field. Autocompletes workspace documents (internal URLs) or accepts any external URL.
  import { computed, nextTick, ref, watch } from 'vue';
  import { applyLink, docInternalUrl, state } from '../editor';
  import type { DocumentSummary } from '../backend';
  import Icon from './Icon.vue';

  const input = ref<HTMLInputElement | null>(null);
  const value = ref('');
  const activeIdx = ref(-1);

  const suggestions = computed<DocumentSummary[]>(() => {
    const q = value.value.trim().toLowerCase();
    if (/^(https?:|mailto:|tel:|#)/i.test(q)) return [];
    const cleaned = q.replace(/^\/+/, '');
    const docs = state.docs.filter((d) => d.kind !== 'settings');
    if (!cleaned) return docs.slice(0, 6);
    return docs
      .filter(
        (d) =>
          d.title.toLowerCase().includes(cleaned) ||
          d.slug.toLowerCase().includes(cleaned) ||
          docInternalUrl(d).toLowerCase().includes(q),
      )
      .slice(0, 8);
  });

  watch(
    () => state.link,
    async (link) => {
      if (!link) return;
      value.value = link.href;
      activeIdx.value = -1;
      await nextTick();
      input.value?.focus();
      input.value?.select();
    },
  );

  watch(suggestions, () => {
    activeIdx.value = -1;
  });

  function pickDoc(doc: DocumentSummary) {
    applyLink(docInternalUrl(doc));
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' && suggestions.value.length) {
      event.preventDefault();
      activeIdx.value = (activeIdx.value + 1) % suggestions.value.length;
    } else if (event.key === 'ArrowUp' && suggestions.value.length) {
      event.preventDefault();
      activeIdx.value = (activeIdx.value - 1 + suggestions.value.length) % suggestions.value.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeIdx.value >= 0 && suggestions.value[activeIdx.value]) {
        pickDoc(suggestions.value[activeIdx.value]!);
        return;
      }
      applyLink(value.value.trim());
    } else if (event.key === 'Escape') {
      event.preventDefault();
      applyLink(null);
    }
  }
</script>

<template>
  <div v-if="state.link" class="link-editor-wrap" :style="{ left: `${state.link.x}px`, top: `${state.link.y + 6}px` }">
    <div class="link-editor">
      <input ref="input" v-model="value" type="text" placeholder="URL or search post / page…" spellcheck="false" @keydown.stop="onKeydown" />
      <button type="button" class="btn-with-icon" title="Apply (Enter)" @click="applyLink(value.trim())"><Icon name="link" />Link</button>
      <button v-if="state.link.href" type="button" class="btn-with-icon danger" title="Remove the link" @click="applyLink('')"><Icon name="trash" />Remove</button>
    </div>
    <div v-if="suggestions.length" class="link-editor-suggestions" role="listbox">
      <button
        v-for="(doc, idx) in suggestions"
        :key="doc.path"
        type="button"
        class="link-suggestion-item"
        :class="{ 'is-active': idx === activeIdx }"
        @mousedown.prevent="pickDoc(doc)"
      >
        <span>{{ doc.title || doc.slug }}</span>
        <small>{{ doc.kind }} · {{ docInternalUrl(doc) }}</small>
      </button>
    </div>
  </div>
</template>
