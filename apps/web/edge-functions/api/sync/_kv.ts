interface KV {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
}
// EdgeOne 将 KV 命名空间注入为全局变量。
declare const WORKBENCH_KV: KV
interface Context {
  request: Request
}

// 保留原始 JSON 字符串，以便前端计算的摘要与读取结果一致。
export const handle = async (
  { request }: Context,
  key: string,
): Promise<Response> => {
  if (request.method !== 'GET' && request.method !== 'PUT')
    return new Response('方法不允许', {
      status: 405,
      headers: { Allow: 'GET, PUT' },
    })
  try {
    if (request.method === 'GET') {
      const value = await WORKBENCH_KV.get(key)
      return value === null
        ? new Response(null, { status: 404 })
        : new Response(value, {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            },
          })
    }
    const value = await request.text()
    try {
      JSON.parse(value)
    } catch {
      return new Response('请求格式无效', { status: 400 })
    }
    await WORKBENCH_KV.put(key, value)
    return new Response(null, { status: 204 })
  } catch {
    return new Response('同步服务失败', { status: 500 })
  }
}
