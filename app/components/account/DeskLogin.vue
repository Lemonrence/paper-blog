<script setup lang="ts">
import { auth, message } from '../../lib/admin'
import { useDeskTheme } from '../../lib/theme'

const emit = defineEmits<{ signedIn: [] }>()
const email = ref('')
const password = ref('')
const code = ref('')
const step = ref<'login' | 'totp' | 'backup'>('login')
const pending = ref(false)
const error = ref('')
const field = ref<HTMLInputElement>()
const { isDark, toggleTheme } = useDeskTheme()

function change(next: typeof step.value) {
  step.value = next
  error.value = code.value = password.value = ''
  nextTick(() => field.value?.focus())
}

async function submit() {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    if (step.value === 'login') {
      const result = await auth.signIn.email({ email: email.value.trim(), password: password.value })
      if (result.error) {
        error.value = result.error.code === 'INVALID_EMAIL_OR_PASSWORD' ? '邮箱或密码不正确，请重试。' : message(result.error)
        return
      }
      if (result.data && 'twoFactorRedirect' in result.data && result.data.twoFactorRedirect) {
        change('totp')
        return
      }
    } else {
      const data = { code: code.value.trim() }
      const result = step.value === 'totp' ? await auth.twoFactor.verifyTotp(data) : await auth.twoFactor.verifyBackupCode(data)
      if (result.error) {
        error.value = '验证失败，请检查验证码或恢复码后重试。'
        return
      }
    }
    password.value = code.value = ''
    emit('signedIn')
  } catch (e) { error.value = message(e) }
  finally { pending.value = false }
}
</script>

<template>
  <main class="entrance">
    <form class="login form-stack" data-testid="login" @submit.prevent="submit">
      <div class="login-head spread">
        <DeskMark />
        <button
          type="button"
          class="theme-toggle"
          :aria-label="isDark ? '切换为浅色主题' : '切换为深色主题'"
          :title="isDark ? '切换为浅色主题' : '切换为深色主题'"
          :aria-pressed="isDark"
          @click="toggleTheme"
        >
          <DeskIcon :name="isDark ? 'sun' : 'moon'" :size="16" />
        </button>
      </div>
      <h1>{{ step === 'login' ? '登录写作台' : step === 'totp' ? '两步验证' : '使用恢复码' }}</h1>
      <template v-if="step === 'login'">
        <label>邮箱<input ref="field" v-model="email" name="email" type="email" autocomplete="username" required autofocus /></label>
        <label>密码<input v-model="password" name="password" type="password" autocomplete="current-password" required /></label>
      </template>
      <label v-else-if="step === 'totp'">验证器中的 6 位动态码
        <input ref="field" v-model="code" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required />
      </label>
      <label v-else>一次性恢复码<input ref="field" v-model="code" name="backupCode" autocomplete="off" required /></label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button type="submit" class="primary" :disabled="pending">{{ pending ? '正在验证…' : step === 'login' ? '登录' : '验证并登录' }}</button>
      <div v-if="step !== 'login'" class="spread">
        <button type="button" class="link" :disabled="pending" @click="change('login')">返回登录</button>
        <button type="button" class="link" :disabled="pending" @click="change(step === 'backup' ? 'totp' : 'backup')">{{ step === 'backup' ? '使用动态码' : '使用恢复码' }}</button>
      </div>
      <a v-else class="login-back" href="/">返回博客首页</a>
    </form>
  </main>
</template>
