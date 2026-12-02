import { jsonFy } from '@gitborlando/utils'
import { applySnapshot, getSnapshot } from 'mobx-keystone'
import type { WorkbenchModel } from '../models/workbench-model'
import { SyncService } from './sync'

// 只序列化可同步模型；本机根目录不在模型树内。
export const workbenchRecords = (data: WorkbenchModel): Record<string, string> => {
  const snapshot = getSnapshot(data)
  const values: Record<string, string> = {
    settings_global: jsonFy(snapshot.settings),
    workspaces_meta: jsonFy(
      snapshot.workspaces.map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        taskIds: workspace.tasks.map((task) => task.id),
      })),
    ),
  }
  for (const workspace of snapshot.workspaces)
    for (const task of workspace.tasks)
      values['task_' + task.id.replace(/[^a-zA-Z0-9_]/g, '_')] = jsonFy(task)
  return values
}
export const syncWorkbench = async (
  data: WorkbenchModel,
  sync: SyncService,
): Promise<void> => {
  await sync.push(workbenchRecords(data))
}
export const pullWorkbench = async (
  data: WorkbenchModel,
  sync: SyncService,
): Promise<boolean> => {
  const initial = JSON.stringify(getSnapshot(data))
  const values = await sync.pull(workbenchRecords(data))
  if (!Object.keys(values).length) return false
  if (initial !== JSON.stringify(getSnapshot(data)))
    throw new Error('拉取期间本地数据发生变化，请重新拉取')
  if (!values.settings_global || !values.workspaces_meta)
    throw new Error('云端数据不完整')
  const metadata = JSON.parse(values.workspaces_meta) as Array<{
    id: string
    name: string
    taskIds: string[]
  }>
  const workspaces = metadata.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    tasks: workspace.taskIds.map((id) => {
      const key = 'task_' + id.replace(/[^a-zA-Z0-9_]/g, '_')
      if (!values[key]) throw new Error('云端任务缺失：' + id)
      return JSON.parse(values[key]!)
    }),
  }))
  applySnapshot(data, {
    ...getSnapshot(data),
    settings: JSON.parse(values.settings_global),
    workspaces,
  })
  return true
}
