import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  existsSync,
  statSync,
  writeFileSync,
  cpSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { connect, type Store } from '../server/database/schema'
import { action, save, release } from '../server/services/articles'
import { upload } from '../server/services/media'
import { activeVersion } from '../server/publisher/switch'
import { markdown } from '../server/renderer/markdown'
import { paths } from '../server/config'

let dir: string, s: Store
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paper-blog-'))
  process.env.BLOG_DATA = join(dir, 'db')
  process.env.BLOG_THEME = 'themes/default'
  s = connect()
})
afterEach(() => {
  s.db.close()
  rmSync(dir, { recursive: true, force: true })
})
const root = () => join(paths().data, 'published', 'versions', activeVersion()!, 'public')
const read = (path: string) => readFileSync(join(root(), path), 'utf8')
function tree() {
  return Object.fromEntries(
    readdirSync(root(), { recursive: true, encoding: 'utf8' })
      .filter((f) => statSync(join(root(), f)).isFile())
      .map((f) => [
        f,
        createHash('sha256')
          .update(readFileSync(join(root(), f)))
          .digest('hex'),
      ]),
  )
}
async function photo() {
  return upload(
    await sharp({ create: { width: 10, height: 10, channels: 3, background: '#537aa8' } })
      .png()
      .toBuffer(),
  )
}
const sample = { title: '山和海', slug: 'ocean', markdown: '## 第一章\n\n海边', tags: ['C++', '随笔'] }
test('静态正文包含阅读统计，首页与归档不重复展示', async () => {
  const draft = await save(s, { ...sample, markdown: '雨'.repeat(301) })
  await action(s, 'publish', draft)
  expect(read('posts/ocean/index.html')).toContain('301 字 · 约 2 分钟读完')
  expect(read('index.html')).not.toContain('reading-stats')
  expect(read('archive/index.html')).not.toContain('reading-stats')
})

test('工作稿、修订冲突、固定链接及未发布内容隔离', async () => {
  const p = await save(s, sample)
  await action(s, 'publish', p)
  const draft = await save(s, { ...p, markdown: '下一版' })
  await expect(save(s, p)).rejects.toMatchObject({ statusCode: 409 })
  await expect(action(s, 'publish', p)).rejects.toMatchObject({ statusCode: 409 })
  await expect(save(s, { ...draft, slug: 'new' })).rejects.toThrow('固定链接')
  await expect(save(s, sample)).rejects.toMatchObject({ statusCode: 409 })
  await action(s, 'rebuild', {})
  expect(read('posts/ocean/index.html')).not.toContain('下一版')
  await action(s, 'publish', draft)
  await action(s, 'publish', draft)
  expect(s.current().articles).toHaveLength(1)
  expect(read('posts/ocean/index.html')).toContain('下一版')
})
test('预览媒体私有，撤回只移除最后一个引用', async () => {
  const { url } = await photo()
  const text = '![海](' + url + ')'
  expect((await markdown(text, true)).contentHtml).toContain('/api/admin' + url)
  const a = await save(s, { ...sample, markdown: text }),
    b = await save(s, { ...sample, slug: 'two', markdown: text })
  await action(s, 'publish', a)
  await action(s, 'publish', b)
  await action(s, 'withdraw', a)
  expect(existsSync(join(root(), url))).toBe(true)
  await action(s, 'trash', b)
  expect(existsSync(join(root(), url))).toBe(false)
  expect(read('feed.xml')).not.toContain('山和海')
  expect(read('sitemap.xml')).not.toContain('/posts/')
})
test('分页、标签、增量和全量一致，未变正文复用', async () => {
  const a = await save(s, sample)
  await action(s, 'publish', a)
  const snap = s.current()
  for (let i = 0; i < 10; i++) snap.articles.push({ ...snap.articles[0]!, slug: 'article-' + i, id: 'a' + i })
  await release(s, snap)
  expect(read('page/2/index.html')).toContain('山和海')
  expect(await release(s, snap)).toBe(0)
  snap.articles[1]!.markdown = '只修改一篇'
  expect(await release(s, snap)).toBe(1)
  const result = tree()
  await release(s, snap, true)
  expect(tree()).toEqual(result)
})
test('缺失图片或主题不兼容时，保留原版本和最新草稿', async () => {
  const p = await save(s, sample)
  await action(s, 'publish', p)
  const before = activeVersion()
  const draft = await save(s, { ...p, markdown: '![图](/media/00000000-0000-0000-0000-000000000000.webp)' })
  await expect(action(s, 'publish', draft)).rejects.toThrow()
  expect(activeVersion()).toBe(before)
  expect((await s.get(p.id))?.markdown).toContain('webp')
  expect(read('posts/ocean/index.html')).toContain('海边')
  const theme = join(dir, 'test-theme')
  cpSync(paths().theme, theme, { recursive: true })
  process.env.BLOG_THEME = theme
  writeFileSync(join(theme, 'theme.json'), '{"apiVersion":99}')
  await expect(release(s, s.current(), true)).rejects.toThrow('apiVersion')
  expect(activeVersion()).toBe(before)
})
test('代码、表格、视频和目录在发布时渲染', async () => {
  const { contentHtml, toc } = await markdown(
    '## 海岸\n\n```cpp\nint main(){}\n```\n\n|列|\n|-|\n|值|\n\nhttps://www.bilibili.com/video/BV1234567890\n\nhttps://example.com',
  )
  expect(toc[0]?.text).toBe('海岸')
  expect(contentHtml).toContain('shiki')
  expect(contentHtml).toContain('<table>')
  expect(contentHtml.match(/data-embed=/g)).toHaveLength(1)
})
test('备份恢复保留线上和草稿两个版本，Markdown 导入不自动公开', async () => {
  const { url } = await photo()
  const a = await save(s, { ...sample, slug: 'media', markdown: sample.markdown + '\n\n![](' + url + ')' })
  await action(s, 'publish', a)
  await save(s, { ...a, title: '工作稿' })
  const version = tree()
  const run = (cmd: string, arg: string, data = paths().data) =>
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/blog.ts', cmd, arg], {
      env: { ...process.env, BLOG_DATA: data },
    })
  const copy = join(dir, 'backup'),
    output = join(dir, 'export')
  run('backup', copy)
  run('export', output)
  const restored = join(dir, 'restored')
  run('restore', copy, restored)
  process.env.BLOG_DATA = restored
  const second = connect()
  try {
    expect((await second.all())[0]?.title).toBe('工作稿')
    expect(tree()).toEqual(version)
  } finally {
    second.db.close()
  }
  process.env.BLOG_DATA = join(dir, 'import')
  run('import', output)
  const third = connect()
  try {
    expect((await third.all())[0]?.markdown).toContain('/media/')
    expect(third.current().articles).toHaveLength(0)
  } finally {
    third.db.close()
  }
}, 30000)

test('定时只发布设置时的版本，继续写作及回滚不覆盖线上', async () => {
  const { publishDue, history } = await import('../server/services/articles')
  const first = await save(s, sample)
  const due = new Date(Date.now() + 3600000)
  await action(s, 'schedule', { ...first, due: due.toISOString() })
  const second = await save(s, { ...first, title: '新的修改' })
  await publishDue(s)
  expect(s.current().articles).toHaveLength(0)
  await publishDue(s, due)
  expect(s.current().articles[0]?.title).toBe(first.title)
  expect((await s.get(first.id))?.title).toBe(second.title)
  const rollback = await action(s, 'rollback', { ...second, target: 1 })
  expect(rollback).toMatchObject({ title: first.title, revision: 3, scheduledAt: null, locked: true })
  expect(history(s, first.id)[0]?.title).toBe(second.title)
})
test('受保护的正文与媒体从公开文件、分类、订阅和地图中排除', async () => {
  const cover = (await photo()).url
  const p = await save(s, {
    ...sample,
    visibility: 'password',
    password: 'only-a-test-fixture',
    category: '周末',
    cover,
  })
  expect(p).not.toHaveProperty('passwordHash')
  expect(p.hasPassword).toBe(true)
  await action(s, 'publish', p)
  expect(existsSync(join(root(), 'posts/ocean/index.html'))).toBe(false)
  expect(existsSync(join(root(), cover))).toBe(false)
  expect(read('feed.xml')).not.toContain(p.title)
  expect(read('sitemap.xml')).not.toContain('ocean')
  const pub = await save(s, { ...p, visibility: 'public', pinned: true })
  await action(s, 'publish', pub)
  expect(read('index.html')).toContain('置顶')
  expect(read('index.html')).toContain('/categories/')
  expect(read('index.html')).toContain(cover)
  const secret = await save(s, { ...pub, visibility: 'private' })
  await action(s, 'publish', secret)
  expect(read('index.html')).not.toContain(cover)
  expect(existsSync(join(root(), 'posts/ocean/index.html'))).toBe(false)
})
test('历史引用的媒体不允许清理，彻底删除后解除引用', async () => {
  const { url } = await photo()
  const first = await save(s, { ...sample, cover: url })
  const second = await save(s, { ...first, cover: '' })
  await expect(action(s, 'remove-media', { url })).rejects.toMatchObject({ statusCode: 409 })
  await expect(action(s, 'purge', second)).rejects.toThrow()
  const trash = await action(s, 'trash', second)
  await action(s, 'purge', trash)
  await action(s, 'remove-media', { url })
  expect(await s.get(first.id)).toBeUndefined()
})
