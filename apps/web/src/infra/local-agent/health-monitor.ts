import { AppError, type HealthResponse } from '@code/contracts'
import { observable, runInAction } from 'mobx'
import type { LocalAgentClient } from './client'

// 可呈现的本机连接健康状态。
type HealthState = 'checking' | 'online' | 'unauthorized' | 'offline'

// 只在页面可见时轮询本机代理。
export class HealthMonitor {
  // 给视图提供状态与能力信息。
  @observable accessor status: HealthState = 'checking'
  // 代理通报的 Git 与 ripgrep 支持情况。
  @observable.ref accessor capabilities: HealthResponse['capabilities'] | undefined
  // 当前轮询计时器。
  private timer?: ReturnType<typeof setInterval>
  // 当前探活请求。
  private active?: AbortController
  // 提供已绑定工作区以检查受保护接口。
  private workspaceId = () => ''

  // 注入强类型代理及页面可见性来源。
  constructor(
    private readonly client: LocalAgentClient,
    private readonly page: Document = document,
  ) {}

  // 开始轮询并选择用于鉴权探测的工作区。
  start(workspaceId: () => string) {
    this.workspaceId = workspaceId
    this.page.addEventListener('visibilitychange', this.onVisibility)
    this.onVisibility()
  }

  // 关闭轮询并取消尚未结束的请求。
  stop() {
    this.page.removeEventListener('visibilitychange', this.onVisibility)
    this.pause()
  }

  // 隐藏时释放请求与计时器。
  private pause() {
    clearInterval(this.timer)
    this.timer = undefined
    this.active?.abort()
  }

  // 在页面恢复时立即探活。
  private readonly onVisibility = () => {
    this.pause()
    if (this.page.visibilityState === 'hidden') return
    void this.checkNow()
    this.timer = setInterval(() => {
      if (!this.active) void this.checkNow()
    }, 10_000)
  }

  // 先探测存活，然后借助受保护接口确认配对状态。
  async checkNow() {
    this.active?.abort()
    const request = new AbortController()
    this.active = request
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3500)])
      const { capabilities } = await this.client.health(signal)
      if (request.signal.aborted) return
      runInAction(() => {
        this.capabilities = capabilities
      })
      await this.client.getRoots(this.workspaceId() || 'health-probe', signal)
      if (!request.signal.aborted)
        runInAction(() => {
          this.status = 'online'
        })
    } catch (error) {
      if (request.signal.aborted) return
      runInAction(() => {
        this.status =
          AppError.isAppError(error) &&
          (error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN')
            ? 'unauthorized'
            : 'offline'
        if (this.status === 'offline') this.capabilities = undefined
      })
    } finally {
      if (this.active === request) this.active = undefined
    }
  }
}
