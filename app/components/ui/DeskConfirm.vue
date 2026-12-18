<script setup lang="ts">
import { useConfirm } from '../../lib/feedback'

const { confirmState, resolveConfirm } = useConfirm()
const dialog = ref<HTMLDialogElement>()
const cancelBtn = ref<HTMLButtonElement>()
const okBtn = ref<HTMLButtonElement>()

watch(() => confirmState.open, async (isOpen) => {
  if (isOpen) {
    await nextTick()
    if (dialog.value && !dialog.value.open) {
      dialog.value.showModal()
    }
    if (confirmState.danger) cancelBtn.value?.focus()
    else okBtn.value?.focus()
  } else if (dialog.value?.open) {
    dialog.value.close()
  }
})
</script>

<template>
  <dialog
    ref="dialog"
    class="confirm-dialog"
    data-testid="confirm-dialog"
    aria-labelledby="confirm-title"
    aria-describedby="confirm-message"
    @cancel.prevent="resolveConfirm(false)"
    @click.self="resolveConfirm(false)"
  >
    <div class="confirm-body">
      <h2 id="confirm-title">{{ confirmState.title }}</h2>
      <p id="confirm-message" class="muted">{{ confirmState.message }}</p>
      <div class="confirm-actions">
        <button
          ref="cancelBtn"
          type="button"
          class="outline"
          data-testid="confirm-cancel"
          @click="resolveConfirm(false)"
        >
          {{ confirmState.cancelLabel }}
        </button>
        <button
          ref="okBtn"
          type="button"
          :class="confirmState.danger ? 'btn-danger-solid' : 'primary'"
          data-testid="confirm-ok"
          @click="resolveConfirm(true)"
        >
          {{ confirmState.confirmLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>
