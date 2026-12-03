import {
  AppError,
  TOOL_CATALOG,
  ToolNameSchema,
  ListDirToolInputSchema,
  ReadFileToolInputSchema,
  SearchTextToolInputSchema,
  EditFileToolInputSchema,
  WriteFileToolInputSchema,
  type Column,
  type ListDirRequest,
  type ListDirResponse,
  type ReadFileRequest,
  type ReadFileResponse,
  type SearchTextRequest,
  type SearchTextResponse,
  type EditFileRequest,
  type EditFileResponse,
  type WriteFileRequest,
  type WriteFileResponse,
  type ToolName,
  type ToolTraceEntry,
  type LlmToolCall,
} from '@code/contracts'
import type { ZodType } from 'zod'
import type { RunEvent } from './types'

// 工具运行所需的本机接口，由接线层注入。
export interface ToolAgent {
  listDir(request: ListDirRequest, signal: AbortSignal): Promise<ListDirResponse>
  readFile(request: ReadFileRequest, signal: AbortSignal): Promise<ReadFileResponse>
  searchText(
    request: SearchTextRequest,
    signal: AbortSignal,
  ): Promise<SearchTextResponse>
  editFile(request: EditFileRequest, signal: AbortSignal): Promise<EditFileResponse>
  writeFile(
    request: WriteFileRequest,
    signal: AbortSignal,
  ): Promise<WriteFileResponse>
}

// 一次运行中的工具权限、预算与读盘证明。
export interface ToolContext {
  workspaceId: string
  taskId: string
  column: Column
  writable: boolean
  signal: AbortSignal
  readCache: Map<string, { contentHash: string }>
  stats: { reads: number; writes: number }
  emit(event: RunEvent): void
}

// 工具完成后的内容和写入影响范围。
export interface ToolExecutionResult {
  content: string
  modifiedFile?: string
}

// 一次工具调用的工作数据。
interface Invocation {
  call: LlmToolCall
  name: ToolName
  args?: { rootId: string; relativePath?: string; expectedHash?: string }
  trace?: ToolTraceEntry
  execute?: () => Promise<ToolExecutionResult>
}

// 可独立叠加的工具拦截器。
type ToolMiddleware = (
  context: ToolContext,
  invocation: Invocation,
  next: () => Promise<ToolExecutionResult>,
) => Promise<ToolExecutionResult>

// 把信号取消转为跨层错误码。
export function requireRunning(signal: AbortSignal) {
  if (signal.aborted) throw new AppError('ABORTED', '运行已中止')
}

// 校验本次运行是否可以调用指定工具。
const permissionGuardMiddleware: ToolMiddleware = (context, invocation, next) => {
  requireRunning(context.signal)
  if (
    !context.writable &&
    TOOL_CATALOG.some(
      ({ name, permission }) => name === invocation.name && permission === 'write',
    )
  )
    throw new AppError('TOOL_PERMISSION_DENIED', '当前阶段为只读')
  return next()
}

// 将根目录和规范化相对路径组合为读盘缓存键。
function cacheKey(rootId: string, path: string) {
  return JSON.stringify([
    rootId,
    path
      .replace(/\\/g, '/')
      .split('/')
      .filter((part) => part && part !== '.')
      .join('/'),
  ])
}

// 先读后改，由代理乐观锁再次核对磁盘内容。
const budgetAndHashGuardMiddleware: ToolMiddleware = (context, invocation, next) => {
  const { name, args } = invocation
  if (name === 'read_file' && ++context.stats.reads > 40)
    throw new AppError('TOOL_BUDGET_EXCEEDED', '本次运行最多读取 40 次文件')
  if (name === 'edit_file' || name === 'write_file') {
    if (!args?.relativePath) throw new AppError('VALIDATION_ERROR', '缺少待修改文件')
    const prior = context.readCache.get(cacheKey(args.rootId, args.relativePath))
    if (
      (args.expectedHash !== undefined || name === 'edit_file') &&
      (!prior || prior.contentHash !== args.expectedHash)
    )
      throw new AppError('FILE_CONFLICT', '请先读取目标文件并使用返回的最新哈希')
    context.stats.writes++
  }
  return next()
}

// 仅记录目标路径和根 ID，省略查询原文、变更及文件内容。
const telemetryMiddleware: ToolMiddleware = async (context, invocation, next) => {
  const { name } = invocation
  const start = performance.now()
  context.emit({ type: 'tool_call_started', name, argsSummary: '' })
  let errorCode: AppError['code'] | undefined
  try {
    return await next()
  } catch (error) {
    errorCode = context.signal.aborted
      ? 'ABORTED'
      : AppError.isAppError(error)
        ? error.code
        : 'INTERNAL_ERROR'
    throw error
  } finally {
    // 参数只有通过契约校验后才可加入轨迹摘要。
    const { args } = invocation
    const argsSummary = [args?.rootId, args?.relativePath]
      .filter(Boolean)
      .join('/')
      .slice(0, 250)
    const entry = { name, argsSummary, durationMs: performance.now() - start }
    invocation.trace = errorCode
      ? { ...entry, ok: false, errorCode }
      : { ...entry, ok: true }
    context.emit({ type: 'tool_call_finished', entry: invocation.trace })
  }
}

// 绑定五个契约工具并按顺序运行四个拦截器。
export class ToolRegistry {
  // 代理是工具唯一的文件操作入口。
  constructor(private readonly agent: ToolAgent) {}

  // 把模型 JSON 校验并绑定到相应的类型化服务方法。
  private zodValidationMiddleware: ToolMiddleware = (context, invocation, next) => {
    let raw: unknown
    try {
      raw = JSON.parse(invocation.call.arguments)
    } catch {
      throw new AppError('VALIDATION_ERROR', '工具参数必须是合法 JSON')
    }
    const { signal, workspaceId } = context
    // 各工具的参数结构和服务返回均使用共享契约。
    const bind = <
      T extends { rootId: string; relativePath?: string; expectedHash?: string },
    >(
      schema: ZodType<T>,
      execute: (args: T) => Promise<ToolExecutionResult>,
    ) => {
      const parsed = schema.safeParse(raw)
      if (!parsed.success) {
        // 仅回传有限的字段路径、校验码和提示，省略原始入参。
        const issues = parsed.error.issues
          .slice(0, 5)
          .map(({ path, code, message }) => ({
            path,
            code,
            message: message.slice(0, 160),
          }))
        throw new AppError('VALIDATION_ERROR', '工具参数不符合契约', { issues })
      }
      const args = parsed.data
      invocation.args = args
      invocation.execute = () => execute(args)
    }
    // 临时函数只绑定同一轮的调用参数。
    const handlers: Record<ToolName, () => void> = {
      list_dir: () =>
        bind(ListDirToolInputSchema, async (args) => ({
          content: JSON.stringify(
            await this.agent.listDir({ workspaceId, ...args }, signal),
          ),
        })),
      read_file: () =>
        bind(ReadFileToolInputSchema, async (args) => {
          const result = await this.agent.readFile({ workspaceId, ...args }, signal)
          context.readCache.set(cacheKey(args.rootId, args.relativePath), {
            contentHash: result.contentHash,
          })
          return { content: JSON.stringify(result) }
        }),
      search_text: () =>
        bind(SearchTextToolInputSchema, async (args) => ({
          content: JSON.stringify(
            await this.agent.searchText({ workspaceId, ...args }, signal),
          ),
        })),
      edit_file: () =>
        bind(EditFileToolInputSchema, async (args) => {
          const result = await this.agent.editFile({ workspaceId, ...args }, signal)
          context.readCache.set(cacheKey(args.rootId, args.relativePath), {
            contentHash: result.contentHash,
          })
          return {
            content: JSON.stringify(result),
            modifiedFile: args.rootId + '/' + args.relativePath,
          }
        }),
      write_file: () =>
        bind(WriteFileToolInputSchema, async (args) => {
          const result = await this.agent.writeFile({ workspaceId, ...args }, signal)
          context.readCache.set(cacheKey(args.rootId, args.relativePath), {
            contentHash: result.contentHash,
          })
          return {
            content: JSON.stringify(result),
            modifiedFile: args.rootId + '/' + args.relativePath,
          }
        }),
    }
    handlers[invocation.name]()
    return next()
  }

  // 返回可供模型自纠的业务错误，取消则停止整个运行。
  async invoke(context: ToolContext, call: LlmToolCall) {
    const name = ToolNameSchema.safeParse(call.name)
    const invocation: Invocation | undefined = name.success
      ? { name: name.data, call }
      : undefined
    try {
      requireRunning(context.signal)
      if (!invocation) throw new AppError('TOOL_PERMISSION_DENIED', '没有这个工具')
      const middleware = [
        telemetryMiddleware,
        permissionGuardMiddleware,
        this.zodValidationMiddleware,
        budgetAndHashGuardMiddleware,
      ]
      // 由外向内调用拦截器，再执行绑定的工具。
      const run = (index: number): Promise<ToolExecutionResult> => {
        const current = middleware[index]
        if (current) return current(context, invocation, () => run(index + 1))
        if (!invocation.execute) throw new AppError('INTERNAL_ERROR', '工具尚未绑定')
        return invocation.execute()
      }
      return { ...(await run(0)), trace: invocation.trace }
    } catch (error) {
      requireRunning(context.signal)
      const failure = AppError.isAppError(error)
        ? error
        : new AppError('INTERNAL_ERROR', '工具执行失败')
      return {
        content: JSON.stringify(failure.toEnvelope()),
        modifiedFile: undefined,
        trace: invocation?.trace,
      }
    }
  }
}
