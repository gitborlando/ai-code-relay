import type { AppError, Column, ToolTraceEntry } from '@code/contracts'

// 单次模型流中对上层有意义的事件。
export type StreamEvent =
  | { type: 'reasoning_delta' | 'text_delta'; text: string }
  | {
      type: 'tool_call_delta'
      index: number
      id?: string
      name?: string
      argumentsDelta?: string
    }
  | { type: 'usage'; promptTokens: number; completionTokens: number }
  | { type: 'finish'; reason: string }

// 运行台显示的工作流阶段。
export type Stage =
  | 'propose'
  | 'crossReview'
  | 'merge'
  | 'execute'
  | 'review'
  | 'rework'
  | 'chat'
  | 'note'

// 一次运行的实时事件。
export type RunEvent =
  | { type: 'run_started' | 'run_completed' | 'run_aborted' }
  | { type: 'round_started'; round: number }
  | { type: 'reasoning_delta' | 'text_delta'; text: string }
  | { type: 'tool_call_started'; name: ToolTraceEntry['name']; argsSummary: string }
  | { type: 'tool_call_finished'; entry: ToolTraceEntry }
  | { type: 'run_failed'; error: AppError }

// 单一栏或旁注的可观察运行状态。
export interface RunSession {
  runId: string
  workspaceId: string
  taskId: string
  column: Column
  noteId?: string
  stage: Stage
  status: 'running' | 'completed' | 'failed' | 'aborted'
  streamText: string
  reasoningText: string
  toolTrace: ToolTraceEntry[]
  activeTool?: { name: ToolTraceEntry['name']; argsSummary: string }
  startedAt: number
  error?: AppError
  controller: AbortController
}
