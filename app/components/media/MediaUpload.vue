<script setup lang="ts">
import { isVideo } from '../../lib/admin'

const emit = defineEmits<{ uploaded: [url: string]; insert: [url: string] }>()
const picker = ref<HTMLInputElement>()
interface Job {
  id: number
  file: File
  progress: number
  error: string
  xhr?: XMLHttpRequest
  finish: (url: string) => void
}
const jobs = ref<Job[]>([])
let nextId = 0
let sending = false
let leaving = false

function next() {
  if (sending || leaving) return
  const job = jobs.value.find(item => !item.error && !item.xhr)
  if (job) run(job)
}

function retry(job: Job) {
  job.error = ''
  job.xhr = undefined
  job.progress = 0
  next()
}

function run(job: Job) {
  const video = isVideo(job.file.name) || /^(video\/(mp4|webm))$/i.test(job.file.type)
  const limit = video ? 100 : 10
  if (job.file.size > limit * 1024 * 1024) {
    job.error = `${video ? '视频' : '图片'}不能超过 ${limit} MB，请重新选择。`
    queueMicrotask(next)
    return
  }
  sending = true
  const xhr = new XMLHttpRequest()
  job.xhr = xhr
  job.error = ''
  job.progress = 0
  xhr.open('POST', '/api/admin/media')
  xhr.responseType = 'json'
  xhr.upload.onprogress = event => {
    if (event.lengthComputable) job.progress = Math.round(100 * event.loaded / event.total)
  }
  xhr.onload = () => {
    if (xhr.status < 200 || xhr.status >= 300 || !xhr.response?.url) {
      job.error = xhr.response?.data?.message || xhr.response?.message || '文件上传失败。'
      return
    }
    emit('uploaded', xhr.response.url)
    job.finish(xhr.response.url)
  }
  xhr.onerror = () => { job.error = '上传中断，请检查网络后重试。' }
  xhr.onloadend = () => {
    sending = false
    next()
  }
  const body = new FormData()
  body.append('file', job.file)
  xhr.send(body)
}

// 重试沿用原来的 Promise，让 Crepe 仍能在最初的拖放位置插入图片。
function upload(file: File): Promise<string> {
  return new Promise(resolve => {
    const id = ++nextId
    const job = reactive<Job>({
      id, file, progress: 0, error: '',
      finish(url) {
        jobs.value = jobs.value.filter(j => j.id !== id)
        resolve(url)
      },
    })
    jobs.value.push(job)
    next()
  })
}

function pick(files?: FileList | null) {
  for (const file of Array.from(files || [])) {
    void upload(file).then(url => { if (url) emit('insert', url) })
  }
  if (picker.value) picker.value.value = ''
}

onBeforeUnmount(() => {
  leaving = true
  for (const job of jobs.value) {
    job.xhr?.abort()
    job.finish('')
  }
})

defineExpose({ upload, pick, open: () => picker.value?.click(), pending: computed(() => jobs.value.length > 0) })
</script>

<template>
  <input
    ref="picker"
    type="file"
    name="file"
    accept="image/*,video/mp4,video/webm,.gif,.mp4,.webm"
    hidden
    multiple
    @change="pick(picker?.files)"
  />
  <div v-if="jobs.length" class="upload-queue">
    <div v-for="job in jobs" :key="job.id" class="notice upload-job" role="status">
      <span class="upload-name">{{ job.file.name }}</span>
      <template v-if="job.error">
        <span class="error">{{ job.error }}</span>
        <button v-if="job.xhr" type="button" class="link" @click="retry(job)">重试</button>
      </template>
      <span v-else-if="!job.xhr" class="muted">等待上传</span>
      <template v-else>
        <div class="upload-progress">
          <progress :value="job.progress" max="100" aria-label="上传进度" />
          <span class="muted">{{ job.progress < 100 ? `${job.progress}%` : '处理中…' }}</span>
        </div>
      </template>
      <button type="button" class="btn-ghost-sm" @click="job.xhr?.abort(); job.finish('')">取消</button>
    </div>
  </div>
</template>
