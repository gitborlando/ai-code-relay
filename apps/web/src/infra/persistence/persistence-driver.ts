import { AppError, SettingsSchema } from '@code/contracts'
import { getSnapshot, onPatches, type Patch } from 'mobx-keystone'
import { WorkbenchModel, type WorkspaceModel } from '../../domain'
import {
  initializeStorage,
  type StorageAdapter,
  type StorageChanges,
} from './idb-store'

// 旧版工作台在浏览器中的存储键。
const legacyKey = 'council-workbench-v2'

// 供同步层订阅的聚合变更。
export type EntityMutation =
  { kind: 'settings' } | { kind: 'workspace' | 'task'; id: string; deleted: boolean }

// 跟踪聚合脏标记，并把变更合并成异步事务。
export class PersistenceDriver {
  // 监听已持久化的实体变化。
  private readonly listeners = new Set<(entities: EntityMutation[]) => void>()
  // 标记可能有写入或删除的工作区。
  private readonly dirtyWorkspaces = new Set<string>()
  // 标记可能有写入或删除的任务。
  private readonly dirtyTasks = new Set<string>()
  // 索引各工作区的任务 ID，以识别删除操作。
  private readonly taskIds = new Map<string, Set<string>>()
  // 从任务 ID 直接查找当前工作区。
  private readonly owners = new Map<string, string>()
  // 标记设置的脏状态。
  private dirtySettings = false
  // 当前防抖计时器。
  private timer?: ReturnType<typeof setTimeout>
  // 串行化防抖和显式刷盘。
  private writes = Promise.resolve()
  // 取消 Keystone 监听的函数。
  private readonly unsubscribe: () => void

  // 以已经完成 hydration 的模型树启动增量追踪。
  constructor(
    readonly workbench: WorkbenchModel,
    readonly storage: StorageAdapter,
    private readonly onError: (error: unknown) => void,
  ) {
    for (const workspace of workbench.workspaces) {
      this.taskIds.set(workspace.id, new Set(workspace.tasks.map(({ id }) => id)))
      for (const { id } of workspace.tasks) this.owners.set(id, workspace.id)
    }
    this.unsubscribe = onPatches(workbench, (patches) => {
      for (const patch of patches) this.track(patch)
      this.schedule()
    })
  }

  // 优先从 IndexedDB 加载，首次运行提交旧数据后才删除迁移源。
  static async hydrate(
    storage: StorageAdapter,
    legacy: Pick<Storage, 'getItem' | 'removeItem'> = localStorage,
  ) {
    const saved = await storage.load()
    if (saved !== undefined) return WorkbenchModel.fromDomainSnapshot(saved)
    const raw = legacy.getItem(legacyKey)
    let workbench: WorkbenchModel
    try {
      workbench =
        raw === null
          ? new WorkbenchModel({})
          : WorkbenchModel.fromDomainSnapshot(JSON.parse(raw))
    } catch {
      throw new AppError('VALIDATION_ERROR', '旧版工作台快照无法迁移，已保留原数据')
    }
    await storage.write(initializeStorage(workbench.toDomainSnapshot()))
    if (raw !== null) legacy.removeItem(legacyKey)
    return workbench
  }

  // 订阅事务提交后的实体事件。
  onEntityMutated(listener: (entities: EntityMutation[]) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  // 更新单一工作区的任务成员索引和增删标记。
  private trackMembers(workspace: WorkspaceModel, patch: Patch) {
    const before = this.taskIds.get(workspace.id) ?? new Set<string>()
    const after = new Set(workspace.tasks.map(({ id }) => id))
    for (const id of before) {
      if (after.has(id)) continue
      this.owners.delete(id)
      this.dirtyTasks.add(id)
    }
    for (const id of after) {
      if (before.has(id)) continue
      this.owners.set(id, workspace.id)
      this.dirtyTasks.add(id)
    }
    const index = patch.path[3]
    const replaced = typeof index === 'number' ? workspace.tasks[index] : undefined
    if (patch.op === 'replace' && replaced) this.dirtyTasks.add(replaced.id)
    this.taskIds.set(workspace.id, after)
    this.dirtyWorkspaces.add(workspace.id)
  }

  // 从 Keystone 路径识别设置、工作区元数据、任务及其结构增删。
  private track(patch: Patch) {
    const [key, workspaceIndex, field, taskIndex, nested] = patch.path
    if (key === 'settings') {
      this.dirtySettings = true
      return
    }
    if (key !== 'workspaces') return
    const workspace =
      typeof workspaceIndex === 'number'
        ? this.workbench.workspaces[workspaceIndex]
        : undefined
    if (field === undefined) {
      const live = new Set(this.workbench.workspaces.map(({ id }) => id))
      for (const [id, tasks] of this.taskIds) {
        if (live.has(id)) continue
        this.dirtyWorkspaces.add(id)
        this.taskIds.delete(id)
        for (const taskId of tasks) {
          this.owners.delete(taskId)
          this.dirtyTasks.add(taskId)
        }
      }
      for (const current of this.workbench.workspaces) {
        if (
          !this.taskIds.has(current.id) ||
          (patch.op === 'replace' && workspace === current)
        )
          this.trackMembers(current, patch)
      }
      return
    }
    if (!workspace) return
    if (field !== 'tasks') {
      this.dirtyWorkspaces.add(workspace.id)
      return
    }
    if (nested === undefined) {
      this.trackMembers(workspace, patch)
      return
    }
    const task =
      typeof taskIndex === 'number' ? workspace.tasks[taskIndex] : undefined
    if (task) this.dirtyTasks.add(task.id)
  }

  // 把连续修改合并进同一次刷盘。
  private schedule() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      void this.flush().catch(this.onError)
    }, 300)
  }

  // 立即保存当前脏聚合，序列化并行触发的写入。
  flush() {
    clearTimeout(this.timer)
    const write = this.writes.then(() => this.writeDirty())
    this.writes = write.catch(() => {})
    return write
  }

  // 仅序列化脏标记中的聚合，事务失败时保留其脏标记。
  private async writeDirty() {
    const settings = this.dirtySettings
    const workspaces = [...this.dirtyWorkspaces]
    const tasks = [...this.dirtyTasks]
    if (!settings && !workspaces.length && !tasks.length) return
    const changes: StorageChanges = {
      settings: settings
        ? SettingsSchema.parse(getSnapshot(this.workbench.settings))
        : undefined,
      workspaces: new Map(
        workspaces.map((id) => {
          const item = this.workbench.findWorkspace(id)
          return [
            id,
            item
              ? {
                  id,
                  name: item.name,
                  updatedAt: item.updatedAt,
                  taskIds: item.tasks.map((task) => task.id),
                }
              : null,
          ]
        }),
      ),
      tasks: new Map(
        tasks.map((id) => {
          const owner = this.owners.get(id)
          const item =
            owner === undefined
              ? undefined
              : this.workbench.findWorkspace(owner)?.findTask(id)
          return [id, item?.toDomainSnapshot() ?? null]
        }),
      ),
    }
    this.dirtySettings = false
    this.dirtyWorkspaces.clear()
    this.dirtyTasks.clear()
    try {
      await this.storage.write(changes)
    } catch (error) {
      this.dirtySettings ||= settings
      for (const id of workspaces) this.dirtyWorkspaces.add(id)
      for (const id of tasks) this.dirtyTasks.add(id)
      throw new AppError('INTERNAL_ERROR', '工作台数据无法保存', {
        cause: String(error),
      })
    }
    const mutations: EntityMutation[] = []
    if (settings) mutations.push({ kind: 'settings' })
    for (const [id, row] of changes.workspaces)
      mutations.push({ kind: 'workspace', id, deleted: row === null })
    for (const [id, row] of changes.tasks)
      mutations.push({ kind: 'task', id, deleted: row === null })
    for (const listener of this.listeners) listener(mutations)
  }

  // 停止监听前保存所有未提交的聚合。
  async dispose() {
    this.unsubscribe()
    await this.flush()
  }
}
