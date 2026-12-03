import { AppError, type SyncConflict, type SyncEntityMeta } from '@code/contracts'
import { makeObservable, observable, runInAction } from 'mobx'
import type { PersistenceDriver } from '../persistence/persistence-driver'
import { mapConcurrent, requireActive, type SyncClient } from './sync-client'
import {
  conflictStamp,
  isLive,
  planMerge,
  type SyncChoice,
  type SyncLane,
} from './sync-merge'
import {
  decodeRecord,
  defaultSettingsRaw,
  entityKey,
  loadRemote,
  localRecords,
  makeManifest,
  parseManifest,
  pullRecord,
  recordHashes,
  settingsKey,
  type LocalRecord,
} from './sync-records'

// 记录上次已接受的各实体版本，冲突实体保持原基准。
const baseKey = 'baseManifest'

// 控制是否在本地持久化后静默同步。
export interface SyncEngineOptions {
  autoSync?: boolean
  // 锁定正在运行的聚合，延迟应用云端变更。
  canApply?: (kind: 'settings' | 'workspace' | 'task', id: string) => boolean
}

// 同步界面的四种状态。
export type SyncStatus = 'idle' | 'syncing' | 'conflict' | 'error'

// 比较安全应用所需的本地记录，并检查工作区下的任务集合。
function unchanged(
  lane: SyncLane,
  before: ReadonlyMap<string, LocalRecord>,
  current: ReadonlyMap<string, LocalRecord>,
  changedParents: ReadonlySet<string>,
) {
  if (lane.parent && !current.has(lane.parent) && before.has(lane.parent))
    return false
  if (lane.key.startsWith('workspace_') && changedParents.has(lane.key)) return false
  return before.get(lane.key)?.raw === current.get(lane.key)?.raw
}

// 查找所有新增、删除或编辑任务的父工作区。
function changedTaskParents(
  before: ReadonlyMap<string, LocalRecord>,
  current: ReadonlyMap<string, LocalRecord>,
) {
  const changed = new Set<string>()
  for (const key of new Set([...before.keys(), ...current.keys()])) {
    const old = before.get(key)
    const latest = current.get(key)
    const owner = old?.workspaceId ?? latest?.workspaceId
    if (owner && old?.raw !== latest?.raw) changed.add(entityKey('workspace', owner))
  }
  return changed
}

// 从当前两侧修订和共同祖先生成下一版本，删除时沿用最近正文摘要。
function revisionFor(lane: SyncLane): SyncEntityMeta | undefined {
  const { base, local, remote, mode } = lane
  const deleted = mode === 'drop' || !local
  if (mode === 'drop' && !isLive(remote)) return undefined
  const source = deleted ? (remote ?? base) : local
  if (!source) return undefined
  const rev = Math.max(base?.rev ?? 0, remote?.rev ?? 0) + 1
  if (!Number.isSafeInteger(rev))
    throw new AppError('VALIDATION_ERROR', '同步修订号超出范围', { key: lane.key })
  return {
    hash: source.hash,
    rev,
    updatedAt: deleted ? Date.now() : source.updatedAt,
    ...(deleted ? { deleted: true } : {}),
    ...(source.workspaceId ? { workspaceId: source.workspaceId } : {}),
  }
}

// 让调用者提示刷新当前同步冲突后重新选择。
function staleConflict(key?: string) {
  return new AppError(
    'SYNC_CONFLICT',
    '同步版本已变化，请刷新后重新选择',
    key ? { key } : undefined,
  )
}

// 按聚合合并本地工作台和云端清单，局部应用并保留未决冲突。
export class SyncEngine {
  // 当前同步状态，供设置界面订阅。
  status: SyncStatus = 'idle'
  // 最近一次成功合并并持久化基准的时间。
  lastSyncedAt: number | null = null
  // 待同步的变更、依赖受阻的记录和未决冲突数量。
  pendingCount = 0
  // 当前可见冲突的不可变列表。
  conflicts: readonly SyncConflict[] = []
  // 最近一个可用于 UI 提示的结构化错误。
  lastError: AppError | null = null

  // 当前可见冲突所对应的三方版本，防止使用过期选择。
  private conflictStamps = new Map<string, string>()
  // 等待下一次同步的本地变更键。
  private readonly dirty = new Set<string>()
  // 上一轮仍有待处理的云端或本地实体键。
  private pending = new Set<string>()
  // 传输中的同步承诺，避免同一实例并行写清单。
  private active?: Promise<void>
  // 停止同步后的请求取消信号。
  private readonly controller = new AbortController()
  // 去除高频本地修改造成的重复网络同步。
  private timer?: ReturnType<typeof setTimeout>
  // 是否启用后台同步。
  private autoSync: boolean
  // 释放持久化事件监听器。
  private readonly unsubscribe: () => void

  // 使用已完成 hydration 的持久化驱动和已配置鉴权的客户端。
  constructor(
    private readonly persistence: PersistenceDriver,
    private readonly client: SyncClient,
    private readonly options: SyncEngineOptions = {},
  ) {
    this.autoSync = options.autoSync ?? false
    makeObservable(this, {
      status: observable,
      lastSyncedAt: observable,
      pendingCount: observable,
      conflicts: observable.ref,
      lastError: observable.ref,
    })
    this.unsubscribe = persistence.onEntityMutated((entities) => {
      for (const entity of entities) {
        // 不让同步键编码错误反向中断已提交的持久化事件。
        try {
          this.dirty.add(
            entity.kind === 'settings'
              ? settingsKey
              : entityKey(entity.kind, entity.id),
          )
        } catch (error) {
          this.reportError(error)
        }
      }
      this.updatePending()
      this.schedule()
    })
  }

  // 切换后台同步，启用时把已经发生的变更纳入防抖。
  setAutoSync(enabled: boolean) {
    this.autoSync = enabled
    this.schedule()
  }

  // 手动同步和后台同步共享当前进行中的同一轮合并。
  syncNow(): Promise<void> {
    return this.active ?? this.start(new Map())
  }

  // 只解决 UI 当前显示的该实体冲突。
  async resolveConflict(key: string, choice: SyncChoice) {
    if (!this.conflictStamps.has(key)) throw staleConflict(key)
    await this.resolve(new Map([[key, choice]]))
  }

  // 在同一轮开始时检查全部可见冲突的版本，然后提交选择。
  async resolveAllConflicts(choice: SyncChoice) {
    if (!this.conflicts.length) return
    await this.resolve(new Map(this.conflicts.map(({ key }) => [key, choice])))
  }

  // 清理监听和后台任务，释放正在执行的网络操作。
  dispose() {
    clearTimeout(this.timer)
    this.unsubscribe()
    this.controller.abort()
  }

  // 限制自动同步节奏，后台错误已记录在 observable 状态。
  private schedule() {
    clearTimeout(this.timer)
    if (
      !this.autoSync ||
      this.active ||
      !this.dirty.size ||
      this.controller.signal.aborted
    )
      return
    this.timer = setTimeout(() => void this.syncNow().catch(() => {}), 2000)
  }

  // 更新实体队列计数，避免脏标记与冲突重复计数。
  private updatePending() {
    runInAction(() => {
      this.pendingCount = new Set([...this.pending, ...this.dirty]).size
    })
  }

  // 将基础设施异常统一转换为业务错误，保留已知的错误码。
  private reportError(error: unknown) {
    const failure = AppError.isAppError(error)
      ? error
      : new AppError('INTERNAL_ERROR', '同步失败', { cause: String(error) })
    runInAction(() => {
      this.status =
        failure.code === 'SYNC_CONFLICT' && this.conflicts.length
          ? 'conflict'
          : 'error'
      this.lastError = failure
    })
    return failure
  }

  // 保存用户看到的冲突版本，再读取所有端点验证选择仍然有效。
  private resolve(choices: ReadonlyMap<string, SyncChoice>) {
    if (this.active)
      throw new AppError('SYNC_CONFLICT', '同步进行中，请等待同步完成')
    return this.start(choices, new Map(this.conflictStamps))
  }

  // 串行开始一轮同步，失败时保留原有的待同步实体。
  private async start(
    choices: ReadonlyMap<string, SyncChoice>,
    expected?: ReadonlyMap<string, string>,
  ) {
    requireActive(this.controller.signal)
    clearTimeout(this.timer)
    const initialDirty = new Set(this.dirty)
    // 让 active 在访问持久化之前先赋值，后续事件只进入下一轮。
    const work = Promise.resolve().then(() =>
      this.merge(choices, initialDirty, expected),
    )
    const active = work
      .catch((error: unknown) => {
        for (const key of initialDirty) this.pending.add(key)
        throw this.reportError(error)
      })
      .finally(() => {
        this.active = undefined
        this.updatePending()
        this.schedule()
      })
    this.active = active
    runInAction(() => {
      this.status = 'syncing'
      this.lastError = null
    })
    return active
  }

  // 读取三方版本、上传不可变正文、提交清单，最后局部应用远端记录。
  private async merge(
    choices: ReadonlyMap<string, SyncChoice>,
    initialDirty: Set<string>,
    expected?: ReadonlyMap<string, string>,
  ) {
    const signal = this.controller.signal
    const client = this.client.forCurrentConnection()
    const { storage, workbench } = this.persistence
    await this.persistence.flush()
    // 这一时刻读取的所有本地实体已被纳入当前合并。
    const before = localRecords(workbench)
    for (const key of this.dirty) initialDirty.add(key)
    this.dirty.clear()
    const [saved, cloud, local] = await Promise.all([
      storage.getMeta(baseKey),
      loadRemote(client, signal),
      recordHashes(before),
    ])
    const base = saved === undefined ? makeManifest([]) : parseManifest(saved)
    const pristine = before.get(settingsKey)?.raw === defaultSettingsRaw()
    const initial = planMerge(base, local, cloud.manifest, pristine)
    const outdated = [...choices.keys()].find((key) => {
      const lane = initial.lanes.get(key)
      return (
        !lane ||
        lane.mode !== 'conflict' ||
        conflictStamp(lane, initial.children.get(key)) !== expected?.get(key)
      )
    })
    const plan =
      choices.size && !outdated
        ? planMerge(base, local, cloud.manifest, pristine, choices)
        : initial
    const lanes = [...plan.lanes.values()]
    const pulls = await this.download(
      client,
      lanes,
      cloud.legacyRecords,
      before,
      signal,
    )
    // 冲突已变化时只刷新冲突列表，不隐式提交用户尚未确认的操作。
    if (outdated) {
      const current = localRecords(workbench)
      this.publishConflicts(lanes, plan.children, before, current, pulls)
      this.pending = new Set(
        lanes.filter((lane) => lane.mode !== 'same').map(({ key }) => key),
      )
      throw staleConflict(outdated)
    }
    const next = new Map(Object.entries(cloud.manifest.entities))
    const committed = await this.commit(
      client,
      lanes,
      next,
      before,
      cloud,
      choices,
      signal,
    )
    // 从这里到模型修改之间不再等待异步操作，避免覆盖网络等待期间的编辑。
    const current = localRecords(workbench)
    const nextBase = new Map(Object.entries(base.entities))
    const remaining = this.apply(
      lanes,
      next,
      committed,
      before,
      current,
      pulls,
      nextBase,
    )
    const applied = localRecords(workbench)
    // 忙碌实体保留原冲突，待工作流结束后可再次选择。
    const visible = lanes.map((lane) => {
      if (lane.mode === 'pull' && remaining.has(lane.key) && choices.has(lane.key))
        return initial.lanes.get(lane.key) ?? lane
      return lane
    })
    this.publishConflicts(visible, plan.children, before, current, pulls)
    await this.persistence.flush()
    await storage.setMeta(baseKey, makeManifest(nextBase))
    // 已同步的拉取也会触发持久化事件，只有事件对应的正文仍一致时才消除回声。
    const latest = localRecords(workbench)
    for (const key of this.dirty) {
      if (
        plan.lanes.has(key) &&
        !remaining.has(key) &&
        applied.get(key)?.raw === latest.get(key)?.raw
      )
        this.dirty.delete(key)
    }
    this.pending = remaining
    runInAction(() => {
      this.status = this.conflicts.length ? 'conflict' : 'idle'
      this.lastSyncedAt = Date.now()
    })
  }

  // 仅下载需要展示冲突或局部应用的非墓碑正文，先行校验所有记录。
  private async download(
    client: SyncClient,
    lanes: readonly SyncLane[],
    legacy: Map<string, LocalRecord> | undefined,
    before: ReadonlyMap<string, LocalRecord>,
    signal: AbortSignal,
  ) {
    const downloads = lanes.filter(
      ({ mode, remote }) =>
        (mode === 'pull' || mode === 'conflict') && isLive(remote),
    )
    return new Map(
      await mapConcurrent(downloads, async ({ key, local, remote }) => {
        if (!remote)
          throw new AppError('VALIDATION_ERROR', '同步清单缺少远端记录', { key })
        const raw = local?.hash === remote.hash ? before.get(key)?.raw : undefined
        const body = raw ?? (await pullRecord(client, key, remote, legacy, signal))
        return [
          key,
          { raw: body, record: decodeRecord(key, body, remote.workspaceId) },
        ] as const
      }),
    )
  }

  // 先提交内容地址，再复读清单确认没有已可见的并发更新。
  private async commit(
    client: SyncClient,
    lanes: readonly SyncLane[],
    next: Map<string, SyncEntityMeta>,
    before: ReadonlyMap<string, LocalRecord>,
    cloud: Awaited<ReturnType<typeof loadRemote>>,
    choices: ReadonlyMap<string, SyncChoice>,
    signal: AbortSignal,
  ) {
    const committed = new Set<string>()
    const upload = new Map<string, string>()
    const pulledParents = new Set(
      lanes
        .filter(
          ({ key, mode }) =>
            key.startsWith('workspace_') && mode === 'pull' && before.has(key),
        )
        .map(({ key }) => key),
    )
    for (const lane of lanes) {
      if (lane.mode !== 'push' && lane.mode !== 'drop') continue
      // 先确认本地接受远端工作区删除，再在后续同步中清理仍存活的云端子任务。
      if (
        lane.mode === 'drop' &&
        (lane.local || (lane.parent && pulledParents.has(lane.parent)))
      )
        continue
      const version = revisionFor(lane)
      if (!version) continue
      committed.add(lane.key)
      next.set(lane.key, version)
      const record = before.get(lane.key)
      if (
        record &&
        !version.deleted &&
        (!isLive(lane.remote) || version.hash !== lane.remote.hash)
      )
        upload.set(version.hash, record.raw)
    }
    // 旧清单首次发布时物化仍被引用的记录，包含未决冲突的云端版本。
    if (cloud.legacyRecords) {
      for (const [key, legacy] of cloud.legacyRecords) {
        const old = cloud.manifest.entities[key]
        const latest = next.get(key)
        if (old && isLive(latest) && latest.hash === old.hash)
          upload.set(old.hash, legacy.raw)
      }
    }
    await mapConcurrent([...upload], ([hash, raw]) =>
      client.putRecord(hash, raw, signal),
    )
    if (
      committed.size ||
      cloud.legacyRecords ||
      choices.size ||
      lanes.some(
        ({ mode }) => mode === 'pull' || mode === 'drop' || mode === 'conflict',
      )
    ) {
      const latest = await client.getManifest(signal)
      if ((latest?.etag ?? null) !== cloud.etag) throw staleConflict()
    }
    // 检查显式选择期间是否发生本地编辑，提交之前还可安全取消。
    if (choices.size) {
      const current = localRecords(this.persistence.workbench)
      const changed = changedTaskParents(before, current)
      const stale = lanes.find(
        (lane) =>
          choices.has(lane.key) && !unchanged(lane, before, current, changed),
      )
      if (stale) throw staleConflict(stale.key)
    }
    if (committed.size || cloud.legacyRecords) {
      await client.putManifest(makeManifest(next), cloud.etag, signal)
    }
    return committed
  }

  // 应用父工作区优先的拉取结果，只推进已处理记录的同步基准。
  private apply(
    lanes: readonly SyncLane[],
    next: ReadonlyMap<string, SyncEntityMeta>,
    committed: ReadonlySet<string>,
    before: ReadonlyMap<string, LocalRecord>,
    current: ReadonlyMap<string, LocalRecord>,
    pulls: Awaited<ReturnType<SyncEngine['download']>>,
    base: Map<string, SyncEntityMeta>,
  ) {
    const { workbench } = this.persistence
    const changed = changedTaskParents(before, current)
    const blocked = new Set<string>()
    const remaining = new Set<string>()
    const ignoreChildren = new Set<string>()
    // 对同步提交前后发生的编辑，只保留本地并在下一轮重新比较。
    const ordered = [
      ...lanes.filter(({ parent }) => !parent),
      ...lanes.filter(({ parent }) => parent),
    ]
    runInAction(() => {
      for (const lane of ordered) {
        const { key, mode, parent } = lane
        const version = next.get(key)
        if (committed.has(key) && version) base.set(key, version)
        if (
          mode === 'conflict' ||
          mode === 'hold' ||
          (parent && blocked.has(parent))
        ) {
          remaining.add(key)
          continue
        }
        if (mode === 'pull' || mode === 'drop') {
          // 普通工作区重命名不会删除子任务，可以独立于任务编辑应用。
          const guardChildren = key.startsWith('workspace_') && !isLive(version)
          if (
            !unchanged(
              lane,
              before,
              current,
              guardChildren ? changed : ignoreChildren,
            ) ||
            !this.applyRemote(lane, version, pulls.get(key)?.record)
          ) {
            blocked.add(key)
            remaining.add(key)
            continue
          }
          if (mode === 'drop' && isLive(version)) {
            remaining.add(key)
            continue
          }
        } else if (!unchanged(lane, before, current, ignoreChildren)) {
          remaining.add(key)
          continue
        }
        if (version) base.set(key, version)
        else base.delete(key)
      }
    })
    return remaining
  }

  // 根据已校验的正文或墓碑调用精确的领域操作。
  private applyRemote(
    lane: SyncLane,
    version: SyncEntityMeta | undefined,
    record?: ReturnType<typeof decodeRecord>,
  ) {
    const { workbench } = this.persistence
    const allowed = this.options.canApply
    if (record?.kind === 'settings') {
      if (allowed?.('settings', 'global') === false) return false
      workbench.putSettings(record.data)
    } else if (record?.kind === 'workspace') {
      if (allowed?.('workspace', record.data.id) === false) return false
      workbench.putWorkspace(record.data)
    } else if (record?.kind === 'task') {
      const parent = workbench.findWorkspace(record.data.workspaceId)
      if (!parent || allowed?.('task', record.data.task.id) === false) return false
      parent.putTask(record.data.task)
    } else if (!isLive(version) || lane.mode === 'drop') {
      if (lane.parent) {
        const workspaceId = (lane.local ?? lane.remote ?? lane.base)?.workspaceId
        const parent =
          workspaceId === undefined
            ? undefined
            : workbench.findWorkspace(workspaceId)
        const task = parent?.tasks.find(
          ({ id }) => entityKey('task', id) === lane.key,
        )
        if (parent && task) {
          if (allowed?.('task', task.id) === false) return false
          parent.removeTask(task.id)
        }
      } else {
        const parent = workbench.workspaces.find(
          ({ id }) => entityKey('workspace', id) === lane.key,
        )
        // 删除工作区会移除整棵子树，也要逐个确认没有运行中的任务。
        if (parent) {
          if (
            allowed?.('workspace', parent.id) === false ||
            parent.tasks.some(({ id }) => allowed?.('task', id) === false)
          )
            return false
          workbench.removeWorkspace(parent.id)
        }
      }
    } else return false
    return true
  }

  // 只展示仍和本地已比较版本相符的冲突，下一轮再处理过期冲突。
  private publishConflicts(
    lanes: readonly SyncLane[],
    children: ReadonlyMap<string, SyncLane[]>,
    before: ReadonlyMap<string, LocalRecord>,
    current: ReadonlyMap<string, LocalRecord>,
    pulls: Awaited<ReturnType<SyncEngine['download']>>,
  ) {
    const changed = changedTaskParents(before, current)
    const conflicts: SyncConflict[] = []
    const stamps = new Map<string, string>()
    for (const lane of lanes) {
      if (lane.mode !== 'conflict' || !unchanged(lane, before, current, changed))
        continue
      const { key, base, remote } = lane
      conflicts.push({
        key,
        localRev: (base?.rev ?? 0) + 1,
        remoteRev: remote?.rev ?? 0,
        baseRev: base?.rev ?? 0,
        localRaw: before.get(key)?.raw ?? null,
        remoteRaw: pulls.get(key)?.raw ?? null,
      })
      stamps.set(key, conflictStamp(lane, children.get(key)))
    }
    this.conflictStamps = stamps
    runInAction(() => {
      this.conflicts = conflicts
    })
  }
}
