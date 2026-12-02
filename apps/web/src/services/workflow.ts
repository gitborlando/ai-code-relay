import type {
  Artifact,
  ArtifactKind,
  ChatMessage,
  Column,
  ImageAttachment,
  Role,
  Selection,
  Task,
} from '../models/types'
import { WorkbenchService } from './workbench-service'
import { crossReviewAddon, noteReadonly } from '../utils/role-prompt-defaults'
import { chat, type ChatOptions } from './chat'
import { imageContent } from './image-service'
import { SyncService } from './sync'

type Runner = (options: ChatOptions) => Promise<string>
export interface WorkflowOptions extends Omit<
  ChatOptions,
  'model' | 'messages' | 'writable' | 'onText'
> {
  run?: Runner
  sync?: SyncService
  onText?: (taskId: string, column: Column, text: string) => void
  onToolActivity?: (
    taskId: string,
    column: Column,
    name: string,
    args: Record<string, unknown>,
  ) => void
}
export class WorkflowService {
  private active = new Set<string>()
  private available = new Map<string, boolean>()
  constructor(
    private service: WorkbenchService,
    private options: WorkflowOptions,
  ) {}
  private latest = (task: Task, kind: ArtifactKind): Artifact => {
    const item = [...task.artifacts].reverse().find((value) => value.kind === kind)
    if (!item) throw new Error('缺少阶段成果：' + kind)
    return item
  }
  private ask = async (
    task: Task,
    column: Column,
    role: Role,
    prompt: string,
    writable = false,
    extra = '',
    selection = task.columns[column].selection,
    history: ChatMessage[] = [],
    onToolResult?: ChatOptions['onToolResult'],
    attachments: ImageAttachment[] = [],
  ): Promise<string> => {
    if (!selection.model) throw new Error('请先选择模型')
    const workspace = this.service.data.workspaces.find((item) =>
      item.tasks.some((value) => value.id === task.id),
    )
    if (!workspace) throw new Error('任务不属于任何工作区')
    const online = this.available.get(workspace.id + '/' + task.id) === true
    const roots = online
      ? this.service.roots(workspace.id).map(({ id, label }) => ({ id, label }))
      : []
    const images = [...(task.attachments ?? []), ...attachments]
    const content = await imageContent(
      prompt,
      images,
      this.options.sync ?? new SyncService(),
    )
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          this.service.data.settings.prompts[role] +
          (extra ? '\n\n' + extra : '') +
          '\n\n可用根目录（调用工具时指定 rootId）：' +
          JSON.stringify(roots),
      },
      ...history,
      { role: 'user', content },
    ]
    return (this.options.run ?? chat)({
      ...this.options,
      agent: this.options.agent.forWorkspace(workspace.id),
      toolsEnabled: online,
      model: selection.model,
      thinkingEffort: selection.thinkingEffort,
      modelCapability: this.service.data.settings.modelCaps?.find(
        (item) => item.model === selection.model,
      ),
      messages,
      writable,
      onToolResult: (name, args, result) => {
        // 同时保留执行文件记录和外部工具回调，再通知界面更新计数。
        onToolResult?.(name, args, result)
        this.options.onToolResult?.(name, args, result)
        this.options.onToolActivity?.(task.id, column, name, args)
      },
      onText: (text) => this.options.onText?.(task.id, column, text),
    })
  }
  private run = async (
    workspaceId: string,
    taskId: string,
    action: (task: Task) => Promise<void>,
  ): Promise<void> => {
    const task = this.service.data.task(workspaceId, taskId)
    const key = workspaceId + '/' + taskId
    if (this.active.has(key)) throw new Error('任务正在运行')
    this.active.add(key)
    try {
      const roots = this.service.roots(workspaceId)
      let online = false
      if (roots.length) {
        try {
          await this.options.agent.putRoots(workspaceId, roots, this.options.signal)
          online = true
        } catch (error) {
          if (this.options.signal?.aborted) throw error
        }
      }
      this.available.set(key, online)
      await action(task)
    } finally {
      this.active.delete(key)
      this.available.delete(key)
    }
  }
  private produce = async (
    task: Task,
    column: Column,
    role: Role,
    kind: ArtifactKind,
    prompt: string,
    writable = false,
    extra = '',
    runId?: string,
  ): Promise<void> => {
    this.service.data.addMessage(task, column, 'user', prompt)
    const answer = await this.ask(task, column, role, prompt, writable, extra)
    this.service.data.addMessage(task, column, 'assistant', answer)
    this.service.data.addArtifact(task, kind, answer, runId ? { runId } : {})
  }
  propose = async (workspaceId: string, taskId: string): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      const results = await Promise.allSettled([
        this.produce(task, 'proposalA', 'proposer', 'proposalA', task.requirement),
        this.produce(task, 'proposalB', 'proposer', 'proposalB', task.requirement),
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    })
  retryProposal = async (
    workspaceId: string,
    taskId: string,
    side: 'A' | 'B',
  ): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      const column = side === 'A' ? 'proposalA' : 'proposalB'
      await this.produce(task, column, 'proposer', column, task.requirement)
    })
  crossReview = async (
    workspaceId: string,
    taskId: string,
    side?: 'A' | 'B',
  ): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      const proposalA = this.latest(task, 'proposalA')
      const proposalB = this.latest(task, 'proposalB')
      const a = proposalA.content
      const b = proposalB.content
      const prefix = proposalA.id + ':' + proposalB.id + ':'
      const previous = [...task.artifacts]
        .reverse()
        .find(
          (item) =>
            (item.kind === 'reviewA' || item.kind === 'reviewB') &&
            item.runId?.startsWith(prefix),
        )
      const round =
        side && previous?.runId ? previous.runId : prefix + crypto.randomUUID()
      const prompt = (own: string, other: string) =>
        '原始需求：\n' +
        task.requirement +
        '\n\n你的方案：\n' +
        own +
        '\n\n对方方案：\n' +
        other
      const jobs: Promise<void>[] = []
      if (side !== 'B')
        jobs.push(
          this.produce(
            task,
            'proposalA',
            'proposer',
            'reviewA',
            prompt(a, b),
            false,
            crossReviewAddon,
            round,
          ),
        )
      if (side !== 'A')
        jobs.push(
          this.produce(
            task,
            'proposalB',
            'proposer',
            'reviewB',
            prompt(b, a),
            false,
            crossReviewAddon,
            round,
          ),
        )
      const results = await Promise.allSettled(jobs)
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    })
  merge = async (workspaceId: string, taskId: string): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      const proposalA = this.latest(task, 'proposalA')
      const proposalB = this.latest(task, 'proposalB')
      const prefix = proposalA.id + ':' + proposalB.id + ':'
      const latestReview = [...task.artifacts]
        .reverse()
        .find(
          (item) =>
            (item.kind === 'reviewA' || item.kind === 'reviewB') &&
            item.runId?.startsWith(prefix),
        )
      const reviewA = [...task.artifacts]
        .reverse()
        .find(
          (item) =>
            item.kind === 'reviewA' &&
            item.runId === latestReview?.runId &&
            !!item.runId,
        )
      const reviewB = [...task.artifacts]
        .reverse()
        .find(
          (item) =>
            item.kind === 'reviewB' &&
            item.runId === latestReview?.runId &&
            !!item.runId,
        )
      const useReviews = !!reviewA && !!reviewB
      await this.produce(
        task,
        'merge',
        'merger',
        'executionPlan',
        '原始需求：\n' +
          task.requirement +
          '\n\n方案 A：\n' +
          (useReviews ? reviewA.content : proposalA.content) +
          '\n\n方案 B：\n' +
          (useReviews ? reviewB.content : proposalB.content),
      )
    })
  execute = async (
    workspaceId: string,
    taskId: string,
    instruction = '',
  ): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      if (!this.available.get(workspaceId + '/' + taskId))
        throw new Error('执行需要可用的本机代理和已绑定目录')
      const prompt =
        '原始需求：\n' +
        task.requirement +
        '\n\n执行清单：\n' +
        this.latest(task, 'executionPlan').content +
        '\n\n用户要求：\n' +
        instruction
      const runId = crypto.randomUUID()
      const files: string[] = []
      this.service.data.addMessage(task, 'execution', 'user', prompt)
      const answer = await this.ask(
        task,
        'execution',
        'executor',
        prompt,
        true,
        '',
        task.columns.execution.selection,
        [],
        (name, args) => {
          if (
            name === 'write_file' &&
            typeof args.rootId === 'string' &&
            typeof args.relativePath === 'string'
          ) {
            const path = args.rootId + '/' + args.relativePath
            if (!files.includes(path)) files.push(path)
          }
        },
      )
      this.service.data.addMessage(task, 'execution', 'assistant', answer)
      this.service.data.addArtifact(task, 'changeSet', answer, { runId, files })
    })
  review = async (workspaceId: string, taskId: string): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      this.latest(task, 'changeSet')
      if (!this.available.get(workspaceId + '/' + taskId))
        throw new Error('复查需要可用的本机代理和已绑定目录')
      const agent = this.options.agent.forWorkspace(workspaceId)
      const diff = (
        await Promise.all(
          this.service
            .roots(workspaceId)
            .map(
              async (root) =>
                '根目录 ' +
                root.label +
                '（' +
                root.id +
                '）：\n' +
                (await agent.diff(root.id, this.options.signal)),
            ),
        )
      ).join('\n\n')
      await this.produce(
        task,
        'review',
        'reviewer',
        'reviewReport',
        '原始需求：\n' +
          task.requirement +
          '\n\n执行清单：\n' +
          this.latest(task, 'executionPlan').content +
          '\n\n真实 Git diff：\n' +
          diff,
      )
    })
  rework = async (
    workspaceId: string,
    taskId: string,
    instruction = '',
  ): Promise<void> => {
    const task = this.service.data.task(workspaceId, taskId)
    const review = this.latest(task, 'reviewReport')
    await this.execute(
      workspaceId,
      taskId,
      '复查意见：\n' + review.content + '\n\n用户补充：\n' + instruction,
    )
  }
  chat = async (
    workspaceId: string,
    taskId: string,
    column: Column,
    question: string,
    attachments: ImageAttachment[] = [],
  ): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      const roles: Record<Column, Role> = {
        proposalA: 'proposer',
        proposalB: 'proposer',
        merge: 'merger',
        execution: 'executor',
        review: 'reviewer',
      }
      const history: ChatMessage[] = await Promise.all(
        task.columns[column].messages
          .filter((item) => item.role !== 'tool')
          .map(async (item) => ({
            role: item.role,
            content: await imageContent(
              item.content,
              item.attachments ?? [],
              this.options.sync ?? new SyncService(),
            ),
          })),
      )
      this.service.data.addMessage(task, column, 'user', question, attachments)
      const answer = await this.ask(
        task,
        column,
        roles[column],
        question,
        false,
        '',
        task.columns[column].selection,
        history,
        undefined,
        attachments,
      )
      this.service.data.addMessage(task, column, 'assistant', answer)
    })
  note = async (
    workspaceId: string,
    taskId: string,
    noteId: string,
    question: string,
  ): Promise<void> =>
    this.run(workspaceId, taskId, async (task) => {
      const note = task.notes.find((item) => item.id === noteId)
      if (!note) throw new Error('旁注不存在')
      const anchor = task.columns[note.column].messages.find(
        (message) => message.id === note.messageId,
      )
      if (!anchor) throw new Error('锚点消息不存在')
      const history: ChatMessage[] = note.messages
        .filter((item) => item.role !== 'tool')
        .map((item) => ({ role: item.role, content: item.content }))
      this.service.data.addNoteMessage(task, note, 'user', question)
      const answer = await this.ask(
        task,
        note.column,
        'reviewer',
        '原始需求：\n' +
          task.requirement +
          '\n\n锚点消息：\n' +
          anchor.content +
          '\n\n问题：\n' +
          question,
        false,
        noteReadonly,
        note.selection,
        history,
        undefined,
        anchor.attachments ?? [],
      )
      this.service.data.addNoteMessage(task, note, 'assistant', answer)
    })
}
