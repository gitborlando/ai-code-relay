import { proxy } from './_proxy'

// 转发 OpenAI 兼容聊天请求和流式响应。
export const onRequest = (context: Parameters<typeof proxy>[0]): Promise<Response> =>
  proxy(context, { endpoint: '/chat/completions', method: 'POST' })
