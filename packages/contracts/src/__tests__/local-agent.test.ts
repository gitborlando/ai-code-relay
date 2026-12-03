import { expect, it } from 'vitest'
import { ReadFileResponseSchema, type ReadFileResponse } from '../index.js'

it('accepts zero line numbers in an empty file response', () => {
  const response: ReadFileResponse = {
    path: 'empty.txt',
    content: '',
    contentHash: 'empty-file-hash',
    encoding: 'utf8',
    newline: '\n',
    totalLines: 0,
    startLine: 0,
    endLine: 0,
    truncated: false,
  }

  expect(ReadFileResponseSchema.parse(response)).toEqual(response)
  expect(
    ReadFileResponseSchema.safeParse({ ...response, startLine: -1 }).success,
  ).toBe(false)
})
