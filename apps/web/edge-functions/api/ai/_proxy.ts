interface Context {
  request: Request
  env: { RELAY_BASE_URL?: string; RELAY_API_KEY?: string }
}

// 上游地址由服务端配置，避免客户端指定任意代理目标。
export const proxy = async (
  { request, env }: Context,
  options: { endpoint: string; method: 'GET' | 'POST' },
): Promise<Response> => {
  const { endpoint, method } = options
  if (request.method !== method)
    return new Response('方法不允许', { status: 405, headers: { Allow: method } })
  if (!env.RELAY_BASE_URL || !env.RELAY_API_KEY)
    return new Response('模型服务未配置', { status: 503 })
  let url: URL
  try {
    url = new URL(env.RELAY_BASE_URL.replace(/\/+$/, '') + endpoint)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('地址协议无效')
  } catch {
    return new Response('模型服务地址无效', { status: 503 })
  }
  try {
    const headers = new Headers({ Authorization: 'Bearer ' + env.RELAY_API_KEY })
    if (method === 'POST')
      headers.set(
        'Content-Type',
        request.headers.get('Content-Type') || 'application/json',
      )
    // 原样转发响应流，保留 SSE 和上游错误状态。
    const upstream = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? await request.arrayBuffer() : undefined,
      redirect: 'error',
      signal: request.signal,
    })
    const responseHeaders = new Headers()
    for (const name of ['content-type', 'cache-control']) {
      const value = upstream.headers.get(name)
      if (value) responseHeaders.set(name, value)
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    })
  } catch {
    return new Response('模型服务请求失败', { status: 502 })
  }
}
