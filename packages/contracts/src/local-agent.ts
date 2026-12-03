import { z } from 'zod'
import {
  EditFileToolInputSchema,
  ListDirToolInputSchema,
  ReadFileToolInputSchema,
  SearchTextToolInputSchema,
  WriteFileToolInputSchema,
} from './tools.js'

// 校验非空的代理实体标识
const id = z.string().min(1)
// 按工作区限制请求范围
const workspace = z.object({ workspaceId: id })
// 在工作区内标记目标根目录
const root = workspace.extend({ rootId: id })
// 校验返回的计数或偏移
const count = z.number().int().nonnegative()
// 校验搜索命中行号
const line = z.number().int().positive()
// 校验代理返回的显示路径
const path = z.string()
// 包含显示路径及内容哈希的公共文件结果
const fileResult = z.object({ path, contentHash: z.string().min(1) })
// 成功响应使用的布尔字面量
const ok = z.literal(true)

// 定义健康探测的请求校验规则
export const HealthRequestSchema = z.object({})
// 定义健康探测的响应校验规则
export const HealthResponseSchema = z.object({
  ok,
  version: z.string(),
  capabilities: z.object({ rg: z.boolean(), git: z.boolean() }),
})
// 定义健康探测的请求类型
export type HealthRequest = z.infer<typeof HealthRequestSchema>
// 定义健康探测的响应类型
export type HealthResponse = z.infer<typeof HealthResponseSchema>

// 校验本机根目录绑定
export const LocalRootSchema = z.object({
  id,
  label: z.string(),
  absolutePath: z.string().min(1),
})
// 由契约推导 LocalRoot 类型
export type LocalRoot = z.infer<typeof LocalRootSchema>

// 按工作区发起文件夹选择。
export const PickFoldersRequestSchema = workspace

// 定义根目录查询的请求校验规则
export const GetRootsRequestSchema = workspace.partial()
// 定义根目录保存的请求校验规则
export const PutRootsRequestSchema = workspace.extend({
  roots: z.array(LocalRootSchema),
})
// 定义根目录保存的响应校验规则
export const PutRootsResponseSchema = PutRootsRequestSchema
// 定义根目录查询的响应校验规则
export const GetRootsResponseSchema = z.union([
  PutRootsResponseSchema,
  z.object({ workspaces: z.array(PutRootsResponseSchema) }),
])
// 定义根目录查询的请求类型
export type GetRootsRequest = z.infer<typeof GetRootsRequestSchema>
// 定义根目录保存的请求类型
export type PutRootsRequest = z.infer<typeof PutRootsRequestSchema>
// 定义根目录保存的响应类型
export type PutRootsResponse = z.infer<typeof PutRootsResponseSchema>
// 定义根目录查询的响应类型
export type GetRootsResponse = z.infer<typeof GetRootsResponseSchema>

// 定义目录列表的请求校验规则
export const ListDirRequestSchema = ListDirToolInputSchema.merge(workspace)
// 定义目录列表的响应校验规则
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
// 定义目录列表的请求类型
export type ListDirRequest = z.infer<typeof ListDirRequestSchema>
// 定义目录列表的响应类型
export type ListDirResponse = z.infer<typeof ListDirResponseSchema>

// 定义文件读取的请求校验规则
export const ReadFileRequestSchema = ReadFileToolInputSchema.and(workspace)
// 定义文件读取的响应校验规则
export const ReadFileResponseSchema = fileResult.extend({
  content: z.string(),
  encoding: z.enum(['utf8', 'utf8-bom', 'utf16le', 'utf16be']),
  newline: z.enum(['\r\n', '\n', '\r']),
  totalLines: count,
  startLine: count,
  endLine: count,
  truncated: z.boolean(),
})
// 定义文件读取的请求类型
export type ReadFileRequest = z.infer<typeof ReadFileRequestSchema>
// 定义文件读取的响应类型
export type ReadFileResponse = z.infer<typeof ReadFileResponseSchema>

// 定义文件编辑的请求校验规则
export const EditFileRequestSchema = EditFileToolInputSchema.merge(workspace)
// 定义文件编辑的响应校验规则
export const EditFileResponseSchema = fileResult.extend({ appliedEdits: count, ok })
// 定义文件写入的请求校验规则
export const WriteFileRequestSchema = WriteFileToolInputSchema.merge(workspace)
// 定义文件写入的响应校验规则
export const WriteFileResponseSchema = fileResult.extend({
  created: z.boolean(),
  ok,
})
// 定义文件编辑的请求类型
export type EditFileRequest = z.infer<typeof EditFileRequestSchema>
// 定义文件编辑的响应类型
export type EditFileResponse = z.infer<typeof EditFileResponseSchema>
// 定义文件写入的请求类型
export type WriteFileRequest = z.infer<typeof WriteFileRequestSchema>
// 定义文件写入的响应类型
export type WriteFileResponse = z.infer<typeof WriteFileResponseSchema>

// 定义文本搜索的请求校验规则
export const SearchTextRequestSchema = SearchTextToolInputSchema.merge(workspace)
// 定义文本搜索的响应校验规则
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
// 定义文本搜索的请求类型
export type SearchTextRequest = z.infer<typeof SearchTextRequestSchema>
// 定义文本搜索的响应类型
export type SearchTextResponse = z.infer<typeof SearchTextResponseSchema>

// 定义Git 差异的请求校验规则
export const GitDiffRequestSchema = ListDirRequestSchema.extend({
  maxTotalBytes: z.number().int().positive().safe().optional(),
  maxFileBytes: z.number().int().positive().safe().optional(),
})
// 定义Git 差异的响应校验规则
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
// 定义Git 差异的请求类型
export type GitDiffRequest = z.infer<typeof GitDiffRequestSchema>
// 定义Git 差异的响应类型
export type GitDiffResponse = z.infer<typeof GitDiffResponseSchema>

// 定义Git 检查点创建的请求校验规则
export const GitCheckpointRequestSchema = root
// 定义Git 检查点创建的响应校验规则
export const GitCheckpointResponseSchema = z.object({ ref: id, createdAt: count })
// 定义Git 检查点恢复的请求校验规则
export const GitRestoreRequestSchema = root.extend({ ref: id })
// 定义Git 检查点恢复的响应校验规则
export const GitRestoreResponseSchema = z.object({
  ok,
  restoredFiles: z.array(path),
})
// 定义Git 检查点创建的请求类型
export type GitCheckpointRequest = z.infer<typeof GitCheckpointRequestSchema>
// 定义Git 检查点创建的响应类型
export type GitCheckpointResponse = z.infer<typeof GitCheckpointResponseSchema>
// 定义Git 检查点恢复的请求类型
export type GitRestoreRequest = z.infer<typeof GitRestoreRequestSchema>
// 定义Git 检查点恢复的响应类型
export type GitRestoreResponse = z.infer<typeof GitRestoreResponseSchema>
