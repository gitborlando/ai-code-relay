import { createHash } from 'node:crypto'
import { AppError, SyncHashSchema, SyncKeySchema } from '@code/contracts'
import { Hono, type Context } from 'hono'
import { checkAbort, WriteQueue } from '../fs/write-queue.js'
import { CosClient } from './cos-client.js'

const MANIFEST_PATH = 'manifest.json'
const MAX_BLOB_BYTES = 10 * 1024 * 1024
const manifestWrites = new WriteQueue()
const strongETag = /^"[\x21\x23-\x7e\x80-\xff]*"$/
const jsonDecoder = new TextDecoder('utf-8', { fatal: true })

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')

// 保留旧版记录键，但禁止通过记录接口访问保留的清单键。
function recordKey(key: string | undefined) {
  if (!key || key === 'sync_manifest' || !SyncKeySchema.safeParse(key).success)
    throw new AppError('VALIDATION_ERROR', '同步键无效')
  return key
}

// 图片只允许小写 SHA-256 内容地址。
function blobHash(hash: string | undefined) {
  if (!hash || !SyncHashSchema.safeParse(hash).success)
    throw new AppError('VALIDATION_ERROR', '摘要无效')
  return hash
}

// 仅校验 JSON 语法，存储与哈希计算都使用未经转换的请求字节。
async function readJsonBytes(request: Request) {
  try {
    const bytes = new Uint8Array(await request.arrayBuffer())
    JSON.parse(jsonDecoder.decode(bytes))
    return bytes
  } catch {
    checkAbort(request.signal)
    throw new AppError('VALIDATION_ERROR', '请求格式无效')
  }
}

// 拒绝可作为同源活动文档打开的 SVG，并去除 MIME 参数。
function imageType(value: string | null) {
  const mime = value?.split(';', 1)[0]?.trim().toLowerCase()
  if (mime && /^image\/[a-z0-9][a-z0-9.+-]*$/.test(mime) && mime !== 'image/svg+xml')
    return mime
}

// 按实际读取的字节计数，缓冲区始终限制在 10 MiB 以内。
async function readBlobBytes(request: Request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BLOB_BYTES)
    throw new AppError('FILE_TOO_LARGE', '图片超过 10 MiB')
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  let body = new Uint8Array()
  let length = 0
  try {
    while (true) {
      checkAbort(request.signal)
      const { done, value } = await reader.read()
      if (done) return body.subarray(0, length)
      const nextLength = length + value.byteLength
      if (nextLength > MAX_BLOB_BYTES)
        throw new AppError('FILE_TOO_LARGE', '图片超过 10 MiB')
      if (nextLength > body.byteLength) {
        const resized = new Uint8Array(
          Math.min(MAX_BLOB_BYTES, Math.max(nextLength, body.byteLength * 2)),
        )
        resized.set(body)
        body = resized
      }
      body.set(value, length)
      length = nextLength
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    checkAbort(request.signal)
    if (AppError.isAppError(error)) throw error
    throw new AppError('VALIDATION_ERROR', '无法读取图片内容')
  } finally {
    reader.releaseLock()
  }
}

// 响应头只取 COS 返回的强 ETag，清单必须有可用于后续条件写的真实版本。
function objectETag(response: Response, required: boolean) {
  const tag = response.headers.get('ETag')
  if (tag && strongETag.test(tag)) return tag
  if (required) {
    void response.body?.cancel().catch(() => {})
    throw new AppError('INTERNAL_ERROR', 'COS 未返回有效的清单 ETag', undefined, 502)
  }
}

// 只输出本地设置的安全头和已校验的 ETag，避免透传对象自带的其他元数据。
function objectHeaders(response: Response, contentType?: string, manifest = false) {
  const tag = objectETag(response, manifest)
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    ...(contentType && { 'Content-Type': contentType }),
    ...(tag && { ETag: tag }),
  }
}

async function readObject(c: Context, path: string, contentType?: string) {
  const client = new CosClient()
  const { method, signal } = c.req.raw
  // Hono 将 HEAD 调度至 GET 处理器，使用原始方法避免下载对象正文。
  const head = method === 'HEAD'
  const object = head
    ? await client.headObject(path, signal)
    : await client.getObject(path, signal)
  const mime =
    contentType ??
    imageType(object.headers.get('Content-Type')) ??
    'application/octet-stream'
  return c.newResponse(
    head ? null : object.body,
    200,
    objectHeaders(object, mime, path === MANIFEST_PATH),
  )
}

function writeResponse(c: Context, response: Response, manifest = false) {
  const headers = objectHeaders(response, undefined, manifest)
  void response.body?.cancel().catch(() => {})
  return c.body(null, 204, headers)
}

// 创建只允许通配条件，更新只允许单个强 ETag。
function manifestCondition(headers: Headers) {
  const ifMatch = headers.get('If-Match')
  const ifNoneMatch = headers.get('If-None-Match')
  if (ifMatch === null && ifNoneMatch === '*')
    return { ifNoneMatch, forbidOverwrite: true }
  if (ifNoneMatch === null && ifMatch !== null && strongETag.test(ifMatch))
    return { ifMatch }
  throw new AppError(
    'VALIDATION_ERROR',
    '清单写入必须提供单个强 If-Match ETag 或 If-None-Match: *',
  )
}

function manifestConflict() {
  return new AppError('SYNC_CONFLICT', '同步清单已变化', undefined, 412)
}

// 将清单的 HEAD 校验和写入放在同一进程队列中，跨代理的原子更新取决于 COS。
async function putManifest(c: Context) {
  const request = c.req.raw
  const condition = manifestCondition(request.headers)
  const client = new CosClient()
  const bytes = await readJsonBytes(request)
  const { signal } = request
  return manifestWrites.run(
    MANIFEST_PATH,
    async () => {
      if (condition.ifMatch !== undefined) {
        const current = await client
          .headObject(MANIFEST_PATH, signal)
          .catch((error: unknown) => {
            if (AppError.isAppError(error) && error.code === 'NOT_FOUND')
              throw manifestConflict()
            throw error
          })
        if (objectETag(current, true) !== condition.ifMatch) throw manifestConflict()
      }
      checkAbort(signal)
      const result = await client.putObject(MANIFEST_PATH, bytes, {
        ...condition,
        contentType: 'application/json',
        signal,
      })
      return writeResponse(c, result, true)
    },
    signal,
  )
}

// 供本机代理挂载至 /api/sync。
export const syncRoutes = new Hono()
  .get('/manifest', (c) => readObject(c, MANIFEST_PATH, 'application/json'))
  .put('/manifest', putManifest)
  .get('/record', (c) =>
    readObject(
      c,
      `records/${recordKey(c.req.query('key'))}.json`,
      'application/json',
    ),
  )
  .put('/record', async (c) => {
    const key = recordKey(c.req.query('key'))
    const client = new CosClient()
    const bytes = await readJsonBytes(c.req.raw)
    const expectedHash = /^record_([a-f0-9]{64})$/.exec(key)?.[1]
    if (expectedHash && sha256(bytes) !== expectedHash)
      throw new AppError('SYNC_HASH_MISMATCH', '记录摘要与同步键不匹配')
    return writeResponse(
      c,
      await client.putObject(`records/${key}.json`, bytes, {
        contentType: 'application/json',
        signal: c.req.raw.signal,
      }),
    )
  })
  .get('/blob', (c) => readObject(c, 'blobs/' + blobHash(c.req.query('hash'))))
  .put('/blob', async (c) => {
    const hash = blobHash(c.req.query('hash'))
    const request = c.req.raw
    const mime = imageType(request.headers.get('Content-Type'))
    if (!mime) throw new AppError('BINARY_FILE_UNSUPPORTED', '不支持该图片类型')
    const client = new CosClient()
    const bytes = await readBlobBytes(request)
    if (!bytes.byteLength) throw new AppError('VALIDATION_ERROR', '图片内容为空')
    if (sha256(bytes) !== hash)
      throw new AppError('BLOB_INTEGRITY_FAILED', '内容摘要不匹配')
    return writeResponse(
      c,
      await client.putObject('blobs/' + hash, bytes, {
        contentType: mime,
        signal: request.signal,
      }),
    )
  })
