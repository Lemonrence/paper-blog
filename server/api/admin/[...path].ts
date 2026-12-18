import {
  defineEventHandler,
  createError,
  getRouterParam,
  setHeader,
  readBody,
} from 'h3'
import { sendMedia } from '../../services/stream'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { requireAdmin } from '../../auth'
import { adminStore, serial } from '../../database/schema'
import { action, save, view, history } from '../../services/articles'
import { adminHeaders, bodyFormat, checkOrigin, operationError, validBodySize } from '../../http'
import { listMedia, receiveUpload, uploads } from '../../services/media'
import { paths } from '../../config'
import { loadTheme } from '../../renderer/handlebars'
import { imageName } from '../../models'
import { renderArticle } from '../../publisher'

export default defineEventHandler(async (event) => {
  adminHeaders(event)
  await requireAdmin(event)
  const [op = '', param = ''] = getRouterParam(event, 'path')!.split('/')
  const store = adminStore()
  if (event.method === 'GET') {
    const snap = store.current()
    if (op === 'history') return history(store, param)
    if (op === 'state')
      return {
        site: snap.site,
        posts: (await store.all())
          .map((r) => view(r, snap, store))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        media: listMedia(),
      }
    if (op === 'media' && imageName.test(param) && existsSync(join(uploads(), param))) {
      return sendMedia(event, param)
    }
    if (op === 'preview') {
      const draft = await store.get(param)
      if (draft) {
        const post = { ...draft, publishedAt: view(draft, snap).publishedAt || new Date().toISOString() }
        setHeader(event, 'content-type', 'text/html;charset=utf-8')
        setHeader(event, 'content-security-policy', "frame-ancestors 'self'; base-uri 'none'; object-src 'none'; form-action 'none'")
        return (await renderArticle(post, snap.site, loadTheme(paths().theme), true)).html
      }
    }
    throw createError({ statusCode: 404, message: '找不到资源' })
  }
  if (event.method !== 'POST') throw createError({ statusCode: 403, message: '请从后台页面提交' })
  checkOrigin(event)
  if (op === 'media') return receiveUpload(event)
  if (bodyFormat(event) !== 'application/json')
    throw createError({ statusCode: 415, message: '请使用 JSON 提交' })
  if (!validBodySize(event, 5 * 1024 * 1024)) throw createError({ statusCode: 413, message: '请检查提交内容大小' })
  const body = await readBody(event)
  try {
    return await serial(async () => (op === 'save' ? save(store, body) : action(store, op, body)))
  } catch (e) {
    operationError(e, '操作失败，请检查图片、模板和存储空间后重试')
  }
})
