import { AppError } from '@code/contracts'

// 在开始操作或提交前检查请求是否已取消。
export function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AppError('ABORTED', '请求已取消')
}

// 按键串行执行写操作，取消等待时仍保留原有队列顺序。
export class WriteQueue {
  // 保存各队列中最后一个任务的完成信号。
  private readonly tails = new Map<string, Promise<void>>()

  // 等待同键的前序操作，失败与取消都不会阻塞后续任务。
  async run<T>(
    key: string,
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    checkAbort(signal)
    const previous = this.tails.get(key) ?? Promise.resolve()
    const work = previous.then(() => {
      checkAbort(signal)
      return operation()
    })
    // 使用始终兑现的尾部信号维护顺序和回收队列。
    const tail = work.then(
      () => undefined,
      () => undefined,
    )
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    if (!signal) return work
    // 等待中的请求可立即结束，已开始的操作在安全提交点处理取消。
    let started = false
    void previous.then(() => {
      started = true
    })
    return new Promise<T>((resolve, reject) => {
      // 仅取消尚未取得队列执行权的任务。
      const abort = () => {
        if (!started) reject(new AppError('ABORTED', '请求已取消'))
      }
      const cleanup = () => signal.removeEventListener('abort', abort)
      signal.addEventListener('abort', abort, { once: true })
      void work.then(
        (value) => {
          cleanup()
          resolve(value)
        },
        (error: unknown) => {
          cleanup()
          reject(error)
        },
      )
    })
  }
}
