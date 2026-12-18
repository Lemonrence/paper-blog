import { open } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { getHeader, createError, setHeader, setResponseStatus, sendStream, type H3Event } from 'h3'
import { uploads, mediaTypes } from './media'
import { imageName } from '../models'
const types: Record<string, string> = mediaTypes
export async function sendMedia(event: H3Event, name: string, dir = uploads()) {
  if (!imageName.test(name)) throw createError({ statusCode: 404 })
  // 文件可能在请求期间被移除，用同一描述符确定长度并发送数据。
  const file = await open(join(dir, name), 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw createError({ statusCode: 404 })
    throw error
  })
  try {
    const { size } = await file.stat()
    setHeader(event, 'accept-ranges', 'bytes')
    const range = getHeader(event, 'range')?.match(/^bytes=(\d*)-(\d*)$/i)
    let start = 0, end = size - 1
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]))
      if (start > end) {
        setHeader(event, 'content-range', `bytes */${size}`)
        throw createError({ statusCode: 416 })
      }
      setResponseStatus(event, 206)
      setHeader(event, 'content-range', `bytes ${start}-${end}/${size}`)
    }
    setHeader(event, 'content-type', types[extname(name)]!)
    setHeader(event, 'content-length', end - start + 1)
    if (!size || event.method === 'HEAD') return ''
    const reader = file.createReadStream({ start, end, autoClose: false })
    const stop = () => {
      if (!reader.readableEnded) reader.destroy(new Error('媒体连接已关闭'))
    }
    event.node.res.once('close', stop)
    try {
      return await sendStream(event, reader)
    } finally {
      event.node.res.off('close', stop)
    }
  } finally {
    await file.close()
  }
}
