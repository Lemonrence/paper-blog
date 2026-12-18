import { createWriteStream, linkSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { open, rm, writeFile } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import Busboy, { type BusboyInstance } from '@fastify/busboy'
import sharp from 'sharp'
import { createError, getHeader, isError, type H3Event } from 'h3'
import { paths } from '../config'
import { imageName } from '../models'
import { serial } from '../database/schema'
export function uploads() {
  const path = join(paths().data, 'uploads')
  mkdirSync(path, { recursive: true })
  return path
}

export function listMedia() {
  return readdirSync(uploads())
    .filter((f) => imageName.test(f))
    .map((f) => '/media/' + f)
}

export const mediaTypes = {
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

// 只根据文件头识别容器。文件名和表单声明的类型都由客户端提供。
function videoType(buffer: Buffer, fileSize = buffer.length) {
  if (buffer.length < 16) return
  const header = buffer.readUInt32BE(0)
  if (buffer.toString('latin1', 4, 8) === 'ftyp') {
    // 图像、音频和 QuickTime 也能使用 ISO BMFF，需再检查主品牌。
    if (header < 16 || header % 4 || header > fileSize - 8) return
    if (/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(buffer.toString('latin1', 8, 12))) return '.mp4'
  }
  if (header !== 0x1a45dfa3) return
  // WebM 与 Matroska 共用 EBML 魔数，按变长字段定位头部后再检查 DocType。
  const width = Math.clz32(buffer[4]!) - 23
  if (width > 8) return
  let size = buffer[4]! & (0xff >> width)
  for (let i = 1; i < width; i++) size = size * 256 + buffer[4 + i]!
  const end = 4 + width + size
  if (size > 4096 || end + 4 > buffer.length) return
  if (
    buffer.subarray(4 + width, end).includes(Buffer.from('4282847765626d', 'hex')) &&
    buffer.readUInt32BE(end) === 0x18538067
  )
    return '.webm'
}

const MB = 1024 * 1024
const maxFile = 100 * MB
const maxBody = maxFile + MB

function checkImageSize(size: number) {
  if (size > 10 * MB) throw createError({ statusCode: 413, message: '图片不能超过 10 MB' })
}

async function encodeImage(buffer: Buffer) {
  checkImageSize(buffer.length)
  const options = { limitInputPixels: 32000000, failOn: 'error' } as const
  try {
    const image = sharp(buffer, options)
    const info = await image.metadata()
    if (info.format === 'gif') {
      // 先按单帧尺寸和帧数估算总像素，避免 libvips 过早解码整段动画。
      const frames = info.pages || 1
      if (frames > 256 || info.width * info.height * frames > options.limitInputPixels) throw Error()
      const out = await sharp(buffer, { ...options, animated: true })
        .timeout({ seconds: 10 })
        .gif({ keepDuplicateFrames: true, effort: 3 })
        .toBuffer()
      return { extension: '.gif', out }
    }
    if (!['webp', 'jpeg', 'png', 'heif'].includes(info.format || '')) throw Error()
    const out = await image
      .timeout({ seconds: 10 })
      .rotate()
      .resize({ width: 2560, withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer()
    return { extension: '.webp', out }
  } catch {
    throw createError({
      statusCode: 422,
      message: '请上传 JPEG、PNG、WebP、AVIF、GIF（总计不超过 3200 万像素，最多 256 帧）或 MP4、WebM 视频',
    })
  }
}

async function prepare(buffer: Buffer) {
  if (buffer.length > maxFile) throw createError({ statusCode: 413, message: '视频不能超过 100 MB' })
  const video = videoType(buffer)
  const { extension, out } = video ? { extension: video, out: buffer } : await encodeImage(buffer)
  if (extension === '.gif' && out.length > 10 * MB)
    throw createError({ statusCode: 413, message: 'GIF 转码后不能超过 10 MB' })
  return { extension, out }
}

export async function upload(buffer: Buffer) {
  const { extension, out } = await prepare(buffer)
  const name = randomUUID() + extension
  await writeFile(join(uploads(), name), out, { flag: 'wx' })
  return { url: '/media/' + name }
}

function multipart(event: H3Event) {
  const type = getHeader(event, 'content-type') || ''
  if (type.split(';')[0]?.trim().toLowerCase() !== 'multipart/form-data')
    throw createError({ statusCode: 415, message: '请使用文件上传表单' })
  const length = getHeader(event, 'content-length')
  if (length !== undefined && (!Number.isSafeInteger(Number(length)) || Number(length) <= 0 || Number(length) > maxBody))
    throw createError({ statusCode: 413, message: '请检查提交内容大小' })
  try {
    return new Busboy({
      headers: { 'content-type': type },
      limits: { parts: 1, files: 1, fields: 0, fileSize: maxFile },
    })
  } catch {
    throw createError({ statusCode: 400, message: '文件上传表单不完整' })
  }
}

async function spool(event: H3Event, parser: BusboyInstance, file: string) {
  const req = event.node.req
  const invalid = createError({ statusCode: 400, message: '请一次选择一个完整的媒体文件' })
  const tooLarge = createError({ statusCode: 413, message: '上传文件过大' })
  let bytes = 0
  const meter = new Transform({
    transform(chunk: Buffer, _, done) {
      bytes += chunk.length
      if (bytes > maxBody) done(tooLarge)
      else done(null, chunk)
    },
  })
  const cancel = new AbortController()
  let writing: Promise<void> | undefined
  let writeError: unknown
  parser.on('partsLimit', () => parser.destroy(invalid))
  parser.on('file', (field, stream) => {
    if (field !== 'file') {
      stream.on('error', () => parser.destroy(invalid))
      stream.resume()
      return
    }
    stream.once('limit', () => parser.destroy(tooLarge))
    const output = createWriteStream(file, { flags: 'wx', mode: 0o600 })
    writing = pipeline(stream, output, { signal: cancel.signal }).catch(error => {
      writeError = error
      parser.destroy(error)
    })
  })
  // 单独连接请求流，超限时仍能通过原连接返回 413。
  const stop = () => meter.destroy(invalid)
  req.once('error', stop)
  req.once('aborted', stop)
  try {
    await pipeline(req.pipe(meter), parser)
    if (!writing) throw invalid
    await writing
    if (writeError) throw writeError
  } catch (error) {
    cancel.abort()
    await writing
    if (isError(error)) throw error
    if (writeError && (writeError as NodeJS.ErrnoException).syscall)
      throw createError({ statusCode: 500, message: '无法写入媒体，请检查存储空间' })
    throw invalid
  } finally {
    req.off('error', stop)
    req.off('aborted', stop)
    req.unpipe(meter)
  }
}

async function prepareFile(tmp: string) {
  const handle = await open(tmp, 'r')
  let image: Buffer
  try {
    const { size } = await handle.stat()
    // EBML 头最多 4096 字节，另留 16 字节容纳魔数、长度和段标记。
    const header = Buffer.alloc(4112)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    const video = videoType(header.subarray(0, bytesRead), size)
    if (video) return video
    checkImageSize(size)
    image = await handle.readFile()
  } finally {
    await handle.close()
  }
  const { extension, out } = await prepare(image)
  await writeFile(tmp, out)
  return extension
}

let receiving = false
export async function receiveUpload(event: H3Event) {
  if (receiving) throw createError({ statusCode: 429, message: '正在处理另一个文件，请稍后重试' })
  const parser = multipart(event)
  mkdirSync(paths().data, { recursive: true, mode: 0o700 })
  const tmp = join(paths().data, '.upload-' + randomUUID())
  receiving = true
  try {
    await spool(event, parser, tmp)
    const name = randomUUID() + await prepareFile(tmp)
    // 接收和转码期间不占用全站写队列，媒体库只看得到完整文件。
    return await serial(async () => {
      linkSync(tmp, join(uploads(), name))
      unlinkSync(tmp)
      return { url: '/media/' + name }
    })
  } finally {
    try {
      await rm(tmp, { force: true })
    } finally {
      receiving = false
    }
  }
}
