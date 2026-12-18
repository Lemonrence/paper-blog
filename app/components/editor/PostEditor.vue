<script setup lang="ts">
import '../../assets/admin-writing.css'
import { isVideo, mediaMarkdown, postDate, previewImage, stage, visibilityLabels, type Post, type PostAction } from '../../lib/admin'
import { useDeskTheme } from '../../lib/theme'
import { useConfirm, useToast } from '../../lib/feedback'
import { useDraft } from '../../lib/draft'
import PostHistory from '../posts/PostHistory.vue'
import DeskIcon from '../ui/DeskIcon.vue'
import DeskMenu, { type DeskMenuItem } from '../ui/DeskMenu.vue'
import type RichText from './RichText.vue'
import type MediaUpload from '../media/MediaUpload.vue'

const props = defineProps<{ post?: Post; media: string[]; categories?: string[] }>()
const emit = defineEmits<{ update: [post: Post]; uploaded: [url: string] }>()

const { isDark, toggleTheme } = useDeskTheme()
const { confirmAction } = useConfirm()
const toast = useToast()

const rich = ref<InstanceType<typeof RichText>>()
const uploader = ref<InstanceType<typeof MediaUpload>>()
const textarea = ref<HTMLTextAreaElement>()
const settingsBtn = ref<HTMLButtonElement>()
const inspector = ref<HTMLElement>()
const preview = ref<HTMLDialogElement>()
const previewUrl = ref('')
const library = ref<HTMLDialogElement>()
const pickerFilter = ref<'all' | 'image' | 'video'>('all')
const pickerQuery = ref('')
const source = ref(false)
const settingsOpen = ref(false)
const copied = ref('')
const choosingCover = ref(false)
const historyOpen = ref(false)
const due = ref('')
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

const {
  base, draft, status, dirty, saving, action, error, conflict, save, perform, editorKey,
  password, passwordLength, needsPassword,
} = useDraft(props.post, () => rich.value?.sync(), post => emit('update', post))

const images = computed(() => props.media.filter(url => !isVideo(url)))
const pickerItems = computed(() => {
  const pool = choosingCover.value ? images.value : props.media
  const term = pickerQuery.value.trim().toLowerCase()
  return pool.filter(url => {
    if (!choosingCover.value && pickerFilter.value !== 'all') {
      if (pickerFilter.value === 'video' && !isVideo(url)) return false
      if (pickerFilter.value === 'image' && isVideo(url)) return false
    }
    return !term || url.toLowerCase().includes(term)
  })
})
const uploading = computed(() => !!uploader.value?.pending)
const locked = computed(() => !!base.value.locked || base.value.liveRevision !== null)
const live = computed(() => base.value.liveRevision !== null)
const blocked = computed(() => !!action.value || uploading.value || conflict.value)
const ready = computed(() => source.value || rich.value?.ready)
const charCount = computed(() => draft.markdown.replace(/\s/g, '').length)
const readingMinutes = computed(() => Math.max(1, Math.ceil(charCount.value / 300)))

const statusTone = computed(() => {
  if (conflict.value || (dirty.value && error.value)) return 'danger'
  if (saving.value || dirty.value || passwordLength.value) return 'warning'
  if (base.value.id) return 'ok'
  return 'idle'
})

// 字段校验返回字段路径，业务冲突返回中文提示，两者都要定位到相应输入框。
const fieldIssue = computed(() => {
  if (/固定链接|\bslug\b/i.test(error.value)) return { field: 'slug', label: '固定链接' }
  if (/\btags\b/.test(error.value)) return { field: 'tags', label: '标签' }
  if (/文章密码|\bpassword\b/.test(error.value)) return { field: 'password', label: '文章密码' }
  if (/未来时间|定时发布时间|\bdue\b/.test(error.value)) return { field: 'due', label: '定时发布' }
})

function focusIssue() {
  if (fieldIssue.value) inspector.value?.querySelector<HTMLElement>(`[name="${fieldIssue.value.field}"]`)?.focus()
}

function openSettings() {
  if (settingsOpen.value) {
    closeSettings()
    return
  }
  settingsOpen.value = true
  nextTick(() => {
    if (fieldIssue.value) focusIssue()
    else if (needsPassword.value) password.value?.focus()
    else inspector.value?.querySelector<HTMLElement>('.drawer-body')?.scrollTo(0, 0)
  })
}

function closeSettings() {
  if (!settingsOpen.value) return
  settingsOpen.value = false
  nextTick(() => settingsBtn.value?.focus({ preventScroll: true }))
}

async function manualSave() {
  if (await save()) toast.show('已保存工作稿', 'success')
}

async function run(kind: PostAction | 'preview' | 'history') {
  if (blocked.value) return
  const cancel = base.value.scheduledAt ? '这也会取消当前的定时发布。' : ''
  if (kind === 'trash') {
    const ok = await confirmAction({
      title: '移入回收站',
      message: (live.value ? '文章将从公开博客撤下并移入回收站。' : '确定将这篇文章移入回收站？') + cancel,
      confirmLabel: '移入回收站',
      danger: true,
    })
    if (!ok) return
  }
  if (kind === 'withdraw') {
    const ok = await confirmAction({
      title: '撤回发布',
      message: '确定从公开博客撤回这篇文章？工作稿会保留在后台。' + cancel,
      confirmLabel: '撤回发布',
      danger: true,
    })
    if (!ok) return
  }
  if (kind === 'publish' && cancel) {
    const ok = await confirmAction({
      title: '立即发布',
      message: '确定立即发布当前工作稿并取消定时发布？',
      confirmLabel: '立即发布',
    })
    if (!ok) return
  }

  if (kind === 'history') {
    return perform({ kind, open: () => { historyOpen.value = true } })
  }
  if (kind === 'preview') {
    return perform({
      kind,
      open: id => {
        previewUrl.value = `/api/admin/preview/${encodeURIComponent(id)}`
        preview.value?.showModal()
      },
    })
  }
  const saved = await perform({ kind })
  if (saved) {
    if (kind === 'publish') toast.show(live.value ? '文章已更新发布' : '文章已发布', 'success')
    else if (kind === 'withdraw') toast.show('已从公开博客撤回')
    else if (kind === 'cancel') toast.show('已取消定时发布')
    else if (kind === 'trash') toast.show('已移入回收站')
  }
}

async function schedule() {
  if (blocked.value || needsPassword.value) return
  const date = new Date(due.value)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  if (!(date.getTime() > Date.now()) || local.toISOString().slice(0, 16) !== due.value) {
    error.value = '请选择有效的未来时间（本地时间）。'
    return
  }
  if (base.value.scheduledAt) {
    const ok = await confirmAction({
      title: '替换定时发布',
      message: '用当前工作稿和新时间替换原来的定时发布？',
      confirmLabel: '替换定时',
    })
    if (!ok) return
  }
  if (await perform({ kind: 'schedule', due: date.toISOString() })) {
    due.value = ''
    toast.show('已设定定时发布', 'success')
    await nextTick()
    inspector.value?.querySelector<HTMLElement>('.scheduled-info')?.focus()
  }
}

function setSource(value: boolean) {
  if (value === source.value) return
  rich.value?.sync()
  source.value = value
  if (value) nextTick(() => textarea.value?.focus())
}

function fallback() {
  source.value = true
  error.value = '可视化编辑器未能加载，已切换到源码模式。'
}

function openLibrary(cover: boolean) {
  choosingCover.value = cover
  pickerFilter.value = cover ? 'image' : 'all'
  pickerQuery.value = ''
  nextTick(() => library.value?.showModal())
}

function choose(url: string) {
  library.value?.close()
  if (choosingCover.value) draft.cover = url
  else insertMedia(url)
}

function insertMedia(url: string) {
  const text = `\n\n${mediaMarkdown(url)}\n\n`
  const el = textarea.value
  if (el) {
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end')
    draft.markdown = el.value
    el.focus()
  } else rich.value?.add(text)
}

function receive(event: ClipboardEvent | DragEvent) {
  const files = 'clipboardData' in event ? event.clipboardData?.files : event.dataTransfer?.files
  if (!files?.length) return
  event.preventDefault()
  uploader.value?.pick(files)
}

function shortcut(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (!action.value) void manualSave()
    return
  }
  if (event.key === 'Escape' && settingsOpen.value && !library.value?.open && !preview.value?.open && !historyOpen.value) {
    if (window.innerWidth < 1180) closeSettings()
  }
}

function unload(event: BeforeUnloadEvent) {
  rich.value?.sync()
  if (dirty.value || passwordLength.value || action.value || uploading.value) {
    event.preventDefault()
    event.returnValue = true
  }
}

async function copyLocal() {
  rich.value?.sync()
  try {
    await navigator.clipboard.writeText([
      draft.title, draft.slug, draft.category, draft.tags, draft.description, draft.cover,
      visibilityLabels[draft.visibility], draft.pinned ? '置顶' : '', draft.markdown,
    ].filter(Boolean).join('\n\n'))
    copied.value = '已复制本地内容'
    toast.show('已复制本地内容', 'success')
  } catch {
    setSource(true)
    copied.value = '请手动复制本地内容'
  }
}

const moreMenu = computed<DeskMenuItem[]>(() => {
  const items: DeskMenuItem[] = [
    {
      id: 'save-now',
      label: '立即保存',
      icon: 'check',
      shortcut: 'Ctrl+S',
      disabled: !!action.value || saving.value || conflict.value,
      onSelect: () => void manualSave(),
    },
    {
      id: 'upload-media',
      label: '上传图片或视频',
      icon: 'upload',
      disabled: !ready.value,
      onSelect: () => uploader.value?.open(),
    },
    {
      id: 'open-lib',
      label: '打开媒体库',
      icon: 'media',
      disabled: !ready.value || !props.media.length,
      onSelect: () => openLibrary(false),
    },
    {
      id: 'history',
      label: '版本历史',
      icon: 'history',
      disabled: !base.value.id || blocked.value,
      onSelect: () => void run('history'),
    },
  ]
  if (live.value) {
    items.push({
      id: 'view-live',
      label: '查看线上版本',
      icon: 'external-box',
      href: `/posts/${base.value.slug}/`,
      external: true,
    })
  }
  items.push({
    id: 'toggle-theme',
    label: isDark.value ? '切换浅色外观' : '切换深色外观',
    icon: isDark.value ? 'sun' : 'moon',
    dividerBefore: true,
    onSelect: toggleTheme,
  })
  if (base.value.id) {
    if (live.value) {
      items.push({
        id: 'withdraw-menu',
        label: '撤回发布',
        icon: 'back',
        danger: true,
        dividerBefore: true,
        disabled: blocked.value,
        onSelect: () => void run('withdraw'),
      })
    }
    items.push({
      id: 'trash-menu',
      label: '移入回收站',
      icon: 'trash',
      danger: true,
      dividerBefore: !live.value,
      disabled: blocked.value,
      onSelect: () => void run('trash'),
    })
  }
  return items
})

onMounted(() => {
  window.addEventListener('keydown', shortcut, true)
  window.addEventListener('beforeunload', unload)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut, true)
  window.removeEventListener('beforeunload', unload)
})

defineExpose({
  async canLeave() {
    if (action.value) return false
    if (uploading.value) {
      const leave = await confirmAction({
        title: '仍有文件正在上传',
        message: '离开页面会中断当前上传，确定放弃并返回列表？',
        confirmLabel: '放弃并离开',
        danger: true,
      })
      if (!leave) return false
    }
    if (await save()) return true
    return await confirmAction({
      title: '放弃未保存的修改？',
      message: '当前工作稿有尚未保存到服务器的更改，确定放弃这些修改并返回列表？',
      confirmLabel: '放弃修改',
      danger: true,
    })
  },
})
</script>

<template>
  <section data-testid="editor" class="editor-view" aria-label="文章编辑器">
    <header class="editor-topbar">
      <div class="topbar-left">
        <NuxtLink to="/admin" class="back" aria-label="返回列表">
          <DeskIcon name="back" :size="16" />
          <span>返回列表</span>
        </NuxtLink>
        <span class="save-pill" role="status" data-testid="save-status" :data-state="statusTone">
          <span class="save-dot" aria-hidden="true" />
          <span>{{ status }}</span>
        </span>
      </div>

      <div class="topbar-center">
        <div class="segmented" role="group" aria-label="编辑模式">
          <button type="button" :aria-pressed="!source" :disabled="uploading" @click="setSource(false)">可视化</button>
          <button type="button" :aria-pressed="source" :disabled="uploading" data-testid="source-mode" @click="setSource(true)">源码</button>
        </div>
      </div>

      <div class="topbar-right">
        <button
          type="button"
          class="btn-ghost-sm hide-sm"
          :disabled="!!action || saving || conflict"
          title="Ctrl + S"
          data-testid="save"
          @click="manualSave"
        >保存</button>
        <button
          type="button"
          class="outline"
          :disabled="blocked"
          data-testid="preview"
          @click="run('preview')"
        >预览</button>
        <button
          type="button"
          class="primary"
          :disabled="blocked || needsPassword"
          data-testid="publish"
          @click="run('publish')"
        >{{ action === 'publish' ? '发布中…' : live ? '更新发布' : '发布' }}</button>
        <button
          ref="settingsBtn"
          type="button"
          class="btn-icon inspector-toggle"
          :class="{ active: settingsOpen }"
          data-testid="open-settings"
          aria-label="文章设置"
          aria-controls="editor-settings"
          :aria-expanded="settingsOpen"
          title="文章属性"
          @click="openSettings"
        >
          <DeskIcon name="panel" :size="16" />
        </button>
        <DeskMenu :items="moreMenu" label="编辑器更多操作" test-id="editor-more" />
      </div>
    </header>

    <div class="editor-shell" :class="{ 'inspector-open': settingsOpen }">
      <div class="editor-canvas">
        <div class="canvas-notices">
          <div v-if="error" class="notice row" role="alert">
            <span class="error">{{ error }}</span>
            <button v-if="fieldIssue" type="button" class="link" @click="settingsOpen = true; nextTick(focusIssue)">检查{{ fieldIssue.label }}</button>
            <template v-if="conflict">
              <button type="button" class="link" @click="copyLocal">复制本地内容</button>
              <span v-if="copied" class="muted">{{ copied }}</span>
              <a class="link" :href="`/admin?post=${base.id}`" target="_blank" rel="noopener">在新窗口查看最新版本</a>
            </template>
            <button v-else-if="dirty" type="button" class="link" @click="manualSave">重试保存</button>
            <button v-else type="button" class="link" @click="error = ''">关闭</button>
          </div>

          <div v-if="needsPassword" class="notice password-warning" role="status">
            <span>密码保护文章尚未设置密码，</span>
            <button type="button" class="link" @click="settingsOpen = true; nextTick(() => password?.focus())">前往属性面板设置（8–128 位）</button>
          </div>

          <MediaUpload ref="uploader" @uploaded="emit('uploaded', $event)" @insert="insertMedia" />
        </div>

        <div class="manuscript" :inert="!!action">
          <input
            v-model="draft.title"
            name="title"
            aria-label="文章标题"
            class="post-title"
            placeholder="无标题文章"
            maxlength="200"
            :autofocus="!post"
          />

          <div class="publication">
            <div class="pub-meta">
              <span class="stage" :class="{ live, modified: live && base.revision !== base.liveRevision, scheduled: !!base.scheduledAt }">{{ stage(base) }}</span>
              <a v-if="live" class="pub-link" :href="`/posts/${base.slug}/`" target="_blank" rel="noopener">查看线上版本<DeskIcon class="inline-ext-icon" name="external" :size="14" /></a>
              <button v-if="base.id" type="button" class="pub-link" data-testid="history" :disabled="blocked" @click="run('history')">版本历史</button>
              <button type="button" class="pub-link" :disabled="!ready" data-testid="upload" @click="uploader?.open()">上传媒体</button>
              <button v-if="media.length" type="button" class="pub-link" :disabled="!ready" data-testid="open-library" @click="openLibrary(false)">媒体库</button>
              <span v-if="draft.pinned" class="meta-badge">置顶</span>
              <span v-if="draft.visibility !== 'public'" class="meta-badge">{{ visibilityLabels[draft.visibility] }}</span>
            </div>
            <span class="word-stats">{{ charCount.toLocaleString('zh-CN') }} 字 · 约 {{ readingMinutes }} 分钟</span>
          </div>

          <button v-if="base.scheduledAt" type="button" class="scheduled-banner" @click="openSettings">
            <DeskIcon name="clock" :size="14" />
            <span v-if="base.scheduleError">{{ base.scheduleError }}</span>
            <span v-else>定时发布：<time :datetime="base.scheduledAt">{{ postDate.format(new Date(base.scheduledAt)) }}</time>（本地时间）</span>
          </button>

          <template v-if="source">
            <details class="syntax-hint">
              <summary>Markdown / KaTeX / Mermaid 语法提示</summary>
              <p>行内公式用 <code>$x^2$</code>，独立公式上下各写一行 <code>$$</code>；流程图用 <code>```mermaid</code> 开始代码块，另起一行 <code>```</code> 结束；支持直接粘贴或拖入图片与视频。</p>
            </details>
            <textarea
              ref="textarea"
              v-model="draft.markdown"
              name="markdown"
              data-testid="markdown"
              class="source"
              aria-label="Markdown 源码"
              placeholder="在这里写 Markdown…"
              spellcheck="false"
              @paste="receive"
              @drop="receive"
              @dragover.prevent
            />
          </template>
          <LazyRichText
            v-else
            :key="editorKey"
            ref="rich"
            :initial="draft.markdown"
            :upload="file => uploader!.upload(file)"
            @media="uploader?.pick($event)"
            @change="draft.markdown = $event"
            @failed="fallback"
          />
        </div>
      </div>

      <div v-if="settingsOpen" class="inspector-backdrop" aria-hidden="true" @click="closeSettings" />

      <aside
        v-show="settingsOpen"
        id="editor-settings"
        ref="inspector"
        class="inspector"
        aria-labelledby="settings-heading"
        data-testid="editor-settings"
      >
        <div class="drawer-head spread">
          <h2 id="settings-heading">文章属性</h2>
          <button
            type="button"
            class="btn-icon"
            data-testid="close-settings"
            aria-label="关闭文章设置"
            @click="closeSettings"
          >
            <DeskIcon name="close" :size="16" />
          </button>
        </div>

        <div class="drawer-body" :inert="!!action">
          <section class="inspector-group">
            <h3 class="inspector-label">发布与可见性</h3>
            <div class="form-stack">
              <div class="row inspector-checks">
                <label class="inline-field">
                  <span>可见范围</span>
                  <select v-model="draft.visibility" name="visibility" :disabled="!!base.scheduledAt">
                    <option v-for="(label, value) in visibilityLabels" :key="value" :value="value">{{ label }}</option>
                  </select>
                </label>
                <label class="writing-check">
                  <input v-model="draft.pinned" type="checkbox" name="pinned" />
                  <span>置顶文章</span>
                </label>
              </div>

              <label v-if="draft.visibility === 'password' && !base.scheduledAt">
                <span>文章密码</span>
                <input
                  ref="password"
                  type="password"
                  name="password"
                  autocomplete="new-password"
                  minlength="8"
                  maxlength="128"
                  data-testid="post-password"
                  :aria-invalid="needsPassword"
                  aria-describedby="password-help"
                  :placeholder="base.hasPassword ? '已设置，留空不修改' : '8 至 128 个字符'"
                  @input="passwordLength = ($event.target as HTMLInputElement).value.length"
                />
                <small id="password-help" :class="{ error: needsPassword && passwordLength }">密码不会自动保存。输入后点击底部保存，或直接发布、定时发布。</small>
              </label>

              <div v-if="base.scheduledAt" class="scheduled-info" role="status" tabindex="-1">
                <div v-if="base.scheduleError">{{ base.scheduleError }}<span v-if="base.retryAt">，下次重试 {{ postDate.format(new Date(base.retryAt)) }}</span></div>
                <div>定时发布：<time :datetime="base.scheduledAt">{{ postDate.format(new Date(base.scheduledAt)) }}</time></div>
                <small>只发布设定时保存的版本。更改固定链接、可见范围或密码前，请先取消定时发布。</small>
                <button type="button" class="link" data-testid="cancel-schedule" :disabled="blocked" @click="run('cancel')">取消定时发布</button>
              </div>

              <div class="schedule-row">
                <label>
                  <span>定时发布（{{ timeZone }}）</span>
                  <input v-model="due" type="datetime-local" name="due" data-testid="schedule-at" />
                </label>
                <small>按设定时间发布当前工作稿，之后的修改不会自动加入定时版本。</small>
                <button
                  type="button"
                  class="outline"
                  data-testid="schedule"
                  :disabled="blocked || needsPassword || !due"
                  @click="schedule"
                >{{ action === 'schedule' ? '正在设定…' : base.scheduledAt ? '替换定时发布' : '设定定时发布' }}</button>
              </div>
            </div>
          </section>

          <section class="inspector-group">
            <h3 class="inspector-label">文章信息</h3>
            <div class="form-stack">
              <label>
                <span>固定链接{{ locked ? '（首次发布后锁定）' : '（小写字母、数字和短横线）' }}</span>
                <input v-model="draft.slug" name="slug" maxlength="90" :readonly="locked || !!base.scheduledAt" placeholder="留空自动生成" />
              </label>
              <label>
                <span>分类</span>
                <input v-model="draft.category" name="category" maxlength="40" placeholder="输入分类名称" />
              </label>
              <div v-if="categories?.length" class="category-chips" aria-label="已有分类快捷选择">
                <button
                  v-for="cat in categories"
                  :key="cat"
                  type="button"
                  class="chip-btn"
                  :class="{ active: draft.category === cat }"
                  @click="draft.category = draft.category === cat ? '' : cat"
                >{{ cat }}</button>
              </div>
              <label>
                <span>标签</span>
                <input v-model="draft.tags" name="tags" placeholder="多个标签用逗号分隔" />
              </label>
              <label>
                <span>摘要</span>
                <textarea v-model="draft.description" rows="2" maxlength="500" name="description" placeholder="简要介绍这篇文章" />
              </label>
            </div>
          </section>

          <section class="inspector-group">
            <h3 class="inspector-label">封面图</h3>
            <div class="form-stack">
              <img v-if="draft.cover" class="cover-thumb" :src="previewImage(draft.cover)" alt="文章封面" />
              <div class="row">
                <button type="button" class="outline" data-testid="choose-cover" :disabled="!images.length" @click="openLibrary(true)">{{ draft.cover ? '更换封面' : '选择封面' }}</button>
                <button v-if="draft.cover" type="button" class="btn-ghost-sm" data-testid="clear-cover" @click="draft.cover = ''">移除封面</button>
              </div>
              <small v-if="!images.length">请先上传图片，再从媒体库选择封面。</small>
            </div>
          </section>

          <section v-if="base.id" class="inspector-group inspector-danger">
            <h3 class="inspector-label">文章状态操作</h3>
            <div class="row">
              <button v-if="live" type="button" class="outline" :disabled="blocked" data-testid="withdraw" @click="run('withdraw')">{{ action === 'withdraw' ? '撤回中…' : '撤回发布' }}</button>
              <button type="button" class="btn-ghost-danger" :disabled="blocked" data-testid="trash" @click="run('trash')">移入回收站</button>
            </div>
          </section>
        </div>

        <div class="drawer-foot">
          <p v-if="error" role="alert" class="error">
            {{ error }}
            <button v-if="fieldIssue" type="button" class="link" @click="focusIssue">检查{{ fieldIssue.label }}</button>
          </p>
          <div class="spread">
            <span class="muted" role="status">{{ status }}</span>
            <button v-if="conflict" type="button" class="link" @click="closeSettings">返回编辑器处理冲突</button>
            <button v-else type="button" class="outline" :disabled="!!action || saving" data-testid="save-settings" @click="manualSave">保存属性</button>
          </div>
        </div>
      </aside>
    </div>

    <dialog ref="preview" class="preview" aria-label="私密预览" @close="previewUrl = ''">
      <div class="spread dialog-head">
        <h2>私密预览</h2>
        <div class="row">
          <a class="link" :href="previewUrl" target="_blank" rel="noopener">新窗口打开</a>
          <button type="button" class="outline" autofocus @click="preview?.close()">关闭预览</button>
        </div>
      </div>
      <iframe v-if="previewUrl" title="文章预览" sandbox="allow-same-origin" :src="previewUrl" />
    </dialog>

    <dialog ref="library" :aria-label="choosingCover ? '选择封面' : '插入媒体'" data-testid="media-picker">
      <div class="spread dialog-head">
        <h2>{{ choosingCover ? '选择封面' : '插入图片或视频' }}</h2>
        <button type="button" class="outline" @click="library?.close()">取消</button>
      </div>
      <div class="picker-toolbar">
        <div v-if="!choosingCover" class="segmented" role="group" aria-label="筛选媒体类型">
          <button type="button" :aria-pressed="pickerFilter === 'all'" @click="pickerFilter = 'all'">全部</button>
          <button type="button" :aria-pressed="pickerFilter === 'image'" @click="pickerFilter = 'image'">图片</button>
          <button type="button" :aria-pressed="pickerFilter === 'video'" @click="pickerFilter = 'video'">视频</button>
        </div>
        <div class="search-field picker-search">
          <DeskIcon class="search-icon" name="search" :size="14" />
          <input v-model="pickerQuery" type="search" aria-label="搜索媒体文件名" placeholder="筛选文件名…" />
        </div>
      </div>
      <div v-if="pickerItems.length" class="library">
        <button v-for="url in pickerItems" :key="url" type="button" :data-url="url" @click="choose(url)">
          <template v-if="isVideo(url)">
            <video :src="previewImage(url)" muted playsinline preload="none" />
            <span class="picker-name">视频 · {{ url.split('/').pop()?.slice(0, 8) }}.{{ url.split('.').pop() }}</span>
          </template>
          <template v-else>
            <img :src="previewImage(url)" :alt="url" loading="lazy" />
            <span class="picker-name">{{ url.split('/').pop() }}</span>
          </template>
        </button>
      </div>
      <p v-else class="empty">没有匹配的媒体文件。</p>
    </dialog>

    <PostHistory v-if="historyOpen" :post="base" @close="historyOpen = false" @restore="perform({ kind: 'rollback', target: $event }).then(ok => ok && toast.show('已恢复选中版本为工作稿', 'success'))" />
  </section>
</template>

<style scoped>
.editor-view {
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
}

.editor-topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  min-height: 54px;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  padding: 8px clamp(16px, 3vw, 28px);
  background: var(--paper);
  border-bottom: 1px solid var(--line);
}

.topbar-left,
.topbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.topbar-right {
  justify-content: flex-end;
}

.topbar-center {
  display: flex;
  justify-content: center;
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 4px 6px;
  margin-left: -6px;
  font-size: 0.875rem;
  line-height: 1.25;
  color: var(--muted);
  border-radius: 6px;
  text-decoration: none;
}

.back:hover {
  color: var(--ink);
  background: var(--hover);
}

.save-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8125rem;
  color: var(--muted);
  white-space: nowrap;
}

.save-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--tertiary);
}

.save-pill[data-state="ok"] .save-dot { background: var(--success); }
.save-pill[data-state="warning"] .save-dot { background: var(--warning); }
.save-pill[data-state="danger"] .save-dot { background: var(--danger); }

.inspector-toggle.active {
  color: var(--ink);
  background: var(--soft);
}

.editor-shell {
  flex: 1;
  display: flex;
  align-items: stretch;
  min-height: 0;
}

.editor-canvas {
  flex: 1;
  min-width: 0;
  padding: 0 clamp(20px, 5vw, 48px) calc(72px + env(safe-area-inset-bottom));
}

.canvas-notices {
  max-width: 680px;
  margin: 16px auto 0;
}

.canvas-notices:empty {
  display: none;
}

.password-warning {
  font-size: 0.84375rem;
}

.manuscript {
  max-width: 680px;
  margin: 36px auto 0;
}

.publication {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin: 10px 0 22px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
  font-size: 0.8125rem;
  color: var(--muted);
}

.pub-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 14px;
}

.pub-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-height: 28px;
  line-height: 1.25;
  color: var(--muted);
  text-decoration: none;
}

.pub-link .inline-ext-icon {
  color: var(--tertiary);
  transform: translateY(0.5px);
  transition:
    color 150ms var(--ease-out),
    transform 180ms var(--ease-out);
}

.pub-link:hover .inline-ext-icon {
  color: var(--ink);
  transform: translate(1px, -1px);
}

.pub-link:hover {
  color: var(--ink);
  text-decoration-line: underline;
  text-decoration-color: var(--underline-rest);
  text-underline-offset: 3px;
}

.meta-badge {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--soft);
  color: var(--ink);
  font-size: 0.75rem;
}

.word-stats {
  color: var(--tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.scheduled-banner {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: -10px 0 18px;
  font-size: 0.8125rem;
  line-height: 1.3;
  color: var(--muted);
}

.scheduled-banner:hover {
  color: var(--ink);
}

.syntax-hint {
  margin-bottom: 14px;
  font-size: 0.8125rem;
  color: var(--muted);
}

.syntax-hint summary {
  cursor: pointer;
  color: var(--tertiary);
  padding-block: 4px;
}

.syntax-hint summary:hover {
  color: var(--ink);
}

.syntax-hint p {
  margin-top: 6px;
  line-height: 1.65;
}

.inspector {
  width: 336px;
  flex-shrink: 0;
  background: var(--soft);
  border-left: 1px solid var(--line);
  display: grid;
  grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr);
  height: calc(100dvh - 54px);
  position: sticky;
  top: 54px;
}

.inspector-backdrop {
  display: none;
}

.drawer-head,
.drawer-foot {
  padding: 12px 20px;
}

.drawer-head {
  border-bottom: 1px solid var(--line);
}

.drawer-head h2 {
  font-size: 0.9375rem;
  font-weight: 500;
}

.drawer-body {
  overflow: auto;
  overscroll-behavior: contain;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.inspector-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.inspector-group + .inspector-group {
  padding-top: 18px;
  border-top: 1px solid var(--line);
}

.inspector-label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--muted);
}

.inspector-checks {
  justify-content: space-between;
  align-items: flex-end;
}

.inline-field {
  flex: 1 1 140px;
}

.drawer-body select {
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  font: inherit;
  font-size: 0.875rem;
  color: var(--ink);
  background: var(--field);
  border: 1px solid var(--edge);
  border-radius: 6px;
  cursor: pointer;
}

.drawer-body select:is(:hover, :focus) {
  border-color: var(--ink);
}

.category-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: -6px;
}

.chip-btn {
  min-height: 26px;
  padding: 2px 9px;
  border-radius: 4px;
  font-size: 0.78125rem;
  color: var(--muted);
  background: var(--field);
  border: 1px solid var(--line);
}

.chip-btn:hover {
  color: var(--ink);
  border-color: var(--edge);
}

.chip-btn.active {
  color: var(--paper);
  background: var(--ink);
  border-color: var(--ink);
}

.drawer-body .cover-thumb {
  width: 100%;
  max-height: 152px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--line);
}

.schedule-row,
.scheduled-info {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.schedule-row {
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

.schedule-row input {
  font-variant-numeric: tabular-nums;
}

.schedule-row button,
.scheduled-info button {
  justify-self: start;
}

.drawer-foot {
  border-top: 1px solid var(--line);
  background: var(--soft);
}

.drawer-foot .error {
  margin-bottom: 8px;
  max-height: 20dvh;
  overflow: auto;
  font-size: 0.84375rem;
}

.picker-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 20px 0;
}

.picker-search {
  flex: 1 1 200px;
  max-width: 260px;
  margin-bottom: 0;
}

.picker-name {
  display: block;
  margin-top: 6px;
  font-size: 0.78125rem;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}

@media (max-width: 1179px) {
  .inspector-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 39;
    background: rgba(14, 14, 13, 0.45);
  }

  .inspector {
    position: fixed;
    inset: 0 0 0 auto;
    z-index: 40;
    height: 100dvh;
    width: min(360px, 100vw);
    box-shadow: -8px 0 32px rgba(28, 28, 26, 0.12);
  }

  :root.dark .inspector {
    box-shadow: -8px 0 32px rgba(0, 0, 0, 0.45);
  }
}

@media (max-width: 820px) {
  .editor-topbar {
    grid-template-columns: 1fr auto;
    padding-block: 8px;
  }

  .topbar-center {
    grid-column: 1 / -1;
    order: 3;
    justify-content: flex-start;
  }
}

@media (max-width: 560px) {
  .hide-sm {
    display: none;
  }

  .back span {
    display: none;
  }

  .topbar-left,
  .topbar-right {
    gap: 6px;
  }

  .manuscript {
    margin-top: 22px;
  }
}
</style>
