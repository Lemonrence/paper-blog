(() => {
  const STORAGE_KEY = 'limerence-theme'

  function getSystemTheme() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light'
  }

  function getStoredTheme() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      return saved === 'light' || saved === 'dark' ? saved : null
    } catch {
      return null
    }
  }

  function getEffectiveTheme() {
    const explicit = document.documentElement.getAttribute('data-theme')
    if (explicit === 'light' || explicit === 'dark') return explicit
    return getSystemTheme()
  }

  function applyTheme(theme) {
    const root = document.documentElement
    root.setAttribute('data-effective-theme', theme)
    root.classList.toggle('dark', theme === 'dark')

    const toggle = document.getElementById('theme-toggle')
    if (toggle) {
      const nextLabel = theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'
      toggle.setAttribute('aria-label', nextLabel)
      toggle.setAttribute('title', nextLabel)
      toggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false')
    }
  }

  function syncThemeFromStorage() {
    const stored = getStoredTheme()
    if (stored) {
      document.documentElement.setAttribute('data-theme', stored)
    } else {
      document.documentElement.removeAttribute('data-theme')
    }
    applyTheme(getEffectiveTheme())
  }

  function initThemeToggle() {
    syncThemeFromStorage()

    const toggle = document.getElementById('theme-toggle')
    if (toggle) {
      toggle.addEventListener('click', () => {
        const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark'
        document.documentElement.setAttribute('data-theme', next)
        try {
          localStorage.setItem(STORAGE_KEY, next)
        } catch {
          /* ignore storage failures */
        }
        applyTheme(next)
      })
    }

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
      if (event.key !== STORAGE_KEY) return
      syncThemeFromStorage()
    })
  }

  function enableCopy(code) {
    const pre = code.parentElement
    const tools = document.createElement('div')
    tools.className = 'code-tools'
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = '复制代码'
    button.setAttribute('aria-live', 'polite')
    tools.append(button)
    pre.before(tools)
    let reset
    button.addEventListener('click', async () => {
      clearTimeout(reset)
      let delay = 1500
      try {
        await navigator.clipboard.writeText(code.textContent)
        button.setAttribute('data-copied', 'true')
        button.textContent = '已复制'
      } catch {
        const range = document.createRange()
        range.selectNodeContents(code)
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        button.removeAttribute('data-copied')
        button.textContent = '已选中，请手动复制'
        delay = 2400
      }
      reset = setTimeout(() => {
        button.removeAttribute('data-copied')
        button.textContent = '复制代码'
      }, delay)
    })
  }

  function enableZoom(image) {
    if (image.closest('a, button') || !window.HTMLDialogElement) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'zoom'
    button.setAttribute('aria-label', `放大图片 ${image.alt}`)
    const source = image.closest('picture') || image
    source.before(button)
    button.append(source)
    button.addEventListener('click', () => {
      const dialog = document.createElement('dialog')
      dialog.className = 'lightbox'
      dialog.setAttribute('aria-label', image.alt || '图片预览')
      const full = new Image()
      full.src = image.currentSrc || image.src
      full.alt = image.alt
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = '关闭大图'
      dialog.append(full, close)
      document.body.append(dialog)
      function dismiss(event) {
        event.preventDefault()
        if (dialog.classList.contains('closing')) return
        dialog.classList.add('closing')
        const animations = dialog.getAnimations?.() ?? []
        if (!animations.length) return dialog.close()
        Promise.allSettled(animations.map((animation) => animation.finished)).then(() => dialog.close())
      }
      dialog.addEventListener('click', dismiss)
      dialog.addEventListener('cancel', dismiss)
      dialog.addEventListener('close', () => dialog.remove())
      dialog.showModal()
    })
  }

  function enableVideo(link) {
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !link.dataset.embed) return
      event.preventDefault()
      const frame = document.createElement('iframe')
      frame.title = link.textContent.trim() || '视频播放器'
      frame.allowFullscreen = true
      frame.referrerPolicy = 'strict-origin-when-cross-origin'
      frame.src = link.dataset.embed
      link.before(frame)
      delete link.dataset.embed
      link.textContent = '在原站打开视频'
      frame.focus()
    })
  }

  function enableDiagrams(blocks) {
    if (!blocks.length) return
    let library
    let id = 0
    async function draw(pre) {
      const source = pre.textContent.trim()
      // Keep configuration in the reader, never in diagram directives or YAML.
      if (!source || source.length > 50000 || source.startsWith('---') || source.includes('%%{')) return
      try {
        library ??= import('/assets/reader/mermaid.js').then(({ default: mermaid }) => {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            htmlLabels: false,
            suppressErrorRendering: true,
            theme: 'neutral',
          })
          return mermaid
        })
        const mermaid = await library
        const { svg } = await mermaid.render(`reader-diagram-${++id}`, source)
        const figure = document.createElement('figure')
        figure.className = 'diagram'
        figure.innerHTML = svg
        pre.replaceWith(figure)
      } catch {
        // Keep the escaped source if the bundle or diagram fails.
      }
    }
    if (!window.IntersectionObserver) return blocks.forEach(draw)
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          observer.unobserve(entry.target)
          draw(entry.target)
        }
      },
      { rootMargin: '300px' },
    )
    blocks.forEach((block) => observer.observe(block))
  }

  initThemeToggle()
  window.addEventListener('pageshow', syncThemeFromStorage)

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.prose pre:not([data-mermaid]) > code').forEach(enableCopy)
    enableDiagrams(document.querySelectorAll('.prose pre[data-mermaid]'))
    document.querySelectorAll('.prose img').forEach(enableZoom)
    document.querySelectorAll('.prose a[data-embed]').forEach(enableVideo)
  })
})()
