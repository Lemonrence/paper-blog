import { closeAdminStore, connect, serial, withStore } from '../database/schema'
import { publishDue } from '../services/articles'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { paths } from '../config'
export default defineNitroPlugin((app) => {
  if (existsSync(join(paths().data, 'blog.db'))) connect().db.close()
  let pending = false
  function tick() {
    if (pending || !existsSync(join(paths().data, 'blog.db'))) return
    pending = true
    void serial(() => withStore(publishDue))
      .catch(() => console.error('暂时无法处理定时发布'))
      .finally(() => {
        pending = false
      })
  }
  const timer = setInterval(tick, 30000)
  timer.unref()
  tick()
  app.hooks.hook('close', () => {
    clearInterval(timer)
    return serial(async () => closeAdminStore())
  })
})
