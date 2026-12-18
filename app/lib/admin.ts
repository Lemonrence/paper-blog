import { createAuthClient } from 'better-auth/vue'
import { twoFactorClient } from 'better-auth/client/plugins'

export const auth = createAuthClient({ basePath: '/api/auth', plugins: [twoFactorClient()] })

export interface Post {
  id: string
  title: string
  slug: string
  description: string
  tags: string[]
  markdown: string
  revision: number
  updatedAt: string
  publishedAt: string | null
  liveRevision: number | null
  trashed: boolean
  locked?: boolean
  pinned?: boolean
  category?: string
  cover?: string
  visibility?: 'public' | 'private' | 'password'
  hasPassword?: boolean
  scheduledAt?: string | null
  scheduleId?: string | null
  scheduleError?: string | null
  retryAt?: string | null
}

export interface Site { title: string; description: string; home?: string }
export interface DeskState { posts: Post[]; media: string[]; site: Site }
export interface Account { email: string; twoFactorEnabled?: boolean | null }
export type PostAction = 'publish' | 'withdraw' | 'trash' | 'restore' | 'cancel'
export const visibilityLabels = { public: '公开', private: '私密（仅管理员）', password: '密码保护' }
export const postDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function message(error: unknown, fallback = '请求失败，请检查网络后重试。') {
  const e = error as { data?: { message?: string }; message?: string; status?: number }
  return e?.data?.message || (e?.status === 401 ? '登录已过期，请在新标签页重新登录后重试。' : e?.message || fallback)
}

export function request<T>(path: string, body?: Record<string, unknown> | Post) {
  return $fetch<T>(`/api/admin/${path}`, {
    method: body ? 'POST' : 'GET', body, cache: 'no-store', retry: 0,
  })
}

export function act(action: PostAction, { id, revision, scheduleId }: Post) {
  return request<Post>(action, { id, revision, scheduleId })
}

export function stage(post: Post) {
  if (post.trashed) return '回收站'
  if (post.liveRevision === null) return '草稿'
  return post.revision === post.liveRevision ? '已发布' : '有未发布修改'
}

export function previewImage(url: string) {
  return url.replace(/^\/media\//, '/api/admin/media/')
}

export function publicMarkdown(text: string) {
  return text.replace(/\/api\/admin\/media\/([\da-f-]+\.(?:webp|gif|mp4|webm))/gi, '/media/$1')
}

export function isVideo(url: string) {
  return /\.(?:mp4|webm)$/i.test(url)
}

export function mediaMarkdown(url: string) {
  return `${isVideo(url) ? '[视频]' : '![]'}(${url})`
}
