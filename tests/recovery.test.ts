import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { connect, type Store } from '../server/database/schema'
import { activeVersion } from '../server/publisher/switch'
import { action, save, publishDue, view } from '../server/services/articles'
import { createBackup, listBackups, restoreBackup } from '../server/services/backups'
import { uploads } from '../server/services/media'
import { draftSchema } from '../server/models'

let dir: string, store: Store
const sample = { title: '发布测试', slug: 'coast', markdown: '旧版' }
const due = '2099-01-01T00:00:00.000Z'
const job = () => store.db.prepare('SELECT * FROM scheduled').get()
const meta = () => store.db.prepare("SELECT value FROM meta WHERE key='current'").get()?.value
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paper-switch-'))
  vi.stubEnv('BLOG_DATA', dir)
  vi.stubEnv('BLOG_THEME', 'themes/default')
  store = connect()
})
afterEach(() => {
  if (store.db.isOpen) store.db.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

// 子进程在 SQLite 提交前后直接退出，确保测试不会经过正常异常补偿路径。
function interrupt(kind: 'restore' | 'publish' | 'withdraw', input: unknown, point: 'before' | 'after') {
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import { connect } from './server/database/schema.ts'
    import { action } from './server/services/articles.ts'
    import { restoreBackup } from './server/services/backups.ts'
    import { activeVersion } from './server/publisher/switch.ts'
    const store = connect()
    const old = activeVersion(), exec = store.db.exec.bind(store.db)
    store.db.exec = sql => {
      if (sql === 'COMMIT' && activeVersion() !== old) {
        if (process.env.POINT === 'after') exec(sql)
        process.exit(71)
      }
      return exec(sql)
    }
    const input = JSON.parse(process.env.INPUT)
    if (process.env.KIND === 'restore') await restoreBackup(store, input)
    else await action(store, process.env.KIND, input)
  `], { encoding: 'utf8', env: { ...process.env, KIND: kind, POINT: point, INPUT: JSON.stringify(input) } })
  expect(child.status, child.stderr).toBe(71)
  expect(existsSync(join(dir, 'published', '.switch.json'))).toBe(true)
  store.db.close()
  store = connect()
  expect(existsSync(join(dir, 'published', '.switch.json'))).toBe(false)
  expect(activeVersion()).toBe(meta())
}

test.each(['before', 'after'] as const)('在线恢复中断后按 SQLite 提交结果恢复，安全快照仍可使用（%s）', async point => {
  const article = await save(store, sample)
  await action(store, 'publish', article)
  const backup = await createBackup(store)
  const trash = await action(store, 'trash', article)
  await action(store, 'purge', trash)
  const previous = activeVersion()
  interrupt('restore', backup.id, point)
  expect(activeVersion() === previous).toBe(point === 'before')
  expect((await store.all()).length).toBe(point === 'before' ? 0 : 1)
  expect(store.current().articles).toHaveLength(point === 'before' ? 0 : 1)
  const safety = listBackups().items.find(item => item.kind === 'before-restore')!
  await restoreBackup(store, safety.id)
  expect(store.current().articles).toHaveLength(0)
  expect(await store.all()).toHaveLength(0)
}, 30000)

test.each(['publish', 'withdraw'] as const)('%s 提交后退出，旧任务不能再次发布', async op => {
  const first = await save(store, sample)
  await action(store, 'publish', first)
  await action(store, 'schedule', { ...first, due })
  const next = await save(store, { ...first, markdown: '新版' })
  interrupt(op, next, 'after')
  expect(job()).toBeUndefined()
  await publishDue(store, new Date(due))
  expect(store.current().articles[0]?.markdown).toBe(op === 'publish' ? '新版' : undefined)
  expect((await store.get(first.id))?.revision).toBe(op === 'publish' ? 2 : 3)
}, 30000)

test('草稿写入失败时既不切换静态版本也不取消任务', async () => {
  const first = await save(store, sample)
  await action(store, 'publish', first)
  const previous = activeVersion()
  await action(store, 'schedule', { ...first, due })
  const next = await save(store, { ...first, markdown: '新版' })
  store.db.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON drafts BEGIN SELECT RAISE(ABORT, 'write failed'); END")
  await expect(action(store, 'publish', next)).rejects.toThrow('write failed')
  expect(activeVersion()).toBe(previous)
  expect(meta()).toBe(previous)
  expect(job()).toBeDefined()
  expect(store.current().articles[0]?.markdown).toBe('旧版')
})

test('旧窗口不能取消、替换另一窗口刚设定的任务', async () => {
  const first = await save(store, sample)
  const a = await action(store, 'schedule', { ...first, due })
  const b = await action(store, 'schedule', { ...a, due })
  for (const op of ['cancel', 'schedule', 'publish', 'trash']) {
    await expect(action(store, op, { ...a, due })).rejects.toMatchObject({ statusCode: 409 })
  }
  expect(job()?.job_id).toBe((b as { scheduleId: string }).scheduleId)
  await action(store, 'cancel', b)
  expect(job()).toBeUndefined()
})

test('连续失败按时间退避，暂停后可以重新设定；其他到期文章照常发布', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const bad = await save(store, { ...sample, cover: '/media/00000000-0000-0000-0000-000000000000.webp' })
  const good = await save(store, { ...sample, slug: 'second' })
  const scheduled = await action(store, 'schedule', { ...bad, due })
  await action(store, 'schedule', { ...good, due })
  let now = Date.parse(due)
  for (const delay of [30, 60, 300, 1800, 0]) {
    await publishDue(store, new Date(now))
    const retry = job()!
    expect(retry.next_retry_at).toBe(delay ? new Date(now + delay * 1000).toISOString() : null)
    await publishDue(store, new Date(now + 1000))
    expect(job()!.failure_count).toBe(retry.failure_count)
    now += delay * 1000
  }
  expect(error).toHaveBeenCalledTimes(5)
  expect(store.current().articles[0]?.slug).toBe('second')
  expect(view((await store.get(bad.id))!, store.current(), store).scheduleError).toContain('暂停')
  await action(store, 'schedule', { ...scheduled, due })
  expect(job()?.failure_count).toBe(0)
  expect(job()?.last_error).toBeNull()
})

test('升级旧定时表后原任务获得独立编号且可正常执行', async () => {
  store.db.close()
  const legacy = join(dir, 'old')
  vi.stubEnv('BLOG_DATA', legacy)
  mkdirSync(legacy)
  const db = new DatabaseSync(join(legacy, 'blog.db'))
  db.exec(readFileSync('migrations/001.sql', 'utf8') + readFileSync('migrations/002.sql', 'utf8'))
  const id = crypto.randomUUID()
  const content = JSON.stringify({ ...draftSchema.parse({ ...sample, id, revision: 1 }), updatedAt: new Date().toISOString(), locked: false, trashed: false })
  db.prepare('INSERT INTO drafts VALUES(?,?,?)').run(id, sample.slug, content)
  db.prepare('INSERT INTO scheduled VALUES(?,?,?)').run(id, due, content)
  db.close()
  store = connect()
  expect(job()?.job_id).toBeTruthy()
  await publishDue(store, new Date(due))
  expect(job()).toBeUndefined()
  expect(store.current().articles[0]?.id).toBe(id)
})

test('媒体删除只认渲染引用，引用不存在的媒体时不能发布私密稿', async () => {
  const name = crypto.randomUUID() + '.webp', url = '/media/' + name
  writeFileSync(join(uploads(), name), 'test')
  await save(store, { ...sample, markdown: '文件名示例 `' + name + '`' })
  await action(store, 'remove-media', { url })
  const draft = await save(store, { ...sample, slug: 'private', markdown: '![](' + url + '?v=2)', visibility: 'private' })
  await expect(action(store, 'publish', draft)).rejects.toMatchObject({ statusCode: 422 })
  writeFileSync(join(uploads(), name), 'test')
  await expect(action(store, 'remove-media', { url })).rejects.toMatchObject({ statusCode: 409 })
  await action(store, 'publish', draft)
  expect(store.current().articles[0]?.slug).toBe('private')
})
