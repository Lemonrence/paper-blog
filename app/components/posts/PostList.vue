<script setup lang="ts">
import '../../assets/admin-writing.css'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { act, message, postDate, request, stage, visibilityLabels, type Post, type PostAction } from '../../lib/admin'
import { useConfirm, useToast } from '../../lib/feedback'
import DeskIcon from '../ui/DeskIcon.vue'
import DeskMenu, { type DeskMenuItem } from '../ui/DeskMenu.vue'

const props = defineProps<{ posts: Post[] }>()
const emit = defineEmits<{ update: [post: Post]; purged: [id: string]; reload: [] }>()
const { confirmAction } = useConfirm()
const toast = useToast()

const filters = ['全部', '草稿', '已发布', '定时发布', '回收站'] as const
const filter = ref<typeof filters[number]>('全部')
const search = ref('')
const categoryFilter = ref('')
const sortBy = ref<'updated' | 'published' | 'title'>('updated')
const searchInput = ref<HTMLInputElement>()
const selected = ref<string[]>([])
const busy = ref('')
onBeforeRouteLeave(() => !busy.value)
onBeforeRouteUpdate(() => !busy.value)
const error = ref('')
const status = ref('')

const counts = computed(() => {
  const map: Record<typeof filters[number], number> = {
    '全部': 0,
    '草稿': 0,
    '已发布': 0,
    '定时发布': 0,
    '回收站': 0,
  }
  for (const p of props.posts) {
    if (p.trashed) {
      map['回收站']++
      continue
    }
    map['全部']++
    if (p.liveRevision === null) map['草稿']++
    else map['已发布']++
    if (p.scheduledAt) map['定时发布']++
  }
  return map
})

const categories = computed(() => {
  const set = new Set<string>()
  for (const p of props.posts) {
    if (!p.trashed && p.category?.trim()) set.add(p.category.trim())
  }
  return [...set]
})

const visible = computed(() => {
  const term = search.value.toLowerCase().trim()
  const filtered = props.posts.filter(p => {
    if (p.trashed !== (filter.value === '回收站')) return false
    if (filter.value === '草稿' && p.liveRevision !== null) return false
    if (filter.value === '已发布' && p.liveRevision === null) return false
    if (filter.value === '定时发布' && !p.scheduledAt) return false
    if (categoryFilter.value && filter.value !== '回收站' && p.category?.trim() !== categoryFilter.value) return false
    return !term || [p.title, p.slug, p.category || '', ...p.tags].some(s => s.toLowerCase().includes(term))
  })
  return filtered.sort((a, b) => {
    if (sortBy.value === 'title') {
      return (a.title || '无标题').localeCompare(b.title || '无标题', 'zh-CN')
    }
    if (sortBy.value === 'published') {
      return (b.publishedAt || b.updatedAt).localeCompare(a.publishedAt || a.updatedAt)
    }
    return b.updatedAt.localeCompare(a.updatedAt)
  })
})

const chosen = computed(() => visible.value.filter(p => selected.value.includes(p.id)))
const missingPassword = computed(() => chosen.value.some(p => p.visibility === 'password' && !p.hasPassword))

watch([filter, search, categoryFilter], () => {
  selected.value = []
  status.value = error.value = ''
})

function onGlobalKeyup(event: KeyboardEvent) {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
  searchInput.value?.focus()
}

onMounted(() => document.addEventListener('keyup', onGlobalKeyup))
onBeforeUnmount(() => document.removeEventListener('keyup', onGlobalKeyup))

function details(post: Post) {
  return [
    post.pinned && '置顶', post.visibility && post.visibility !== 'public' && visibilityLabels[post.visibility],
    post.scheduledAt && `定时发布 ${postDate.format(new Date(post.scheduledAt))}`,
    post.category, ...post.tags,
  ].filter(Boolean).join(' · ')
}

type Action = PostAction | 'purge' | 'pin' | 'unpin'
const labels = {
  publish: '发布', withdraw: '撤回发布', trash: '移入回收站', restore: '恢复为草稿',
  purge: '永久删除', cancel: '取消定时发布', pin: '置顶', unpin: '取消置顶',
}
const actions = computed<Action[]>(() => {
  if (filter.value === '回收站') return ['restore', 'purge']
  const result: Action[] = ['publish']
  if (chosen.value.some(p => p.liveRevision !== null)) result.push('withdraw')
  if (chosen.value.some(p => p.scheduledAt)) result.push('cancel')
  if (chosen.value.some(p => !p.pinned)) result.push('pin')
  if (chosen.value.some(p => p.pinned)) result.push('unpin')
  return [...result, 'trash']
})

function rowMenu(post: Post): DeskMenuItem[] {
  const needsPw = post.visibility === 'password' && !post.hasPassword
  const items: DeskMenuItem[] = [
    {
      id: 'publish',
      label: post.liveRevision !== null ? '更新发布' : '立即发布',
      icon: 'upload',
      disabled: !!busy.value || needsPw,
      onSelect: () => void run('publish', post),
    },
  ]
  if (post.liveRevision !== null) {
    items.push({
      id: 'withdraw',
      label: '撤回发布',
      icon: 'back',
      disabled: !!busy.value,
      onSelect: () => void run('withdraw', post),
    })
  }
  if (post.scheduledAt) {
    items.push({
      id: 'cancel',
      label: '取消定时发布',
      icon: 'clock',
      disabled: !!busy.value,
      onSelect: () => void run('cancel', post),
    })
  }
  items.push({
    id: post.pinned ? 'unpin' : 'pin',
    label: post.pinned ? '取消置顶' : '置顶文章',
    icon: 'pin',
    disabled: !!busy.value,
    onSelect: () => void run(post.pinned ? 'unpin' : 'pin', post),
  })
  items.push({
    id: 'trash',
    label: '移入回收站',
    icon: 'trash',
    danger: true,
    dividerBefore: true,
    disabled: !!busy.value,
    onSelect: () => void run('trash', post),
  })
  return items
}

async function run(kind: Action, single?: Post) {
  if (busy.value) return
  const queue = (single ? [single] : chosen.value).filter(p => {
    if (kind === 'withdraw') return p.liveRevision !== null
    if (kind === 'cancel') return !!p.scheduledAt
    if (kind === 'pin' || kind === 'unpin') return !!p.pinned !== (kind === 'pin')
    return true
  })
  if (!queue.length) return
  if (kind === 'publish' && queue.some(p => p.visibility === 'password' && !p.hasPassword)) {
    toast.show('密码保护文章尚未设置密码，请在编辑器设置后再发布', 'danger')
    return
  }

  const subject = single ? `《${single.title || '无标题'}》` : `${queue.length} 篇文章`
  let warning = kind === 'purge' ? '文章及历史版本将被永久移除且无法恢复。' : ''
  if (kind === 'trash') warning += '已发布的文章会从公开博客撤下。'
  if (['trash', 'publish', 'withdraw'].includes(kind) && queue.some(p => p.scheduledAt)) warning += '原定时发布将会取消。'
  if (kind === 'pin' || kind === 'unpin') warning = '这只修改工作稿的置顶标记，重新发布后在公开页面生效。'

  const destructive = kind === 'purge' || kind === 'trash' || kind === 'withdraw'
  if (!(single && kind === 'restore')) {
    const ok = await confirmAction({
      title: `确认${labels[kind]}`,
      message: `确定对${subject}执行“${labels[kind]}”？${warning}`,
      confirmLabel: labels[kind],
      danger: destructive,
    })
    if (!ok) return
  }

  error.value = ''
  let done = 0
  try {
    for (const post of queue) {
      const { id, revision } = post
      busy.value = id
      status.value = `${labels[kind]}中… ${done + 1} / ${queue.length}`
      if (kind === 'purge') {
        await request<{ ok: true }>('purge', { id, revision })
        emit('purged', id)
      } else if (kind === 'pin' || kind === 'unpin') {
        emit('update', await request<Post>('save', { ...post, pinned: kind === 'pin' }))
      } else emit('update', await act(kind, post))
      selected.value = selected.value.filter(key => key !== id)
      done++
    }
    if (single && kind === 'restore') {
      search.value = ''
      categoryFilter.value = ''
      filter.value = '草稿'
    }
    toast.show(
      queue.length === 1 ? `已${labels[kind]}` : `已完成 ${done} 篇：${labels[kind]}`,
      'success',
    )
  } catch (e) {
    error.value = `《${queue[done]?.title || '无标题'}》${labels[kind]}失败，操作已停止。${message(e)}`
  } finally {
    status.value = done ? `已完成 ${done} / ${queue.length} 篇：${labels[kind]}。` : ''
    busy.value = ''
  }
}

function resetFilters() {
  search.value = ''
  categoryFilter.value = ''
}
</script>

<template>
  <section data-testid="posts" class="posts-view">
    <div class="page-header spread">
      <h1>文章</h1>
      <NuxtLink class="primary" to="/admin?post=new" data-testid="new-post">
        <DeskIcon name="plus" :size="15" />
        <span>写文章</span>
      </NuxtLink>
    </div>

    <div class="posts-toolbar">
      <div class="filter-tabs" aria-label="文章状态" role="group">
        <button
          v-for="item in filters"
          :key="item"
          type="button"
          :aria-pressed="filter === item"
          :disabled="!!busy"
          @click="filter = item"
        >{{ item }}<span v-if="counts[item]" class="filter-count" aria-hidden="true">{{ counts[item] }}</span></button>
      </div>

      <div class="toolbar-controls">
        <div class="search-field">
          <DeskIcon class="search-icon" name="search" :size="14" />
          <input
            ref="searchInput"
            v-model="search"
            type="search"
            aria-label="搜索文章"
            placeholder="搜索标题、分类或标签…  /"
            :disabled="!!busy"
            @keydown.escape="search ? (search = '') : ($event.target as HTMLInputElement).blur()"
          />
          <button
            v-if="search"
            type="button"
            class="search-clear"
            aria-label="清空搜索"
            @click="search = ''; searchInput?.focus()"
          >
            <DeskIcon name="x" :size="14" />
          </button>
        </div>

        <select
          v-if="categories.length && filter !== '回收站'"
          v-model="categoryFilter"
          class="toolbar-select"
          aria-label="按分类筛选"
          :disabled="!!busy"
        >
          <option value="">全部分类</option>
          <option v-for="cat in categories" :key="cat" :value="cat">{{ cat }}</option>
        </select>

        <select
          v-model="sortBy"
          class="toolbar-select"
          aria-label="排序方式"
          :disabled="!!busy"
        >
          <option value="updated">最近更新</option>
          <option value="published">最近发布</option>
          <option value="title">标题排序</option>
        </select>
      </div>
    </div>

    <div v-if="chosen.length" class="batch-bar" role="region" aria-label="批量操作">
      <div class="batch-summary">
        <label class="writing-check">
          <input
            type="checkbox"
            :disabled="!!busy"
            :checked="chosen.length === visible.length"
            :indeterminate="chosen.length > 0 && chosen.length < visible.length"
            @change="selected = chosen.length === visible.length ? [] : visible.map(p => p.id)"
          />
          <span>已选 {{ chosen.length }} 篇</span>
        </label>
        <button type="button" class="btn-ghost-sm" @click="selected = []">取消选择</button>
      </div>
      <div class="batch-buttons" role="group" aria-label="批量动作">
        <button
          v-for="kind in actions"
          :key="kind"
          type="button"
          :data-testid="`batch-${kind}`"
          :class="kind === 'trash' || kind === 'purge' ? 'btn-ghost-danger' : 'btn-ghost-sm'"
          :disabled="!!busy || (kind === 'publish' && missingPassword)"
          @click="run(kind)"
        >{{ labels[kind] }}</button>
      </div>
      <small v-if="missingPassword && filter !== '回收站'" class="batch-warn">选中的密码保护文章尚未设置密码，请先设置再发布。</small>
    </div>

    <div v-if="visible.length" class="list-header-row">
      <label class="writing-check">
        <input
          type="checkbox"
          data-testid="select-all"
          :disabled="!!busy"
          :checked="chosen.length === visible.length"
          :indeterminate="chosen.length > 0 && chosen.length < visible.length"
          aria-label="全选文章"
          @change="selected = chosen.length === visible.length ? [] : visible.map(p => p.id)"
        />
        <span class="list-col-label">全选 · {{ visible.length }} 篇</span>
      </label>
      <span class="list-col-label list-col-stage">状态</span>
      <span class="list-col-label list-col-time">更新时间</span>
      <span class="list-col-label list-col-actions" aria-hidden="true" />
    </div>

    <p v-if="status" class="muted status-line" role="status">{{ status }}</p>
    <p v-if="error" class="error status-line" role="alert">{{ error }} <button class="link" @click="emit('reload')">重新加载</button></p>

    <ul v-if="visible.length" class="post-list">
      <li v-for="post in visible" :key="post.id" :data-id="post.id">
        <div class="select-title">
          <label class="writing-check">
            <input
              v-model="selected"
              type="checkbox"
              :disabled="!!busy"
              :value="post.id"
              :aria-label="`选择${post.title || '无标题'}`"
              data-testid="select-post"
            />
          </label>
          <div class="post-label">
            <span v-if="post.trashed" class="post-title-static">{{ post.title || '无标题' }}</span>
            <NuxtLink v-else :to="{ path: '/admin', query: { post: post.id } }">{{ post.title || '无标题' }}</NuxtLink>
            <small v-if="details(post)">{{ details(post) }}</small>
          </div>
        </div>

        <span
          v-if="!post.trashed"
          class="stage"
          :class="{
            live: post.liveRevision !== null,
            modified: post.liveRevision !== null && post.revision !== post.liveRevision,
            scheduled: post.scheduledAt,
          }"
        >{{ stage(post) }}</span>

        <time :datetime="post.updatedAt" title="最后修改">{{ postDate.format(new Date(post.updatedAt)) }}</time>

        <div class="row-actions">
          <template v-if="post.trashed">
            <button type="button" class="btn-ghost-sm" :disabled="!!busy" @click="run('restore', post)">恢复为草稿</button>
            <button type="button" class="btn-ghost-danger" data-testid="purge" :disabled="!!busy" @click="run('purge', post)">永久删除</button>
          </template>
          <template v-else>
            <NuxtLink
              class="btn-icon row-reveal"
              :to="{ path: '/admin', query: { post: post.id } }"
              aria-label="编辑文章"
              title="编辑"
            >
              <DeskIcon name="edit" :size="16" />
            </NuxtLink>
            <a
              v-if="post.liveRevision !== null"
              class="btn-icon row-reveal"
              :href="`/posts/${post.slug}/`"
              target="_blank"
              rel="noopener"
              aria-label="查看线上版本"
              title="查看线上"
            >
              <DeskIcon name="external-box" :size="16" />
            </a>
            <DeskMenu
              :items="rowMenu(post)"
              :label="`管理《${post.title || '无标题'}》`"
              trigger-class="btn-icon row-menu-btn"
            />
          </template>
        </div>
      </li>
    </ul>

    <div v-else class="empty-state">
      <p v-if="search || categoryFilter">没有符合条件的文章。</p>
      <p v-else-if="filter === '回收站'">回收站是空的。</p>
      <p v-else-if="filter === '定时发布'">还没有定时发布的文章。</p>
      <p v-else-if="filter === '已发布'">还没有发布文章。</p>
      <p v-else>还没有{{ filter === '草稿' ? '草稿' : '文章' }}，从第一篇开始写起吧。</p>
      <div class="empty-actions">
        <button v-if="search || categoryFilter" type="button" class="outline" @click="resetFilters">清空筛选</button>
        <NuxtLink v-else-if="filter !== '回收站'" class="primary" to="/admin?post=new">开始写作</NuxtLink>
      </div>
    </div>
  </section>
</template>
