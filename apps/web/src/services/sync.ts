export type Manifest = Record<string, string>

export const sha256 = async (data: string | Blob): Promise<string> => {
  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : await data.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

// 单人同步：先上传变更记录，最后更新清单；KV 不提供原子比较写入。
export class SyncService {
  constructor(
    private fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
    private baseUrl = '/api/sync',
  ) {}
  private request = async (path: string, init?: RequestInit): Promise<Response> => {
    const fetcher = this.fetcher
    const response = await fetcher(this.baseUrl + path, init)
    if (
      !response.ok &&
      !(
        response.status === 404 &&
        (!init?.method || init.method === 'GET' || init.method === 'HEAD')
      )
    )
      throw new Error('同步失败：' + response.status + ' ' + (await response.text()))
    return response
  }
  manifest = async (): Promise<Manifest> => {
    const response = await this.request('/manifest')
    return response.status === 404 ? {} : ((await response.json()) as Manifest)
  }
  getRecord = async (key: string): Promise<string> => {
    const response = await this.request('/record?key=' + encodeURIComponent(key))
    if (response.status === 404) throw new Error('云端记录不存在：' + key)
    return response.text()
  }
  push = async (values: Record<string, string>): Promise<Manifest> => {
    const remote = await this.manifest()
    const next: Manifest = {}
    for (const [key, value] of Object.entries(values)) {
      const hash = await sha256(value)
      next[key] = hash
      if (remote[key] === hash) continue
      await this.request('/record?key=' + encodeURIComponent(key), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: value,
      })
    }
    if (JSON.stringify(remote) !== JSON.stringify(next))
      await this.request('/manifest', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      })
    return next
  }
  pull = async (
    local: Record<string, string> = {},
  ): Promise<Record<string, string>> => {
    const manifest = await this.manifest()
    const values: Record<string, string> = {}
    for (const [key, hash] of Object.entries(manifest)) {
      const value =
        local[key] !== undefined && (await sha256(local[key]!)) === hash
          ? local[key]!
          : await this.getRecord(key)
      if ((await sha256(value)) !== hash) throw new Error('云端记录校验失败：' + key)
      values[key] = value
    }
    return values
  }
  putBlob = async (blob: Blob): Promise<string> => {
    const hash = await sha256(blob)
    const path = '/blob?hash=' + hash
    const response = await this.request(path, { method: 'HEAD' })
    if (response.status === 404)
      await this.request(path, { method: 'PUT', body: blob })
    return hash
  }
  getBlob = async (hash: string): Promise<Blob> => {
    const response = await this.request('/blob?hash=' + encodeURIComponent(hash))
    if (response.status === 404) throw new Error('云端附件不存在')
    const blob = await response.blob()
    if ((await sha256(blob)) !== hash) throw new Error('云端附件校验失败')
    return blob
  }
}
