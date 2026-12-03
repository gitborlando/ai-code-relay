import {
  AppError,
  ModelCapabilitySchema,
  type ModelCapability,
  type Role,
  type Settings,
} from '@code/contracts'
import { Model, model, modelAction, prop } from 'mobx-keystone'
import { defaultPrompts } from './role-prompts'

// 管理可持久化与同步的角色、模型设置。
@model('code/Settings')
export class SettingsModel extends Model({
  // 当前各角色使用的提示词。
  prompts: prop<Settings['prompts']>(() => ({ ...defaultPrompts })),
  // 模型思考参数能力列表。
  modelCaps: prop<ModelCapability[]>(() => []),
  // 设置最后更新时间。
  updatedAt: prop<Settings['updatedAt']>(0),
}) {
  // 更新一个角色的提示词。
  @modelAction setPrompt(role: Role, text: string) {
    this.prompts[role] = text
    this.updatedAt = Date.now()
  }

  // 恢复全部角色的默认提示词。
  @modelAction resetPrompts() {
    this.prompts = { ...defaultPrompts }
    this.updatedAt = Date.now()
  }

  // 校验并保存模型能力，可用旧名称更新同一行。
  @modelAction setModelCapability(
    capability: ModelCapability,
    previousModel = capability.model,
  ) {
    const result = ModelCapabilitySchema.safeParse({
      ...capability,
      model: capability.model.trim(),
    })
    if (!result.success)
      throw new AppError('VALIDATION_ERROR', '模型名称或思考参数无效')
    const index = this.modelCaps.findIndex((item) => item.model === previousModel)
    if (
      this.modelCaps.some(
        (item, position) => item.model === result.data.model && position !== index,
      )
    ) {
      throw new AppError('CONFLICT', '该模型已有思考参数配置')
    }
    if (index < 0) this.modelCaps.push(result.data)
    else this.modelCaps[index] = result.data
    this.updatedAt = Date.now()
  }

  // 删除指定模型的自定义配置。
  @modelAction removeModelCapability(model: string) {
    const index = this.modelCaps.findIndex((item) => item.model === model)
    if (index < 0) return
    this.modelCaps.splice(index, 1)
    this.updatedAt = Date.now()
  }

  // 查找指定模型的能力声明。
  capabilityFor(model: string) {
    return this.modelCaps.find((item) => item.model === model)
  }
}
