import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { betterAuth } from 'better-auth'
import { ADMIN_ID, AuthConfigError, openAuthDatabase } from '../server/auth/database'

async function credentials() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env
  if (ADMIN_EMAIL !== undefined || ADMIN_PASSWORD !== undefined) {
    if (!ADMIN_EMAIL?.trim() || !ADMIN_PASSWORD) {
      throw new AuthConfigError('Supply both ADMIN_EMAIL and ADMIN_PASSWORD, or neither.')
    }
    return { email: ADMIN_EMAIL.trim(), password: ADMIN_PASSWORD }
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new AuthConfigError('Use an interactive terminal or set ADMIN_EMAIL and ADMIN_PASSWORD.')
  }

  // 输入密码时拦截 readline 的终端重绘，退格和移动光标也不能回显密码。
  let hidden = false
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk)
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  const cancel = new AbortController()
  rl.on('SIGINT', () => cancel.abort())
  rl.on('close', () => cancel.abort())
  const { signal } = cancel
  try {
    const email = (await rl.question('Admin email: ', { signal })).trim()
    hidden = true
    process.stdout.write('Password (12–128 characters): ')
    const password = await rl.question('', { signal })
    process.stdout.write('\nConfirm password: ')
    const confirm = await rl.question('', { signal })
    if (confirm !== password) throw new AuthConfigError('Passwords do not match.')
    return { email, password }
  } finally {
    rl.close()
    process.stdout.write('\n')
  }
}

async function main() {
  const { database, options } = await openAuthDatabase()
  try {
    if (database.prepare('SELECT 1 FROM "user" LIMIT 1').get()) {
      throw new AuthConfigError('An account already exists. No administrator was created or reset.')
    }
    const { email, password } = await credentials()
    // 注册只对本次初始化生效，建号后不创建登录会话。
    const auth = betterAuth({
      ...options,
      logger: { disabled: true },
      emailAndPassword: { ...options.emailAndPassword, disableSignUp: false, autoSignIn: false },
    })
    const result = await auth.api.signUpEmail({ body: { name: 'Administrator', email, password } })
    if (result.user.id !== ADMIN_ID) throw new AuthConfigError('Unexpected administrator ID.')
    console.log('Administrator created. Sign in to enroll an authenticator and save recovery codes.')
  } finally {
    database.close()
  }
}

main().catch((error: unknown) => {
  // 底层异常可能带有请求正文或数据库参数，终端只显示可公开的配置错误。
  console.error(
    error instanceof AuthConfigError
      ? error.message
      : 'Administrator creation failed. Check the email, password length (12–128) and database permissions.',
  )
  process.exitCode = 1
})
