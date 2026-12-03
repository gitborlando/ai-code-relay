import {
  AppError,
  ErrorEnvelopeSchema,
  type EditFileRequest,
  type GitCheckpointRequest,
  type GitDiffRequest,
  type GitRestoreRequest,
  type ListDirRequest,
  type PutRootsRequest,
  type ReadFileRequest,
  type SearchTextRequest,
  type WriteFileRequest,
} from '@code/contracts'
import type { LocalAgentApp } from '@code/local-agent/app'
import { hc } from 'hono/client'

// 可动态配置本机代理连接。
export interface AgentConnection {
  url: () => string
  token: () => string
}

interface ClientOptions extends AgentConnection {
  fetcher?: typeof fetch
}

// 默认连接到工作台使用的本机监听端口。
export const defaultAgentUrl =
  import.meta.env.VITE_LOCAL_AGENT_URL || 'http://127.0.0.1:3721'

// 利用 Hono 路由声明推导所有参数、路径与结果。
export class LocalAgentClient {
  // 从应用连接配置读取地址与令牌。
  constructor(private readonly options: ClientOptions) {}

  // 在每个请求开始时读取当前的连接信息。
  private rpc() {
    return hc<LocalAgentApp>(this.options.url() || defaultAgentUrl, {
      fetch: this.options.fetcher,
      headers: { 'X-Code-Token': this.options.token() },
    })
  }

  // 把代理错误和取消统一转成结构化业务错误。
  private async request<T, F>(
    call: () => Promise<
      | { ok: true; json(): Promise<T> }
      | { ok: false; status: number; json(): Promise<F> }
    >,
    signal?: AbortSignal,
  ): Promise<T> {
    try {
      const response = await call()
      if (response.ok) return await response.json()
      const envelope = ErrorEnvelopeSchema.safeParse(
        await response.json().catch(() => undefined),
      )
      if (envelope.success)
        throw AppError.fromEnvelope(envelope.data, response.status)
      const code =
        response.status === 401
          ? 'UNAUTHORIZED'
          : response.status === 403
            ? 'FORBIDDEN'
            : 'INTERNAL_ERROR'
      throw new AppError(
        code,
        '本机代理返回错误',
        { status: response.status },
        response.status,
      )
    } catch (error) {
      if (signal?.aborted) throw new AppError('ABORTED', '本机代理请求已中止')
      if (AppError.isAppError(error)) throw error
      throw new AppError('AGENT_OFFLINE', '无法连接本机代理')
    }
  }

  // 读取不含敏感信息的探活结果。
  health(signal?: AbortSignal) {
    return this.request(
      () => this.rpc().health.$get({ query: {} }, { init: { signal } }),
      signal,
    )
  }

  // 列出指定工作区的本机根目录。
  async getRoots(workspaceId: string, signal?: AbortSignal) {
    const result = await this.request(
      () => this.rpc().roots.$get({ query: { workspaceId } }, { init: { signal } }),
      signal,
    )
    if ('roots' in result) return result.roots
    throw new AppError('INTERNAL_ERROR', '本机代理返回了意外的根目录列表')
  }

  // 由本机代理打开系统文件夹选择窗口。
  async pickFolders(workspaceId: string, signal?: AbortSignal) {
    const result = await this.request(
      () =>
        this.rpc().roots.pick.$post({ json: { workspaceId } }, { init: { signal } }),
      signal,
    )
    return result.folders
  }

  // 保存工作区根目录并返回规范化后的绑定结果。
  async putRoots(body: PutRootsRequest, signal?: AbortSignal) {
    return (
      await this.request(
        () => this.rpc().roots.$put({ json: body }, { init: { signal } }),
        signal,
      )
    ).roots
  }
  // 列出指定路径中的目录条目。
  listDir(body: ListDirRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().fs.list_dir.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 读取指定闭区间的行和完整文件哈希。
  readFile(body: ReadFileRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().fs.read_file.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 执行基于预期哈希的锚点编辑。
  editFile(body: EditFileRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().fs.edit_file.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 新建或受控覆盖文件。
  writeFile(body: WriteFileRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().fs.write_file.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 在根目录内搜索文本。
  searchText(body: SearchTextRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().fs.search_text.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 获取结构化 Git 差异。
  getDiff(body: GitDiffRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().git.diff.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 获取执行前的 Git 检查点。
  createCheckpoint(body: GitCheckpointRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().git.checkpoint.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
  // 响应用户明确操作恢复检查点。
  restoreCheckpoint(body: GitRestoreRequest, signal?: AbortSignal) {
    return this.request(
      () => this.rpc().git.restore.$post({ json: body }, { init: { signal } }),
      signal,
    )
  }
}
