import {
  AppError,
  getUpstreamLlmErrorCode,
  upstreamHttpErrorDetails,
} from '@code/contracts'
import { Hono } from 'hono'
import { EnvHttpProxyAgent } from 'undici'

// 入口加载根目录 .env 后，首次模型请求初始化并复用代理连接池。
let dispatcher: EnvHttpProxyAgent | undefined

// 仅转发有效的短延迟或标准 HTTP 日期，避免回传任意上游头值。
const safeRetryAfter = (value: string | null): string | undefined => {
  if (!value || value.length > 29) return undefined
  if (/^\d{1,5}$/.test(value)) return String(Number(value))
  if (value.length === 29 && new Date(value).toUTCString() === value) return value
}

// 最多读取 4 KiB 的 JSON 来识别错误码，慢响应或超限时只使用状态诊断。
const readUpstreamErrorCode = async (
  response: Response,
): Promise<string | undefined> => {
  const body = response.body
  if (!body) return undefined
  const contentType = response.headers.get('Content-Type')?.slice(0, 128) ?? ''
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(contentType)) {
    void body.cancel().catch(() => {})
    return undefined
  }

  const reader = body.getReader()
  const bytes = new Uint8Array(4096)
  let length = 0
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => {})
  }, 250)
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (timedOut) return undefined
      if (done) break
      if (value.length > bytes.length - length) return undefined
      bytes.set(value, length)
      length += value.length
    }
    const payload: unknown = JSON.parse(
      new TextDecoder().decode(bytes.subarray(0, length)),
    )
    if (typeof payload === 'object' && payload !== null && 'error' in payload)
      return getUpstreamLlmErrorCode(payload.error)
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// 统一返回错误信封。用 502 承载禁止携带正文的 304，并在详情保留上游状态。
const errorResponse = (error: AppError, retryAfter?: string): Response =>
  Response.json(error.toEnvelope(), {
    status: error.status === 304 ? 502 : error.status,
    headers: {
      'Cache-Control': 'no-store',
      ...(retryAfter && { 'Retry-After': retryAfter }),
    },
  })

// 每次请求读取服务端配置，仅向固定的模型服务端点转发。
const proxy = async (
  request: Request,
  endpoint: '/models' | '/chat/completions',
): Promise<Response> => {
  const { RELAY_BASE_URL: baseUrl, RELAY_API_KEY: apiKey } = process.env
  if (!baseUrl || !apiKey)
    return errorResponse(
      new AppError('UPSTREAM_LLM_ERROR', '模型服务未配置', undefined, 503),
    )

  let url: URL
  try {
    url = new URL(baseUrl)
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error('模型服务地址无效')
    url.pathname = url.pathname.replace(/\/+$/, '') + endpoint
  } catch {
    return errorResponse(
      new AppError('UPSTREAM_LLM_ERROR', '模型服务地址无效', undefined, 503),
    )
  }

  const chat = endpoint === '/chat/completions'
  try {
    // 按 HTTP_PROXY、HTTPS_PROXY、NO_PROXY 转发，保留请求取消和响应流。
    const init = {
      method: chat ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        ...(chat && {
          'Content-Type': request.headers.get('Content-Type') || 'application/json',
        }),
      },
      body: chat ? await request.arrayBuffer() : undefined,
      redirect: 'error',
      signal: request.signal,
      dispatcher: (dispatcher ??= new EnvHttpProxyAgent()),
    } satisfies RequestInit & { dispatcher: EnvHttpProxyAgent }
    const upstream = await fetch(url, init)
    if (!upstream.ok) {
      // 仅保留状态、固定摘要和已知错误码。
      const { status } = upstream
      const details = upstreamHttpErrorDetails(
        status,
        await readUpstreamErrorCode(upstream),
      )
      return errorResponse(
        new AppError(
          status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_LLM_ERROR',
          '模型服务返回错误',
          details,
          status,
        ),
        safeRetryAfter(upstream.headers.get('Retry-After')),
      )
    }

    // 直接返回上游响应流，保留 SSE 和流的取消能力。
    const contentType = upstream.headers.get('Content-Type')
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Cache-Control': 'no-store',
        ...(contentType && { 'Content-Type': contentType }),
      },
    })
  } catch {
    return errorResponse(new AppError('UPSTREAM_LLM_ERROR', '模型服务请求失败'))
  }
}

// 将模型列表与聊天端点挂载到本机代理的 AI 路由下。
export const aiRoutes = new Hono()
  .get('/models', (c) => proxy(c.req.raw, '/models'))
  .post('/chat', (c) => proxy(c.req.raw, '/chat/completions'))
