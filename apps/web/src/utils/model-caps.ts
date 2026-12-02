import type { EffortLevel, ModelCapability } from '../models/types'

// thinking_budget 的默认映射可在设置页按模型修改。
export const defaultBudgets: Record<EffortLevel, number> = {
  low: 1024,
  medium: 4096,
  high: 8192,
}

// 模型默认和禁用思考参数时不传字段，避免覆盖服务端默认值。
export const reasoningParams = (options: {
  effort?: string
  capability?: ModelCapability
}): { reasoning_effort?: EffortLevel; thinking_budget?: number } => {
  const { effort, capability } = options
  if (
    !effort ||
    effort === 'default' ||
    effort === 'none' ||
    capability?.effortParameter === 'none'
  )
    return {}
  if (effort !== 'low' && effort !== 'medium' && effort !== 'high')
    throw new Error('思考档位无效，请重新选择')
  if (!capability || capability.effortParameter === 'reasoning_effort')
    return { reasoning_effort: effort }
  if (capability.effortParameter !== 'thinking_budget')
    throw new Error('模型思考参数配置无效')
  const budget = capability.budgets?.[effort]
  if (!Number.isSafeInteger(budget) || budget < 0)
    throw new Error('模型思考预算配置无效')
  return { thinking_budget: budget }
}
