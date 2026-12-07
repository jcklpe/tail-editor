<script setup lang="ts">
  // Settings for the selected block (plus Document metadata tab). Every control writes a store operation.
  import { computed, ref, watch } from 'vue';
  import { convertibleTargets, type BlockKind } from '../blocks';
  import { plainText, TEXT_TYPES, type GraphNode } from '../graph';
  import {
    GROUP_ROLE_PRESETS,
    GROUP_TREATMENT_PRESETS,
    addAccordionItem,
    addBlockToContainer,
    addGalleryImage,
    addGalleryVideo,
    addRepeaterFieldDef,
    addRepeaterItem,
    addTableColumn,
    addTableRow,
    blockContractFor,
    canGroupBlocks,
    convertNodeToKind,
    deleteBlock,
    deleteSelection,
    getGroupVisualLayout,
    groupBlocks,
    insertNoteAtCursor,
    openFootnoteModal,
    removeRepeaterFieldDef,
    saveGroupAsBlockContract,
    select,
    setAudioSource,
    setContractField,
    setEmbedUrl,
    setFields,
    setFileSource,
    setGalleryLayout,
    setGroupTreatment,
    setGroupVisualLayout,
    setImageSource,
    setRepeaterView,
    setStyle,
    setVideoSource,
    state,
    toggleTableSection,
    updateAsset,
    uploadMediaFile,
  } from '../editor';
  import type { SiteFieldDef, SiteFieldType } from '../backend';
  import { orderedTextRange } from '../selection';
  import DocSettings from './DocSettings.vue';
  import FieldControl from './FieldControl.vue';
  import Icon from './Icon.vue';
  import SelectField from './SelectField.vue';

  const emit = defineEmits<{ close: [] }>();

  const isMacTauri =
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window &&
    /Mac/i.test(navigator.platform || navigator.userAgent);

  const WIDE_TYPES = new Set([
    'image',
    'gallery',
    'video',
    'audio',
    'file',
    'embed',
    'table',
    'details',
    'accordion',
    'quote',
    'pullquote',
    'group',
    'repeater',
    'collection',
    'separator',
  ]);
  const IMAGE_WIDTH_PRESETS = [
    { label: '25%', px: '170px' },
    { label: '50%', px: '340px' },
    { label: '75%', px: '510px' },
    { label: 'Auto', px: '' },
  ];

  const tab = ref<'block' | 'doc'>('block');
  const fileInput = ref<HTMLInputElement | null>(null);
  const node = computed(() => (state.selected ? state.graph?.nodes[state.selected] : undefined));
  const parentNode = computed(() => (node.value?.parent ? state.graph?.nodes[node.value.parent] : undefined));
  const isGalleryChild = computed(() => parentNode.value?.type === 'gallery');
  const isHorizontalGroupChild = computed(() => Boolean(parentNode.value && parentNode.value.type === 'group' && getGroupVisualLayout(parentNode.value.id) === 'horizontal'));
  const style = computed(() => (node.value?.style ?? {}) as Record<string, unknown>);
  const align = computed(() => (typeof style.value.align === 'string' ? style.value.align : ''));
  const supportsWide = computed(() => Boolean(node.value && WIDE_TYPES.has(node.value.type) && !isGalleryChild.value));
  const galleryLayout = computed<'grid' | 'masonry'>(() =>
    style.value.layout === 'masonry' ? 'masonry' : 'grid',
  );
  const galleryColumns = computed(() => {
    const n = Number(style.value.columns);
    return Number.isFinite(n) && n >= 1 ? Math.min(6, Math.round(n)) : 3;
  });
  const galleryCropped = computed(() => style.value.isCropped !== false && style.value.imageCrop !== false);
  const asset = computed(() => {
    const id = node.value?.asset;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const textRangeCount = computed(() => (state.graph && state.textRange ? (orderedTextRange(state.graph, state.textRange)?.textBlocks.length ?? 0) : 0));
  const targets = computed(() => (node.value ? convertibleTargets(node.value) : []));
  const ancestors = computed<GraphNode[]>(() => {
    const graph = state.graph;
    if (!graph || !node.value) return [];
    const chain: GraphNode[] = [];
    let parentId = node.value.parent;
    while (parentId) {
      const parent = graph.nodes[parentId];
      if (!parent) break;
      chain.unshift(parent);
      parentId = parent.parent;
    }
    return chain;
  });
  const parentGroup = computed<GraphNode | null>(() => {
    for (let i = ancestors.value.length - 1; i >= 0; i -= 1) {
      if (ancestors.value[i]!.type === 'group') return ancestors.value[i]!;
    }
    return null;
  });
  const childNodes = computed<GraphNode[]>(() => {
    const graph = state.graph;
    if (!graph || !node.value?.children?.length) return [];
    return node.value.children
      .map((childId) => graph.nodes[childId])
      .filter((child): child is GraphNode => Boolean(child));
  });
  const firstChildGroup = computed<GraphNode | null>(() => childNodes.value.find((child) => child.type === 'group') ?? null);
  const blockContract = computed(() => blockContractFor(node.value));
  const repeaterFields = computed<SiteFieldDef[]>(() =>
    Array.isArray(node.value?.fields) ? (node.value.fields as SiteFieldDef[]) : [],
  );
  const newRepeaterFieldKey = ref('');
  const newRepeaterFieldLabel = ref('');
  const newRepeaterFieldType = ref<SiteFieldType>('text');

  const savingContract = ref(false);
  const contractNameDraft = ref('');
  const contractLabelDraft = ref('');
  const contractFieldsDraft = ref<SiteFieldDef[]>([{ key: 'name', label: 'Name', type: 'text' }]);

  function startContractPrompt() {
    savingContract.value = true;
    contractNameDraft.value = '';
    contractLabelDraft.value = '';
    contractFieldsDraft.value = [{ key: 'name', label: 'Name', type: 'text' }];
  }

  async function submitContractFromGroup() {
    if (!node.value) return;
    const rawName = (contractNameDraft.value || contractLabelDraft.value)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!rawName) return;
    await saveGroupAsBlockContract(node.value.id, {
      name: rawName,
      label: contractLabelDraft.value.trim() || rawName,
      fields: contractFieldsDraft.value.filter((f) => f.key.trim()),
      children: ['paragraph'],
    });
    savingContract.value = false;
  }

  function addNewRepeaterField() {
    if (!node.value) return;
    const label = newRepeaterFieldLabel.value.trim();
    const key = (newRepeaterFieldKey.value.trim() || label)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!key) return;
    addRepeaterFieldDef(node.value.id, {
      key,
      label: label || key,
      type: newRepeaterFieldType.value,
    });
    newRepeaterFieldKey.value = '';
    newRepeaterFieldLabel.value = '';
  }

  function nodeSummaryLabel(candidate: GraphNode): string {
    if (candidate.type === 'group') {
      const candidateStyle = (candidate.style ?? {}) as Record<string, unknown>;
      const role = typeof candidateStyle.role === 'string' && candidateStyle.role ? candidateStyle.role : '';
      const cls =
        typeof candidateStyle.className === 'string' && candidateStyle.className
          ? candidateStyle.className
              .split(/\s+/)
              .find((c) => c && c !== 'is-layout-flex')
              ?.replace(/^is-style-/, '') ?? ''
          : '';
      const hint = role || cls;
      return hint ? `group · ${hint}` : 'group';
    }
    if (TEXT_TYPES.has(candidate.type)) {
      const snippet = plainText(candidate.inline).trim().slice(0, 20);
      return snippet ? `${candidate.type}: ${snippet}` : candidate.type;
    }
    return candidate.type;
  }

  function copyId() {
    if (node.value) void navigator.clipboard?.writeText(node.value.id);
  }

  function normalizeWidthInput(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    return /^\d+(?:\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed;
  }

  watch(
    () => state.path,
    () => {
      if (state.graph?.doc.kind === 'settings') tab.value = 'doc';
    },
  );
  watch(
    () => state.selected,
    (id) => {
      if (id) tab.value = 'block';
    },
  );

  async function onFileUpload(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length || !node.value) return;
    if (node.value.type === 'gallery') {
      for (const file of files) await uploadMediaFile(file, { kind: 'gallery', id: node.value.id });
    } else {
      await uploadMediaFile(files[0]!, { kind: 'node', id: node.value.id });
    }
  }
</script>

<template>
  <aside class="inspector">
    <div v-if="isMacTauri" class="sidebar-traffic-spacer" data-tauri-drag-region />
    <div class="inspector-top">
      <div v-if="state.graph && state.activeView === 'document'" class="inspector-tabs">
        <button :class="{ 'is-active': tab === 'block' }" @click="tab = 'block'">Block</button>
        <button :class="{ 'is-active': tab === 'doc' }" @click="tab = 'doc'">Content</button>
      </div>
      <span v-else class="inspector-label" data-tauri-drag-region>Inspector</span>
      <button
        type="button"
        class="sidebar-hide-btn icon-btn btn-ghost btn-compact"
        title="Hide right sidebar"
        aria-label="Hide right sidebar"
        @click="emit('close')"
      >
        <Icon name="panel-right-close" :size="16" />
      </button>
    </div>

    <p v-if="state.activeView !== 'document'" class="inspector-empty">
      Editing settings in the main view. Return to a document to inspect blocks or content metadata.
    </p>

    <DocSettings v-else-if="tab === 'doc' && state.graph" />

    <template v-else-if="textRangeCount">
      <p class="inspector-label">Text across {{ textRangeCount }} blocks</p>
      <p class="inspector-meta">Type or press Backspace to replace and join them, ⌘C and ⌘X to copy and cut, Esc to clear.</p>
    </template>

    <template v-else-if="state.range.length">
      <p class="inspector-label">{{ state.range.length }} blocks selected</p>
      <p class="inspector-meta">Delete removes them, ⌘C and ⌘X copy and cut, ⇧↑/↓ change the selection, ⌘⇧↑/↓ move them.</p>
      <div v-if="canGroupBlocks(state.range)" class="inspector-actions">
        <button type="button" class="btn-with-icon" @click="groupBlocks(state.range)"><Icon name="group" />Group selection</button>
      </div>
      <div class="inspector-delete-section">
        <button type="button" class="btn-with-icon danger inspector-delete-btn" @click="deleteSelection()">
          <Icon name="trash" :size="14" />Delete selected blocks
        </button>
      </div>
    </template>

    <template v-else-if="node">
      <div class="inspector-block-head">
        <div class="inspector-block-title">
          <p class="inspector-label">Block</p>
          <p class="inspector-meta">{{ node.type }}</p>
        </div>
        <div v-if="parentGroup || firstChildGroup" class="inspector-step-btns" role="group" aria-label="Nested group navigation">
          <button
            type="button"
            class="btn-with-icon inspector-step-btn"
            :disabled="!parentGroup"
            :title="parentGroup ? 'Go up to enclosing group' : 'No outer group'"
            aria-label="Go up to parent group"
            @click="parentGroup && select(parentGroup.id)"
          >
            <Icon name="arrow-up" :size="14" />Up
          </button>
          <button
            type="button"
            class="btn-with-icon inspector-step-btn"
            :disabled="!firstChildGroup"
            :title="firstChildGroup ? 'Go down into child group' : 'No nested group'"
            aria-label="Go down into child group"
            @click="firstChildGroup && select(firstChildGroup.id)"
          >
            <Icon name="arrow-down" :size="14" />Down
          </button>
        </div>
      </div>

      <div v-if="ancestors.length || childNodes.length" class="inspector-hierarchy">
        <div v-if="ancestors.length" class="inspector-breadcrumbs" aria-label="Parent hierarchy">
          <template v-for="(anc, idx) in ancestors" :key="anc.id">
            <span v-if="idx > 0" class="inspector-crumb-sep" aria-hidden="true">›</span>
            <button type="button" class="inspector-crumb" :title="anc.id" @click="select(anc.id)">
              {{ nodeSummaryLabel(anc) }}
            </button>
          </template>
          <span class="inspector-crumb-sep" aria-hidden="true">›</span>
          <span class="inspector-crumb-current">{{ nodeSummaryLabel(node) }}</span>
        </div>
        <div v-if="childNodes.length" class="inspector-children">
          <span class="inspector-hierarchy-label">Inside ({{ childNodes.length }})</span>
          <div class="inspector-child-list">
            <button
              v-for="child in childNodes"
              :key="child.id"
              type="button"
              class="inspector-child-chip"
              :title="child.id"
              @click="select(child.id)"
            >
              {{ nodeSummaryLabel(child) }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="targets.length" class="inspector-field">
        <span class="inspector-field-title">Turn into</span>
        <SelectField
          aria-label="Turn into"
          model-value=""
          :options="[{ value: '', label: `Keep ${node.type}` }, ...targets.map((t) => ({ value: t.kind, label: t.label }))]"
          @update:model-value="$event && convertNodeToKind(node.id, $event as BlockKind)"
        />
      </div>

      <div v-if="TEXT_TYPES.has(node.type)" class="inspector-actions">
        <button type="button" class="btn-with-icon" @mousedown.prevent @click="insertNoteAtCursor(node.id)">
          <Icon name="footnote" />Insert note [*]
        </button>
      </div>

      <label v-if="node.type === 'heading'">
        Anchor ID
        <input :value="node.anchor ?? ''" placeholder="e.g. starting-small" @change="setFields(node.id, { anchor: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>

      <div v-if="supportsWide" class="inspector-group">
        <span class="inspector-field-title">Width</span>
        <div class="segmented" role="group" aria-label="Block width">
          <button type="button" class="btn-with-icon" :class="{ 'is-active': !align }" @click="setStyle(node.id, 'align', '')"><Icon name="align-default" />Default</button>
          <button type="button" class="btn-with-icon" :class="{ 'is-active': align === 'wide' }" @click="setStyle(node.id, 'align', 'wide')"><Icon name="align-wide" />Wide</button>
          <button type="button" class="btn-with-icon" :class="{ 'is-active': align === 'full' }" @click="setStyle(node.id, 'align', 'full')"><Icon name="align-full" />Full</button>
        </div>
      </div>

      <div v-if="node.type === 'image' && !isGalleryChild" class="inspector-field">
        <span class="inspector-field-title">Image float</span>
        <SelectField
          aria-label="Image float"
          :model-value="align === 'left' || align === 'right' ? align : ''"
          :options="[
            { value: '', label: 'In reading order' },
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ]"
          @update:model-value="setStyle(node.id, 'align', $event)"
        />
      </div>

      <template v-if="node.type === 'image'">
        <label>
          Image URL
          <input
            :value="asset?.src ?? ''"
            type="text"
            placeholder="https://… or media/…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : setImageSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
        <button class="upload-btn btn-with-icon" type="button" @click="fileInput?.click()"><Icon name="upload" />Upload local image…</button>
        <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileUpload" />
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

      <template v-if="node.type === 'image'">
        <div v-if="!isGalleryChild" class="inspector-group">
          <span class="inspector-field-title">Image width</span>
          <div class="segmented" role="group" aria-label="Image width presets">
            <button
              v-for="preset in IMAGE_WIDTH_PRESETS"
              :key="preset.label"
              type="button"
              :class="{ 'is-active': (preset.px ? String(style.width ?? '') === preset.px : !style.width) }"
              @click="setStyle(node.id, 'width', preset.px)"
            >
              {{ preset.label }}
            </button>
          </div>
          <input
            aria-label="Custom image width"
            :value="style.width ?? ''"
            placeholder="px or % (e.g. 420px)"
            @change="setStyle(node.id, 'width', normalizeWidthInput(($event.target as HTMLInputElement).value))"
          />
        </div>
        <label>
          Link URL
          <input :value="node.href ?? ''" type="url" placeholder="https://…" @change="setFields(node.id, { href: ($event.target as HTMLInputElement).value.trim() || null })" />
        </label>
      </template>

      <template v-if="node.type === 'video'">
        <label>
          Video URL
          <input
            :value="asset?.src ?? ''"
            type="text"
            placeholder="https://… or media/…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : setVideoSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
        <button class="upload-btn btn-with-icon" type="button" @click="fileInput?.click()"><Icon name="upload" />Upload local video…</button>
        <input ref="fileInput" type="file" accept="video/*" hidden @change="onFileUpload" />
      </template>

      <template v-if="node.type === 'audio'">
        <label>
          Audio URL
          <input
            :value="asset?.src ?? ''"
            type="text"
            placeholder="https://… or media/…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : setAudioSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
        <button class="upload-btn btn-with-icon" type="button" @click="fileInput?.click()"><Icon name="upload" />Upload local audio…</button>
        <input ref="fileInput" type="file" accept="audio/*" hidden @change="onFileUpload" />
        <label class="checkbox-row">
          <input type="checkbox" :checked="Boolean(style.loop)" @change="setStyle(node.id, 'loop', ($event.target as HTMLInputElement).checked || '')" />
          Loop playback
        </label>
        <label class="checkbox-row">
          <input type="checkbox" :checked="Boolean(style.muted)" @change="setStyle(node.id, 'muted', ($event.target as HTMLInputElement).checked || '')" />
          Muted initially
        </label>
      </template>

      <template v-if="node.type === 'file'">
        <label>
          File URL
          <input
            :value="asset?.src ?? ''"
            type="text"
            placeholder="https://… or media/…"
            @change="
              asset
                ? updateAsset(asset.id, { src: ($event.target as HTMLInputElement).value.trim() })
                : setFileSource(node.id, ($event.target as HTMLInputElement).value.trim())
            "
          />
        </label>
        <button class="upload-btn btn-with-icon" type="button" @click="fileInput?.click()"><Icon name="upload" />Upload local file…</button>
        <input ref="fileInput" type="file" hidden @change="onFileUpload" />
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="node.showDownloadButton !== false"
            @change="setFields(node.id, { showDownloadButton: ($event.target as HTMLInputElement).checked ? null : false })"
          />
          Show download button
        </label>
        <label v-if="node.showDownloadButton !== false">
          Download button label
          <input
            :value="String(node.buttonLabel ?? 'Download')"
            @change="setFields(node.id, { buttonLabel: ($event.target as HTMLInputElement).value.trim() || null })"
          />
        </label>
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean(node.openInNewTab)"
            @change="setFields(node.id, { openInNewTab: ($event.target as HTMLInputElement).checked || null })"
          />
          Open in new tab
        </label>
      </template>

      <template v-if="node.type === 'table'">
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean((node.head as unknown[] | undefined)?.length)"
            @change="toggleTableSection(node.id, 'head')"
          />
          Header row
        </label>
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean((node.foot as unknown[] | undefined)?.length)"
            @change="toggleTableSection(node.id, 'foot')"
          />
          Footer row
        </label>
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean(style.fixedLayout)"
            @change="setStyle(node.id, 'fixedLayout', ($event.target as HTMLInputElement).checked || '')"
          />
          Fixed width columns
        </label>
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean(style.stripes)"
            @change="setStyle(node.id, 'stripes', ($event.target as HTMLInputElement).checked || '')"
          />
          Striped rows
        </label>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addTableRow(node.id, 'body')"><Icon name="plus" />Add row</button>
          <button type="button" class="btn-with-icon" @click="addTableColumn(node.id)"><Icon name="plus" />Add column</button>
        </div>
      </template>

      <template v-if="node.type === 'details'">
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean(node.open)"
            @change="setFields(node.id, { open: ($event.target as HTMLInputElement).checked || null })"
          />
          Open by default
        </label>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'paragraph')"><Icon name="paragraph" />Paragraph</button>
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'list')"><Icon name="plus" />List</button>
        </div>
      </template>

      <template v-if="node.type === 'accordion'">
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean(node.autoclose)"
            @change="setFields(node.id, { autoclose: ($event.target as HTMLInputElement).checked || null })"
          />
          Auto-close other items
        </label>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addAccordionItem(node.id)"><Icon name="plus" />Add item</button>
        </div>
      </template>

      <template v-if="node.type === 'accordionItem'">
        <label class="checkbox-row">
          <input
            type="checkbox"
            :checked="Boolean(node.open)"
            @change="setFields(node.id, { open: ($event.target as HTMLInputElement).checked || null })"
          />
          Open by default
        </label>
        <label>
          Heading level
          <input
            type="number"
            min="2"
            max="6"
            :value="Number(node.level ?? 3)"
            @change="setFields(node.id, { level: Math.min(6, Math.max(2, Number(($event.target as HTMLInputElement).value) || 3)) })"
          />
        </label>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'paragraph')"><Icon name="paragraph" />Paragraph</button>
        </div>
      </template>

      <template v-if="node.type === 'embed'">
        <label>
          Embed URL
          <input :value="node.url ?? ''" type="url" placeholder="https://…" @change="setEmbedUrl(node.id, ($event.target as HTMLInputElement).value)" />
        </label>
        <label>
          Provider
          <input :value="node.provider ?? ''" placeholder="youtube, vimeo, sketchfab" @change="setFields(node.id, { provider: ($event.target as HTMLInputElement).value.trim() || null })" />
        </label>
      </template>

      <template v-if="node.type === 'gallery'">
        <div class="inspector-group">
          <span class="inspector-field-title">Gallery layout</span>
          <div class="segmented" role="group" aria-label="Gallery layout">
            <button type="button" class="btn-with-icon" :class="{ 'is-active': galleryLayout === 'grid' }" @click="setGalleryLayout(node.id, 'grid')"><Icon name="grid" />Grid</button>
            <button type="button" class="btn-with-icon" :class="{ 'is-active': galleryLayout === 'masonry' }" @click="setGalleryLayout(node.id, 'masonry')"><Icon name="masonry" />Masonry</button>
          </div>
        </div>
        <label>
          Columns ({{ galleryColumns }})
          <input
            type="range"
            min="1"
            max="6"
            step="1"
            :value="galleryColumns"
            @input="setStyle(node.id, 'columns', Number(($event.target as HTMLInputElement).value))"
          />
        </label>
        <label v-if="galleryLayout === 'grid'" class="checkbox-row">
          <input
            type="checkbox"
            :checked="galleryCropped"
            @change="setStyle(node.id, 'isCropped', ($event.target as HTMLInputElement).checked)"
          />
          Crop thumbnails
        </label>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addGalleryImage(node.id)"><Icon name="image" />Add image</button>
          <button type="button" class="btn-with-icon" @click="addGalleryVideo(node.id)"><Icon name="video" />Add video</button>
          <button type="button" class="btn-with-icon" @click="fileInput?.click()"><Icon name="upload" />Upload media…</button>
          <input ref="fileInput" type="file" accept="image/*,video/*" multiple hidden @change="onFileUpload" />
        </div>
      </template>

      <label v-if="node.type === 'code'">
        Language
        <input :value="node.language ?? ''" @change="setFields(node.id, { language: ($event.target as HTMLInputElement).value.trim() || null })" />
      </label>

      <template v-if="node.type === 'group'">
        <div class="inspector-group">
          <span class="inspector-field-title">Group layout</span>
          <div class="segmented" role="group" aria-label="Group layout">
            <button
              type="button"
              class="btn-with-icon"
              :class="{ 'is-active': getGroupVisualLayout(node.id) === 'vertical' }"
              @click="setGroupVisualLayout(node.id, 'vertical')"
            >
              <Icon name="layout-rows" />Stacked
            </button>
            <button
              type="button"
              class="btn-with-icon"
              :class="{ 'is-active': getGroupVisualLayout(node.id) === 'horizontal' }"
              @click="setGroupVisualLayout(node.id, 'horizontal')"
            >
              <Icon name="layout-cols" />Side-by-side
            </button>
          </div>
        </div>
        <div class="inspector-field">
          <span class="inspector-field-title">Treatment</span>
          <SelectField
            aria-label="Group treatment"
            :model-value="String(style.treatment ?? '')"
            :options="GROUP_TREATMENT_PRESETS.map((p) => ({ value: p.value, label: p.label }))"
            @update:model-value="setGroupTreatment(node.id, $event)"
          />
        </div>
        <template v-if="style.treatment === 'media-text'">
          <div class="inspector-field">
            <span class="inspector-field-title">Media side</span>
            <SelectField
              aria-label="Media side"
              :model-value="String(style.mediaPosition ?? 'left')"
              :options="[
                { value: 'left', label: 'Left (default order)' },
                { value: 'right', label: 'Right (reversed)' },
              ]"
              @update:model-value="setStyle(node.id, 'mediaPosition', $event === 'left' ? '' : $event)"
            />
          </div>
          <div class="inspector-field">
            <span class="inspector-field-title">Vertical alignment</span>
            <SelectField
              aria-label="Vertical alignment"
              :model-value="String(style.verticalAlignment ?? 'center')"
              :options="[
                { value: 'top', label: 'Top' },
                { value: 'center', label: 'Center' },
                { value: 'bottom', label: 'Bottom' },
              ]"
              @update:model-value="setStyle(node.id, 'verticalAlignment', $event === 'center' ? '' : $event)"
            />
          </div>
        </template>
        <div class="inspector-field">
          <span class="inspector-field-title">Semantic role</span>
          <SelectField
            aria-label="Semantic role"
            :model-value="String(style.role ?? '')"
            :options="GROUP_ROLE_PRESETS.map((p) => ({ value: p.value, label: p.label }))"
            @update:model-value="setStyle(node.id, 'role', $event)"
          />
        </div>
        <div v-if="style.role === 'testimonials'" class="inspector-field">
          <span class="inspector-field-title">Surface texture</span>
          <SelectField
            aria-label="Surface texture"
            :model-value="String(style.texture ?? 'dots')"
            :options="[
              { value: 'none', label: 'none' },
              { value: 'dots', label: 'dots' },
              { value: 'paper_grid', label: 'paper_grid' },
              { value: 'paper_grid_ink', label: 'paper_grid_ink' },
              { value: 'paper_grid_signal_dots', label: 'paper_grid_signal_dots' },
              { value: 'blueprint', label: 'blueprint' },
              { value: 'scanline', label: 'scanline' },
            ]"
            @update:model-value="setStyle(node.id, 'texture', $event)"
          />
        </div>
        <label v-if="isHorizontalGroupChild">
          Column width
          <input
            :value="String(style.width ?? '')"
            placeholder="e.g. 36% or 280px"
            @change="setStyle(node.id, 'width', ($event.target as HTMLInputElement).value.trim())"
          />
        </label>
        <label>
          Class names
          <input
            :value="String(style.className ?? '')"
            placeholder="e.g. solution callout"
            @change="setStyle(node.id, 'className', ($event.target as HTMLInputElement).value.trim())"
          />
        </label>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'paragraph')"><Icon name="paragraph" />Paragraph</button>
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'heading')"><Icon name="plus" />Heading</button>
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'list')"><Icon name="plus" />List</button>
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'quote')"><Icon name="plus" />Quote</button>
          <button type="button" class="btn-with-icon" @click="addBlockToContainer(node.id, 'image')"><Icon name="image" />Image</button>
        </div>

        <div v-if="node.contract" class="inspector-group">
          <span class="inspector-field-title">Block contract: {{ blockContract?.label || node.contract }}</span>
          <template v-for="field in (blockContract?.fields ?? [])" :key="field.key">
            <label>
              {{ field.label }}
              <FieldControl
                :field="field"
                :model-value="((node.fields as Record<string, unknown>) ?? {})[field.key]"
                @update:model-value="setContractField(node.id, field.key, $event)"
              />
            </label>
          </template>
          <button type="button" class="btn-mini" @click="setFields(node.id, { contract: null })">Detach contract</button>
        </div>
        <div v-else class="inspector-group">
          <button v-if="!savingContract" type="button" class="btn-with-icon" @click="startContractPrompt">
            <Icon name="plus" />Save as block contract…
          </button>
          <div v-else class="contract-builder">
            <span class="inspector-field-title">Save to <code>site-theme/blocks/</code></span>
            <label>
              Label
              <input v-model="contractLabelDraft" placeholder="Testimonial" />
            </label>
            <label>
              Contract ID
              <input v-model="contractNameDraft" placeholder="testimonial" />
            </label>
            <div v-for="(cf, idx) in contractFieldsDraft" :key="idx" class="inline-row">
              <input v-model="cf.label" placeholder="Field label" />
              <SelectField
                :model-value="cf.type"
                :options="[
                  { value: 'text', label: 'text' },
                  { value: 'link', label: 'link' },
                  { value: 'image', label: 'image' },
                  { value: 'file', label: 'file' },
                  { value: 'date', label: 'date' },
                  { value: 'number', label: 'number' },
                  { value: 'boolean', label: 'boolean' },
                ]"
                @update:model-value="cf.type = $event as SiteFieldType; if (!cf.key) cf.key = cf.label.toLowerCase().replace(/[^a-z0-9]+/g, '_');"
              />
              <button type="button" class="btn-mini danger" @click="contractFieldsDraft.splice(idx, 1)">×</button>
            </div>
            <div class="inline-row">
              <button type="button" class="btn-mini" @click="contractFieldsDraft.push({ key: `field_${contractFieldsDraft.length + 1}`, label: '', type: 'text' })">+ Field</button>
              <button type="button" class="btn-mini primary-action" @click="submitContractFromGroup">Save</button>
              <button type="button" class="btn-mini" @click="savingContract = false">Cancel</button>
            </div>
          </div>
        </div>
      </template>

      <template v-if="node.type === 'repeater'">
        <div class="inspector-group">
          <span class="inspector-field-title">Repeater view</span>
          <div class="segmented" role="group" aria-label="Repeater view">
            <button
              v-for="mode in (['list', 'grid', 'specs', 'tabs'] as const)"
              :key="mode"
              type="button"
              :class="{ 'is-active': (node.view || 'list') === mode }"
              @click="setRepeaterView(node.id, mode)"
            >
              {{ mode }}
            </button>
          </div>
        </div>
        <div class="inspector-group">
          <span class="inspector-field-title">Fields ({{ repeaterFields.length }})</span>
          <div v-for="field in repeaterFields" :key="field.key" class="inline-row">
            <span class="repeater-field-chip">{{ field.label || field.key }} <small>({{ field.type }})</small></span>
            <button type="button" class="btn-mini danger" title="Remove field" @click="removeRepeaterFieldDef(node.id, field.key)">×</button>
          </div>
          <div class="repeater-add-field">
            <input v-model="newRepeaterFieldLabel" placeholder="New field label" />
            <div class="inline-row">
              <SelectField
                aria-label="New repeater field type"
                :model-value="newRepeaterFieldType"
                :options="[
                  { value: 'text', label: 'text' },
                  { value: 'link', label: 'link' },
                  { value: 'image', label: 'image' },
                  { value: 'file', label: 'file' },
                  { value: 'date', label: 'date' },
                  { value: 'number', label: 'number' },
                  { value: 'boolean', label: 'boolean' },
                ]"
                @update:model-value="newRepeaterFieldType = $event as SiteFieldType"
              />
              <button type="button" class="btn-mini" @click="addNewRepeaterField">+ Field</button>
            </div>
          </div>
        </div>
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="addRepeaterItem(node.id)"><Icon name="plus" />Add item</button>
        </div>
      </template>

      <template v-if="node.type === 'collection'">
        <div class="inspector-field">
          <span class="inspector-field-title">Document kind</span>
          <SelectField
            aria-label="Collection document kind"
            :model-value="String(node.kind || 'post')"
            :options="[
              { value: 'post', label: 'post (Writing)' },
              { value: 'caseStudy', label: 'caseStudy (Selected Work)' },
              { value: 'page', label: 'page' },
            ]"
            @update:model-value="setFields(node.id, { kind: $event })"
          />
        </div>
        <label>
          Limit
          <input
            type="number"
            min="1"
            max="50"
            :value="Number(node.limit ?? 6)"
            @change="setFields(node.id, { limit: Math.max(1, Number(($event.target as HTMLInputElement).value) || 6) })"
          />
        </label>
        <div class="inspector-field">
          <span class="inspector-field-title">Sort</span>
          <SelectField
            aria-label="Collection sort"
            :model-value="String(node.sort || 'date_desc')"
            :options="[
              { value: 'date_desc', label: 'Newest first' },
              { value: 'date_asc', label: 'Oldest first' },
              { value: 'title_asc', label: 'Title (A-Z)' },
            ]"
            @update:model-value="setFields(node.id, { sort: $event })"
          />
        </div>
        <div class="inspector-field">
          <span class="inspector-field-title">Presentation view</span>
          <SelectField
            aria-label="Collection view"
            :model-value="String(node.view || 'list')"
            :options="[
              { value: 'list', label: 'list' },
              { value: 'grid', label: 'grid' },
            ]"
            @update:model-value="setFields(node.id, { view: $event })"
          />
        </div>
      </template>

      <template v-if="node.type === 'footnote' && node.parent">
        <div class="inspector-actions">
          <button type="button" class="btn-with-icon" @click="openFootnoteModal(node.parent, node.id)"><Icon name="edit" />Edit in margin-note modal</button>
        </div>
      </template>

      <details>
        <summary>Stored node</summary>
        <button class="node-id" title="Copy ID" @click="copyId">{{ node.id }}</button>
        <pre>{{ JSON.stringify(node, null, 2) }}</pre>
      </details>

      <div class="inspector-delete-section">
        <button type="button" class="btn-with-icon danger inspector-delete-btn" @click="deleteBlock(node.id)">
          <Icon name="trash" :size="14" />Delete block
        </button>
      </div>
    </template>
    <p v-else class="inspector-empty">Select a block to see its settings, or switch to the Content tab for metadata.</p>
  </aside>
</template>
