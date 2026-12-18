import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { createApp, defineEventHandler, toNodeListener, type H3Event } from 'h3'
import sharp from 'sharp'
import { listMedia, receiveUpload, uploads } from '../server/services/media'
import { sendMedia } from '../server/services/stream'

let dir: string
let server: Server
let address: string
const name = '00000000-0000-0000-0000-000000000000.mp4'
const start = '--blog\r\nContent-Disposition: form-data; name="file"; filename="video.mp4"\r\n\r\n'
const end = '\r\n--blog--\r\n'
const header = Buffer.from('000000186674797069736f6d0000020069736f6d6d703432000000086d6f6f76', 'hex')
const mb = 1024 * 1024

function request(req: Readable) {
  return { node: { req: Object.assign(req, { headers: { 'content-type': 'multipart/form-data; boundary=blog' } }) } } as H3Event
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'blog-upload-'))
  vi.stubEnv('BLOG_DATA', dir)
  const app = createApp()
  app.use(defineEventHandler(event => event.method === 'POST' ? receiveUpload(event) : sendMedia(event, name)))
  server = createServer(toNodeListener(app))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const info = server.address()
  if (!info || typeof info === 'string') throw Error('测试服务未启动')
  address = 'http://127.0.0.1:' + info.port
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve()))
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

test('分块上传边读边写，接收中不占用媒体名称，且只允许一个请求写临时文件', async () => {
  const input = new PassThrough()
  const upload = receiveUpload(request(input))
  input.write(start)
  input.write(header)
  input.write(Buffer.alloc(mb))
  await vi.waitFor(() => {
    const tmp = readdirSync(dir).find(file => file.startsWith('.upload-'))
    expect(tmp && statSync(join(dir, tmp)).size).toBeGreaterThan(0)
  })
  expect(listMedia()).toEqual([])
  await expect(receiveUpload(request(Readable.from([])))).rejects.toMatchObject({ statusCode: 429 })
  input.end(end)
  const { url } = await upload
  expect(url.endsWith('.mp4')).toBe(true)
  const file = join(uploads(), url.slice(7))
  expect(statSync(file)).toMatchObject({ size: header.length + mb, nlink: 1 })
  expect(readFileSync(file).subarray(0, header.length)).toEqual(header)
  expect(readdirSync(dir)).toEqual(['uploads'])
})

test('文件超额、表单中断不会写入媒体或阻塞后续正常上传', async () => {
  const partial = request(Readable.from([Buffer.from(start), header]))
  await expect(receiveUpload(partial)).rejects.toMatchObject({ statusCode: 400 })
  const over = request(Readable.from([Buffer.from(start), Buffer.alloc(10 * mb + 1), Buffer.from(end)]))
  await expect(receiveUpload(over)).rejects.toMatchObject({ statusCode: 413 })
  expect(readdirSync(dir)).toEqual([])
  const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#108aef' } }).png().toBuffer()
  const body = new FormData()
  body.append('file', new Blob([new Uint8Array(image)]), 'a.png')
  const result = await fetch(address, { method: 'POST', body })
  expect(result.status).toBe(200)
  expect(listMedia()).toEqual([expect.stringMatching(/\.webp$/)])
})

test('按实际读取的表单字节数限制没有声明长度的上传', async () => {
  const chunk = Buffer.alloc(mb)
  function* body() {
    yield Buffer.from(start)
    yield header
    yield Buffer.from(end)
    for (let i = 0; i < 101; i++) yield chunk
  }
  await expect(receiveUpload(request(Readable.from(body(), { objectMode: false })))).rejects.toMatchObject({ statusCode: 413 })
  expect(readdirSync(dir)).toEqual([])
})

test('100 MiB 视频按原字节提交，超出文件上限一个字节时清理临时文件', async () => {
  const chunk = Buffer.alloc(256 * 1024)
  function video(excess: number) {
    function* body() {
      yield Buffer.from(start)
      yield header
      yield chunk.subarray(header.length - excess)
      for (let i = 1; i < 400; i++) yield chunk
      yield Buffer.from(end)
    }
    return request(Readable.from(body(), { objectMode: false }))
  }
  const { url } = await receiveUpload(video(0))
  expect(statSync(join(uploads(), url.slice(7))).size).toBe(100 * mb)
  await expect(receiveUpload(video(1))).rejects.toMatchObject({ statusCode: 413 })
  expect(listMedia()).toEqual([url])
  expect(readdirSync(dir)).toEqual(['uploads'])
}, 30000)

test('Range 支持开放区间、后缀、越界截断和无法满足的区间', async () => {
  writeFileSync(join(uploads(), name), '01234567')
  for (const [range, status, span, data] of [
    ['bytes=0-', 206, 'bytes 0-7/8', '01234567'],
    ['bytes=2-99', 206, 'bytes 2-7/8', '234567'],
    ['bytes=-2', 206, 'bytes 6-7/8', '67'],
    ['bytes=1-3', 206, 'bytes 1-3/8', '123'],
    ['bytes=9-', 416, 'bytes */8', null],
    ['bytes=4-3', 416, 'bytes */8', null],
    ['bytes=0-1,4-6', 200, null, '01234567'],
  ] as const) {
    const result = await fetch(address, { headers: { range } })
    expect(result.status).toBe(status)
    expect(result.headers.get('content-range')).toBe(span)
    if (data !== null) expect(await result.text()).toBe(data)
    else await result.body?.cancel()
  }
  const head = await fetch(address, { method: 'HEAD' })
  expect(head.headers.get('content-length')).toBe('8')
})

test('媒体丢失返回 404，空文件返回零字节并正确处理 Range', async () => {
  expect((await fetch(address)).status).toBe(404)
  writeFileSync(join(uploads(), name), '')
  const empty = await fetch(address)
  expect(empty.status).toBe(200)
  expect(empty.headers.get('content-length')).toBe('0')
  expect(await empty.text()).toBe('')
  const partial = await fetch(address, { headers: { range: 'bytes=0-' } })
  expect(partial.status).toBe(416)
  expect(partial.headers.get('content-range')).toBe('bytes */0')
})
