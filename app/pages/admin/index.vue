<script setup lang="ts">
import '../../assets/admin.css'
import { auth, message, request, type Account, type DeskState, type Post } from '../../lib/admin'
import { useDeskTheme } from '../../lib/theme'
import type { DeskIconName } from '../../components/ui/DeskIcon.vue'

definePageMeta({ key: 'admin' })
const route = useRoute()
const router = useRouter()
const account = ref<Account>()
const desk = ref<DeskState>()
const loading = ref(true)
const error = ref('')
const signingOut = ref(false)
const mobileNavOpen = ref(false)

const postId = computed(() => typeof route.query.post === 'string' ? route.query.post : '')
const post = computed(() => desk.value?.posts.find(p => p.id === postId.value && !p.trashed))
const editing = computed(() => !!desk.value && !!postId.value && (!!post.value || postId.value === 'new'))

const settingsPages = [
  { id: 'settings', label: '站点设置', icon: 'settings' as DeskIconName },
  { id: 'security', label: '账户与安全', icon: 'shield' as DeskIconName },
  { id: 'backups', label: '备份与恢复', icon: 'archive' as DeskIconName },
]
// 兼容旧书签里的改密和快照地址。
const tab = computed(() => {
  if (postId.value) return 'posts'
  const key = route.query.tab
  if (key === 'password') return 'security'
  return typeof key === 'string' && (key === 'media' || settingsPages.some(section => section.id === key)) ? key : 'posts'
})
const inSettings = computed(() => settingsPages.some(section => section.id === tab.value))
const navigation: Array<{ id: 'posts' | 'media' | 'settings'; label: string; to: string; icon: DeskIconName }> = [
  { id: 'posts', label: '文章', to: '/admin', icon: 'posts' },
  { id: 'media', label: '媒体', to: '/admin?tab=media', icon: 'media' },
  { id: 'settings', label: '设置', to: '/admin?tab=settings', icon: 'settings' },
]
const activePage = computed(() => inSettings.value ? 'settings' : tab.value)

const navCounts = computed(() => {
  const postsCount = desk.value?.posts.filter(p => !p.trashed).length ?? 0
  const mediaCount = desk.value?.media.length ?? 0
  return {
    posts: postsCount || undefined,
    media: mediaCount || undefined,
    settings: undefined,
  }
})

const existingCategories = computed(() => {
  const set = new Set<string>()
  for (const item of desk.value?.posts || []) {
    if (!item.trashed && item.category?.trim()) set.add(item.category.trim())
  }
  return [...set]
})

const settings = ref<{ canLeave(): Promise<boolean> | boolean }>()
const security = ref<{ canLeave(): Promise<boolean> | boolean }>()
const media = ref<{ canLeave(): Promise<boolean> | boolean }>()
const password = ref<{ canLeave(): Promise<boolean> | boolean }>()
const backups = ref<{ canLeave(): Promise<boolean> | boolean }>()
const restored = ref('')
watch(tab, () => {
  restored.value = ''
  mobileNavOpen.value = false
})
watch(postId, () => {
  mobileNavOpen.value = false
})
const editor = ref<{ canLeave(): Promise<boolean> }>()
const createdId = ref('')
let leaving = false

const { isDark, toggleTheme } = useDeskTheme()

useHead({ title: () => `写作台 · ${desk.value?.site.title || 'Limerence'}` })

async function load() {
  loading.value = true
  desk.value = undefined
  error.value = ''
  try {
    const session = await auth.getSession({ query: { disableCookieCache: true } })
    if (session.error) throw session.error
    account.value = session.data?.user
    if (!account.value) return
    desk.value = await request<DeskState>('state')
  } catch (e) { error.value = message(e) }
  finally { loading.value = false }
}

async function canLeave() {
  if (leaving || signingOut.value) return false
  leaving = true
  try {
    if (editor.value) return await editor.value.canLeave()
    for (const view of [settings, security, media, password, backups]) {
      if (view.value && !(await view.value.canLeave())) return false
    }
    return true
  } finally { leaving = false }
}

const removeGuard = router.beforeEach((to, from) => {
  if (to.path === from.path && to.query.post === createdId.value && from.query.post === 'new') return true
  if (to.path === from.path && to.query.post === from.query.post && to.query.tab === from.query.tab) return true
  return canLeave()
})

function onEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && mobileNavOpen.value) {
    mobileNavOpen.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onEscape)
  void load()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onEscape)
  removeGuard()
})

async function signOut() {
  if (!await canLeave()) return
  signingOut.value = true
  mobileNavOpen.value = false
  try {
    const result = await auth.signOut()
    if (result.error) throw result.error
    account.value = desk.value = undefined
    error.value = ''
    signingOut.value = false
    await nextTick()
    await router.replace('/admin')
  } catch (e) { error.value = message(e) }
  finally { signingOut.value = false }
}

function update(post: Post) {
  const data = desk.value!
  data.posts = [post, ...data.posts.filter(p => p.id !== post.id)]
  // 首次保存后替换临时地址，保留编辑器和当前光标位置。
  if (postId.value === 'new' && !leaving) {
    createdId.value = post.id
    void router.replace({ path: '/admin', query: { post: post.id } })
  }
  if (post.trashed && postId.value) void router.replace('/admin')
}

function uploaded(url: string) {
  if (desk.value && !desk.value.media.includes(url)) desk.value.media.unshift(url)
}

function removed(url: string) {
  if (desk.value) desk.value.media = desk.value.media.filter(item => item !== url)
}

function purged(id: string) {
  if (desk.value) desk.value.posts = desk.value.posts.filter(item => item.id !== id)
}

function afterRestore(notice: string) {
  restored.value = notice
  void load()
}
</script>

<template>
  <div class="desk" :class="{ 'is-editing': editing }">
    <main v-if="loading" class="shell-skeleton" role="status" aria-label="正在打开写作台…">
      <div class="skeleton-sidebar">
        <div class="skeleton-line w-60" />
        <div class="skeleton-block h-36" />
        <div class="skeleton-line w-80" />
        <div class="skeleton-line w-70" />
        <div class="skeleton-line w-65" />
      </div>
      <div class="skeleton-main">
        <div class="skeleton-line w-30 h-24" />
        <div class="skeleton-line w-100" />
        <div class="skeleton-line w-100" />
        <div class="skeleton-line w-85" />
      </div>
    </main>

    <DeskLogin v-else-if="!account && !error" @signed-in="load" />

    <div v-else class="app-shell" :class="{ 'is-editing': editing }">
      <template v-if="!editing">
        <header class="mobile-topbar">
          <button
            type="button"
            class="btn-icon"
            aria-label="打开导航"
            :aria-expanded="mobileNavOpen"
            @click="mobileNavOpen = true"
          >
            <DeskIcon name="menu" :size="16" />
          </button>
          <NuxtLink class="brand" to="/admin">
            <DeskMark :title="desk?.site.title" />
          </NuxtLink>
          <div class="mobile-topbar-actions">
            <button
              type="button"
              class="theme-toggle"
              :aria-label="isDark ? '切换为浅色主题' : '切换为深色主题'"
              :aria-pressed="isDark"
              @click="toggleTheme"
            >
              <DeskIcon :name="isDark ? 'sun' : 'moon'" :size="16" />
            </button>
            <NuxtLink class="primary compact-compose" to="/admin?post=new">
              <DeskIcon name="plus" :size="15" />
              <span>写文章</span>
            </NuxtLink>
          </div>
        </header>

        <div v-if="mobileNavOpen" class="sidebar-backdrop" aria-hidden="true" @click="mobileNavOpen = false" />

        <aside class="app-sidebar" :class="{ open: mobileNavOpen }">
          <div class="sidebar-head">
            <NuxtLink class="brand" to="/admin" @click="mobileNavOpen = false">
              <DeskMark :title="desk?.site.title" />
              <span class="brand-tag">写作台</span>
            </NuxtLink>
            <button
              type="button"
              class="btn-icon mobile-close"
              aria-label="关闭导航"
              @click="mobileNavOpen = false"
            >
              <DeskIcon name="close" :size="16" />
            </button>
          </div>

          <NuxtLink
            class="primary sidebar-compose"
            to="/admin?post=new"
            data-testid="sidebar-new-post"
            @click="mobileNavOpen = false"
          >
            <DeskIcon name="plus" :size="15" />
            <span>写文章</span>
          </NuxtLink>

          <nav v-if="desk" class="sidebar-nav" aria-label="写作台">
            <div v-for="entry in navigation" :key="entry.id" class="nav-row" :class="{ active: activePage === entry.id }">
              <NuxtLink :to="entry.to" custom v-slot="{ href, navigate }">
                <a
                  class="nav-link"
                  :href="href ?? undefined"
                  :aria-current="activePage === entry.id ? 'page' : undefined"
                  @click="navigate(); mobileNavOpen = false"
                ><DeskIcon :name="entry.icon" :size="16" />{{ entry.label }}</a>
              </NuxtLink>
              <span v-if="navCounts[entry.id]" class="nav-count" aria-hidden="true">{{ navCounts[entry.id] }}</span>
            </div>
          </nav>

          <div class="sidebar-foot">
            <a class="sidebar-action" href="/" target="_blank" rel="noopener">
              <DeskIcon name="external-box" :size="16" />
              <span>查看博客</span>
            </a>
            <button
              type="button"
              class="sidebar-action"
              :aria-pressed="isDark"
              @click="toggleTheme"
            >
              <DeskIcon :name="isDark ? 'sun' : 'moon'" :size="16" />
              <span>{{ isDark ? '浅色外观' : '深色外观' }}</span>
            </button>
            <div v-if="account" class="sidebar-account">
              <span class="account-email" :title="account.email">{{ account.email }}</span>
              <button
                type="button"
                class="btn-icon"
                aria-label="退出登录"
                title="退出登录"
                :disabled="signingOut"
                @click="signOut"
              >
                <DeskIcon name="logout" :size="16" />
              </button>
            </div>
          </div>
        </aside>
      </template>

      <main class="workspace" :class="{ editing, preferences: inSettings }" :inert="signingOut">
        <div v-if="error" class="notice row" role="alert">
          <span class="error">{{ error }}</span>
          <button v-if="!desk" class="link" @click="load">重新加载</button>
          <button v-else class="link" @click="error = ''">关闭</button>
        </div>

        <template v-if="desk && account">
          <template v-if="postId">
            <PostEditor
              v-if="post || postId === 'new'"
              :key="postId === createdId ? 'new' : postId"
              ref="editor"
              :post="post"
              :media="desk.media"
              :categories="existingCategories"
              @update="update"
              @uploaded="uploaded"
              @reload="load"
            />
            <p v-else class="empty">文章不存在或已移至回收站。<NuxtLink class="link" to="/admin">返回文章列表</NuxtLink></p>
          </template>

          <MediaLibrary
            v-else-if="tab === 'media'"
            ref="media"
            :media="desk.media"
            :posts="desk.posts"
            @uploaded="uploaded"
            @removed="removed"
            @reload="load"
          />

          <div v-else-if="inSettings" class="settings-shell">
            <div class="page-header">
              <h1>设置</h1>
            </div>
            <div class="settings-layout">
              <nav class="settings-nav" aria-label="设置分类">
                <NuxtLink
                  v-for="section in settingsPages"
                  :key="section.id"
                  :to="{ path: '/admin', query: { tab: section.id } }"
                  custom
                  v-slot="{ href, navigate }"
                >
                  <a :href="href ?? undefined" :aria-current="tab === section.id ? 'page' : undefined" @click="navigate">
                    <DeskIcon :name="section.icon" :size="15" />
                    <span>{{ section.label }}</span>
                  </a>
                </NuxtLink>
              </nav>
              <div :key="tab" class="settings-content">
                <DeskSettings v-if="tab === 'settings'" ref="settings" :site="desk.site" @saved="desk.site = $event" />
                <template v-else-if="tab === 'security'">
                  <DeskPassword ref="password" :account="account" :open="route.query.tab === 'password'" />
                  <DeskSecurity ref="security" :account="account" @enabled="account.twoFactorEnabled = true" />
                </template>
                <DeskBackups v-else ref="backups" :notice="restored" @restored="afterRestore" @reload="load" />
              </div>
            </div>
          </div>

          <PostList v-else :posts="desk.posts" @update="update" @purged="purged" @reload="load" />
        </template>

        <DeskSecurity v-else-if="account && !account.twoFactorEnabled" ref="security" :account="account" @enabled="load" />
      </main>
    </div>

    <DeskToasts />
    <DeskConfirm />
  </div>
</template>
