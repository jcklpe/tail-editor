<script setup lang="ts">
  // Content-level metadata editor: kind, slug, date, excerpt, featured image, and page metadata.
  import { computed, ref } from 'vue';
  import { plainText } from '../graph';
  import { commitOps, liveDocUrl, mediaSrc, openEditorSettings, openLiveDoc, renameCurrentSlug, setDocFields, startFrontendServer, state, uploadMediaFile } from '../editor';
  import DateField from './DateField.vue';
  import FieldControl from './FieldControl.vue';
  import Icon from './Icon.vue';
  import SelectField from './SelectField.vue';

  const doc = computed(() => state.graph?.doc);
  const BUILTIN_DOC_KEYS = new Set([
    'date',
    'excerpt',
    'featured',
    'canonicalUrl',
    'uri',
    'displayHeading',
    'displayDescription',
    'seoDescription',
  ]);
  const extraContentFields = computed(() => {
    const kind = doc.value?.kind === 'case-study' ? 'caseStudy' : doc.value?.kind;
    const ct = state.siteTheme.contentTypes.find((c) => c.kind === kind);
    return (ct?.fields ?? []).filter((f) => !BUILTIN_DOC_KEYS.has(f.key));
  });
  const liveHref = computed(() => liveDocUrl());
  const featuredAsset = computed(() => {
    const id = doc.value?.featured;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });

  const slugDraft = ref('');
  const featuredUpload = ref<HTMLInputElement | null>(null);

  const dateInputValue = computed(() => {
    const raw = typeof doc.value?.date === 'string' ? doc.value.date.trim() : '';
    const match = /^\d{4}-\d{2}-\d{2}/.exec(raw);
    return match ? match[0] : '';
  });

  const wordCount = computed(() => {
    const graph = state.graph;
    if (!graph) return 0;
    let count = 0;
    for (const node of Object.values(graph.nodes)) {
      const text = node.inline ? plainText(node.inline) : typeof node.text === 'string' ? node.text : '';
      const words = text.trim().split(/\s+/).filter(Boolean);
      count += words.length;
    }
    return count;
  });

  function onPreviewButtonClick() {
    if (state.frontendStatus.reachable) {
      void openLiveDoc();
    } else if (state.frontendStarting || state.frontendStatus.managedRunning) {
      void openEditorSettings();
    } else {
      void startFrontendServer();
    }
  }

  function setDocAssetUrl(field: 'featured', src: string) {
    const graph = state.graph;
    if (!graph) return;
    const trimmed = src.trim();
    if (!trimmed) {
      setDocFields({ [field]: null });
      return;
    }
    const existing = Object.values(graph.assets).find((a) => a.src === trimmed);
    if (existing) {
      setDocFields({ [field]: existing.id });
      return;
    }
    const fallback = 'featured';
    const name = trimmed.split(/[?#]/)[0]!.split('/').pop() ?? fallback;
    const base = `asset-${name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || fallback}`;
    let id = base;
    for (let n = 2; graph.assets[id]; n++) id = `${base}-${n}`;
    void commitOps([
      { op: 'setAsset', id, asset: { src: trimmed, alt: '' } },
      { op: 'setDoc', fields: { [field]: id } },
    ]);
  }

  function onFeaturedFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void uploadMediaFile(file, { kind: 'featured' });
  }
</script>

<template>
  <div v-if="doc" class="doc-settings">
    <div class="doc-settings-head">
      <div>
        <p class="inspector-label">Content</p>
        <p class="doc-word-count">{{ wordCount.toLocaleString() }} {{ wordCount === 1 ? 'word' : 'words' }}</p>
      </div>
      <button
        v-if="liveHref"
        type="button"
        class="inline-link-btn"
        :title="state.frontendStatus.reachable ? `Open ${liveHref}` : `${state.serverUrl || 'http://127.0.0.1:3001'} → ${liveHref}`"
        @click="onPreviewButtonClick"
      >
        <Icon :name="state.frontendStatus.reachable ? 'external-link' : state.frontendStarting || state.frontendStatus.managedRunning ? 'refresh' : 'play'" :size="13" />
        {{
          state.frontendStatus.reachable
            ? 'View live preview'
            : state.frontendStarting || state.frontendStatus.managedRunning
              ? 'Starting local preview…'
              : 'Start local preview'
        }}
      </button>
    </div>

    <label>
      Slug &amp; file name
      <div class="inline-row">
        <textarea
          class="slug-input"
          rows="2"
          :value="slugDraft || doc.slug"
          @input="slugDraft = ($event.target as HTMLTextAreaElement).value"
          @keydown.enter.prevent="renameCurrentSlug(slugDraft || doc.slug); slugDraft = ''"
        />
        <button type="button" class="btn-with-icon" @click="renameCurrentSlug(slugDraft || doc.slug); slugDraft = ''"><Icon name="rename" />Rename</button>
      </div>
    </label>

    <div class="inspector-field">
      <span class="inspector-field-title">Content type</span>
      <SelectField
        aria-label="Content type"
        :model-value="doc.kind === 'case-study' ? 'caseStudy' : doc.kind"
        :options="[
          { value: 'post', label: 'post' },
          { value: 'caseStudy', label: 'caseStudy' },
          { value: 'page', label: 'page' },
        ]"
        @update:model-value="setDocFields({ kind: $event })"
      />
    </div>

    <template v-if="doc.kind !== 'settings'">
      <div class="inspector-field">
        <span class="inspector-field-title">Date</span>
        <DateField
          :model-value="dateInputValue"
          @change="setDocFields({ date: $event || null })"
        />
      </div>

      <label>
        Excerpt
        <textarea
          :value="String(doc.excerpt ?? '')"
          rows="3"
          placeholder="Short summary for cards and previews"
          @change="setDocFields({ excerpt: ($event.target as HTMLTextAreaElement).value.trim() || null })"
        />
      </label>

      <p class="inspector-label">Featured Image</p>
      <img v-if="featuredAsset" class="doc-featured-preview" :src="mediaSrc(featuredAsset.src)" :alt="featuredAsset.alt ?? ''" />
      <div class="inline-row">
        <button class="upload-btn btn-with-icon" type="button" @click="featuredUpload?.click()"><Icon name="upload" />{{ featuredAsset ? 'Replace image…' : 'Upload featured image…' }}</button>
        <button v-if="featuredAsset" class="upload-btn btn-with-icon danger" type="button" @click="setDocFields({ featured: null })"><Icon name="trash" />Remove</button>
      </div>
      <input ref="featuredUpload" type="file" accept="image/*" hidden @change="onFeaturedFile" />
    </template>

    <template v-if="doc.kind === 'post'">
      <label>
        Canonical URL
        <input :value="String(doc.canonicalUrl ?? '')" type="url" placeholder="Cross-post URL (optional)" @change="setDocFields({ canonicalUrl: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
    </template>

    <template v-if="doc.kind === 'page'">
      <p class="inspector-label">Page Metadata</p>
      <label>
        Page URI
        <input :value="String(doc.uri ?? '')" placeholder="/about/" @change="setDocFields({ uri: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>
      <label>
        Display heading
        <textarea :value="String(doc.displayHeading ?? '')" rows="2" @change="setDocFields({ displayHeading: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <label>
        Display description
        <textarea :value="String(doc.displayDescription ?? '')" rows="2" @change="setDocFields({ displayDescription: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <label>
        SEO description
        <textarea :value="String(doc.seoDescription ?? '')" rows="2" @change="setDocFields({ seoDescription: ($event.target as HTMLTextAreaElement).value || null })" />
      </label>
      <p v-if="doc.template" class="inspector-meta">Template: <code>{{ doc.template }}</code></p>
    </template>

    <template v-if="extraContentFields.length">
      <p class="inspector-label">Theme Fields</p>
      <label v-for="field in extraContentFields" :key="field.key">
        <span v-if="field.type !== 'boolean'">{{ field.label }}</span>
        <FieldControl
          :field="field"
          :model-value="(doc as Record<string, unknown>)[field.key]"
          @update:model-value="setDocFields({ [field.key]: $event })"
        />
      </label>
    </template>
  </div>
</template>
