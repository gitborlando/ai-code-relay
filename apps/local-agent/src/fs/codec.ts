import { AppError, type ReadFileResponse } from '@code/contracts'
import { createHash } from 'node:crypto'

// 复用契约中的文本编码与换行类型。
type TextFile = Pick<
  ReadFileResponse,
  'content' | 'encoding' | 'newline' | 'contentHash'
>

// 限制文本操作读写的原始字节数。
export const MAX_FILE_BYTES = 1024 * 1024

// 使用完整解码文本计算乐观锁，不改动原有换行。
export function hashText(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

// 将调用方提供的换行统一为文件的换行约定。
export function withNewline(content: string, newline: TextFile['newline']): string {
  return content.replace(/\r\n|\r|\n/g, newline)
}

// 保留各行的分隔符，且不把文件尾分隔符算作额外一行。
export function splitLines(content: string): string[] {
  return content.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []
}

// 按字节序标记解码，遇到无效 Unicode 或二进制内容时拒绝。
export function decodeText(data: Buffer): TextFile {
  let encoding: TextFile['encoding'] = 'utf8'
  let offset = 0
  // 只去掉编码标记，保留文本中实际存在的其他标记字符。
  if (data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) {
    encoding = 'utf8-bom'
    offset = 3
  } else if (data[0] === 0xff && data[1] === 0xfe) {
    encoding = 'utf16le'
    offset = 2
  } else if (data[0] === 0xfe && data[1] === 0xff) {
    encoding = 'utf16be'
    offset = 2
  }
  let content: string
  try {
    content = new TextDecoder(
      encoding === 'utf16le'
        ? 'utf-16le'
        : encoding === 'utf16be'
          ? 'utf-16be'
          : 'utf-8',
      { fatal: true, ignoreBOM: true },
    ).decode(data.subarray(offset))
  } catch {
    throw new AppError(
      'BINARY_FILE_UNSUPPORTED',
      '无法解码文件，可能是二进制或不支持的编码',
    )
  }
  if (content.includes('\u0000'))
    throw new AppError('BINARY_FILE_UNSUPPORTED', '不支持二进制文件')
  const firstBreak = content.match(/\r\n|\r|\n/)?.[0]
  const newline = firstBreak === '\r\n' || firstBreak === '\r' ? firstBreak : '\n'
  return { content, encoding, newline, contentHash: hashText(content) }
}

// 用原编码写出文本，并按实际编码字节数检查大小。
export function encodeText(content: string, encoding: TextFile['encoding']): Buffer {
  if (/[\0\uD800-\uDFFF]/u.test(content)) {
    throw new AppError(
      'BINARY_FILE_UNSUPPORTED',
      '写入内容包含空字节或无效 Unicode 字符',
    )
  }
  const utf16 = encoding === 'utf16le' || encoding === 'utf16be'
  const marker =
    encoding === 'utf16le'
      ? [0xff, 0xfe]
      : encoding === 'utf16be'
        ? [0xfe, 0xff]
        : encoding === 'utf8-bom'
          ? [0xef, 0xbb, 0xbf]
          : []
  if (
    Buffer.byteLength(content, utf16 ? 'utf16le' : 'utf8') + marker.length >
    MAX_FILE_BYTES
  ) {
    throw new AppError('FILE_TOO_LARGE', '编码后的文件超过 1 MiB')
  }
  const bytes = Buffer.from(content, utf16 ? 'utf16le' : 'utf8')
  if (encoding === 'utf16be') bytes.swap16()
  return Buffer.concat([Buffer.from(marker), bytes])
}
