import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, type Store } from '../server/database/schema'
import * as publisher from '../server/publisher'
import { activeVersion } from '../server/publisher/switch'
import { action, save } from '../server/services/articles'
import { createBackup, listBackups, restoreBackup, verifyBackup } from '../server/services/backups'

let dir: string, store: Store
const sample = { title: '旧标题', slug: 'old', markdown: '公开内容' }
const version = () => activeVersion()!
const folder = (id: string) => join(dir, 'backups', id)
const rows = () => ['drafts', 'history', 'scheduled', 'meta', 'releases'].map(table =>
  store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paper-backups-'))
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BLOG_THEME', 'themes/default')
  store = connect()
})
afterEach(() => {
  vi.restoreAllMocks()
  store.db.close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

test('只保存当前发布和工作内容，恢复前保留可回退的快照，旧编辑器不能覆盖恢复结果', async () => {
  const auth = join(dir, 'auth.db')
  writeFileSync(auth, 'excluded')
  store.db.exec("INSERT INTO meta VALUES('unrelated','excluded')")
  const first = await save(store, sample)
  await action(store, 'publish', first)
  const frozen = await save(store, { ...first, markdown: '定时内容' })
  const due = '2099-12-01T10:00:00.000Z'
  await action(store, 'schedule', { ...frozen, due })
  const draft = await save(store, { ...frozen, markdown: '尚未发布' })
  const site = store.current().site
  const backup = await createBackup(store)
  expect(await verifyBackup(backup.id)).toMatchObject({ drafts: 1, published: 1, scheduled: 1, kind: 'manual' })
  expect(readdirSync(folder(backup.id)).sort()).toEqual(['content.json', 'manifest.json', 'media'])
  expect(readFileSync(join(folder(backup.id), 'content.json'), 'utf8')).not.toContain('excluded')
  await action(store, 'site', { ...site, title: '新站点' })
  const latest = await save(store, { ...draft, markdown: '最新版本' })
  await action(store, 'publish', latest)
  const oldVersion = version()
  const later = await save(store, { title: '额外工作稿' })
  writeFileSync(auth, 'unchanged')
  const other = connect()
  try {
    const { safety } = await restoreBackup(other, backup.id)
    expect(version()).not.toBe(oldVersion)
    expect(existsSync(join(dir, 'published', 'versions', oldVersion))).toBe(true)
    expect(store.current()).toMatchObject({ site, articles: [{ markdown: sample.markdown }] })
    const page = readFileSync(join(dir, 'published', 'versions', version(), 'public', 'posts', 'old', 'index.html'), 'utf8')
    expect(page).toContain(sample.markdown)
    expect(page).not.toContain('尚未发布')
    const restored = (await store.get(first.id))!
    expect(restored.markdown).toBe(draft.markdown)
    expect(restored.revision).toBeGreaterThan(latest.revision)
    expect(store.current().articles[0]!.revision).not.toBe(restored.revision)
    await expect(save(store, latest)).rejects.toMatchObject({ statusCode: 409 })
    expect(await store.get(later.id)).toBeUndefined()
    expect(store.db.prepare('SELECT revision FROM history ORDER BY revision').all()).toEqual([{ revision: 1 }, { revision: 2 }])
    const job = store.db.prepare('SELECT * FROM scheduled').get()!
    expect(job.due).toBe(due)
    expect(JSON.parse(String(job.content)).markdown).toBe(frozen.markdown)
    expect(readFileSync(auth, 'utf8')).toBe('unchanged')
    expect(listBackups().items).toContainEqual({ ...safety, kind: 'before-restore' })
    await restoreBackup(other, safety.id)
    expect(store.current().site.title).toBe('新站点')
    expect(await store.get(later.id)).toBeDefined()
    expect(store.current().articles[0]!.revision).toBe((await store.get(first.id))!.revision)
    expect(store.db.prepare('SELECT * FROM scheduled').all()).toHaveLength(0)
  } finally { other.db.close() }
})

test('媒体独立复制，只补回缺失文件；不同内容的同名文件阻止恢复', async () => {
  const uploads = join(dir, 'uploads'), name = randomUUID() + '.webp'
  const original = join(uploads, name), later = join(uploads, randomUUID() + '.webp')
  mkdirSync(uploads)
  writeFileSync(original, 'original')
  writeFileSync(join(uploads, 'other.txt'), 'excluded')
  const backup = await createBackup(store)
  expect(backup.media).toBe(1)
  unlinkSync(original)
  writeFileSync(later, 'later')
  await restoreBackup(store, backup.id)
  expect(readFileSync(original, 'utf8')).toBe('original')
  expect(readFileSync(later, 'utf8')).toBe('later')
  const before = rows(), active = version()
  writeFileSync(original, 'conflict')
  await expect(restoreBackup(store, backup.id)).rejects.toMatchObject({ statusCode: 409 })
  expect(readFileSync(original, 'utf8')).toBe('conflict')
  expect(readFileSync(join(folder(backup.id), 'media', name), 'utf8')).toBe('original')
  expect(rows()).toEqual(before)
  expect(version()).toBe(active)
})

test('拒绝任意路径、内容或媒体损坏和额外主题文件；清单损坏不影响其他快照', async () => {
  const good = await createBackup(store)
  const name = randomUUID() + '.webp'
  writeFileSync(join(dir, 'uploads', name), 'original')
  const bad = await createBackup(store), base = folder(bad.id)
  await expect(verifyBackup('../' + good.id)).rejects.toThrow()
  writeFileSync(join(base, 'media', name), 'changed')
  await expect(restoreBackup(store, bad.id)).rejects.toMatchObject({ statusCode: 422 })
  writeFileSync(join(base, 'media', name), 'original')
  mkdirSync(join(base, 'theme'))
  await expect(verifyBackup(bad.id)).rejects.toThrow()
  rmSync(join(base, 'theme'), { recursive: true })
  writeFileSync(join(base, 'content.json'), '{}')
  await expect(verifyBackup(bad.id)).rejects.toThrow()
  writeFileSync(join(base, 'manifest.json'), '{}')
  expect(listBackups()).toEqual({ items: [good], damaged: 1 })
  expect(version()).toBeUndefined()
})

test('快照不允许链接目录；无法完成恢复前快照时保留当前内容', async () => {
  const backup = await createBackup(store)
  const bad = await createBackup(store)
  const media = join(folder(bad.id), 'media')
  rmSync(media, { recursive: true })
  symlinkSync(join(folder(backup.id), 'media'), media, 'junction')
  await expect(verifyBackup(bad.id)).rejects.toThrow()
  const p = await save(store, sample)
  await action(store, 'publish', p)
  const before = rows(), active = version()
  mkdirSync(join(dir, 'uploads', randomUUID() + '.webp'))
  await expect(restoreBackup(store, backup.id)).rejects.toThrow()
  expect(version()).toBe(active)
  expect(rows()).toEqual(before)
  expect(listBackups().items).toHaveLength(2)
})

test('当前主题不可用时不切换发布或写入工作内容', async () => {
  const backup = await createBackup(store)
  const p = await save(store, sample)
  await action(store, 'publish', p)
  const before = rows(), active = version()
  vi.stubEnv('BLOG_THEME', join(dir, 'missing-theme'))
  await expect(restoreBackup(store, backup.id)).rejects.toThrow()
  expect(rows()).toEqual(before)
  expect(version()).toBe(active)
})

test.each(['before', 'after'])('切换失败时回滚全部表和公开指针（%s）', async point => {
  const backup = await createBackup(store)
  const p = await save(store, sample)
  await action(store, 'publish', p)
  const before = rows(), active = version()
  const stage = publisher.stage
  vi.spyOn(publisher, 'stage').mockImplementationOnce(async (...args) => {
    const candidate = await stage(...args)
    return { ...candidate, activate() {
      if (point === 'after') candidate.activate()
      throw Error('activation failed')
    } }
  })
  await expect(restoreBackup(store, backup.id)).rejects.toThrow('activation failed')
  expect(rows()).toEqual(before)
  expect(version()).toBe(active)
  expect(store.current().articles[0]?.id).toBe(p.id)
  expect(listBackups().items).toHaveLength(2)
})
