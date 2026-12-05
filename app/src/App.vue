<script setup lang="ts">
  import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { TEXT_TYPES } from './graph';
  import { FRAGMENT_TYPE, parseFragment } from './clipboard';
  import {
    copySelection,
    deleteSelection,
    extendSelection,
    focusBlock,
    insertParagraphAfter,
    moveSelectionBy,
    newDocument,
    openDocument,
    pasteAfterSelection,
    pickFolder,
    redo,
    restoreSession,
    select,
    selectAllBlocks,
    selectedBlocks,
    selectionAnchor,
    selectRange,
    state,
    undo,
  } from './editor';
  import BlockItem from './components/BlockItem.vue';
  import DocumentTitle from './components/DocumentTitle.vue';
  import Inspector from './components/Inspector.vue';
  import SlashMenu from './components/SlashMenu.vue';
  import LinkEditor from './components/LinkEditor.vue';

  // The clipboard catcher is a hidden field that holds focus while blocks are selected, because browsers send copy, cut and paste only to a focused field or a text selection. It does not count as a text field.
  const catcher = ref<HTMLTextAreaElement | null>(null);
  const isEditable = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    target !== catcher.value &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

  watch(
    () => [state.range.length, state.selected],
    async () => {
      await nextTick();
      const active = document.activeElement;
      if (!selectedBlocks().length || !catcher.value || (active !== document.body && active !== catcher.value && isEditable(active))) return;
      catcher.value.value = ' ';
      catcher.value.focus({ preventScroll: true });
      catcher.value.select();
    },
  );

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
    const graph = state.graph;
    const blocks = selectedBlocks();
    if (!graph || !blocks.length) return;
    if (mod && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      void moveSelectionBy(event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (isEditable(event.target)) return;
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectAllBlocks();
    } else if (event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      extendSelection(event.key === 'ArrowUp' ? -1 : 1);
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      deleteSelection();
    } else if (state.range.length) {
      // With several blocks selected, arrows collapse the selection to its first or last block and Escape clears it.
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        select(event.key === 'ArrowUp' ? blocks[0]! : blocks.at(-1)!);
      } else if (event.key === 'Escape') select(null);
    } else {
      const id = blocks[0]!;
      const node = graph.nodes[id]!;
      if (event.key === 'Enter') {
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
  }

  // Copy, cut and paste act on selected blocks when no text field has focus; inside a text block the editor handles them.
  function onClipboard(event: ClipboardEvent) {
    if (!event.clipboardData || isEditable(document.activeElement)) return;
    if (event.type === 'paste') {
      if (pasteAfterSelection(event.clipboardData, parseFragment(event.clipboardData.getData(FRAGMENT_TYPE)))) event.preventDefault();
    } else if (copySelection(event.clipboardData, event.type === 'cut')) event.preventDefault();
  }

  // Dragging from one block into another selects whole blocks, and Shift-click selects from the current block to the clicked one.
  const blockAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('.document [data-node]')?.dataset.node : undefined);
  let dragAnchor: string | undefined;
  let draggedRange = false;

  // The click that ends a block drag or a Shift-click would otherwise select the block under the pointer instead.
  function swallowNextClick() {
    window.addEventListener('click', (event) => event.stopPropagation(), { capture: true, once: true });
  }

  function onMouseDown(event: MouseEvent) {
    const target = event.target as Element;
    if (event.button !== 0 || target.closest('.handle, input, textarea, select, button')) return;
    const id = blockAt(target);
    const anchor = selectionAnchor();
    if (event.shiftKey && id && anchor && id !== anchor) {
      event.preventDefault();
      selectRange(anchor, id);
      swallowNextClick();
      return;
    }
    dragAnchor = id;
    draggedRange = false;
  }

  function onMouseMove(event: MouseEvent) {
    if (!dragAnchor || !(event.buttons & 1)) return;
    const id = blockAt(event.target);
    if (!id || (id === dragAnchor && !draggedRange)) return;
    draggedRange = true;
    document.body.classList.add('is-selecting-blocks');
    selectRange(dragAnchor, id);
  }

  function onMouseUp() {
    if (draggedRange) swallowNextClick();
    document.body.classList.remove('is-selecting-blocks');
    dragAnchor = undefined;
    draggedRange = false;
  }

  onMounted(() => {
    void restoreSession();
    window.addEventListener('keydown', onKeydown);
    for (const type of ['copy', 'cut', 'paste'] as const) document.addEventListener(type, onClipboard);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
    for (const type of ['copy', 'cut', 'paste'] as const) document.removeEventListener(type, onClipboard);
    window.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
  });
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

    <textarea ref="catcher" class="clipboard-catcher" aria-hidden="true" tabindex="-1" />

    <footer class="status">
      <span>{{ state.saving ? 'Saving…' : state.revision ? `Saved · ${state.revision}` : '' }}</span>
      <span v-if="state.status" class="status-note">{{ state.status }}</span>
      <span v-if="state.error" class="status-error">{{ state.error }}</span>
    </footer>
  </div>
</template>
