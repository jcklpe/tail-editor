<script setup lang="ts">
  // One block in the canvas: the wrapper owns selection, dragging and alignment; the inside depends on the node type.
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { plainText, siblingsOf, type GraphNode, type Span } from '../graph';
  import {
    addChildParagraph,
    addColumn,
    addGalleryImage,
    addGalleryVideo,
    addRichFootnote,
    convertBlock,
    deleteBlock,
    embedPreviewUrl,
    focusNeighbour,
    getGroupVisualLayout,
    isBlockInCrossRange,
    mediaSrc,
    moveBy,
    moveNextTo,
    openFootnoteModal,
    openInsertPickerAfter,
    removeFootnote,
    removeGalleryItem,
    select,
    setEmbedUrl,
    setFields,
    setGroupVisualLayout,
    setImageSource,
    setMediaTextSource,
    setStyle,
    setVideoSource,
    state,
    updateFootnote,
    uploadMediaFile,
    type FootnoteItem,
  } from '../editor';
  import Icon from './Icon.vue';
  import SpanField from './SpanField.vue';
  import TextBlock from './TextBlock.vue';

  defineOptions({ name: 'BlockItem' });
  const props = defineProps<{ id: string }>();

  const WIDE_TYPES = new Set(['image', 'gallery', 'megaGallery', 'video', 'embed', 'quote', 'pullquote', 'group', 'columns', 'mediaText', 'separator']);

  const node = computed<GraphNode | undefined>(() => state.graph?.nodes[props.id]);
  const parentNode = computed(() => (node.value?.parent ? state.graph?.nodes[node.value.parent] : undefined));
  const isGalleryChild = computed(() => parentNode.value?.type === 'gallery' || parentNode.value?.type === 'megaGallery');
  const children = computed(() => node.value?.children ?? []);
  const style = computed(() => (node.value?.style ?? {}) as Record<string, unknown>);
  const align = computed(() => (typeof style.value.align === 'string' ? style.value.align : ''));
  const asset = computed(() => {
    const id = node.value?.asset;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const rootTag = computed(() => (node.value?.type === 'listItem' ? 'li' : node.value?.type === 'image' || node.value?.type === 'video' ? 'figure' : 'div'));
  const hasCaption = computed(() => Boolean((node.value?.caption as Span[] | undefined)?.length));
  const hasCitation = computed(() => Boolean((node.value?.citation as Span[] | undefined)?.length));
  const resizePreviewPx = ref<number | null>(null);
  const imageFrameEl = ref<HTMLElement | null>(null);
  const imageWidth = computed(() => {
    if (resizePreviewPx.value !== null) return `${resizePreviewPx.value}px`;
    const w = style.value.width;
    if (typeof w === 'number') return `${w}px`;
    if (typeof w === 'string' && w.trim()) return /^\d+$/.test(w.trim()) ? `${w.trim()}px` : w.trim();
    return undefined;
  });
  const isFloat = computed(() => node.value?.type === 'image' && ['left', 'right'].includes(align.value));
  const isWidthAlign = computed(() => Boolean(node.value && WIDE_TYPES.has(node.value.type) && ['wide', 'full'].includes(align.value)));
  const galleryLayout = computed(() => (node.value?.type === 'megaGallery' || style.value.layout === 'masonry' ? 'masonry' : 'grid'));
  const galleryCols = computed(() => {
    const raw = Number(style.value.columns);
    return Number.isFinite(raw) && raw >= 1 ? Math.min(6, Math.round(raw)) : 3;
  });
  const masonryColumns = computed(() => {
    const count = galleryCols.value;
    const cols: { child: string; index: number }[][] = Array.from({ length: count }, () => []);
    children.value.forEach((child, index) => {
      cols[index % count]!.push({ child, index });
    });
    return cols;
  });
  const galleryCropped = computed(() => galleryLayout.value === 'grid' && style.value.isCropped !== false && style.value.imageCrop !== false);
  const groupRole = computed(() => {
    const explicit = typeof style.value.role === 'string' ? style.value.role.trim() : '';
    if (explicit) return explicit;
    const classes = String(style.value.className ?? '').split(/\s+/).filter(Boolean);
    return classes[0] ?? '';
  });
  const groupVisualLayout = computed(() => (node.value?.type === 'group' ? getGroupVisualLayout(props.id) : 'vertical'));
  const siblingMeta = computed(() => {
    const graph = state.graph;
    if (!graph || !node.value) return { index: 0, count: 1 };
    const { list } = siblingsOf(graph, props.id);
    return { index: list.indexOf(props.id), count: list.length };
  });
  const embedIframe = computed(() => (typeof node.value?.url === 'string' ? embedPreviewUrl(node.value.url) : null));
  const notes = computed(() => (node.value?.notes as FootnoteItem[] | undefined) ?? []);
  const richFootnoteIds = computed(() => (node.value?.type === 'footnotes' ? children.value : []));

  function richFootnoteSummary(fnId: string): string {
    const fn = state.graph?.nodes[fnId];
    if (!fn?.children?.length) return '(Empty note)';
    for (const childId of fn.children) {
      const child = state.graph?.nodes[childId];
      if (!child) continue;
      if (child.inline) {
        const text = plainText(child.inline as Span[]).trim();
        if (text) return text;
      }
      if (child.type === 'image') return '[Image]';
      if (child.type === 'code') return `[Code${child.language ? ` · ${child.language}` : ''}]`;
    }
    return `${fn.children.length} block${fn.children.length === 1 ? '' : 's'}`;
  }

  const imageUpload = ref<HTMLInputElement | null>(null);
  const videoUpload = ref<HTMLInputElement | null>(null);
  const mediaTextUpload = ref<HTMLInputElement | null>(null);
  const galleryUpload = ref<HTMLInputElement | null>(null);
  const codeEl = ref<HTMLTextAreaElement | null>(null);
  let codeTimer: number | undefined;
  let cleanupHandleDrag: (() => void) | null = null;

  function openHandleMenu(handleEl: HTMLElement) {
    select(props.id);
    const box = handleEl.getBoundingClientRect();
    state.blockMenu = { id: props.id, x: box.left, y: box.bottom + 4 };
  }

  function resolveDropTarget(clientX: number, clientY: number): { id: string; after: boolean } | null {
    const canvasEl = document.querySelector<HTMLElement>('.canvas');
    if (canvasEl) {
      const cr = canvasEl.getBoundingClientRect();
      if (clientY < cr.top + 36) canvasEl.scrollBy(0, -16);
      else if (clientY > cr.bottom - 36) canvasEl.scrollBy(0, 16);
    }
    const selfEl = document.querySelector<HTMLElement>(`.document [data-node="${props.id}"]`);
    const docRect = document.querySelector<HTMLElement>('.document')?.getBoundingClientRect();
    const clampedX = docRect ? Math.max(docRect.left + 24, Math.min(docRect.right - 24, clientX)) : clientX;
    for (const x of [clientX, clampedX]) {
      for (const el of document.elementsFromPoint(x, clientY)) {
        const candidate = el.closest<HTMLElement>('.block[data-node]');
        if (!candidate) continue;
        const targetId = candidate.dataset.node;
        if (!targetId || targetId === props.id || selfEl?.contains(candidate)) continue;
        const box = candidate.getBoundingClientRect();
        return { id: targetId, after: clientY >= box.top + box.height / 2 };
      }
    }
    return null;
  }

  function onHandlePointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    const handleEl = event.currentTarget as HTMLElement;
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    select(props.id);

    const onMove = (moveEvent: PointerEvent) => {
      if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return;
      moved = true;
      state.draggingId = props.id;
      document.body.classList.add('is-dragging-block');
      state.dropTarget = resolveDropTarget(moveEvent.clientX, moveEvent.clientY);
    };

    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', finish);
      cleanupHandleDrag = null;
      document.body.classList.remove('is-dragging-block');
      const drop = state.dropTarget;
      state.draggingId = null;
      state.dropTarget = null;
      if (moved && drop) void moveNextTo(props.id, drop.id, drop.after);
      else if (!moved) openHandleMenu(handleEl);
    };

    const onUp = () => finish();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', finish);
    cleanupHandleDrag = finish;
  }

  function onInsertClick(event: MouseEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openInsertPickerAfter(props.id, box.left, box.bottom);
  }

  function onFileDragOver(event: DragEvent) {
    if (![...(event.dataTransfer?.types ?? [])].includes('Files')) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    state.dropTarget = { id: props.id, after: event.clientY >= box.top + box.height / 2 };
  }

  function onFileDrop(event: DragEvent) {
    const file = [...(event.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    state.dropTarget = null;
    if (file && node.value) {
      if (node.value.type === 'gallery' || node.value.type === 'megaGallery') void uploadMediaFile(file, { kind: 'gallery', id: props.id });
      else if (node.value.type === 'image' || node.value.type === 'video' || node.value.type === 'mediaText') void uploadMediaFile(file, { kind: 'node', id: props.id });
    }
  }

  function onCodeChange(event: Event) {
    window.clearTimeout(codeTimer);
    void setFields(props.id, { text: (event.target as HTMLTextAreaElement).value });
  }

  function onCodeInput(event: Event) {
    const value = (event.target as HTMLTextAreaElement).value;
    window.clearTimeout(codeTimer);
    codeTimer = window.setTimeout(() => void setFields(props.id, { text: value }), 400);
  }

  function onCodeKeydown(event: KeyboardEvent) {
    const target = event.target as HTMLTextAreaElement;
    if (event.key === 'Backspace' && target.value === '') {
      event.preventDefault();
      void convertBlock(props.id, 'paragraph', []);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      target.blur();
      select(props.id);
    } else if (event.key === 'ArrowUp' && target.selectionStart === 0 && target.selectionEnd === 0) {
      event.preventDefault();
      focusNeighbour(props.id, -1);
    } else if (event.key === 'ArrowDown' && target.selectionStart === target.value.length && target.selectionEnd === target.value.length) {
      event.preventDefault();
      focusNeighbour(props.id, 1);
    }
  }

  function applyCodeFocus() {
    if (node.value?.type === 'code' && state.focus?.id === props.id && codeEl.value) {
      state.focus = null;
      codeEl.value.focus();
    }
  }
  onMounted(applyCodeFocus);
  watch(() => state.focus, applyCodeFocus, { flush: 'post' });
  let gutterTimer: number | undefined;
  onBeforeUnmount(() => {
    window.clearTimeout(codeTimer);
    window.clearTimeout(gutterTimer);
    cleanupHandleDrag?.();
  });

  function onGutterHover() {
    window.clearTimeout(gutterTimer);
    state.hoveredGutter = props.id;
    state.hoveredBlock = props.id;
  }

  function onGutterLeave() {
    window.clearTimeout(gutterTimer);
    gutterTimer = window.setTimeout(() => {
      if (state.hoveredGutter === props.id) state.hoveredGutter = null;
    }, 180);
  }

  function onBlockHover() {
    if (!isGalleryChild.value) state.hoveredBlock = props.id;
  }

  function onBlockLeave() {
    if (state.hoveredBlock === props.id && state.hoveredGutter !== props.id) state.hoveredBlock = null;
  }

  async function onPickFile(event: Event, target: { kind: 'node'; id: string } | { kind: 'gallery'; id: string }) {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    for (const file of files) await uploadMediaFile(file, target);
  }

  function startImageResize(event: MouseEvent) {
    const frame = imageFrameEl.value;
    const img = frame?.querySelector('img');
    const baseRect = (img ?? frame)?.getBoundingClientRect();
    if (!baseRect) return;
    const startX = event.clientX;
    const startWidth = baseRect.width;
    const factor = align.value === 'right' ? -1 : 1;
    const maxWidth = isWidthAlign.value ? 1200 : isFloat.value ? 560 : 960;
    resizePreviewPx.value = Math.round(startWidth);

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.round(Math.max(80, Math.min(maxWidth, startWidth + (moveEvent.clientX - startX) * factor)));
      resizePreviewPx.value = next;
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const finalWidth = resizePreviewPx.value;
      resizePreviewPx.value = null;
      if (finalWidth) void setStyle(props.id, 'width', `${finalWidth}px`);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }
</script>

<template>
  <component
    :is="rootTag"
    v-if="node"
    class="block"
    :class="[
      `block--${node.type}`,
      (isFloat || isWidthAlign) && `align-${align}`,
      {
        'is-selected': state.selected === id,
        'is-hovered': state.hoveredBlock === id && !isGalleryChild,
        'is-gutter-hovered': state.hoveredGutter === id && !isGalleryChild,
        'in-range': state.range.includes(id),
        'in-cross-range': isBlockInCrossRange(id),
        'is-dragging': state.draggingId === id,
        'drop-before': state.dropTarget?.id === id && !state.dropTarget.after,
        'drop-after': state.dropTarget?.id === id && state.dropTarget.after,
      },
    ]"
    :style="isFloat && !isGalleryChild && imageWidth ? { width: imageWidth } : undefined"
    :data-node="id"
    @click.stop="select(id)"
    @mouseover.stop="onBlockHover"
    @mouseleave.stop="onBlockLeave"
    @dragover.stop.prevent="onFileDragOver"
    @dragleave.stop="state.dropTarget?.id === id && (state.dropTarget = null)"
    @drop.stop.prevent="onFileDrop"
  >
    <span
      v-if="!isGalleryChild"
      class="block-gutter"
      @mouseenter.stop="onGutterHover"
      @mouseleave.stop="onGutterLeave"
    >
      <button class="insert-btn icon-btn" type="button" title="Insert block below" @mousedown.stop @click.stop="onInsertClick">
        <Icon name="plus" :size="15" />
      </button>
      <span
        class="gutter-handle-stack"
        :class="{ 'is-open': state.hoveredGutter === id }"
        @mouseenter.stop="onGutterHover"
        @mouseleave.stop="onGutterLeave"
      >
        <button
          v-if="state.hoveredGutter === id"
          class="gutter-move-btn gutter-move-up"
          type="button"
          title="Move block up"
          :disabled="siblingMeta.index <= 0"
          @mouseenter.stop="onGutterHover"
          @mousedown.stop.prevent
          @click.stop="moveBy(id, -1)"
        ><Icon name="arrow-up" :size="14" /></button>
        <button
          type="button"
          class="handle"
          title="Drag to move; click for block menu"
          @pointerdown.stop.prevent="onHandlePointerDown"
        ><Icon name="grip" :size="17" /></button>
        <button
          v-if="state.hoveredGutter === id"
          class="gutter-move-btn gutter-move-down"
          type="button"
          title="Move block down"
          :disabled="siblingMeta.index >= siblingMeta.count - 1"
          @mouseenter.stop="onGutterHover"
          @mousedown.stop.prevent
          @click.stop="moveBy(id, 1)"
        ><Icon name="arrow-down" :size="14" /></button>
      </span>
    </span>

    <TextBlock v-if="node.type === 'paragraph'" :node="node" tag="p" />
    <TextBlock v-else-if="node.type === 'heading'" :key="`h${node.level ?? 2}`" :node="node" :tag="`h${node.level ?? 2}`" />
    <template v-else-if="node.type === 'listItem'">
      <TextBlock :node="node" tag="div" />
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </template>
    <component :is="node.ordered ? 'ol' : 'ul'" v-else-if="node.type === 'list'" class="list">
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </component>

    <template v-else-if="node.type === 'image'">
      <div
        v-if="asset"
        ref="imageFrameEl"
        class="image-frame"
        :style="!isFloat && !isGalleryChild && imageWidth ? { width: imageWidth } : undefined"
      >
        <img
          :src="mediaSrc(asset.src)"
          :alt="asset.alt ?? ''"
          :style="(!isGalleryChild && imageWidth) || isFloat ? { width: '100%' } : undefined"
          draggable="false"
        />
        <span v-if="resizePreviewPx !== null" class="image-resize-badge">{{ resizePreviewPx }}px</span>
        <div
          v-if="state.selected === id && !isGalleryChild"
          role="slider"
          aria-label="Resize image width"
          class="image-resize-handle"
          :class="align === 'right' ? 'is-left' : 'is-right'"
          title="Drag edge to resize image width"
          @mousedown.stop.prevent="startImageResize"
          @click.stop
        />
      </div>
      <form
        v-else
        class="media-source"
        @submit.prevent="setImageSource(id, (($event.target as HTMLFormElement).elements.namedItem('src') as HTMLInputElement).value.trim())"
        @click.stop
      >
        <input name="src" type="url" placeholder="Paste an image URL and press Enter" :autofocus="state.selected === id" />
        <button type="button" class="btn-with-icon" @click="imageUpload?.click()"><Icon name="upload" />Upload…</button>
        <input ref="imageUpload" type="file" accept="image/*" hidden @change="onPickFile($event, { kind: 'node', id })" />
      </form>
      <figcaption v-if="asset && (hasCaption || state.selected === id)">
        <SpanField :node-id="id" field="caption" placeholder="Add a caption" />
      </figcaption>
    </template>

    <template v-else-if="node.type === 'video'">
      <video v-if="asset" :src="mediaSrc(asset.src)" controls preload="metadata" />
      <form
        v-else
        class="media-source"
        @submit.prevent="setVideoSource(id, (($event.target as HTMLFormElement).elements.namedItem('src') as HTMLInputElement).value.trim())"
        @click.stop
      >
        <input name="src" type="url" placeholder="Paste a video URL and press Enter" :autofocus="state.selected === id" />
        <button type="button" class="btn-with-icon" @click="videoUpload?.click()"><Icon name="upload" />Upload…</button>
        <input ref="videoUpload" type="file" accept="video/*" hidden @change="onPickFile($event, { kind: 'node', id })" />
      </form>
      <figcaption v-if="asset && (hasCaption || state.selected === id)">
        <SpanField :node-id="id" field="caption" placeholder="Add a video caption" />
      </figcaption>
    </template>

    <template v-else-if="node.type === 'gallery' || node.type === 'megaGallery'">
      <div
        v-if="galleryLayout === 'masonry'"
        class="gallery gallery--masonry"
        :style="{ '--gallery-cols': String(galleryCols) }"
      >
        <div v-for="(col, colIdx) in masonryColumns" :key="colIdx" class="gallery-masonry-col">
          <div v-for="entry in col" :key="entry.child" class="gallery-item">
            <BlockItem :id="entry.child" />
            <div class="gallery-item-actions" @click.stop>
              <button v-if="entry.index > 0" type="button" title="Move earlier" @click="moveBy(entry.child, -1)"><Icon name="arrow-left" :size="14" /></button>
              <button v-if="entry.index < children.length - 1" type="button" title="Move later" @click="moveBy(entry.child, 1)"><Icon name="arrow-right" :size="14" /></button>
              <button type="button" class="danger" title="Remove from gallery" @click="removeGalleryItem(id, entry.child)"><Icon name="trash" :size="14" /></button>
            </div>
          </div>
        </div>
      </div>
      <div
        v-else
        class="gallery gallery--grid"
        :class="[galleryCropped && 'is-cropped']"
        :style="{ '--gallery-cols': String(galleryCols) }"
      >
        <div v-for="(child, idx) in children" :key="child" class="gallery-item">
          <BlockItem :id="child" />
          <div class="gallery-item-actions" @click.stop>
            <button v-if="idx > 0" type="button" title="Move earlier" @click="moveBy(child, -1)"><Icon name="arrow-left" :size="14" /></button>
            <button v-if="idx < children.length - 1" type="button" title="Move later" @click="moveBy(child, 1)"><Icon name="arrow-right" :size="14" /></button>
            <button type="button" class="danger" title="Remove from gallery" @click="removeGalleryItem(id, child)"><Icon name="trash" :size="14" /></button>
          </div>
        </div>
      </div>
      <div v-if="state.selected === id || !children.length" class="container-actions" @click.stop>
        <button type="button" class="btn-with-icon" @click="addGalleryImage(id)"><Icon name="image" />Add image</button>
        <button type="button" class="btn-with-icon" @click="addGalleryVideo(id)"><Icon name="video" />Add video</button>
        <button type="button" class="btn-with-icon" @click="galleryUpload?.click()"><Icon name="upload" />Upload media…</button>
        <input ref="galleryUpload" type="file" accept="image/*,video/*" multiple hidden @change="onPickFile($event, { kind: 'gallery', id })" />
      </div>
      <div v-if="hasCaption || state.selected === id" class="gallery-caption">
        <SpanField :node-id="id" field="caption" placeholder="Add gallery caption" />
      </div>
    </template>

    <template v-else-if="node.type === 'columns'">
      <div class="columns-grid">
        <BlockItem v-for="child in children" :id="child" :key="child" />
      </div>
      <div v-if="state.selected === id" class="container-actions" @click.stop>
        <button type="button" class="btn-with-icon" @click="addColumn(id)"><Icon name="plus" />Add column</button>
      </div>
    </template>

    <template v-else-if="node.type === 'mediaText'">
      <div>
        <div class="media-text-media">
          <img v-if="asset" class="media-text-image" :src="mediaSrc(asset.src)" :alt="asset.alt ?? ''" draggable="false" />
          <form
            v-else
            class="media-source"
            @submit.prevent="setMediaTextSource(id, (($event.target as HTMLFormElement).elements.namedItem('src') as HTMLInputElement).value.trim())"
            @click.stop
          >
            <input name="src" type="url" placeholder="Image URL" />
            <button type="button" class="btn-with-icon" @click="mediaTextUpload?.click()"><Icon name="upload" />Upload…</button>
            <input ref="mediaTextUpload" type="file" accept="image/*" hidden @change="onPickFile($event, { kind: 'node', id })" />
          </form>
        </div>
        <div class="media-text-body">
          <BlockItem v-for="child in children" :id="child" :key="child" />
          <button v-if="!children.length || state.selected === id" class="inline-add btn-with-icon" type="button" @click.stop="addChildParagraph(id)"><Icon name="paragraph" />Paragraph</button>
        </div>
      </div>
    </template>

    <blockquote v-else-if="node.type === 'quote'" class="quote">
      <BlockItem v-for="child in children" :id="child" :key="child" />
      <button v-if="!children.length || state.selected === id" class="inline-add btn-with-icon" type="button" @click.stop="addChildParagraph(id)"><Icon name="paragraph" />Paragraph</button>
      <cite v-if="hasCitation || state.selected === id" class="citation">
        <SpanField :node-id="id" field="citation" placeholder="Add citation" />
      </cite>
    </blockquote>

    <blockquote v-else-if="node.type === 'pullquote'" class="pullquote">
      <TextBlock :node="node" tag="p" />
      <cite v-if="hasCitation || state.selected === id" class="citation">
        <SpanField :node-id="id" field="citation" placeholder="Add citation" />
      </cite>
    </blockquote>

    <template v-else-if="node.type === 'group' || node.type === 'column'">
      <div v-if="node.type === 'column'" class="container-header">
        <button type="button" class="entry-label btn-mini btn-ghost" @click.stop="select(id)">Column</button>
      </div>
      <div v-else-if="groupRole || groupVisualLayout === 'horizontal' || state.selected === id || state.hoveredBlock === id" class="container-header">
        <button type="button" class="entry-label btn-mini btn-ghost" @click.stop="select(id)">
          <Icon name="group" :size="12" />Group{{ groupRole ? ` · ${groupRole}` : '' }}
        </button>
        <button
          type="button"
          class="btn-mini btn-ghost"
          title="Toggle editor-only horizontal/vertical preview (not saved to JSON)"
          @click.stop="setGroupVisualLayout(id, groupVisualLayout === 'horizontal' ? 'vertical' : 'horizontal')"
        >
          <Icon :name="groupVisualLayout === 'horizontal' ? 'layout-rows' : 'layout-cols'" :size="12" />
          {{ groupVisualLayout === 'horizontal' ? 'Preview: Side-by-side' : 'Preview: Stacked' }}
        </button>
      </div>
      <div :class="node.type === 'group' ? ['group-body', { 'is-horizontal': groupVisualLayout === 'horizontal' }] : 'column-body'">
        <BlockItem v-for="child in children" :id="child" :key="child" />
      </div>
      <button v-if="!children.length || state.selected === id" class="inline-add btn-with-icon" type="button" @click.stop="addChildParagraph(id)"><Icon name="paragraph" />Paragraph</button>
    </template>

    <div v-else-if="node.type === 'footnote'" class="footnote-container">
      <BlockItem v-for="child in children" :id="child" :key="child" />
      <button v-if="!children.length || state.selected === id" class="inline-add btn-with-icon" type="button" @click.stop="addChildParagraph(id)"><Icon name="paragraph" />Paragraph</button>
    </div>

    <div v-else-if="node.type === 'code'" class="code-wrap">
      <span v-if="node.language" class="code-lang">{{ node.language }}</span>
      <textarea
        ref="codeEl"
        class="code"
        :value="String(node.text ?? '')"
        spellcheck="false"
        :rows="Math.max(3, Math.min(24, String(node.text ?? '').split('\n').length + 1))"
        @input="onCodeInput"
        @change="onCodeChange"
        @keydown="onCodeKeydown"
        @click.stop="select(id)"
      />
    </div>

    <div v-else-if="node.type === 'embed'" class="embed-block">
      <form
        v-if="!node.url"
        class="media-source"
        @submit.prevent="setEmbedUrl(id, (($event.target as HTMLFormElement).elements.namedItem('url') as HTMLInputElement).value)"
        @click.stop
      >
        <input name="url" type="url" placeholder="Paste YouTube, Vimeo, or Sketchfab URL and press Enter" :autofocus="state.selected === id" />
      </form>
      <template v-else>
        <div class="embed-meta">
          <span>Embed · {{ node.provider || 'link' }}</span>
          <a :href="String(node.url)" target="_blank" rel="noreferrer" @click.stop>{{ node.url }}</a>
        </div>
        <iframe
          v-if="embedIframe"
          class="embed-frame"
          :src="embedIframe"
          loading="lazy"
          allowfullscreen
        />
      </template>
    </div>

    <hr v-else-if="node.type === 'separator'" />

    <div v-else-if="node.type === 'footnotes'" class="footnotes-block">
      <ol class="footnotes">
        <template v-if="richFootnoteIds.length">
          <li v-for="fnId in richFootnoteIds" :key="fnId" :data-note-id="fnId" class="footnote-row">
            <button type="button" class="footnote-rich-summary btn-ghost" @click.stop="openFootnoteModal(id, fnId)">
              {{ richFootnoteSummary(fnId) }}
            </button>
            <button class="btn-mini btn-ghost" type="button" title="Edit margin note" @click.stop="openFootnoteModal(id, fnId)"><Icon name="edit" :size="13" />Edit</button>
            <button class="footnote-del btn-mini btn-ghost danger" type="button" title="Delete footnote" @click.stop="removeFootnote(id, fnId)"><Icon name="trash" :size="13" /></button>
          </li>
        </template>
        <template v-else>
          <li v-for="note in notes" :key="note.id" :data-note-id="note.id" class="footnote-row">
            <SpanField :node-id="id" field="notes" :value="note.inline" placeholder="Write footnote text…" @save="updateFootnote(id, note.id, $event)" />
            <button class="btn-mini btn-ghost" type="button" title="Open rich margin-note editor" @click.stop="openFootnoteModal(id, note.id)"><Icon name="edit" :size="13" />Edit</button>
            <button class="footnote-del btn-mini btn-ghost danger" type="button" title="Delete footnote" @click.stop="removeFootnote(id, note.id)"><Icon name="trash" :size="13" /></button>
          </li>
        </template>
      </ol>
      <button v-if="state.selected === id || (!notes.length && !richFootnoteIds.length)" class="inline-add btn-with-icon" type="button" @click.stop="addRichFootnote(id)"><Icon name="plus" />Add footnote</button>
    </div>

    <div v-else class="preview">{{ node.type }}</div>
    <button
      v-if="(state.hoveredBlock === id || state.hoveredGutter === id) && !isGalleryChild"
      class="block-delete btn-with-icon btn-ghost btn-mini"
      type="button"
      title="Delete block"
      @click.stop="deleteBlock(id)"
    ><Icon name="trash" :size="13" />Delete</button>
  </component>
</template>
