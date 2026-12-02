import { proxy } from './_proxy'

// 获取服务端配置的模型列表。
export const onRequest = (context: Parameters<typeof proxy>[0]): Promise<Response> =>
  proxy(context, { endpoint: '/models', method: 'GET' })
