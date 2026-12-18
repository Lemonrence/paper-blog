import { defineNuxtConfig } from 'nuxt/config'

const themeInitScript = `(function(){try{var s=localStorage.getItem('limerence-theme');var e=(s==='light'||s==='dark')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');if(s==='light'||s==='dark')document.documentElement.setAttribute('data-theme',s);document.documentElement.setAttribute('data-effective-theme',e);document.documentElement.classList.toggle('dark',e==='dark');}catch(_e){}})()`

export default defineNuxtConfig({
  compatibilityDate: '2025-12-01',
  devtools: { enabled: false },
  ssr: false,
  components: [{ path: '~/components', pathPrefix: false }],
  app: {
    head: {
      htmlAttrs: { lang: 'zh-CN' },
      title: '写作台 · Limerence',
      meta: [
        { name: 'robots', content: 'noindex,nofollow' },
        { name: 'color-scheme', content: 'light dark' },
      ],
      link: [
        {
          rel: 'icon',
          type: 'image/svg+xml',
          href: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%231C1C1A' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 6v12h8'/%3E%3C/svg%3E",
        },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap',
        },
      ],
      script: [{ innerHTML: themeInitScript }],
    },
  },
  telemetry: false,
  vite: {
    server: {
      fs: {
        deny: [
          '**/.env*',
          '**/.git/**',
          '**/data/**',
          '**/.tools/**',
          '**/backups/**',
          '**/exports/**',
          '**/*.{crt,pem,db}',
        ],
      },
    },
  },
  nitro: {
    preset: 'node-server',
    externals: { external: ['sharp', '@node-rs/argon2', 'shiki', 'handlebars'] },
  },
  routeRules: { '/admin/**': { headers: { 'cache-control': 'private, no-store' } } },
})
