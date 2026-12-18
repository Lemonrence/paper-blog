<script setup lang="ts">
import { useToast } from '../../lib/feedback'
import DeskIcon from './DeskIcon.vue'

const { toasts, dismiss } = useToast()
</script>

<template>
  <div class="toast-stack" role="status" aria-live="polite" aria-relevant="additions">
    <div
      v-for="item in toasts"
      :key="item.id"
      class="toast-item"
      :data-tone="item.tone"
    >
      <span class="toast-dot" aria-hidden="true" />
      <span class="toast-text">{{ item.message }}</span>
      <button
        type="button"
        class="toast-close"
        aria-label="关闭提示"
        @click="dismiss(item.id)"
      >
        <DeskIcon name="x" :size="14" />
      </button>
    </div>
  </div>
</template>
