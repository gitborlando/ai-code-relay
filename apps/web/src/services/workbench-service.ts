import { onSnapshot } from 'mobx-keystone'
import { WorkbenchModel } from '../models/workbench-model'
import type { LocalRoot } from './local-agent'

// 本机目录只保存在浏览器，不属于可同步的数据模型。
export class WorkbenchService {
  readonly data = new WorkbenchModel({})
  private localRoots = new Map<string, LocalRoot[]>()
  setRoots = (workspaceId: string, roots: LocalRoot[]): void => {
    this.data.workspace(workspaceId)
    this.localRoots.set(
      workspaceId,
      roots.map((root) => ({ ...root })),
    )
  }
  roots = (workspaceId: string): LocalRoot[] =>
    (this.localRoots.get(workspaceId) ?? []).map((root) => ({ ...root }))
  subscribe = (listener: () => void): (() => void) => onSnapshot(this.data, listener)
}
