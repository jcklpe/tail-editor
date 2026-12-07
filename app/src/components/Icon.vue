<script setup lang="ts">
  // Crisp inline SVG icon set for sidebar toggles, buttons, and block actions.
  defineProps<{
    name: string;
    size?: number;
  }>();
</script>

<template>
  <svg
    class="ui-icon"
    :width="size ?? 15"
    :height="size ?? 15"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'panel-left-close'">
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
      <line x1="7.5" y1="3.5" x2="7.5" y2="16.5" />
      <polyline points="13.5 7.5 11 10 13.5 12.5" />
    </template>
    <template v-else-if="name === 'panel-left-open'">
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
      <line x1="7.5" y1="3.5" x2="7.5" y2="16.5" />
      <polyline points="11.5 7.5 14 10 11.5 12.5" />
    </template>
    <template v-else-if="name === 'panel-right-close'">
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
      <line x1="12.5" y1="3.5" x2="12.5" y2="16.5" />
      <polyline points="6.5 7.5 9 10 6.5 12.5" />
    </template>
    <template v-else-if="name === 'panel-right-open'">
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
      <line x1="12.5" y1="3.5" x2="12.5" y2="16.5" />
      <polyline points="8.5 7.5 6 10 8.5 12.5" />
    </template>
    <template v-else-if="name === 'refresh'">
      <path d="M16.5 9.5a6.5 6.5 0 1 1-1.9-4.6" />
      <polyline points="16.5 3.5 16.5 7 13 7" />
    </template>
    <template v-else-if="name === 'folder'">
      <path d="M2.5 6a1.5 1.5 0 0 1 1.5-1.5h3.5l1.5 2h7a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16.5H4A1.5 1.5 0 0 1 2.5 15Z" />
    </template>
    <template v-else-if="name === 'plus'">
      <line x1="10" y1="4.5" x2="10" y2="15.5" />
      <line x1="4.5" y1="10" x2="15.5" y2="10" />
    </template>
    <template v-else-if="name === 'trash'">
      <polyline points="4 6 16 6" />
      <path d="M7.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6" />
      <path d="M5.5 6l.8 9.5a1.5 1.5 0 0 0 1.5 1.3h4.4a1.5 1.5 0 0 0 1.5-1.3L14.5 6" />
    </template>
    <template v-else-if="name === 'upload'">
      <path d="M10 13V4.5" />
      <polyline points="6.5 8 10 4.5 13.5 8" />
      <path d="M4 13.5v1.5A1.5 1.5 0 0 0 5.5 16.5h9a1.5 1.5 0 0 0 1.5-1.5v-1.5" />
    </template>
    <template v-else-if="name === 'image'">
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <circle cx="7.5" cy="8" r="1.2" fill="currentColor" stroke="none" />
      <polyline points="4.5 14 8.5 10.5 11.5 13 13.5 11.2 16 14" />
    </template>
    <template v-else-if="name === 'video'">
      <rect x="2.5" y="5" width="10.5" height="10" rx="2" />
      <polygon points="13 8.5 17.5 6 17.5 14 13 11.5" />
    </template>
    <template v-else-if="name === 'grid'">
      <rect x="3.5" y="3.5" width="5" height="5" rx="1" />
      <rect x="11.5" y="3.5" width="5" height="5" rx="1" />
      <rect x="3.5" y="11.5" width="5" height="5" rx="1" />
      <rect x="11.5" y="11.5" width="5" height="5" rx="1" />
    </template>
    <template v-else-if="name === 'masonry'">
      <rect x="3.5" y="3.5" width="5" height="7" rx="1" />
      <rect x="11.5" y="3.5" width="5" height="4.5" rx="1" />
      <rect x="3.5" y="13" width="5" height="3.5" rx="1" />
      <rect x="11.5" y="10.5" width="5" height="6" rx="1" />
    </template>
    <template v-else-if="name === 'grip'">
      <circle cx="7" cy="5.5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="13" cy="5.5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="7" cy="10" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="13" cy="10" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="7" cy="14.5" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="13" cy="14.5" r="1.4" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'arrow-up'">
      <line x1="10" y1="15.5" x2="10" y2="4.5" />
      <polyline points="5.5 9 10 4.5 14.5 9" />
    </template>
    <template v-else-if="name === 'arrow-down'">
      <line x1="10" y1="4.5" x2="10" y2="15.5" />
      <polyline points="5.5 11 10 15.5 14.5 11" />
    </template>
    <template v-else-if="name === 'arrow-left'">
      <line x1="15.5" y1="10" x2="4.5" y2="10" />
      <polyline points="9 5.5 4.5 10 9 14.5" />
    </template>
    <template v-else-if="name === 'arrow-right'">
      <line x1="4.5" y1="10" x2="15.5" y2="10" />
      <polyline points="11 5.5 15.5 10 11 14.5" />
    </template>
    <template v-else-if="name === 'duplicate'">
      <rect x="7" y="7" width="9.5" height="9.5" rx="1.8" />
      <path d="M5 13H4.5A1.5 1.5 0 0 1 3 11.5V4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5V5" />
    </template>
    <template v-else-if="name === 'rename'">
      <path d="M12.5 4.5l3 3-8.5 8.5H4v-3Z" />
      <line x1="10.5" y1="6.5" x2="13.5" y2="9.5" />
    </template>
    <template v-else-if="name === 'group'">
      <rect x="3" y="3" width="14" height="14" rx="2" stroke-dasharray="2.5 2" />
      <line x1="6.5" y1="8" x2="13.5" y2="8" />
      <line x1="6.5" y1="12" x2="11.5" y2="12" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="9" cy="9" r="5" />
      <line x1="12.8" y1="12.8" x2="16.5" y2="16.5" />
    </template>
    <template v-else-if="name === 'replace'">
      <polyline points="4 7 15 7 12.5 4.5" />
      <polyline points="16 13 5 13 7.5 15.5" />
    </template>
    <template v-else-if="name === 'close'">
      <line x1="5.5" y1="5.5" x2="14.5" y2="14.5" />
      <line x1="14.5" y1="5.5" x2="5.5" y2="14.5" />
    </template>
    <template v-else-if="name === 'link'">
      <path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l2-2a3.5 3.5 0 0 0-5-5l-1 1" />
      <path d="M11.5 8.5a3.5 3.5 0 0 0-5 0l-2 2a3.5 3.5 0 0 0 5 5l1-1" />
    </template>
    <template v-else-if="name === 'paragraph'">
      <path d="M13.5 4.5v11" />
      <path d="M10.5 4.5v11" />
      <path d="M13.5 4.5H8.5a3 3 0 0 0 0 6h2" />
    </template>
    <template v-else-if="name === 'footnote'">
      <path d="M6 15.5V4.5h6.5" />
      <line x1="6" y1="9.5" x2="11" y2="9.5" />
      <text x="12.5" y="16" font-size="7" font-weight="700" fill="currentColor" stroke="none">1</text>
    </template>
    <template v-else-if="name === 'align-default'">
      <rect x="6" y="4" width="8" height="12" rx="1.5" />
      <line x1="3" y1="7" x2="3" y2="13" />
      <line x1="17" y1="7" x2="17" y2="13" />
    </template>
    <template v-else-if="name === 'align-wide'">
      <rect x="4" y="4" width="12" height="12" rx="1.5" />
      <line x1="2" y1="7" x2="2" y2="13" />
      <line x1="18" y1="7" x2="18" y2="13" />
    </template>
    <template v-else-if="name === 'align-full'">
      <rect x="2.5" y="4" width="15" height="12" rx="1.5" />
    </template>
    <template v-else-if="name === 'copy-id'">
      <rect x="6" y="4" width="9" height="11" rx="1.5" />
      <path d="M4.5 7.5v8A1.5 1.5 0 0 0 6 17h6" />
    </template>
    <template v-else-if="name === 'calendar'">
      <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
      <line x1="3" y1="8.5" x2="17" y2="8.5" />
      <line x1="7" y1="2.5" x2="7" y2="5.5" />
      <line x1="13" y1="2.5" x2="13" y2="5.5" />
    </template>
    <template v-else-if="name === 'chevron-left'">
      <polyline points="12.5 5 7.5 10 12.5 15" />
    </template>
    <template v-else-if="name === 'chevron-right'">
      <polyline points="7.5 5 12.5 10 7.5 15" />
    </template>
    <template v-else-if="name === 'layout-rows'">
      <rect x="3.5" y="3.5" width="13" height="5.5" rx="1.2" />
      <rect x="3.5" y="11" width="13" height="5.5" rx="1.2" />
    </template>
    <template v-else-if="name === 'layout-cols'">
      <rect x="3.5" y="3.5" width="5.5" height="13" rx="1.2" />
      <rect x="11" y="3.5" width="5.5" height="13" rx="1.2" />
    </template>
    <template v-else-if="name === 'edit'">
      <path d="M13 4l3 3-8.5 8.5H4.5v-3Z" />
    </template>
    <template v-else-if="name === 'external-link'">
      <path d="M11 4.5h4.5V9" />
      <line x1="9" y1="11" x2="15.5" y2="4.5" />
      <path d="M14.5 11.5v3.2a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 14.7V6.8a1.3 1.3 0 0 1 1.3-1.3h3.2" />
    </template>
    <template v-else-if="name === 'settings'">
      <circle cx="10" cy="10" r="2.8" />
      <path d="M10 3.2v1.6M10 15.2v1.6M3.2 10h1.6M15.2 10h1.6M5.2 5.2l1.1 1.1M13.7 13.7l1.1 1.1M14.8 5.2l-1.1 1.1M6.3 13.7l-1.1 1.1" />
    </template>
    <template v-else-if="name === 'globe'">
      <circle cx="10" cy="10" r="7" />
      <ellipse cx="10" cy="10" rx="3" ry="7" />
      <line x1="3" y1="10" x2="17" y2="10" />
    </template>
    <template v-else-if="name === 'play'">
      <polygon points="6.5 4.5 16 10 6.5 15.5" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'audio'">
      <path d="M8.5 15a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" />
      <path d="M16.5 13a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" />
      <path d="M8.5 15V6l8-2v9" />
    </template>
    <template v-else-if="name === 'file'">
      <path d="M5 3.5h6.5L15 7v9.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Z" />
      <polyline points="11.5 3.5 11.5 7 15 7" />
    </template>
    <template v-else-if="name === 'download'">
      <path d="M10 4v8.5" />
      <polyline points="6.5 9.5 10 13 13.5 9.5" />
      <path d="M4 14v1.5A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5V14" />
    </template>
    <template v-else-if="name === 'table'">
      <rect x="3" y="4" width="14" height="12" rx="1.5" />
      <line x1="3" y1="8.5" x2="17" y2="8.5" />
      <line x1="10" y1="4" x2="10" y2="16" />
    </template>
    <template v-else-if="name === 'details'">
      <polygon points="6 5 14 10 6 15" />
    </template>
    <template v-else-if="name === 'accordion'">
      <rect x="3" y="3.5" width="14" height="4" rx="1" />
      <rect x="3" y="9" width="14" height="4" rx="1" />
      <line x1="3" y1="16" x2="17" y2="16" />
    </template>
    <template v-else-if="name === 'quote'">
      <path d="M4.5 7.5h3.5v4.5H5a2 2 0 0 1-1.5-2V6.5a2 2 0 0 1 2-2h1.5" />
      <path d="M12 7.5h3.5v4.5H12.5a2 2 0 0 1-1.5-2V6.5a2 2 0 0 1 2-2h1.5" />
    </template>
    <template v-else-if="name === 'embed'">
      <polyline points="7 6.5 3.5 10 7 13.5" />
      <polyline points="13 6.5 16.5 10 13 13.5" />
      <line x1="11" y1="5" x2="9" y2="15" />
    </template>
    <template v-else-if="name === 'doc-page'">
      <path d="M5 3.5h6.5L15 7v9.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Z" />
      <polyline points="11.5 3.5 11.5 7 15 7" />
      <line x1="7.5" y1="10.5" x2="12.5" y2="10.5" />
      <line x1="7.5" y1="13.5" x2="11" y2="13.5" />
    </template>
    <template v-else-if="name === 'doc-post'">
      <rect x="3.5" y="3.5" width="13" height="13" rx="2" />
      <line x1="6.5" y1="7.5" x2="13.5" y2="7.5" />
      <line x1="6.5" y1="10.5" x2="13.5" y2="10.5" />
      <line x1="6.5" y1="13.5" x2="10.5" y2="13.5" />
    </template>
    <template v-else-if="name === 'doc-case-study' || name === 'briefcase'">
      <rect x="3" y="6.5" width="14" height="10" rx="2" />
      <path d="M7.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 12.5 5v1.5" />
      <line x1="3" y1="10.5" x2="17" y2="10.5" />
    </template>
    <template v-else-if="name === 'bookmark'">
      <path d="M5.5 4a1.5 1.5 0 0 1 1.5-1.5h6A1.5 1.5 0 0 1 14.5 4v13L10 13.5 5.5 17Z" />
    </template>
    <template v-else-if="name === 'book'">
      <path d="M4 4.5A2 2 0 0 1 6 3h4v13H6a2 2 0 0 0-2 2Z" />
      <path d="M16 4.5A2 2 0 0 0 14 3h-4v13h4a2 2 0 0 1 2 2Z" />
    </template>
    <template v-else-if="name === 'layers'">
      <polygon points="10 3.5 17 7 10 10.5 3 7 10 3.5" />
      <polyline points="3 10.5 10 14 17 10.5" />
      <polyline points="3 14 10 17.5 17 14" />
    </template>
    <template v-else-if="name === 'tag'">
      <path d="M4 10.5V4.5A1.5 1.5 0 0 1 5.5 3h6L17 8.5 11.5 14 6 8.5" />
      <circle cx="7" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'spark'">
      <path d="M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.3-1.7Z" />
    </template>
  </svg>
</template>
