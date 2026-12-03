import { AppError } from '@code/contracts'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, unlink } from 'node:fs/promises'
import path from 'node:path'
import type { Context, MiddlewareHandler } from 'hono'
import { configDirectory } from '../workspace/root-store.js'
import { systemCode } from './path-guard.js'

// 返回令牌及用于启动提示的持久化位置。
export async function loadToken(configured = process.env.LOCAL_AGENT_TOKEN) {
  if (configured !== undefined) {
    if (!/^[!-~]+$/.test(configured))
      throw new AppError('VALIDATION_ERROR', '配置令牌必须是非空可见 ASCII')
    return { token: configured }
  }
  const file = path.join(configDirectory, 'agent-token')
  await mkdir(configDirectory, { recursive: true, mode: 0o700 })
  const directory = await lstat(configDirectory)
  if (directory.isSymbolicLink() || !directory.isDirectory()) {
    throw new AppError('SYMLINK_FORBIDDEN', '配对数据目录必须是普通目录')
  }
  try {
    // 以独占方式创建令牌文件，避免覆盖已有配对。
    const handle = await open(file, 'wx', 0o600)
    try {
      await handle.writeFile(randomBytes(32).toString('hex'))
    } catch (error) {
      await handle.close()
      await unlink(file)
      throw error
    }
    await handle.close()
  } catch (error) {
    if (systemCode(error) !== 'EEXIST') throw error
  }
  const stat = await lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
    throw new AppError('SYMLINK_FORBIDDEN', '令牌文件必须是普通文件')
  }
  // 在支持 Unix 权限的系统上修复已有文件的访问权限。
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const opened = await handle.stat()
    if (
      !opened.isFile() ||
      opened.ino !== stat.ino ||
      opened.dev !== stat.dev ||
      opened.size > 64
    ) {
      throw new AppError('VALIDATION_ERROR', '令牌文件无效')
    }
    if (process.platform !== 'win32') await handle.chmod(0o600)
    const token = await handle.readFile('utf8')
    if (!/^[0-9a-f]{64}$/.test(token))
      throw new AppError('VALIDATION_ERROR', '持久化令牌格式无效')
    return { token, file }
  } finally {
    await handle.close()
  }
}

// 比较固定长度的摘要，避免按令牌字符提前退出。
function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

// 仅接受规范的 HTTP 回环来源或明确配置的来源。
function originAllowed(origin: string, origins: ReadonlySet<string>): boolean {
  if (origins.has(origin)) return true
  return /^http:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?$/.test(origin)
}

// 统一设置浏览器访问和私有网络预检响应头。
function setCors(context: Context, origin: string): void {
  context.header('Vary', 'Origin', { append: true })
  context.header('Access-Control-Allow-Origin', origin)
  context.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, OPTIONS')
  context.header(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Code-Token, If-Match, If-None-Match',
  )
  context.header('Access-Control-Expose-Headers', 'ETag, Retry-After')
  context.header('Access-Control-Allow-Private-Network', 'true')
}

// 在任何受保护的路由执行前校验来源及能力令牌。
export function authMiddleware(
  token: string,
  allowedOrigins: string[],
  devBypass: boolean,
): MiddlewareHandler {
  const expected = digest(token)
  const origins = new Set(
    allowedOrigins.filter((value) => /^https?:\/\/[^/?#\s]+$/.test(value)),
  )
  return async (context, next) => {
    const origin = context.req.header('Origin')
    const health = context.req.path === '/health' && context.req.method === 'GET'
    if (origin !== undefined && !originAllowed(origin, origins)) {
      throw new AppError('FORBIDDEN', '请求来源不在本机代理白名单内')
    }
    if (origin !== undefined && context.req.method === 'OPTIONS') {
      setCors(context, origin)
      return context.body(null, 204)
    }
    // 模型、同步和打开系统窗口的接口始终校验令牌。
    const requiresToken =
      context.req.path.startsWith('/api/') || context.req.path === '/roots/pick'
    if (!health && (requiresToken || origin === undefined || !devBypass)) {
      const supplied = context.req.header('X-Code-Token')
      if (!supplied || !timingSafeEqual(expected, digest(supplied))) {
        if (origin !== undefined) setCors(context, origin)
        throw new AppError('UNAUTHORIZED', '缺少有效的本机代理令牌')
      }
    }
    if (context.req.method === 'OPTIONS') return context.body(null, 204)
    await next()
    // 在最终响应上设置 CORS，覆盖直接返回的流式 Response。
    if (origin !== undefined) setCors(context, origin)
  }
}
