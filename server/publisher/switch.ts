import { randomUUID } from 'node:crypto'
import {
  closeSync, existsSync, fsyncSync, openSync, readFileSync, readlinkSync, renameSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { paths } from '../config'
import type { Snapshot } from '../models'

interface Candidate {
  version: string
  activate(): void
  discard(): void
}

export function activeVersion() {
  const dir = resolve(paths().data, 'published')
  try {
    if (process.platform === 'win32') return readFileSync(join(dir, 'current.txt'), 'utf8').trim()
    return relative(dir, resolve(dir, readlinkSync(join(dir, 'current'))))
      .replace(/\\/g, '/')
      .split('/')[1]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

// Windows 无法原子替换目录联接，预览服务改读指针文件。Linux 用相对软链接跨容器挂载。
export function switchVersion(version?: string) {
  const root = resolve(paths().data, 'published')
  const windows = process.platform === 'win32'
  const pointer = join(root, windows ? 'current.txt' : 'current')
  if (!version) return unlinkSync(pointer)
  const tmp = join(root, randomUUID() + '.next')
  try {
    if (windows) writeFileSync(tmp, version, { flag: 'wx', flush: true })
    else symlinkSync(join('versions', version, 'public'), tmp, 'dir')
    renameSync(tmp, pointer)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

const intent = z.object({
  previous: z.uuid().optional(),
  version: z.uuid(),
  restore: z.boolean(),
  safety: z.string().optional(),
})
const marker = () => join(paths().data, 'published', '.switch.json')

function syncDirectory(file: string) {
  if (process.platform === 'win32') return
  const fd = openSync(dirname(file), 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

// SQLite 的写锁覆盖指针切换。其他连接拿到锁后，才能根据已提交的版本判断中断发生在哪一步。
export function recoverSwitch(db: DatabaseSync) {
  const file = marker()
  if (!existsSync(file)) return
  db.exec('BEGIN IMMEDIATE')
  try {
    if (existsSync(file)) {
      const { previous, version } = intent.parse(JSON.parse(readFileSync(file, 'utf8')))
      const committed = db.prepare("SELECT value FROM meta WHERE key='current'").get()?.value
      const target = committed === version ? version : previous
      const pointer = activeVersion()
      if (pointer && pointer !== version && pointer !== previous)
        throw Error('发布指针已被其他操作修改，需先核对发布记录')
      if (target && (!db.prepare('SELECT 1 FROM releases WHERE version=?').get(target) ||
          !existsSync(join(paths().data, 'published', 'versions', target, 'public', 'index.html'))))
        throw Error('待恢复的发布版本不完整，请检查静态卷和数据库')
      if (pointer !== target) switchVersion(target)
      if (activeVersion() !== target) throw Error('未能恢复发布指针')
      syncDirectory(file)
      unlinkSync(file)
      syncDirectory(file)
    }
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

// 写锁内只做同步切换。工作稿、排程与版本号一同提交，进程退出后以 SQLite 的提交结果为准。
export function commitRelease(
  { db }: { db: DatabaseSync },
  candidate: Candidate,
  snap: Snapshot,
  update: () => void,
  restore = false,
  safety?: string,
) {
  const file = marker()
  const version = candidate.version
  const tmp = file + '.' + version
  try {
    recoverSwitch(db)
    db.exec('BEGIN IMMEDIATE')
    const previous = activeVersion()
    if (existsSync(file)) throw Error('上一次发布尚未完成')
    db.prepare('INSERT INTO releases(version,snapshot) VALUES(?,?)').run(version, JSON.stringify(snap))
    update()
    if (restore) db.prepare("INSERT OR REPLACE INTO meta VALUES('read_epoch',?)").run(version)
    db.prepare("INSERT OR REPLACE INTO meta VALUES('current',?)").run(version)
    writeFileSync(tmp, JSON.stringify({ previous, version, restore, safety }), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(tmp, file)
    syncDirectory(file)
    candidate.activate()
    if (activeVersion() !== version) throw Error('发布版本切换失败')
    syncDirectory(file)
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    if (existsSync(tmp)) unlinkSync(tmp)
    recoverSwitch(db)
    if (activeVersion() !== version) candidate.discard()
    throw error
  }
  // 提交后留下的记录可在下次打开数据库时清理，不能把已生效的发布报告为失败。
  try { recoverSwitch(db) } catch (error) { console.warn('发布记录清理延后', version, error) }
}
