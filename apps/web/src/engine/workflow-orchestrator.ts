import {
  AppError,
  toOpenAiToolDefinitions,
  type Artifact,
  type ArtifactKind,
  type Column,
  type GitCheckpointRequest,
  type GitCheckpointResponse,
  type GitDiffRequest,
  type GitDiffResponse,
  type MessageAttachment,
  type LocalRoot,
  type Message,
  type Role,
} from '@code/contracts'
import {
  crossReviewAddon,
  noteReadonly,
  type ColumnModel,
  type NoteModel,
  type TaskModel,
  type WorkbenchModel,
} from '../domain'
import { runAgentLoop } from './agent-loop'
import type { ContextAssembler } from './context-assembler'
import type { LlmProvider } from './llm-adapter'
import type { RunStore } from './run-store'
import { requireRunning, type ToolRegistry } from './tool-registry'
import type { Stage } from './types'

// 工作流依赖的本机接口，只暴露根目录与 Git 读取能力。
export interface WorkflowAgent {
  getRoots(workspaceId: string, signal?: AbortSignal): Promise<LocalRoot[]>
  getDiff(request: GitDiffRequest, signal?: AbortSignal): Promise<GitDiffResponse>
  createCheckpoint(
    request: GitCheckpointRequest,
    signal?: AbortSignal,
  ): Promise<GitCheckpointResponse>
}

// 各栏在普通追问中使用的角色。
const roles: Record<Column, Role> = {
  proposalA: 'proposer',
  proposalB: 'proposer',
  merge: 'merger',
  execution: 'executor',
  review: 'reviewer',
}

// 一次阶段执行共享的工作区、任务和取消信号。
interface StageContext {
  workspaceId: string
  task: TaskModel
  signal: AbortSignal
  roots: LocalRoot[]
  stage: Stage
}

// 单栏模型任务的输入。
interface AskOptions {
  column: Column
  prompt: string
  extra?: string
  note?: NoteModel
  history?: boolean
  attachments?: MessageAttachment[]
  writable?: boolean
}

// 保存模型产物时可指定的依赖与来源。
type Lineage = Partial<Pick<Artifact, 'parentIds' | 'roundId' | 'checkpointRef'>>

// 将 A/B 栏的独立结果都落账后，再反馈其中一次失败。
async function both(jobs: Promise<unknown>[]) {
  const results = await Promise.allSettled(jobs)
  const failure = results.find((result) => result.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
}

// 操作阶段模型与运行台，视图只触发语义化动作。
export class WorkflowOrchestrator {
  // 注入应用已建立的领域、运行台与基础设施。
  constructor(
    private readonly workbench: WorkbenchModel,
    private readonly store: RunStore,
    private readonly assembler: ContextAssembler,
    private readonly provider: LlmProvider,
    private readonly registry: ToolRegistry,
    private readonly agent: WorkflowAgent,
  ) {}

  // 获取任务、验证阶段条件并加载本机根目录。
  private async run(
    workspaceId: string,
    taskId: string,
    stage: Stage,
    job: (ctx: StageContext) => Promise<unknown>,
  ) {
    if (this.store.isTaskRunning(taskId))
      throw new AppError('TASK_ALREADY_RUNNING', '任务正在运行')
    const task = this.workbench.requireWorkspace(workspaceId).requireTask(taskId)
    const capabilities = task.stageCapabilities
    const capability = {
      propose: capabilities.canPropose,
      crossReview: capabilities.canCrossReview,
      merge: capabilities.canMerge,
      execute: capabilities.canExecute,
      review: capabilities.canReview,
      rework: capabilities.canRework,
      chat: undefined,
      note: undefined,
    }[stage]
    if (capability && !capability.enabled)
      throw new AppError(
        'STAGE_PRECONDITION_FAILED',
        capability.reason ?? '阶段先决条件未满足',
      )
    const signal = this.store.beginTask(workspaceId, taskId)
    try {
      const roots = await this.agent
        .getRoots(workspaceId, signal)
        .catch((error: unknown) => {
          requireRunning(signal)
          if (
            AppError.isAppError(error) &&
            (error.code === 'AGENT_OFFLINE' ||
              error.code === 'UNAUTHORIZED' ||
              error.code === 'FORBIDDEN')
          )
            return []
          throw error
        })
      if (
        (stage === 'execute' || stage === 'review' || stage === 'rework') &&
        !roots.length
      )
        throw new AppError(
          'STAGE_PRECONDITION_FAILED',
          '请连接本机代理并绑定工作目录',
        )
      return await job({ workspaceId, task, signal, roots, stage })
    } finally {
      this.store.finishTask(taskId)
    }
  }

  // 运行单一栏并将成功的消息独立写入领域模型。
  private async ask(
    ctx: StageContext,
    {
      column,
      prompt,
      extra,
      note,
      history,
      attachments,
      writable = false,
    }: AskOptions,
    prepare?: (signal: AbortSignal) => Promise<string>,
  ) {
    const conversation: ColumnModel | NoteModel = note ?? ctx.task.columns[column]
    const { model, thinkingEffort } = conversation.selection
    if (!model.trim()) throw new AppError('MODEL_NOT_SELECTED', '请先选择模型')
    const { runId, signal, detach } = this.store.start(
      {
        workspaceId: ctx.workspaceId,
        taskId: ctx.task.id,
        column,
        noteId: note?.id,
        stage: ctx.stage,
      },
      ctx.signal,
    )
    // 将运行事件限定在当前栏或旁注。
    const emit = (event: Parameters<RunStore['emit']>[1]) =>
      this.store.emit(runId, event)
    emit({ type: 'run_started' })
    try {
      const input = prepare ? await prepare(signal) : prompt
      const prior = history ? conversation.messages.slice() : []
      const messages = await this.assembler.assemble({
        ...ctx,
        signal,
        prompt: input,
        history: prior,
        attachments,
        settings: this.workbench.settings,
        role: roles[column],
        extra,
      })
      const userMessage: Message = {
        id: crypto.randomUUID(),
        role: 'user',
        content: ctx.stage === 'review' ? input : prompt || input,
        generated: !['propose', 'chat', 'note'].includes(ctx.stage),
        attachments:
          ctx.stage === 'propose'
            ? ctx.task.toDomainSnapshot().attachments
            : attachments,
        createdAt: Date.now(),
      }
      conversation.addMessage(userMessage)
      ctx.task.touch()
      const result = await runAgentLoop({
        provider: this.provider,
        registry: this.registry,
        summarizeAtLimit: ctx.stage === 'propose',
        request: {
          model,
          messages,
          tools: ctx.roots.length ? toOpenAiToolDefinitions({ writable }) : [],
          effort: thinkingEffort,
          capability: this.workbench.settings.capabilityFor(model),
        },
        context: {
          workspaceId: ctx.workspaceId,
          taskId: ctx.task.id,
          column,
          writable,
          signal,
          emit,
          readCache: new Map(),
          stats: { reads: 0, writes: 0 },
        },
      })
      conversation.addMessage({
        id: crypto.randomUUID(),
        role: 'assistant',
        content: result.content,
        toolTrace: result.toolTrace,
        createdAt: Date.now(),
      })
      ctx.task.touch()
      emit({ type: 'run_completed' })
      return { ...result, runId }
    } catch (error) {
      const failure = signal.aborted
        ? new AppError('ABORTED', '运行已中止')
        : AppError.isAppError(error)
          ? error
          : new AppError('INTERNAL_ERROR', '运行失败')
      if (failure.code === 'ABORTED') emit({ type: 'run_aborted' })
      else emit({ type: 'run_failed', error: failure })
      throw failure
    } finally {
      detach()
    }
  }

  // 保存阶段产物并将修改文件、运行标识及血缘一起记录。
  private async produce(
    ctx: StageContext,
    kind: ArtifactKind,
    input: AskOptions,
    lineage: Lineage = {},
    prepare?: (signal: AbortSignal) => Promise<string>,
  ) {
    const result = await this.ask(ctx, input, prepare)
    return ctx.task.addArtifact(kind, result.content, {
      ...lineage,
      runId: result.runId,
      ...(result.modifiedFiles.length ? { files: result.modifiedFiles } : {}),
    })
  }

  // 在 A/B 两栏并行生成原始方案。
  propose(workspaceId: string, taskId: string) {
    return this.run(workspaceId, taskId, 'propose', (ctx) =>
      both([
        this.produce(ctx, 'proposalA', {
          column: 'proposalA',
          prompt: ctx.task.requirement,
        }),
        this.produce(ctx, 'proposalB', {
          column: 'proposalB',
          prompt: ctx.task.requirement,
        }),
      ]),
    )
  }

  // 重试指定的方案栏。
  retryProposal(workspaceId: string, taskId: string, side: 'A' | 'B') {
    const column = side === 'A' ? 'proposalA' : 'proposalB'
    return this.run(workspaceId, taskId, 'propose', (ctx) =>
      this.produce(ctx, column, { column, prompt: ctx.task.requirement }),
    )
  }

  // 用相同父方案和轮次关联两侧复查产物。
  crossReview(workspaceId: string, taskId: string, side?: 'A' | 'B') {
    return this.run(workspaceId, taskId, 'crossReview', async (ctx) => {
      const { task } = ctx
      const a = task.latestProposalA
      const b = task.latestProposalB
      if (!a || !b)
        throw new AppError('STAGE_PRECONDITION_FAILED', '请先生成 A/B 方案')
      const lineage = {
        roundId: (side && task.currentReviewRound?.roundId) || crypto.randomUUID(),
        parentIds: [a.id, b.id],
      }
      // 给各栏按各自视角引用原方案。
      const prompt = (own: string, other: string) =>
        '原始需求：\n' +
        task.requirement +
        '\n\n你的方案：\n' +
        own +
        '\n\n对方方案：\n' +
        other
      const jobs: Promise<unknown>[] = []
      if (side !== 'B')
        jobs.push(
          this.produce(
            ctx,
            'reviewA',
            {
              column: 'proposalA',
              prompt: prompt(a.content, b.content),
              extra: crossReviewAddon,
            },
            lineage,
          ),
        )
      if (side !== 'A')
        jobs.push(
          this.produce(
            ctx,
            'reviewB',
            {
              column: 'proposalB',
              prompt: prompt(b.content, a.content),
              extra: crossReviewAddon,
            },
            lineage,
          ),
        )
      await both(jobs)
    })
  }

  // 根据领域选出的复查对或提案对生成执行清单。
  merge(workspaceId: string, taskId: string) {
    return this.run(workspaceId, taskId, 'merge', (ctx) => {
      const input = ctx.task.mergeInputs
      if (!input)
        throw new AppError('STAGE_PRECONDITION_FAILED', '当前缺少可合并产物')
      const prompt = [
        '原始需求：\n' + ctx.task.requirement,
        'A 侧：\n' + input.left.content,
        'B 侧：\n' + input.right.content,
      ].join('\n\n')
      return this.produce(
        ctx,
        'executionPlan',
        { column: 'merge', prompt },
        { parentIds: [input.left.id, input.right.id] },
      )
    })
  }

  // 在写入前为已绑定的 Git 根目录获取非破坏检查点。
  private async prepareExecution(ctx: StageContext, instruction: string) {
    const plan = ctx.task.latestExecutionPlan
    if (!plan) throw new AppError('STAGE_PRECONDITION_FAILED', '缺少执行清单')
    const prompt = [
      '原始需求：\n' + ctx.task.requirement,
      '执行清单：\n' + plan.content,
      '用户要求：\n' + instruction,
    ].join('\n\n')
    const lineage: Lineage = { parentIds: [plan.id] }
    return this.produce(
      ctx,
      'changeSet',
      { column: 'execution', writable: true, prompt },
      lineage,
      async (signal) => {
        const checkpoints: Record<string, string> = {}
        for (const root of ctx.roots) {
          try {
            const checkpoint = await this.agent.createCheckpoint(
              { workspaceId: ctx.workspaceId, rootId: root.id },
              signal,
            )
            checkpoints[root.id] = checkpoint.ref
          } catch (error) {
            if (!AppError.isAppError(error) || error.code !== 'GIT_REPO_REQUIRED')
              throw error
          }
        }
        if (Object.keys(checkpoints).length)
          lineage.checkpointRef = JSON.stringify(checkpoints)
        return prompt
      },
    )
  }

  // 根据当前执行清单修改已绑定工作区内的代码。
  execute(workspaceId: string, taskId: string, instruction = '') {
    return this.run(workspaceId, taskId, 'execute', (ctx) =>
      this.prepareExecution(ctx, instruction),
    )
  }

  // 用结构化 Git diff 复查最近的变更集。
  review(workspaceId: string, taskId: string) {
    return this.run(workspaceId, taskId, 'review', (ctx) => {
      const change = ctx.task.latestChangeSet
      if (!change)
        throw new AppError('STAGE_PRECONDITION_FAILED', '缺少待复查变更集')
      const prompt =
        '需求：\n' +
        ctx.task.requirement +
        '\n\n执行清单：\n' +
        (ctx.task.latestExecutionPlan?.content ?? '')
      return this.produce(
        ctx,
        'reviewReport',
        { column: 'review', prompt },
        { parentIds: [change.id] },
        async (signal) => {
          const diffs = await Promise.all(
            ctx.roots.map(async (root) => {
              try {
                const diff = await this.agent.getDiff(
                  { workspaceId, rootId: root.id },
                  signal,
                )
                return { root: root.label, ...diff }
              } catch (error) {
                if (AppError.isAppError(error) && error.code === 'GIT_REPO_REQUIRED')
                  return { root: root.label, warning: '目录不属于 Git 仓库' }
                throw error
              }
            }),
          )
          return (
            prompt +
            '\n\n真实 Git 差异（truncated 标记表示内容已截断）：\n' +
            diffs
              .map((diff) => {
                if ('warning' in diff) return `${diff.root} · ${diff.warning}`
                const label = `${diff.root} · ${diff.summary.filesChanged} 个文件${diff.truncated ? '（已截断）' : ''}`
                const patches = diff.files.map((file) =>
                  [
                    `${file.status} ${file.path}${file.truncated ? '（已截断）' : ''}`,
                    file.patch,
                  ].join('\n'),
                )
                return [label, ...patches].join('\n\n')
              })
              .join('\n\n')
          )
        },
      )
    })
  }

  // 把当前复查意见和用户补充交给执行栏。
  rework(workspaceId: string, taskId: string, instruction = '') {
    return this.run(workspaceId, taskId, 'rework', (ctx) =>
      this.prepareExecution(
        ctx,
        '复查意见：\n' +
          (ctx.task.latestReviewReport?.content ?? '') +
          '\n\n用户补充：\n' +
          instruction,
      ),
    )
  }

  // 对指定主栏追加一次只读会话。
  chat(
    workspaceId: string,
    taskId: string,
    column: Column,
    prompt: string,
    attachments?: MessageAttachment[],
  ) {
    return this.run(workspaceId, taskId, 'chat', (ctx) =>
      this.ask(ctx, { column, prompt, attachments, history: true }),
    )
  }

  // 对某条主栏消息追加一次独立旁注问答。
  askNote(
    workspaceId: string,
    taskId: string,
    noteId: string,
    prompt: string,
    attachments?: MessageAttachment[],
  ) {
    return this.run(workspaceId, taskId, 'note', (ctx) => {
      const note = ctx.task.notes.find((item) => item.id === noteId)
      if (!note) throw new AppError('NOT_FOUND', '找不到旁注')
      const source = ctx.task.columns[note.column].messages.find(
        (message) => message.id === note.messageId,
      )
      return this.ask(ctx, {
        column: note.column,
        note,
        prompt,
        attachments,
        history: true,
        extra:
          noteReadonly + '\n\n以下是所引用消息的内容：\n' + (source?.content ?? ''),
      })
    })
  }
}
