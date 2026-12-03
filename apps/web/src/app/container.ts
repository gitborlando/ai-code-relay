import {
  AppError,
  LocalRootSchema,
  type Column,
  type MessageAttachment,
  type LocalRoot,
} from '@code/contracts'
import { observable, runInAction } from 'mobx'
import { z } from 'zod'
import type { TaskModel, WorkbenchModel } from '../domain'
import { ContextAssembler } from '../engine/context-assembler'
import { OpenAiCompatProvider } from '../engine/llm-adapter'
import { RunStore } from '../engine/run-store'
import { ToolRegistry } from '../engine/tool-registry'
import { WorkflowOrchestrator } from '../engine/workflow-orchestrator'
import { type AgentConnection, LocalAgentClient } from '../infra/local-agent/client'
import { HealthMonitor } from '../infra/local-agent/health-monitor'
import { IdbStore } from '../infra/persistence/idb-store'
import {
  prepareAttachments,
  type DraftAttachment,
} from '../infra/persistence/local-attachments'
import { PersistenceDriver } from '../infra/persistence/persistence-driver'
import { BlobCache } from '../infra/sync/blob-cache'
import { isImageMime, SyncClient } from '../infra/sync/sync-client'
import { SyncEngine } from '../infra/sync/sync-engine'
import { RefResolver } from '../infra/vscode-ref/ref-resolver'
import { toaster } from '../ui/toast'
import { ConnectionSettings, type ConnectionValues } from './connection-settings'

// 校验模型接口返回的可选模型列表。
const modelsSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) })

// 检查点以本机根目录标识关联实际引用。
const checkpointSchema = z.record(z.string().min(1), z.string().min(1))

// 旧版根目录保存在当前浏览器，只有用户选择导入时才提交服务器。
const legacyRoots = z.record(z.union([z.array(LocalRootSchema), z.string()]))

// 将应用命令的失败反馈给当前浏览器。
function reportError(error: unknown) {
  if (AppError.isAppError(error) && error.code === 'ABORTED') return
  toaster.create({
    title: '操作失败',
    description: error instanceof Error ? error.message : '请稍后重试',
    type: 'error',
  })
}

// 缓存可供协作栏选择的模型，连接更改后重新加载。
export class ModelCatalog {
  // 可用模型标识，允许用户输入列表以外的模型。
  @observable.ref accessor items: readonly string[] = []
  // 最近的加载失败，便于用户在设置页重试。
  @observable accessor error = ''
  // 正在进行的请求，连接改变时取消。
  private request?: AbortController

  // 从当前本机配置提供鉴权参数。
  constructor(private readonly connection: AgentConnection) {}

  // 请求上游模型列表并更新选择器。
  async refresh() {
    this.request?.abort()
    const request = new AbortController()
    this.request = request
    const token = this.connection.token()
    runInAction(() => {
      this.error = ''
    })
    try {
      const response = await fetch(
        this.connection.url().replace(/\/+$/, '') + '/api/ai/models',
        {
          signal: request.signal,
          headers: token ? { 'X-Code-Token': token } : {},
          redirect: 'error',
        },
      )
      if (!response.ok)
        throw new AppError(
          'UPSTREAM_LLM_ERROR',
          '模型列表请求失败（' + response.status + '）',
        )
      const result = modelsSchema.safeParse(await response.json())
      if (!result.success)
        throw new AppError('UPSTREAM_LLM_ERROR', '模型列表格式无效')
      if (!request.signal.aborted)
        runInAction(() => {
          this.items = [...new Set(result.data.data.map(({ id }) => id))].sort()
        })
    } catch (error) {
      if (!request.signal.aborted)
        runInAction(() => {
          this.error = AppError.isAppError(error)
            ? error.message
            : '模型列表暂不可用'
        })
    }
  }
}

// 供功能视图使用的应用命令和连接服务。
export class AppCommands {
  // 部件共享应用容器内的会话与基础设施。
  constructor(
    private readonly workbench: WorkbenchModel,
    private readonly agent: LocalAgentClient,
    private readonly assembler: ContextAssembler,
    private readonly images: BlobCache,
    private readonly runs: RunStore,
    private readonly connections: ConnectionSettings,
    private readonly health: HealthMonitor,
    private readonly models: ModelCatalog,
    private readonly sync: SyncEngine,
    readonly workflow: WorkflowOrchestrator,
  ) {}

  // 在交互视图中统一本地错误与取消提示。
  async perform<T>(job: () => Promise<T> | T): Promise<T | undefined> {
    try {
      return await job()
    } catch (error) {
      reportError(error)
      return undefined
    }
  }

  // 新建工作区并返回其领域模型。
  createWorkspace(name: string) {
    return this.workbench.createWorkspace(name)
  }

  // 拒绝移除仍有运行中任务的工作区。
  removeWorkspace(id: string) {
    if (this.runs.isWorkspaceRunning(id))
      throw new AppError('TASK_ALREADY_RUNNING', '请先中止此工作区的运行')
    this.workbench.removeWorkspace(id)
  }

  // 拒绝移除仍在运行的任务。
  removeTask(workspaceId: string, taskId: string) {
    if (this.runs.isTaskRunning(taskId))
      throw new AppError('TASK_ALREADY_RUNNING', '请先中止任务运行')
    this.workbench.requireWorkspace(workspaceId).removeTask(taskId)
  }

  // 读取本机代理作为根目录的权威信息。
  roots(workspaceId: string, signal?: AbortSignal) {
    return this.agent.getRoots(workspaceId, signal)
  }

  // 打开系统文件夹选择，保存前保持目录绑定不变。
  pickFolders(workspaceId: string, signal?: AbortSignal) {
    return this.agent.pickFolders(workspaceId, signal)
  }

  // 保存用户明确修改的根目录列表。
  saveRoots(workspaceId: string, roots: LocalRoot[]) {
    if (this.runs.isWorkspaceRunning(workspaceId))
      throw new AppError(
        'TASK_ALREADY_RUNNING',
        '当前工作区正在运行，暂不能改动目录',
      )
    return this.agent.putRoots({ workspaceId, roots })
  }

  // 从已有浏览器记录导入绑定目录。
  async importLegacyRoots(workspaceId: string) {
    const raw =
      localStorage.getItem('code-local-roots') ??
      localStorage.getItem('council-local-roots')
    const stored = raw ? legacyRoots.safeParse(JSON.parse(raw)) : undefined
    const roots = stored?.success ? stored.data[workspaceId] : undefined
    if (!roots || !roots.length)
      throw new AppError('NOT_FOUND', '当前工作区没有旧版目录记录')
    const list =
      typeof roots === 'string'
        ? [
            {
              id: crypto.randomUUID(),
              label: roots.split(/[\\/]/).filter(Boolean).at(-1) || roots,
              absolutePath: roots,
            },
          ]
        : roots
    const current = await this.roots(workspaceId)
    return this.saveRoots(workspaceId, [
      ...current,
      ...list.filter(
        (root) =>
          !current.some(
            (item) => item.absolutePath === root.absolutePath || item.id === root.id,
          ),
      ),
    ])
  }

  // 绑定粘贴或上传的图片，返回其内容地址。
  uploadImage(file: File) {
    return this.images.upload(file)
  }

  // 读取图片用于界面预览，沿用本机缓存和云端取回规则。
  readImage(hash: string, signal?: AbortSignal) {
    return this.images.getBlob(hash, signal)
  }

  // 统一准备各输入框的附件。
  prepareAttachments(drafts: readonly DraftAttachment[]) {
    return prepareAttachments(drafts, (file) => this.uploadImage(file), isImageMime)
  }

  // 新工作区还没有根目录，文件引用由后续运行按已绑定目录展开。
  createWorkspaceWithTask(
    workspaceName: string,
    taskName: string,
    requirement: string,
    attachments: MessageAttachment[],
  ) {
    return this.workbench.createWorkspaceWithTask(
      workspaceName,
      taskName,
      requirement,
      attachments,
    )
  }

  // 创建任务时保留无法展开的引用并显示具体原因。
  async createTaskWithRefs(
    workspaceId: string,
    name: string,
    requirement: string,
    attachments: MessageAttachment[],
  ) {
    this.workbench.requireWorkspace(workspaceId)
    if (!name.trim() || (!requirement.trim() && !attachments.length))
      throw new AppError('VALIDATION_ERROR', '任务名称和要求不能为空')
    const roots = await this.roots(workspaceId, AbortSignal.timeout(2500)).catch(
      () => [],
    )
    const expanded = await this.assembler.expandReferences(
      requirement.trim() || '请根据随附文件完成任务。',
      workspaceId,
      roots,
      AbortSignal.timeout(15_000),
    )
    if (expanded.warning)
      toaster.create({
        title: '部分文件引用未展开',
        description: expanded.warning,
        type: 'warning',
      })
    return this.workbench
      .requireWorkspace(workspaceId)
      .createTask(name, expanded.text, attachments)
  }

  // 采用旁注领域模型生成的文本更新该栏草稿。
  adoptNoteToDraft(
    task: TaskModel,
    column: Column,
    noteId: string,
    current: string,
  ) {
    const note = task.notes.find(
      (item) => item.id === noteId && item.column === column,
    )
    return [current, note?.adoptionText].filter(Boolean).join('\n\n')
  }

  // 用户确认后恢复最近一次执行的各根目录检查点。
  async rollbackExecution(workspaceId: string, task: TaskModel) {
    const runSignal = this.runs.beginTask(workspaceId, task.id)
    try {
      const ref = task.latestChangeSet?.checkpointRef
      if (!ref)
        throw new AppError('STAGE_PRECONDITION_FAILED', '当前变更集缺少本机检查点')
      const checkpoint = checkpointSchema.safeParse(JSON.parse(ref))
      if (!checkpoint.success)
        throw new AppError('VALIDATION_ERROR', '检查点记录无效')
      const roots = await this.roots(workspaceId, runSignal)
      const entries = Object.entries(checkpoint.data)
      if (
        !entries.length ||
        entries.some(([rootId]) => !roots.some(({ id }) => id === rootId))
      )
        throw new AppError('ROOT_NOT_FOUND', '无法匹配检查点的本机根目录')
      const restored: string[] = []
      for (const [rootId, rootRef] of entries) {
        const result = await this.agent.restoreCheckpoint(
          { workspaceId, rootId, ref: rootRef },
          runSignal,
        )
        restored.push(...result.restoredFiles)
      }
      toaster.create({
        title: '已恢复检查点',
        description: '恢复了 ' + restored.length + ' 项文件变更',
        type: 'success',
      })
      return restored
    } finally {
      this.runs.finishTask(task.id)
    }
  }

  // 应用本机配对和同步偏好。
  saveConnections(values: ConnectionValues) {
    const before = this.connections.values
    this.connections.save(values)
    const after = this.connections.values
    if (
      before.agentUrl !== after.agentUrl ||
      before.agentToken !== after.agentToken
    ) {
      void this.health.checkNow()
      void this.models.refresh()
    }
    if (before.autoSync !== after.autoSync) this.sync.setAutoSync(after.autoSync)
  }
}

// 应用容器的公开契约由组合根推导。
export type AppContainer = Awaited<ReturnType<typeof createAppContainer>>

// 水合领域树并接通浏览器、模型、同步与本机代理。
export async function createAppContainer() {
  const storage = new IdbStore()
  const workbench = await PersistenceDriver.hydrate(storage)
  const persistence = new PersistenceDriver(workbench, storage, reportError)
  const runs = new RunStore()
  const connections = new ConnectionSettings()
  const agentConnection: AgentConnection = {
    url: () => connections.values.agentUrl,
    token: () => connections.values.agentToken,
  }
  const models = new ModelCatalog(agentConnection)
  const agent = new LocalAgentClient(agentConnection)
  const health = new HealthMonitor(agent)
  const syncClient = new SyncClient({
    getAgentUrl: agentConnection.url,
    getToken: agentConnection.token,
  })
  const images = new BlobCache(syncClient)
  const sync = new SyncEngine(persistence, syncClient, {
    canApply: (kind, id) =>
      kind === 'workspace'
        ? !runs.isWorkspaceRunning(id)
        : kind === 'task'
          ? !runs.isTaskRunning(id)
          : true,
  })
  const references = new RefResolver(agent)
  const assembler = new ContextAssembler(images, references)
  const provider = new OpenAiCompatProvider(agentConnection)
  const registry = new ToolRegistry(agent)
  const workflow = new WorkflowOrchestrator(
    workbench,
    runs,
    assembler,
    provider,
    registry,
    agent,
  )
  const commands = new AppCommands(
    workbench,
    agent,
    assembler,
    images,
    runs,
    connections,
    health,
    models,
    sync,
    workflow,
  )
  sync.setAutoSync(connections.values.autoSync)
  health.start(() => workbench.workspaces[0]?.id ?? '')
  void models.refresh()
  // 页面隐藏或离开时尽量保存尚未提交的领域变更。
  const flush = () => {
    void persistence.flush().catch(reportError)
  }
  // 页面恢复可见时不需要额外刷盘。
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', flush)

  // 清理容器持有的监听和后台任务，并等待待写数据落盘。
  const dispose = () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', flush)
    health.stop()
    sync.dispose()
    return persistence.dispose()
  }
  return { workbench, runs, connections, health, models, sync, commands, dispose }
}
