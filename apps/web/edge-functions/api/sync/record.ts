import { handle } from './_kv'

// 记录直接按请求中的键存取，不添加前缀。
export const onRequest = (
  context: Parameters<typeof handle>[0],
): Promise<Response> => {
  const key = new URL(context.request.url).searchParams.get('key')
  if (!key || !/^[a-zA-Z0-9_]{1,512}$/.test(key))
    return Promise.resolve(new Response('同步键无效', { status: 400 }))

  return handle(context, key)
}
