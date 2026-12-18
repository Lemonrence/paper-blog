import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createRouter, toWebHandler, type H3Event } from 'h3'
import { afterEach, expect, test, vi } from 'vitest'
import { clientAddress } from '../server/http'
import { requestOrigin, paths } from '../server/config'
import admin from '../server/api/admin/[...path]'
import backups from '../server/api/admin/backups'
import { closeAdminStore } from '../server/database/schema'

vi.mock('../server/auth', () => ({ requireAdmin: vi.fn(async () => {}) }))
vi.mock('node:dns/promises', () => ({ lookup: async (name: string) => {
  if (name === 'web') return [{ address: '192.0.2.10', family: 4 }]
  throw Error('DNS unavailable')
} }))
afterEach(() => { vi.unstubAllEnvs() })

test('异步快照先返回任务编号，轮询不重复创建，原同步接口仍可用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-tasks-'))
  const origin = 'https://blog.example.invalid'
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BETTER_AUTH_URL', origin)
  vi.stubEnv('SITE_URL', '')
  const handle = toWebHandler(createApp().use(backups))
  const url = origin + '/api/admin/backups'
  const create = (prefer: string) => {
    const body = JSON.stringify({ action: 'create' })
    return handle(new Request(url, { method: 'POST', body, headers: {
      prefer, origin, 'content-type': 'application/json', 'content-length': String(body.length),
    } }))
  }
  try {
    const started = await create('respond-async')
    expect(started.status).toBe(202)
    const { task } = await started.json() as { task: string }
    const status = async () => (await handle(new Request(url + '?task=' + task))).json()
    await vi.waitFor(async () => { expect(await status()).toMatchObject({ done: true, result: { kind: 'manual' } }) })
    expect(await status()).toMatchObject({ done: true })
    const list = await (await handle(new Request(url))).json() as { items: unknown[] }
    expect(list.items).toHaveLength(1)
    expect((await create('')).status).toBe(200)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('只采纳明确配置的直连代理写入的单个客户端地址，DNS 不可用时回退', async () => {
  const event = (address: string) => ({
    node: { req: { socket: { remoteAddress: '::ffff:192.0.2.10' }, headers: { 'x-blog-client-ip': address } } },
  }) as unknown as H3Event
  vi.stubEnv('BLOG_TRUSTED_PROXY', '')
  expect(await clientAddress(event('192.0.2.1'))).toBe('192.0.2.10')
  vi.stubEnv('BLOG_TRUSTED_PROXY', 'web')
  expect(await clientAddress(event('192.0.2.1'))).toBe('192.0.2.1')
  expect(await clientAddress(event('2001:db8::1'))).toBe('2001:db8::1')
  vi.stubEnv('BLOG_TRUSTED_PROXY', 'offline')
  expect(await clientAddress(event('192.0.2.2'))).toBe('192.0.2.10')
})

test('发布、写作台和阅读表单共享相同来源，拒绝冲突配置', () => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('BETTER_AUTH_URL', 'https://blog.example.invalid:443/')
  vi.stubEnv('SITE_URL', 'https://blog.example.invalid')
  expect(paths().origin).toBe(requestOrigin())
  vi.stubEnv('SITE_URL', 'https://other.example.invalid')
  expect(requestOrigin).toThrow('必须同源')
  vi.stubEnv('BETTER_AUTH_URL', 'http://blog.example.invalid')
  expect(requestOrigin).toThrow('HTTPS')
})

test('后台只处理同源 JSON，预览文档限定嵌入来源且不缓存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-http-'))
  const origin = 'https://blog.example.invalid'
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BETTER_AUTH_URL', origin)
  vi.stubEnv('SITE_URL', '')
  const router = createRouter()
  router.use('/api/admin/**:path', admin)
  const handle = toWebHandler(createApp().use(router))
  const backup = toWebHandler(createApp().use(backups))
  const post = (type: string, source = origin) => {
    const body = JSON.stringify({ title: '预览', markdown: '内容' })
    return new Request(origin + '/api/admin/save', {
      method: 'POST', body,
      headers: { origin: source, 'content-type': type, 'content-length': String(Buffer.byteLength(body)) },
    })
  }
  try {
    expect((await handle(post('text/plain'))).status).toBe(415)
    expect((await handle(post('application/json', 'https://other.example.invalid'))).status).toBe(403)
    expect((await backup(post('text/plain'))).status).toBe(400)
    const saved = await handle(post('application/json; charset=utf-8'))
    expect(saved.status).toBe(200)
    const { id } = await saved.json() as { id: string }
    const preview = await handle(new Request(origin + '/api/admin/preview/' + id))
    expect(preview.status).toBe(200)
    expect(preview.headers.get('content-security-policy')).toContain("frame-ancestors 'self'")
    expect(preview.headers.get('cache-control')).toContain('no-store')
    expect(await preview.text()).toContain('<h1>预览</h1>')
  } finally {
    closeAdminStore()
    rmSync(dir, { recursive: true, force: true })
  }
})
