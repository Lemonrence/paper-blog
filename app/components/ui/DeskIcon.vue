<script setup lang="ts">
export type DeskIconName =
  | 'posts'
  | 'media'
  | 'settings'
  | 'plus'
  | 'search'
  | 'more'
  | 'external'
  | 'external-box'
  | 'sun'
  | 'moon'
  | 'back'
  | 'panel'
  | 'check'
  | 'copy'
  | 'trash'
  | 'upload'
  | 'close'
  | 'menu'
  | 'logout'
  | 'eye'
  | 'pin'
  | 'history'
  | 'chevron'
  | 'lock'
  | 'clock'
  | 'edit'
  | 'refresh'
  | 'restore'
  | 'shield'
  | 'archive'
  | 'x'

const props = withDefaults(defineProps<{ name: DeskIconName; size?: number }>(), { size: 16 })
const strokeWidth = computed(() => Number((1.28 * 24 / props.size).toFixed(2)))
</script>

<template>
  <svg
    class="desk-icon"
    :width="props.size"
    :height="props.size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'posts'">
      <path d="M14.5 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V7.5L14.5 3Z" />
      <path d="M14 3v4.5a.5.5 0 0 0 .5.5H19M8.5 12h7M8.5 16h4.5" />
    </template>
    <template v-else-if="name === 'media'">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="8.75" cy="9.25" r="1.25" />
      <path d="m20.5 15.5-4.25-4.25a1 1 0 0 0-1.42 0L7.5 19.5" />
    </template>
    <template v-else-if="name === 'settings'">
      <path d="M3.5 7.5H8M13 7.5h7.5M3.5 16.5H11M16 16.5h4.5" />
      <circle cx="10.5" cy="7.5" r="2.5" />
      <circle cx="13.5" cy="16.5" r="2.5" />
    </template>
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14M5 12h14" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </template>
    <template v-else-if="name === 'more'">
      <circle cx="5.5" cy="12" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.35" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'external'">
      <path d="M7 7h10v10M7 17 17 7" />
    </template>
    <template v-else-if="name === 'external-box'">
      <path d="M15 3.5h5.5V9M10.5 13.5 20.5 3.5M18.5 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2h5" />
    </template>
    <template v-else-if="name === 'sun'">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </template>
    <template v-else-if="name === 'moon'">
      <path d="M12 3.5a6.5 6.5 0 0 0 8.5 8.5 8.5 8.5 0 1 1-8.5-8.5Z" />
    </template>
    <template v-else-if="name === 'back'">
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </template>
    <template v-else-if="name === 'panel'">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M14.5 4.5v15" />
    </template>
    <template v-else-if="name === 'check'">
      <path d="M5 12.5 9.5 17 19 7.5" />
    </template>
    <template v-else-if="name === 'copy'">
      <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" />
      <path d="M5.5 15.5H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v.5" />
    </template>
    <template v-else-if="name === 'trash'">
      <path d="M4 6.5h16M9 6.5V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 6.5l.8 12.2a1.5 1.5 0 0 0 1.5 1.3h6.4a1.5 1.5 0 0 0 1.5-1.3l.8-12.2" />
    </template>
    <template v-else-if="name === 'upload'">
      <path d="M12 15V4.5M7.5 9 12 4.5 16.5 9M4 16.5v2a1.5 1.5 0 0 0 1.5 1.5h13a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </template>
    <template v-else-if="name === 'close' || name === 'x'">
      <path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" />
    </template>
    <template v-else-if="name === 'menu'">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </template>
    <template v-else-if="name === 'logout'">
      <path d="M9.5 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3.5M15.5 16.5 20 12l-4.5-4.5M20 12H9.5" />
    </template>
    <template v-else-if="name === 'eye'">
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.5" />
    </template>
    <template v-else-if="name === 'pin'">
      <path d="M12 14v6.5M9 4.5h6l-.75 5 2.75 2.75V14H7v-1.75L9.75 9.5 9 4.5Z" />
    </template>
    <template v-else-if="name === 'history'">
      <path d="M4 12a8 8 0 1 0 2.34-5.66L4 8.5M4 4v4.5h4.5M12 7.5V12l3 1.75" />
    </template>
    <template v-else-if="name === 'chevron'">
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </template>
    <template v-else-if="name === 'lock'">
      <rect x="5" y="11" width="14" height="9.5" rx="2" />
      <path d="M8 11V8a4 4 0 1 1 8 0v3" />
    </template>
    <template v-else-if="name === 'clock'">
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5V12l3 1.75" />
    </template>
    <template v-else-if="name === 'edit'">
      <path d="M16.5 4.25a2.12 2.12 0 0 1 3 3L8.5 18.25 4 19.5l1.25-4.5 11.25-10.75Z" />
    </template>
    <template v-else-if="name === 'refresh'">
      <path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5M20 4v4.5h-4.5" />
    </template>
    <template v-else-if="name === 'restore'">
      <path d="M4 12a8 8 0 1 0 2.34-5.66L4 8.5M4 4v4.5h4.5" />
    </template>
    <template v-else-if="name === 'shield'">
      <path d="M12 3.25 19 6v5.5c0 4.6-2.95 7.7-7 9.25-4.05-1.55-7-4.65-7-9.25V6l7-2.75Z" />
    </template>
    <template v-else-if="name === 'archive'">
      <rect x="3.5" y="4" width="17" height="4.5" rx="1" />
      <path d="M5 8.5v9.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5M10 13h4" />
    </template>
  </svg>
</template>
