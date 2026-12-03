import {
  type ImageAttachment,
  type LlmContent,
  type LlmMessage,
  type LocalRoot,
  type Message,
  type MessageAttachment,
  type Role,
} from '@code/contracts'
import type { SettingsModel, TaskModel } from '../domain'
import { attachmentContext } from '../infra/persistence/local-attachments'
import { requireRunning } from './tool-registry'
import type { Stage } from './types'

// 读取已缓存的图片内容。
export interface ContextImages {
  toDataUrl(attachment: ImageAttachment, signal?: AbortSignal): Promise<string>
}

// 统一展开本机文件引用，不封装具体代理实现。
export interface ContextReferences {
  expand(
    text: string,
    workspaceId: string,
    roots: LocalRoot[],
    signal?: AbortSignal,
  ): Promise<{ text: string; warning: string }>
}

// 拼接单次运行的必要上下文。
interface ContextInput {
  task: TaskModel
  workspaceId: string
  settings: SettingsModel
  role: Role
  stage: Stage
  roots: LocalRoot[]
  prompt: string
  extra?: string
  history?: readonly Message[]
  attachments?: MessageAttachment[]
  signal: AbortSignal
}

// 附件按内容去重，目录按导入时的文件清单区分。
function attachmentKey(attachment: MessageAttachment) {
  return attachment.type === 'folder'
    ? JSON.stringify([
        attachment.name,
        ...attachment.files.map(({ hash, name }) => [hash, name]),
      ])
    : attachment.hash
}

// 把系统角色、可用目录、历史与用户输入转换成聊天协议。
export class ContextAssembler {
  // 图片读取和文件引用由基础设施提供。
  constructor(
    private readonly images: ContextImages,
    private readonly references: ContextReferences,
  ) {}

  // 将附件变成模型请求的图片片段。
  private async content(
    text: string,
    attachments: readonly MessageAttachment[],
    signal: AbortSignal,
  ): Promise<LlmContent> {
    if (!attachments.length) return text
    const body = text + (await attachmentContext(attachments))
    const images = attachments.filter(
      (attachment) => attachment.type === 'attachment',
    )
    if (!images.length) return body
    const parts: Exclude<LlmContent, string> = [{ type: 'text', text: body }]
    for (const attachment of images) {
      requireRunning(signal)
      parts.push({
        type: 'image_url',
        image_url: { url: await this.images.toDataUrl(attachment, signal) },
      })
    }
    return parts
  }

  // 用于创建任务或发消息前展开编辑器引用。
  expandReferences(
    text: string,
    workspaceId: string,
    roots: LocalRoot[],
    signal?: AbortSignal,
  ) {
    return this.references.expand(text, workspaceId, roots, signal)
  }

  // 组装单一阶段的模型消息列表。
  async assemble({
    task,
    workspaceId,
    settings,
    role,
    stage,
    roots,
    prompt,
    extra,
    history = [],
    attachments = [],
    signal,
  }: ContextInput): Promise<LlmMessage[]> {
    requireRunning(signal)
    const publicRoots = roots.map(({ id, label }) => ({ id, label }))
    const context = [
      settings.prompts[role],
      extra,
      '工具可用根目录：' + JSON.stringify(publicRoots),
    ]
      .filter(Boolean)
      .join('\n\n')
    const messages: LlmMessage[] = [{ role: 'system', content: context }]
    const taskAttachments = new Map(
      (task.attachments ?? []).map((attachment) => [
        attachmentKey(attachment),
        attachment,
      ]),
    )
    const firstUser =
      stage === 'chat' ? history.find(({ role }) => role === 'user') : undefined
    if (stage === 'chat') {
      // 已由用户消息携带的任务图片无需再自动注入。
      for (const message of history) {
        if (message.role !== 'user') continue
        for (const attachment of message.attachments ?? [])
          taskAttachments.delete(attachmentKey(attachment))
      }
      for (const attachment of attachments)
        taskAttachments.delete(attachmentKey(attachment))
    }
    for (const message of history) {
      if (message.role === 'assistant')
        messages.push({ role: 'assistant', content: message.content })
      else if (message.role === 'user') {
        // 将历史未保存的公共图片补到首条用户消息，后续追问只携带本轮附件。
        const images =
          message === firstUser
            ? [...taskAttachments.values(), ...(message.attachments ?? [])]
            : (message.attachments ?? [])
        messages.push({
          role: 'user',
          content: await this.content(message.content, images, signal),
        })
      }
    }
    const expanded = await this.expandReferences(prompt, workspaceId, roots, signal)
    const attachmentsByHash = firstUser
      ? new Map<string, MessageAttachment>()
      : taskAttachments
    for (const attachment of attachments)
      attachmentsByHash.set(attachmentKey(attachment), attachment)
    messages.push({
      role: 'user',
      content: await this.content(
        expanded.text,
        [...attachmentsByHash.values()],
        signal,
      ),
    })
    return messages
  }
}
