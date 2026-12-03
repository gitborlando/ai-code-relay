import { AppError } from '@code/contracts'

// 生成原始 JSON 或图片内容的 SHA-256 地址。
export async function sha256(content: string | Blob): Promise<string> {
  try {
    const bytes =
      typeof content === 'string'
        ? new TextEncoder().encode(content)
        : await content.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
  } catch (error) {
    throw new AppError('INTERNAL_ERROR', '无法计算内容摘要', {
      cause: String(error),
    })
  }
}
