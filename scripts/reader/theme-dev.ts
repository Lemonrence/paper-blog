import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import Handlebars from 'handlebars'
import { loadTheme } from '../../server/renderer/handlebars'
import { fixture, origin, posts } from './theme-fixtures'

const dir = fileURLToPath(new URL('../../themes/default/', import.meta.url))
const types: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
}
const xml = Handlebars.escapeExpression
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${xml(fixture('/').site.title)}</title><link>${origin}/</link>
<description>本地主题预览</description>${posts
  .map(
    (item) => `<item><title>${xml(item.title)}</title>
<link>${origin}${xml(item.url)}</link><description>${xml(item.description)}</description></item>`,
  )
  .join('')}
</channel></rss>`

const vite = await createServer({
  root: dir,
  configFile: false,
  envFile: false,
  publicDir: false,
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { host: '127.0.0.1', port: 5317, strictPort: true },
  plugins: [
    {
      name: 'local-theme',
      handleHotUpdate({ server }) {
        server.ws.send({ type: 'full-reload', path: '*' })
        return []
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = new URL(req.url || '/', origin).pathname
          // Windows 下 Vite 的热更新客户端通过 /@fs/ 绝对路径加载 env.mjs。
          if (
            path.startsWith('/@vite/') ||
            (path.startsWith('/@fs/') && path.endsWith('/vite/dist/client/env.mjs'))
          ) {
            return next()
          }
          res.setHeader('Cache-Control', 'no-store')
          if (path === '/shore.svg') {
            res.setHeader('Content-Type', 'image/svg+xml')
            return res.end(readFileSync(new URL('./theme-shore.svg', import.meta.url)))
          }
          if (path === '/feed.xml') {
            res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8')
            return res.end(feed)
          }
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          if (path === '/player/') {
            return res.end(
              '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>播放示例</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#21211f;color:#faf9f5">本地播放器示例，未连接外部网站。</body></html>',
            )
          }
          const theme = loadTheme(dir)
          if (path.startsWith('/assets/')) {
            const asset = path.slice('/assets/'.length)
            if (!theme.assets.includes(asset)) {
              res.statusCode = 404
              return res.end()
            }
            res.setHeader('Content-Type', types[extname(asset)] || 'application/octet-stream')
            return res.end(readFileSync(join(dir, asset)))
          }
          const page = fixture(path)
          if (page.kind === '404') res.statusCode = 404
          const html = theme.render(page)
          res.end(html.replace('</head>', '<script type="module" src="/@vite/client"></script></head>'))
        })
      },
    },
  ],
})
await vite.listen()
vite.printUrls()
