import { action, observable } from 'mobx'
import { z } from 'zod'
import { AppError } from '@code/contracts'
import { defaultAgentUrl } from '../infra/local-agent/client'

// 仅保存在本机浏览器的连接与界面偏好。
// Zod 会忽略已有配置中的旧云端令牌字段。
const localSettings = z.object({
  agentUrl: z.string(),
  agentToken: z.string(),
  autoSync: z.boolean(),
  fontSize: z.number().int().min(12).max(22).default(14),
  preferredModels: z.array(z.string()).default([]),
})

// 连接设置表单的数据类型。
export type ConnectionValues = z.infer<typeof localSettings>

// 本机浏览器配置的存储键。
const key = 'code-connections-v2'

// 登录信息保存在本机配置服务，领域模型和同步层不持有令牌。
export class ConnectionSettings {
  // 当前浏览器的连接值，可由设置视图观察。
  @observable.ref accessor values: ConnectionValues

  // 启动时读取并校验浏览器设置。
  constructor(private readonly storage: Storage = localStorage) {
    const defaults: ConnectionValues = {
      agentUrl: defaultAgentUrl,
      agentToken: '',
      autoSync: false,
      fontSize: 14,
      preferredModels: [],
    }
    try {
      const raw = storage.getItem(key) ?? storage.getItem('council-connections-v2')
      const parsed =
        raw === null ? undefined : localSettings.safeParse(JSON.parse(raw))
      this.values = parsed?.success ? parsed.data : defaults
    } catch {
      this.values = defaults
    }
  }

  // 校验地址并成功保存后发布设置变更。
  @action save(values: ConnectionValues) {
    let url: URL
    try {
      url = new URL(values.agentUrl.trim() || defaultAgentUrl, location.href)
    } catch {
      throw new AppError('VALIDATION_ERROR', '本机代理地址格式无效')
    }
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new AppError(
        'VALIDATION_ERROR',
        '本机代理地址须使用 HTTP 或 HTTPS，且不含凭据、查询参数或片段',
      )
    const next = {
      ...values,
      agentUrl: url.href.replace(/\/$/, ''),
      agentToken: values.agentToken.trim(),
    }
    try {
      this.storage.setItem(key, JSON.stringify(next))
    } catch {
      throw new AppError('INTERNAL_ERROR', '连接设置无法写入浏览器')
    }
    this.values = next
  }
}
