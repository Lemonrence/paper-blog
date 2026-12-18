<script setup lang="ts">
defineProps<{ title?: string }>()
</script>

<template>
  <span class="desk-mark">{{ title || 'Limerence' }}</span>
</template>
