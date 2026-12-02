import { getStore } from '@edgeone/pages-blob'

interface Context {
  request: Request
}

// 以内容 SHA-256 作为地址，上传时校验内容与地址一致。
export const onRequest = async ({ request }: Context): Promise<Response> => {
  const hash = new URL(request.url).searchParams.get('hash')
  if (!hash || !/^[a-f0-9]{64}$/.test(hash))
    return new Response('摘要无效', { status: 400 })
  if (!['HEAD', 'GET', 'PUT'].includes(request.method))
    return new Response('方法不允许', {
      status: 405,
      headers: { Allow: 'HEAD, GET, PUT' },
    })
  try {
    const store = getStore('workbench-blobs')
    if (request.method === 'PUT') {
      const blob = await request.blob()
      const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
      const actual = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
      if (actual !== hash) return new Response('内容摘要不匹配', { status: 400 })
      await store.set(hash, blob)
      return new Response(null, { status: 204 })
    }
    if (request.method === 'HEAD') {
      const metadata = await store.getMetadata(hash, { consistency: 'strong' })
      return metadata
        ? new Response(null, {
            headers: {
              'Content-Type': metadata.contentType || 'application/octet-stream',
              'Cache-Control': 'no-store',
            },
          })
        : new Response(null, { status: 404 })
    }
    const blob = await store.get(hash, { type: 'blob', consistency: 'strong' })
    return blob
      ? new Response(blob, {
          headers: {
            'Content-Type': blob.type || 'application/octet-stream',
            'Cache-Control': 'no-store',
          },
        })
      : new Response(null, { status: 404 })
  } catch {
    return new Response('对象存储失败', { status: 500 })
  }
}
