import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backupSite } from '../scripts/blog'
import { connect, type Store } from '../server/database/schema'
import { switchVersion } from '../server/publisher/switch'
import { action, save } from '../server/services/articles'
import { createBackup, listBackups, restoreBackup, verifyBackup } from '../server/services/backups'

const hooks = vi.hoisted(() => ({
  available: true,
  beforeChecksum: undefined as (() => void) | undefined,
  mediaBlocks: [] as number[],
}))

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return {
    ...fs,
    createReadStream(path: string) {
      hooks.beforeChecksum?.()
      hooks.beforeChecksum = undefined
      return fs.createReadStream(path)
    },
  }
})

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...fs,
    statfs: (dir: string) => hooks.available ? fs.statfs(dir) : { bavail: 0, bsize: 4096 },
    async open(...args: Parameters<typeof fs.open>) {
      const file = await fs.open(...args)
      if (String(args[0]).endsWith('.mp4')) {
        const read = file.createReadStream.bind(file)
        file.createReadStream = options => {
          const stream = read(options)
          stream.on('data', chunk => hooks.mediaBlocks.push(chunk.length))
          return stream
        }
      }
      return file
    },
  }
})

let dir: string, store: Store
const mediaName = randomUUID() + '.webp'
const photo = () => join(dir, 'uploads', mediaName)
const output = () => join(dir, 'cli', 'backup')
const sample = { title: '带封面的文章', cover: '/media/' + mediaName, markdown: '正文' }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paper-io-'))
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BLOG_THEME', 'themes/default')
  store = connect()
  mkdirSync(join(dir, 'uploads'))
  writeFileSync(photo(), '原图')
})
afterEach(() => {
  hooks.beforeChecksum = undefined
  hooks.available = true
  hooks.mediaBlocks = []
  store.db.close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

test.each(['public', 'private'])('已发布的 %s 文章缺少原图时拒绝生成快照和整站备份', async visibility => {
  await action(store, 'publish', await save(store, { ...sample, visibility }))
  const complete = await createBackup(store)
  unlinkSync(photo())
  await expect(createBackup(store)).rejects.toMatchObject({ statusCode: 422 })
  await expect(backupSite(store, output())).rejects.toThrow('媒体文件缺失')
  expect(readdirSync(join(dir, 'cli'))).toEqual([])
  expect(listBackups().items).toEqual([complete])
  const { safety } = await restoreBackup(store, complete.id)
  expect(readFileSync(photo(), 'utf8')).toBe('原图')
  expect((await verifyBackup(safety.id)).media).toBe(1)
})

test('旧快照中清单与文件相符，正文引用的图片缺失，校验及恢复都报告不完整', async () => {
  const post = await save(store, { ...sample, cover: '', markdown: `![图](${sample.cover}?size=1)` })
  await action(store, 'publish', post)
  const backup = await createBackup(store)
  const base = join(dir, 'backups', backup.id)
  const manifest = join(base, 'manifest.json')
  const old = JSON.parse(readFileSync(manifest, 'utf8'))
  old.media = {}
  const bytes = JSON.stringify(old)
  const id = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(manifest, bytes)
  unlinkSync(join(base, 'media', mediaName))
  renameSync(base, join(dir, 'backups', id))
  await expect(verifyBackup(id)).rejects.toMatchObject({ statusCode: 422 })
  await expect(restoreBackup(store, id)).rejects.toMatchObject({ statusCode: 422 })
  expect(listBackups().items).toHaveLength(1)
})

test('视频按块复制和校验，恢复后字节不变', async () => {
  const file = join(dir, 'uploads', randomUUID() + '.mp4')
  const video = randomBytes(2 * 1024 * 1024 + 7)
  writeFileSync(file, video)
  const backup = await createBackup(store)
  expect(hooks.mediaBlocks.length).toBeGreaterThan(2)
  expect(hooks.mediaBlocks.reduce((n, size) => n + size, 0)).toBe(video.length * 2)
  hooks.mediaBlocks.length = 0
  await verifyBackup(backup.id)
  expect(Math.max(...hooks.mediaBlocks)).toBeLessThanOrEqual(256 * 1024)
  unlinkSync(file)
  await restoreBackup(store, backup.id)
  expect(readFileSync(file).equals(video)).toBe(true)
})

test('磁盘容量不足时移除待写目录并保留原快照', async () => {
  const backup = await createBackup(store)
  hooks.available = false
  await expect(createBackup(store)).rejects.toMatchObject({ statusCode: 507 })
  expect(readdirSync(join(dir, 'backups'))).toEqual([backup.id])
})

test.each(['工作稿', '媒体', '发布指针'])('整站备份在复制后发现%s变化，不提交半成品', async resource => {
  const other = connect()
  try {
    const draft = await save(store, sample)
    if (resource === '发布指针') await action(store, 'publish', draft)
    hooks.beforeChecksum = () => {
      expect(existsSync(output())).toBe(false)
      if (resource === '媒体') unlinkSync(photo())
      else if (resource === '发布指针') switchVersion()
      else other.db.prepare('UPDATE drafts SET content = json_set(content, \'$.title\', ?)').run('新标题')
    }
    await expect(backupSite(store, output())).rejects.toThrow('备份期间内容已变更')
    expect(readdirSync(join(dir, 'cli'))).toEqual([])
    await backupSite(store, output())
    expect(existsSync(join(output(), 'checksums.json'))).toBe(true)
  } finally { other.db.close() }
})
