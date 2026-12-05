<script setup lang="ts">
  // One block in the canvas: the wrapper owns selection, dragging and alignment; the inside depends on the node type.
  import { computed, ref } from 'vue';
  import { plainText, type GraphNode, type Span } from '../graph';
  import { isBlockInCrossRange, moveNextTo, select, setFields, setImageSource, state } from '../editor';
  import SpanField from './SpanField.vue';
  import TextBlock from './TextBlock.vue';

  defineOptions({ name: 'BlockItem' });
  const props = defineProps<{ id: string }>();

  const node = computed<GraphNode | undefined>(() => state.graph?.nodes[props.id]);
  const children = computed(() => node.value?.children ?? []);
  const style = computed(() => (node.value?.style ?? {}) as Record<string, unknown>);
  const align = computed(() => (typeof style.value.align === 'string' ? style.value.align : ''));
  const asset = computed(() => {
    const id = node.value?.asset;
    return typeof id === 'string' ? state.graph?.assets[id] : undefined;
  });
  const rootTag = computed(() => (node.value?.type === 'listItem' ? 'li' : node.value?.type === 'image' ? 'figure' : 'div'));
  const hasCaption = computed(() => Boolean(plainText(node.value?.caption as Span[] | undefined)));
  const dropAt = ref<'' | 'before' | 'after'>('');

  function onDragStart(event: DragEvent) {
    event.dataTransfer?.setData('application/x-tailless-node', props.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    select(props.id);
  }

  function onDragOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('application/x-tailless-node')) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    dropAt.value = event.clientY < box.top + box.height / 2 ? 'before' : 'after';
  }

  function onDrop(event: DragEvent) {
    const dragged = event.dataTransfer?.getData('application/x-tailless-node');
    const after = dropAt.value === 'after';
    dropAt.value = '';
    if (dragged) void moveNextTo(dragged, props.id, after);
  }

  function onCodeChange(event: Event) {
    void setFields(props.id, { text: (event.target as HTMLTextAreaElement).value });
  }
</script>

<template>
  <component
    :is="rootTag"
    v-if="node"
    class="block"
    :class="[
      `block--${node.type}`,
      align && `align-${align}`,
      style.className,
      {
        'is-selected': state.selected === id,
        'in-range': state.range.includes(id),
        'in-cross-range': isBlockInCrossRange(id),
        'drop-before': dropAt === 'before',
        'drop-after': dropAt === 'after',
      },
    ]"
    :data-node="id"
    @click.stop="select(id)"
    @dragover.stop.prevent="onDragOver"
    @dragleave.stop="dropAt = ''"
    @drop.stop.prevent="onDrop"
  >
    <span class="handle" draggable="true" title="Drag to move; click to select" @dragstart.stop="onDragStart" @click.stop="select(id)">⠿</span>

    <TextBlock v-if="node.type === 'paragraph'" :node="node" tag="p" />
    <TextBlock v-else-if="node.type === 'heading'" :node="node" :tag="`h${node.level ?? 2}`" />
    <template v-else-if="node.type === 'listItem'">
      <TextBlock :node="node" tag="div" />
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </template>
    <component :is="node.ordered ? 'ol' : 'ul'" v-else-if="node.type === 'list'" class="list">
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </component>

    <template v-else-if="node.type === 'image'">
      <img v-if="asset" :src="asset.src" :alt="asset.alt ?? ''" draggable="false" />
      <form v-else class="image-source" @submit.prevent="setImageSource(id, (($event.target as HTMLFormElement).elements.namedItem('src') as HTMLInputElement).value.trim())" @click.stop>
        <input name="src" type="url" placeholder="Paste an image URL and press Enter" :autofocus="state.selected === id" />
      </form>
      <figcaption v-if="asset && (hasCaption || state.selected === id)">
        <SpanField :node-id="id" field="caption" placeholder="Add a caption" />
      </figcaption>
    </template>

    <div v-else-if="node.type === 'gallery' || node.type === 'megaGallery'" class="gallery" :style="{ '--columns': String(style.columns ?? 3) }">
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </div>

    <div v-else-if="node.type === 'columns'" class="columns">
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </div>

    <template v-else-if="node.type === 'mediaText'">
      <img v-if="asset" class="media-text-image" :src="asset.src" :alt="asset.alt ?? ''" draggable="false" />
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </template>

    <blockquote v-else-if="node.type === 'quote'" class="quote">
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </blockquote>

    <template v-else-if="node.type === 'group' || node.type === 'column'">
      <span v-if="style.className" class="container-label">{{ style.className }}</span>
      <BlockItem v-for="child in children" :id="child" :key="child" />
    </template>

    <textarea
      v-else-if="node.type === 'code'"
      class="code"
      :value="String(node.text ?? '')"
      spellcheck="false"
      :rows="Math.min(24, String(node.text ?? '').split('\n').length + 1)"
      @change="onCodeChange"
      @click.stop="select(id)"
    />

    <blockquote v-else-if="node.type === 'pullquote'" class="pullquote">{{ plainText(node.inline) }}</blockquote>
    <div v-else-if="node.type === 'embed'" class="preview">Embed · {{ node.provider || 'link' }} · {{ node.url }}</div>
    <video v-else-if="node.type === 'video' && asset" :src="asset.src" controls preload="metadata" />
    <hr v-else-if="node.type === 'separator'" />
    <ol v-else-if="node.type === 'footnotes'" class="footnotes">
      <li v-for="note in node.notes as { id: string; inline: Span[] }[]" :key="note.id">{{ plainText(note.inline) }}</li>
    </ol>
    <div v-else class="preview">{{ node.type }}</div>
  </component>
</template>
