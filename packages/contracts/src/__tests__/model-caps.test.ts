import { describe, expect, it } from 'vitest'
import {
  AppError,
  defaultBudgets,
  resolveReasoningParams,
  type ModelCapability,
} from '../index.js'

const capability: ModelCapability = {
  model: 'model',
  effortParameter: 'thinking_budget',
  budgets: { low: 0, medium: 3000, high: 6000 },
}

describe('resolveReasoningParams', () => {
  it.each([undefined, '', 'default', 'none'])(
    'omits the default or disabled selection %s',
    (effort) => {
      expect(resolveReasoningParams({ effort, capability })).toEqual({})
    },
  )

  it('handles the supported parameter mappings', () => {
    expect(defaultBudgets).toEqual({ low: 1024, medium: 4096, high: 8192 })
    expect(resolveReasoningParams({ effort: 'high' })).toEqual({
      reasoning_effort: 'high',
    })
    expect(resolveReasoningParams({ effort: 'low', capability })).toEqual({
      thinking_budget: 0,
    })
    expect(resolveReasoningParams({ effort: 'medium', capability })).toEqual({
      thinking_budget: 3000,
    })
    expect(
      resolveReasoningParams({
        effort: 'medium',
        capability: { ...capability, effortParameter: 'reasoning_effort' },
      }),
    ).toEqual({ reasoning_effort: 'medium' })
    expect(
      resolveReasoningParams({
        effort: 'high',
        capability: { ...capability, effortParameter: 'none' },
      }),
    ).toEqual({})
  })

  it('rejects invalid effort and budgets as validation errors', () => {
    expect(() => resolveReasoningParams({ effort: 'maximum' })).toThrow(AppError)
    expect(() => resolveReasoningParams({ effort: 'maximum' })).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR', status: 400 }),
    )
    expect(() =>
      resolveReasoningParams({
        effort: 'high',
        capability: { ...capability, budgets: { ...capability.budgets, high: -1 } },
      }),
    ).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }))
  })
})
