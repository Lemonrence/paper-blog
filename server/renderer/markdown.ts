import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { unified } from 'unified'
import parse from 'remark-parse'
import gfm from 'remark-gfm'
import math from 'remark-math'
import katex from 'katex'
import toHast from 'remark-rehype'
import sanitize from 'rehype-sanitize'
import stringify from 'rehype-stringify'
import { SKIP, visit } from 'unist-util-visit'
import { toText } from 'hast-util-to-text'
import { codeToHast, bundledLanguages } from 'shiki'
import type { Element, Parents, Root } from 'hast'
import { imageName } from '../models'
import { readingStats } from '../../shared/reading'

function articleStats(root: Root) {
  const parts: string[] = []
  visit(root, node => {
    if (node.type === 'text') parts.push(node.value)
    if (node.type !== 'element') return
    if (node.tagName === 'pre' || node.tagName === 'video' || node.properties.dataEmbed) return SKIP
    if (node.tagName === 'a' && node.properties.href === toText(node)) return SKIP
    if (/^(p|h[1-6]|br|li|th|td|blockquote)$/.test(node.tagName)) parts.push(' ')
  })
  return readingStats(parts.join(''))
}

const parser = unified()
  .use(parse)
  .use(gfm)
  .use(math)
  .use(toHast, { clobberPrefix: 'note-' })
  .use(sanitize)
  // 禁用 Markdown 原生 HTML。净化后只允许 KaTeX 的渲染结果进入 raw 节点。
  .use(stringify, { allowDangerousHtml: true })

function localMedia(el: Element, parent: Parents | undefined) {
  const prop = el.tagName === 'img' ? 'src' : el.tagName === 'a' ? 'href' : undefined
  if (!prop) return
  const path = String(el.properties[prop] || '')
  if (!path.startsWith('/media/')) return
  // 播放起点和版本参数属于显示地址，磁盘引用只取文件名。
  const name = path.slice(7).split(/[?#]/, 1)[0]
  if (!name || !imageName.test(name)) return
  const video = /\.(mp4|webm)$/.test(name) && parent?.type === 'element' &&
    parent.tagName === 'p' && parent.children.length === 1
  return { prop, path, name, video }
}

export function collectMediaReferences(post: { markdown: string; cover?: string }) {
  const names = new Set<string>()
  const root = parser.runSync(parser.parse(post.markdown)) as Root
  visit(root, 'element', (el, _, parent) => {
    const media = localMedia(el, parent)
    if (media) names.add(media.name)
    if (media?.video) return SKIP
  })
  if (post.cover) names.add(post.cover.slice(7))
  return [...names]
}

// 预览和发布共用这份清单，避免把构建目录里的其他文件一起公开。
export function readerAssets(dir = '.reader') {
  const files = new Map<string, string>()
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && /^(?:mermaid\.js|katex\.css|KaTeX_[\w-]+\.woff2)$/.test(entry.name))
      files.set('/assets/reader/' + entry.name, resolve(dir, entry.name))
  }
  return files
}

function formula(code: Element, displayMode: boolean) {
  const text = code.children[0]
  if (text?.type !== 'text' || text.value.length > 10000) return
  try {
    return katex.renderToString(text.value, {
      displayMode,
      trust: false,
      strict: 'error',
      throwOnError: true,
      maxSize: 20,
      maxExpand: 500,
    })
  } catch {
    // 公式出错时保留已转义的代码节点。
  }
}

function embed(link: string) {
  let u: URL
  try {
    u = new URL(link)
  } catch {
    return
  }
  if (u.protocol !== 'https:') return
  if (['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(u.hostname)) {
    const id = u.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/)?.[1]
    if (id) return `https://player.bilibili.com/player.html?bvid=${id}&autoplay=0`
  }
  const id =
    u.hostname === 'youtu.be'
      ? u.pathname.slice(1)
      : ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(u.hostname) && u.pathname === '/watch'
        ? u.searchParams.get('v')
        : null
  if (id && /^[\w-]{11}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`
}

export async function markdown(source: string, preview = false, mediaPrefix = preview ? '/api/admin' : '') {
  const root = (await parser.run(parser.parse(source))) as Root
  const toc: { id: string; text: string }[] = []
  const media = new Set<string>(),
    blocks: Element[] = []
  let hasMath = false
  visit(root, 'element', (el, index, parent) => {
    const display = el.tagName === 'pre'
    const code = display ? el.children[0] : el
    if (code?.type === 'element' && code.tagName === 'code') {
      const language = String(code.properties.className || '').toLowerCase()
      if (language === 'language-math' && parent && index !== undefined) {
        const value = formula(code, display)
        if (value) {
          parent.children[index] = { type: 'raw', value }
          hasMath = true
        }
      } else if (display && language === 'language-mermaid') {
        el.properties.dataMermaid = true
      } else if (display) blocks.push(el)
      return SKIP
    }
    if (/^h[1-4]$/.test(el.tagName)) {
      const id = 'section-' + (toc.length + 1)
      el.properties.id = id
      toc.push({ id, text: toText(el) })
    }
    if (el.tagName === 'p' && el.children.length === 1) {
      const a = el.children[0]!
      if (a.type === 'element' && a.tagName === 'a' && a.properties.href === toText(a)) {
        const video = embed(String(a.properties.href))
        if (video) a.properties.dataEmbed = video
      }
    }
    if (el.tagName === 'img' || el.tagName === 'a') {
      const local = localMedia(el, parent)
      if (local) {
        const { name, prop, path } = local
        media.add(name)
        const src = mediaPrefix + path
        el.properties[prop] = src
        if (local.video) {
          const label = (el.tagName === 'img' ? String(el.properties.alt || '') : toText(el)) || '视频'
          el.tagName = 'video'
          el.properties = {
            src,
            controls: true,
            playsInline: true,
            preload: 'metadata',
            ariaLabel: label,
          }
          el.children = [
            {
              type: 'element',
              tagName: 'a',
              properties: { href: src },
              children: [{ type: 'text', value: label }],
            },
          ]
          return SKIP
        }
      }
      if (el.tagName === 'img') {
        el.properties.loading = 'lazy'
        el.properties.decoding = 'async'
        el.properties.referrerPolicy = 'no-referrer'
      }
    }
  })
  for (const block of blocks) {
    const code = block.children[0]
    if (code?.type !== 'element' || code.tagName !== 'code') continue
    const lang = String(code.properties.className || '')
      .replace(/^language-/, '')
      .toLowerCase()
    const text = toText(code, { whitespace: 'pre' }).replace(/\n$/, '')
    if (text.length > 50000) continue
    const result = await codeToHast(text, {
      lang: Object.hasOwn(bundledLanguages, lang) ? lang : 'text',
      theme: 'github-dark',
      tabindex: 0,
    })
    const pre = result.children[0]
    if (pre?.type === 'element') Object.assign(block, pre)
  }
  // 样式随公式输出，禁用脚本的预览也能显示数学排版。
  const css = hasMath ? '<link rel="stylesheet" href="/assets/reader/katex.css">' : ''
  return { contentHtml: css + parser.stringify(root), toc, media: [...media], ...articleStats(root) }
}
