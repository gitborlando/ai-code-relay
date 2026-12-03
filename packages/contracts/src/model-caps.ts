import {
  EffortLevelSchema,
  ModelCapabilitySchema,
  type EffortLevel,
  type ModelCapability,
} from './domain.js'
import { AppError } from './errors.js'

// 提供各思考档位的默认令牌预算
export const defaultBudgets: Record<EffortLevel, number> = {
  low: 1024,
  medium: 4096,
  high: 8192,
}

// 按模型能力生成请求的思考参数
export function resolveReasoningParams({
  effort,
  capability,
}: {
  effort?: string
  capability?: ModelCapability
}): { reasoning_effort?: EffortLevel; thinking_budget?: number } {
  if (!effort || effort === 'default' || effort === 'none') return {}

  const level = EffortLevelSchema.safeParse(effort)
  if (!level.success)
    throw new AppError('VALIDATION_ERROR', '思考档位无效，请重新选择')
  if (!capability) return { reasoning_effort: level.data }

  const model = ModelCapabilitySchema.safeParse(capability)
  if (!model.success) throw new AppError('VALIDATION_ERROR', '模型思考参数配置无效')
  if (model.data.effortParameter === 'none') return {}
  if (model.data.effortParameter === 'reasoning_effort')
    return { reasoning_effort: level.data }
  return { thinking_budget: model.data.budgets[level.data] }
}
