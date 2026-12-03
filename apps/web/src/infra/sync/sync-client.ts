import {
  AppError,
  ErrorEnvelopeSchema,
  SyncHashSchema,
  SyncKeySchema,
  type ErrorCode,
  type SyncManifest,
} from '@code/contracts'

// 图片最大允许 10 MiB，和云端上传限制保持一致。
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
// 对齐云端图片 MIME 限制，拒绝可作为活动文档打开的 SVG。
export function isImageMime(value: string) {
  return (
    /^image\/[a-z0-9][a-z0-9.+-]*$/i.test(value) &&
    value.toLowerCase() !== 'image/svg+xml'
  )
}

// 上传前校验图片类型和大小。
export function requireImage(blob: Blob) {
  if (blob.size > MAX_IMAGE_BYTES)
    throw new AppError('FILE_TOO_LARGE', '图片不能超过 10 MiB')
  if (!blob.size || !isImageMime(blob.type))
    throw new AppError('VALIDATION_ERROR', '只能上传受支持的非空图片')
}

// 在发送和查找前校验图片内容地址。
export function requireHash(hash: string) {
  if (!SyncHashSchema.safeParse(hash).success)
    throw new AppError('VALIDATION_ERROR', '内容摘要无效')
}

// 将取消转换为项目统一的错误码。
export function requireActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new AppError('ABORTED', '同步请求已取消')
}

// 对一批读写限制为最多五个并发请求，并等待已经发出的操作结束。
export async function mapConcurrent<T, R>(
  items: readonly T[],
  map: (item: T) => Promise<R>,
) {
  const results: R[] = []
  const queue = items.entries()
  let failed = false
  const workers = Array.from({ length: Math.min(5, items.length) }, async () => {
    while (!failed) {
      const next = queue.next()
      if (next.done) return
      const [index, item] = next.value
      try {
        results[index] = await map(item)
      } catch (error) {
        failed = true
        throw error
      }
    }
  })
  const outcomes = await Promise.allSettled(workers)
  for (const outcome of outcomes)
    if (outcome.status === 'rejected') throw outcome.reason
  return results
}

// 默认使用本机代理，可用同源路径或指定的同步端点前缀。
export interface SyncClientOptions {
  getAgentUrl?: () => string | undefined
  getToken: () => string | null | undefined
  baseUrl?: string
  fetcher?: typeof fetch
}

// If-Match 只接受一个强 ETag，禁止弱校验器和通配符。
const strongETag = /^"[\x21\x23-\x7e\x80-\xff]*"$/

function readManifestETag(response: Response) {
  const etag = response.headers.get('ETag')
  if (etag === null || !strongETag.test(etag)) {
    void response.body?.cancel().catch(() => {})
    throw new AppError(
      'INTERNAL_ERROR',
      '同步清单响应缺少有效的 ETag',
      { status: response.status },
      502,
    )
  }
  return etag
}

// 对没有错误信封的兼容端点按 HTTP 状态构造错误码。
const statusCodes = new Map<number, ErrorCode>([
  [400, 'VALIDATION_ERROR'],
  [401, 'UNAUTHORIZED'],
  [403, 'FORBIDDEN'],
  [404, 'NOT_FOUND'],
  [409, 'SYNC_CONFLICT'],
  [413, 'FILE_TOO_LARGE'],
  [412, 'SYNC_CONFLICT'],
  [415, 'BINARY_FILE_UNSUPPORTED'],
  [429, 'RATE_LIMITED'],
])

// 从远端错误信封恢复结构化信息，兼容旧纯文本响应。
async function responseError(response: Response) {
  const raw: unknown = await response.json().catch(() => undefined)
  if (ErrorEnvelopeSchema.safeParse(raw).success)
    return AppError.fromEnvelope(raw, response.status)
  return new AppError(
    statusCodes.get(response.status) ?? 'INTERNAL_ERROR',
    '云端同步请求失败',
    undefined,
    response.status,
  )
}

// 等待指数退避间隔，取消时及时清理计时器和监听器。
function wait(delay: number, signal?: AbortSignal) {
  requireActive(signal)
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel)
      resolve()
    }, delay)
    // 取消排队的下一次重试。
    function cancel() {
      clearTimeout(timer)
      reject(new AppError('ABORTED', '同步请求已取消'))
    }
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

// 校验记录键后构造只包含已转义参数的相对地址。
function recordPath(key: string) {
  if (!SyncKeySchema.safeParse(key).success)
    throw new AppError('VALIDATION_ERROR', '同步记录键无效')
  return '/record?key=' + key
}

// 读取受大小限制的图片流，避免依赖服务端声明的长度。
async function readImage(response: Response, signal?: AbortSignal) {
  if (Number(response.headers.get('Content-Length')) > MAX_IMAGE_BYTES) {
    await response.body?.cancel().catch(() => {})
    throw new AppError('FILE_TOO_LARGE', '图片不能超过 10 MiB')
  }
  const mime = response.headers.get('Content-Type') ?? 'application/octet-stream'
  // 旧 Blob 存储可能以通用类型返回图片，由附件元数据补齐 MIME。
  if (!isImageMime(mime) && mime !== 'application/octet-stream') {
    await response.body?.cancel().catch(() => {})
    throw new AppError('BLOB_INTEGRITY_FAILED', '云端附件不是图片')
  }
  const reader = response.body?.getReader()
  const parts: BlobPart[] = []
  let size = 0
  if (reader) {
    try {
      while (true) {
        requireActive(signal)
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_IMAGE_BYTES)
          throw new AppError('FILE_TOO_LARGE', '图片不能超过 10 MiB')
        parts.push(new Uint8Array(value))
      }
    } catch (error) {
      await reader.cancel().catch(() => {})
      throw error
    } finally {
      reader.releaseLock()
    }
  }
  if (!size) throw new AppError('BLOB_INTEGRITY_FAILED', '云端图片为空')
  return new Blob(parts, { type: mime })
}

// 统一封装云端同步端点的鉴权、HTTP 行为与错误映射。
export class SyncClient {
  private readonly fetcher: typeof fetch

  constructor(private readonly options: SyncClientOptions) {
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
  }

  private get baseUrl() {
    if (this.options.baseUrl !== undefined)
      return this.options.baseUrl.replace(/\/+$/, '')
    const agentUrl = this.options.getAgentUrl?.() ?? ''
    return agentUrl.replace(/\/+$/, '') + '/api/sync'
  }

  // 每轮同步固定端点和令牌，避免设置变更时跨代理读写。
  forCurrentConnection() {
    const token = this.options.getToken()
    return new SyncClient({
      baseUrl: this.baseUrl,
      getToken: () => token,
      fetcher: this.fetcher,
    })
  }

  // 仅重试网络错误和 5xx，不重放无条件的清单覆盖。
  private async request<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => T | Promise<T>,
    { allowMissing = false, retry = true } = {},
  ): Promise<T> {
    const signal = init.signal ?? undefined
    const attempts = retry ? 3 : 1
    const token = this.options.getToken()?.trim()
    const url = this.baseUrl + path
    const headers = new Headers(init.headers)
    if (token) headers.set('X-Code-Token', token)
    for (let attempt = 0; ; attempt++) {
      requireActive(signal)
      try {
        const response = await this.fetcher(url, {
          ...init,
          headers,
          cache: 'no-store',
          redirect: 'error',
        })
        if (!response.ok && !(allowMissing && response.status === 404))
          throw await responseError(response)
        return await read(response)
      } catch (error) {
        requireActive(signal)
        const failure = AppError.isAppError(error)
          ? error
          : new AppError(
              'INTERNAL_ERROR',
              '云端同步网络请求中断',
              { cause: String(error) },
              503,
            )
        if (failure.status < 500 || attempt + 1 >= attempts) throw failure
        await wait(200 * 2 ** attempt, signal)
      }
    }
  }

  // 清单版本使用同一响应上的 COS ETag，404 表示清单尚不存在。
  getManifest(signal?: AbortSignal) {
    return this.request(
      '/manifest',
      { signal },
      async (response) => {
        if (response.status === 404) return null
        const etag = readManifestETag(response)
        return { raw: await response.text(), etag }
      },
      { allowMissing: true },
    )
  }

  // 单次写入只尝试一次，已有清单必须使用原样返回的 ETag。
  async putManifest(
    manifest: SyncManifest,
    expectedETag: string | null,
    signal?: AbortSignal,
  ) {
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (expectedETag === null) headers.set('If-None-Match', '*')
    else {
      if (!strongETag.test(expectedETag))
        throw new AppError('VALIDATION_ERROR', '同步清单更新需要有效的 ETag')
      headers.set('If-Match', expectedETag)
    }
    return this.request(
      '/manifest',
      { method: 'PUT', signal, headers, body: JSON.stringify(manifest) },
      readManifestETag,
      { retry: false },
    )
  }

  // 下载记录的原始 JSON 字符串以进行摘要校验。
  getRecord(key: string, signal?: AbortSignal) {
    return this.request(recordPath(key), { signal }, (response) => response.text())
  }

  // 上传不可变的内容寻址记录，重试只会写入相同字节。
  putRecord(hash: string, raw: string, signal?: AbortSignal) {
    requireHash(hash)
    return this.request(
      recordPath('record_' + hash),
      {
        method: 'PUT',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: raw,
      },
      () => undefined,
    )
  }

  // 检查指定摘要是否已经存在，404 是有效结果。
  hasBlob(hash: string, signal?: AbortSignal) {
    requireHash(hash)
    return this.request(
      '/blob?hash=' + hash,
      { method: 'HEAD', signal },
      (response) => response.ok,
      { allowMissing: true },
    )
  }

  // 发送大小和 MIME 已通过校验的图片。
  putBlob(hash: string, blob: Blob, signal?: AbortSignal) {
    requireHash(hash)
    requireImage(blob)
    return this.request(
      '/blob?hash=' + hash,
      { method: 'PUT', signal, headers: { 'Content-Type': blob.type }, body: blob },
      () => undefined,
    )
  }

  // 下载图片并统一报告附件不存在和传输错误。
  getBlob(hash: string, signal?: AbortSignal) {
    requireHash(hash)
    return this.request(
      '/blob?hash=' + hash,
      { signal },
      (response) => {
        if (response.status === 404)
          throw new AppError('BLOB_NOT_FOUND', '云端附件不存在')
        return readImage(response, signal)
      },
      { allowMissing: true },
    )
  }
}
