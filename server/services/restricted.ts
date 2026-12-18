import { randomUUID, createHash } from 'node:crypto'
import { verify } from '@node-rs/argon2'
import {
  createError,
  getHeader,
  getCookie,
  setCookie,
  readBody,
  setResponseStatus,
  setHeader,
  sendRedirect,
  type H3Event,
} from 'h3'
import { requireAdmin } from '../auth'
import { withStore } from '../database/schema'
import { renderArticle } from '../publisher'
import { loadTheme } from '../renderer/handlebars'
import { collectMediaReferences } from '../renderer/markdown'
import { paths, requestOrigin } from '../config'
import { imageName } from '../models'
import { clientAddress, bodyFormat, validBodySize } from '../http'
import { sendMedia } from './stream'

const grants = new Map<string, { key: string; until: number }>()
const attempts = new Map<string, { count: number; until: number }>()
const references = new Map<string, Set<string>>()
let nextSweep = 0
let epoch: string | undefined

function remember<T>(map: Map<string, T>, key: string, value: T, limit: number) {
  if (!map.has(key) && map.size >= limit) map.delete(map.keys().next().value!)
  map.set(key, value)
}

function expire(now: number, currentEpoch: string) {
  if (epoch !== currentEpoch) {
    epoch = currentEpoch
    grants.clear()
    attempts.clear()
    references.clear()
  }
  if (now < nextSweep) return
  nextSweep = now + 60000
  for (const [id, value] of grants) if (value.until <= now) grants.delete(id)
  for (const [id, value] of attempts) if (value.until <= now) attempts.delete(id)
}

function countAttempt(key: string, now: number, limit: number) {
  let current = attempts.get(key)
  if (!current || current.until <= now) {
    current = { count: 0, until: now + 60000 }
    remember(attempts, key, current, 4096)
  }
  if (current.count >= limit) throw createError({ statusCode: 429, message: '请稍后再试' })
  current.count++
  return current
}

function unlock(slug: string, error = false) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>受保护的文章</title><script>(function(){try{var s=localStorage.getItem('limerence-theme');var e=(s==='light'||s==='dark')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');if(s==='light'||s==='dark')document.documentElement.setAttribute('data-theme',s);document.documentElement.setAttribute('data-effective-theme',e);document.documentElement.classList.toggle('dark',e==='dark');}catch(_e){}})()</script><link rel="stylesheet" href="/assets/tokens.css"><link rel="stylesheet" href="/assets/style.css"></head><body><main class="unlock-page"><h1>受保护的文章</h1><form method="post" action="/api/reader/${slug}"><label>文章密码 <input name="password" type="password" required maxlength="128" autocomplete="off"></label> <button type="submit">阅读文章</button></form>${error ? '<p role="alert">文章密码不正确。</p>' : ''}<a href="/">返回首页</a></main></body></html>`
}

export async function restricted(event: H3Event, slug: string, file?: string) {
  const { snap, currentEpoch } = await withStore(store => ({ snap: store.current(), currentEpoch: store.readEpoch() }))
  const post = snap.articles.find((p) => p.slug === slug)
  if (!post || !['private', 'password'].includes(post.visibility)) return
  const now = Date.now()
  expire(now, currentEpoch)
  // 恢复可能带回同一密码和发布时间，因此还要绑定数据库中的恢复代次。
  const key = createHash('sha256')
    .update(JSON.stringify([currentEpoch, post.id, post.revision, post.passwordHash, post.publishedAt]))
    .digest('hex')
  const base = `/posts/${slug}/`
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'x-robots-tag', 'noindex')
  setHeader(event, 'referrer-policy', 'same-origin')
  setHeader(event, 'content-type', 'text/html;charset=utf-8')
  if (post.visibility === 'private') await requireAdmin(event)
  else {
    const cookie = 'blog-read'
    const grant = grants.get(getCookie(event, cookie) || '')
    if (event.method === 'POST' && !file) {
      if (getHeader(event, 'origin') !== requestOrigin() ||
        bodyFormat(event) !== 'application/x-www-form-urlencoded' ||
        !validBodySize(event, 2048))
        throw createError({ statusCode: 400 })
      const reader = key + ':' + await clientAddress(event)
      countAttempt(reader, now, 10)
      const total = countAttempt(key, now, 60)
      const body = await readBody(event)
      if (
        !post.passwordHash ||
        typeof body?.password !== 'string' ||
        body.password.length > 128 ||
        !(await verify(post.passwordHash, body.password))
      ) {
        setResponseStatus(event, 403)
        return unlock(slug, true)
      }
      attempts.delete(reader)
      total.count--
      const token = randomUUID()
      remember(grants, token, { key, until: now + 3600000 }, 4096)
      setCookie(event, cookie, token, {
        path: base,
        httpOnly: true,
        sameSite: 'lax',
        secure: requestOrigin().startsWith('https:'),
        maxAge: 3600,
      })
      return sendRedirect(event, base, 303)
    }
    if (grant?.key !== key || grant.until <= now) {
      if (file) throw createError({ statusCode: 403 })
      return unlock(slug)
    }
  }
  if (file) {
    if (!imageName.test(file)) throw createError({ statusCode: 404 })
    // 同一次播放的多个 Range 请求共用引用集合，授权仍须逐次检查。
    let media = references.get(key)
    if (!media) {
      media = new Set(collectMediaReferences(post))
      remember(references, key, media, 32)
    }
    if (!media.has(file)) throw createError({ statusCode: 404 })
    return sendMedia(event, file)
  }
  return (await renderArticle(post, snap.site, loadTheme(paths().theme))).html
}
