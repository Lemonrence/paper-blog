<script setup lang="ts">
import { auth, message, type Account } from '../../lib/admin'
import { useConfirm, useToast } from '../../lib/feedback'
import DeskIcon from '../ui/DeskIcon.vue'

defineProps<{ account: Account }>()
const emit = defineEmits<{ enabled: [] }>()
const { confirmAction } = useConfirm()
const toast = useToast()

const password = ref('')
const code = ref('')
const secret = ref('')
const codes = ref<string[]>([])
const busy = ref(false)
const confirmed = ref(false)
const error = ref('')
const configuring = ref(false)
const copiedType = ref<'secret' | 'codes' | ''>('')

async function copyValue(text: string, type: 'secret' | 'codes') {
  try {
    await navigator.clipboard.writeText(text)
    copiedType.value = type
    toast.show(type === 'secret' ? '已复制设置密钥' : '已复制恢复码', 'success')
    setTimeout(() => {
      if (copiedType.value === type) copiedType.value = ''
    }, 1500)
  } catch {
    toast.show('剪贴板不可用，请手动选中复制', 'danger')
  }
}

async function enroll() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (!secret.value) {
      const result = await auth.twoFactor.enable({ password: password.value })
      if (result.error) throw result.error
      const data = result.data
      if (!data || !('totpURI' in data) || !data.totpURI || !('backupCodes' in data) || !Array.isArray(data.backupCodes)) {
        throw new Error('未能获取设置密钥和恢复码，请重试。')
      }
      secret.value = new URL(String(data.totpURI)).searchParams.get('secret') || ''
      codes.value = data.backupCodes
      password.value = ''
      if (!secret.value) throw new Error('未能读取设置密钥，请重试。')
    } else {
      const result = await auth.twoFactor.verifyTotp({ code: code.value.trim() })
      if (result.error) throw result.error
      confirmed.value = true
      secret.value = code.value = ''
      toast.show('两步验证已启用', 'success')
    }
  } catch (e) { error.value = message(e) }
  finally { busy.value = false }
}

function close() {
  if (confirmed.value) emit('enabled')
  password.value = code.value = secret.value = error.value = ''
  codes.value = []
  configuring.value = confirmed.value = false
}

defineExpose({
  canLeave: async () => {
    if (busy.value) return false
    if (!codes.value.length) return true
    return await confirmAction({
      title: '确认已保存恢复码？',
      message: '离开后将无法再次查看本次生成的恢复码，确定离开？',
      confirmLabel: '确认离开',
      danger: true,
    })
  },
})
</script>

<template>
  <section class="settings-block" data-testid="security">
    <div>
      <h2>两步验证</h2>
      <p class="muted">登录时除了密码外，额外校验验证器生成的动态码。</p>
    </div>
    <div class="form-stack">
      <p v-if="!account.twoFactorEnabled && !configuring" class="muted">当前尚未启用两步验证。</p>
      <p v-if="account.twoFactorEnabled">已启用两步验证。</p>
      <button v-else-if="!configuring" type="button" class="outline" @click="configuring = true">启用两步验证</button>
      <form v-else class="form-stack" @submit.prevent="enroll">
        <p v-if="confirmed" role="status">两步验证已启用，请妥善保管一次性恢复码。</p>
        <label v-else-if="!secret">输入当前密码以确认身份
          <input v-model="password" name="password" type="password" autocomplete="current-password" required />
        </label>
        <template v-else>
          <p>在验证器中手动添加账户，选择基于时间的动态码（TOTP），输入以下密钥：</p>
          <div class="secret-row">
            <code class="secret" data-testid="totp-secret">{{ secret }}</code>
            <button type="button" class="btn-ghost-sm" @click="copyValue(secret, 'secret')">
              <DeskIcon :name="copiedType === 'secret' ? 'check' : 'copy'" :size="14" />
              <span>{{ copiedType === 'secret' ? '已复制' : '复制密钥' }}</span>
            </button>
          </div>
          <label>6 位动态码<input v-model="code" name="totp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required /></label>
        </template>
        <div v-if="codes.length">
          <div class="spread">
            <h3>恢复码</h3>
            <button type="button" class="btn-ghost-sm" @click="copyValue(codes.join('\n'), 'codes')">
              <DeskIcon :name="copiedType === 'codes' ? 'check' : 'copy'" :size="14" />
              <span>{{ copiedType === 'codes' ? '已复制' : '复制全部' }}</span>
            </button>
          </div>
          <p class="muted">请离线保存。无法使用验证器时，每个恢复码可登录一次。</p>
          <div class="recovery" data-testid="backup-codes"><code v-for="item of codes" :key="item">{{ item }}</code></div>
        </div>
        <p v-if="error" role="alert" class="error">{{ error }}</p>
        <div class="row">
          <button v-if="!confirmed" type="submit" class="primary" :disabled="busy">{{ busy ? '请稍候…' : secret ? '验证并启用' : '下一步' }}</button>
          <button type="button" class="outline" :disabled="busy" @click="close">{{ confirmed ? '已保存恢复码，完成' : '取消' }}</button>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped>
.secret-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
</style>
