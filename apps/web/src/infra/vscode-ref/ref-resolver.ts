import {
  AppError,
  type LocalRoot,
  type ReadFileRequest,
  type ReadFileResponse,
} from '@code/contracts'

// 展开引用只依赖分段读取接口。
interface ReferenceReader {
  readFile(input: ReadFileRequest, signal?: AbortSignal): Promise<ReadFileResponse>
}

// 统一理解编辑器复制的绝对引用及路径行列后缀。
const references =
  /(?:^|\n)[ \t]*File:[ \t]*([^\r\n]+)|((?:[A-Za-z]:[\\/])?[-\w./\\]+[/\\][-\w./\\]+):(\d+)(?::\d+)?/gm

// 把 Windows 分隔符统一成代理可识别的相对分隔符。
function normalize(path: string) {
  return path.replace(/\\/g, '/').replace(/\/$/, '')
}

// 绝对引用选最长的根，普通相对引用按绑定顺序尝试。
function candidates(path: string, roots: LocalRoot[]) {
  const normalized = normalize(path)
  if (!normalized || normalized.split('/').includes('..')) return []
  if (!/^(?:[A-Za-z]:\/|\/)/.test(normalized))
    return roots.map((root) => ({ root, relativePath: normalized }))
  return [...roots]
    .sort((first, second) => second.absolutePath.length - first.absolutePath.length)
    .flatMap((root) => {
      const base = normalize(root.absolutePath)
      const windows = /^[A-Za-z]:|^\/\//.test(base)
      const source = windows ? normalized.toLowerCase() : normalized
      const prefix = (windows ? base.toLowerCase() : base) + '/'
      return source.startsWith(prefix)
        ? [{ root, relativePath: normalized.slice(prefix.length) }]
        : []
    })
    .slice(0, 1)
}

// 把本机文件引用统一转换为带行号的上下文。
export class RefResolver {
  // 注入本机分段读取实现。
  constructor(private readonly reader: ReferenceReader) {}

  // 顺序展开识别出的引用，失败时保留用户输入并给出警告。
  async expand(
    text: string,
    workspaceId: string,
    roots: LocalRoot[],
    signal?: AbortSignal,
  ) {
    const warnings: string[] = []
    let output = ''
    let offset = 0
    for (const match of text.matchAll(references)) {
      if (signal?.aborted) throw new AppError('ABORTED', '引用展开已中止')
      const [raw, editor, plain, line] = match
      const index = match.index
      output += text.slice(offset, index)
      offset = index + raw.length
      const matchEditor = editor
        ?.trim()
        .match(/^(.*?)(?:\s+\(lines?\s+(\d+)(?:-(\d+))?\))?$/i)
      const path = matchEditor?.[1] ?? plain ?? ''
      const from = matchEditor?.[2] ?? line
      const to = matchEditor?.[3] ?? from
      const startLine = from ? Number(from) : undefined
      const endLine = to ? Number(to) : undefined
      try {
        const found = candidates(path, roots)
        if (!found.length)
          throw new AppError('PATH_OUTSIDE_ROOT', '引用不在已绑定的目录')
        if (
          startLine !== undefined &&
          (!Number.isSafeInteger(startLine) ||
            startLine < 1 ||
            !Number.isSafeInteger(endLine) ||
            (endLine ?? 0) < startLine)
        )
          throw new AppError('VALIDATION_ERROR', '引用行号无效')
        let resolved: string | undefined
        for (const { root, relativePath } of found) {
          try {
            const result = await this.reader.readFile(
              { workspaceId, rootId: root.id, relativePath, startLine, endLine },
              signal,
            )
            if (result.startLine === 0 && startLine !== undefined)
              throw new AppError('VALIDATION_ERROR', '引用超出文件行数')
            const body = result.content
              .split(/\r\n|\r|\n/)
              .map((entry, row) => result.startLine + row + ': ' + entry)
              .join('\n')
            resolved =
              (raw.startsWith('\n') ? '\n' : '') +
              root.label +
              '/' +
              relativePath +
              '\n' +
              body
            break
          } catch (error) {
            if (!AppError.isAppError(error) || error.code !== 'NOT_FOUND')
              throw error
          }
        }
        if (resolved === undefined) throw new AppError('NOT_FOUND', '找不到引用文件')
        output += resolved
      } catch (error) {
        if (signal?.aborted) throw new AppError('ABORTED', '引用展开已中止')
        output += raw
        warnings.push(
          path +
            '：' +
            (AppError.isAppError(error) ? error.message : '文件引用读取失败'),
        )
      }
    }
    return {
      text: output + text.slice(offset),
      warning: [...new Set(warnings)].join('；'),
    }
  }
}
