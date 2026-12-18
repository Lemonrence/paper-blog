import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { hash, verify } from '@node-rs/argon2'
import type { BetterAuthOptions } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { twoFactor } from 'better-auth/plugins/two-factor'
import { AuthConfigError, requestOrigin } from '../config'

export const ADMIN_ID = 'admin'
export const IP_HEADER = 'x-blog-peer-ip'
export { AuthConfigError }

function configuration() {
  const production = process.env.NODE_ENV === 'production'
  const secret = process.env.BETTER_AUTH_SECRET
  if ((production || secret) && (!secret || secret.trim().length < 32)) {
    throw new AuthConfigError('Set BETTER_AUTH_SECRET to at least 32 random characters.')
  }
  return { secret, baseURL: requestOrigin() }
}

// 开发密钥随本地认证库保存，重启后仍可解密已绑定的 TOTP。
function developmentSecret(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS blogDevKey (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
    INSERT OR IGNORE INTO blogDevKey VALUES (1, hex(randomblob(32)))`)
  return db.prepare('SELECT value FROM blogDevKey WHERE id = 1').get()!.value as string
}

export async function openAuthDatabase() {
  const { secret, baseURL } = configuration()
  const directory = resolve(process.env.BLOG_DATA || 'data')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(join(directory, 'auth.db'), { timeout: 5000 })
  try {
    const options = {
      appName: 'Paper Blog',
      baseURL,
      basePath: '/api/auth',
      telemetry: { enabled: false },
      secret: secret || developmentSecret(database),
      database,
      emailAndPassword: {
        enabled: true,
        disableSignUp: true,
        minPasswordLength: 12,
        maxPasswordLength: 128,
        password: {
          hash: (password: string) =>
            hash(password, {
              // isolatedModules 无法引用库声明的 const enum，2 对应 Argon2id。
              algorithm: 2,
              memoryCost: 19456,
              timeCost: 2,
              parallelism: 1,
            }),
          verify: ({ hash, password }: { hash: string; password: string }) => verify(hash, password),
        },
      },
      session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
      advanced: {
        // 固定用户主键，让并发执行的初始化命令也受同一唯一约束。
        database: { generateId: ({ model }) => (model === 'user' ? ADMIN_ID : randomUUID()) },
        useSecureCookies: baseURL.startsWith('https:'),
        defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
        ipAddress: { ipAddressHeaders: [IP_HEADER] },
      },
      rateLimit: {
        enabled: true,
        storage: 'database',
        window: 60,
        max: 120,
        customRules: {
          '/sign-in/email': { window: 60, max: 5 },
          '/two-factor/*': { window: 60, max: 5 },
        },
      },
      plugins: [twoFactor({ issuer: 'Paper Blog' })],
    } satisfies BetterAuthOptions
    const { runMigrations } = await getMigrations(options)
    await runMigrations()
    return { database, options }
  } catch (error) {
    database.close()
    throw error
  }
}
