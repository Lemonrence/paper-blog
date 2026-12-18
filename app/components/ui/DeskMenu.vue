<script setup lang="ts">
import DeskIcon, { type DeskIconName } from './DeskIcon.vue'

export interface DeskMenuItem {
  id: string
  label: string
  icon?: DeskIconName
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  dividerBefore?: boolean
  href?: string
  external?: boolean
  onSelect?: () => void
}

const props = withDefaults(
  defineProps<{
    items: DeskMenuItem[]
    label?: string
    align?: 'left' | 'right'
    icon?: DeskIconName
    triggerClass?: string
    testId?: string
  }>(),
  {
    label: '更多操作',
    align: 'right',
    icon: 'more',
    triggerClass: 'btn-icon',
  },
)

const open = ref(false)
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLDivElement>()
const coords = reactive({ top: 0, left: 0 })

async function positionMenu() {
  await nextTick()
  const btn = trigger.value
  const menu = panel.value
  if (!btn || !menu) return
  const rect = btn.getBoundingClientRect()
  const menuRect = menu.getBoundingClientRect()
  const margin = 8
  let top = rect.bottom + 6
  if (top + menuRect.height > window.innerHeight - margin && rect.top - menuRect.height - 6 > margin) {
    top = rect.top - menuRect.height - 6
  }
  let left = props.align === 'right' ? rect.right - menuRect.width : rect.left
  left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin))
  coords.top = Math.round(top)
  coords.left = Math.round(left)
}

function close(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) nextTick(() => trigger.value?.focus())
}

async function toggle() {
  if (open.value) {
    close(false)
    return
  }
  open.value = true
  await positionMenu()
  const first = panel.value?.querySelector<HTMLElement>('.desk-menu-item:not(:disabled)')
  first?.focus()
}

function pick(item: DeskMenuItem) {
  if (item.disabled) return
  close(false)
  item.onSelect?.()
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Node | null
  if (!target) return
  if (trigger.value?.contains(target) || panel.value?.contains(target)) return
  close(false)
}

function onKeydown(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close(true)
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const list = Array.from(panel.value?.querySelectorAll<HTMLElement>('.desk-menu-item:not(:disabled)') || [])
  if (!list.length) return
  event.preventDefault()
  const index = list.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Home') return list[0]?.focus()
  if (event.key === 'End') return list[list.length - 1]?.focus()
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const next = index < 0 ? 0 : (index + delta + list.length) % list.length
  list[next]?.focus()
}

function onViewportChange() {
  close(false)
}

watch(open, (active) => {
  if (typeof window === 'undefined') return
  if (active) {
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeydown, true)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
  } else {
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('keydown', onKeydown, true)
    window.removeEventListener('resize', onViewportChange)
    window.removeEventListener('scroll', onViewportChange, true)
  }
})

onBeforeUnmount(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <button
    ref="trigger"
    type="button"
    :class="triggerClass"
    :data-testid="testId"
    :aria-label="label"
    :aria-expanded="open"
    aria-haspopup="menu"
    @click.stop="toggle"
  >
    <DeskIcon :name="icon" :size="16" />
  </button>
  <Teleport to="body">
    <div
      v-if="open"
      ref="panel"
      class="desk-menu-panel"
      role="menu"
      :aria-label="label"
      :style="{ top: `${coords.top}px`, left: `${coords.left}px` }"
    >
      <template v-for="item in items" :key="item.id">
        <div v-if="item.dividerBefore" class="desk-menu-divider" role="separator" />
        <a
          v-if="item.href"
          class="desk-menu-item"
          role="menuitem"
          :href="item.href"
          :target="item.external ? '_blank' : undefined"
          :rel="item.external ? 'noopener' : undefined"
          @click="close(false)"
        >
          <DeskIcon v-if="item.icon" :name="item.icon" :size="15" />
          <span class="desk-menu-label">{{ item.label }}</span>
          <DeskIcon v-if="item.external && item.icon !== 'external' && item.icon !== 'external-box'" name="external" :size="13" />
        </a>
        <button
          v-else
          type="button"
          class="desk-menu-item"
          :class="{ danger: item.danger }"
          role="menuitem"
          :disabled="item.disabled"
          @click="pick(item)"
        >
          <DeskIcon v-if="item.icon" :name="item.icon" :size="15" />
          <span class="desk-menu-label">{{ item.label }}</span>
          <span v-if="item.shortcut" class="desk-menu-shortcut">{{ item.shortcut }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
