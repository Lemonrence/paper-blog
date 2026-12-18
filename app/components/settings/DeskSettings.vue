<script setup lang="ts">
import { message, request, type Site } from '../../lib/admin'
import { useConfirm, useToast } from '../../lib/feedback'

const props = defineProps<{ site: Site }>()
const emit = defineEmits<{ saved: [site: Site] }>()
const { confirmAction } = useConfirm()
const toast = useToast()

const form = reactive({ title: props.site.title, description: props.site.description, home: props.site.home || '' })
const pending = ref('')
const result = ref('')
const error = ref('')
const last = ref('')
const dirty = computed(() => form.title !== props.site.title || form.description !== props.site.description || form.home !== (props.site.home || ''))

async function submit(path: 'site' | 'rebuild') {
  if (pending.value) return
  pending.value = last.value = path
  error.value = result.value = ''
  try {
    const body = { ...form }
    await request(path, path === 'site' ? body : {})
    if (path === 'site') emit('saved', body)
    result.value = path === 'site' ? '站点设置已保存。' : '全站重建完成。'
    toast.show(result.value, 'success')
  } catch (e) { error.value = message(e) }
  finally { pending.value = '' }
}

defineExpose({
  canLeave: async () => {
    if (pending.value) return false
    if (!dirty.value) return true
    return await confirmAction({
      title: '放弃未保存的站点设置？',
      message: '站点信息有尚未保存的修改，确定放弃修改并离开？',
      confirmLabel: '放弃修改',
      danger: true,
    })
  },
})
</script>

<template>
  <section class="settings-block">
    <div>
      <h2>站点信息</h2>
      <p class="muted">标题用于博客页头，简介显示在文章列表上方（留空则隐藏）。填写个人主页地址后，读者可以从导航返回主页。</p>
    </div>
    <form class="form-stack" @input="result = ''" @submit.prevent="submit('site')">
      <label>站点标题<input v-model="form.title" name="title" required /></label>
      <label>站点简介<textarea v-model="form.description" name="description" rows="3" /></label>
      <label>个人主页<input v-model="form.home" name="home" type="url" placeholder="https://…（可选）" /></label>
      <div class="row">
        <button type="submit" class="primary" :disabled="!!pending">{{ pending === 'site' ? '正在保存…' : '保存设置' }}</button>
        <span v-if="last === 'site'" role="status" :class="{ error }">{{ error || result }}</span>
      </div>
    </form>
  </section>
  <section class="settings-block">
    <div>
      <h2>静态页面</h2>
      <p class="muted">更换主题、调整站点信息或升级后，可手动重新生成全部公开静态页面。重建不会发布草稿。</p>
    </div>
    <div class="form-stack">
      <div class="row">
        <button type="button" class="outline" :disabled="!!pending" @click="submit('rebuild')">{{ pending === 'rebuild' ? '重建中…' : '重建全站' }}</button>
        <span v-if="last === 'rebuild'" role="status" :class="{ error }">{{ error || result }}</span>
      </div>
    </div>
  </section>
</template>
