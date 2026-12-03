import type { ModelCapability } from './domain.js'
import type { ToolDefinition } from './tools.js'

// 上游聊天请求可携带文本和图片片段。
export type LlmContent =
  | string
  | (
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    )[]

// 单条函数调用及其流式拼接后的参数。
export interface LlmToolCall {
  id: string
  name: string
  arguments: string
}

// OpenAI 兼容聊天中的角色和工具响应。
export type LlmMessage =
  | { role: 'system' | 'user'; content: LlmContent }
  | {
      role: 'assistant'
      content: string | null
      tool_calls?: {
        id: string
        type: 'function'
        function: Pick<LlmToolCall, 'name' | 'arguments'>
      }[]
    }
  | { role: 'tool'; content: string; tool_call_id: string }

// 调用模型所需的完整对话及思考能力。
export interface LlmChatRequest {
  model: string
  messages: LlmMessage[]
  tools?: ToolDefinition[]
  effort?: string
  capability?: ModelCapability
}

// 归类常见的模型服务 HTTP 错误。
const upstreamHttpSummaries: Partial<Record<number, string>> = {
  304: 'unexpected_not_modified',
  400: 'invalid_request',
  401: 'authentication_failed',
  403: 'access_denied',
  404: 'not_found',
  408: 'request_timeout',
  413: 'request_too_large',
  422: 'invalid_request',
  429: 'rate_limited',
  503: 'service_unavailable',
  504: 'request_timeout',
}

// HTTP 和 SSE 仅保留已知的供应商错误码。
const upstreamLlmErrorCodes = new Set([
  'invalid_api_key',
  'insufficient_quota',
  'rate_limit_exceeded',
  'model_not_found',
  'context_length_exceeded',
  'content_filter',
  'server_error',
])

// 不从错误文案或任意字符串推断供应商错误码。
const safeUpstreamLlmErrorCode = (code: unknown): string | undefined =>
  typeof code === 'string' && upstreamLlmErrorCodes.has(code) ? code : undefined

// 从兼容协议的错误对象中提取已知错误码。
export const getUpstreamLlmErrorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? safeUpstreamLlmErrorCode(error.code)
    : undefined

// 保留 HTTP 状态和固定诊断，仅附加已知供应商错误码。
export const upstreamHttpErrorDetails = (status: number, code?: unknown) => {
  const upstreamCode = safeUpstreamLlmErrorCode(code)
  return {
    status,
    summary:
      upstreamHttpSummaries[status] ??
      (status >= 500 ? 'server_error' : 'http_error'),
    ...(upstreamCode && { upstreamCode }),
  }
}
