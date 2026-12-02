import { handle } from './_kv'

// 清单固定保存在 sync_manifest。
export const onRequest = (
  context: Parameters<typeof handle>[0],
): Promise<Response> => handle(context, 'sync_manifest')
