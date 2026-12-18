import { randomUUID } from 'node:crypto'
import { createError, defineEventHandler, getHeader, getQuery, readBody, setResponseStatus } from 'h3'
import { z } from 'zod'
import { requireAdmin } from '../../auth'
import { serial, withStore } from '../../database/schema'
import { adminHeaders, bodyFormat, checkOrigin, operationError, validBodySize } from '../../http'
import { createBackup, listBackups, restoreBackup, verifyBackup } from '../../services/backups'

const id = z.string().regex(/^[a-f0-9]{64}$/)
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create') }),
  z.strictObject({ action: z.literal('verify'), id }),
  z.strictObject({ action: z.literal('restore'), id, confirm: z.literal('恢复') }),
])

type Command = z.infer<typeof command>
function execute(op: Command) {
  return serial(async () => {
    try {
      if (op.action === 'verify') return await verifyBackup(op.id)
      return await withStore(async store => op.action === 'create' ? createBackup(store) : restoreBackup(store, op.id))
    } catch (e) {
      operationError(e, '操作失败，请检查存储空间、媒体文件和当前主题后重试。')
    }
  })
}
interface Task {
  id: string
  action: Command['action']
  result?: Awaited<ReturnType<typeof execute>>
  error?: unknown
}
const tasks = new Map<string, Task>()
let running: Task | undefined

export default defineEventHandler(async event => {
  adminHeaders(event)
  await requireAdmin(event)
  if (event.method !== 'GET' || getHeader(event, 'origin')) checkOrigin(event)
  if (event.method === 'GET') {
    const id = getQuery(event).task
    if (id === undefined) return { ...listBackups(), running: running?.action }
    const task = typeof id === 'string' && tasks.get(id)
    if (!task) throw createError({ statusCode: 404, message: '操作记录已失效，请刷新并核对快照与站点状态。' })
    if (task.error) throw task.error
    return task.result ? { done: true, result: task.result } : { done: false, action: task.action }
  }
  if (event.method !== 'POST') throw createError({ statusCode: 405 })

  if (!validBodySize(event, 1024) || bodyFormat(event) !== 'application/json')
    throw createError({ statusCode: 400, message: '请通过写作台选择快照。' })
  const body = command.safeParse(await readBody(event))
  if (!body.success) throw createError({ statusCode: 400, message: '请检查快照编号和确认文字。' })
  if (running) throw createError({ statusCode: 409, message: '服务器正在处理快照，请稍后刷新。' })
  if (getHeader(event, 'prefer') !== 'respond-async') return execute(body.data)
  // 大媒体库可能超过反代等待时间。轮询只读任务状态，不能再次提交恢复命令。
  const task: Task = { id: randomUUID(), action: body.data.action }
  running = task
  if (tasks.size >= 16) tasks.delete(tasks.keys().next().value!)
  tasks.set(task.id, task)
  void execute(body.data).then(
    result => { task.result = result },
    error => { task.error = error },
  ).finally(() => { running = undefined })
  setResponseStatus(event, 202)
  return { task: task.id }
})
