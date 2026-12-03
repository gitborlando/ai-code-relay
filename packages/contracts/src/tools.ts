import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

// 根目录标识字段
const root = { rootId: z.string().min(1) }
// 要求给出文件路径的工具参数
const file = z.object({ ...root, relativePath: z.string().min(1) })
// 允许在整个根目录运行的工具参数
const pathScope = z.object({ ...root, relativePath: z.string().optional() })
// 校验用于乐观锁的内容哈希字段
const expectedHash = z.string().min(1)

// 校验目录列表工具参数
export const ListDirToolInputSchema = pathScope
// 由契约推导 ListDirToolInput 类型
export type ListDirToolInput = z.infer<typeof ListDirToolInputSchema>

// 校验工具使用的一基行号
const lineNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
// 校验分段读取工具参数
export const ReadFileToolInputSchema = file
  .extend({ startLine: lineNumber.optional(), endLine: lineNumber.optional() })
  .refine(
    ({ startLine, endLine }) =>
      startLine === undefined || endLine === undefined || startLine <= endLine,
    {
      path: ['endLine'],
      message: 'endLine must be greater than or equal to startLine',
    },
  )
// 由契约推导 ReadFileToolInput 类型
export type ReadFileToolInput = z.infer<typeof ReadFileToolInputSchema>

// 校验文本搜索工具参数
export const SearchTextToolInputSchema = pathScope.extend({
  query: z.string().min(1),
  isRegex: z.boolean().optional(),
  caseSensitive: z.boolean().optional(),
  maxResults: z.number().int().min(1).max(200).optional(),
})
// 由契约推导 SearchTextToolInput 类型
export type SearchTextToolInput = z.infer<typeof SearchTextToolInputSchema>

// 校验带锚点的文件编辑工具参数
export const EditFileToolInputSchema = file.extend({
  expectedHash,
  edits: z
    .array(z.object({ oldText: z.string().min(1), newText: z.string() }))
    .nonempty(),
})
// 由契约推导 EditFileToolInput 类型
export type EditFileToolInput = z.infer<typeof EditFileToolInputSchema>

// 校验完整文件写入工具参数
export const WriteFileToolInputSchema = file.extend({
  content: z.string(),
  expectedHash: expectedHash.optional(),
})
// 由契约推导 WriteFileToolInput 类型
export type WriteFileToolInput = z.infer<typeof WriteFileToolInputSchema>

// 集中声明工具的名称、权限与参数协议
export const TOOL_CATALOG = [
  {
    name: 'list_dir',
    permission: 'read',
    description: 'List entries under a workspace root.',
    inputSchema: ListDirToolInputSchema,
  },
  {
    name: 'read_file',
    permission: 'read',
    description:
      'Read text and its content hash. Line bounds are inclusive and 1-indexed.',
    inputSchema: ReadFileToolInputSchema,
  },
  {
    name: 'search_text',
    permission: 'read',
    description: 'Find matching lines under a workspace root.',
    inputSchema: SearchTextToolInputSchema,
  },
  {
    name: 'edit_file',
    permission: 'write',
    description:
      'Apply exact replacements. Each oldText must match once. Use the latest content hash.',
    inputSchema: EditFileToolInputSchema,
  },
  {
    name: 'write_file',
    permission: 'write',
    description:
      'Write a complete file. Use the latest content hash when overwriting.',
    inputSchema: WriteFileToolInputSchema,
  },
] as const

// 取首项以保留 Zod 枚举的非空元组约束。
const [firstTool, ...otherTools] = TOOL_CATALOG
// 从工具目录校验工具名
export const ToolNameSchema = z.enum([
  firstTool.name,
  ...otherTools.map(({ name }) => name),
])
// 由契约推导 ToolName 类型
export type ToolName = z.infer<typeof ToolNameSchema>

// 模型接口使用的函数工具声明
export interface ToolDefinition {
  type: 'function'
  function: {
    name: ToolName
    description: string
    parameters: Record<string, unknown>
  }
}

// 从工具目录生成模型接口使用的 JSON Schema
export function toOpenAiToolDefinitions({
  writable,
}: {
  writable: boolean
}): ToolDefinition[] {
  return TOOL_CATALOG.filter(
    ({ permission }) => writable || permission === 'read',
  ).map(({ name, description, inputSchema }) => {
    const { $schema: _schema, ...parameters } = zodToJsonSchema(inputSchema, {
      $refStrategy: 'none',
    })
    return {
      type: 'function',
      function: {
        name,
        description,
        parameters: { ...parameters, additionalProperties: false },
      },
    }
  })
}
