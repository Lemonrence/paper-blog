import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const outdir = '.reader'
const math = fileURLToPath(import.meta.resolve('katex/dist/katex.min.css'))
// 发布清单只收录 WOFF2，打包前同步移除其他字体格式的引用。
const css = readFileSync(math, 'utf8').replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("[^"]+"\)/g, '')
await build({
  stdin: { contents: css, resolveDir: dirname(math), loader: 'css' },
  loader: { '.woff2': 'file' },
  assetNames: '[name]',
  bundle: true,
  minify: true,
  outfile: `${outdir}/katex.css`,
})

// Mermaid 会按需加载图表模块。打成单个文件，确保静态发布时不会漏掉依赖。
await build({
  stdin: {
    contents: "export { default } from 'mermaid'",
    resolveDir: process.cwd(),
  },
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  bundle: true,
  minify: true,
  outfile: `${outdir}/mermaid.js`,
})
