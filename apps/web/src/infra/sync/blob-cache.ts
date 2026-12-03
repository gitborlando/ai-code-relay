import {
  AppError,
  ImageAttachmentSchema,
  type ImageAttachment,
} from '@code/contracts'
import {
  readLocalAttachment,
  saveLocalAttachment,
} from '../persistence/local-attachments'
import { sha256 } from './crypto'
import {
  isImageMime,
  MAX_IMAGE_BYTES,
  requireActive,
  requireHash,
  requireImage,
  type SyncClient,
} from './sync-client'

// 隔离内容寻址缓存和其他 Cache API 条目。
const cacheName = 'code-sync-images-v2'
// 限制 Data URL 长期占用的内存量。
const maxDataUrlBytes = 16 * 1024 * 1024

// 以标准 FileReader 编码图片，支持停止正在编码的附件。
function encodeImage(blob: Blob, signal?: AbortSignal) {
  requireActive(signal)
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    // 释放取消监听并返回编码内容或统一错误。
    const finish = () => {
      signal?.removeEventListener('abort', cancel)
      if (signal?.aborted) reject(new AppError('ABORTED', '图片读取已取消'))
      else if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new AppError('INTERNAL_ERROR', '无法读取图片'))
    }
    // 中断本次图片编码。
    const cancel = () => reader.abort()
    reader.onloadend = finish
    signal?.addEventListener('abort', cancel, { once: true })
    reader.readAsDataURL(blob)
  })
}

// 按 SHA-256 永久缓存云端附件，另用有界 LRU 缓存 Data URL。
export class BlobCache {
  // Cache API 不可用或单次写入失败时，保留内存副本。
  private readonly fallback = new Map<string, Blob>()
  // Map 的迭代顺序记录 Data URL 的最近使用顺序。
  private readonly dataUrls = new Map<string, string>()
  // 缓存字符串占用的估算字节数。
  private dataUrlBytes = 0
  // 首次需要本地读写时才打开缓存。
  private cache?: Promise<Cache | undefined>

  // 所有云端操作均通过带鉴权的同步客户端。
  constructor(private readonly client: SyncClient) {}

  // 使用同源合成 URL 作为缓存键，不会对该地址发出网络请求。
  private cacheKey(hash: string) {
    return new URL('/__code_sync_blob__/' + hash, globalThis.location.origin).href
  }

  // 在浏览器禁用 Cache API 或存储异常时自动回退。
  private openCache() {
    return (this.cache ??= Promise.resolve()
      .then(() => globalThis.caches?.open(cacheName))
      .catch(() => undefined))
  }

  // 仅在缓存入口已完成校验后写入字节。
  private async store(hash: string, blob: Blob) {
    try {
      const cache = await this.openCache()
      if (cache) {
        await cache.put(this.cacheKey(hash), new Response(blob))
        this.fallback.delete(hash)
        return
      }
    } catch {
      // 配额限制等情况下仍可使用内存中的图片。
    }
    this.fallback.set(hash, blob)
  }

  // 上传前检查大小、媒体类型及远端存在性，并返回领域附件描述。
  async upload(file: File, signal?: AbortSignal): Promise<ImageAttachment> {
    requireActive(signal)
    requireImage(file)
    const { hash } = await saveLocalAttachment(file)
    try {
      if (!(await this.client.hasBlob(hash, signal)))
        await this.client.putBlob(hash, file, signal)
    } catch (error) {
      // 未启用云同步时，仍可用本机图片完成任务。
      if (!AppError.isAppError(error) || ![401, 503].includes(error.status))
        throw error
    }
    requireActive(signal)
    await this.store(hash, file)
    return {
      type: 'attachment',
      hash,
      name: file.name || '图片',
      mime: file.type,
      size: file.size,
    }
  }

  // 本地命中时零网络请求，远端返回的内容需通过 SHA-256 校验。
  async getBlob(hash: string, signal?: AbortSignal): Promise<Blob> {
    requireActive(signal)
    requireHash(hash)
    const fallback = this.fallback.get(hash)
    if (fallback) return fallback
    const local = await readLocalAttachment(hash)
    requireActive(signal)
    if (local) return local
    const cached = await this.openCache()
      .then(async (cache) => {
        const response = await cache?.match(this.cacheKey(hash))
        return response?.blob()
      })
      .catch(() => undefined)
    requireActive(signal)
    if (cached) return cached

    // 同源升级时仍可读取旧名称下已缓存的图片。
    const previous = await globalThis.caches
      ?.match('/__council_sync_blob__/' + hash, {
        cacheName: 'council-sync-images-v2',
      })
      .then((response) => response?.blob())
      .catch(() => undefined)
    requireActive(signal)
    if (previous && (await sha256(previous)) === hash) {
      requireActive(signal)
      await this.store(hash, previous)
      return previous
    }
    const blob = await this.client.getBlob(hash, signal)
    if ((await sha256(blob)) !== hash)
      throw new AppError('BLOB_INTEGRITY_FAILED', '云端图片摘要与地址不一致', {
        hash,
      })
    requireActive(signal)
    await this.store(hash, blob)
    return blob
  }

  // 比对附件信息后编码，用摘要和 MIME 与大小区分缓存条目。
  async toDataUrl(
    attachment: ImageAttachment,
    signal?: AbortSignal,
  ): Promise<string> {
    requireActive(signal)
    if (
      !ImageAttachmentSchema.safeParse(attachment).success ||
      !isImageMime(attachment.mime) ||
      !attachment.size
    )
      throw new AppError('VALIDATION_ERROR', '图片附件信息无效')
    if (attachment.size > MAX_IMAGE_BYTES)
      throw new AppError('FILE_TOO_LARGE', '图片不能超过 10 MiB')
    const key = [attachment.hash, attachment.mime, attachment.size].join(':')
    const cached = this.dataUrls.get(key)
    if (cached) {
      this.dataUrls.delete(key)
      this.dataUrls.set(key, cached)
      return cached
    }
    const blob = await this.getBlob(attachment.hash, signal)
    if (blob.size !== attachment.size)
      throw new AppError('BLOB_INTEGRITY_FAILED', '图片大小与附件信息不一致', {
        hash: attachment.hash,
      })
    const url = await encodeImage(blob.slice(0, blob.size, attachment.mime), signal)
    // 估算 UTF-16 大小，超出预算的大图片不占用 LRU。
    const bytes = url.length * 2
    if (bytes > maxDataUrlBytes || this.dataUrls.has(key)) return url
    this.dataUrls.set(key, url)
    this.dataUrlBytes += bytes
    for (const [oldKey, oldUrl] of this.dataUrls) {
      if (this.dataUrlBytes <= maxDataUrlBytes) break
      this.dataUrls.delete(oldKey)
      this.dataUrlBytes -= oldUrl.length * 2
    }
    return url
  }
}
