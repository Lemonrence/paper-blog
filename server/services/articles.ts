import { hash } from '@node-rs/argon2'
import { z } from 'zod'
import { join } from 'node:path'
import { existsSync, lstatSync, unlinkSync } from 'node:fs'
import { uploads } from './media'
import { collectMediaReferences } from '../renderer/markdown'
import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import type { Store } from '../database/schema'
import { stage, cleanOld } from '../publisher'
import { imageName, draftSchema, actionSchema, siteSchema, type Draft, type Snapshot } from '../models'
import { activeVersion, commitRelease } from '../publisher/switch'

const fail = (message: string, statusCode = 400): never => {
  throw createError({ statusCode, message })
}

export function view(row: Draft, snap: Snapshot, store?: Store) {
  const published = snap.articles.find((a) => a.id === row.id)
  const { passwordHash, ...safe } = row
  const job = store?.db.prepare('SELECT due,job_id,last_error,next_retry_at FROM scheduled WHERE id=?').get(row.id)
  return {
    ...draftSchema.parse(row),
    ...safe,
    hasPassword: !!passwordHash,
    scheduledAt: job?.due ?? null,
    scheduleId: job?.job_id ?? null,
    scheduleError: job?.last_error ?? null,
    retryAt: job?.next_retry_at ?? null,
    locked: row.locked || !!published,
    liveRevision: published?.revision ?? null,
    publishedAt: published?.publishedAt ?? null,
  }
}

export function history(store: Store, id: string) {
  const { site } = store.current()
  return store.db
    .prepare('SELECT content FROM history WHERE id=? ORDER BY revision DESC')
    .all(id)
    .map((v) => view(JSON.parse(String(v.content)), { site, articles: [] }))
}

function snapshot(store: Store, old: Draft) {
  store.db
    .prepare('INSERT OR IGNORE INTO history VALUES(?,?,?)')
    .run(old.id, old.revision, JSON.stringify(old))
  store.db
    .prepare(
      'DELETE FROM history WHERE id=? AND revision NOT IN (SELECT revision FROM history WHERE id=? ORDER BY revision DESC LIMIT 50)',
    )
    .run(old.id, old.id)
}

function check(row: Draft | undefined, revision: number): asserts row is Draft {
  if (!row) return fail('文章不存在', 404)
  if (row.revision !== revision) fail('文章已在其他窗口修改，请保留当前输入并刷新', 409)
}

export async function save(store: Store, input: unknown) {
  const item = draftSchema.parse(input),
    snap = store.current(),
    old = item.id ? await store.get(item.id) : undefined
  if (item.id) check(old, item.revision)
  if (old?.trashed) fail('请先从回收站还原')
  const id = item.id || randomUUID(),
    slug = item.slug || old?.slug || id.slice(0, 12)
  const locked = !!old && view(old, snap).locked
  if (locked && old?.slug !== slug) fail('首次发布后不可修改固定链接')
  const row: Draft = {
    ...item,
    id,
    slug,
    updatedAt: new Date().toISOString(),
    revision: (old?.revision || 0) + 1,
    trashed: false,
    locked,
  }

  const password = z.object({ password: z.string().min(8).max(128).optional() }).parse(input).password
  if (row.visibility === 'password') row.passwordHash = password ? await hash(password) : old?.passwordHash
  if (
    old &&
    store.db.prepare('SELECT id FROM scheduled WHERE id=?').get(old.id) &&
    (slug !== old.slug || row.visibility !== (old.visibility ?? 'public') || password)
  )
    fail('请先取消定时发布，再修改链接、可见性或密码')
  // CLI 导入会在外层开启事务，保存单篇文章只能回滚自己的历史记录和工作稿。
  store.db.exec('SAVEPOINT writing')
  try {
    if (old) snapshot(store, old)
    await store.put(row)
    store.db.exec('RELEASE writing')
  } catch (e) {
    store.db.exec('ROLLBACK TO writing;RELEASE writing')
    if (String((e as Error).cause || e).includes('UNIQUE')) fail('该固定链接已被占用', 409)
    throw e
  }
  return view(row, snap, store)
}

export async function release(store: Store, snap: Snapshot, full = false, update = () => {}) {
  const old = activeVersion(),
    result = await stage(snap, full)
  commitRelease(store, result, snap, () => {
    if (activeVersion() !== old) fail('发布版本已变化，请刷新后重试', 409)
    update()
  })
  try {
    store.db.prepare('DELETE FROM releases WHERE version NOT IN (?,?)').run(result.version, old || '')
    cleanOld([result.version, old || ''])
  } catch {
    console.warn('旧版本清理延后')
  }
  return result.rendered
}

function ready(row: Draft) {
  if (row.trashed || !row.title || !row.markdown.trim()) fail('请还原文章并填写标题和正文')
  if (row.visibility === 'password' && !row.passwordHash) fail('请先设置文章访问密码')
}

function finish(store: Store, row: Draft, jobId: string | null) {
  const result = store.db.prepare("UPDATE drafts SET content=? WHERE id=? AND json_extract(content,'$.revision')=?")
    .run(JSON.stringify(row), row.id, row.revision)
  if (!result.changes) fail('工作稿已变化，请刷新', 409)
  cancel(store, row.id, jobId)
}

async function publish(store: Store, row: Draft, current: Draft, jobId: string | null) {
  ready(row)
  for (const name of collectMediaReferences(row)) {
    if (!lstatSync(join(uploads(), name), { throwIfNoEntry: false })?.isFile())
      fail('文章引用的媒体不存在，请补齐后重新发布', 422)
  }
  const snap = store.current(),
    publishedAt = view(row, snap).publishedAt || new Date().toISOString()
  snap.articles = snap.articles.filter((a) => a.id !== row.id)
  snap.articles.push({ ...row, locked: true, publishedAt })
  snap.articles.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
  await release(store, snap, false, () => finish(store, { ...current, locked: true }, jobId))
}

function cancel(store: Store, id: string, jobId: string | null) {
  if (jobId) {
    if (store.db.prepare('DELETE FROM scheduled WHERE id=? AND job_id=?').run(id, jobId).changes) return
  } else if (!store.db.prepare('SELECT 1 FROM scheduled WHERE id=?').get(id)) return
  fail('定时发布已变化，请刷新后重试', 409)
}
const delays = [30, 60, 300, 1800]
export async function publishDue(store: Store, now = new Date()) {
  for (const job of store.db
    .prepare(`SELECT id,content,job_id,failure_count FROM scheduled
      WHERE due<=? AND (failure_count=0 OR next_retry_at<=?) ORDER BY due`)
    .all(now.toISOString(), now.toISOString())) {
    const id = String(job.id),
      jobId = String(job.job_id),
      current = await store.get(id)
    if (!current || current.trashed) {
      cancel(store, id, jobId)
      continue
    }
    try {
      // 上线的是设定任务时的版本。锁定固定链接时仍要保留此后编辑的工作稿。
      const frozen: Draft = JSON.parse(String(job.content))
      if (frozen.id !== id || frozen.slug !== current.slug) throw Error('定时版本不一致')
      await publish(store, frozen, current, jobId)
    } catch {
      const delay = delays[Number(job.failure_count)]
      const retry = delay ? new Date(now.getTime() + delay * 1000).toISOString() : null
      const message = retry ? '发布失败，将自动重试' : '已暂停重试，请检查媒体和主题后重新设定'
      store.db.prepare(`UPDATE scheduled SET failure_count=failure_count+1,next_retry_at=?,last_error=?
        WHERE id=? AND job_id=?`).run(retry, message, id, jobId)
      console.error(message, id, jobId)
    }
  }
}

function removeMedia(store: Store, input: unknown) {
  const { url } = z.object({ url: z.string().startsWith('/media/') }).parse(input),
    name = url.slice(7)
  if (!imageName.test(name)) fail('无效媒体地址')
  const file = join(uploads(), name)
  if (!existsSync(file)) fail('文件不存在', 404)
  for (const table of ['drafts', 'history', 'scheduled']) {
    for (const row of store.db.prepare(`SELECT content FROM ${table}`).iterate()) {
      if (collectMediaReferences(JSON.parse(String(row.content))).includes(name))
        fail('工作稿、历史版本或定时任务仍在引用此文件', 409)
    }
  }
  if (store.current().articles.some(post => collectMediaReferences(post).includes(name)))
    fail('已发布文章仍在引用此文件', 409)
  unlinkSync(file)
  return { ok: true }
}

export async function action(store: Store, op: string, input: unknown) {
  const snap = store.current()
  if (op === 'remove-media') return removeMedia(store, input)
  if (op === 'rebuild' || op === 'site') {
    if (op === 'site') snap.site = siteSchema.parse(input)
    await release(store, snap, true)
    return { ok: true }
  }
  const { id, revision, scheduleId } = actionSchema.parse(input),
    row = await store.get(id)
  check(row, revision)
  const prev = view(row, snap, store)
  if (['schedule', 'cancel', 'publish', 'withdraw', 'trash'].includes(op) && scheduleId !== prev.scheduleId)
    fail('定时发布已变化，请刷新后重试', 409)
  row.locked = prev.locked
  if (op === 'rollback') {
    if (row.trashed) fail('请先还原文章')
    const { target } = z.object({ target: z.number().int().positive() }).parse(input)
    const old = store.db.prepare('SELECT content FROM history WHERE id=? AND revision=?').get(id, target)
    if (!old) return fail('此版本已过期', 404)
    const item: Draft = JSON.parse(String(old.content))
    return save(store, { ...item, id, slug: row.slug, revision, visibility: row.visibility })
  }
  if (op === 'schedule') {
    ready(row)
    const { due } = z.object({ due: z.iso.datetime({ offset: true }) }).parse(input)
    if (Date.parse(due) <= Date.now()) fail('定时发布时间应晚于当前时间')
    const time = new Date(due).toISOString()
    // 调整排程不改变文章修订号，即便时间相同也要区分两次设定。
    const job = randomUUID()
    const changed = scheduleId
      ? store.db.prepare(`UPDATE scheduled SET due=?,content=?,job_id=?,failure_count=0,next_retry_at=NULL,last_error=NULL
          WHERE id=? AND job_id=?`).run(time, JSON.stringify(row), job, id, scheduleId)
      : store.db.prepare('INSERT OR IGNORE INTO scheduled(id,due,content,job_id) VALUES(?,?,?,?)')
          .run(id, time, JSON.stringify(row), job)
    if (!changed.changes) fail('定时发布已变化，请刷新后重试', 409)
  } else if (op === 'cancel') cancel(store, id, scheduleId)
  else if (op === 'purge') {
    if (!row.trashed || prev.publishedAt) fail('只能彻底删除回收站中的文章')
    store.db.exec('BEGIN IMMEDIATE')
    try {
      cancel(store, id, scheduleId)
      store.db.prepare('DELETE FROM history WHERE id=?').run(id)
      store.db.prepare('DELETE FROM drafts WHERE id=?').run(id)
      store.db.exec('COMMIT')
    } catch (e) {
      store.db.exec('ROLLBACK')
      throw e
    }
    return { ok: true }
  } else if (op === 'publish') {
    await publish(store, row, row, scheduleId)
    row.locked = true
  } else if (['withdraw', 'restore', 'trash'].includes(op)) {
    if ((op === 'restore') !== row.trashed) fail('文章状态已变化，请刷新')
    row.trashed = op === 'trash'
    row.revision++
    const update = () => {
      cancel(store, id, scheduleId)
      store.db.prepare('UPDATE drafts SET content=? WHERE id=?').run(JSON.stringify(row), id)
    }
    if (prev.publishedAt) {
      snap.articles = snap.articles.filter((a) => a.id !== id)
      await release(store, snap, false, update)
    } else {
      store.db.exec('BEGIN IMMEDIATE')
      try {
        update()
        store.db.exec('COMMIT')
      } catch (error) {
        if (store.db.isTransaction) store.db.exec('ROLLBACK')
        throw error
      }
    }
  } else fail('未知操作', 404)
  return view(row, store.current(), store)
}
