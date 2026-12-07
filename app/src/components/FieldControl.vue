<script setup lang="ts">
  // Shared input widget for site-theme/0.1 typed fields (content types, custom block contracts, and repeaters).
  import { computed } from 'vue';
  import type { SiteFieldDef } from '../backend';
  import DateField from './DateField.vue';
  import LinkInput from './LinkInput.vue';
  import SelectField from './SelectField.vue';

  const props = defineProps<{
    field: SiteFieldDef;
    modelValue?: unknown;
  }>();

  const emit = defineEmits<{
    'update:modelValue': [value: unknown];
  }>();

  const selectOptions = computed(() =>
    (props.field.options ?? []).map((opt) =>
      typeof opt === 'string' ? { value: opt, label: opt } : { value: opt.value, label: opt.label },
    ),
  );
</script>

<template>
  <LinkInput
    v-if="field.type === 'link'"
    :model-value="modelValue"
    :placeholder="field.hint || 'URL or search document…'"
    @update:model-value="emit('update:modelValue', $event)"
  />
  <label v-else-if="field.type === 'boolean'" class="checkbox-row" @click.stop>
    <input
      type="checkbox"
      :checked="Boolean(modelValue)"
      @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)"
    />
    <span>{{ field.label }}</span>
  </label>
  <input
    v-else-if="field.type === 'number'"
    type="number"
    :value="modelValue ?? ''"
    @click.stop
    @change="emit('update:modelValue', ($event.target as HTMLInputElement).value === '' ? null : Number(($event.target as HTMLInputElement).value))"
  />
  <DateField
    v-else-if="field.type === 'date'"
    :model-value="typeof modelValue === 'string' ? modelValue.slice(0, 10) : ''"
    @change="emit('update:modelValue', $event || null)"
  />
  <SelectField
    v-else-if="field.type === 'select'"
    :aria-label="field.label"
    :model-value="String(modelValue ?? '')"
    :options="[{ value: '', label: 'Select…' }, ...selectOptions]"
    @update:model-value="emit('update:modelValue', $event || null)"
  />
  <input
    v-else
    type="text"
    :value="String(modelValue ?? '')"
    :placeholder="field.hint || field.label"
    @click.stop
    @change="emit('update:modelValue', ($event.target as HTMLInputElement).value.trim() || null)"
  />
</template>
