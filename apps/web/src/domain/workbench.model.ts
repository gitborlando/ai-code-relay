import {
  AppError,
  CURRENT_SCHEMA_VERSION,
  migrateWorkbenchSnapshot,
  WorkbenchSnapshotSchema,
  type Settings,
  type Task,
  type WorkbenchSnapshot,
  type Workspace,
} from '@code/contracts'
import { getSnapshot, Model, model, modelAction, prop } from 'mobx-keystone'
import { SettingsModel } from './settings.model'
import { WorkspaceModel } from './workspace.model'

// 工作台聚合根，负责创建工作区与交换领域快照。
@model('code/Workbench')
export class WorkbenchModel extends Model({
  // 持久化版本。
  schemaVersion: prop<WorkbenchSnapshot['schemaVersion']>(CURRENT_SCHEMA_VERSION),
  // 工作台中的所有工作区。
  workspaces: prop<WorkspaceModel[]>(() => []),
  // 可参与多端同步的通用设置。
  settings: prop<SettingsModel>(() => new SettingsModel({})),
}) {
  // 验证名称后构造尚未加入工作台的工作区。
  private buildWorkspace(name: string) {
    if (!name.trim()) throw new AppError('VALIDATION_ERROR', '工作区名称不能为空')
    return new WorkspaceModel({
      id: crypto.randomUUID(),
      name: name.trim(),
      updatedAt: Date.now(),
    })
  }

  // 创建空工作区。
  @modelAction createWorkspace(name: string) {
    const workspace = this.buildWorkspace(name)
    this.workspaces.push(workspace)
    return workspace
  }

  // 首个任务创建成功后再把工作区加入工作台。
  @modelAction createWorkspaceWithTask(
    workspaceName: string,
    taskName: string,
    requirement: string,
    attachments: Task['attachments'],
  ) {
    const workspace = this.buildWorkspace(workspaceName)
    const task = workspace.createTask(taskName, requirement, attachments)
    this.workspaces.push(workspace)
    return { workspaceId: workspace.id, taskId: task.id }
  }

  // 移除工作区及其任务集合。
  @modelAction removeWorkspace(id: string) {
    const index = this.workspaces.findIndex((item) => item.id === id)
    if (index >= 0) this.workspaces.splice(index, 1)
  }

  // 查找工作区。
  findWorkspace(id: string) {
    return this.workspaces.find((item) => item.id === id)
  }

  // 获取必需的工作区或返回结构化错误。
  requireWorkspace(id: string) {
    const workspace = this.findWorkspace(id)
    if (!workspace) throw new AppError('NOT_FOUND', '找不到工作区')
    return workspace
  }

  // 应用远端工作区元数据，同时保留现有任务实例。
  @modelAction putWorkspace(metadata: Pick<Workspace, 'id' | 'name' | 'updatedAt'>) {
    const workspace = this.findWorkspace(metadata.id)
    if (workspace) workspace.applyMetadata(metadata.name, metadata.updatedAt)
    else this.workspaces.push(new WorkspaceModel(metadata))
  }

  // 局部应用已校验的同步设置。
  @modelAction putSettings(settings: Settings) {
    this.settings = new SettingsModel(settings)
  }

  // 只保留契约字段，去除 Keystone 的内部元数据。
  toDomainSnapshot(): WorkbenchSnapshot {
    return WorkbenchSnapshotSchema.parse(getSnapshot(this))
  }

  // 升级和校验原始数据后创建工作台模型树。
  static fromDomainSnapshot(raw: unknown) {
    const { schemaVersion, settings, workspaces } = migrateWorkbenchSnapshot(raw)
    return new WorkbenchModel({
      schemaVersion,
      settings: new SettingsModel(settings),
      workspaces: workspaces.map(WorkspaceModel.fromDomain),
    })
  }
}
