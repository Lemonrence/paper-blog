<script setup lang="ts">
import { auth, type Account } from '../../lib/admin'
import { useConfirm, useToast } from '../../lib/feedback'

const props = defineProps<{ account: Account; open: boolean }>()
const { confirmAction } = useConfirm()
const toast = useToast()

const expanded = ref(props.open)
const trigger = ref<HTMLButtonElement>()
const first = ref<HTMLInputElement>()
watch(() => props.open, value => { expanded.value = value })
const current = ref('')
const next = ref('')
const repeat = ref('')
const busy = ref(false)
const changed = ref(false)
const error = ref('')

async function toggle() {
  if (busy.value) return
  expanded.value = !expanded.value
  if (!expanded.value) {
    current.value = next.value = repeat.value = error.value = ''
    changed.value = false
  }
  await nextTick()
  if (expanded.value) first.value?.focus()
  else trigger.value?.focus()
}

async function submit() {
  if (busy.value) return
  changed.value = false
  error.value = ''
  if (next.value.length < 12 || next.value.length > 128) error.value = '新密码需为 12 至 128 个字符。'
  else if (current.value === next.value) error.value = '新密码不能与当前密码相同。'
  else if (next.value !== repeat.value) error.value = '两次输入的新密码不一致，请重新确认。'
  if (error.value) return
  busy.value = true
  try {
    const result = await auth.changePassword({
      currentPassword: current.value, newPassword: next.value, revokeOtherSessions: true,
    })
    if (result.error) {
      error.value = result.error.code === 'INVALID_PASSWORD' ? '当前密码不正确，请重新输入。'
        : result.error.status === 401 ? '登录已过期，请重新登录后再试。' : '未能修改密码，请稍后重试。'
      return
    }
    current.value = next.value = repeat.value = ''
    changed.value = true
    toast.show('密码已修改，其他会话已退出', 'success')
  } catch { error.value = '无法确认修改结果，请检查网络和登录状态。' }
  finally { busy.value = false }
}

defineExpose({
  canLeave: async () => {
    if (busy.value) return false
    if (!(current.value || next.value || repeat.value)) return true
    return await confirmAction({
      title: '放弃修改密码？',
      message: '密码输入框中还有未提交的内容，确定放弃输入并离开？',
      confirmLabel: '放弃输入',
      danger: true,
    })
  },
})
</script>

<template>
  <section data-testid="password">
    <div class="settings-block">
      <div>
        <h2>管理员账户</h2>
        <p class="muted">{{ account.email }}</p>
      </div>
      <div class="password-control">
        <button v-show="!expanded" ref="trigger" type="button" class="outline" data-testid="open-password" :aria-expanded="expanded" aria-controls="change-password" @click="toggle">修改密码</button>
        <div class="password-reveal" :inert="!expanded" id="change-password">
          <form class="form-stack" @input="changed = false; error = ''" @submit.prevent="submit">
            <input type="hidden" autocomplete="username" name="username" :value="account.email" />
            <label>当前密码
              <input ref="first" v-model="current" type="password" name="currentPassword" autocomplete="current-password" required :disabled="busy" />
            </label>
            <label>新密码
              <input v-model="next" type="password" name="newPassword" autocomplete="new-password" minlength="12" maxlength="128" required :disabled="busy" aria-describedby="password-length" />
              <small id="password-length">请使用 12 至 128 个字符。</small>
            </label>
            <label>确认新密码
              <input v-model="repeat" type="password" name="confirmPassword" autocomplete="new-password" maxlength="128" required :disabled="busy" />
            </label>
            <p class="muted">修改后，当前浏览器会保持登录，其他会话将退出。两步验证设置不变。</p>
            <p v-if="error" class="error" role="alert">{{ error }}</p>
            <div class="row">
              <button type="submit" class="primary" :disabled="busy">{{ busy ? '正在修改…' : '修改密码' }}</button>
              <button class="outline" type="button" :disabled="busy" @click="toggle">{{ changed ? '完成' : '取消' }}</button>
              <span v-if="changed" role="status">密码已修改，其他会话已退出。</span>
            </div>
          </form>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.password-reveal { display: grid; grid-template-rows: 1fr; opacity: 1; transition: grid-template-rows .2s var(--ease-out), opacity .18s; }
.password-reveal[inert] { grid-template-rows: 0fr; opacity: 0; }
.password-reveal form { min-height: 0; overflow: clip; overflow-clip-margin: 6px; }
.password-reveal[inert] form { overflow-clip-margin: 0; }
</style>
