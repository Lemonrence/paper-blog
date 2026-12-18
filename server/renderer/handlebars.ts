import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Handlebars from 'handlebars'
import type { PageModel } from '../../shared/page-model'

// 主题是受信任的本地代码。资源会按原名发布到 /assets/，每一级目录都要检查。
function publicFile(dir: string, name: unknown): string {
  if (typeof name !== 'string' || !name) throw new Error('Invalid theme asset name')
  const parts = name.split('/')
  let path = dir
  for (const [i, part] of parts.entries()) {
    if (
      !/^[\w-][\w.-]*$/.test(part) ||
      part.endsWith('.') ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
    ) {
      throw new Error(`Invalid theme asset: ${name}`)
    }
    path = join(path, part)
    const stat = lstatSync(path)
    if (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error(`Expected a regular theme asset without symlinks: ${name}`)
    }
  }
  return name
}

export function loadTheme(dir: string) {
  const read = (file: string) => readFileSync(join(dir, file), 'utf8')
  const manifest = JSON.parse(read('theme.json'))
  if (manifest?.apiVersion !== 1) {
    throw new Error(`Unsupported theme apiVersion: ${manifest?.apiVersion} (expected 1)`)
  }
  if (!Array.isArray(manifest.assets)) throw new Error('theme.json: expected an assets array')
  const assets: string[] = manifest.assets.map((name: unknown) => publicFile(dir, name))

  const engine = Handlebars.create()
  engine.registerHelper('eq', (a, b) => a === b)
  engine.registerHelper('or', (a, b) => a || b)
  engine.registerHelper('byYear', (posts: PageModel['posts']) => {
    const years = new Map<string, PageModel['posts']>()
    for (const post of posts) {
      const year = post.date.slice(0, 4)
      if (!years.has(year)) years.set(year, [])
      years.get(year)!.push(post)
    }
    return Array.from(years, ([year, entries]) => ({ year, entries }))
  })
  engine.registerHelper('monthDay', (date: string) => date.slice(5).replace('-', '.'))

  const partials = join(dir, 'partials')
  if (existsSync(partials)) {
    for (const file of readdirSync(partials, { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.html')) {
        engine.registerPartial(file.name.slice(0, -5), read(`partials/${file.name}`))
      }
    }
  }
  const index = engine.compile<PageModel>(read('index.html'))
  const post = engine.compile<PageModel>(read('post.html'))
  return {
    assets,
    render(model: PageModel): string {
      return model.kind === 'post' ? post(model) : index(model)
    },
  }
}
