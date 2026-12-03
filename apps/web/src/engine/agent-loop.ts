import {
  AppError,
  type LlmChatRequest,
  type LlmMessage,
  type LlmToolCall,
  type ToolTraceEntry,
} from '@code/contracts'
import type { LlmProvider } from './llm-adapter'
import { requireRunning, type ToolContext, type ToolRegistry } from './tool-registry'

// 一次模型运行使用的依赖与输入。
interface AgentLoopParameters {
  provider: LlmProvider
  registry: ToolRegistry
  context: ToolContext
  request: LlmChatRequest
  maxRounds?: number
  summarizeAtLimit?: boolean
}

// 消费流并回填工具结果，直至模型正常结束或超过轮次上限。
export async function runAgentLoop({
  provider,
  registry,
  context,
  request,
  maxRounds = 15,
  summarizeAtLimit = false,
}: AgentLoopParameters) {
  const { signal, emit } = context
  const messages = [...request.messages]
  const toolTrace: ToolTraceEntry[] = []
  const modifiedFiles = new Set<string>()
  let reasoning = ''
  const totalRounds = maxRounds + (summarizeAtLimit ? 1 : 0)
  for (let round = 1; round <= totalRounds; round++) {
    requireRunning(signal)
    emit({ type: 'round_started', round })
    const summarizing = round > maxRounds
    if (summarizing)
      messages.push({
        role: 'user',
        content:
          '工具调用预算已用完。请根据已读取的信息直接给出当前任务的方案，并明确标注尚未核实的部分。',
      })
    const tools = summarizing ? undefined : request.tools
    let content = ''
    let finish: string | undefined
    const calls = new Map<number, LlmToolCall>()
    for await (const event of provider.streamChat(
      { ...request, messages, tools },
      signal,
    )) {
      requireRunning(signal)
      switch (event.type) {
        case 'text_delta':
          content += event.text
          emit(event)
          break
        case 'reasoning_delta':
          reasoning += event.text
          emit(event)
          break
        case 'tool_call_delta': {
          // 同一索引上的标识和参数可能跨多个 SSE 分块。
          const call = calls.get(event.index) ?? { id: '', name: '', arguments: '' }
          if (!call.id && event.id) call.id = event.id
          if (!call.name && event.name) call.name = event.name
          if (event.argumentsDelta) call.arguments += event.argumentsDelta
          calls.set(event.index, call)
          break
        }
        case 'finish':
          finish = event.reason
          break
      }
    }
    requireRunning(signal)
    if (finish === 'stop' && !calls.size) {
      if (summarizing && !content.trim())
        throw new AppError('STREAM_INCOMPLETE', '模型未输出任何方案正文')
      return { content, reasoning, toolTrace, modifiedFiles: [...modifiedFiles] }
    }
    if (!calls.size || (finish !== 'tool_calls' && finish !== 'stop'))
      throw new AppError('STREAM_INCOMPLETE', '模型流未正常结束', { finish })
    const ordered = [...calls].sort(([a], [b]) => a - b).map(([, call]) => call)
    if (
      !tools?.length ||
      ordered.some(({ id, name }) => !id || !name) ||
      new Set(ordered.map(({ id }) => id)).size !== ordered.length
    )
      throw new AppError('STREAM_INCOMPLETE', '模型返回了无效或未启用的工具调用')
    const assistant: LlmMessage = {
      role: 'assistant',
      content: content || null,
      tool_calls: ordered.map(({ id, ...fn }) => ({
        id,
        type: 'function',
        function: fn,
      })),
    }
    messages.push(assistant)
    for (const call of ordered) {
      requireRunning(signal)
      const result = await registry.invoke(context, call)
      if (result.trace) toolTrace.push(result.trace)
      if (result.modifiedFile) modifiedFiles.add(result.modifiedFile)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content })
    }
  }
  throw new AppError('TOOL_BUDGET_EXCEEDED', '达到模型工具循环轮次上限', {
    maxRounds,
  })
}
