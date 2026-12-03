import { z } from 'zod'
import { ErrorCodeSchema } from './errors.js'
import { ToolNameSchema } from './tools.js'

export const CURRENT_SCHEMA_VERSION = 2

const prompts = z.object({
  proposer: z.string(),
  merger: z.string(),
  executor: z.string(),
  reviewer: z.string(),
})
export const RoleSchema = prompts.keyof()
export type Role = z.infer<typeof RoleSchema>
export const ArtifactKindSchema = z.enum([
  'proposalA',
  'proposalB',
  'reviewA',
  'reviewB',
  'executionPlan',
  'changeSet',
  'reviewReport',
])
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>
export const EffortLevelSchema = z.enum(['low', 'medium', 'high'])
export type EffortLevel = z.infer<typeof EffortLevelSchema>
export const EffortParameterSchema = z.enum([
  'reasoning_effort',
  'thinking_budget',
  'none',
])
export type EffortParameter = z.infer<typeof EffortParameterSchema>

export const SelectionSchema = z.object({
  model: z.string(),
  thinkingEffort: z.string(),
})
export type Selection = z.infer<typeof SelectionSchema>

export const ImageAttachmentSchema = z.object({
  type: z.literal('attachment'),
  hash: z.string(),
  mime: z.string(),
  name: z.string(),
  size: z.number().int().nonnegative(),
})
export type ImageAttachment = z.infer<typeof ImageAttachmentSchema>

const toolTraceFields = {
  name: ToolNameSchema,
  argsSummary: z.string(),
  durationMs: z.number().finite().nonnegative(),
}
export const ToolTraceEntrySchema = z.discriminatedUnion('ok', [
  z.object({ ...toolTraceFields, ok: z.literal(true) }),
  z.object({ ...toolTraceFields, ok: z.literal(false), errorCode: ErrorCodeSchema }),
])
export type ToolTraceEntry = z.infer<typeof ToolTraceEntrySchema>

const timestamp = z.number().int().nonnegative()
export const MessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant', 'tool']),
  content: z.string(),
  attachments: z.array(ImageAttachmentSchema).optional(),
  toolTrace: z.array(ToolTraceEntrySchema).optional(),
  createdAt: timestamp,
})
export type Message = z.infer<typeof MessageSchema>

export const ColumnConversationSchema = z.object({
  selection: SelectionSchema,
  messages: z.array(MessageSchema),
})
export type ColumnConversation = z.infer<typeof ColumnConversationSchema>

const columns = z.object({
  proposalA: ColumnConversationSchema,
  proposalB: ColumnConversationSchema,
  merge: ColumnConversationSchema,
  execution: ColumnConversationSchema,
  review: ColumnConversationSchema,
})
export const ColumnSchema = columns.keyof()
export type Column = z.infer<typeof ColumnSchema>

export const NoteSchema = ColumnConversationSchema.extend({
  id: z.string(),
  messageId: z.string(),
  column: ColumnSchema,
})
export type Note = z.infer<typeof NoteSchema>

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
export type Artifact = z.infer<typeof ArtifactSchema>

export const TaskSchema = z.object({
  id: z.string(),
  name: z.string(),
  requirement: z.string(),
  attachments: z.array(ImageAttachmentSchema).optional(),
  columns,
  notes: z.array(NoteSchema),
  artifacts: z.array(ArtifactSchema),
  updatedAt: timestamp,
})
export type Task = z.infer<typeof TaskSchema>

export const WorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  tasks: z.array(TaskSchema),
  updatedAt: timestamp,
})
export type Workspace = z.infer<typeof WorkspaceSchema>

const budget = z.number().int().nonnegative().safe()
export const ModelCapabilitySchema = z.object({
  model: z.string().min(1),
  effortParameter: EffortParameterSchema,
  budgets: z.object({ low: budget, medium: budget, high: budget }),
})
export type ModelCapability = z.infer<typeof ModelCapabilitySchema>

export const SettingsSchema = z.object({
  prompts,
  modelCaps: z.array(ModelCapabilitySchema).optional(),
  updatedAt: timestamp,
})
export type Settings = z.infer<typeof SettingsSchema>

export const WorkbenchSnapshotSchema = z.object({
  schemaVersion: z.number().int().positive(),
  workspaces: z.array(WorkspaceSchema),
  settings: SettingsSchema,
})
export type WorkbenchSnapshot = z.infer<typeof WorkbenchSnapshotSchema>

const V1ArtifactSchema = ArtifactSchema.extend({
  parentIds: ArtifactSchema.shape.parentIds.default([]),
})
const V1TaskSchema = TaskSchema.extend({ artifacts: z.array(V1ArtifactSchema) })
const V1WorkspaceSchema = WorkspaceSchema.extend({
  tasks: z.array(V1TaskSchema),
  updatedAt: timestamp.optional(),
})
const V1SnapshotSchema = WorkbenchSnapshotSchema.extend({
  schemaVersion: z.literal(1).optional(),
  workspaces: z.array(V1WorkspaceSchema),
  settings: SettingsSchema.extend({ updatedAt: timestamp.default(0) }),
})
const SnapshotVersionSchema = z.object({
  schemaVersion: z
    .union([z.literal(1), z.literal(CURRENT_SCHEMA_VERSION)])
    .optional(),
})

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

  // V1 shared this composite ID across both reviews in a round.
  return { ...rest, parentIds: [proposalA, proposalB], roundId }
}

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
