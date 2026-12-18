export class AuthConfigError extends Error {}

export function requestOrigin() {
  const production = process.env.NODE_ENV === 'production'
  const auth = process.env.BETTER_AUTH_URL
  const site = process.env.SITE_URL
  if (production && !auth) throw new AuthConfigError('请配置 BETTER_AUTH_URL。')
  function parse(value: string) {
    const url = URL.canParse(value) ? new URL(value) : null
    if (!url || (url.protocol !== 'https:' && (production || url.protocol !== 'http:')) ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new AuthConfigError('请使用站点根地址，生产环境须使用 HTTPS。')
    return url.origin
  }
  const origin = parse(auth || site || 'http://localhost:3317')
  if (site && parse(site) !== origin) throw new AuthConfigError('SITE_URL 与 BETTER_AUTH_URL 必须同源。')
  return origin
}
export function paths() {
  return {
    data: process.env.BLOG_DATA || 'data',
    theme: process.env.BLOG_THEME || 'themes/default',
    origin: requestOrigin(),
  }
}
