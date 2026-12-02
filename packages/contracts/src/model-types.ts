// 模型选择和思考档由每个对话栏分别保存。
export interface ModelSelection {
  modelId: string
  thinkingEffort: string
}

// 不同模型使用不同的思考参数。
export interface ModelCapability {
  modelId: string
  effortParam: 'reasoning_effort' | 'thinking_budget' | 'none'
}
