import {
  AppError,
  LegacySyncManifestSchema,
  LegacySyncWorkspacesSchema,
  migrateWorkbenchSnapshot,
  SettingsSchema,
  SYNC_MANIFEST_VERSION,
  SyncKeySchema,
  SyncManifestSchema,
  SyncTaskRecordSchema,
  SyncWorkspaceRecordSchema,
  type SyncEntityMeta,
  type SyncManifest,
  type WorkbenchSnapshot,
} from '@code/contracts'
import { getSnapshot } from 'mobx-keystone'
import { SettingsModel, type WorkbenchModel } from '../../domain'
import { sha256 } from './crypto'
import { mapConcurrent, type SyncClient } from './sync-client'

// 新旧同步格式共用设置实体键。
export const settingsKey = 'settings_global'

// 本地序列化结果，保留比较时需要的业务时间和任务归属。
export interface LocalRecord {
  raw: string
  updatedAt: number
  workspaceId?: string
}

// 用同一个快照捕获任务正文及其归属，摘要计算期间不再读取模型。
export function localRecords(workbench: WorkbenchModel) {
  return serializeRecords(workbench.toDomainSnapshot())
}

// 未修改过的本地默认设置允许首次同步时直接采用云端设置。
export function defaultSettingsRaw() {
  return JSON.stringify(SettingsSchema.parse(getSnapshot(new SettingsModel({}))))
}

// 对非字母数字逐字节转义，避免 UUID 连字符和下划线产生同键碰撞。
export function entityKey(kind: 'workspace' | 'task', id: string) {
  if (!id) throw new AppError('VALIDATION_ERROR', '同步实体缺少标识')
  const encoded = Array.from(new TextEncoder().encode(id), (byte) => {
    const char = String.fromCharCode(byte)
    return /[a-zA-Z0-9]/.test(char) ? char : '_' + byte.toString(16).padStart(2, '0')
  }).join('')
  const key = kind + '_' + encoded
  if (!SyncKeySchema.safeParse(key).success)
    throw new AppError('VALIDATION_ERROR', '同步实体标识过长')
  return key
}

// 仅序列化可同步字段，工作区记录和任务记录相互独立。
function serializeRecords(snapshot: WorkbenchSnapshot) {
  const { settings, workspaces } = snapshot
  const records = new Map<string, LocalRecord>()
  records.set(settingsKey, {
    raw: JSON.stringify({
      prompts: settings.prompts,
      modelCaps: settings.modelCaps ?? [],
      updatedAt: settings.updatedAt,
    }),
    updatedAt: settings.updatedAt,
  })
  for (const { id, name, updatedAt, tasks } of workspaces) {
    const workspaceKey = entityKey('workspace', id)
    if (records.has(workspaceKey)) throw invalidRecord(workspaceKey)
    records.set(workspaceKey, {
      raw: JSON.stringify({ id, name, updatedAt }),
      updatedAt,
    })
    for (const task of tasks) {
      const key = entityKey('task', task.id)
      if (records.has(key)) throw invalidRecord(key)
      records.set(key, {
        raw: JSON.stringify({ workspaceId: id, task }),
        updatedAt: task.updatedAt,
        workspaceId: id,
      })
    }
  }
  return records
}

// 从一批独立记录生成相应的可比对摘要与归属索引。
export async function recordHashes(records: Map<string, LocalRecord>) {
  return new Map(
    await mapConcurrent(
      [...records],
      async ([key, { raw, updatedAt, workspaceId }]) =>
        [
          key,
          {
            hash: await sha256(raw),
            rev: 0,
            updatedAt,
            workspaceId,
          } satisfies SyncEntityMeta,
        ] as const,
    ),
  )
}

// 同步数据不满足契约或与清单的身份不相符。
function invalidRecord(key: string) {
  return new AppError('VALIDATION_ERROR', '同步记录格式或实体标识无效', { key })
}

// 将 JSON 解析失败转换为带同步键的结构化错误。
function parseJson(raw: string, key: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw invalidRecord(key)
  }
}

// 确认正文确实位于清单声明的内容地址。
async function checkHash(raw: string, hash: string, key: string) {
  if ((await sha256(raw)) !== hash)
    throw new AppError('SYNC_HASH_MISMATCH', '同步记录摘要与清单不一致', { key })
  return raw
}

// 构造当前清单，保留空清单和首次同步的统一形状。
export function makeManifest(
  entries: Iterable<readonly [string, SyncEntityMeta]>,
): SyncManifest {
  return {
    schemaVersion: SYNC_MANIFEST_VERSION,
    entities: Object.fromEntries(entries),
  }
}

// 校验清单的结构以及任务依赖索引。
export function parseManifest(input: unknown) {
  const manifest = SyncManifestSchema.safeParse(input)
  if (!manifest.success) throw invalidRecord('manifest')
  for (const [key, meta] of Object.entries(manifest.data.entities)) {
    if (key.startsWith('task_') && meta.workspaceId) {
      entityKey('workspace', meta.workspaceId)
    } else if (
      meta.workspaceId ||
      (key !== settingsKey && !key.startsWith('workspace_'))
    ) {
      throw invalidRecord(key)
    }
    if (key === settingsKey && meta.deleted) throw invalidRecord(key)
  }
  return manifest.data
}

// 读取清单或把旧版工作区索引和任务正文转换成当前记录。
export async function loadRemote(client: SyncClient, signal: AbortSignal) {
  const remote = await client.getManifest(signal)
  if (remote === null) return { etag: null, manifest: makeManifest([]) }
  const { raw, etag } = remote
  const input = parseJson(raw, 'manifest')
  if (SyncManifestSchema.safeParse(input).success)
    return { etag, manifest: parseManifest(input) }
  const legacy = LegacySyncManifestSchema.safeParse(input)
  if (!legacy.success) throw invalidRecord('manifest')
  if (!Object.keys(legacy.data).length) return { etag, manifest: makeManifest([]) }
  const entries = await mapConcurrent(
    Object.entries(legacy.data),
    async ([key, hash]) => {
      const body = await checkHash(await client.getRecord(key, signal), hash, key)
      return [key, parseJson(body, key)] as const
    },
  )
  const values = new Map(entries)
  const metadata = LegacySyncWorkspacesSchema.safeParse(
    values.get('workspaces_meta'),
  )
  if (!metadata.success) throw invalidRecord('workspaces_meta')
  const workspaces = metadata.data.map(({ id, name, taskIds }) => ({
    id,
    name,
    tasks: taskIds.map((taskId) => {
      const key = 'task_' + taskId.replace(/[^a-zA-Z0-9_]/g, '_')
      const value = values.get(key)
      // 旧索引与任务正文必须相互对应，避免错误归属或静默丢任务。
      if (
        !value ||
        typeof value !== 'object' ||
        !('id' in value) ||
        value.id !== taskId
      )
        throw invalidRecord(key)
      return value
    }),
  }))
  let snapshot: WorkbenchSnapshot
  try {
    snapshot = migrateWorkbenchSnapshot({
      settings: values.get(settingsKey),
      workspaces,
    })
  } catch {
    throw invalidRecord('manifest')
  }
  const legacyRecords = serializeRecords(snapshot)
  const hashes = await recordHashes(legacyRecords)
  for (const meta of hashes.values()) meta.rev = 1
  return { etag, manifest: makeManifest(hashes), legacyRecords }
}

// 清单只索引不可变记录，旧云端快照使用迁移后已验证的正文。
export async function pullRecord(
  client: SyncClient,
  key: string,
  meta: SyncEntityMeta,
  legacyRecords: Map<string, LocalRecord> | undefined,
  signal: AbortSignal,
) {
  const legacy = legacyRecords?.get(key)
  if (legacy) return legacy.raw
  return checkHash(
    await client.getRecord('record_' + meta.hash, signal),
    meta.hash,
    key,
  )
}

// 反序列化按实体类型区分的正文，确保 ID 和归属均与清单一致。
export function decodeRecord(key: string, raw: string, workspaceId?: string) {
  const input = parseJson(raw, key)
  if (key === settingsKey) {
    const result = SettingsSchema.safeParse(input)
    if (!result.success) throw invalidRecord(key)
    return { kind: 'settings' as const, data: result.data }
  }
  if (key.startsWith('workspace_')) {
    const result = SyncWorkspaceRecordSchema.safeParse(input)
    if (!result.success || entityKey('workspace', result.data.id) !== key)
      throw invalidRecord(key)
    return { kind: 'workspace' as const, data: result.data }
  }
  const result = SyncTaskRecordSchema.safeParse(input)
  if (
    !result.success ||
    entityKey('task', result.data.task.id) !== key ||
    result.data.workspaceId !== workspaceId
  )
    throw invalidRecord(key)
  return { kind: 'task' as const, data: result.data }
}
