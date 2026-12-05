<script setup lang="ts">
  // Settings for the selected block (plus Document metadata tab). Every control writes a store operation.
  import { computed, ref } from 'vue';
  import { convertibleTargets, type BlockKind } from '../blocks';
  import {
    addColumn,
    canGroupBlocks,
    groupBlocks,
    addGalleryImage,
    convertNodeToKind,
    deleteBlock,
    duplicateBlocks,
    insertParagraphAfter,
    moveBy,
    select,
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
        <button v-if="canGroupBlocks(state.range)" @click="groupBlocks(state.range)">Group selection</button>
        <button @click="duplicateBlocks()">Duplicate</button>
      </div>
    </template>

    <template v-else-if="node">
      <p class="inspector-label">Block</p>
      <p class="inspector-meta">{{ node.type }}<template v-if="node.parent"> · <button type="button" @click="select(node.parent)">Select parent</button></template></p>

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

      <label v-if="node.type === 'image'">
        Image float
        <select :value="style.align === 'left' || style.align === 'right' ? style.align : ''" @change="setStyle(node.id, 'align', ($event.target as HTMLSelectElement).value)">
          <option value="">In reading order</option>
          <option value="left">Left</option>
          <option value="right">Right</option>
        </select>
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
        <label v-if="style.align === 'left' || style.align === 'right'">
          Float image width (px or %)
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
        <div class="inspector-actions">
          <button type="button" @click="addGalleryImage(node.id)">+ Add image</button>
          <button type="button" @click="fileInput?.click()">+ Upload…</button>
          <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileUpload" />
        </div>
      </template>

      <template v-if="node.type === 'columns'">
        <div class="inspector-actions">
          <button type="button" @click="addColumn(node.id)">+ Add entry</button>
        </div>
      </template>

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
        <button class="node-id" title="Copy ID" @click="copyId">{{ node.id }}</button>
        <pre>{{ JSON.stringify(node, null, 2) }}</pre>
      </details>
    </template>
    <p v-else class="inspector-empty">Select a block to see its settings, or switch to the Document tab for metadata.</p>
  </aside>
</template>
