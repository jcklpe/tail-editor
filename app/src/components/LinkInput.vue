<script setup lang="ts">
  // Unified link input: searches workspace documents for stable docId references or accepts any external URL / path.
  import { computed, ref, watch } from 'vue';
  import { docInternalUrl, state } from '../editor';
  import type { DocumentSummary } from '../backend';

  export interface LinkValue {
    url: string;
    docId?: string;
    label?: string;
  }

  const props = defineProps<{
    modelValue?: unknown;
    placeholder?: string;
  }>();

  const emit = defineEmits<{
    'update:modelValue': [value: LinkValue | null];
  }>();

  function parseModel(raw: unknown): LinkValue {
    if (!raw) return { url: '' };
    if (typeof raw === 'string') return { url: raw };
    if (typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      return {
        url: typeof obj.url === 'string' ? obj.url : '',
        docId: typeof obj.docId === 'string' && obj.docId ? obj.docId : undefined,
        label: typeof obj.label === 'string' && obj.label ? obj.label : undefined,
      };
    }
    return { url: '' };
  }

  const draft = ref('');
  const open = ref(false);

  watch(
    () => props.modelValue,
    (val) => {
      draft.value = parseModel(val).url;
    },
    { immediate: true },
  );

  const currentDocId = computed(() => parseModel(props.modelValue).docId);
  const linkedDoc = computed(() =>
    currentDocId.value ? state.docs.find((d) => d.slug === currentDocId.value || d.path === currentDocId.value) : undefined,
  );

  const suggestions = computed<DocumentSummary[]>(() => {
    const q = draft.value.trim().toLowerCase();
    const docs = state.docs.filter((d) => d.kind !== 'settings');
    if (!q || /^https?:\/\//i.test(q)) return docs.slice(0, 6);
    const cleaned = q.replace(/^\/+/, '');
    return docs
      .filter((d) => d.title.toLowerCase().includes(cleaned) || d.slug.toLowerCase().includes(cleaned) || docInternalUrl(d).toLowerCase().includes(q))
      .slice(0, 8);
  });

  function commitRaw() {
    const url = draft.value.trim();
    if (!url) {
      emit('update:modelValue', null);
      return;
    }
    const exact = state.docs.find((d) => d.kind !== 'settings' && (docInternalUrl(d) === url || d.slug === url));
    if (exact) {
      emit('update:modelValue', { url: docInternalUrl(exact), docId: exact.slug, label: exact.title || exact.slug });
      draft.value = docInternalUrl(exact);
    } else {
      emit('update:modelValue', { url });
    }
  }

  function pickDoc(doc: DocumentSummary) {
    const url = docInternalUrl(doc);
    draft.value = url;
    open.value = false;
    emit('update:modelValue', { url, docId: doc.slug, label: doc.title || doc.slug });
  }

  function clearLink() {
    draft.value = '';
    open.value = false;
    emit('update:modelValue', null);
  }

  function onBlur() {
    window.setTimeout(() => {
      open.value = false;
      commitRaw();
    }, 150);
  }
</script>

<template>
  <div class="link-input-wrap" @click.stop>
    <div class="link-input-row">
      <input
        v-model="draft"
        class="link-input-control"
        :placeholder="placeholder || 'URL or search document…'"
        @focus="open = true"
        @blur="onBlur"
        @keydown.enter.prevent="open = false; commitRaw()"
        @keydown.escape.prevent="open = false"
      />
      <button v-if="draft" type="button" class="btn-mini btn-ghost" title="Clear link" @mousedown.prevent="clearLink">×</button>
    </div>
    <p v-if="linkedDoc" class="link-doc-badge">Linked: {{ linkedDoc.title || linkedDoc.slug }} ({{ linkedDoc.kind }})</p>
    <div v-if="open && suggestions.length" class="link-suggestions" role="listbox">
      <button
        v-for="doc in suggestions"
        :key="doc.path"
        type="button"
        class="link-suggestion-item"
        @mousedown.prevent="pickDoc(doc)"
      >
        <span>{{ doc.title || doc.slug }}</span>
        <small>{{ doc.kind }} · {{ docInternalUrl(doc) }}</small>
      </button>
    </div>
  </div>
</template>
