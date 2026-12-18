import { act, message, publicMarkdown, request, type Post, type PostAction } from './admin'

type Operation = { kind: PostAction } | { kind: 'preview' | 'history'; open: (id: string) => void }
  | { kind: 'schedule'; due: string } | { kind: 'rollback'; target: number }

function fields(post: Post) {
  return {
    title: post.title, slug: post.slug, description: post.description,
    tags: post.tags.join('，'), markdown: post.markdown, category: post.category ?? '',
    cover: post.cover ?? '', pinned: post.pinned ?? false, visibility: post.visibility ?? 'public',
  }
}

export function useDraft(initial: Post | undefined, syncEditor: () => void, update: (post: Post) => void) {
  const base = ref<Post>(initial || {
    id: '', revision: 0, title: '', slug: '', description: '', tags: [], markdown: '',
    publishedAt: null, updatedAt: '', liveRevision: null, trashed: false,
  })
  const draft = reactive(fields(base.value))
  const dirty = ref(false)
  const saving = ref(false)
  const conflict = ref(false)
  const error = ref('')
  const action = ref('')
  const editorKey = ref(0)
  // 明文密码只留在输入框里，避免随自动保存写入草稿或历史。
  const password = ref<HTMLInputElement>()
  const passwordLength = ref(0)
  const needsPassword = computed(() => draft.visibility === 'password' &&
    (passwordLength.value ? passwordLength.value < 8 || passwordLength.value > 128 : !base.value.hasPassword))
  watch(() => draft.visibility, () => {
    if (password.value) password.value.value = ''
    passwordLength.value = 0
  }, { flush: 'sync' })
  let timer: ReturnType<typeof setTimeout> | undefined
  let writing: Promise<boolean> | undefined
  let version = 0
  let applying = false

  watch(draft, () => {
    if (applying) return
    version++
    dirty.value = true
    clearTimeout(timer)
    if (!conflict.value) timer = setTimeout(() => void save(false), 950)
  }, { flush: 'sync' })
  onBeforeUnmount(() => clearTimeout(timer))

  function fail(e: unknown) {
    clearTimeout(timer)
    const response = e as { statusCode?: number; status?: number }
    error.value = message(e)
    conflict.value = (response.statusCode || response.status) === 409 && !/固定链接|slug/i.test(error.value)
    return false
  }

  async function drain(includePassword: boolean) {
    saving.value = true
    error.value = ''
    try {
      while (dirty.value || includePassword) {
        clearTimeout(timer)
        const snapshot = {
          id: base.value.id, revision: base.value.revision, ...draft, markdown: publicMarkdown(draft.markdown),
          tags: [...new Set(draft.tags.split(/[,，]/).map(s => s.trim()).filter(Boolean))],
        }
        const sent = version
        const secret = includePassword ? password.value?.value : undefined
        const saved = await request<Post>('save', secret ? { ...snapshot, password: secret } : snapshot)
        if (secret && password.value?.value === secret) {
          password.value.value = ''
          passwordLength.value = 0
        }
        includePassword = false
        // 请求期间可能又有输入。只更新版本信息，并在固定链接未改动时回填服务端生成的值。
        base.value = saved
        applying = true
        if (draft.slug === snapshot.slug) draft.slug = saved.slug
        applying = false
        dirty.value = sent !== version
        update(saved)
        syncEditor()
      }
      return true
    } catch (e) { return fail(e) }
    finally { saving.value = false }
  }

  async function save(explicit = true): Promise<boolean> {
    syncEditor()
    clearTimeout(timer)
    if (conflict.value) return false
    // 手动保存须等自动保存返回最新修订号，避免同一窗口的两次提交冲突。
    if (writing) return await writing && save(explicit)
    const includePassword = explicit && draft.visibility === 'password' && !!password.value?.value
    if (includePassword && needsPassword.value) {
      error.value = '文章密码需要 8 至 128 个字符。请修改或清空密码后保存。'
      return false
    }
    if (!dirty.value && !includePassword) return true
    writing = drain(includePassword).finally(() => { writing = undefined })
    return writing
  }

  async function perform(op: Operation) {
    if (action.value || conflict.value) return
    action.value = op.kind
    error.value = ''
    try {
      const publishing = op.kind === 'publish' || op.kind === 'schedule'
      if (!await save(publishing)) return
      const { id, revision } = base.value
      if (!id) {
        error.value = '请先填写文章内容。'
        return
      }
      if (publishing && needsPassword.value) {
        error.value = '请先设置文章密码。'
        return
      }
      let saved: Post
      switch (op.kind) {
        case 'history': case 'preview': return op.open(id)
        case 'schedule':
          saved = await request<Post>('schedule', { id, revision, scheduleId: base.value.scheduleId, due: op.due })
          break
        case 'rollback':
          saved = await request<Post>('rollback', { id, revision, target: op.target })
          applying = true
          Object.assign(draft, fields(saved))
          applying = false
          editorKey.value++
          break
        default: saved = await act(op.kind, base.value)
      }
      base.value = saved
      update(saved)
      // 等旧编辑器卸载，避免下次保存把回滚前的正文同步回来。
      if (op.kind === 'rollback') await nextTick()
      return saved
    } catch (e) { fail(e) }
    finally { action.value = '' }
  }

  const status = computed(() => {
    if (conflict.value) return '修订冲突'
    if (saving.value) return '保存中…'
    if (dirty.value) return error.value ? '保存失败' : '未保存'
    if (passwordLength.value) return '密码待保存'
    return base.value.id ? '已保存' : '新草稿'
  })
  return {
    base, draft, status, dirty, saving, action, error, conflict, save, perform, editorKey,
    password, passwordLength, needsPassword,
  }
}
