<script setup lang="ts">
  // WCAG AA compliant date input and calendar popover (replacing undersized native macOS date popups).
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import Icon from './Icon.vue';

  const props = defineProps<{ modelValue: string }>();
  const emit = defineEmits<{ change: [value: string] }>();

  const rootEl = ref<HTMLElement | null>(null);
  const open = ref(false);
  const draft = ref(props.modelValue);

  function parseIsoDate(iso: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
    return date;
  }

  function formatIsoDate(date: Date): string {
    const y = String(date.getUTCFullYear()).padStart(4, '0');
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const initial = parseIsoDate(props.modelValue) ?? new Date();
  const viewYear = ref(initial.getUTCFullYear());
  const viewMonth = ref(initial.getUTCMonth());

  watch(
    () => props.modelValue,
    (next) => {
      draft.value = next;
      const parsed = parseIsoDate(next);
      if (parsed) {
        viewYear.value = parsed.getUTCFullYear();
        viewMonth.value = parsed.getUTCMonth();
      }
    },
  );

  const monthLabel = computed(() =>
    new Date(Date.UTC(viewYear.value, viewMonth.value, 1)).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  );

  const calendarDays = computed(() => {
    const firstWeekday = new Date(Date.UTC(viewYear.value, viewMonth.value, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear.value, viewMonth.value + 1, 0)).getUTCDate();
    const daysInPrev = new Date(Date.UTC(viewYear.value, viewMonth.value, 0)).getUTCDate();
    const todayIso = formatIsoDate(new Date());
    const cells: { iso: string; day: number; outside: boolean; isSelected: boolean; isToday: boolean }[] = [];

    for (let i = firstWeekday - 1; i >= 0; i--) {
      const date = new Date(Date.UTC(viewYear.value, viewMonth.value - 1, daysInPrev - i));
      const iso = formatIsoDate(date);
      cells.push({ iso, day: date.getUTCDate(), outside: true, isSelected: iso === props.modelValue, isToday: iso === todayIso });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const date = new Date(Date.UTC(viewYear.value, viewMonth.value, d));
      const iso = formatIsoDate(date);
      cells.push({ iso, day: d, outside: false, isSelected: iso === props.modelValue, isToday: iso === todayIso });
    }
    while (cells.length < 42) {
      const nextDay = cells.length - (firstWeekday + daysInMonth) + 1;
      const date = new Date(Date.UTC(viewYear.value, viewMonth.value + 1, nextDay));
      const iso = formatIsoDate(date);
      cells.push({ iso, day: date.getUTCDate(), outside: true, isSelected: iso === props.modelValue, isToday: iso === todayIso });
    }
    return cells;
  });

  function stepMonth(delta: -1 | 1) {
    const next = new Date(Date.UTC(viewYear.value, viewMonth.value + delta, 1));
    viewYear.value = next.getUTCFullYear();
    viewMonth.value = next.getUTCMonth();
  }

  function pickDay(iso: string) {
    draft.value = iso;
    open.value = false;
    emit('change', iso);
  }

  function pickToday() {
    const today = new Date();
    const iso = formatIsoDate(new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())));
    viewYear.value = today.getFullYear();
    viewMonth.value = today.getMonth();
    pickDay(iso);
  }

  function commitDraft() {
    const trimmed = draft.value.trim();
    if (!trimmed) {
      emit('change', '');
      return;
    }
    const parsed = parseIsoDate(trimmed);
    if (parsed) {
      const iso = formatIsoDate(parsed);
      draft.value = iso;
      emit('change', iso);
    } else {
      draft.value = props.modelValue;
    }
  }

  function onOutsideClick(event: MouseEvent) {
    if (open.value && rootEl.value && !rootEl.value.contains(event.target as Node)) open.value = false;
  }

  function onKeydown(event: KeyboardEvent) {
    if (open.value && event.key === 'Escape') {
      event.stopPropagation();
      open.value = false;
    }
  }

  onMounted(() => {
    window.addEventListener('mousedown', onOutsideClick);
    window.addEventListener('keydown', onKeydown);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('mousedown', onOutsideClick);
    window.removeEventListener('keydown', onKeydown);
  });
</script>

<template>
  <div ref="rootEl" class="date-field">
    <div class="inline-row">
      <input
        v-model="draft"
        type="text"
        inputmode="numeric"
        placeholder="YYYY-MM-DD"
        aria-label="Date (YYYY-MM-DD)"
        @change="commitDraft"
        @keydown.enter.prevent="commitDraft"
      />
      <button
        type="button"
        class="icon-btn date-toggle-btn"
        title="Open date picker"
        :aria-expanded="open"
        @click.stop="open = !open"
      >
        <Icon name="calendar" :size="16" />
      </button>
    </div>
    <div v-if="open" class="date-popover" role="dialog" aria-label="Choose date" @click.stop>
      <div class="date-popover-head">
        <strong>{{ monthLabel }}</strong>
        <div class="date-popover-nav">
          <button type="button" class="date-nav-btn btn-mini" title="Previous month" @click="stepMonth(-1)">
            <Icon name="chevron-left" :size="14" />
          </button>
          <button type="button" class="date-today-btn btn-mini" title="Jump to today" @click="pickToday">Today</button>
          <button type="button" class="date-nav-btn btn-mini" title="Next month" @click="stepMonth(1)">
            <Icon name="chevron-right" :size="14" />
          </button>
        </div>
      </div>
      <div class="date-weekdays" aria-hidden="true">
        <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
      </div>
      <div class="date-grid">
        <button
          v-for="cell in calendarDays"
          :key="cell.iso"
          type="button"
          class="date-day-btn btn-mini"
          :class="{ 'is-outside': cell.outside, 'is-selected': cell.isSelected, 'is-today': cell.isToday }"
          :aria-label="cell.iso"
          :aria-pressed="cell.isSelected"
          @click="pickDay(cell.iso)"
        >
          {{ cell.day }}
        </button>
      </div>
      <div class="date-popover-foot">
        <button v-if="modelValue" type="button" class="btn-mini btn-ghost danger" @click="pickDay('')">Clear date</button>
        <button type="button" class="btn-mini btn-ghost" @click="open = false">Close</button>
      </div>
    </div>
  </div>
</template>
