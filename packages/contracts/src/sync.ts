import { z } from 'zod'
import { TaskSchema, WorkspaceSchema } from './domain.js'

// 校验同步端点用作寻址的 SHA-256 和 KV 键。
export const SyncHashSchema = z.string().regex(/^[a-f0-9]{64}$/)
export const SyncKeySchema = z.string().regex(/^[A-Za-z0-9_]{1,512}$/)

// 当前按实体同步的清单版本，独立于工作台快照版本。
export const SYNC_MANIFEST_VERSION = 2

// 校验工作区独立记录，任务内容由独立记录同步。
export const SyncWorkspaceRecordSchema = WorkspaceSchema.omit({ tasks: true })

// 校验任务独立记录和所属工作区标识。
export const SyncTaskRecordSchema = z.object({
  workspaceId: z.string().min(1),
  task: TaskSchema,
})

// 校验旧清单的键和原始记录摘要。
export const LegacySyncManifestSchema = z.record(SyncKeySchema, SyncHashSchema)

// 校验旧工作区索引中的任务归属。
export const LegacySyncWorkspacesSchema = z.array(
  WorkspaceSchema.pick({ id: true, name: true }).extend({
    taskIds: z.array(z.string()),
  }),
)

// 校验同步修订号
const revision = z.number().int().nonnegative().safe()

// 校验同步实体的版本与墓碑元数据
export const SyncEntityMetaSchema = z.object({
  hash: SyncHashSchema,
  rev: revision,
  updatedAt: z.number().int().nonnegative(),
  deleted: z.boolean().optional(),
  // 任务墓碑也保留父工作区标识，用于检查级联删除。
  workspaceId: z.string().min(1).optional(),
})
// 由契约推导 SyncEntityMeta 类型
export type SyncEntityMeta = z.infer<typeof SyncEntityMetaSchema>

// 校验按实体索引的同步清单
export const SyncManifestSchema = z.object({
  schemaVersion: z.literal(SYNC_MANIFEST_VERSION),
  entities: z.record(SyncKeySchema, SyncEntityMetaSchema),
})
// 由契约推导 SyncManifest 类型
export type SyncManifest = z.infer<typeof SyncManifestSchema>

// 校验单实体三方合并的冲突记录
export const SyncConflictSchema = z.object({
  key: z.string(),
  localRev: revision,
  remoteRev: revision,
  baseRev: revision,
  localRaw: z.string().nullable(),
  remoteRaw: z.string().nullable(),
})
// 由契约推导 SyncConflict 类型
export type SyncConflict = z.infer<typeof SyncConflictSchema>
