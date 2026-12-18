import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, eventHandler, toWebHandler } from 'h3'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { connect, type Store } from '../server/database/schema'
import { activeVersion } from '../server/publisher/switch'
import * as renderer from '../server/renderer/markdown'
import { action, save } from '../server/services/articles'
import { createBackup, restoreBackup } from '../server/services/backups'
import { uploads } from '../server/services/media'
import * as http from '../server/http'
import { restricted } from '../server/services/restricted'

const image = '00000000-0000-0000-0000-000000000000.webp'
const video = '11111111-1111-1111-1111-111111111111.mp4'
const origin = 'https://blog.example.invalid'
const password = 'article-test-password'
const sample = { title: '海景', slug: 'view', cover: '/media/' + image, markdown: `[录像](/media/${video}#t=30)` }
let dir: string, store: Store

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'blog-references-'))
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BLOG_THEME', 'themes/default')
  vi.stubEnv('SITE_URL', origin)
  vi.stubEnv('BETTER_AUTH_URL', origin)
  store = connect()
  writeFileSync(join(uploads(), image), 'photo', { mode: 0o600 })
  writeFileSync(join(uploads(), video), 'video')
})

afterEach(() => {
  vi.restoreAllMocks()
  store.db.close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const handle = toWebHandler(createApp().use(eventHandler(event =>
  restricted(event, 'view', event.path.startsWith('/posts/view/media/') ? event.path.split('/').pop() : undefined),
)))
function read(cookie: string, file = '') {
  return handle(new Request(`${origin}/posts/view/${file ? 'media/' + file : ''}`, {
    method: file ? 'HEAD' : 'GET',
    headers: { cookie },
  }))
}
async function unlock() {
  const body = new URLSearchParams({ password })
  const res = await handle(new Request(origin + '/api/reader/view', {
    method: 'POST',
    headers: { origin, 'content-length': String(Buffer.byteLength(body.toString())) },
    body,
  }))
  expect(res.status).toBe(303)
  const cookie = res.headers.get('set-cookie')!
  expect(cookie).toContain('Path=/posts/view/')
  expect(cookie).toMatch(/HttpOnly/)
  expect(cookie).toMatch(/Secure/)
  return cookie.split(';')[0]!
}

test('发布、删除与预览按同一规则识别图片、视频时间片段及引用式链接', async () => {
  const markdown = [
    sample.markdown,
    '![海岸][photo]',
    `[photo]: /media/${image}?v=2`,
    `[原片](/media/${video}) 下载`,
  ].join('\n\n')
  expect(renderer.collectMediaReferences({ ...sample, markdown })).toEqual([video, image])
  const preview = await renderer.markdown(markdown, true)
  expect(preview.media).toEqual([video, image])
  expect(preview.contentHtml).toContain(`<video src="/api/admin/media/${video}#t=30"`)
  expect(preview.contentHtml).toContain(`<img src="/api/admin/media/${image}?v=2"`)
  const post = await save(store, { ...sample, markdown, cover: '' })
  await action(store, 'publish', post)
  const root = join(dir, 'published', 'versions', activeVersion()!, 'public', 'media')
  expect(readFileSync(join(root, image), 'utf8')).toBe('photo')
  expect(readFileSync(join(root, video), 'utf8')).toBe('video')
  await expect(action(store, 'remove-media', { url: '/media/' + video })).rejects.toMatchObject({ statusCode: 409 })
})

test('纯文本、代码块和其他站点同名图片不阻止删除未引用媒体', async () => {
  const markdown = [image, `~~~\n![](/media/${image})\n~~~`, `![](https://example.org/media/${image})`].join('\n\n')
  const p = await save(store, { ...sample, cover: '', markdown })
  await action(store, 'publish', p)
  await expect(action(store, 'remove-media', { url: '/media/' + image })).resolves.toEqual({ ok: true })
})

test('密码文章只重写真实链接和封面，媒体读取不加载主题，重复播放复用引用集合', async () => {
  const code = 'src="/media/example.png"'
  const p = await save(store, {
    ...sample, visibility: 'password', password,
    markdown: sample.markdown + '\n\n`' + code + '`\n\n~~~\n' + code + '\n~~~',
  })
  await action(store, 'publish', p)
  const cookie = await unlock()
  const html = await (await read(cookie)).text()
  expect(html).toContain(`src="/posts/view/media/${video}#t=30"`)
  expect(html).toContain(`src="/posts/view/media/${image}"`)
  expect(html.split(code)).toHaveLength(3)
  vi.stubEnv('BLOG_THEME', join(dir, 'unavailable'))
  const collect = vi.spyOn(renderer, 'collectMediaReferences')
  expect((await read(cookie, video)).headers.get('content-type')).toBe('video/mp4')
  expect((await read(cookie, image)).headers.get('content-type')).toBe('image/webp')
  expect(collect).toHaveBeenCalledTimes(1)
})

test('密码文章更新发布及恢复快照都会要求读者重新确认，保存草稿不影响线上阅读', async () => {
  const p = await save(store, { ...sample, visibility: 'password', password })
  await action(store, 'publish', p)
  const cookie = await unlock()
  const draft = await save(store, { ...p, title: '新海景' })
  expect(await (await read(cookie)).text()).toContain('<h1>海景</h1>')
  const snapshot = await createBackup(store)
  await action(store, 'publish', draft)
  expect(await (await read(cookie)).text()).toContain('阅读文章')
  await restoreBackup(store, snapshot.id)
  expect(store.current().articles[0]!.revision).toBe(p.revision)
  expect(await (await read(cookie)).text()).toContain('阅读文章')
  expect(await (await read(await unlock())).text()).toContain('<h1>海景</h1>')
})

test('读者授权一小时后过期，正文和已缓存的媒体引用都重新检查授权', async () => {
  const p = await save(store, { ...sample, visibility: 'password', password })
  await action(store, 'publish', p)
  const cookie = await unlock()
  expect((await read(cookie, image)).status).toBe(200)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600001)
  expect(await (await read(cookie)).text()).toContain('阅读文章')
  expect((await read(cookie, image)).status).toBe(403)
})

test('读者共享文章总配额，各自的表单提交限制独立到期', async () => {
  const p = await save(store, { ...sample, visibility: 'password', password })
  await action(store, 'publish', p)
  const address = vi.spyOn(http, 'clientAddress').mockResolvedValue('192.0.2.1')
  const incomplete = () => handle(new Request(origin + '/api/reader/view', {
    method: 'POST', headers: { origin, 'content-length': '7' }, body: new URLSearchParams({ page: '1x' }),
  }))
  for (let i = 0; i < 10; i++) expect((await incomplete()).status).toBe(403)
  expect((await incomplete()).status).toBe(429)
  address.mockResolvedValue('192.0.2.2')
  await unlock()
  address.mockResolvedValue('192.0.2.1')
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60001)
  await unlock()
})

test('补回媒体保持原件私有，公开副本可由 Nginx 独立读取', async () => {
  const p = await save(store, sample)
  await action(store, 'publish', p)
  const snapshot = await createBackup(store)
  const source = join(uploads(), image)
  unlinkSync(source)
  await restoreBackup(store, snapshot.id)
  const copy = join(dir, 'published', 'versions', activeVersion()!, 'public', 'media', image)
  expect(readFileSync(copy, 'utf8')).toBe('photo')
  if (process.platform !== 'win32') {
    expect(statSync(source).mode & 0o777).toBe(0o600)
    expect(statSync(copy).mode & 0o777).toBe(0o644)
  }
})
