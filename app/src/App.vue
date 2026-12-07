<script setup lang="ts">
  import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { TEXT_TYPES } from './graph';
  import { FRAGMENT_TYPE, parseFragment } from './clipboard';
  import { parseRichPaste } from './paste';
  import {
    appendParagraphAtEnd,
    collapseTextSelection,
    copyCurrentToClipboard,
    copySelection,
    deleteDoc,
    deleteSelection,
    duplicateBlocks,
    duplicateDoc,
    exitTextToBlock,
    extendSelection,
    extendTextSelection,
    focusBlock,
    getEditorView,
    getLastCursor,
    insertNoteAtCursor,
    insertParagraphAfter,
    liveDocUrl,
    moveSelectionBy,
    newDocument,
    openDocument,
    openEditorSettings,
    openLiveDoc,
    pasteAfterSelection,
    pasteOverTextSelection,
    pickFolder,
    redo,
    refreshFrontendStatus,
    refreshWorkspace,
    replaceTextSelection,
    restoreSession,
    select,
    selectAllBlocks,
    selectAllTextInBlock,
    selectedBlocks,
    selectionAnchor,
    selectRange,
    selectTextRange,
    splitTextSelection,
    startFrontendServer,
    state,
    toggleEditorSettings,
    toggleSiteSettings,
    undo,
  } from './editor';
  import { canonicalCursorPos } from './typora';
  import { TextSelection } from 'prosemirror-state';
  import type { TextEndpoint } from './selection';
  import BlockItem from './components/BlockItem.vue';
  import BlockMenu from './components/BlockMenu.vue';
  import DocumentTitle from './components/DocumentTitle.vue';
  import EditorSettingsView from './components/EditorSettingsView.vue';
  import FindBar from './components/FindBar.vue';
  import FootnoteModal from './components/FootnoteModal.vue';
  import FormatToolbar from './components/FormatToolbar.vue';
  import Icon from './components/Icon.vue';
  import Inspector from './components/Inspector.vue';
  import LinkEditor from './components/LinkEditor.vue';
  import OutlinePanel from './components/OutlinePanel.vue';
  import SelectField from './components/SelectField.vue';
  import SiteSettingsView from './components/SiteSettingsView.vue';
  import SlashMenu from './components/SlashMenu.vue';
  import { iconForDocKind, listDocKindOptions, normalizeDocKind } from './docKinds';

  const navTab = ref<'docs' | 'outline'>('docs');
  const search = ref('');
  const kindFilter = ref('all');
  const newKind = ref('post');
  const templateMenuOpen = ref(false);
  const availableTemplates = computed(() =>
    state.siteTheme.templates.filter((t) => (t.kind || 'page') === newKind.value),
  );
  watch(newKind, () => {
    templateMenuOpen.value = false;
  });
  function onCreateClick() {
    if (availableTemplates.value.length > 0) {
      templateMenuOpen.value = !templateMenuOpen.value;
      return;
    }
    void newDocument(newKind.value);
  }
  const bottomComposerEl = ref<HTMLElement | null>(null);
  let lastModABlockId: string | null = null;

  function loadBool(key: string, fallback: boolean): boolean {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : raw === 'true';
    } catch {
      return fallback;
    }
  }
  function loadNum(key: string, fallback: number, min: number, max: number): number {
    try {
      const n = Number(localStorage.getItem(key));
      return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
    } catch {
      return fallback;
    }
  }
  function savePref(key: string, val: string) {
    try {
      localStorage.setItem(key, val);
    } catch {}
  }

  const leftOpen = ref(loadBool('tailless.leftOpen', false));
  const rightOpen = ref(loadBool('tailless.rightOpen', false));
  const leftWidth = ref(loadNum('tailless.leftWidth', 280, 220, 440));
  const rightWidth = ref(loadNum('tailless.rightWidth', 320, 280, 500));
  const isMacTauri =
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window &&
    /Mac/i.test(navigator.platform || navigator.userAgent);
  const liveHref = computed(() => liveDocUrl());

  interface ScopeCommand {
    label: string;
    title: string;
    action: () => void;
  }

  const selectionScope = computed<{ label: string; commands: ScopeCommand[] } | null>(() => {
    const graph = state.graph;
    if (!graph) return null;
    if (state.textSelectionScope) {
      const id = state.textSelectionScope.id;
      return state.textSelectionScope.allSelected
        ? {
            label: 'Block text selected',
            commands: [
              { label: '⌘A Select entire block', title: 'Select entire block wrapper', action: () => exitTextToBlock(id) },
              { label: '⌘C Copy text', title: 'Copy block text', action: () => void copyCurrentToClipboard() },
            ],
          }
        : {
            label: 'Inside block text',
            commands: [
              { label: 'Insert note [*]', title: 'Insert footnote or margin note at cursor (or type [*])', action: () => insertNoteAtCursor(id) },
              { label: '⌘A Select block text', title: 'Select all text inside this block', action: () => selectAllTextInBlock(id) },
              { label: 'Esc Select block', title: 'Exit text editing and select entire block', action: () => exitTextToBlock(id) },
            ],
          };
    }
    if (state.textRange) {
      return {
        label: 'Cross-block text selected',
        commands: [
          { label: '⌘C Copy', title: 'Copy selected text across blocks', action: () => void copyCurrentToClipboard() },
          { label: 'Del Remove', title: 'Delete selected text across blocks', action: () => replaceTextSelection([]) },
          { label: '⌘A All blocks', title: 'Select all blocks in document', action: () => selectAllBlocks() },
        ],
      };
    }
    if (state.range.length) {
      return {
        label: `${state.range.length} blocks selected`,
        commands: [
          { label: 'Duplicate', title: 'Duplicate selected blocks', action: () => duplicateBlocks() },
          { label: '⌘C Copy', title: 'Copy selected blocks', action: () => void copyCurrentToClipboard() },
          { label: 'Del Remove', title: 'Delete selected blocks', action: () => deleteSelection() },
          { label: 'Esc Clear', title: 'Clear selection', action: () => select(null) },
        ],
      };
    }
    if (state.selected) {
      const selectedId = state.selected;
      const node = graph.nodes[selectedId];
      const parent = node?.parent ? graph.nodes[node.parent] : undefined;
      if (parent) {
        const parentLabel = parent.type === 'gallery' ? 'gallery' : parent.type;
        return {
          label: parent.type === 'gallery' ? 'Gallery item selected' : `Nested ${node?.type} selected`,
          commands: [
            { label: `⌘A Select entire ${parentLabel}`, title: `Select parent ${parentLabel}`, action: () => select(parent.id) },
            { label: 'Duplicate', title: 'Duplicate selected item', action: () => duplicateBlocks([selectedId]) },
            { label: '⌘C Copy', title: 'Copy selected item', action: () => void copyCurrentToClipboard() },
          ],
        };
      }
      return {
        label: node?.type === 'gallery' ? 'Entire gallery selected' : 'Entire block selected',
        commands: [
          { label: 'Duplicate', title: 'Duplicate selected block', action: () => duplicateBlocks([selectedId]) },
          { label: '⌘C Copy', title: 'Copy selected block', action: () => void copyCurrentToClipboard() },
          { label: '⌘A All blocks', title: 'Select all blocks in document', action: () => selectAllBlocks() },
        ],
      };
    }
    return {
      label: 'No block selected',
      commands: [{ label: '⌘A All blocks', title: 'Select all blocks in document', action: () => selectAllBlocks() }],
    };
  });

  function setLeftOpen(open: boolean) {
    leftOpen.value = open;
    savePref('tailless.leftOpen', String(open));
  }
  function setRightOpen(open: boolean) {
    rightOpen.value = open;
    savePref('tailless.rightOpen', String(open));
  }
  function startSidebarResize(side: 'left' | 'right', event: MouseEvent) {
    const startX = event.clientX;
    const startWidth = side === 'left' ? leftWidth.value : rightWidth.value;
    const onMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      if (side === 'left') leftWidth.value = Math.max(220, Math.min(440, Math.round(startWidth + dx)));
      else rightWidth.value = Math.max(280, Math.min(500, Math.round(startWidth - dx)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      savePref(side === 'left' ? 'tailless.leftWidth' : 'tailless.rightWidth', String(side === 'left' ? leftWidth.value : rightWidth.value));
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function onBottomComposerInput() {
    const el = bottomComposerEl.value;
    if (!el) return;
    const text = (el.textContent ?? '').replace(/\n/g, '');
    if (!text) return;
    const rect = el.getBoundingClientRect();
    el.textContent = '';
    el.blur();
    if (text.startsWith('/')) {
      appendParagraphAtEnd({ slashAt: { x: rect.left, y: rect.bottom } });
    } else {
      appendParagraphAtEnd({ text });
    }
  }
  function onBottomComposerEnter() {
    const el = bottomComposerEl.value;
    if (!el) return;
    el.textContent = '';
    el.blur();
    appendParagraphAtEnd();
  }
  function onBottomComposerBlur() {
    const el = bottomComposerEl.value;
    if (el && !(el.textContent ?? '').trim()) el.textContent = '';
  }

  watch(
    () => state.selected,
    (id) => {
      if (id !== lastModABlockId) lastModABlockId = null;
    },
  );

  const docKindValues = computed(() => listDocKindOptions(state.siteTheme.contentTypes, state.docs));
  const kindFilterOptions = computed(() => [
    { value: 'all', label: 'All types' },
    ...docKindValues.value.map((k) => ({ value: k, label: k })),
  ]);
  const newKindOptions = computed(() => docKindValues.value.map((k) => ({ value: k, label: k })));

  const filteredDocs = computed(() => {
    const q = search.value.trim().toLowerCase();
    return state.docs.filter((doc) => {
      if (doc.kind === 'settings') return false;
      if (kindFilter.value !== 'all' && normalizeDocKind(doc.kind) !== kindFilter.value) return false;
      if (!q) return true;
      return doc.title.toLowerCase().includes(q) || doc.slug.toLowerCase().includes(q);
    });
  });

  const contentDocCount = computed(() => state.docs.filter((doc) => doc.kind !== 'settings').length);

  const isPreviewStarting = computed(() => state.frontendStarting || (state.frontendStatus.managedRunning && !state.frontendStatus.reachable));

  function onStatusPreviewClick() {
    if (state.frontendStatus.reachable) {
      void openLiveDoc();
    } else if (isPreviewStarting.value) {
      void openEditorSettings();
    } else {
      void startFrontendServer();
    }
  }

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
      if (!state.range.length && state.selected) {
        const selectedNode = graph.nodes[state.selected];
        if (selectedNode?.parent) {
          lastModABlockId = null;
          select(selectedNode.parent);
        } else if (lastModABlockId !== state.selected) {
          lastModABlockId = state.selected;
        } else {
          lastModABlockId = null;
          selectAllBlocks();
        }
      } else {
        selectAllBlocks();
      }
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
    if (event.button !== 0 || target.closest('.handle, .insert-btn, .gutter-move-btn, .block-menu, .format-toolbar, .sidebar-resizer, .sidebar-reveal, .sidebar-hide-btn, .bottom-composer, .modal-backdrop, .date-popover, .select-field, .container-header, sup.fn, input, textarea, select, button')) return;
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

  let statusPollTimer: number | undefined;

  onMounted(() => {
    void restoreSession();
    statusPollTimer = window.setInterval(() => {
      if (state.frontendDir || state.liveUrl || state.serverUrl) void refreshFrontendStatus();
    }, 3500);
    window.addEventListener('keydown', onKeydown);
    for (const type of ['copy', 'cut', 'paste'] as const) document.addEventListener(type, onClipboard);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  });
  onBeforeUnmount(() => {
    window.clearInterval(statusPollTimer);
    window.removeEventListener('keydown', onKeydown);
    for (const type of ['copy', 'cut', 'paste'] as const) document.removeEventListener(type, onClipboard);
    window.removeEventListener('mousedown', onMouseDown, true);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
  });
</script>

<template>
  <div
    class="shell"
    :class="{ 'is-mac-tauri': isMacTauri }"
    :style="{
      '--left-w': leftOpen ? `${leftWidth}px` : '0px',
      '--right-w': rightOpen ? `${rightWidth}px` : '0px',
    }"
  >
    <div v-if="leftOpen" class="documents-shell">
      <nav class="documents">
        <div class="sidebar-header-bar" :data-tauri-drag-region="isMacTauri ? '' : null">
          <span class="sidebar-field-label" :data-tauri-drag-region="isMacTauri ? '' : null">Content path</span>
          <button
            type="button"
            class="sidebar-hide-btn icon-btn btn-ghost btn-compact"
            title="Hide left sidebar"
            aria-label="Hide left sidebar"
            @click="setLeftOpen(false)"
          >
            <Icon name="panel-left-close" :size="16" />
          </button>
        </div>
        <div class="sidebar-top">
          <button
            class="folder btn-with-icon"
            :title="state.dir ? `Open content folder (current: ${state.dir})` : 'Open a folder of content graphs'"
            @click="pickFolder"
          >
            <Icon name="folder" />
            <span>{{ state.dir ? state.dir.split('/').slice(-2).join('/') : 'Open folder…' }}</span>
          </button>
          <button
            type="button"
            class="icon-btn btn-compact sidebar-refresh-btn"
            title="Refresh folder and open document"
            aria-label="Refresh folder and open document"
            @click="refreshWorkspace()"
          >
            <Icon name="refresh" :size="16" />
          </button>
        </div>

        <div class="sidebar-tabs">
          <button :class="{ 'is-active': navTab === 'docs' }" @click="navTab = 'docs'">Content ({{ contentDocCount }})</button>
          <button :class="{ 'is-active': navTab === 'outline' }" @click="navTab = 'outline'">Page outline</button>
        </div>

        <template v-if="navTab === 'docs'">
          <div v-if="state.dir" class="doc-filters">
            <input v-model="search" class="doc-search" placeholder="Filter documents…" />
            <SelectField
              v-model="kindFilter"
              aria-label="Content type filter"
              button-class="doc-kind-filter"
              :options="kindFilterOptions"
            />
          </div>

          <ul>
            <li v-for="doc in filteredDocs" :key="doc.path" class="doc-row">
              <button class="doc-btn" :class="{ 'is-open': doc.path === state.path }" @click="openDocument(doc.path)">
                <span class="doc-btn-main">
                  <Icon
                    v-if="iconForDocKind(doc.kind, state.siteTheme.contentTypes)"
                    :name="iconForDocKind(doc.kind, state.siteTheme.contentTypes)!"
                    :size="14"
                    class="doc-btn-icon"
                  />
                  <span class="doc-btn-title">{{ doc.title || doc.slug }}</span>
                </span>
                <small class="doc-btn-kind">{{ normalizeDocKind(doc.kind) }}</small>
              </button>
              <span class="doc-row-actions">
                <button type="button" title="Duplicate" @click.stop="duplicateDoc(doc.path)"><Icon name="duplicate" :size="14" /></button>
                <button type="button" class="danger" title="Delete" @click.stop="confirmDelete(doc.path, doc.title)"><Icon name="trash" :size="14" /></button>
              </span>
            </li>
          </ul>

          <div v-if="state.dir && templateMenuOpen && availableTemplates.length" class="template-picker-menu" role="menu">
            <p class="template-picker-title">Choose a template</p>
            <button
              v-for="tpl in availableTemplates"
              :key="tpl.id"
              type="button"
              class="template-picker-item"
              @click="templateMenuOpen = false; void newDocument(newKind, tpl)"
            >
              <span>{{ tpl.label || tpl.id }}</span>
              <small>{{ tpl.id }}</small>
            </button>
          </div>
          <div v-if="state.dir" class="new-doc-row">
            <button class="new-document btn-with-icon" @click="onCreateClick"><Icon name="plus" />New {{ newKind }}</button>
            <SelectField
              v-model="newKind"
              aria-label="Content type for new document"
              title="Content type for new document"
              button-class="new-doc-kind"
              :options="newKindOptions"
            />
          </div>
        </template>

        <OutlinePanel v-else />
      </nav>
      <div class="sidebar-resizer sidebar-resizer--left" title="Resize left sidebar" @mousedown.prevent="startSidebarResize('left', $event)" />
    </div>

    <main class="canvas" @click="select(null)">
      <div v-if="isMacTauri" class="canvas-drag-strip" data-tauri-drag-region />
      <button
        v-if="!leftOpen"
        type="button"
        class="sidebar-reveal sidebar-reveal--left icon-btn btn-ghost btn-compact"
        title="Show left sidebar"
        aria-label="Show left sidebar"
        @click.stop="setLeftOpen(true)"
      >
        <Icon name="panel-left-open" :size="16" />
      </button>
      <button
        v-if="!rightOpen"
        type="button"
        class="sidebar-reveal sidebar-reveal--right icon-btn btn-ghost btn-compact"
        title="Show right sidebar"
        aria-label="Show right sidebar"
        @click.stop="setRightOpen(true)"
      >
        <Icon name="panel-right-open" :size="16" />
      </button>
      <SiteSettingsView v-if="state.activeView === 'site-settings'" />
      <EditorSettingsView v-else-if="state.activeView === 'editor-settings'" />
      <template v-else>
        <FindBar />
        <article v-if="state.graph" class="document">
          <DocumentTitle :key="state.path || 'scratch'" />
          <BlockItem v-for="id in state.graph.doc.children" :id="id" :key="id" />
          <div
            ref="bottomComposerEl"
            class="bottom-composer"
            contenteditable="true"
            data-placeholder="+ Write a paragraph or type / for blocks…"
            @input="onBottomComposerInput"
            @keydown.enter.prevent="onBottomComposerEnter"
            @blur="onBottomComposerBlur"
            @click.stop
          />
        </article>
        <p v-else class="empty">Open a folder of content graphs, then pick a document.</p>
      </template>
    </main>

    <div v-if="rightOpen" class="inspector-shell">
      <div class="sidebar-resizer sidebar-resizer--right" title="Resize right sidebar" @mousedown.prevent="startSidebarResize('right', $event)" />
      <Inspector @close="setRightOpen(false)" />
    </div>
    <FormatToolbar />
    <BlockMenu />
    <SlashMenu />
    <LinkEditor />
    <FootnoteModal />

    <textarea ref="catcher" class="clipboard-catcher" aria-hidden="true" tabindex="-1" />

    <footer class="status">
      <span :title="state.revision ? `Revision ${state.revision}` : ''">{{ state.saving ? 'Saving…' : state.revision ? 'Saved' : !state.path && state.graph ? 'Scratch draft' : '' }}</span>
      <button
        v-if="liveHref || state.frontendDir"
        type="button"
        class="status-btn btn-mini btn-with-icon status-preview-btn"
        :class="{ 'is-up': state.frontendStatus.reachable }"
        :title="
          state.frontendStatus.reachable
            ? `Open live preview: ${liveHref || state.liveUrl} (server ${state.serverUrl})`
            : isPreviewStarting
              ? `Starting local preview on ${state.serverUrl}… (click for logs)`
              : `Start local preview (${state.serverUrl} → ${liveHref || state.liveUrl})`
        "
        @click="onStatusPreviewClick"
      >
        <span class="status-dot" :class="{ 'is-up': state.frontendStatus.reachable, 'is-starting': isPreviewStarting }" />
        <Icon :name="state.frontendStatus.reachable ? 'external-link' : isPreviewStarting ? 'refresh' : 'play'" :size="13" />
        {{
          state.frontendStatus.reachable
            ? 'View live preview'
            : isPreviewStarting
              ? 'Starting local preview…'
              : 'Start local preview'
        }}
      </button>
      <button v-if="state.activeView === 'document' && state.graph" class="status-btn btn-mini btn-with-icon" type="button" @click="state.findOpen = !state.findOpen"><Icon name="search" :size="13" />Find (⌘F)</button>
      <div v-if="state.activeView === 'document' && state.graph && selectionScope" class="status-scope-group">
        <span class="status-scope-label">{{ selectionScope.label }}</span>
        <button
          v-for="cmd in selectionScope.commands"
          :key="cmd.label"
          type="button"
          class="status-btn btn-mini"
          :title="cmd.title"
          @mousedown.prevent
          @click="cmd.action()"
        >
          {{ cmd.label }}
        </button>
      </div>
      <span v-if="state.error" class="status-error">{{ state.error }}</span>
      <div class="status-right">
        <span v-if="state.status" class="status-note">{{ state.status }}</span>
        <button
          type="button"
          class="status-btn btn-mini btn-with-icon"
          :class="{ 'is-active': state.activeView === 'site-settings' }"
          title="Open Site Settings (site title, footer copy, and footer links)"
          @click="toggleSiteSettings()"
        >
          <Icon name="globe" :size="13" />Site Settings
        </button>
        <button
          type="button"
          class="status-btn btn-mini btn-with-icon"
          :class="{ 'is-active': state.activeView === 'editor-settings' }"
          title="Open Editor Settings & local frontend server controls"
          @click="toggleEditorSettings()"
        >
          <Icon name="settings" :size="13" />Editor Settings
        </button>
      </div>
    </footer>
  </div>
</template>
