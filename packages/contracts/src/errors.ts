import { z } from 'zod'

// 为各错误码指定默认 HTTP 状态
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
  DIRECTORY_PICKER_UNAVAILABLE: 501,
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

// 校验业务错误码
export const ErrorCodeSchema = z.enum(
  Object.keys(errorStatuses) as [ErrorCode, ...ErrorCode[]],
)
// 由契约推导 ErrorCode 类型
export type ErrorCode = keyof typeof errorStatuses

// 校验跨服务传输的错误信封
export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
})
// 由契约推导 ErrorEnvelope 类型
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>

// 在各层间传递结构化业务错误
export class AppError extends Error {
  // 标识应用层错误类型
  override readonly name = 'AppError'

  // 初始化错误码、详情及 HTTP 状态
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly status: number = errorStatuses[code],
  ) {
    super(message)
  }

  // 将错误序列化为跨服务信封
  toEnvelope(): ErrorEnvelope {
    const { code, message, details } = this
    return {
      error: { code, message, ...(details === undefined ? {} : { details }) },
    }
  }

  // 校验并还原远端返回的业务错误
  static fromEnvelope(raw: unknown, status?: number): AppError {
    const { error } = ErrorEnvelopeSchema.parse(raw)
    return new AppError(error.code, error.message, error.details, status)
  }

  // 保留已知业务错误的类型与状态
  static isAppError(error: unknown): error is AppError {
    return error instanceof AppError
  }
}
