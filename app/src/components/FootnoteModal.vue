<script setup lang="ts">
  // Focused modal editor for footnote / margin-note entries, supporting single-line and multi-block content.
  import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
  import {
    addBlockToContainer,
    closeFootnoteModal,
    openFootnoteModal,
    promoteFootnotesToRich,
    removeFootnote,
    state,
    updateFootnote,
    type FootnoteItem,
  } from '../editor';
  import BlockItem from './BlockItem.vue';
  import Icon from './Icon.vue';
  import SpanField from './SpanField.vue';

  const modalEl = ref<HTMLElement | null>(null);
  const modalSize = ref<{ width: number; height: number } | null>(null);
  let cleanupResize: (() => void) | null = null;

  function startModalResize(event: PointerEvent) {
    if (event.button !== 0 || !modalEl.value) return;
    const rect = modalEl.value.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const startW = rect.width;
    const startH = rect.height;

    const onMove = (moveEvent: PointerEvent) => {
      const maxW = Math.max(420, window.innerWidth - 48);
      const maxH = Math.max(260, Math.round(window.innerHeight * 0.88));
      modalSize.value = {
        width: Math.round(Math.max(420, Math.min(maxW, startW + (moveEvent.clientX - startX) * 2))),
        height: Math.round(Math.max(260, Math.min(maxH, startH + (moveEvent.clientY - startY) * 2))),
      };
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      cleanupResize = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    cleanupResize = finish;
  }

  const modal = computed(() => state.editingFootnote);
  const footnotesNode = computed(() => (modal.value ? state.graph?.nodes[modal.value.footnotesId] : undefined));
  const legacyNotes = computed(() => (footnotesNode.value?.notes as FootnoteItem[] | undefined) ?? []);
  const richNoteIds = computed(() => footnotesNode.value?.children ?? []);

  const orderedIds = computed(() => (richNoteIds.value.length ? richNoteIds.value : legacyNotes.value.map((n) => n.id)));
  const currentIndex = computed(() => (modal.value ? orderedIds.value.indexOf(modal.value.noteId) : -1));
  const richNode = computed(() => {
    if (!modal.value) return undefined;
    const candidate = state.graph?.nodes[modal.value.noteId];
    return candidate?.type === 'footnote' ? candidate : undefined;
  });
  const legacyItem = computed(() => {
    if (!modal.value || richNode.value) return undefined;
    return legacyNotes.value.find((n) => n.id === modal.value!.noteId);
  });

  function switchTo(offset: -1 | 1) {
    if (!modal.value) return;
    const nextId = orderedIds.value[currentIndex.value + offset];
    if (nextId) openFootnoteModal(modal.value.footnotesId, nextId);
  }

  function addBlock(kind: 'paragraph' | 'image' | 'code' | 'list') {
    if (!modal.value) return;
    const { footnotesId, noteId } = modal.value;
    if (!richNode.value) promoteFootnotesToRich(footnotesId, noteId);
    addBlockToContainer(noteId, kind);
  }

  function onKeydown(event: KeyboardEvent) {
    if (!modal.value) return;
    if (event.key === 'Escape') {
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest('input, textarea, select')) return;
      event.preventDefault();
      closeFootnoteModal();
    }
  }

  onMounted(() => window.addEventListener('keydown', onKeydown));
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
    cleanupResize?.();
  });
</script>

<template>
  <div v-if="modal && (richNode || legacyItem)" class="modal-backdrop" @click.self="closeFootnoteModal">
    <section
      ref="modalEl"
      class="footnote-modal"
      :style="modalSize ? { width: `${modalSize.width}px`, height: `${modalSize.height}px` } : undefined"
      role="dialog"
      aria-modal="true"
      :aria-label="`Margin note ${currentIndex + 1}`"
      @click.stop
    >
      <header class="footnote-modal-head">
        <div>
          <p class="inspector-label">Margin note #{{ currentIndex + 1 }}</p>
          <small class="footnote-modal-id">{{ modal.noteId }}</small>
        </div>
        <div class="footnote-modal-head-actions">
          <button type="button" class="btn-mini btn-ghost" :disabled="currentIndex <= 0" title="Previous note" @click="switchTo(-1)">
            <Icon name="arrow-left" :size="14" />Prev
          </button>
          <button type="button" class="btn-mini btn-ghost" :disabled="currentIndex < 0 || currentIndex >= orderedIds.length - 1" title="Next note" @click="switchTo(1)">
            Next<Icon name="arrow-right" :size="14" />
          </button>
          <button type="button" class="btn-mini" title="Close margin note" @click="closeFootnoteModal">
            <Icon name="close" :size="14" />Done
          </button>
        </div>
      </header>

      <div class="footnote-modal-body">
        <template v-if="richNode">
          <div class="footnote-modal-blocks">
            <BlockItem v-for="child in richNode.children ?? []" :id="child" :key="child" />
          </div>
          <p v-if="!(richNode.children?.length)" class="inspector-meta">Empty margin note — add a block below.</p>
        </template>
        <template v-else-if="legacyItem">
          <div class="footnote-legacy-box">
            <SpanField
              :node-id="modal.footnotesId"
              field="notes"
              :value="legacyItem.inline"
              placeholder="Write margin note text…"
              @save="updateFootnote(modal.footnotesId, legacyItem.id, $event)"
            />
          </div>
          <p class="inspector-meta">Add a paragraph, image, list, or code block below to convert this footnote into a multi-block margin note.</p>
        </template>
      </div>

      <footer class="footnote-modal-foot">
        <div class="footnote-modal-add">
          <button type="button" class="btn-mini" @click="addBlock('paragraph')"><Icon name="paragraph" :size="13" />Paragraph</button>
          <button type="button" class="btn-mini" @click="addBlock('image')"><Icon name="image" :size="13" />Image</button>
          <button type="button" class="btn-mini" @click="addBlock('list')"><Icon name="plus" :size="13" />List</button>
          <button type="button" class="btn-mini" @click="addBlock('code')"><Icon name="edit" :size="13" />Code</button>
        </div>
        <button type="button" class="btn-mini btn-ghost danger" @click="removeFootnote(modal.footnotesId, modal.noteId)">
          <Icon name="trash" :size="13" />Delete note
        </button>
      </footer>
      <div
        class="footnote-resize-grip"
        role="separator"
        aria-label="Resize margin note box"
        title="Drag corner to resize note box"
        @pointerdown.stop.prevent="startModalResize"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true">
          <line x1="3" y1="11" x2="11" y2="3" />
          <line x1="7" y1="11" x2="11" y2="7" />
        </svg>
      </div>
    </section>
  </div>
</template>
