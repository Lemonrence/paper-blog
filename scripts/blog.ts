import { backup, DatabaseSync } from 'node:sqlite'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  lstatSync,
  renameSync,
  rmSync,
  createReadStream,
  copyFileSync,
} from 'node:fs'
import { connect, type Store } from '../server/database/schema'
import { paths } from '../server/config'
import { draftSchema, imageName } from '../server/models'
import { release, save } from '../server/services/articles'
import { upload, uploads } from '../server/services/media'
import { checkPublishedMedia } from '../server/services/backups'
import { activeVersion } from '../server/publisher/switch'

async function hashes(dir: string) {
  const map: Record<string, string> = {}
  for (const path of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    const f = join(dir, path),
      stat = lstatSync(f)
    if (stat.isSymbolicLink()) throw Error('不允许符号链接')
    if (stat.isFile() && path !== 'checksums.json') {
      const sum = createHash('sha256')
      for await (const chunk of createReadStream(f)) sum.update(chunk)
      map[path.replaceAll('\\', '/')] = sum.digest('hex')
    }
  }
  return JSON.stringify(map)
}

export async function backupSite(store: Store, output: string) {
  const { data, theme } = paths()
  if (existsSync(output)) throw Error('输出目录已存在')
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 })
  const tmp = mkdtempSync(join(dirname(output), '.pending-'))
  const generation = () => store.db.prepare('PRAGMA data_version').get()!.data_version
  try {
    const before = generation(),
      pointer = activeVersion()
    const source = uploads(),
      copied = join(tmp, 'uploads')
    const inventory = () =>
      readdirSync(source)
        .filter((name) => imageName.test(name))
        .sort()
    const media = inventory()
    const snapshot = store.current()
    await backup(store.db, join(tmp, 'blog.db'))
    if (pointer) {
      const copy = new DatabaseSync(join(tmp, 'blog.db'))
      try {
        copy.prepare("INSERT OR REPLACE INTO meta VALUES('current',?)").run(pointer)
      } finally {
        copy.close()
      }
    }
    if (existsSync(join(data, 'auth.db'))) {
      const auth = new DatabaseSync(join(data, 'auth.db'))
      try {
        await backup(auth, join(tmp, 'auth.db'))
      } finally {
        auth.close()
      }
    }
    cpSync(theme, join(tmp, 'theme'), { recursive: true })
    mkdirSync(copied)
    for (const name of media) {
      const file = join(source, name)
      if (!lstatSync(file).isFile()) throw Error('上传目录中存在无效的媒体文件')
      copyFileSync(file, join(copied, name))
    }
    checkPublishedMedia(snapshot, new Set(media))
    writeFileSync(join(tmp, 'checksums.json'), await hashes(tmp))
    // SQLite 在线备份只覆盖数据库。完成文件复制和校验后，再确认工作稿、发布指针和媒体清单都没有变化。
    if (generation() !== before || activeVersion() !== pointer || media.join() !== inventory().join())
      throw Error('备份期间内容已变更，请重新备份')
    if (existsSync(output)) throw Error('输出目录已存在')
    renameSync(tmp, output)
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true })
    throw error
  }
}

if (import.meta.main) {
  const [cmd, arg] = process.argv.slice(2),
    { data } = paths()
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const output = resolve(arg || join(cmd === 'backup' ? 'backups' : 'exports', stamp))
  if (cmd === 'restore') {
    if (!arg || existsSync(data)) throw Error('指定备份目录并将 BLOG_DATA 设为不存在的新目录')
    if ((await hashes(output)) !== readFileSync(join(output, 'checksums.json'), 'utf8'))
      throw Error('备份不完整')
    cpSync(output, data, { recursive: true, errorOnExist: true, force: false })
    process.env.BLOG_THEME = join(data, 'theme')
  }
  const store = connect()
  try {
    switch (cmd) {
      case 'restore':
      case 'rebuild': {
        const snapshot = store.current()
        if (cmd === 'restore') checkPublishedMedia(snapshot, new Set(readdirSync(uploads())))
        await release(store, snapshot, true)
        break
      }
      case 'backup':
        await backupSite(store, output)
        console.log(output)
        break
      case 'export': {
        if (existsSync(output)) throw Error('输出目录已存在')
        mkdirSync(output, { recursive: true, mode: 0o700 })
        mkdirSync(join(output, 'posts'))
        for (const row of await store.all()) {
          const folder = join(output, 'posts', row.slug)
          mkdirSync(folder)
          const { markdown, passwordHash: _hash, ...meta } = row
          writeFileSync(join(folder, 'index.md'), markdown)
          writeFileSync(join(folder, 'meta.json'), JSON.stringify(meta, null, 2))
        }
        writeFileSync(
          join(output, 'published.json'),
          JSON.stringify(store.current(), (key, value) => (key === 'passwordHash' ? undefined : value), 2),
        )
        cpSync(uploads(), join(output, 'media'), { recursive: true })
        writeFileSync(join(output, 'checksums.json'), await hashes(output))
        console.log(output)
        break
      }
      case 'import': {
        if (!arg) throw Error('指定导出目录')
        const media = join(output, 'media'),
          mapping = new Map<string, string>()
        if (existsSync(media))
          for (const file of readdirSync(media).filter((f) => imageName.test(f)))
            mapping.set('/media/' + file, (await upload(readFileSync(join(media, file)))).url)
        const posts = []
        const folder = join(output, 'posts')
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue
          const base = join(folder, entry.name)
          const meta = JSON.parse(readFileSync(join(base, 'meta.json'), 'utf8'))
          let markdown = readFileSync(join(base, 'index.md'), 'utf8')
          for (const [old, url] of mapping) markdown = markdown.replaceAll(old, url)
          posts.push(
            draftSchema.parse({
              ...meta,
              cover: mapping.get(meta.cover) || '',
              markdown,
              id: '',
              revision: 0,
            }),
          )
        }
        store.db.exec('BEGIN IMMEDIATE')
        try {
          for (const post of posts) await save(store, post)
          store.db.exec('COMMIT')
        } catch (e) {
          store.db.exec('ROLLBACK')
          throw e
        }
        console.log(`已导入 ${posts.length} 篇草稿`)
        break
      }
      default:
        throw Error(
          '用法：pnpm blog rebuild | backup [新目录] | restore 备份目录 | export [新目录] | import 导出目录',
        )
    }
  } finally {
    store.db.close()
  }
}
