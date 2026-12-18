import { betterAuth } from 'better-auth'
import { createError, toWebRequest, type H3Event } from 'h3'
import { clientAddress } from '../http'
import { ADMIN_ID, IP_HEADER, openAuthDatabase } from './database'

async function initializeAuth() {
  const { options } = await openAuthDatabase()
  return betterAuth({ ...options, disabledPaths: ['/sign-up/email'] })
}

// 首批请求共用一次 Better Auth 迁移。初始化失败时释放占位，后续请求可以重试。
let instance: ReturnType<typeof initializeAuth> | undefined
function getAuth() {
  return (instance ??= initializeAuth().catch(error => {
    instance = undefined
    throw error
  }))
}

export async function handleAuth(event: H3Event) {
  const auth = await getAuth()
  const request = toWebRequest(event)
  const headers = new Headers(request.headers)
  headers.set(IP_HEADER, await clientAddress(event))
  const response = await auth.handler(new Request(request, { headers }))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export async function requireAdmin(event: H3Event) {
  const auth = await getAuth()
  const session = await auth.api.getSession({
    headers: event.headers,
    query: { disableCookieCache: true, disableRefresh: true },
  })
  if (!session || session.user.id !== ADMIN_ID) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  return session
}
