<script setup lang="ts">
  // Context menu opened by clicking a block's ⠿ handle: convert, duplicate, reorder, or delete.
  import { computed } from 'vue';
  import { convertibleTargets } from '../blocks';
  import { canGroupBlocks, groupBlocks, convertNodeToKind, deleteBlock, duplicateBlocks, moveBy, state } from '../editor';

  const node = computed(() => (state.blockMenu ? state.graph?.nodes[state.blockMenu.id] : undefined));
  const targets = computed(() => (node.value ? convertibleTargets(node.value) : []));
  const position = computed(() => {
    const menu = state.blockMenu;
    if (!menu) return {};
    return {
      left: `${Math.max(12, Math.min(menu.x, window.innerWidth - 220))}px`,
      top: `${Math.max(12, Math.min(menu.y, window.innerHeight - 320))}px`,
    };
  });

  function close() {
    state.blockMenu = null;
  }
</script>

<template>
  <div v-if="state.blockMenu && node" class="block-menu" :style="position" @mousedown.prevent @click.stop>
    <div class="block-menu-actions">
      <button v-if="canGroupBlocks([node.id])" @click="groupBlocks([node.id]); close()">Group block</button>
      <button @click="duplicateBlocks([node.id]); close()">Duplicate</button>
      <button @click="moveBy(node.id, -1); close()">Move up</button>
      <button @click="moveBy(node.id, 1); close()">Move down</button>
      <button class="danger" @click="deleteBlock(node.id); close()">Delete</button>
    </div>
    <template v-if="targets.length">
      <p class="block-menu-label">Turn into</p>
      <div class="block-menu-turns">
        <button
          v-for="item in targets"
          :key="item.kind"
          @click="convertNodeToKind(node.id, item.kind); close()"
        >
          {{ item.label }}
        </button>
      </div>
    </template>
  </div>
</template>
