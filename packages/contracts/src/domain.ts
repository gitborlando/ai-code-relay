import { z } from 'zod'
import { ErrorCodeSchema } from './errors.js'
import { ToolNameSchema } from './tools.js'

// 当前领域快照版本
export const CURRENT_SCHEMA_VERSION = 2

// 四个协作角色的提示词字段
const prompts = z.object({
  proposer: z.string(),
  merger: z.string(),
  executor: z.string(),
  reviewer: z.string(),
})
// 校验协作角色
export const RoleSchema = prompts.keyof()
// 由契约推导 Role 类型
export type Role = z.infer<typeof RoleSchema>
// 校验产物类别
export const ArtifactKindSchema = z.enum([
  'proposalA',
  'proposalB',
  'reviewA',
  'reviewB',
  'executionPlan',
  'changeSet',
  'reviewReport',
])
// 由契约推导 ArtifactKind 类型
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>
// 校验模型思考档位
export const EffortLevelSchema = z.enum(['low', 'medium', 'high'])
// 由契约推导 EffortLevel 类型
export type EffortLevel = z.infer<typeof EffortLevelSchema>
// 校验供应商思考参数名称
export const EffortParameterSchema = z.enum([
  'reasoning_effort',
  'thinking_budget',
  'none',
])
// 由契约推导 EffortParameter 类型
export type EffortParameter = z.infer<typeof EffortParameterSchema>

// 校验协作栏的模型与档位选择
export const SelectionSchema = z.object({
  model: z.string(),
  thinkingEffort: z.string(),
})
// 由契约推导 Selection 类型
export type Selection = z.infer<typeof SelectionSchema>

// 校验内容寻址的图片附件
export const ImageAttachmentSchema = z.object({
  type: z.literal('attachment'),
  hash: z.string(),
  mime: z.string(),
  name: z.string(),
  size: z.number().int().nonnegative(),
})
// 由契约推导 ImageAttachment 类型
export type ImageAttachment = z.infer<typeof ImageAttachmentSchema>

// 文件按内容寻址，文件夹保留导入时所选文件的相对路径。
const ImportedFileSchema = z.object({
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().min(1),
  size: z.number().int().nonnegative(),
})
export const MessageAttachmentSchema = z.discriminatedUnion('type', [
  ImageAttachmentSchema,
  ImportedFileSchema.extend({ type: z.literal('file') }),
  z.object({
    type: z.literal('folder'),
    name: z.string().min(1),
    files: z.array(ImportedFileSchema).max(100),
  }),
])
export type MessageAttachment = z.infer<typeof MessageAttachmentSchema>

// 工具调用轨迹的公共字段
const toolTraceFields = {
  name: ToolNameSchema,
  argsSummary: z.string(),
  durationMs: z.number().finite().nonnegative(),
}
// 区分成功与失败的工具调用轨迹
export const ToolTraceEntrySchema = z.discriminatedUnion('ok', [
  z.object({ ...toolTraceFields, ok: z.literal(true) }),
  z.object({ ...toolTraceFields, ok: z.literal(false), errorCode: ErrorCodeSchema }),
])
// 由契约推导 ToolTraceEntry 类型
export type ToolTraceEntry = z.infer<typeof ToolTraceEntrySchema>

// 校验毫秒时间戳
const timestamp = z.number().int().nonnegative()
// 校验可持久化的会话消息
export const MessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant', 'tool']),
  content: z.string(),
  generated: z.boolean().optional(),
  attachments: z.array(MessageAttachmentSchema).optional(),
  toolTrace: z.array(ToolTraceEntrySchema).optional(),
  createdAt: timestamp,
})
// 由契约推导 Message 类型
export type Message = z.infer<typeof MessageSchema>

// 校验单个协作栏的会话内容
export const ColumnConversationSchema = z.object({
  selection: SelectionSchema,
  messages: z.array(MessageSchema),
})
// 由契约推导 ColumnConversation 类型
export type ColumnConversation = z.infer<typeof ColumnConversationSchema>

// 定义五个主协作栏的固定形状
const columns = z.object({
  proposalA: ColumnConversationSchema,
  proposalB: ColumnConversationSchema,
  merge: ColumnConversationSchema,
  execution: ColumnConversationSchema,
  review: ColumnConversationSchema,
})
// 校验主协作栏名称
export const ColumnSchema = columns.keyof()
// 由契约推导 Column 类型
export type Column = z.infer<typeof ColumnSchema>

// 校验附着于主栏消息的旁注会话
export const NoteSchema = ColumnConversationSchema.extend({
  id: z.string(),
  messageId: z.string(),
  column: ColumnSchema,
})
// 由契约推导 Note 类型
export type Note = z.infer<typeof NoteSchema>

// 校验产物及其依赖关系
export const ArtifactSchema = z.object({
  id: z.string(),
  kind: ArtifactKindSchema,
  version: z.number().int().positive(),
  content: z.string(),
  createdAt: timestamp,
  parentIds: z.array(z.string()),
  roundId: z.string().optional(),
  runId: z.string().optional(),
  files: z.array(z.string()).optional(),
  checkpointRef: z.string().optional(),
})
// 由契约推导 Artifact 类型
export type Artifact = z.infer<typeof ArtifactSchema>

// 校验完整任务聚合
export const TaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  requirement: z.string(),
  attachments: z.array(MessageAttachmentSchema).optional(),
  columns,
  notes: z.array(NoteSchema),
  artifacts: z.array(ArtifactSchema),
  updatedAt: timestamp,
})
// 由契约推导 Task 类型
export type Task = z.infer<typeof TaskSchema>

// 校验工作区及其任务
export const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  tasks: z.array(TaskSchema),
  updatedAt: timestamp,
})
// 由契约推导 Workspace 类型
export type Workspace = z.infer<typeof WorkspaceSchema>

// 校验模型思考预算的安全整数范围
const budget = z.number().int().nonnegative().safe()
// 校验模型的思考参数能力
export const ModelCapabilitySchema = z.object({
  model: z.string().min(1),
  effortParameter: EffortParameterSchema,
  budgets: z.object({ low: budget, medium: budget, high: budget }),
})
// 由契约推导 ModelCapability 类型
export type ModelCapability = z.infer<typeof ModelCapabilitySchema>

// 校验可同步的工作台配置
export const SettingsSchema = z.object({
  prompts,
  modelCaps: z.array(ModelCapabilitySchema).optional(),
  updatedAt: timestamp,
})
// 由契约推导 Settings 类型
export type Settings = z.infer<typeof SettingsSchema>

// 校验当前工作台快照
export const WorkbenchSnapshotSchema = z.object({
  schemaVersion: z.number().int().positive(),
  workspaces: z.array(WorkspaceSchema),
  settings: SettingsSchema,
})
// 由契约推导 WorkbenchSnapshot 类型
export type WorkbenchSnapshot = z.infer<typeof WorkbenchSnapshotSchema>

// 为旧产物补齐缺失的依赖数组
const V1ArtifactSchema = ArtifactSchema.extend({
  parentIds: ArtifactSchema.shape.parentIds.default([]),
})
// 按旧格式解析任务产物
const V1TaskSchema = TaskSchema.extend({ artifacts: z.array(V1ArtifactSchema) })
// 兼容旧工作区没有更新时间的情况
const V1WorkspaceSchema = WorkspaceSchema.extend({
  tasks: z.array(V1TaskSchema),
  updatedAt: timestamp.optional(),
})
// 读取旧工作台快照并补齐配置时间戳
const V1SnapshotSchema = WorkbenchSnapshotSchema.extend({
  schemaVersion: z.literal(1).optional(),
  workspaces: z.array(V1WorkspaceSchema),
  settings: SettingsSchema.extend({ updatedAt: timestamp.default(0) }),
})
// 区分支持的旧版和当前快照
const SnapshotVersionSchema = z.object({
  schemaVersion: z
    .union([z.literal(1), z.literal(CURRENT_SCHEMA_VERSION)])
    .optional(),
})

// 将旧交叉复查标识拆为父产物和轮次
function migrateArtifact(artifact: Artifact): Artifact {
  if (artifact.kind !== 'reviewA' && artifact.kind !== 'reviewB') return artifact

  const { runId, ...rest } = artifact
  if (!runId || rest.roundId !== undefined || rest.parentIds.length > 0)
    return artifact
  const [proposalA, proposalB, roundId, ...extra] = runId.split(':')
  if (
    !proposalA ||
    !proposalB ||
    !roundId ||
    extra.length ||
    !z.string().uuid().safeParse(roundId).success
  )
    return artifact

  // 旧版同一轮的两条复查共用这一复合标识。
  return { ...rest, parentIds: [proposalA, proposalB], roundId }
}

// 识别快照版本并校验升级结果
export function migrateWorkbenchSnapshot(raw: unknown): WorkbenchSnapshot {
  const { schemaVersion } = SnapshotVersionSchema.parse(raw)
  if (schemaVersion === CURRENT_SCHEMA_VERSION)
    return WorkbenchSnapshotSchema.parse(raw)

  const { workspaces, settings } = V1SnapshotSchema.parse(raw)
  return WorkbenchSnapshotSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    workspaces: workspaces.map((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.map((task) => ({
        ...task,
        artifacts: task.artifacts.map(migrateArtifact),
      })),
      updatedAt:
        workspace.updatedAt ??
        workspace.tasks.reduce(
          (latest, task) => Math.max(latest, task.updatedAt),
          0,
        ),
    })),
    settings,
  })
}
