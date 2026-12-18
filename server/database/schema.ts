import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import { eq } from 'drizzle-orm'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { paths } from '../config'
import { initialSite, type Snapshot, type Draft } from '../models'
import { activeVersion, recoverSwitch } from '../publisher/switch'

// 仅串行化当前进程的写入。失败交给调用方处理，后续操作仍能继续。
let last = Promise.resolve()
export function serial<T>(fn: () => Promise<T>) {
  const op = last.then(fn)
  last = op.then(() => {}, () => {})
  return op
}

const drafts = sqliteTable('drafts', {
  id: text().primaryKey(),
  slug: text().unique().notNull(),
  content: text({ mode: 'json' }).$type<Draft>().notNull(),
})
export function connect() {
  const { data } = paths()
  mkdirSync(data, { recursive: true })
  const db = new DatabaseSync(join(data, 'blog.db'))
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL')
    const version = () => Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (version() > 3) throw Error('数据版本较新，请更新应用')
    if (version() < 3) {
      db.exec('BEGIN IMMEDIATE')
      // 等待写锁期间，其他连接可能已经完成迁移。
      for (let v = version() + 1; v <= 3; v++) db.exec(readFileSync(`migrations/00${v}.sql`, 'utf8'))
      db.exec('COMMIT')
    }
    recoverSwitch(db)
  } catch (error) {
    db.close()
    throw error
  }
  const orm = drizzle(async (sql, params, method) => {
    const s = db.prepare(sql)
    if (method === 'run') {
      s.run(...params)
      return { rows: [] }
    }
    s.setReturnArrays(true)
    return { rows: s.all(...params) }
  })
  function current(): Snapshot {
    if (!db.isTransaction) recoverSwitch(db)
    const pointer = activeVersion()
    const version = pointer || db.prepare("SELECT value FROM meta WHERE key='current'").get()?.value
    if (!version) return { site: initialSite, articles: [] }
    const row = db.prepare('SELECT snapshot FROM releases WHERE version=?').get(version)
    if (!row) throw Error('未找到对应的发布记录，请恢复匹配的数据库')
    return JSON.parse(String(row.snapshot))
  }
  return {
    db,
    current,
    readEpoch() {
      return String(db.prepare("SELECT value FROM meta WHERE key='read_epoch'").get()?.value ?? '')
    },
    async all() {
      return (await orm.select().from(drafts)).map((r) => r.content)
    },
    async get(id: string) {
      return (await orm.select().from(drafts).where(eq(drafts.id, id)))[0]?.content
    },
    put(post: Draft) {
      return orm
        .insert(drafts)
        .values({ id: post.id, slug: post.slug, content: post })
        .onConflictDoUpdate({ target: drafts.id, set: { slug: post.slug, content: post } })
        .run()
    },
  }
}
export type Store = ReturnType<typeof connect>

export async function withStore<T>(fn: (store: Store) => T | Promise<T>): Promise<T> {
  const store = connect()
  try {
    return await fn(store)
  } finally {
    store.db.close()
  }
}

let sharedStore: Store | undefined
export function adminStore() {
  return sharedStore ??= connect()
}

export function closeAdminStore() {
  sharedStore?.db.close()
  sharedStore = undefined
}
