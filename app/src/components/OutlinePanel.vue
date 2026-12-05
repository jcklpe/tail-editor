<script setup lang="ts">
  // Document Outline / TOC panel in the left sidebar.
  import { computed } from 'vue';
  import { focusBlock, state } from '../editor';
  import { plainText } from '../graph';
  import { allNodesInOrder } from '../selection';

  const headings = computed(() => {
    const graph = state.graph;
    if (!graph) return [];
    return allNodesInOrder(graph)
      .map((id) => graph.nodes[id]!)
      .filter((node) => node?.type === 'heading')
      .map((node) => ({
        id: node.id,
        level: Number(node.level ?? 2),
        text: plainText(node.inline) || 'Untitled heading',
      }));
  });

  function goTo(id: string) {
    focusBlock({ id, pos: 'start' });
    document.querySelector(`[data-node="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
</script>

<template>
  <div class="outline-panel">
    <p v-if="!headings.length" class="inspector-empty">No headings in this document.</p>
    <ul v-else class="outline-list">
      <li v-for="item in headings" :key="item.id" :style="{ paddingLeft: `${(item.level - 1) * 10}px` }">
        <button :class="{ 'is-open': state.selected === item.id }" @click="goTo(item.id)">
          <small>H{{ item.level }}</small>
          <span>{{ item.text }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
