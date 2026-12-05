<script setup lang="ts">
  // Accessible custom select control whose trigger and menu options all meet WCAG AAA (>= 44x44px) targets.
  import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

  export interface SelectOption {
    value: string;
    label: string;
  }

  const props = defineProps<{
    modelValue: string;
    options: SelectOption[];
    placeholder?: string;
    ariaLabel?: string;
    title?: string;
    buttonClass?: string;
  }>();

  const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

  const rootEl = ref<HTMLElement | null>(null);
  const open = ref(false);
  const activeIndex = ref(-1);

  const selectedLabel = computed(
    () => props.options.find((opt) => opt.value === props.modelValue)?.label ?? props.placeholder ?? props.modelValue,
  );

  function toggleOpen() {
    open.value = !open.value;
    if (open.value) {
      const idx = props.options.findIndex((opt) => opt.value === props.modelValue);
      activeIndex.value = idx >= 0 ? idx : 0;
    }
  }

  function choose(value: string) {
    open.value = false;
    emit('update:modelValue', value);
  }

  function onTriggerKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open.value) {
        toggleOpen();
        return;
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const count = props.options.length;
      if (count) activeIndex.value = (activeIndex.value + delta + count) % count;
    } else if ((event.key === 'Enter' || event.key === ' ') && open.value) {
      event.preventDefault();
      const picked = props.options[activeIndex.value];
      if (picked) choose(picked.value);
    } else if (event.key === 'Escape' && open.value) {
      event.preventDefault();
      event.stopPropagation();
      open.value = false;
    }
  }

  function onOutsideClick(event: MouseEvent) {
    if (open.value && rootEl.value && !rootEl.value.contains(event.target as Node)) open.value = false;
  }

  onMounted(() => window.addEventListener('mousedown', onOutsideClick));
  onBeforeUnmount(() => window.removeEventListener('mousedown', onOutsideClick));
</script>

<template>
  <div ref="rootEl" class="select-field">
    <button
      type="button"
      class="select-trigger"
      :class="buttonClass"
      role="combobox"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :aria-label="ariaLabel || selectedLabel"
      :title="title"
      @click.stop="toggleOpen"
      @keydown="onTriggerKeydown"
    >
      <span class="select-trigger-label">{{ selectedLabel }}</span>
      <svg class="select-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="3 4.5 6 7.5 9 4.5" />
      </svg>
    </button>
    <div v-if="open" class="select-menu" role="listbox" :aria-label="ariaLabel || 'Options'" @click.stop>
      <button
        v-for="(opt, idx) in options"
        :key="opt.value + ':' + idx"
        type="button"
        role="option"
        class="select-option"
        :class="{ 'is-selected': opt.value === modelValue, 'is-highlighted': idx === activeIndex }"
        :aria-selected="opt.value === modelValue"
        @mouseenter="activeIndex = idx"
        @click="choose(opt.value)"
      >
        <span>{{ opt.label }}</span>
      </button>
    </div>
  </div>
</template>
