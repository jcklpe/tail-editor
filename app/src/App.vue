<script setup lang="ts">
  import { onBeforeUnmount, onMounted } from 'vue';
  import { TEXT_TYPES } from './graph';
  import { deleteBlock, focusBlock, insertParagraphAfter, moveBy, newDocument, openDocument, pickFolder, redo, restoreSession, select, state, undo } from './editor';
  import BlockItem from './components/BlockItem.vue';
  import DocumentTitle from './components/DocumentTitle.vue';
  import Inspector from './components/Inspector.vue';
  import SlashMenu from './components/SlashMenu.vue';
  import LinkEditor from './components/LinkEditor.vue';

  const isEditable = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

  // Block-level keys: they act on the selected block when focus is not inside a text field. Moving works while typing too.
  function onKeydown(event: KeyboardEvent) {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'z' && !event.defaultPrevented && !isEditable(event.target)) {
      event.preventDefault();
      void (event.shiftKey ? redo() : undo());
      return;
    }
    // A key a text block already handled (Enter in the slash menu, say) must not also act on the block selected as a result.
    if (event.defaultPrevented) return;
    const id = state.selected;
    const graph = state.graph;
    if (!id || !graph?.nodes[id]) return;
    if (mod && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      void moveBy(id, event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (isEditable(event.target)) return;
    const node = graph.nodes[id]!;
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      void deleteBlock(id);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (TEXT_TYPES.has(node.type)) focusBlock({ id, pos: 'end' });
      else void insertParagraphAfter(id);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const list = node.parent ? (graph.nodes[node.parent]?.children ?? []) : graph.doc.children;
      const next = list[list.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1)];
      if (next) select(next);
    } else if (event.key === 'Escape' && node.parent) {
      select(node.parent);
    }
  }

  onMounted(() => {
    void restoreSession();
    window.addEventListener('keydown', onKeydown);
  });
  onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="shell">
    <nav class="documents">
      <button class="folder" :title="state.dir" @click="pickFolder">{{ state.dir ? state.dir.split('/').slice(-2).join('/') : 'Open folder…' }}</button>
      <ul>
        <li v-for="doc in state.docs" :key="doc.path">
          <button :class="{ 'is-open': doc.path === state.path }" @click="openDocument(doc.path)">
            <span>{{ doc.title }}</span>
            <small>{{ doc.kind }}</small>
          </button>
        </li>
      </ul>
      <button v-if="state.dir" class="new-document" @click="newDocument">+ New document</button>
    </nav>

    <main class="canvas" @click="select(null)">
      <article v-if="state.graph" class="document">
        <DocumentTitle :key="state.path" />
        <BlockItem v-for="id in state.graph.doc.children" :id="id" :key="id" />
      </article>
      <p v-else class="empty">Open a folder of content graphs, then pick a document.</p>
    </main>

    <Inspector />
    <SlashMenu />
    <LinkEditor />

    <footer class="status">
      <span>{{ state.saving ? 'Saving…' : state.revision ? `Saved · ${state.revision}` : '' }}</span>
      <span v-if="state.status" class="status-note">{{ state.status }}</span>
      <span v-if="state.error" class="status-error">{{ state.error }}</span>
    </footer>
  </div>
</template>
