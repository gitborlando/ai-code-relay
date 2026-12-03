import type { Message, Note } from '@code/contracts'
import { computed } from 'mobx'
import { Model, model, modelAction, prop } from 'mobx-keystone'
import { MessageModel } from './message.model'

// 管理附着在主栏消息上的独立问答。
@model('code/Note')
export class NoteModel extends Model({
  // 旁注标识。
  id: prop<Note['id']>(),
  // 旁注所引用的主栏消息标识。
  messageId: prop<Note['messageId']>(),
  // 旁注所属主栏。
  column: prop<Note['column']>(),
  // 旁注独立的模型和思考档。
  selection: prop<Note['selection']>(),
  // 已完成的旁注问答。
  messages: prop<MessageModel[]>(() => []),
}) {
  // 更新旁注的模型配置。
  @modelAction setSelection(selection: Note['selection']) {
    this.selection = { ...selection }
  }

  // 追加旁注消息。
  @modelAction addMessage(message: Message) {
    this.messages.push(new MessageModel(structuredClone(message)))
  }

  // 判断旁注是否有可采纳的模型答复。
  @computed get hasAssistantReply() {
    return this.messages.some(({ role }) => role === 'assistant')
  }

  // 把旁注问答转成主栏草稿的正文。
  @computed get adoptionText() {
    if (!this.hasAssistantReply) return ''
    return (
      '采纳旁注：\n' +
      this.messages
        .filter(({ role }) => role !== 'tool')
        .map(({ role, content }) => (role === 'user' ? '问：' : '答：') + content)
        .join('\n')
    )
  }

  // 从旁注快照创建独立模型及其消息。
  static fromDomain({ messages, ...note }: Note) {
    return new NoteModel({
      ...note,
      messages: messages.map((m) => new MessageModel(m)),
    })
  }
}
