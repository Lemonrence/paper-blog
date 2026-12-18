<script setup lang="ts">
import { message, postDate, previewImage, request, type Post } from '../../lib/admin'
import { useConfirm } from '../../lib/feedback'

const props = defineProps<{ post: Post }>()
const emit = defineEmits<{ restore: [target: number]; close: [] }>()
const { confirmAction } = useConfirm()

const dialog = ref<HTMLDialogElement>()
const loading = ref(false)
const error = ref('')
const revisions = ref<Post[]>([])
const selected = ref<number>()
const revision = computed(() => revisions.value.find(p => p.revision === selected.value))

async function load() {
  loading.value = true
  error.value = ''
  try {
    const history = await request<Post[]>(`history/${encodeURIComponent(props.post.id)}`)
    revisions.value = history.sort((a, b) => b.revision - a.revision)
    selected.value = (history.find(p => p.revision !== props.post.revision) ?? history[0])?.revision
  } catch (e) { error.value = message(e) }
  finally { loading.value = false }
}

async function restore(target: number) {
  const ok = await confirmAction({
    title: '恢复为工作稿',
    message: `将版本 ${target} 恢复为当前工作稿？线上版本、当前可见范围和密码不会改变。`,
    confirmLabel: '恢复此版本',
  })
  if (!ok) return
  emit('restore', target)
  dialog.value?.close()
}

onMounted(() => {
  dialog.value?.showModal()
  void load()
})
</script>

<template>
  <dialog ref="dialog" class="post-history" aria-label="版本历史" @close="emit('close')">
    <div class="spread dialog-head">
      <h2>版本历史</h2>
      <button type="button" class="outline" autofocus @click="dialog?.close()">关闭</button>
    </div>
    <div class="history-body form-stack">
      <p v-if="loading" role="status">正在读取历史版本…</p>
      <p v-else-if="error" class="error" role="alert">{{ error }} <button type="button" class="link" @click="load">重试</button></p>
      <template v-else-if="revision">
        <div class="spread">
          <select v-model="selected" aria-label="选择历史版本" data-testid="history-version">
            <option v-for="p in revisions" :key="p.revision" :value="p.revision">
              版本 {{ p.revision }} · {{ postDate.format(new Date(p.updatedAt)) }}{{ p.revision === post.revision ? '（当前）' : '' }}
            </option>
          </select>
          <button
            type="button"
            class="primary"
            data-testid="rollback"
            :disabled="post.revision === revision.revision"
            @click="restore(revision.revision)"
          >恢复为工作稿</button>
        </div>
        <div class="history-meta">
          <h3>{{ revision.title || '无标题' }}</h3>
          <p class="muted">{{ [revision.slug, revision.pinned && '置顶', revision.category, ...revision.tags].filter(Boolean).join(' · ') }}</p>
          <p v-if="revision.description" class="history-desc">{{ revision.description }}</p>
        </div>
        <img v-if="revision.cover" class="cover-thumb" :src="previewImage(revision.cover)" alt="此版本的封面" />
        <pre data-testid="history-preview" aria-label="历史版本 Markdown 源码">{{ revision.markdown || '（正文为空）' }}</pre>
      </template>
      <p v-else class="muted">还没有历史版本。保存修改后可在这里查看。</p>
    </div>
  </dialog>
</template>
