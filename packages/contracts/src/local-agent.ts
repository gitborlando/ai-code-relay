import { z } from 'zod'
import {
  EditFileToolInputSchema,
  ListDirToolInputSchema,
  ReadFileToolInputSchema,
  SearchTextToolInputSchema,
  WriteFileToolInputSchema,
} from './tools.js'

const id = z.string().min(1)
const workspace = z.object({ workspaceId: id })
const root = workspace.extend({ rootId: id })
const count = z.number().int().nonnegative()
const line = z.number().int().positive()
const path = z.string()
const fileResult = z.object({ path, contentHash: z.string().min(1) })
const ok = z.literal(true)

export const HealthRequestSchema = z.object({})
export const HealthResponseSchema = z.object({
  ok,
  version: z.string(),
  capabilities: z.object({ rg: z.boolean(), git: z.boolean() }),
})
export type HealthRequest = z.infer<typeof HealthRequestSchema>
export type HealthResponse = z.infer<typeof HealthResponseSchema>

export const LocalRootSchema = z.object({
  id,
  label: z.string(),
  absolutePath: z.string().min(1),
})
export type LocalRoot = z.infer<typeof LocalRootSchema>

export const GetRootsRequestSchema = workspace.partial()
export const PutRootsRequestSchema = workspace.extend({
  roots: z.array(LocalRootSchema),
})
export const PutRootsResponseSchema = PutRootsRequestSchema
export const GetRootsResponseSchema = z.union([
  PutRootsResponseSchema,
  z.object({ workspaces: z.array(PutRootsResponseSchema) }),
])
export type GetRootsRequest = z.infer<typeof GetRootsRequestSchema>
export type PutRootsRequest = z.infer<typeof PutRootsRequestSchema>
export type PutRootsResponse = z.infer<typeof PutRootsResponseSchema>
export type GetRootsResponse = z.infer<typeof GetRootsResponseSchema>

export const ListDirRequestSchema = ListDirToolInputSchema.merge(workspace)
export const ListDirResponseSchema = z.object({
  path,
  entries: z.array(
    z.object({
      name: z.string(),
      type: z.enum(['directory', 'file']),
      size: count.optional(),
    }),
  ),
})
export type ListDirRequest = z.infer<typeof ListDirRequestSchema>
export type ListDirResponse = z.infer<typeof ListDirResponseSchema>

export const ReadFileRequestSchema = ReadFileToolInputSchema.and(workspace)
export const ReadFileResponseSchema = fileResult.extend({
  content: z.string(),
  encoding: z.enum(['utf8', 'utf8-bom', 'utf16le', 'utf16be']),
  newline: z.enum(['\r\n', '\n', '\r']),
  totalLines: count,
  startLine: count,
  endLine: count,
  truncated: z.boolean(),
})
export type ReadFileRequest = z.infer<typeof ReadFileRequestSchema>
export type ReadFileResponse = z.infer<typeof ReadFileResponseSchema>

export const EditFileRequestSchema = EditFileToolInputSchema.merge(workspace)
export const EditFileResponseSchema = fileResult.extend({ appliedEdits: count, ok })
export const WriteFileRequestSchema = WriteFileToolInputSchema.merge(workspace)
export const WriteFileResponseSchema = fileResult.extend({
  created: z.boolean(),
  ok,
})
export type EditFileRequest = z.infer<typeof EditFileRequestSchema>
export type EditFileResponse = z.infer<typeof EditFileResponseSchema>
export type WriteFileRequest = z.infer<typeof WriteFileRequestSchema>
export type WriteFileResponse = z.infer<typeof WriteFileResponseSchema>

export const SearchTextRequestSchema = SearchTextToolInputSchema.merge(workspace)
export const SearchTextResponseSchema = z.object({
  results: z.array(
    z.object({
      path,
      line,
      text: z.string(),
      matchStart: count.optional(),
      matchEnd: count.optional(),
    }),
  ),
  truncated: z.boolean(),
  engine: z.enum(['rg', 'git-grep', 'node']),
})
export type SearchTextRequest = z.infer<typeof SearchTextRequestSchema>
export type SearchTextResponse = z.infer<typeof SearchTextResponseSchema>

export const GitDiffRequestSchema = ListDirRequestSchema.extend({
  maxTotalBytes: z.number().int().positive().safe().optional(),
  maxFileBytes: z.number().int().positive().safe().optional(),
})
export const GitDiffResponseSchema = z.object({
  summary: z.object({ filesChanged: count, insertions: count, deletions: count }),
  files: z.array(
    z.object({
      path,
      status: z.enum(['added', 'modified', 'deleted', 'renamed']),
      patch: z.string(),
      truncated: z.boolean(),
    }),
  ),
  truncated: z.boolean(),
})
export type GitDiffRequest = z.infer<typeof GitDiffRequestSchema>
export type GitDiffResponse = z.infer<typeof GitDiffResponseSchema>

export const GitCheckpointRequestSchema = root
export const GitCheckpointResponseSchema = z.object({ ref: id, createdAt: count })
export const GitRestoreRequestSchema = root.extend({ ref: id })
export const GitRestoreResponseSchema = z.object({
  ok,
  restoredFiles: z.array(path),
})
export type GitCheckpointRequest = z.infer<typeof GitCheckpointRequestSchema>
export type GitCheckpointResponse = z.infer<typeof GitCheckpointResponseSchema>
export type GitRestoreRequest = z.infer<typeof GitRestoreRequestSchema>
export type GitRestoreResponse = z.infer<typeof GitRestoreResponseSchema>
