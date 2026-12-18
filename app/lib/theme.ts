const STORAGE_KEY = 'limerence-theme'
const effectiveTheme = ref<'light' | 'dark'>('light')
let listenersBound = false

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getStoredTheme(): 'light' | 'dark' | null {
  if (typeof window === 'undefined') return null
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === 'light' || saved === 'dark' ? saved : null
  } catch {
    return null
  }
}

function applyTheme(theme: 'light' | 'dark') {
  effectiveTheme.value = theme
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('data-effective-theme', theme)
  root.classList.toggle('dark', theme === 'dark')
}

export function syncDeskTheme() {
  if (typeof document === 'undefined') return
  const stored = getStoredTheme()
  if (stored) {
    document.documentElement.setAttribute('data-theme', stored)
  } else {
    document.documentElement.removeAttribute('data-theme')
  }
  applyTheme(stored || getSystemTheme())
}

export function useDeskTheme() {
  onMounted(() => {
    syncDeskTheme()
    if (listenersBound || typeof window === 'undefined') return
    listenersBound = true

    if (window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      const onMediaChange = () => {
        if (!getStoredTheme()) {
          document.documentElement.removeAttribute('data-theme')
          applyTheme(getSystemTheme())
        }
      }
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', onMediaChange)
      } else if (typeof media.addListener === 'function') {
        media.addListener(onMediaChange)
      }
    }

    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_KEY) syncDeskTheme()
    })
  })

  const isDark = computed(() => effectiveTheme.value === 'dark')

  function toggleTheme() {
    const next: 'light' | 'dark' = effectiveTheme.value === 'dark' ? 'light' : 'dark'
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', next)
    }
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // 禁用本地存储时，主题切换仍对当前页面生效。
    }
    applyTheme(next)
  }

  return { isDark, toggleTheme }
}
