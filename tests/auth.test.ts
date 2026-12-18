import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { base32 } from '@better-auth/utils/base32'
import { createOTP } from '@better-auth/utils/otp'
import { expect, test, vi } from 'vitest'
import { ADMIN_ID, openAuthDatabase } from '../server/auth/database'

test('管理员改密后只保留当前会话，可正常开通 TOTP 并领取恢复码', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-account-'))
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3317')
  vi.stubEnv('SITE_URL', '')
  vi.stubEnv('BETTER_AUTH_SECRET', randomUUID() + randomUUID())
  const { database, options } = await openAuthDatabase()
  try {
    const email = 'admin@example.invalid'
    const password = randomUUID()
    const setup = betterAuth({
      ...options,
      emailAndPassword: { ...options.emailAndPassword, disableSignUp: false, autoSignIn: false },
    })
    const account = await setup.api.signUpEmail({ body: { email, password, name: 'Test' } })
    expect(account.user.id).toBe(ADMIN_ID)
    const auth = betterAuth({ ...options, disabledPaths: ['/sign-up/email'] })
    const sessions = () => database.prepare('SELECT count(*) AS n FROM session').get()?.n
    expect(sessions()).toBe(0)
    await auth.api.signInEmail({ body: { email, password } })
    const login = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true })
    expect(sessions()).toBe(2)
    const browser = (response: Headers) => new Headers({
      cookie: response.getSetCookie().map(value => value.split(';')[0]).join('; '),
    })
    const newPassword = randomUUID()
    const changed = await auth.api.changePassword({
      headers: browser(login.headers), returnHeaders: true,
      body: { currentPassword: password, newPassword, revokeOtherSessions: true },
    })
    expect(sessions()).toBe(1)
    const headers = browser(changed.headers)
    const enrollment = await auth.api.enableTwoFactor({ headers, body: { password: newPassword } })
    if (enrollment.method !== 'totp') throw Error('管理员应使用 TOTP 验证器')
    expect(enrollment.backupCodes.length).toBeGreaterThan(0)
    const fixture = new URL(enrollment.totpURI).searchParams.get('secret')!
    const code = await createOTP(base32.decode(fixture)).totp()
    await auth.api.verifyTOTP({ headers, body: { code } })
    expect(database.prepare('SELECT twoFactorEnabled FROM user').get()?.twoFactorEnabled).toBe(1)
    const verify = await auth.api.signInEmail({ body: { email, password: newPassword }, returnHeaders: true })
    expect(verify.response).toMatchObject({ twoFactorRedirect: true })
    const result = await auth.api.verifyBackupCode({
      headers: browser(verify.headers), body: { code: enrollment.backupCodes[0]! },
    })
    expect(result.user.id).toBe(ADMIN_ID)
  } finally {
    database.close()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
}, 20000)
