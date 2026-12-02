import type {
  ChatMessage,
  ModelCapability,
  ToolCall,
  ToolDefinition,
} from '../models/types'
import { reasoningParams } from '../utils/model-caps'
import { LocalAgent, toolsFor } from './local-agent'

export interface ChatOptions {
  model: string
  toolsEnabled?: boolean
  thinkingEffort?: string
  modelCapability?: ModelCapability
  messages: ChatMessage[]
  agent: LocalAgent
  writable?: boolean
  signal?: AbortSignal
  onText?: (text: string) => void
  onToolResult?: (
    name: string,
    args: Record<string, unknown>,
    result: unknown,
  ) => void
  fetcher?: typeof fetch
  maxRounds?: number
}
// 解析标准 SSE，兼容分块、CRLF、多行 data 和末尾无空行。
export async function* readSSE(response: Response): AsyncGenerator<string> {
  if (!response.ok)
    throw new Error(
      '模型请求失败：' + response.status + ' ' + (await response.text()),
    )
  if (!response.body) throw new Error('模型响应没有流')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let match: RegExpExecArray | null
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n')
        if (data) yield data
      }
      if (done) break
    }
    const data = buffer
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
    if (data) yield data
  } finally {
    reader.releaseLock()
  }
}
export const chat = async (options: ChatOptions): Promise<string> => {
  const messages = [...options.messages]
  let final = ''
  let reads = 0
  const maxRounds = Math.min(options.maxRounds ?? 15, 15)
  for (let round = 0; round <= maxRounds; round++) {
    const tools: ToolDefinition[] =
      options.toolsEnabled === false || round === maxRounds
        ? []
        : toolsFor(!!options.writable)
    const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
    const response = await fetcher('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: options.model,
        messages,
        ...(tools.length ? { tools } : {}),
        stream: true,
        ...reasoningParams({
          effort: options.thinkingEffort,
          capability: options.modelCapability,
        }),
      }),
      signal: options.signal,
    })
    let content = ''
    let finishReason: string | null = null
    const calls = new Map<number, ToolCall>()
    for await (const data of readSSE(response)) {
      if (data === '[DONE]') break
      const event = JSON.parse(data)
      if (event.error) throw new Error(event.error.message || '模型返回错误')
      const choice = event.choices?.[0]
      if (typeof choice?.finish_reason === 'string')
        finishReason = choice.finish_reason
      const delta = choice?.delta
      if (!delta) continue
      if (typeof delta.content === 'string') {
        content += delta.content
        options.onText?.(delta.content)
      }
      for (const item of delta.tool_calls ?? []) {
        const call = calls.get(item.index) ?? { id: '', name: '', arguments: '' }
        if (item.id) call.id += item.id
        if (item.function?.name) call.name += item.function.name
        if (item.function?.arguments) call.arguments += item.function.arguments
        calls.set(item.index, call)
      }
    }
    // 只有明确结束的响应才能产生阶段结果，断流或截断需要重试。
    if (finishReason !== (calls.size ? 'tool_calls' : 'stop'))
      throw new Error('模型响应未完整结束：' + (finishReason ?? '连接中断'))

    final += content
    if (!calls.size) return final
    const list = [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => call)
    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: list.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments },
      })),
    })
    for (const call of list) {
      if (options.signal?.aborted) throw options.signal.reason
      let result: unknown
      try {
        const args = JSON.parse(call.arguments || '{}')
        if (!args || typeof args !== 'object' || Array.isArray(args))
          throw new Error('参数必须是对象')
        if (options.toolsEnabled === false || round === maxRounds)
          throw new Error('工具调用已关闭')
        if (call.name === 'read_file' && ++reads > 40)
          throw new Error('已达读取上限，请基于现有信息作答')
        result = await options.agent.call(
          call.name,
          args,
          !!options.writable,
          options.signal,
        )
        options.onToolResult?.(call.name, args, result)
      } catch (error) {
        if (options.signal?.aborted) throw error
        result = { error: error instanceof Error ? error.message : String(error) }
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result),
      })
    }
  }
  throw new Error('工具调用轮数超过上限')
}
