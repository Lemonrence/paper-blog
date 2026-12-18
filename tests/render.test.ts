import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { imageName } from '../server/models'
import { markdown, readerAssets } from '../server/renderer/markdown'
import { listMedia, upload, uploads } from '../server/services/media'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'blog-render-'))
  vi.stubEnv('BLOG_DATA', dir)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

test('阅读统计按中文单字、英文单词和数字组计数，忽略排版标记、媒体、公式和代码块', async () => {
  const source = [
    '## 测试', '用**Vue**写 [Paper Blog](https://example.com) 2026！',
    '![图片说明](/photo.png)', 'https://youtu.be/abcdefghijk', '$x+y$', '```js\nconst text = "不计入"\n```',
  ].join('\n\n')
  for (const preview of [false, true]) {
    expect(await markdown(source, preview)).toMatchObject({ wordCount: 8, readingMinutes: 1 })
  }
})

test('阅读分钟数向上取整，不足一分钟显示一分钟', async () => {
  for (const count of [0, 1, 300, 301, 600, 601]) {
    expect(await markdown('字'.repeat(count))).toMatchObject({
      wordCount: count, readingMinutes: Math.max(1, Math.ceil(count / 300)),
    })
  }
})

test('公式在服务端渲染，保留目录文本，仅按需载入本地样式', async () => {
  const { contentHtml, toc } = await markdown('## 公式 $x+y$\n\n$$\n\\frac{1}{2}\n$$')
  expect(toc[0]?.text).toBe('公式 x+y')
  expect(contentHtml).toContain('class="katex-display"')
  expect(contentHtml.match(/class="katex"/g)).toHaveLength(2)
  expect(contentHtml.match(/href="\/assets\/reader\/katex.css"/g)).toHaveLength(1)
  expect((await markdown('`$x$`')).contentHtml).not.toContain('/assets/reader/')
})

test('不信任公式或原始 HTML，错误公式退回代码', async () => {
  const { contentHtml } = await markdown(
    '<script>bad()</script>\n\n$\\href{https://example.com}{bad}$\n\n$\\invalid{<img>}$',
  )
  expect(contentHtml).not.toMatch(/<script|<a |<img/)
  expect(contentHtml).toContain('<code class="language-math">\\invalid{&#x3C;img>')
})

test('Mermaid 源码转义且不经过 Shiki，普通代码仍高亮', async () => {
  const { contentHtml } = await markdown('```mermaid\ngraph LR\nA --> B\n<script>\n```\n\n```js\nlet x\n```')
  expect(contentHtml).toContain('<pre data-mermaid><code class="language-mermaid">graph LR\nA --> B')
  expect(contentHtml).not.toContain('<script>')
  expect(contentHtml.match(/class="shiki/g)).toHaveLength(1)
  expect(contentHtml).not.toContain('/assets/reader/')
})

test('代码高亮和纯文本回退保留换行、空行和缩进', async () => {
  const code = 'function log() {\n  const first = 1\n\n\tconsole.log(first)\n}'
  for (const lang of ['ts', 'unknown-language']) {
    const { contentHtml } = await markdown(`~~~${lang}\n${code}\n~~~`)
    expect(contentHtml).toContain('class="shiki')
    expect(contentHtml.replace(/<[^>]+>/g, '')).toBe(code)
  }
})

test('阅读器资源映射只包含本地脚本、样式及字体', () => {
  const names = ['mermaid.js', 'katex.css', 'KaTeX_Main-Regular.woff2']
  for (const file of [...names, 'private.txt', 'other.js']) writeFileSync(join(dir, file), '')
  expect(readerAssets(dir)).toEqual(new Map(names.map((name) => ['/assets/reader/' + name, join(dir, name)])))
})

const id = '00000000-0000-0000-0000-000000000000'
test('独立的本地视频、GIF 及行内链接使用正确的预览地址和去重引用', async () => {
  const text = `[视频](/media/${id}.mp4)\n\n![](/media/${id}.webm)\n\n![图](/media/${id}.gif)\n\n下载 [原片](/media/${id}.mp4)`
  for (const preview of [true, false]) {
    const prefix = (preview ? '/api/admin' : '') + '/media/' + id
    const { contentHtml, media } = await markdown(text, preview)
    expect(contentHtml).toContain(`<video src="${prefix}.mp4" controls playsinline preload="metadata"`)
    expect(contentHtml).toContain(`<video src="${prefix}.webm" controls`)
    expect(contentHtml).toContain(`<img src="${prefix}.gif"`)
    expect(contentHtml).toContain(`下载 <a href="${prefix}.mp4">原片</a>`)
    expect(media).toEqual([`${id}.mp4`, `${id}.webm`, `${id}.gif`])
  }
  const other = await markdown(`[外部](https://example.com/media/${id}.mp4)\n\n[错误](/media/bad.mp4)`)
  expect(other.contentHtml).not.toContain('<video')
  expect(other.media).toEqual([])
})

// 这里只验证容器识别与原样保存，样本不包含可播放的视频轨道。
const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d6f6f76', 'hex')
const webm = Buffer.from('1a45dfa3874282847765626d18538067ff', 'hex')
test('从文件内容识别 MP4 和 WebM，保留原始字节', async () => {
  for (const [type, buffer] of [
    ['mp4', mp4],
    ['webm', webm],
  ] as const) {
    const { url } = await upload(buffer)
    expect(url.endsWith('.' + type)).toBe(true)
    expect(imageName.test(url.slice(7))).toBe(true)
    expect(readFileSync(join(uploads(), url.slice(7)))).toEqual(buffer)
    expect(listMedia()).toContain(url)
  }
})

test('拒绝截断、非视频容器和超出各自大小限制的文件', async () => {
  const audio = Buffer.from(mp4)
  audio.write('M4A ', 8)
  for (const bad of [mp4.subarray(0, 12), webm.subarray(0, 10), audio, Buffer.from('video/mp4')])
    await expect(upload(bad)).rejects.toMatchObject({ statusCode: 422 })
  const large = Buffer.alloc(100 * 1024 * 1024 + 1)
  large.write('GIF89a')
  await expect(upload(large.subarray(0, 10 * 1024 * 1024 + 1))).rejects.toMatchObject({ statusCode: 413 })
  mp4.copy(large)
  await expect(upload(large)).rejects.toMatchObject({ statusCode: 413 })
  expect(listMedia()).toEqual([])
})

async function gif(frames: number) {
  const pixels = Buffer.alloc(3 * frames)
  for (let i = 0; i < frames; i++) pixels[3 * i + (i % 2)] = 255
  return sharp(pixels, {
    raw: { width: 1, height: frames, pageHeight: 1, channels: 3 },
  })
    .gif({
      delay: Array.from({ length: frames }, (_, i) => 100 + (i % 2) * 100),
      loop: 3,
    })
    .toBuffer()
}
test('GIF 重新编码后保留帧、延时和循环，拒绝过多帧', async () => {
  const { url } = await upload(Buffer.concat([await gif(2), Buffer.from('trailing bytes')]))
  expect(url.endsWith('.gif')).toBe(true)
  const out = readFileSync(join(uploads(), url.slice(7)))
  expect(out.includes('trailing bytes')).toBe(false)
  expect(await sharp(out).metadata()).toMatchObject({
    pages: 2,
    delay: [100, 200],
    loop: 3,
  })
  await expect(upload(await gif(257))).rejects.toMatchObject({
    statusCode: 422,
  })
  expect(listMedia()).toEqual([url])
})
