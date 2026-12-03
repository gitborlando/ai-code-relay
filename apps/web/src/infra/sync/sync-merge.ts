import { AppError, type SyncEntityMeta, type SyncManifest } from '@code/contracts'
import { entityKey, settingsKey } from './sync-records'

// 每个实体的三方比较结果。
type Mode = 'push' | 'pull' | 'same' | 'conflict' | 'hold' | 'drop'

// 记录本次比较的三端版本，选择前可以重新验证。
export interface SyncLane {
  key: string
  base?: SyncEntityMeta
  local?: SyncEntityMeta
  remote?: SyncEntityMeta
  parent?: string
  mode: Mode
}

// UI 只需要决定保留哪一侧的正文。
export type SyncChoice = 'local' | 'remote'

// 墓碑和缺少正文都表示此侧没有有效实体。
export function isLive(meta: SyncEntityMeta | undefined): meta is SyncEntityMeta {
  return !!meta && !meta.deleted
}

// 仅比较有效内容，避免把修订号差异当成内容冲突。
function sameContent(a?: SyncEntityMeta, b?: SyncEntityMeta) {
  return (isLive(a) ? a.hash : null) === (isLive(b) ? b.hash : null)
}

// 没有基准时也要识别显式墓碑，防止旧设备自动复活已删除实体。
function remoteChanged({ remote, base }: SyncLane) {
  return !sameContent(remote, base) || (!base && remote?.deleted === true)
}

// 区分单侧改动、双侧改动和已经一致的实体。
function compare(lane: SyncLane, pristineSettings: boolean): Mode {
  const { key, local, remote, base } = lane
  // 当前协议以墓碑表达删除，清单暂时缺项时修复索引而不删除本地对象。
  if (!remote && isLive(base)) return 'push'
  if (sameContent(local, remote)) return 'same'
  if (key === settingsKey && !base && pristineSettings && isLive(remote))
    return 'pull'
  const changedLocally = !sameContent(local, base)
  const changedRemotely = remoteChanged(lane)
  if (changedLocally && changedRemotely) return 'conflict'
  return changedLocally ? 'push' : 'pull'
}

// 在分析任务前构建工作区和任务的归属索引。
function buildLanes(
  base: SyncManifest,
  local: ReadonlyMap<string, SyncEntityMeta>,
  remote: SyncManifest,
) {
  const keys = new Set([
    ...local.keys(),
    ...Object.keys(base.entities),
    ...Object.keys(remote.entities),
  ])
  const lanes = new Map<string, SyncLane>()
  const children = new Map<string, SyncLane[]>()
  for (const key of keys) {
    const lane: SyncLane = {
      key,
      local: local.get(key),
      base: base.entities[key],
      remote: remote.entities[key],
      mode: 'same',
    }
    const owners = new Set([
      lane.local?.workspaceId,
      lane.base?.workspaceId,
      lane.remote?.workspaceId,
    ])
    owners.delete(undefined)
    if (owners.size > 1)
      throw new AppError('VALIDATION_ERROR', '同一任务的工作区标识不一致', { key })
    const owner = owners.values().next().value
    if (owner !== undefined) {
      lane.parent = entityKey('workspace', owner)
      const siblings = children.get(lane.parent) ?? []
      siblings.push(lane)
      children.set(lane.parent, siblings)
    }
    lanes.set(key, lane)
  }
  return { lanes, children }
}

// 工作区删除与另一侧新增或编辑任务相遇时，由用户决定整个删除操作。
function workspaceMode(lane: SyncLane, children: readonly SyncLane[]): Mode {
  const mode = compare(lane, false)
  if (
    mode === 'pull' &&
    !isLive(lane.remote) &&
    children.some(
      (task) => isLive(task.local) && !sameContent(task.local, task.base),
    )
  )
    return 'conflict'
  if (
    mode === 'push' &&
    !isLive(lane.local) &&
    children.some((task) => isLive(task.remote) && remoteChanged(task))
  )
    return 'conflict'
  return mode
}

// 父工作区未决时暂停子任务合并，确定删除时同时收敛子任务墓碑。
function taskMode(task: SyncLane, parent: SyncLane | undefined): Mode {
  if (!parent || parent.mode === 'conflict') return 'hold'
  const winner = parent.mode === 'pull' ? parent.remote : parent.local
  if (!isLive(winner)) {
    return parent.base || parent.remote?.deleted ? 'drop' : 'hold'
  }
  // 选择恢复父工作区时，被级联移除的一侧不再单独产生任务冲突。
  if (parent.mode === 'pull' && !isLive(parent.local))
    return isLive(task.remote) ? 'pull' : 'same'
  if (parent.mode === 'push' && !isLive(parent.remote)) {
    if (!isLive(task.local)) return 'drop'
    return sameContent(task.local, task.remote) ? 'same' : 'push'
  }
  return compare(task, false)
}

// 在应用用户选择前生成当前冲突版本，包含可能被级联删除的任务。
export function conflictStamp(lane: SyncLane, children: readonly SyncLane[] = []) {
  // 仅保留影响冲突判断的内容、修订、墓碑和归属。
  const version = (meta?: SyncEntityMeta) =>
    meta && [meta.hash, meta.rev, !!meta.deleted, meta.workspaceId]
  // 以稳定顺序列出该冲突涉及的版本。
  const parts = ({ key, base, local, remote }: SyncLane) => [
    key,
    version(base),
    version(local),
    version(remote),
  ]
  return JSON.stringify([
    parts(lane),
    ...[...children].sort((a, b) => a.key.localeCompare(b.key)).map(parts),
  ])
}

// 先处理父工作区，再处理能在合并结果中找到父工作区的任务。
export function planMerge(
  base: SyncManifest,
  local: ReadonlyMap<string, SyncEntityMeta>,
  remote: SyncManifest,
  pristineSettings: boolean,
  choices: ReadonlyMap<string, SyncChoice> = new Map(),
) {
  const { lanes, children } = buildLanes(base, local, remote)
  for (const lane of lanes.values()) {
    if (lane.parent) continue
    lane.mode =
      lane.key === settingsKey
        ? compare(lane, pristineSettings)
        : workspaceMode(lane, children.get(lane.key) ?? [])
    applyChoice(lane, choices.get(lane.key))
  }
  for (const lane of lanes.values()) {
    if (!lane.parent) continue
    lane.mode = taskMode(lane, lanes.get(lane.parent))
    applyChoice(lane, choices.get(lane.key))
  }
  return { lanes, children }
}

// 已经过期校验的选择只覆盖当前仍然存在的冲突。
function applyChoice(lane: SyncLane, choice?: SyncChoice) {
  if (lane.mode === 'conflict' && choice)
    lane.mode = choice === 'local' ? 'push' : 'pull'
}
