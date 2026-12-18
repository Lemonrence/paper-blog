import { createHash, randomUUID } from 'node:crypto'
import { join, dirname, resolve } from 'node:path'
import {
  chmodSync,
  copyFileSync,
  linkSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  readdirSync,
} from 'node:fs'
import { loadTheme } from '../renderer/handlebars'
import { markdown, readerAssets } from '../renderer/markdown'
import { paths } from '../config'
import type { Snapshot, Published } from '../models'
import { activeVersion, switchVersion } from './switch'
import type { Summary, PageModel, Site, Theme } from '../../shared/page-model'

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const tagUrl = (tag: string) => `/tags/${digest(tag).slice(0, 16)}/`
const xml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
function summary(post: Published): Summary {
  return {
    title: post.title,
    pinned: post.pinned,
    cover: post.cover,
    category: post.category
      ? { name: post.category, url: '/categories/' + digest(post.category).slice(0, 16) + '/' }
      : undefined,
    url: `/posts/${post.slug}/`,
    description: post.description,
    date: new Date(post.publishedAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }),
    tags: post.tags.map((name) => ({ name, url: tagUrl(name) })),
  }
}

export async function renderArticle(article: Published, site: Site, theme: Theme, preview = false) {
  const info = summary(article),
    mediaPrefix = preview ? '/api/admin' : article.visibility === 'private' || article.visibility === 'password'
      ? `/posts/${article.slug}`
      : '',
    { contentHtml, toc, media, wordCount, readingMinutes } = await markdown(article.markdown, preview, mediaPrefix)
  if (info.cover) {
    if (!media.includes(info.cover.slice(7))) media.push(info.cover.slice(7))
    info.cover = mediaPrefix + info.cover
  }
  const html = theme.render({
    site,
    title: info.title,
    canonical: paths().origin + info.url,
    kind: 'post',
    posts: [],
    post: { ...info, contentHtml, toc, wordCount, readingMinutes },
  })
  return { html, media }
}
interface Manifest {
  version: string
  files: Record<string, { hash: string; media: string[] }>
}

// 每一版只把 public 交给 Nginx，发布清单留在上一级目录。
export async function stage(snapshot: Snapshot, full = false) {
  const { origin, data, theme: source } = paths(),
    { site } = snapshot
  const articles = snapshot.articles.filter((p) => !p.visibility || p.visibility === 'public')
  const ordered = (posts: Summary[]) => [...posts].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  const root = resolve(data, 'published'),
    version = randomUUID()
  const dest = join(root, 'versions', version),
    pub = join(dest, 'public')
  const oldDir = join(root, 'versions', activeVersion() || 'none')
  const manifest: Manifest = { version, files: {} }
  let previous: Manifest | undefined
  if (!full)
    try {
      previous = JSON.parse(readFileSync(join(oldDir, 'manifest.json'), 'utf8'))
    } catch {
      // 上一版清单不可用时，按全量发布处理。
    }
  const theme = loadTheme(source)
  const themeStamp = digest(
    readdirSync(source, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => [f.name, readFileSync(join(f.parentPath, f.name), 'base64')]),
  )
  const stamp = digest(['v4', origin, site, themeStamp])
  let rendered = 0
  const media = new Set<string>()
  function put(path: string, hash: string, body?: string, from?: string, refs: string[] = []) {
    const file = join(pub, path),
      old = join(oldDir, 'public', path)
    mkdirSync(dirname(file), { recursive: true })
    const last = previous?.files?.[path]
    if (last?.hash === hash && existsSync(old)) {
      try {
        linkSync(old, file)
      } catch {
        copyFileSync(old, file)
      }
      refs = last.media
    } else if (from) {
      copyFileSync(from, file)
      // 恢复出的原件保留 0600。只有公开副本需要允许另一个 UID 的 Nginx 读取。
      if (path.startsWith('media/') && process.platform !== 'win32') chmodSync(file, 0o644)
    } else if (body !== undefined) {
      writeFileSync(file, body)
      rendered++
    } else return false
    manifest.files[path] = { hash, media: refs }
    refs.forEach((m) => media.add(m))
    return true
  }
  const pages: string[] = []
  function page(path: string, model: Omit<PageModel, 'canonical' | 'site'>) {
    const props = { ...model, canonical: origin + path, site }
    const file = path.endsWith('/') ? path.slice(1) + 'index.html' : path.slice(1)
    const key = digest([stamp, props])
    if (!put(file, key)) put(file, key, theme.render(props))
    if (model.kind !== '404') pages.push(path)
  }
  try {
    for (const a of theme.assets) put('assets/' + a, themeStamp, undefined, join(source, a))
    if (existsSync('.reader'))
      for (const [url, file] of readerAssets()) {
        put(url.slice(1), createHash('sha256').update(readFileSync(file)).digest('hex'), undefined, file)
      }
    const posts = articles.map(summary)
    const categories = new Map<string, Summary[]>()
    const groups = new Map<string, Summary[]>()
    for (const [i, p] of articles.entries()) {
      const s = posts[i]!,
        file = s.url.slice(1) + 'index.html',
        key = digest([stamp, p])
      if (!put(file, key)) {
        const result = await renderArticle(p, site, theme)
        put(file, key, result.html, undefined, result.media)
      }
      pages.push(s.url)
      if (s.category) {
        const group = categories.get(s.category.name) ?? []
        group.push(s)
        categories.set(s.category.name, group)
      }
      for (const t of p.tags) {
        if (!groups.has(t)) groups.set(t, [])
        groups.get(t)!.push(s)
      }
    }
    for (const name of media) put('media/' + name, 'public-v2/' + name, undefined, join(data, 'uploads', name))
    function listing(base: string, list: Summary[], tag?: string, category = false) {
      const link = (n: number) => (n === 0 ? base : base + 'page/' + (n + 1) + '/')
      for (let i = 0; i < Math.max(1, list.length / 10); i++)
        page(link(i), {
          title: tag || site.title,
          kind: category ? 'category' : tag ? 'tag' : 'index',
          tag,
          posts: list.slice(i * 10, i * 10 + 10),
          previous: i ? link(i - 1) : undefined,
          next: (i + 1) * 10 < list.length ? link(i + 1) : undefined,
        })
    }
    listing('/', ordered(posts))
    for (const [name, list] of categories) listing(list[0]!.category!.url, ordered(list), name, true)
    for (const [tag, list] of groups) listing(tagUrl(tag), ordered(list), tag)
    page('/archive/', { title: '归档', kind: 'archive', posts })
    page('/404.html', { title: '未找到页面', kind: '404', posts: [] })
    const rss = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${xml(site.title)}</title><link>${xml(origin)}/</link><description>${xml(site.description)}</description>${posts
      .slice(0, 30)
      .map(
        (s, i) =>
          `<item><title>${xml(s.title)}</title><link>${xml(origin + s.url)}</link><guid>${xml(origin + s.url)}</guid><pubDate>${new Date(articles[i]!.publishedAt).toUTCString()}</pubDate><description>${xml(s.description)}</description></item>`,
      )
      .join('')}</channel></rss>`
    const sitemap = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map((url) => `<url><loc>${xml(origin + url)}</loc></url>`).join('')}</urlset>`
    put('feed.xml', digest(rss), rss)
    put('sitemap.xml', digest(sitemap), sitemap)
    writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest))
    return {
      version,
      rendered,
      activate() { switchVersion(version) },
      discard() {
        rmSync(dest, { recursive: true, force: true })
      },
    }
  } catch (e) {
    rmSync(dest, { recursive: true, force: true })
    throw e
  }
}

export function cleanOld(keep: string[]) {
  const root = join(paths().data, 'published', 'versions')
  for (const name of readdirSync(root))
    if (/^[a-f0-9-]{36}$/.test(name) && !keep.includes(name))
      rmSync(join(root, name), { recursive: true, force: true })
}
