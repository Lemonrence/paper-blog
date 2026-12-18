export interface Site {
  title: string
  description: string
  home: string
}
export interface Summary {
  title: string
  description: string
  date: string
  url: string
  pinned?: boolean
  cover?: string
  category?: { name: string; url: string }
  tags: { name: string; url: string }[]
}
export interface PageModel {
  kind: 'index' | 'archive' | 'tag' | 'category' | 'post' | '404'
  site: Site
  title: string
  canonical: string
  posts: Summary[]
  post?: Summary & {
    contentHtml: string
    toc: { id: string; text: string }[]
    wordCount: number
    readingMinutes: number
  }
  tag?: string
  previous?: string
  next?: string
}
export interface Theme {
  render: (model: PageModel) => string
  assets: string[]
}
