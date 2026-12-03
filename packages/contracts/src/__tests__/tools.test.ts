import { describe, expect, it } from 'vitest'
import {
  EditFileToolInputSchema,
  ReadFileRequestSchema,
  ReadFileToolInputSchema,
  SearchTextToolInputSchema,
  WriteFileToolInputSchema,
  toOpenAiToolDefinitions,
} from '../index.js'

const location = { rootId: 'root-1', relativePath: 'README.md' }

describe('LLM tool schemas', () => {
  it('accepts inclusive line ranges and rejects invalid bounds', () => {
    expect(
      ReadFileToolInputSchema.parse({ ...location, startLine: 2, endLine: 2 }),
    ).toEqual({ ...location, startLine: 2, endLine: 2 })
    for (const range of [
      { startLine: 0 },
      { endLine: 2.5 },
      { startLine: 3, endLine: 2 },
    ]) {
      expect(
        ReadFileToolInputSchema.safeParse({ ...location, ...range }).success,
      ).toBe(false)
    }
    expect(ReadFileRequestSchema.safeParse(location).success).toBe(false)
    expect(
      ReadFileRequestSchema.safeParse({
        ...location,
        workspaceId: 'workspace-1',
        startLine: 3,
        endLine: 2,
      }).success,
    ).toBe(false)
  })

  it('requires an edit anchor and hash and lets new files omit the hash', () => {
    expect(
      EditFileToolInputSchema.safeParse({
        ...location,
        expectedHash: 'hash',
        edits: [],
      }).success,
    ).toBe(false)
    const edit = { ...location, edits: [{ oldText: 'line', newText: '' }] }
    expect(EditFileToolInputSchema.safeParse(edit).success).toBe(false)
    expect(
      EditFileToolInputSchema.parse({ ...edit, expectedHash: 'hash' }).edits,
    ).toEqual(edit.edits)
    expect(WriteFileToolInputSchema.parse({ ...location, content: '' })).toEqual({
      ...location,
      content: '',
    })
    expect(
      SearchTextToolInputSchema.safeParse({
        rootId: 'root-1',
        query: 'line',
        maxResults: 201,
      }).success,
    ).toBe(false)
  })
})

describe('toOpenAiToolDefinitions', () => {
  it('lists only read tools when writes are disabled', () => {
    const names = toOpenAiToolDefinitions({ writable: false }).map(
      (tool) => tool.function.name,
    )
    expect(names).toEqual(['list_dir', 'read_file', 'search_text'])
  })

  it('generates closed function schemas from the Zod inputs', () => {
    const definitions = toOpenAiToolDefinitions({ writable: true })
    const required = {
      list_dir: ['rootId'],
      read_file: ['rootId', 'relativePath'],
      search_text: ['rootId', 'query'],
      edit_file: ['rootId', 'relativePath', 'expectedHash', 'edits'],
      write_file: ['rootId', 'relativePath', 'content'],
    }
    expect(definitions.map((tool) => tool.function.name)).toEqual(
      Object.keys(required),
    )
    for (const {
      type,
      function: { name, parameters },
    } of definitions) {
      expect(type).toBe('function')
      expect(parameters).toMatchObject({
        type: 'object',
        additionalProperties: false,
        required: required[name],
      })
      expect(parameters).not.toHaveProperty('$schema')
    }
    const read = definitions.find((tool) => tool.function.name === 'read_file')
    expect(read?.function.parameters).toMatchObject({
      properties: {
        startLine: { type: 'integer', minimum: 1 },
        endLine: { type: 'integer', minimum: 1 },
      },
    })
    const edit = definitions.find((tool) => tool.function.name === 'edit_file')
    expect(edit?.function.parameters).toMatchObject({
      properties: {
        edits: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['oldText', 'newText'],
          },
        },
      },
    })
  })
})
