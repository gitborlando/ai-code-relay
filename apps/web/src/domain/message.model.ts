import type { Message } from '@code/contracts'
import { Model, model, prop } from 'mobx-keystone'

// 保存协作栏或旁注中的单条消息。
@model('code/Message')
export class MessageModel extends Model({
  // 消息标识。
  id: prop<Message['id']>(),
  // 发言方角色。
  role: prop<Message['role']>(),
  // 可呈现的消息正文。
  content: prop<Message['content']>(),
  // 区分用户输入和工作流拼接的指令。
  generated: prop<Message['generated']>(),
  // 消息关联的附件。
  attachments: prop<Message['attachments']>(),
  // 可回看的工具轨迹。
  toolTrace: prop<Message['toolTrace']>(),
  // 消息生成时间。
  createdAt: prop<Message['createdAt']>(),
}) {}
