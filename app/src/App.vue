<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { plainText, TEXT_TYPES } from './graph';
  import { FRAGMENT_TYPE, parseFragment } from './clipboard';
  import { parseRichPaste } from './paste';
  import {
    collapseTextSelection,
    copySelection,
    deleteDoc,
    deleteSelection,
    duplicateDoc,
    extendSelection,
    extendTextSelection,
    focusBlock,
    getEditorView,
    getLastCursor,
    insertParagraphAfter,
    moveSelectionBy,
    newDocument,
    openDocument,
    pasteAfterSelection,
    pasteOverTextSelection,
    pickFolder,
    redo,
    replaceTextSelection,
    restoreSession,
    select,
    selectAllBlocks,
    selectedBlocks,
    selectionAnchor,
    selectRange,
    selectTextRange,
    splitTextSelection,
    state,
    undo,
  } from './editor';
  import { canonicalCursorPos } from './typora';
  import { TextSelection } from 'prosemirror-state';
  import type { TextEndpoint } from './selection';
  import BlockItem from './components/BlockItem.vue';
  import BlockMenu from './components/BlockMenu.vue';
  import DocumentTitle from './components/DocumentTitle.vue';
  import FindBar from './components/FindBar.vue';
  import FormatToolbar from './components/FormatToolbar.vue';
  import Inspector from './components/Inspector.vue';
  import LinkEditor from './components/LinkEditor.vue';
  import OutlinePanel from './components/OutlinePanel.vue';
  import SlashMenu from './components/SlashMenu.vue';

  const navTab = ref<'docs' | 'outline'>('docs');
  const search = ref('');
  const kindFilter = ref('all');
  const newKind = ref('post');

  const normalizeKind = (kind: string) => (kind === 'case-study' ? 'caseStudy' : kind);

  const filteredDocs = computed(() => {
    const q = search.value.trim().toLowerCase();
    return state.docs.filter((doc) => {
      if (kindFilter.value !== 'all' && normalizeKind(doc.kind) !== kindFilter.value) return false;
      if (!q) return true;
      return doc.title.toLowerCase().includes(q) || doc.slug.toLowerCase().includes(q);
    });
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

  // The clipboard catcher is a hidden field that holds focus while blocks are selected, because browsers send copy, cut and paste only to a focused field or a text selection. It does not count as a text field.
  const catcher = ref<HTMLTextAreaElement | null>(null);
  const isEditable = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    target !== catcher.value &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

  watch(
    () => [state.range.length, state.selected, state.textRange],
    async () => {
      await nextTick();
      const active = document.activeElement;
      if ((!selectedBlocks().length && !state.textRange) || !catcher.value || (active !== document.body && active !== catcher.value && isEditable(active))) return;
      catcher.value.value = ' ';
      catcher.value.focus({ preventScroll: true });
      catcher.value.select();
    },
    { deep: true },
  );

  // Block-level keys: they act on the selected block or cross-block text selection when focus is not inside a text field. Moving works while typing too.
  function onKeydown(event: KeyboardEvent) {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      state.findOpen = !state.findOpen;
      return;
    }
    if (mod && event.key.toLowerCase() === 'z' && !event.defaultPrevented && !isEditable(event.target)) {
      event.preventDefault();
      void (event.shiftKey ? redo() : undo());
      return;
    }
    // A key a text block already handled (Enter in the slash menu, say) must not also act on the block selected as a result.
    if (event.defaultPrevented) return;
    const graph = state.graph;
    if (!graph) return;

    if (state.textRange && !isEditable(event.target)) {
      if (mod && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        selectAllBlocks();
      } else if (event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        extendTextSelection(state.textRange.head.id, state.textRange.head.pos, event.key === 'ArrowUp' ? -1 : 1);
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        replaceTextSelection([]);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        splitTextSelection();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        collapseTextSelection('end');
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault();
        collapseTextSelection('start');
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault();
        collapseTextSelection('end');
      } else if (event.key.length === 1 && !mod && !event.altKey) {
        event.preventDefault();
        replaceTextSelection([{ text: event.key }]);
      }
      return;
    }

    const blocks = selectedBlocks();
    if (!blocks.length) return;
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

  // Copy, cut and paste act on selected blocks or cross-block text selection when no text field has focus; inside a text block the editor handles them.
  function onClipboard(event: ClipboardEvent) {
    if (!event.clipboardData || isEditable(document.activeElement)) return;
    if (event.type === 'paste') {
      const fragment =
        parseFragment(event.clipboardData.getData(FRAGMENT_TYPE)) ??
        parseRichPaste(event.clipboardData.getData('text/html'), event.clipboardData.getData('text/plain'));
      if (state.textRange) {
        if (pasteOverTextSelection(event.clipboardData, fragment)) event.preventDefault();
      } else if (pasteAfterSelection(event.clipboardData, fragment)) {
        event.preventDefault();
      }
    } else if (copySelection(event.clipboardData, event.type === 'cut')) {
      event.preventDefault();
    }
  }

  // Dragging across text blocks selects text; dragging from a non-text block or block margin selects whole blocks. Shift-click follows the same rule.
  const blockAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('.document [data-node]')?.dataset.node : undefined);
  const textBlockAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('.text-block')?.closest<HTMLElement>('[data-node]')?.dataset.node : undefined;
  let dragAnchor: string | undefined;
  let dragTextAnchor: TextEndpoint | undefined;
  let draggedRange = false;

  // The click that ends a block drag or a Shift-click would otherwise select the block under the pointer instead.
  function swallowNextClick() {
    window.addEventListener('click', (event) => event.stopPropagation(), { capture: true, once: true });
  }

  function posInTextBlock(id: string, clientX: number, clientY: number): number | null {
    const view = getEditorView(id);
    if (!view) return null;
    const raw = view.posAtCoords({ left: clientX, top: clientY })?.pos ?? null;
    return raw === null ? null : canonicalCursorPos(view.state, raw);
  }

  function onMouseDown(event: MouseEvent) {
    const target = event.target as Element;
    if (state.blockMenu && !target.closest('.block-menu, .handle')) state.blockMenu = null;
    if (event.button !== 0 || target.closest('.handle, .insert-btn, .block-menu, .format-toolbar, input, textarea, select, button')) return;
    const textId = textBlockAt(target);
    const id = blockAt(target);
    const cursor = getLastCursor();
    if (event.shiftKey && textId && cursor && cursor.id !== textId && !state.range.length) {
      const headPos = posInTextBlock(textId, event.clientX, event.clientY);
      if (headPos !== null) {
        event.preventDefault();
        selectTextRange(cursor, { id: textId, pos: headPos });
        swallowNextClick();
        return;
      }
    }
    const anchor = selectionAnchor();
    if (event.shiftKey && id && anchor && id !== anchor) {
      event.preventDefault();
      selectRange(anchor, id);
      swallowNextClick();
      return;
    }
    if (textId) {
      const pos = posInTextBlock(textId, event.clientX, event.clientY) ?? getEditorView(textId)?.state.selection.from ?? 0;
      dragTextAnchor = { id: textId, pos };
      dragAnchor = undefined;
    } else {
      dragTextAnchor = undefined;
      dragAnchor = id;
    }
    draggedRange = false;
  }

  function onMouseMove(event: MouseEvent) {
    if (!(event.buttons & 1)) return;
    if (dragTextAnchor) {
      const targetId = textBlockAt(event.target) ?? blockAt(event.target);
      if (!targetId) return;
      if (targetId === dragTextAnchor.id) {
        if (state.textRange) {
          state.textRange = null;
          const view = getEditorView(targetId);
          const pos = posInTextBlock(targetId, event.clientX, event.clientY);
          if (view && pos !== null) {
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, dragTextAnchor.pos, pos)));
            view.focus();
          }
        }
        return;
      }
      const headPos = posInTextBlock(targetId, event.clientX, event.clientY);
      if (headPos !== null) {
        draggedRange = true;
        document.body.classList.add('is-selecting-blocks');
        selectTextRange(dragTextAnchor, { id: targetId, pos: headPos });
      }
      return;
    }
    if (!dragAnchor) return;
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
    dragTextAnchor = undefined;
    draggedRange = false;
  }

  function confirmDelete(path: string, title: string) {
    if (window.confirm(`Delete "${title || path}" from disk?`)) void deleteDoc(path);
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

      <div class="sidebar-tabs">
        <button :class="{ 'is-active': navTab === 'docs' }" @click="navTab = 'docs'">Docs ({{ state.docs.length }})</button>
        <button :class="{ 'is-active': navTab === 'outline' }" @click="navTab = 'outline'">Outline</button>
      </div>

      <template v-if="navTab === 'docs'">
        <div v-if="state.dir" class="doc-filters">
          <input v-model="search" class="doc-search" placeholder="Filter documents…" />
          <select v-model="kindFilter" class="doc-kind-filter">
            <option value="all">All kinds</option>
            <option value="post">post</option>
            <option value="caseStudy">caseStudy</option>
            <option value="page">page</option>
            <option value="settings">settings</option>
          </select>
        </div>

        <ul>
          <li v-for="doc in filteredDocs" :key="doc.path" class="doc-row">
            <button class="doc-btn" :class="{ 'is-open': doc.path === state.path }" @click="openDocument(doc.path)">
              <span>{{ doc.title || doc.slug }}</span>
              <small>{{ doc.kind }}</small>
            </button>
            <span class="doc-row-actions">
              <button type="button" title="Duplicate" @click.stop="duplicateDoc(doc.path)">⧉</button>
              <button type="button" class="danger" title="Delete" @click.stop="confirmDelete(doc.path, doc.title)">×</button>
            </span>
          </li>
        </ul>

        <div v-if="state.dir" class="new-doc-row">
          <button class="new-document" @click="newDocument(newKind)">+ New {{ newKind }}</button>
          <select v-model="newKind" class="new-doc-kind" title="Kind for new document">
            <option value="post">post</option>
            <option value="caseStudy">caseStudy</option>
            <option value="page">page</option>
          </select>
        </div>
      </template>

      <OutlinePanel v-else />
    </nav>

    <main class="canvas" @click="select(null)">
      <FindBar />
      <article v-if="state.graph" class="document">
        <DocumentTitle :key="state.path" />
        <BlockItem v-for="id in state.graph.doc.children" :id="id" :key="id" />
      </article>
      <p v-else class="empty">Open a folder of content graphs, then pick a document.</p>
    </main>

    <Inspector />
    <FormatToolbar />
    <BlockMenu />
    <SlashMenu />
    <LinkEditor />

    <textarea ref="catcher" class="clipboard-catcher" aria-hidden="true" tabindex="-1" />

    <footer class="status">
      <span>{{ state.saving ? 'Saving…' : state.revision ? `Saved · ${state.revision}` : '' }}</span>
      <span v-if="state.graph" class="status-note">{{ wordCount }} words</span>
      <button v-if="state.graph" class="status-btn" type="button" @click="state.findOpen = !state.findOpen">Find (⌘F)</button>
      <span v-if="state.status" class="status-note">{{ state.status }}</span>
      <span v-if="state.error" class="status-error">{{ state.error }}</span>
    </footer>
  </div>
</template>
