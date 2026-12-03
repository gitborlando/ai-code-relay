import type { Column, ColumnConversation, Message } from '@code/contracts'
import { computed } from 'mobx'
import { Model, model, modelAction, prop } from 'mobx-keystone'
import { MessageModel } from './message.model'

// 管理单个主栏的模型选择与会话。
@model('code/Column')
export class ColumnModel extends Model({
  // 主栏键。
  key: prop<Column>(),
  // 当前模型与思考档位。
  selection: prop<ColumnConversation['selection']>(),
  // 已完成的会话消息。
  messages: prop<MessageModel[]>(() => []),
}) {
  // 更新模型配置并复制输入，避免跨模型共享对象。
  @modelAction setSelection(selection: ColumnConversation['selection']) {
    this.selection = { ...selection }
  }

  // 将一条新消息追加到主栏。
  @modelAction addMessage(message: Message) {
    this.messages.push(new MessageModel(structuredClone(message)))
  }

  // 历史问答只包含具有完整协议的用户与助手消息。
  @computed get chatHistory() {
    return this.messages.filter(({ role }) => role !== 'tool')
  }

  // 从跨层快照还原会话模型。
  static fromDomain(key: Column, { selection, messages }: ColumnConversation) {
    return new ColumnModel({
      key,
      selection,
      messages: messages.map((m) => new MessageModel(m)),
    })
  }
}
