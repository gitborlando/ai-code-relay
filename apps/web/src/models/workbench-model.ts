import { Model, model, modelAction, prop } from 'mobx-keystone'
import type {
  Artifact,
  ArtifactKind,
  Column,
  ImageAttachment,
  Message,
  ModelCapability,
  Note,
  Role,
  Selection,
  Settings,
  Task,
  Workspace,
} from './types'
import { defaultPrompts } from '../utils/role-prompt-defaults'
const id = () => crypto.randomUUID()
const columns = (): Task['columns'] => {
  const conversation = () => ({
    selection: { model: '', thinkingEffort: '' },
    messages: [],
  })
  return {
    proposalA: conversation(),
    proposalB: conversation(),
    merge: conversation(),
    execution: conversation(),
    review: conversation(),
  }
}

@model('council/Workbench')
export class WorkbenchModel extends Model({
  workspaces: prop<Workspace[]>(() => []),
  settings: prop<Settings>(() => ({
    prompts: { ...defaultPrompts },
    modelCaps: [],
  })),
}) {
  @modelAction createWorkspace(name: string): Workspace {
    const workspace = { id: id(), name, tasks: [] }
    this.workspaces.push(workspace)
    return this.workspaces[this.workspaces.length - 1]!
  }
  @modelAction removeWorkspace(workspaceId: string): void {
    const index = this.workspaces.findIndex((item) => item.id === workspaceId)
    if (index >= 0) this.workspaces.splice(index, 1)
  }
  @modelAction createTask(
    workspaceId: string,
    name: string,
    requirement: string,
    attachments: ImageAttachment[] = [],
  ): Task {
    const workspace = this.workspace(workspaceId)
    const task: Task = {
      id: id(),
      name,
      requirement,
      attachments: attachments.map((item) => ({ ...item })),
      columns: columns(),
      notes: [],
      artifacts: [],
      updatedAt: Date.now(),
    }
    workspace.tasks.push(task)
    return workspace.tasks[workspace.tasks.length - 1]!
  }
  @modelAction removeTask(workspaceId: string, taskId: string): void {
    const tasks = this.workspace(workspaceId).tasks
    const index = tasks.findIndex((item) => item.id === taskId)
    if (index >= 0) tasks.splice(index, 1)
  }
  workspace(workspaceId: string): Workspace {
    const value = this.workspaces.find((item) => item.id === workspaceId)
    if (!value) throw new Error('工作区不存在')
    return value
  }
  task(workspaceId: string, taskId: string): Task {
    const value = this.workspace(workspaceId).tasks.find(
      (item) => item.id === taskId,
    )
    if (!value) throw new Error('任务不存在')
    return value
  }
  @modelAction setPrompt(role: Role, text: string): void {
    this.settings.prompts[role] = text
  }
  @modelAction setModelCapability(capability: ModelCapability): void {
    if (!capability.model.trim()) throw new Error('模型名称不能为空')
    if (
      !['reasoning_effort', 'thinking_budget', 'none'].includes(
        capability.effortParameter,
      )
    )
      throw new Error('思考参数类型无效')
    if (
      Object.values(capability.budgets).some(
        (value) => !Number.isSafeInteger(value) || value < 0,
      )
    )
      throw new Error('思考预算必须是非负整数')
    if (!this.settings.modelCaps) this.settings.modelCaps = []
    const index = this.settings.modelCaps.findIndex(
      (item) => item.model === capability.model,
    )
    const value = { ...capability, budgets: { ...capability.budgets } }
    if (index < 0) this.settings.modelCaps.push(value)
    else this.settings.modelCaps[index] = value
  }
  @modelAction removeModelCapability(model: string): void {
    const caps = this.settings.modelCaps
    if (!caps) return
    const index = caps.findIndex((item) => item.model === model)
    if (index >= 0) caps.splice(index, 1)
  }
  @modelAction setSelection(task: Task, column: Column, selection: Selection): void {
    task.columns[column].selection = { ...selection }
    task.updatedAt = Date.now()
  }
  @modelAction addMessage(
    task: Task,
    column: Column,
    role: Message['role'],
    content: string,
    attachments: ImageAttachment[] = [],
  ): Message {
    const message = {
      id: id(),
      role,
      content,
      ...(attachments.length
        ? { attachments: attachments.map((item) => ({ ...item })) }
        : {}),
      createdAt: Date.now(),
    }
    task.columns[column].messages.push(message)
    task.updatedAt = Date.now()
    return message
  }
  @modelAction addArtifact(
    task: Task,
    kind: ArtifactKind,
    content: string,
    extra: { runId?: string; files?: string[] } = {},
  ): Artifact {
    const version =
      Math.max(
        0,
        ...task.artifacts
          .filter((item) => item.kind === kind)
          .map((item) => item.version),
      ) + 1
    const artifact = {
      id: id(),
      kind,
      version,
      content,
      createdAt: Date.now(),
      ...extra,
    }
    task.artifacts.push(artifact)
    task.updatedAt = Date.now()
    return artifact
  }
  @modelAction createNote(task: Task, column: Column, messageId: string): Note {
    if (!task.columns[column].messages.some((message) => message.id === messageId))
      throw new Error('消息不存在')
    const note: Note = {
      id: id(),
      messageId,
      column,
      selection: { ...task.columns[column].selection },
      messages: [],
    }
    task.notes.push(note)
    task.updatedAt = Date.now()
    return task.notes[task.notes.length - 1]!
  }
  @modelAction addNoteMessage(
    task: Task,
    note: Note,
    role: Message['role'],
    content: string,
  ): void {
    note.messages.push({ id: id(), role, content, createdAt: Date.now() })
    task.updatedAt = Date.now()
  }
  @modelAction setNoteSelection(task: Task, note: Note, selection: Selection): void {
    note.selection = { ...selection }
    task.updatedAt = Date.now()
  }
}
