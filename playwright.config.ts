import { defineConfig } from '@playwright/test'
export default defineConfig({
  timeout: 90000,
  outputDir: process.env.BLOG_TEST_OUTPUT || 'test-results',
  workers: 1,
  use: { baseURL: 'http://localhost:3317', channel: process.platform === 'win32' ? 'chrome' : undefined },
  webServer: process.env.CI
    ? {
        command: 'pnpm dev',
        env: { BLOG_DATA: process.env.BLOG_TEST_DATA || '.tools/qa' },
        url: 'http://localhost:3317/admin',
        reuseExistingServer: false,
      }
    : undefined,
})
