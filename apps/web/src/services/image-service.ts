import type { ImageAttachment, MessageContent } from '../models/types'
import { SyncService } from './sync'

// 先把图片放入 Blob，任务快照只记录可跨设备恢复的元数据。
export const uploadImage = async (
  file: File,
  sync: SyncService,
): Promise<ImageAttachment> => {
  if (!file.type.startsWith('image/')) throw new Error('只能添加图片附件')
  const hash = await sync.putBlob(file)
  return {
    type: 'attachment',
    hash,
    mime: file.type,
    name: file.name || '图片',
    size: file.size,
  }
}

export const imageContent = async (
  text: string,
  attachments: ImageAttachment[],
  sync: SyncService,
): Promise<MessageContent> => {
  if (!attachments.length) return text
  const parts: Exclude<MessageContent, string> = [{ type: 'text', text }]
  for (const attachment of attachments) {
    if (
      !/^[a-f0-9]{64}$/.test(attachment.hash) ||
      !/^image\/[a-zA-Z0-9.+-]+$/.test(attachment.mime)
    )
      throw new Error('图片附件信息无效')
    const blob = await sync.getBlob(attachment.hash)
    if (blob.size !== attachment.size)
      throw new Error('图片大小与附件信息不一致：' + attachment.name)
    // Blob 返回的类型可能为通用二进制，使用已保存的图片 MIME。
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('读取图片失败'))
      reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
      reader.readAsDataURL(new Blob([blob], { type: attachment.mime }))
    })
    parts.push({ type: 'image_url', image_url: { url } })
  }
  return parts
}
