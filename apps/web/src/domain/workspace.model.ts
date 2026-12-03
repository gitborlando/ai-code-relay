import { AppError, type Task, type Workspace } from '@code/contracts'
import { Model, model, modelAction, prop } from 'mobx-keystone'
import { TaskModel } from './task.model'

// 管理一个工作区内的任务集合。
@model('code/Workspace')
export class WorkspaceModel extends Model({
  // 工作区标识。
  id: prop<Workspace['id']>(),
  // 显示名称。
  name: prop<Workspace['name']>(),
  // 工作区内的任务实例。
  tasks: prop<TaskModel[]>(() => []),
  // 工作区自身变更的时间。
  updatedAt: prop<Workspace['updatedAt']>(),
}) {
  // 按名称创建任务并加入工作区。
  @modelAction createTask(
    name: string,
    requirement: string,
    attachments?: Task['attachments'],
  ) {
    if (!name.trim() || !requirement.trim())
      throw new AppError('VALIDATION_ERROR', '任务名称和要求不能为空')
    const task = TaskModel.create(name.trim(), requirement, attachments)
    this.tasks.push(task)
    return task
  }

  // 移除指定任务。
  @modelAction removeTask(taskId: string) {
    const index = this.tasks.findIndex((item) => item.id === taskId)
    if (index >= 0) this.tasks.splice(index, 1)
  }

  // 局部应用一个同步任务快照。
  @modelAction putTask(task: Task) {
    const index = this.tasks.findIndex((item) => item.id === task.id)
    if (index < 0) this.tasks.push(TaskModel.fromDomain(task))
    else this.tasks[index] = TaskModel.fromDomain(task)
  }

  // 局部应用工作区自身的远端元数据。
  @modelAction applyMetadata(name: string, updatedAt: number) {
    this.name = name
    this.updatedAt = updatedAt
  }

  // 查找指定任务。
  findTask(taskId: string) {
    return this.tasks.find(({ id }) => id === taskId)
  }

  // 获取必需的任务或返回结构化错误。
  requireTask(taskId: string) {
    const task = this.findTask(taskId)
    if (!task) throw new AppError('NOT_FOUND', '找不到任务')
    return task
  }

  // 从领域快照还原工作区。
  static fromDomain({ tasks, ...workspace }: Workspace) {
    return new WorkspaceModel({
      ...workspace,
      tasks: tasks.map(TaskModel.fromDomain),
    })
  }
}
