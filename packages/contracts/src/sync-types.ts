// 清单只记录云端条目的内容摘要。
export type SyncManifest = Record<string, string>

// 附件正文放在对象存储，消息中只保存元信息。
export interface Attachment {
  type: 'attachment'
  hash: string
  mime: string
  name: string
  size: number
}
