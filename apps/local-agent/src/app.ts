import {
  AppError,
  EditFileRequestSchema,
  GetRootsRequestSchema,
  GitCheckpointRequestSchema,
  GitDiffRequestSchema,
  GitRestoreRequestSchema,
  HealthRequestSchema,
  type HealthResponse,
  ListDirRequestSchema,
  PickFoldersRequestSchema,
  PutRootsRequestSchema,
  ReadFileRequestSchema,
  SearchTextRequestSchema,
  WriteFileRequestSchema,
} from '@code/contracts'
import { zValidator } from '@hono/zod-validator'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { aiRoutes } from './ai/ai-routes.js'
import { editFile, listDir, readFile, writeTextFile } from './fs/file-service.js'
import { WriteQueue } from './fs/write-queue.js'
import { GitService } from './git/git-service.js'
import { detectTool } from './process-tools.js'
import { searchText } from './search/search-service.js'
import { authMiddleware, loadToken } from './security/auth.js'
import { PathGuard, samePath } from './security/path-guard.js'
import { syncRoutes } from './sync/sync-routes.js'
import { pickFolders } from './workspace/folder-picker.js'
import { RootStore } from './workspace/root-store.js'

// 配置可注入的鉴权选项和本机根目录存储。
type AppOptions = {
  origins?: string[]
  token?: string
  allowDevelopmentWithoutToken?: boolean
  rootStore?: RootStore
}

// 将请求校验失败映射为 RPC 可推导的标准响应。
function validation(result: { success: boolean }, context: Context) {
  if (!result.success)
    return context.json(
      new AppError('VALIDATION_ERROR', '请求参数不符合契约').toEnvelope(),
      400,
    )
}

// 统一发送已知业务错误，并对未知错误隐藏本机信息。
function handleError(error: Error, context: Context) {
  const failure = AppError.isAppError(error)
    ? error
    : error instanceof HTTPException && error.status === 400
      ? new AppError('VALIDATION_ERROR', '请求正文必须是有效的 JSON')
      : new AppError('INTERNAL_ERROR', '本机代理无法完成请求')
  return context.json(failure.toEnvelope(), failure.status as ContentfulStatusCode)
}

// 保存每个应用实例的根目录、命令以及写入队列。
type AppServices = {
  roots: RootStore
  git: GitService
  commands: { rg?: string; git?: string }
  health: HealthResponse
  mutate: <T>(
    workspaceId: string,
    signal: AbortSignal,
    operation: () => Promise<T>,
  ) => Promise<T>
}

// 挂载共享契约的链式路由，保留完整的 Hono RPC 类型。
const routes = new Hono<{ Variables: { services: AppServices } }>()
  .onError(handleError)
  // 为不存在的路径保留相同的错误协议。
  .notFound((c) => c.json(new AppError('NOT_FOUND', '接口不存在').toEnvelope(), 404))
  .use(
    '*',
    bodyLimit({
      maxSize: 11 * 1024 * 1024,
      // 拒绝超出请求预算的正文。
      onError: (c) =>
        c.json(
          new AppError('FILE_TOO_LARGE', '请求正文超过大小上限').toEnvelope(),
          413,
        ),
    }),
  )
  // 健康端点只公开版本和可用命令。
  .get('/health', zValidator('query', HealthRequestSchema, validation), (c) =>
    c.json(c.var.services.health, 200),
  )
  // 读取工作区根目录绑定。
  .get('/roots', zValidator('query', GetRootsRequestSchema, validation), (c) =>
    c.json(c.var.services.roots.getRoots(c.req.valid('query').workspaceId), 200),
  )
  // 通过系统弹窗选择文件夹，只返回候选项，保存仍由用户确认。
  .post(
    '/roots/pick',
    zValidator('json', PickFoldersRequestSchema, validation),
    async (c) => {
      const { workspaceId } = c.req.valid('json')
      const knownPaths: string[] = []
      const selected = await pickFolders(c.req.raw.signal)
      const folders = []
      for (const absolutePath of await Promise.all(
        selected.map((folder) => PathGuard.validateRoot(folder)),
      )) {
        if (knownPaths.some((folder) => samePath(folder, absolutePath))) continue
        knownPaths.push(absolutePath)
        folders.push({
          id: randomUUID(),
          label: path.basename(absolutePath),
          absolutePath,
        })
      }
      return c.json({ workspaceId, folders }, 200)
    },
  )
  // 验证并更新工作区根目录绑定。
  .put(
    '/roots',
    zValidator('json', PutRootsRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      return c.json(
        await c.var.services.mutate(input.workspaceId, c.req.raw.signal, () =>
          c.var.services.roots.setRoots(input),
        ),
        200,
      )
    },
  )
  // 读取目录下安全的普通节点。
  .post(
    '/fs/list_dir',
    zValidator('json', ListDirRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      return c.json(
        await listDir(
          c.var.services.roots.guard(input.workspaceId, input.rootId),
          input.relativePath,
        ),
        200,
      )
    },
  )
  // 返回分段读取结果与完整文件哈希。
  .post(
    '/fs/read_file',
    zValidator('json', ReadFileRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      return c.json(
        await readFile(
          c.var.services.roots.guard(input.workspaceId, input.rootId),
          input,
        ),
        200,
      )
    },
  )
  // 在写队列内执行乐观锁保护的锚点编辑。
  .post(
    '/fs/edit_file',
    zValidator('json', EditFileRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      const signal = c.req.raw.signal
      return c.json(
        await c.var.services.mutate(input.workspaceId, signal, () =>
          editFile(
            c.var.services.roots.guard(input.workspaceId, input.rootId),
            input,
            signal,
          ),
        ),
        200,
      )
    },
  )
  // 在写队列内创建文件或有条件覆盖整份文本。
  .post(
    '/fs/write_file',
    zValidator('json', WriteFileRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      const signal = c.req.raw.signal
      return c.json(
        await c.var.services.mutate(input.workspaceId, signal, () =>
          writeTextFile(
            c.var.services.roots.guard(input.workspaceId, input.rootId),
            input,
            signal,
          ),
        ),
        200,
      )
    },
  )
  // 对绑定目录中的文本进行受限搜索。
  .post(
    '/fs/search_text',
    zValidator('json', SearchTextRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      return c.json(
        await searchText(
          c.var.services.commands,
          c.var.services.roots.guard(input.workspaceId, input.rootId),
          input,
          c.req.raw.signal,
        ),
        200,
      )
    },
  )
  // 返回相对 HEAD 的结构化工作树差异。
  .post(
    '/git/diff',
    zValidator('json', GitDiffRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      return c.json(
        await c.var.services.git.diff(
          c.var.services.roots.guard(input.workspaceId, input.rootId),
          input,
          c.req.raw.signal,
        ),
        200,
      )
    },
  )
  // 签发绑定范围内的 Git 检查点。
  .post(
    '/git/checkpoint',
    zValidator('json', GitCheckpointRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      const signal = c.req.raw.signal
      return c.json(
        await c.var.services.mutate(input.workspaceId, signal, () =>
          c.var.services.git.checkpoint(
            c.var.services.roots.guard(input.workspaceId, input.rootId),
            input,
            signal,
          ),
        ),
        200,
      )
    },
  )
  // 只有鉴权后的显式恢复请求才可使用已签发的检查点。
  .post(
    '/git/restore',
    zValidator('json', GitRestoreRequestSchema, validation),
    async (c) => {
      const input = c.req.valid('json')
      const signal = c.req.raw.signal
      return c.json(
        await c.var.services.mutate(input.workspaceId, signal, () =>
          c.var.services.git.restore(
            c.var.services.roots.guard(input.workspaceId, input.rootId),
            input,
            signal,
          ),
        ),
        200,
      )
    },
  )
  // 将模型转发和同步路由纳入本机代理鉴权。
  .route('/api/ai', aiRoutes)
  .route('/api/sync', syncRoutes)

// 导出完整的链式路由类型供 Hono RPC 客户端使用。
export type LocalAgentApp = typeof routes

// 加载本机配置并创建代理应用，测试或嵌入时可注入配置。
export async function createApp(options: AppOptions = {}): Promise<LocalAgentApp> {
  const roots = options.rootStore ?? new RootStore()
  const [pairing, rg, git] = await Promise.all([
    loadToken(options.token),
    detectTool('rg'),
    detectTool('git'),
    roots.load(),
  ])
  const origins =
    options.origins ??
    (process.env.LOCAL_AGENT_ORIGINS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
  const devBypass =
    process.env.NODE_ENV === 'development' &&
    (options.allowDevelopmentWithoutToken ??
      process.env.LOCAL_AGENT_DEV_NO_TOKEN === '1')
  const writes = new WriteQueue()
  const disk = new WriteQueue()
  const services: AppServices = {
    roots,
    git: new GitService(git),
    commands: { rg, git },
    health: {
      ok: true,
      version: '0.1.0',
      capabilities: { rg: Boolean(rg), git: Boolean(git) },
    },
    // 工作区队列内统一串行提交，重叠的根绑定也不会并行写盘。
    mutate: (workspaceId, signal, operation) =>
      writes.run(workspaceId, () => disk.run('disk', operation, signal), signal),
  }
  return (
    new Hono<{ Variables: { services: AppServices } }>()
      .onError(handleError)
      // 在路由验证之前执行认证，同时保留原类型。
      .use('*', authMiddleware(pairing.token, origins, devBypass))
      .use('*', async (c, next) => {
        c.set('services', services)
        await next()
      })
      .route('/', routes)
  )
}
