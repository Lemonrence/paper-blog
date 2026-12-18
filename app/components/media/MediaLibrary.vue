<script setup lang="ts">
import '../../assets/admin-writing.css'
import { isVideo, mediaMarkdown, message, previewImage, request, type Post } from '../../lib/admin'
import { useConfirm, useToast } from '../../lib/feedback'
import DeskIcon from '../ui/DeskIcon.vue'
import type MediaUpload from './MediaUpload.vue'

const props = defineProps<{ media: string[]; posts: Post[] }>()
const emit = defineEmits<{ uploaded: [url: string]; removed: [url: string]; reload: [] }>()
const { confirmAction } = useConfirm()
const toast = useToast()

const uploader = ref<InstanceType<typeof MediaUpload>>()
const copied = ref('')
const failed = ref('')
const deleting = ref('')
const status = ref('')
const error = ref('')
const expanded = ref(new Set<string>())
const dragging = ref(false)
let dragDepth = 0
const previewUrl = ref('')
const lightbox = ref<HTMLDialogElement>()

const references = computed(() => {
  const index = new Map<string, Post[]>()
  for (const post of props.posts) {
    const urls = new Set(post.markdown.match(/\/media\/[\da-f-]+\.(?:webp|gif|mp4|webm)/gi))
    if (post.cover) urls.add(post.cover)
    for (const url of urls) {
      const posts = index.get(url) || []
      posts.push(post)
      index.set(url, posts)
    }
  }
  return index
})

const unused = computed(() => props.media.filter(url => !references.value.has(url)))
const filters = ['全部', '图片', '视频', '未使用'] as const
const filter = ref<typeof filters[number]>('全部')

const counts = computed(() => ({
  '全部': props.media.length,
  '图片': props.media.filter(u => !isVideo(u)).length,
  '视频': props.media.filter(u => isVideo(u)).length,
  '未使用': unused.value.length,
}))

const visible = computed(() => {
  if (filter.value === '未使用') return unused.value
  if (filter.value === '全部') return props.media
  return props.media.filter(url => isVideo(url) === (filter.value === '视频'))
})

function uploaded(url: string) {
  emit('uploaded', url)
  if (!visible.value.includes(url)) filter.value = '全部'
  toast.show('媒体已上传', 'success')
}

function filename(url: string) {
  return url.slice(url.lastIndexOf('/') + 1)
}

const sizes = reactive(new Map<string, string>())
async function loadSize(url: string) {
  if (sizes.has(url)) return
  sizes.set(url, '读取中…')
  try {
    // 后台预览接口只接受 GET，用首字节请求读取文件总长。
    const response = await fetch(previewImage(url), { headers: { Range: 'bytes=0-0' } })
    const total = response.status === 206
      ? response.headers.get('content-range')?.split('/').pop()
      : response.headers.get('content-length')
    await response.body?.cancel()
    const bytes = Number(total)
    if (!response.ok || !total || !Number.isSafeInteger(bytes)) throw new Error()
    sizes.set(url, bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 ** 2).toFixed(1)} MB`)
  } catch {
    sizes.delete(url)
  }
}

function toggleDetails(url: string) {
  const next = new Set(expanded.value)
  if (next.has(url)) {
    next.delete(url)
  } else {
    next.add(url)
    void loadSize(url)
  }
  expanded.value = next
}

function openLightbox(url: string) {
  previewUrl.value = previewImage(url)
  nextTick(() => lightbox.value?.showModal())
}

async function copy(url: string) {
  failed.value = copied.value = ''
  try {
    await navigator.clipboard.writeText(mediaMarkdown(url))
    copied.value = url
    toast.show('已复制 Markdown 引用', 'success')
    setTimeout(() => {
      if (copied.value === url) copied.value = ''
    }, 1500)
  } catch {
    failed.value = url
  }
}

async function remove(url?: string) {
  const urls = url ? [url] : unused.value
  if (deleting.value || !urls.length) return
  const subject = url ? `文件 ${filename(url)}` : `媒体库中未被工作稿引用的 ${urls.length} 个文件`
  const ok = await confirmAction({
    title: '删除媒体文件',
    message: `确定永久删除${subject}？已发布、定时发布和历史版本仍在使用的文件会自动保留，其余文件删除后无法恢复。`,
    confirmLabel: '永久删除',
    danger: true,
  })
  if (!ok) return

  let removed = 0
  let protectedCount = 0
  error.value = ''
  try {
    for (const item of urls) {
      deleting.value = item
      status.value = `正在检查并删除 ${removed + protectedCount + 1} / ${urls.length}…`
      try {
        await request<{ ok: true }>('remove-media', { url: item })
        emit('removed', item)
        removed++
      } catch (e) {
        if ((e as { status?: number }).status !== 409) throw e
        protectedCount++
      }
    }
    const msg = `已删除 ${removed} 个文件` + (protectedCount ? `，${protectedCount} 个仍在被历史版本引用已保留` : '')
    toast.show(msg, removed ? 'success' : 'neutral')
  } catch (e) { error.value = message(e) }
  finally {
    deleting.value = ''
    status.value = `已删除 ${removed} 个文件。` + (protectedCount ? `${protectedCount} 个文件仍被引用，已保留。` : '')
  }
}

function onDragEnter(event: DragEvent) {
  if (!event.dataTransfer?.types?.includes('Files')) return
  dragDepth++
  dragging.value = true
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dragging.value = false
}

function onDrop(event: DragEvent) {
  dragDepth = 0
  dragging.value = false
  uploader.value?.pick(event.dataTransfer?.files)
}

defineExpose({
  canLeave: async () => {
    if (deleting.value) return false
    if (!uploader.value?.pending) return true
    return await confirmAction({
      title: '仍有文件正在上传',
      message: '离开页面会中断当前上传，确定放弃并离开？',
      confirmLabel: '放弃并离开',
      danger: true,
    })
  },
})
</script>

<template>
  <section
    class="media-library"
    data-testid="media-library"
    @dragenter.prevent="onDragEnter"
    @dragleave.prevent="onDragLeave"
    @dragover.prevent
    @drop.prevent="onDrop"
    @paste="uploader?.pick($event.clipboardData?.files)"
  >
    <div v-if="dragging" class="dropzone-overlay" aria-hidden="true">
      <div class="dropzone-card">
        <DeskIcon name="upload" :size="20" />
        <span>松开鼠标即可上传图片或视频</span>
      </div>
    </div>

    <div class="page-header spread">
      <div>
        <h1>媒体</h1>
        <p class="page-subtitle">支持拖拽或粘贴上传。图片（含 GIF）≤ 10 MB，MP4 / WebM 视频 ≤ 100 MB。</p>
      </div>
      <button type="button" class="primary" data-testid="upload" @click="uploader?.open()">
        <DeskIcon name="upload" :size="15" />
        <span>上传图片或视频</span>
      </button>
    </div>

    <MediaUpload ref="uploader" @uploaded="uploaded" />

    <div v-if="media.length" class="media-toolbar spread">
      <div class="filter-tabs" role="group" aria-label="筛选媒体">
        <button
          v-for="item in filters"
          :key="item"
          type="button"
          :aria-pressed="filter === item"
          @click="filter = item"
        >{{ item }}<span v-if="counts[item]" class="filter-count" aria-hidden="true">{{ counts[item] }}</span></button>
      </div>
      <div class="row toolbar-meta">
        <span class="muted" role="status">{{ visible.length }} 个文件</span>
        <button
          type="button"
          class="btn-ghost-danger"
          data-testid="cleanup-media"
          :disabled="!!deleting || !unused.length || uploader?.pending"
          @click="remove()"
        >清理未使用文件（{{ unused.length }}）</button>
      </div>
    </div>

    <p v-if="status" class="notice status-line" role="status">{{ status }}</p>
    <p v-if="error" class="error status-line" role="alert">{{ error }}</p>

    <ul v-if="visible.length" class="library media-grid">
      <li v-for="url in visible" :key="url" :data-url="url" class="media-card">
        <video
          v-if="isVideo(url)"
          controls
          playsinline
          preload="metadata"
          :src="previewImage(url)"
          :aria-label="filename(url)"
        />
        <button
          v-else
          type="button"
          class="media-preview"
          :aria-label="`预览 ${filename(url)}`"
          @click="openLightbox(url)"
        >
          <img :src="previewImage(url)" loading="lazy" :alt="filename(url)" />
        </button>

        <div class="media-card-body">
          <div class="media-head">
            <span class="media-name" :title="filename(url)">{{ filename(url) }}</span>
            <span class="media-meta">
              <span class="meta-ext">{{ url.split('.').pop()?.toUpperCase() }}</span>
              <span>{{ references.get(url)?.length || 0 }} 篇引用</span>
            </span>
          </div>

          <div class="media-actions">
            <button
              type="button"
              class="btn-ghost-sm"
              aria-live="polite"
              @click="copy(url)"
            >
              <DeskIcon :name="copied === url ? 'check' : 'copy'" :size="14" />
              <span>{{ copied === url ? '已复制' : '复制 Markdown' }}</span>
            </button>
            <button
              type="button"
              class="btn-ghost-sm"
              data-testid="media-details"
              :aria-expanded="expanded.has(url)"
              @click="toggleDetails(url)"
            >
              <span>详情</span>
              <DeskIcon class="detail-chevron" :class="{ open: expanded.has(url) }" name="chevron" :size="14" />
            </button>
            <button
              type="button"
              class="btn-ghost-danger media-delete"
              data-testid="remove-media"
              :disabled="!!deleting || references.has(url)"
              :title="references.has(url) ? '文件正在被文章引用，无法删除' : '删除此文件'"
              @click="remove(url)"
            >{{ deleting === url ? '删除中…' : '删除' }}</button>
          </div>

          <div v-if="expanded.has(url)" class="media-detail-box">
            <div class="media-size" aria-live="polite">
              <span>{{ isVideo(url) ? '视频' : '图片' }} · {{ sizes.get(url) || '大小未知' }}</span>
              <button v-if="!sizes.has(url)" type="button" class="link" @click="loadSize(url)">重试</button>
            </div>
            <div v-if="references.get(url)?.length" class="media-refs">
              <div v-for="p in references.get(url)" :key="p.id" class="reference">
                <span v-if="p.trashed">{{ p.title || '无标题' }}（回收站）</span>
                <NuxtLink v-else :to="{ path: '/admin', query: { post: p.id } }">{{ p.title || '无标题' }}</NuxtLink>
              </div>
            </div>
            <p v-else class="muted">当前未被工作稿引用（发布或历史版本引用会在删除时自动校验）。</p>
          </div>

          <label v-if="failed === url" class="manual-copy">
            <span>请手动复制</span>
            <input readonly :value="mediaMarkdown(url)" @focus="($event.target as HTMLInputElement).select()" />
          </label>
        </div>
      </li>
    </ul>

    <div v-else class="empty-state">
      <p v-if="media.length">{{ filter === '未使用' ? '没有未使用的文件。' : `没有${filter}。` }}</p>
      <p v-else>还没有媒体文件。可拖入图片或视频，或在文章编辑器内直接粘贴截图。</p>
      <div class="empty-actions">
        <button v-if="media.length" type="button" class="outline" @click="filter = '全部'">查看全部</button>
        <button v-else type="button" class="primary" @click="uploader?.open()">上传第一张图片</button>
      </div>
    </div>

    <dialog
      ref="lightbox"
      class="media-lightbox"
      aria-label="图片预览"
      @close="previewUrl = ''"
      @click.self="lightbox?.close()"
    >
      <img v-if="previewUrl" :src="previewUrl" alt="媒体预览" @click="lightbox?.close()" />
      <button type="button" class="lightbox-close" @click="lightbox?.close()">关闭预览</button>
    </dialog>
  </section>
</template>

<style scoped>
.media-library {
  position: relative;
  container-type: inline-size;
  font-variant-numeric: tabular-nums;
}

.page-subtitle {
  margin-top: 4px;
  font-size: 0.84375rem;
  color: var(--muted);
}

.dropzone-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(14, 14, 13, 0.42);
  display: grid;
  place-items: center;
  padding: 24px;
}

.dropzone-card {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 18px 26px;
  background: var(--paper);
  color: var(--ink);
  border: 1px dashed var(--edge);
  border-radius: 8px;
  font-size: 0.9375rem;
  font-weight: 500;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.16);
}

.media-toolbar {
  margin-top: 16px;
  border-bottom: 1px solid var(--line);
  gap: 8px 16px;
}

.toolbar-meta {
  gap: 12px;
  padding-bottom: 6px;
}

.library.media-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 14px;
  align-items: start;
  margin: 20px 0 0;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;
}

.media-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--field);
  overflow: hidden;
  transition: border-color 150ms var(--ease-out);
}

.media-card:hover {
  border-color: var(--edge);
}

.media-preview {
  display: block;
  width: 100%;
  padding: 0;
  min-height: 0;
  cursor: zoom-in;
  background: var(--soft);
}

.media-card img,
.media-card video {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: contain;
  background: var(--soft);
}

.media-card-body {
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.media-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.media-name {
  display: block;
  font-weight: 500;
  font-size: 0.84375rem;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.media-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--tertiary);
  font-size: 0.75rem;
}

.meta-ext {
  padding: 0 5px;
  border-radius: 3px;
  background: var(--soft);
  color: var(--muted);
}

.media-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  margin-left: -6px;
}

.media-delete {
  margin-left: auto;
}

.detail-chevron {
  transition: transform 150ms var(--ease-out);
}

.detail-chevron.open {
  transform: rotate(180deg);
}

.media-detail-box {
  padding-top: 8px;
  border-top: 1px solid var(--line);
  font-size: 0.8125rem;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.media-size {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--muted);
}

.media-refs {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.media-grid .reference {
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
}

.media-grid .reference a {
  display: inline-block;
  padding-block: 2px;
}

.manual-copy {
  margin-top: 4px;
}

.media-lightbox {
  max-width: 96vw;
  max-height: 96vh;
  width: auto;
  border: 0;
  padding: 0;
  background: transparent;
  box-shadow: none;
}

.media-lightbox::backdrop {
  background: rgba(14, 14, 13, 0.9);
}

.media-lightbox img {
  display: block;
  max-width: 94vw;
  max-height: calc(94dvh - 52px);
  object-fit: contain;
  cursor: zoom-out;
  border-radius: 6px;
}

.lightbox-close {
  display: block;
  margin: 8px auto 0;
  padding: 6px 14px;
  color: #ededea;
  font-size: 0.875rem;
}

@container (max-width: 34rem) {
  .media-toolbar {
    padding-bottom: 6px;
  }

  .toolbar-meta {
    width: 100%;
    justify-content: space-between;
    padding-bottom: 2px;
  }
}

@container (min-width: 36rem) {
  .library.media-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 20px 16px;
  }
}

@container (min-width: 50rem) {
  .library.media-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
