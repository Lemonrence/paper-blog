<script setup lang="ts">
import { message, request } from '../../lib/admin'
import { useToast } from '../../lib/feedback'
import DeskIcon from '../ui/DeskIcon.vue'

interface Backup {
  id: string
  createdAt: string
  kind: 'manual' | 'before-restore'
  drafts: number
  published: number
  scheduled: number
  media: number
}
const props = defineProps<{ notice: string }>()
const emit = defineEmits<{ restored: [notice: string] }>()
const toast = useToast()

const list = ref<{ items: Backup[]; damaged: number }>()
const pending = ref('')
const selected = ref<Backup>()
const dialog = ref<HTMLDialogElement>()
const confirmation = ref('')
const notice = ref(props.notice)
const error = ref('')
const verified = ref('')
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hour12: false })
const label = (item: Backup) => `${date.format(new Date(item.createdAt))} · ${item.id.slice(0, 8)}`

async function submit<T>(body: Record<string, string>): Promise<T> {
  const { task } = await $fetch<{ task: string }>('/api/admin/backups', {
    method: 'POST', body, headers: { Prefer: 'respond-async' }, retry: 0,
  })
  while (true) {
    const status = await request<{ done: false } | { done: true; result: T }>('backups?task=' + task)
    if (status.done) return status.result
    await new Promise(resolve => setTimeout(resolve, 750))
  }
}

async function run(action: 'list' | 'create' | 'verify' | 'restore', item?: Backup) {
  if (pending.value || (action === 'restore' && confirmation.value !== '恢复')) return
  pending.value = action
  error.value = ''
  if (action !== 'list') notice.value = ''
  try {
    if (action === 'create') {
      const created = await submit<Backup>({ action })
      notice.value = `已创建并校验快照 ${label(created)}。`
      verified.value = created.id
      toast.show('快照已创建并校验通过', 'success')
    } else if (action === 'verify' && item) {
      verified.value = ''
      await submit({ action, id: item.id })
      verified.value = item.id
      toast.show('快照完整性校验通过', 'success')
      return
    } else if (action === 'restore' && item) {
      const { safety } = await submit<{ safety: Backup }>({ action, id: item.id, confirm: confirmation.value })
      dialog.value?.close()
      toast.show('恢复完成', 'success')
      emit('restored', `恢复完成。恢复前的内容已保存在快照 ${label(safety)}。请刷新其他写作台窗口。`)
      return
    }
    list.value = await request('backups')
  } catch (e) {
    error.value = message(e)
    if (action === 'restore') {
      verified.value = ''
      dialog.value?.close()
      error.value += ' 请刷新写作台，核对最新内容和恢复前快照。'
    }
  } finally { pending.value = '' }
}

function choose(item: Backup) {
  selected.value = item
  confirmation.value = ''
  dialog.value?.showModal()
}

onMounted(() => run('list'))
defineExpose({ canLeave: () => !pending.value && !dialog.value?.open })
</script>

<template>
  <section data-testid="backups" class="backups-view">
    <div class="spread backup-top">
      <div>
        <h2>数据备份</h2>
        <p class="muted">快照保存在本机服务器，包含文章、历史版本、定时发布、站点设置、已发布内容和媒体。</p>
        <p class="muted">不包含管理员账户和主题。恢复时使用当前主题重新生成公开页面。</p>
      </div>
      <button type="button" class="primary" data-testid="create-backup" :disabled="!!pending" @click="run('create')">
        <DeskIcon name="plus" :size="15" />
        <span>{{ pending === 'create' ? '正在创建…' : '创建快照' }}</span>
      </button>
    </div>

    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>

    <div class="spread filters backup-head">
      <h3>服务器快照</h3>
      <button type="button" class="btn-ghost-sm" :disabled="!!pending" @click="run('list')">
        <DeskIcon name="refresh" :size="14" />
        <span>{{ pending === 'list' ? '正在读取…' : '刷新列表' }}</span>
      </button>
    </div>

    <p v-if="list?.damaged" class="error status-line" role="alert">有 {{ list.damaged }} 份快照的清单无法读取，请检查服务器备份目录。</p>

    <ul v-if="list?.items.length" class="post-list">
      <li v-for="item of list.items" :key="item.id" :data-id="item.id">
        <div class="post-label">
          <div class="row">
            <time :datetime="item.createdAt">{{ date.format(new Date(item.createdAt)) }}</time>
            <span class="backup-kind">{{ item.kind === 'manual' ? '手动创建' : '恢复前自动' }}</span>
            <small class="backup-id">{{ item.id.slice(0, 8) }}</small>
          </div>
          <small>文章 {{ item.drafts }} · 已发布 {{ item.published }} · 定时 {{ item.scheduled }} · 媒体 {{ item.media }}</small>
        </div>
        <div class="snapshot-actions">
          <button
            type="button"
            class="btn-ghost-sm"
            :class="{ verified: verified === item.id }"
            :disabled="!!pending"
            :aria-label="`校验快照 ${label(item)}`"
            @click="selected = item; run('verify', item)"
          >
            <DeskIcon v-if="verified === item.id" name="check" :size="14" />
            <span>{{ pending === 'verify' && selected?.id === item.id ? '校验中…' : verified === item.id ? '校验通过' : '校验' }}</span>
          </button>
          <button
            type="button"
            class="outline"
            :disabled="!!pending"
            :aria-label="`恢复快照 ${label(item)}`"
            @click="choose(item)"
          >恢复</button>
        </div>
      </li>
    </ul>
    <div v-else-if="list && !list.damaged" class="empty-state">
      <p>还没有服务器快照。选择「创建快照」保存当前全部内容。</p>
    </div>

    <dialog ref="dialog" aria-labelledby="restore-title" data-testid="restore-dialog" @cancel="pending && $event.preventDefault()">
      <form class="form-stack" @submit.prevent="run('restore', selected)">
        <h2 id="restore-title">恢复这份快照？</h2>
        <p v-if="selected" class="restore-meta">{{ label(selected) }}<br />文章 {{ selected.drafts }} · 已发布 {{ selected.published }} · 定时 {{ selected.scheduled }} · 媒体 {{ selected.media }}</p>
        <p>服务器会先校验快照，再自动备份当前内容。恢复将替换文章、历史版本、定时任务和站点设置，公开页面会立即切换。已到期的任务可能很快发布。</p>
        <p class="muted">请先保存并关闭其他编辑窗口。只补回缺失的媒体，不删除或覆盖现有文件，也不更改管理员密码。</p>
        <label>输入「恢复」以确认
          <input v-model="confirmation" name="confirm" autocomplete="off" required :disabled="!!pending" />
        </label>
        <div class="row">
          <button type="button" class="outline" :disabled="!!pending" autofocus @click="dialog?.close()">取消</button>
          <button type="submit" class="primary" :disabled="!!pending || confirmation !== '恢复'">{{ pending ? '正在恢复…' : '确认恢复' }}</button>
        </div>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
.backup-top {
  align-items: flex-start;
  gap: 16px;
}

.backup-top p {
  margin-top: 4px;
  font-size: 0.84375rem;
  line-height: 1.65;
}

.backup-head {
  margin-top: 28px;
}

.backup-head h3 {
  font-size: 0.9375rem;
  color: var(--ink);
}

.post-list > li {
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px 24px;
}

.post-label {
  min-width: 0;
  font: inherit;
  font-variant-numeric: tabular-nums;
}

.post-label .row {
  align-items: baseline;
  gap: 4px 10px;
}

.backup-kind {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--soft);
  color: var(--muted);
  font-size: 0.75rem;
}

.backup-id {
  font-family: var(--code);
  font-size: 0.78125rem;
  color: var(--tertiary);
}

.snapshot-actions {
  display: flex;
  align-items: center;
  justify-self: end;
  gap: 12px;
}

.snapshot-actions .verified {
  color: var(--success);
}

.snapshot-actions button {
  min-height: 36px;
}

time {
  font-size: 0.9375rem;
  font-weight: 500;
  color: var(--ink);
}

.restore-meta {
  font-variant-numeric: tabular-nums;
  font-size: 0.875rem;
  padding: 10px 12px;
  background: var(--soft);
  border-radius: 6px;
}

@media (max-width: 760px) {
  .post-list > li {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .snapshot-actions {
    gap: 10px;
  }
}

dialog {
  width: min(94vw, 520px);
  padding: clamp(18px, 4vw, 28px);
}
</style>
