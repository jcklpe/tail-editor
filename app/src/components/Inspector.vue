<script setup lang="ts">
  // Settings for the selected block. Every control writes a store operation.
  import { computed } from 'vue';
  import { deleteBlock, insertParagraphAfter, moveBy, setFields, setImageSource, setStyle, state, updateAsset } from '../editor';
  import { orderedTextRange } from '../selection';

  const node = computed(() => (state.selected ? state.graph?.nodes[state.selected] : undefined));
  const textRangeCount = computed(() => (state.graph && state.textRange ? (orderedTextRange(state.graph, state.textRange)?.textBlocks.length ?? 0) : 0));
  const style = computed(() => (node.value?.style ?? {}) as Record<string, unknown>);
  const asset = computed(() => {
    const id = node.value?.asset;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const alignments = ['', 'left', 'right', 'center', 'wide', 'full'];

  function copyId() {
    if (node.value) void navigator.clipboard?.writeText(node.value.id);
  }
</script>

<template>
  <aside class="inspector">
    <template v-if="textRangeCount">
      <p class="inspector-label">Text across {{ textRangeCount }} blocks</p>
      <p class="inspector-meta">Type or press Backspace to replace and join them, ⌘C and ⌘X to copy and cut, Esc to clear.</p>
    </template>
    <template v-else-if="state.range.length">
      <p class="inspector-label">{{ state.range.length }} blocks selected</p>
      <p class="inspector-meta">Delete removes them, ⌘C and ⌘X copy and cut, ⇧↑/↓ change the selection, ⌘⇧↑/↓ move them.</p>
    </template>
    <template v-else-if="node">
      <p class="inspector-label">Block</p>
      <button class="node-id" title="Copy ID" @click="copyId">{{ node.id }}</button>
      <p class="inspector-meta">{{ node.type }}<template v-if="node.parent"> · in {{ node.parent }}</template></p>

      <label v-if="node.type === 'heading'">
        Level
        <select :value="node.level" @change="setFields(node.id, { level: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="level in [1, 2, 3, 4, 5, 6]" :key="level" :value="level">H{{ level }}</option>
        </select>
      </label>

      <label>
        Alignment
        <select :value="style.align ?? ''" @change="setStyle(node.id, 'align', ($event.target as HTMLSelectElement).value)">
          <option v-for="value in alignments" :key="value" :value="value">{{ value || 'none' }}</option>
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

      <template v-if="node.type === 'image'">
        <label>
          Image URL
          <input
            :value="asset?.src ?? ''"
            type="url"
            placeholder="https://…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : setImageSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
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

      <label v-if="node.type === 'code'">
        Language
        <input :value="node.language ?? ''" @change="setFields(node.id, { language: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>

      <div class="inspector-actions">
        <button title="Move up (⌘⇧↑)" @click="moveBy(node.id, -1)">↑</button>
        <button title="Move down (⌘⇧↓)" @click="moveBy(node.id, 1)">↓</button>
        <button title="Add a paragraph after" @click="insertParagraphAfter(node.id)">+ ¶</button>
        <button class="danger" title="Delete block" @click="deleteBlock(node.id)">Delete</button>
      </div>

      <details>
        <summary>Stored node</summary>
        <pre>{{ JSON.stringify(node, null, 2) }}</pre>
      </details>
    </template>
    <p v-else class="inspector-empty">Select a block to see its settings. Press Esc while typing to select the block you are in.</p>
  </aside>
</template>
