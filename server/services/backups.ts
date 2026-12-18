import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { link, lstat, open, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createError } from 'h3'
import { z } from 'zod'
import type { Store } from '../database/schema'
import { stage } from '../publisher'
import { collectMediaReferences } from '../renderer/markdown'
import { paths } from '../config'
import { draftSchema, imageName, siteSchema, type Snapshot } from '../models'
import { activeVersion, commitRelease } from '../publisher/switch'

// 写作台只恢复内容数据。认证库、模板和预渲染页面均不从快照导入。
const post = draftSchema.extend({
  id: z.uuid(), revision: z.int().positive(), slug: draftSchema.shape.slug.refine(Boolean),
  updatedAt: z.iso.datetime(), trashed: z.boolean(), locked: z.boolean(), passwordHash: z.string().optional(),
}).strict()
const contentSchema = z.strictObject({
  drafts: z.array(post),
  history: z.array(post),
  scheduled: z.array(z.strictObject({ due: z.iso.datetime({ offset: true }), content: post })),
  published: z.strictObject({
    site: siteSchema.strict(), articles: z.array(post.extend({ publishedAt: z.iso.datetime() })),
  }),
})
type Content = z.infer<typeof contentSchema>
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const manifestSchema = z.strictObject({
  format: z.literal(1), nonce: z.uuid(), createdAt: z.iso.datetime(),
  kind: z.enum(['manual', 'before-restore']),
  drafts: z.int().nonnegative(), published: z.int().nonnegative(), scheduled: z.int().nonnegative(),
  content: hash, media: z.record(z.string().regex(imageName), hash),
})

function check(ok: unknown): asserts ok {
  if (!ok) throw createError({ statusCode: 422, message: '快照不完整或格式不兼容，请选择其他快照。' })
}

function directory(path: string, create = false) {
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 })
  check(lstatSync(path).isDirectory())
  return path
}
const root = () => directory(join(paths().data, 'backups'), true)
const uploads = () => directory(join(paths().data, 'uploads'), true)
const exclusive = { flag: 'wx', mode: 0o600 }

async function openFile(path: string) {
  const expected = await lstat(path)
  check(expected.isFile() && expected.nlink === 1)
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const actual = await file.stat()
    check(actual.isFile() && actual.nlink === 1 && actual.ino === expected.ino && actual.dev === expected.dev)
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}

// 写入和校验共用同一份数据块，避免把整个视频读进内存。
async function mediaDigest(path: string, destination?: string) {
  await using source = await openFile(path)
  await using target = destination ? await open(destination, 'wx', 0o600) : undefined
  const sum = createHash('sha256')
  for await (const chunk of source.createReadStream({ highWaterMark: 256 * 1024, autoClose: false })) {
    sum.update(chunk)
    if (target) await target.writeFile(chunk)
  }
  return sum.digest('hex')
}

async function checkSpace(dir: string, files: Iterable<string>, bytes = 0) {
  const { bavail, bsize } = await statfs(dir)
  for (const file of files) bytes += (await lstat(file)).size
  if (bytes > bavail * bsize) {
    throw createError({ statusCode: 507, message: '磁盘剩余空间不足，请先清理或迁移旧备份。' })
  }
}

function requiredMedia(snapshot: Snapshot) {
  return new Set(snapshot.articles.flatMap(collectMediaReferences))
}

export function checkPublishedMedia(snapshot: Snapshot, names: Set<string>) {
  for (const name of requiredMedia(snapshot)) {
    if (!names.has(name)) {
      throw createError({ statusCode: 422, message: '已发布文章的媒体文件缺失，请补齐后重新备份。' })
    }
  }
}

function validate(input: unknown) {
  const data = contentSchema.parse(input)
  const drafts = new Map(data.drafts.map(d => [d.id, d]))
  check(drafts.size === data.drafts.length && new Set(data.drafts.map(d => d.slug)).size === drafts.size)
  check(new Set(data.history.map(d => `${d.id}:${d.revision}`)).size === data.history.length)
  check(new Set(data.scheduled.map(s => s.content.id)).size === data.scheduled.length)
  check(new Set(data.published.articles.map(p => p.id)).size === data.published.articles.length)
  for (const h of data.history) check(drafts.has(h.id))
  for (const p of [...data.published.articles, ...data.scheduled.map(s => s.content)]) {
    const draft = drafts.get(p.id)
    check(draft && draft.slug === p.slug && !draft.trashed && !p.trashed && p.revision <= draft.revision)
  }
  return data
}

function capture(store: Store) {
  const db = store.db
  db.exec('BEGIN')
  try {
    const parse = (row: Record<string, unknown>) => {
      const item = JSON.parse(String(row.content))
      check(item.id === row.id && (!('revision' in row) || item.revision === row.revision))
      return item
    }
    return validate({
      drafts: db.prepare('SELECT id, content FROM drafts').all().map(parse),
      history: db.prepare('SELECT id, revision, content FROM history').all().map(parse),
      scheduled: db.prepare('SELECT id, due, content FROM scheduled').all().map(row => ({ due: row.due, content: parse(row) })),
      published: store.current(),
    })
  } finally { db.exec('ROLLBACK') }
}

function manifest(id: string, pending?: string) {
  check(hash.safeParse(id).success)
  const dir = directory(pending ?? join(root(), id))
  const path = join(dir, 'manifest.json'), stat = lstatSync(path)
  check(stat.isFile() && stat.nlink === 1)
  const bytes = readFileSync(path)
  check(digest(bytes) === id)
  const info = manifestSchema.parse(JSON.parse(bytes.toString()))
  const { createdAt, kind, drafts, published, scheduled } = info
  const summary = { id, createdAt, kind, drafts, published, scheduled, media: Object.keys(info.media).length }
  return { dir, info, summary }
}

export function listBackups() {
  const items = []
  let damaged = 0
  for (const id of readdirSync(root())) {
    if (!hash.safeParse(id).success) continue
    try { items.push(manifest(id).summary) } catch { damaged++ }
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return { items, damaged }
}

async function openBackup(id: string, pending?: string) {
  try {
    const { dir, info, summary } = manifest(id, pending)
    check((await readdir(dir)).length === 3)
    await using file = await openFile(join(dir, 'content.json'))
    const bytes = await file.readFile()
    check(digest(bytes) === info.content)
    const data = validate(JSON.parse(bytes.toString()))
    check(data.drafts.length === info.drafts && data.published.articles.length === info.published && data.scheduled.length === info.scheduled)
    const media = directory(join(dir, 'media'))
    check((await readdir(media)).length === summary.media)
    checkPublishedMedia(data.published, new Set(Object.keys(info.media)))
    for (const [name, sum] of Object.entries(info.media)) check(await mediaDigest(join(media, name)) === sum)
    return { data, media, sums: info.media, summary }
  } catch {
    throw createError({ statusCode: 422, message: '快照校验失败，请检查服务器上的备份或选择其他快照。' })
  }
}

export async function verifyBackup(id: string) {
  return (await openBackup(id)).summary
}

type OpenBackup = Awaited<ReturnType<typeof openBackup>>
export async function createBackup(store: Store, recovery?: OpenBackup) {
  const base = root(), nonce = randomUUID(), tmp = join(base, `.pending-${nonce}`)
  mkdirSync(tmp, { mode: 0o700 })
  try {
    const data = capture(store), bytes = JSON.stringify(data)
    const source = uploads(), media: Record<string, string> = {}
    const sources = new Map((await readdir(source)).filter(name => imageName.test(name)).map(name => [name, join(source, name)]))
    // 原件丢失时，安全快照可从已校验的恢复目标补齐同名媒体。此时尚未写入线上目录。
    if (recovery) {
      for (const name of requiredMedia(data.published)) {
        if (!sources.has(name) && recovery.sums[name]) sources.set(name, join(recovery.media, name))
      }
    }
    checkPublishedMedia(data.published, new Set(sources.keys()))
    await checkSpace(base, sources.values(), Buffer.byteLength(bytes))
    await writeFile(join(tmp, 'content.json'), bytes, exclusive)
    mkdirSync(join(tmp, 'media'))
    for (const [name, path] of sources) {
      media[name] = await mediaDigest(path, join(tmp, 'media', name))
      if (recovery && path !== join(source, name)) check(media[name] === recovery.sums[name])
    }
    const meta = JSON.stringify({
      format: 1, nonce, createdAt: new Date().toISOString(), kind: recovery ? 'before-restore' : 'manual',
      drafts: data.drafts.length, published: data.published.articles.length, scheduled: data.scheduled.length,
      content: digest(bytes), media,
    })
    await writeFile(join(tmp, 'manifest.json'), meta, exclusive)
    const id = digest(meta)
    const { summary } = await openBackup(id, tmp)
    await rename(tmp, join(base, id))
    return summary
  } catch (e) {
    await rm(tmp, { recursive: true, force: true })
    throw e
  }
}

async function mergeMedia({ sums, media }: OpenBackup) {
  const dest = uploads(), missing = []
  for (const [name, sum] of Object.entries(sums)) {
    const path = join(dest, name)
    if (!lstatSync(path, { throwIfNoEntry: false })) missing.push(name)
    else if (await mediaDigest(path) !== sum)
      throw createError({ statusCode: 409, message: '存在同名但内容不同的媒体文件，已停止恢复。' })
  }
  await checkSpace(dest, missing.map(name => join(media, name)))
  for (const name of missing) {
    // 只链接新写好的临时副本，避免线上文件和备份共享 inode。
    const tmp = join(dest, `.restore-${randomUUID()}`)
    try {
      check(await mediaDigest(join(media, name), tmp) === sums[name])
      await link(tmp, join(dest, name))
    } finally { await rm(tmp, { force: true }) }
  }
}

function replaceRows(store: Store, data: Content) {
  const db = store.db
  db.exec('DELETE FROM scheduled; DELETE FROM history; DELETE FROM drafts')
  const draft = db.prepare('INSERT INTO drafts(id,slug,content) VALUES(?,?,?)')
  const history = db.prepare('INSERT INTO history(id,revision,content) VALUES(?,?,?)')
  const schedule = db.prepare('INSERT INTO scheduled(id,due,content,job_id) VALUES(?,?,?,?)')
  for (const d of data.drafts) draft.run(d.id, d.slug, JSON.stringify(d))
  for (const h of data.history) history.run(h.id, h.revision, JSON.stringify(h))
  for (const s of data.scheduled) schedule.run(s.content.id, s.due, JSON.stringify(s.content), randomUUID())
}

export async function restoreBackup(store: Store, id: string) {
  const target = await openBackup(id), { data } = target
  const db = store.db, previous = activeVersion()
  const generation = () => db.prepare('PRAGMA data_version').get()!.data_version
  const before = generation()
  const safety = await createBackup(store, target)
  await mergeMedia(target)

  // 新修订号让旧窗口的保存失效。只有原本和工作稿同版的线上文章与排程才同步更新。
  const current = new Map((await store.all()).map(d => [d.id, d.revision]))
  const live = new Map(data.published.articles.map(p => [p.id, p]))
  const pending = new Map(data.scheduled.map(s => [s.content.id, s.content]))
  for (const d of data.drafts) {
    const revision = Math.max(Date.now(), d.revision, current.get(d.id) ?? 0) + 1
    check(Number.isSafeInteger(revision))
    for (const p of [live.get(d.id), pending.get(d.id)]) if (p?.revision === d.revision) p.revision = revision
    d.revision = revision
  }
  // 使用当前主题全量重建，不能把备份中的未发布修改一并上线。
  const candidate = await stage(data.published, true)
  commitRelease(store, candidate, data.published, () => {
    check(generation() === before && activeVersion() === previous)
    replaceRows(store, data)
  }, true, safety.id)
  return { safety }
}
