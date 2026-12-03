import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

const root = { rootId: z.string().min(1) }
const file = z.object({ ...root, relativePath: z.string().min(1) })
const pathScope = z.object({ ...root, relativePath: z.string().optional() })
const expectedHash = z.string().min(1)

export const ListDirToolInputSchema = pathScope
export type ListDirToolInput = z.infer<typeof ListDirToolInputSchema>

const lineNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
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
export type ReadFileToolInput = z.infer<typeof ReadFileToolInputSchema>

export const SearchTextToolInputSchema = pathScope.extend({
  query: z.string().min(1),
  isRegex: z.boolean().optional(),
  caseSensitive: z.boolean().optional(),
  maxResults: z.number().int().min(1).max(200).optional(),
})
export type SearchTextToolInput = z.infer<typeof SearchTextToolInputSchema>

export const EditFileToolInputSchema = file.extend({
  expectedHash,
  edits: z
    .array(z.object({ oldText: z.string().min(1), newText: z.string() }))
    .nonempty(),
})
export type EditFileToolInput = z.infer<typeof EditFileToolInputSchema>

export const WriteFileToolInputSchema = file.extend({
  content: z.string(),
  expectedHash: expectedHash.optional(),
})
export type WriteFileToolInput = z.infer<typeof WriteFileToolInputSchema>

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

const [firstTool, ...otherTools] = TOOL_CATALOG
export const ToolNameSchema = z.enum([
  firstTool.name,
  ...otherTools.map(({ name }) => name),
])
export type ToolName = z.infer<typeof ToolNameSchema>

export interface ToolDefinition {
  type: 'function'
  function: {
    name: ToolName
    description: string
    parameters: Record<string, unknown>
  }
}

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
