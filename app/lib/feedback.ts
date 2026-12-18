export type ToastTone = 'neutral' | 'success' | 'danger'

export interface ToastItem {
  id: number
  message: string
  tone: ToastTone
}

export interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

const toasts = ref<ToastItem[]>([])
let nextToastId = 0
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>()

function dismissToast(id: number) {
  const timer = toastTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    toastTimers.delete(id)
  }
  toasts.value = toasts.value.filter(t => t.id !== id)
}

function showToast(message: string, tone: ToastTone = 'neutral', durationMs = 2600) {
  const id = ++nextToastId
  toasts.value = [...toasts.value.slice(-3), { id, message, tone }]
  if (durationMs > 0) {
    const timer = setTimeout(() => dismissToast(id), durationMs)
    toastTimers.set(id, timer)
  }
  return id
}

export function useToast() {
  return {
    toasts,
    show: showToast,
    dismiss: dismissToast,
  }
}

export const confirmState = reactive<{
  open: boolean
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  danger: boolean
}>({
  open: false,
  title: '',
  message: '',
  confirmLabel: '确定',
  cancelLabel: '取消',
  danger: false,
})

let pendingResolve: ((value: boolean) => void) | undefined

export function resolveConfirm(result: boolean) {
  confirmState.open = false
  const resolve = pendingResolve
  pendingResolve = undefined
  resolve?.(result)
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (pendingResolve) {
    pendingResolve(false)
    pendingResolve = undefined
  }
  confirmState.title = options.title
  confirmState.message = options.message
  confirmState.confirmLabel = options.confirmLabel ?? '确定'
  confirmState.cancelLabel = options.cancelLabel ?? '取消'
  confirmState.danger = !!options.danger
  confirmState.open = true

  return new Promise<boolean>((resolve) => {
    pendingResolve = resolve
  })
}

export function useConfirm() {
  return {
    confirmState,
    confirmAction,
    resolveConfirm,
  }
}
