import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { createError, getHeader, isError, setHeader, type H3Event } from 'h3'
import { ZodError } from 'zod'
import { requestOrigin } from './config'

export async function clientAddress(event: H3Event) {
  const peer = event.node.req.socket.remoteAddress?.replace(/^::ffff:/, '') || '127.0.0.1'
  const forwarded = getHeader(event, 'x-blog-client-ip')
  const proxy = process.env.BLOG_TRUSTED_PROXY
  if (!proxy || !forwarded || !isIP(forwarded)) return peer
  // Compose 重建容器后地址可能变化。只有直接对端匹配配置的反代才使用它写入的单个地址。
  if (isIP(proxy)) return proxy === peer ? forwarded : peer
  const addresses = await lookup(proxy, { all: true }).catch(() => [])
  return addresses.some(({ address }) => address === peer) ? forwarded : peer
}

export function adminHeaders(event: H3Event) {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'x-robots-tag', 'noindex')
}

export function checkOrigin(event: H3Event) {
  if (getHeader(event, 'origin') !== requestOrigin())
    throw createError({ statusCode: 403, message: '请从后台页面提交' })
}

export function bodyFormat(event: H3Event) {
  return getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase()
}

export function validBodySize(event: H3Event, max: number) {
  const size = Number(getHeader(event, 'content-length'))
  return Number.isSafeInteger(size) && size > 0 && size <= max
}

export function operationError(error: unknown, message: string): never {
  if (isError(error)) throw error
  if (error instanceof ZodError)
    throw createError({
      statusCode: 422,
      message: '请检查字段格式：' + error.issues.map((issue) => issue.path.join('.')).join(', '),
    })
  throw createError({ statusCode: 500, message })
}
