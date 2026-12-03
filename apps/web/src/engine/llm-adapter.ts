import {
  AppError,
  ErrorEnvelopeSchema,
  getUpstreamLlmErrorCode,
  resolveReasoningParams,
  upstreamHttpErrorDetails,
  type ErrorCode,
  type LlmChatRequest,
} from '@code/contracts'
import { z } from 'zod'
import type { AgentConnection } from '../infra/local-agent/client'
import type { StreamEvent } from './types'

// 模型服务只需提供协议无关的异步流。
export interface LlmProvider {
  streamChat(
    request: LlmChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<StreamEvent>
}

// 兼容 OpenAI 的增量包，包括部分供应商的推理字段。
const chunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            reasoning_content: z.string().nullish(),
            reasoning: z.string().nullish(),
            tool_calls: z
              .array(
                z.object({
                  index: z.number().int().nonnegative(),
                  id: z.string().optional(),
                  function: z
                    .object({
                      name: z.string().optional(),
                      arguments: z.string().optional(),
                    })
                    .optional(),
                }),
              )
              .optional(),
          })
          .optional(),
        finish_reason: z.string().nullish(),
      }),
    )
    .optional(),
  usage: z
    .object({ prompt_tokens: z.number(), completion_tokens: z.number() })
    .nullish(),
  error: z.unknown().optional(),
})

// 业务错误码对应固定提示，远端文案不参与判断。
const messagesByErrorCode: Partial<Record<ErrorCode, string>> = {
  UNAUTHORIZED: '缺少或无效的访问令牌',
  FORBIDDEN: '无权访问模型服务',
  VALIDATION_ERROR: '模型请求无效',
  RATE_LIMITED: '模型请求过于频繁，请稍后重试',
  INTERNAL_ERROR: '服务处理失败',
}

// 对方法错误和服务不可用保留更明确的静态提示。
const modelErrorMessage = (code: ErrorCode, status: number): string => {
  if (code === 'VALIDATION_ERROR' && status === 405) return '方法不允许'
  if (code === 'INTERNAL_ERROR' && status === 503) return '服务端访问令牌未配置'
  if (code === 'UPSTREAM_LLM_ERROR' && status === 503) return '模型服务暂不可用'
  return messagesByErrorCode[code] ?? '模型请求失败'
}

// 只读取小型错误信封，超限或无法解析时使用固定的 HTTP 状态诊断。
const readErrorEnvelope = async (response: Response) => {
  const reader = response.body?.getReader()
  if (!reader) return undefined
  const bytes = new Uint8Array(4096)
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value.length > bytes.length - length) return undefined
      bytes.set(value, length)
      length += value.length
    }
    const parsed = ErrorEnvelopeSchema.safeParse(
      JSON.parse(new TextDecoder().decode(bytes.subarray(0, length))),
    )
    if (parsed.success) return parsed.data.error
  } catch {
    return undefined
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// 解析 SSE 帧，保留跨块的换行符和未终止的最后一帧。
export async function* parseSSE(response: Response): AsyncGenerator<string> {
  if (!response.ok || !response.body)
    throw new AppError('UPSTREAM_LLM_ERROR', '模型服务未返回可读的 SSE 响应', {
      status: response.status,
      summary: 'invalid_sse_response',
    })
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let offset = 0
      const endings = /\r\n|[\r\n]/g
      // 保留独立的末尾 CR，等到下个分块再判断是否属于 CRLF。
      for (const ending of buffer.matchAll(endings)) {
        if (!done && ending[0] === '\r' && ending.index === buffer.length - 1) break
        const line = buffer.slice(offset, ending.index)
        offset = ending.index + ending[0].length
        if (line === '') {
          if (data.length) yield data.join('\n')
          data = []
        } else if (line === 'data') data.push('')
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
      buffer = buffer.slice(offset)
      if (!done) continue
      if (buffer.startsWith('data:')) data.push(buffer.slice(5).replace(/^ /, ''))
      else if (buffer === 'data') data.push('')
      if (data.length) yield data.join('\n')
      return
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// 对接本机代理的 OpenAI 兼容转发接口。
export class OpenAiCompatProvider implements LlmProvider {
  constructor(
    private readonly connection: AgentConnection,
    // 通过函数包装全局 fetch，避免浏览器将适配器实例用作调用对象。
    private readonly fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {}

  // 发起模型请求并将兼容 SSE 事件统一成内部协议。
  async *streamChat(
    { model, messages, tools, effort, capability }: LlmChatRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamEvent> {
    const token = this.connection.token()
    const reasoning = resolveReasoningParams({ effort, capability })
    let status: number | undefined
    try {
      const response = await this.fetcher(
        this.connection.url().replace(/\/+$/, '') + '/api/ai/chat',
        {
          method: 'POST',
          signal,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'X-Code-Token': token } : {}),
          },
          body: JSON.stringify({
            model,
            messages,
            ...(tools?.length ? { tools } : {}),
            stream: true,
            ...reasoning,
          }),
          redirect: 'error',
        },
      )
      status = response.status
      if (!response.ok) {
        // 保留业务错误码；代理以 502 承载不能附带正文的上游 304。
        const error = await readErrorEnvelope(response)
        const upstreamStatus =
          status === 502 &&
          error?.code === 'UPSTREAM_LLM_ERROR' &&
          error.details?.status === 304
            ? 304
            : status
        const code =
          error?.code ?? (status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_LLM_ERROR')
        throw new AppError(
          code,
          modelErrorMessage(code, status),
          upstreamHttpErrorDetails(upstreamStatus, error?.details?.upstreamCode),
          status,
        )
      }
      const contentType = response.headers.get('Content-Type') ?? ''
      if (!/^text\/event-stream(?:\s*;|$)/i.test(contentType))
        throw new AppError('UPSTREAM_LLM_ERROR', '模型服务返回的不是流式响应', {
          status,
          summary: 'invalid_stream_content_type',
        })
      for await (const data of parseSSE(response)) {
        if (data === '[DONE]') return
        let chunk: unknown
        try {
          chunk = JSON.parse(data)
        } catch {
          throw new AppError(
            'UPSTREAM_LLM_ERROR',
            '模型返回的流式数据不是有效 JSON',
            { status, summary: 'invalid_stream_json' },
          )
        }
        const result = chunkSchema.safeParse(chunk)
        if (!result.success)
          throw new AppError('UPSTREAM_LLM_ERROR', '模型返回的流式数据格式不兼容', {
            status,
            summary: 'invalid_stream_format',
          })
        const parsed = result.data
        if (parsed.error) {
          // SSE 已建立，详情仍保留该连接的 HTTP 状态。
          throw new AppError('UPSTREAM_LLM_ERROR', '模型返回流式错误', {
            status,
            summary: getUpstreamLlmErrorCode(parsed.error) ?? 'stream_error',
          })
        }
        if (parsed.usage)
          yield {
            type: 'usage',
            promptTokens: parsed.usage.prompt_tokens,
            completionTokens: parsed.usage.completion_tokens,
          }
        for (const { delta, finish_reason } of parsed.choices ?? []) {
          const reasoningText = delta?.reasoning_content || delta?.reasoning
          if (reasoningText) yield { type: 'reasoning_delta', text: reasoningText }
          if (delta?.content) yield { type: 'text_delta', text: delta.content }
          for (const call of delta?.tool_calls ?? [])
            yield {
              type: 'tool_call_delta',
              index: call.index,
              id: call.id,
              name: call.function?.name,
              argumentsDelta: call.function?.arguments,
            }
          if (finish_reason) yield { type: 'finish', reason: finish_reason }
        }
      }
    } catch (error) {
      if (signal?.aborted) throw new AppError('ABORTED', '模型请求已中止')
      if (AppError.isAppError(error)) throw error
      throw new AppError(
        status === undefined ? 'AGENT_OFFLINE' : 'UPSTREAM_LLM_ERROR',
        status === undefined
          ? '无法连接本机代理，请检查代理地址、服务状态和浏览器网络设置'
          : '模型响应流中断，请检查网络连接后重试',
        status === undefined
          ? { summary: 'agent_connection_failed' }
          : { status, summary: 'stream_read_failed' },
      )
    }
  }
}
