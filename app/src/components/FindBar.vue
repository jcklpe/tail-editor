<script setup lang="ts">
  // In-document Find & Replace across text, code, and footnote blocks.
  import { computed, nextTick, ref, watch } from 'vue';
  import { commitOps, focusBlock, select, state } from '../editor';
  import { plainText, type Op, type Span } from '../graph';
  import { allNodesInOrder } from '../selection';
  import Icon from './Icon.vue';

  const findInput = ref<HTMLInputElement | null>(null);
  const query = ref('');
  const replaceWith = ref('');
  const active = ref(0);

  interface Match {
    id: string;
    field: 'inline' | 'text';
    preview: string;
  }

  const matches = computed<Match[]>(() => {
    const q = query.value.trim().toLowerCase();
    const graph = state.graph;
    if (!q || !graph) return [];
    const out: Match[] = [];
    for (const id of allNodesInOrder(graph)) {
      const node = graph.nodes[id];
      if (!node) continue;
      if (Array.isArray(node.inline)) {
        const text = plainText(node.inline as Span[]);
        if (text.toLowerCase().includes(q)) out.push({ id, field: 'inline', preview: text.slice(0, 48) });
      } else if (node.type === 'code' && typeof node.text === 'string' && node.text.toLowerCase().includes(q)) {
        out.push({ id, field: 'text', preview: node.text.slice(0, 48) });
      }
    }
    return out;
  });

  watch(
    () => state.findOpen,
    async (open) => {
      if (!open) return;
      await nextTick();
      findInput.value?.focus();
      findInput.value?.select();
    },
  );

  function jump(delta: number) {
    if (!matches.value.length) return;
    active.value = (active.value + delta + matches.value.length) % matches.value.length;
    const hit = matches.value[active.value]!;
    if (hit.field === 'inline') focusBlock({ id: hit.id, pos: 'start' });
    else select(hit.id);
    document.querySelector(`[data-node="${hit.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function replaceAll() {
    const q = query.value;
    const graph = state.graph;
    if (!q || !graph) return;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    const ops: Op[] = [];
    for (const hit of matches.value) {
      const node = graph.nodes[hit.id];
      if (!node) continue;
      if (hit.field === 'text' && typeof node.text === 'string') {
        ops.push({ op: 'setFields', node: hit.id, fields: { text: node.text.replace(re, replaceWith.value) } });
      } else if (Array.isArray(node.inline)) {
        const next = (node.inline as Span[]).map((span) => ('text' in span ? { ...span, text: span.text.replace(re, replaceWith.value) } : span));
        ops.push({ op: 'setInline', node: hit.id, inline: next });
      }
    }
    if (ops.length) void commitOps(ops);
  }
</script>

<template>
  <div v-if="state.findOpen" class="find-bar" @keydown.esc.stop="state.findOpen = false">
    <input ref="findInput" v-model="query" placeholder="Find in document…" @keydown.enter.prevent="jump(1)" />
    <span class="find-count">{{ matches.length ? `${(active % matches.length) + 1}/${matches.length}` : '0' }}</span>
    <button type="button" title="Previous" @click="jump(-1)"><Icon name="arrow-up" /></button>
    <button type="button" title="Next" @click="jump(1)"><Icon name="arrow-down" /></button>
    <input v-model="replaceWith" placeholder="Replace with…" />
    <button type="button" class="btn-with-icon" :disabled="!matches.length" @click="replaceAll"><Icon name="replace" />Replace all</button>
    <button type="button" title="Close (Esc)" @click="state.findOpen = false"><Icon name="close" /></button>
  </div>
</template>
