<script setup lang="ts">
  // Settings for the selected block (plus Document metadata tab). Every control writes a store operation.
  import { computed, ref } from 'vue';
  import { convertibleTargets, type BlockKind } from '../blocks';
  import {
    addColumn,
    addGalleryImage,
    convertNodeToKind,
    deleteBlock,
    duplicateBlocks,
    insertParagraphAfter,
    moveBy,
    setEmbedUrl,
    setFields,
    setImageSource,
    setMediaTextSource,
    setStyle,
    setVideoSource,
    state,
    updateAsset,
    uploadMediaFile,
  } from '../editor';
  import { orderedTextRange } from '../selection';
  import DocSettings from './DocSettings.vue';

  const tab = ref<'block' | 'doc'>('block');
  const fileInput = ref<HTMLInputElement | null>(null);
  const node = computed(() => (state.selected ? state.graph?.nodes[state.selected] : undefined));
  const style = computed(() => (node.value?.style ?? {}) as Record<string, unknown>);
  const asset = computed(() => {
    const id = node.value?.asset;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const textRangeCount = computed(() => (state.graph && state.textRange ? (orderedTextRange(state.graph, state.textRange)?.textBlocks.length ?? 0) : 0));
  const targets = computed(() => (node.value ? convertibleTargets(node.value) : []));
  const alignments = ['', 'left', 'right', 'center', 'wide', 'full'];

  const PANEL_STYLES = [
    { value: '', label: 'Default' },
    { value: 'is-style-editorial-panel', label: 'Editorial panel' },
    { value: 'is-style-project-overview', label: 'Project overview' },
    { value: 'is-style-research-panel', label: 'Illustrated research' },
    { value: 'is-style-entity-map', label: 'Entity / action map' },
    { value: 'is-style-impact-panel', label: 'Illustrated impact' },
    { value: 'is-style-problem-solution', label: 'Problems and solutions' },
    { value: 'is-style-process-panel', label: 'Process stages' },
    { value: 'is-style-timeline', label: 'Timeline (columns)' },
  ];

  const activePreset = computed(() => {
    const current = String(style.value.className ?? '').split(/\s+/);
    return PANEL_STYLES.find((p) => p.value && current.includes(p.value))?.value ?? '';
  });

  function setPanelPreset(preset: string) {
    if (!node.value) return;
    const classes = String(style.value.className ?? '')
      .split(/\s+/)
      .filter((c) => c && !PANEL_STYLES.some((p) => p.value === c));
    if (preset) classes.unshift(preset);
    void setStyle(node.value.id, 'className', classes.join(' '));
  }

  function copyId() {
    if (node.value) void navigator.clipboard?.writeText(node.value.id);
  }

  function onFileUpload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !node.value) return;
    if (node.value.type === 'gallery' || node.value.type === 'megaGallery') {
      void uploadMediaFile(file, { kind: 'gallery', id: node.value.id });
    } else {
      void uploadMediaFile(file, { kind: 'node', id: node.value.id });
    }
  }
</script>

<template>
  <aside class="inspector">
    <div v-if="state.graph" class="inspector-tabs">
      <button :class="{ 'is-active': tab === 'block' }" @click="tab = 'block'">Block</button>
      <button :class="{ 'is-active': tab === 'doc' }" @click="tab = 'doc'">Document</button>
    </div>

    <DocSettings v-if="tab === 'doc' && state.graph" />

    <template v-else-if="textRangeCount">
      <p class="inspector-label">Text across {{ textRangeCount }} blocks</p>
      <p class="inspector-meta">Type or press Backspace to replace and join them, ⌘C and ⌘X to copy and cut, Esc to clear.</p>
    </template>

    <template v-else-if="state.range.length">
      <p class="inspector-label">{{ state.range.length }} blocks selected</p>
      <p class="inspector-meta">Delete removes them, ⌘C and ⌘X copy and cut, ⇧↑/↓ change the selection, ⌘⇧↑/↓ move them.</p>
      <div class="inspector-actions">
        <button @click="duplicateBlocks()">Duplicate</button>
      </div>
    </template>

    <template v-else-if="node">
      <p class="inspector-label">Block</p>
      <button class="node-id" title="Copy ID" @click="copyId">{{ node.id }}</button>
      <p class="inspector-meta">{{ node.type }}<template v-if="node.parent"> · in {{ node.parent }}</template></p>

      <label v-if="targets.length">
        Turn into
        <select value="" @change="($event.target as HTMLSelectElement).value && convertNodeToKind(node.id, ($event.target as HTMLSelectElement).value as BlockKind)">
          <option value="">Keep {{ node.type }}</option>
          <option v-for="t in targets" :key="t.kind" :value="t.kind">{{ t.label }}</option>
        </select>
      </label>

      <label v-if="node.type === 'heading'">
        Level
        <select :value="node.level" @change="setFields(node.id, { level: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="level in [1, 2, 3, 4, 5, 6]" :key="level" :value="level">H{{ level }}</option>
        </select>
      </label>

      <label v-if="node.type === 'heading'">
        Anchor ID
        <input :value="node.anchor ?? ''" placeholder="e.g. starting-small" @change="setFields(node.id, { anchor: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>

      <label>
        Alignment
        <select :value="style.align ?? ''" @change="setStyle(node.id, 'align', ($event.target as HTMLSelectElement).value)">
          <option v-for="value in alignments" :key="value" :value="value">{{ value || 'none' }}</option>
        </select>
      </label>

      <label v-if="node.type === 'group' || node.type === 'columns'">
        Panel style
        <select :value="activePreset" @change="setPanelPreset(($event.target as HTMLSelectElement).value)">
          <option v-for="preset in PANEL_STYLES" :key="preset.value" :value="preset.value">{{ preset.label }}</option>
        </select>
      </label>

      <label>
        Class
        <input
          :value="style.className ?? ''"
          placeholder="e.g. is-style-impact-panel"
          @change="setStyle(node.id, 'className', ($event.target as HTMLInputElement).value.trim())"
        />
      </label>

      <template v-if="node.type === 'image' || node.type === 'mediaText'">
        <label>
          Image URL
          <input
            :value="asset?.src ?? ''"
            type="text"
            placeholder="https://… or media/…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : node.type === 'mediaText'
                  ? setMediaTextSource(node.id, ($event.target as HTMLInputElement).value.trim())
                  : setImageSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
        <button class="upload-btn" type="button" @click="fileInput?.click()">Upload local image…</button>
        <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileUpload" />
        <label v-if="asset">
          Alt text
          <textarea
            :value="String(asset.alt ?? '')"
            rows="3"
            placeholder="Describe the image for people who cannot see it"
            @change="updateAsset(asset.id, { alt: ($event.target as HTMLTextAreaElement).value.trim() })"
          />
        </label>
      </template>

      <template v-if="node.type === 'image'">
        <label>
          Width (px or %)
          <input :value="style.width ?? ''" placeholder="e.g. 320px or 50%" @change="setStyle(node.id, 'width', ($event.target as HTMLInputElement).value.trim())" />
        </label>
        <label>
          Link URL
          <input :value="node.href ?? ''" type="url" placeholder="https://…" @change="setFields(node.id, { href: ($event.target as HTMLInputElement).value.trim() || null })" />
        </label>
      </template>

      <template v-if="node.type === 'video'">
        <label>
          Video URL
          <input
            :value="asset?.src ?? ''"
            type="text"
            placeholder="https://… or media/…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : setVideoSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
        <button class="upload-btn" type="button" @click="fileInput?.click()">Upload local video…</button>
        <input ref="fileInput" type="file" accept="video/*" hidden @change="onFileUpload" />
      </template>

      <template v-if="node.type === 'embed'">
        <label>
          Embed URL
          <input :value="node.url ?? ''" type="url" placeholder="https://…" @change="setEmbedUrl(node.id, ($event.target as HTMLInputElement).value)" />
        </label>
        <label>
          Provider
          <input :value="node.provider ?? ''" placeholder="youtube, vimeo, sketchfab" @change="setFields(node.id, { provider: ($event.target as HTMLInputElement).value.trim() || null })" />
        </label>
      </template>

      <template v-if="node.type === 'gallery' || node.type === 'megaGallery'">
        <label>
          Columns
          <input
            :value="style.columns ?? 3"
            type="number"
            min="1"
            max="6"
            @change="setStyle(node.id, 'columns', Math.max(1, Math.min(6, Number(($event.target as HTMLInputElement).value) || 3)))"
          />
        </label>
        <label v-if="node.type === 'gallery'" class="checkbox-row">
          <input type="checkbox" :checked="style.imageCrop !== false" @change="setStyle(node.id, 'imageCrop', ($event.target as HTMLInputElement).checked ? null : false)" />
          Crop thumbnails
        </label>
        <div class="inspector-actions">
          <button type="button" @click="addGalleryImage(node.id)">+ Add image</button>
          <button type="button" @click="fileInput?.click()">+ Upload…</button>
          <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileUpload" />
        </div>
      </template>

      <template v-if="node.type === 'columns'">
        <div class="inspector-actions">
          <button type="button" @click="addColumn(node.id)">+ Add column</button>
        </div>
      </template>

      <label v-if="node.type === 'column'">
        Column width
        <input :value="style.width ?? ''" placeholder="e.g. 40% or 280px" @change="setStyle(node.id, 'width', ($event.target as HTMLInputElement).value.trim())" />
      </label>

      <label v-if="node.type === 'mediaText'">
        Media width (%)
        <input
          :value="style.mediaWidth ?? 50"
          type="number"
          min="15"
          max="85"
          @change="setStyle(node.id, 'mediaWidth', Math.max(15, Math.min(85, Number(($event.target as HTMLInputElement).value) || 50)))"
        />
      </label>

      <label v-if="node.type === 'code'">
        Language
        <input :value="node.language ?? ''" @change="setFields(node.id, { language: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>

      <div class="inspector-actions">
        <button title="Move up (⌘⇧↑)" @click="moveBy(node.id, -1)">↑</button>
        <button title="Move down (⌘⇧↓)" @click="moveBy(node.id, 1)">↓</button>
        <button title="Duplicate block" @click="duplicateBlocks([node.id])">Dup</button>
        <button title="Add a paragraph after" @click="insertParagraphAfter(node.id)">+ ¶</button>
        <button class="danger" title="Delete block" @click="deleteBlock(node.id)">Delete</button>
      </div>

      <details>
        <summary>Stored node</summary>
        <pre>{{ JSON.stringify(node, null, 2) }}</pre>
      </details>
    </template>
    <p v-else class="inspector-empty">Select a block to see its settings, or switch to the Document tab for metadata.</p>
  </aside>
</template>
