import { z } from 'zod'

const errorStatuses = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  ABORTED: 499,
  AGENT_OFFLINE: 503,
  ROOT_NOT_FOUND: 404,
  PATH_OUTSIDE_ROOT: 403,
  SYMLINK_FORBIDDEN: 403,
  SENSITIVE_PATH_FORBIDDEN: 403,
  FILE_TOO_LARGE: 413,
  BINARY_FILE_UNSUPPORTED: 415,
  FILE_CONFLICT: 409,
  EDIT_ANCHOR_NOT_FOUND: 409,
  EDIT_ANCHOR_AMBIGUOUS: 409,
  OMISSION_DETECTED: 422,
  GIT_REPO_REQUIRED: 422,
  MODEL_NOT_SELECTED: 422,
  UPSTREAM_LLM_ERROR: 502,
  STREAM_INCOMPLETE: 502,
  TOOL_PERMISSION_DENIED: 403,
  TOOL_BUDGET_EXCEEDED: 429,
  STAGE_PRECONDITION_FAILED: 409,
  TASK_ALREADY_RUNNING: 409,
  SYNC_HASH_MISMATCH: 409,
  SYNC_CONFLICT: 409,
  BLOB_NOT_FOUND: 404,
  BLOB_INTEGRITY_FAILED: 422,
} as const

export const ErrorCodeSchema = z.enum(
  Object.keys(errorStatuses) as [ErrorCode, ...ErrorCode[]],
)
export type ErrorCode = keyof typeof errorStatuses

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
})
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>

export class AppError extends Error {
  override readonly name = 'AppError'

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly status: number = errorStatuses[code],
  ) {
    super(message)
  }

  toEnvelope(): ErrorEnvelope {
    const { code, message, details } = this
    return {
      error: { code, message, ...(details === undefined ? {} : { details }) },
    }
  }

  static fromEnvelope(raw: unknown, status?: number): AppError {
    const { error } = ErrorEnvelopeSchema.parse(raw)
    return new AppError(error.code, error.message, error.details, status)
  }

  static isAppError(error: unknown): error is AppError {
    return error instanceof AppError
  }
}
