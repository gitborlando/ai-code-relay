import { describe, expect, it } from 'vitest'
import { AppError, ErrorCodeSchema, ErrorEnvelopeSchema } from '../index.js'

describe('AppError', () => {
  it('round-trips a structured HTTP error', () => {
    const details = { expectedHash: 'old', actualHash: 'new' }
    const original = new AppError('FILE_CONFLICT', 'File changed', details)
    const envelope = {
      error: { code: 'FILE_CONFLICT', message: 'File changed', details },
    }
    expect(original.status).toBe(409)
    expect(original.toEnvelope()).toEqual(envelope)
    expect(ErrorEnvelopeSchema.parse(envelope)).toEqual(envelope)
    expect(AppError.fromEnvelope(envelope)).toMatchObject({
      name: 'AppError',
      code: 'FILE_CONFLICT',
      message: 'File changed',
      status: 409,
      details,
    })
  })

  it('accepts an explicit HTTP status and omits absent details', () => {
    const envelope = new AppError('INTERNAL_ERROR', 'Failed').toEnvelope()
    expect(envelope.error).not.toHaveProperty('details')
    const error = AppError.fromEnvelope(envelope, 503)
    expect(error.status).toBe(503)
    expect(AppError.isAppError(error)).toBe(true)
    expect(AppError.isAppError(new Error('Failed'))).toBe(false)
    expect(AppError.isAppError(envelope)).toBe(false)
  })

  it('rejects invalid wire errors', () => {
    expect(ErrorCodeSchema.safeParse('UNKNOWN').success).toBe(false)
    expect(() =>
      AppError.fromEnvelope({ error: { code: 'NOT_FOUND', message: 404 } }),
    ).toThrow()
  })
})
