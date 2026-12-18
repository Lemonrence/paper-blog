<script setup lang="ts">
import { Crepe } from '@milkdown/crepe'
import { insert } from '@milkdown/kit/utils'
import { editorViewCtx } from '@milkdown/kit/core'
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/classic.css'
import { isVideo, previewImage, publicMarkdown } from '../../lib/admin'

const props = defineProps<{ initial: string; upload: (file: File) => Promise<string> }>()
const emit = defineEmits<{ change: [markdown: string]; media: [files: FileList]; failed: [] }>()

// Crepe 默认将上传内容插为图片。拖入或粘贴的文件中只要有视频，就交给媒体组件处理整批文件。
function receive(event: DragEvent | ClipboardEvent) {
  const files = 'clipboardData' in event ? event.clipboardData?.files : event.dataTransfer?.files
  if (!files || !Array.from(files).some(file => isVideo(file.name) || file.type.startsWith('video/'))) return
  event.preventDefault()
  event.stopPropagation()
  if (ready.value) emit('media', files)
}
const root = ref<HTMLElement>()
const ready = ref(false)
let editor: Crepe
let disposed = false
let previous = props.initial

// Crepe 的变更通知有防抖，保存或切换模式前要主动读取最后一次输入。
function sync() {
  if (!ready.value || disposed) return
  const markdown = publicMarkdown(editor.getMarkdown())
  if (markdown !== previous) {
    previous = markdown
    emit('change', markdown)
  }
}

function add(markdown: string) {
  if (!ready.value) return
  editor.editor.action(insert(markdown))
  editor.editor.action(ctx => ctx.get(editorViewCtx).focus())
  sync()
}

defineExpose({ sync, add, ready })
onMounted(async () => {
  try {
    const feature = Crepe.Feature
    editor = new Crepe({
      root: root.value,
      defaultValue: props.initial,
      preserveSource: true,
      features: { [feature.Latex]: false },
      featureConfigs: {
        [feature.Placeholder]: { text: '开始写作，输入 / 插入内容…', mode: 'doc' },
        [feature.LinkTooltip]: { inputPlaceholder: '粘贴链接' },
        [feature.ImageBlock]: {
          // 预览地址只用于图片元素，Markdown 中保留原始媒体路径。
          proxyDomURL: previewImage, onUpload: props.upload,
          inlineUploadButton: '上传', blockUploadButton: '上传图片',
          inlineUploadPlaceholderText: '或粘贴图片链接', blockUploadPlaceholderText: '或粘贴图片链接',
          blockCaptionPlaceholderText: '添加图片说明', blockConfirmButton: '确认',
        },
        [feature.CodeMirror]: {
          copyText: '复制', searchPlaceholder: '搜索语言', noResultText: '未找到语言',
          previewToggleText: preview => preview ? '编辑' : '预览',
        },
        [feature.BlockEdit]: {
          textGroup: {
            label: '文本', text: { label: '正文' }, quote: { label: '引用' }, divider: { label: '分隔线' },
            h1: { label: '一级标题' }, h2: { label: '二级标题' }, h3: { label: '三级标题' },
            h4: { label: '四级标题' }, h5: { label: '五级标题' }, h6: { label: '六级标题' },
          },
          listGroup: { label: '列表', bulletList: { label: '无序列表' }, orderedList: { label: '有序列表' }, taskList: { label: '任务列表' } },
          advancedGroup: { label: '插入', image: { label: '图片' }, codeBlock: { label: '代码块' }, table: { label: '表格' } },
        },
      },
    })
    editor.on(listener => listener.markdownUpdated(sync))
    await editor.create()
    if (disposed) return void editor.destroy()
    editor.editor.action(ctx => {
      const dom = ctx.get(editorViewCtx).dom
      dom.setAttribute('role', 'textbox')
      dom.setAttribute('aria-label', '正文')
      dom.setAttribute('aria-multiline', 'true')
    })
    // 以解析后的内容为基准，避免格式归一化触发自动保存。
    previous = publicMarkdown(editor.getMarkdown())
    ready.value = true
  } catch {
    if (!disposed) emit('failed')
  }
})

onBeforeUnmount(() => {
  disposed = true
  if (ready.value) void editor.destroy()
})
</script>

<template>
  <p v-if="!ready" class="muted" role="status">正在打开编辑器…</p>
  <div ref="root" class="rich" @paste.capture="receive" @drop.capture="receive" />
</template>
