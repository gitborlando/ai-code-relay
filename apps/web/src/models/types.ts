export type Role = 'proposer' | 'merger' | 'executor' | 'reviewer'
export type Column = 'proposalA' | 'proposalB' | 'merge' | 'execution' | 'review'
export type ArtifactKind =
  | 'proposalA'
  | 'proposalB'
  | 'reviewA'
  | 'reviewB'
  | 'executionPlan'
  | 'changeSet'
  | 'reviewReport'
export interface Selection {
  model: string
  thinkingEffort: string
}
export interface ImageAttachment {
  type: 'attachment'
  hash: string
  mime: string
  name: string
  size: number
}
export interface ImageUrlPart {
  type: 'image_url'
  image_url: { url: string; detail?: 'auto' | 'low' | 'high' }
}
export type MessageContent =
  | string
  | Array<{ type: 'text'; text: string } | ImageUrlPart>
export interface Message {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  attachments?: ImageAttachment[]
  createdAt: number
}
export interface Conversation {
  selection: Selection
  messages: Message[]
}
export interface Note {
  id: string
  messageId: string
  column: Column
  selection: Selection
  messages: Message[]
}
export interface Artifact {
  id: string
  kind: ArtifactKind
  version: number
  content: string
  createdAt: number
  runId?: string
  files?: string[]
}
export interface Task {
  id: string
  name: string
  requirement: string
  attachments?: ImageAttachment[]
  columns: Record<Column, Conversation>
  notes: Note[]
  artifacts: Artifact[]
  updatedAt: number
}
export interface Workspace {
  id: string
  name: string
  tasks: Task[]
}
export type EffortLevel = 'low' | 'medium' | 'high'
export interface ModelCapability {
  model: string
  effortParameter: 'reasoning_effort' | 'thinking_budget' | 'none'
  budgets: Record<EffortLevel, number>
}
export interface Settings {
  prompts: Record<Role, string>
  modelCaps?: ModelCapability[]
}
export interface ToolCall {
  id: string
  name: string
  arguments: string
}
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: MessageContent | null
  tool_calls?: {
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }[]
  tool_call_id?: string
}
export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}
