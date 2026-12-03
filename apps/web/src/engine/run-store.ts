import { AppError, type Column } from '@code/contracts'
import { action, observable } from 'mobx'
import type { RunEvent, RunSession, Stage } from './types'

// 输入只包含启动前已知的标识。
type RunIdentity = Pick<
  RunSession,
  'workspaceId' | 'taskId' | 'column' | 'noteId'
> & { stage: Stage }

// 保存当前各任务的运行会话，独立于视图生命周期。
export class RunStore {
  // 以运行 ID 定位可观察状态。
  private readonly sessions = observable.map<string, RunSession>()
  // 按任务定位同时运行的各栏。
  private readonly byTask = observable.map<string, Set<string>>()
  // 按栏定位最近会话，旁注使用独立位置。
  private readonly byColumn = observable.map<string, string>()
  // 父级任务覆盖加载根目录和创建检查点等准备过程。
  private readonly tasks = observable.map<
    string,
    { workspaceId: string; controller: AbortController }
  >({}, { deep: false })

  // 在任何本机请求或模型调用前登记任务。
  @action beginTask(workspaceId: string, taskId: string) {
    if (this.tasks.has(taskId))
      throw new AppError('TASK_ALREADY_RUNNING', '任务正在运行')
    const controller = new AbortController()
    this.tasks.set(taskId, { workspaceId, controller })
    return controller.signal
  }

  // 结束父级任务并释放取消控制器。
  @action finishTask(taskId: string) {
    this.tasks.delete(taskId)
  }

  // 构造栏和独立旁注的索引键。
  private key(taskId: string, column: Column, noteId?: string) {
    return JSON.stringify([taskId, column, noteId])
  }

  // 为单栏创建子会话并监听父运行的取消操作。
  @action start(identity: RunIdentity, parent: AbortSignal) {
    const key = this.key(identity.taskId, identity.column, identity.noteId)
    const previous = this.byColumn.get(key)
    if (previous && this.sessions.get(previous)?.status === 'running')
      throw new AppError('TASK_ALREADY_RUNNING', '该协作栏已有运行')
    if (previous) this.sessions.delete(previous)
    const controller = new AbortController()
    const runId = crypto.randomUUID()
    // 由父运行把中止级联到当前栏。
    const abort = () => controller.abort()
    if (parent.aborted) abort()
    else parent.addEventListener('abort', abort, { once: true })
    this.sessions.set(runId, {
      ...identity,
      runId,
      status: 'running',
      streamText: '',
      reasoningText: '',
      toolTrace: [],
      startedAt: Date.now(),
      controller,
    })
    this.byColumn.set(key, runId)
    this.byTask.set(
      identity.taskId,
      new Set([...(this.byTask.get(identity.taskId) ?? []), runId]),
    )
    return {
      runId,
      signal: controller.signal,
      detach: () => parent.removeEventListener('abort', abort),
    }
  }

  // 判断某个任务是否仍有活跃会话。
  isTaskRunning(taskId: string) {
    return this.tasks.has(taskId) || !!this.byTask.get(taskId)?.size
  }

  // 判断某个工作区是否仍有任务在执行。
  isWorkspaceRunning(workspaceId: string) {
    return [...this.tasks.values()].some((task) => task.workspaceId === workspaceId)
  }

  // 查阅某栏的最新会话及其流式内容。
  activeSessionFor(taskId: string, column: Column, noteId?: string) {
    const runId = this.byColumn.get(this.key(taskId, column, noteId))
    return runId ? this.sessions.get(runId) : undefined
  }

  // 接收单个运行事件并更新对应栏。
  @action emit(runId: string, event: RunEvent) {
    const session = this.sessions.get(runId)
    if (!session || session.status !== 'running') return
    switch (event.type) {
      case 'reasoning_delta':
        session.reasoningText += event.text
        return
      case 'text_delta':
        session.streamText += event.text
        return
      case 'tool_call_started':
        session.activeTool = { name: event.name, argsSummary: event.argsSummary }
        return
      case 'tool_call_finished':
        session.activeTool = undefined
        session.toolTrace.push(event.entry)
        return
      case 'round_started':
        session.streamText = ''
        return
      case 'run_started':
        return
      case 'run_completed':
        session.status = 'completed'
        break
      case 'run_failed':
        session.status = 'failed'
        session.error = event.error
        break
      case 'run_aborted':
        session.status = 'aborted'
        break
    }
    session.activeTool = undefined
    const ids = this.byTask.get(session.taskId)
    ids?.delete(runId)
    if (!ids?.size) this.byTask.delete(session.taskId)
  }

  // 中止单栏对应的请求与工具循环。
  abortRun(runId: string) {
    const session = this.sessions.get(runId)
    if (session?.status === 'running') session.controller.abort()
  }

  // 中止指定任务当前所有栏。
  abortTask(taskId: string) {
    this.tasks.get(taskId)?.controller.abort()
    for (const runId of this.byTask.get(taskId) ?? []) this.abortRun(runId)
  }
}
