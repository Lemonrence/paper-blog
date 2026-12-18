import { readerAssets } from '../renderer/markdown'
import { restricted } from '../services/restricted'
import { sendMedia } from '../services/stream'
import { defineEventHandler, setHeader, getRequestURL, sendRedirect, setResponseStatus } from 'h3'
import { join, extname } from 'node:path'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { activeVersion } from '../publisher/switch'
import { paths } from '../config'
import { loadTheme } from '../renderer/handlebars'
const types: Record<string, string> = {
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mjs': 'text/javascript',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.xml': 'application/xml',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
}
export default defineEventHandler(async (event) => {
  const path = getRequestURL(event).pathname
  const post = path.match(/^\/posts\/([a-z0-9-]+)\/(?:media\/([a-f0-9.-]+))?$/)
  if (!['GET', 'HEAD'].includes(event.method)) return
  if (
    path !== '/' &&
    !/^\/(?:assets|posts|categories|page|tags|archive|media)(?:\/|$)|^\/(?:feed\.xml|sitemap\.xml|404\.html)$/.test(
      path,
    )
  )
    return
  const version = activeVersion(),
    { data, theme } = paths()
  const rel = path.slice(1) + (path.endsWith('/') ? 'index.html' : '')
  if (!/^[a-zA-Z0-9_.\/-]+$/.test(rel) || rel.includes('..')) {
    setResponseStatus(event, 404)
    return 'Not found'
  }
  if (!version && path === '/') return sendRedirect(event, '/admin')
  const root = join(data, 'published', 'versions', version || 'none', 'public')
  let file = join(root, rel)
  if (!version && rel.startsWith('assets/') && loadTheme(theme).assets.includes(rel.slice(7)))
    file = join(theme, rel.slice(7))
  if (!existsSync(file) && rel.startsWith('assets/reader/'))
    file = existsSync('.reader') ? (readerAssets().get(path) ?? file) : file
  if (existsSync(file) && statSync(file).isDirectory()) return sendRedirect(event, path + '/')
  if (post && !existsSync(file) && version) {
    const result = await restricted(event, post[1]!, post[2])
    if (result !== undefined || event.handled) return result
  }
  if (rel.startsWith('media/') && existsSync(file)) return sendMedia(event, rel.slice(6), join(root, 'media'))
  if (!existsSync(file)) {
    setResponseStatus(event, 404)
    file = join(root, '404.html')
    if (!existsSync(file)) return 'Not found'
  }
  setHeader(event, 'Content-Type', types[extname(file)] || 'application/octet-stream')
  setHeader(event, 'Cache-Control', 'no-cache')
  return readFileSync(file)
})
