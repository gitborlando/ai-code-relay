import {
  AppError,
  type EditFileRequest,
  type EditFileResponse,
  type ListDirResponse,
  type ReadFileRequest,
  type ReadFileResponse,
  type WriteFileRequest,
  type WriteFileResponse,
} from '@code/contracts'
import { randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { open, readdir, link, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PathGuard, isBlockedPath, systemCode } from '../security/path-guard.js'
import {
  decodeText,
  encodeText,
  MAX_FILE_BYTES,
  splitLines,
  withNewline,
} from './codec.js'
import { checkAbort } from './write-queue.js'

// 把路径解析、普通文件校验和打开后的身份校验组合在一起。
export async function readBytes(guard: PathGuard, relative: string, limit: number) {
  const node = await guard.resolve(relative)
  if (!node.stat?.isFile()) throw new AppError('VALIDATION_ERROR', '目标必须是文件')
  const handle = await open(
    node.absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    // 使用句柄打开后的身份及当前路径进行复核，限制读取长度。
    const stat = await handle.stat()
    const current = await guard.resolve(relative)
    if (
      !sameSnapshot(node.stat, stat) ||
      !sameSnapshot(current.stat, stat) ||
      stat.nlink !== 1
    ) {
      throw new AppError('FILE_CONFLICT', '文件在打开期间发生变化')
    }
    if (stat.size > limit)
      throw new AppError('FILE_TOO_LARGE', '文件超过读取大小上限')
    const buffer = Buffer.alloc(stat.size + 1)
    let count = 0
    while (count < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        count,
        buffer.length - count,
        count,
      )
      if (bytesRead === 0) break
      count += bytesRead
    }
    if (count !== stat.size || !sameSnapshot(stat, await handle.stat())) {
      throw new AppError('FILE_CONFLICT', '文件在读取期间发生变化')
    }
    return { ...node, stat, data: buffer.subarray(0, count) }
  } finally {
    await handle.close()
  }
}

// 比较修改前的节点快照，检测替换、编辑和删除。
export function sameSnapshot(left?: Stats, right?: Stats): boolean {
  return !left || !right
    ? left === right
    : left.dev === right.dev &&
        left.ino === right.ino &&
        left.size === right.size &&
        left.mtimeMs === right.mtimeMs &&
        left.ctimeMs === right.ctimeMs
}

// 文件系统不支持硬链接时，独占创建并清理失败的写入。
async function writeExclusive(
  guard: PathGuard,
  relative: string,
  data: Buffer,
  mode: number,
  signal?: AbortSignal,
) {
  const target = await guard.resolve(relative, { missing: true })
  if (target.stat) throw new AppError('FILE_CONFLICT', '文件在提交前发生变化')
  checkAbort(signal)
  const handle = await open(target.absolute, 'wx', mode)
  let created: Stats | undefined
  try {
    try {
      created = await handle.stat()
      await handle.writeFile(data, { signal })
    } finally {
      await handle.close()
    }
  } catch (error) {
    // 路径被替换时，保留其他进程写入的文件。
    const current = await guard
      .resolve(relative, { missing: true })
      .catch(() => undefined)
    if (
      created &&
      current?.stat?.dev === created.dev &&
      current.stat.ino === created.ino
    ) {
      await unlink(current.absolute).catch((cleanupError: unknown) => {
        if (systemCode(cleanupError) !== 'ENOENT') throw cleanupError
      })
    }
    throw error
  }
}

// 使用同目录临时文件提交，更新已有文件时原子替换，创建时原子拒绝覆盖。
export async function atomicWrite(
  guard: PathGuard,
  relative: string,
  data: Buffer,
  previous?: Stats,
  signal?: AbortSignal,
  mode?: number,
) {
  checkAbort(signal)
  const target = await guard.resolve(relative, { missing: true, parents: !previous })
  if (!sameSnapshot(previous, target.stat))
    throw new AppError('FILE_CONFLICT', '文件在提交前发生变化')
  const temporary = path.join(path.dirname(target.absolute), '.tmp-' + randomUUID())
  const fileMode = mode ?? (previous ? previous.mode & 0o777 : 0o666)
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: fileMode, signal })
    await guard.resolve(path.posix.dirname(target.relative))
    const current = await guard.resolve(relative, { missing: true })
    if (!sameSnapshot(previous, current.stat))
      throw new AppError('FILE_CONFLICT', '文件在提交前发生变化')
    checkAbort(signal)
    // 创建时使用无覆盖发布，防止外部进程在最后一次检查后创建同名文件。
    if (previous) {
      await rename(temporary, current.absolute)
      return
    }
    try {
      await link(temporary, current.absolute)
    } catch (error) {
      const code = systemCode(error)
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV') throw error
      await writeExclusive(guard, relative, data, fileMode, signal)
    }
  } catch (error) {
    checkAbort(signal)
    if (systemCode(error) === 'EEXIST' || systemCode(error) === 'ENOENT') {
      throw new AppError('FILE_CONFLICT', '文件在提交前发生变化')
    }
    throw error
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (systemCode(error) !== 'ENOENT') throw error
    })
  }
}

// 列出安全的普通目录及文件，并采用稳定的目录优先排序。
export async function listDir(
  guard: PathGuard,
  relative?: string,
): Promise<ListDirResponse> {
  const dir = await guard.resolve(relative)
  if (!dir.stat?.isDirectory())
    throw new AppError('VALIDATION_ERROR', '目标必须是目录')
  const entries: ListDirResponse['entries'] = []
  for (const entry of await readdir(dir.absolute, { withFileTypes: true })) {
    // 跳过遍历与复核之间消失或变得不安全的文件。
    if (
      entry.isSymbolicLink() ||
      PathGuard.isSensitivePath(entry.name) ||
      /[\\/]/.test(entry.name)
    )
      continue
    try {
      const child = await guard.resolve(path.posix.join(dir.relative, entry.name))
      if (child.stat?.isDirectory())
        entries.push({ name: entry.name, type: 'directory' })
      else if (child.stat?.isFile())
        entries.push({ name: entry.name, type: 'file', size: child.stat.size })
    } catch (error) {
      if (!isBlockedPath(error)) throw error
    }
  }
  entries.sort(
    (a, b) =>
      a.type.localeCompare(b.type, 'en') || a.name.localeCompare(b.name, 'en'),
  )
  return { path: dir.relative, entries }
}

// 返回指定闭区间内的行，以及完整文件的哈希和编码信息。
export async function readFile(
  guard: PathGuard,
  input: ReadFileRequest,
): Promise<ReadFileResponse> {
  const file = await readBytes(guard, input.relativePath, MAX_FILE_BYTES)
  const decoded = decodeText(file.data)
  const lines = splitLines(decoded.content)
  const start = input.startLine ?? 1
  const end = Math.min(input.endLine ?? lines.length, lines.length)
  const content = lines.slice(start - 1, end).join('')
  return {
    ...decoded,
    path: file.relative,
    content,
    totalLines: lines.length,
    startLine: start <= end ? start : 0,
    endLine: start <= end ? end : 0,
    truncated: lines.length > 0 && (start > 1 || end < lines.length),
  }
}

// 校验完整文件的最新哈希，避免覆盖调用方未读到的内容。
function assertHash(
  expectedHash: string | undefined,
  actualHash: string | undefined,
): void {
  if (expectedHash !== actualHash) {
    throw new AppError(
      'FILE_CONFLICT',
      '文件已在磁盘被修改，请重新读取最新内容后再编辑',
      { expectedHash: expectedHash ?? null, actualHash: actualHash ?? null },
    )
  }
}

// 串行队列中的精确替换，全部锚点验证完成后才提交结果。
export async function editFile(
  guard: PathGuard,
  input: EditFileRequest,
  signal?: AbortSignal,
): Promise<EditFileResponse> {
  const file = await readBytes(guard, input.relativePath, MAX_FILE_BYTES)
  const previous = decodeText(file.data)
  assertHash(input.expectedHash, previous.contentHash)
  let content = previous.content
  for (const [index, edit] of input.edits.entries()) {
    // 在应用上一步替换后的文本中查找唯一锚点，也计入重叠匹配。
    checkAbort(signal)
    const anchor = withNewline(edit.oldText, previous.newline)
    const start = content.indexOf(anchor)
    if (start < 0)
      throw new AppError('EDIT_ANCHOR_NOT_FOUND', '找不到编辑锚点', { index })
    if (content.indexOf(anchor, start + 1) >= 0) {
      throw new AppError(
        'EDIT_ANCHOR_AMBIGUOUS',
        '编辑锚点出现多次，请提供更长上下文',
        { index },
      )
    }
    const replacement = withNewline(edit.newText, previous.newline)
    content =
      content.slice(0, start) + replacement + content.slice(start + anchor.length)
    // 限制事务中间缓冲区，避免多个替换无限累积内存。
    if (content.length > MAX_FILE_BYTES * 2)
      throw new AppError('FILE_TOO_LARGE', '编辑内容超过缓冲区限制')
  }
  const data = encodeText(content, previous.encoding)
  await atomicWrite(guard, file.relative, data, file.stat, signal)
  return {
    path: file.relative,
    contentHash: decodeText(data).contentHash,
    appliedEdits: input.edits.length,
    ok: true,
  }
}

// 覆盖时校验哈希并拦截带省略标记的大幅缩写，新文件按 UTF-8 写入。
export async function writeTextFile(
  guard: PathGuard,
  input: WriteFileRequest,
  signal?: AbortSignal,
): Promise<WriteFileResponse> {
  const target = await guard.resolve(input.relativePath, { missing: true })
  const file = target.stat
    ? await readBytes(guard, target.relative, MAX_FILE_BYTES)
    : undefined
  const previous = file && decodeText(file.data)
  assertHash(input.expectedHash, previous?.contentHash)
  const oldLines = previous ? splitLines(previous.content).length : 0
  const omission =
    /(?:\/\/|\/\*|\*|#|<!--|--|;)[^\r\n]*(?:省略|略去|omitted|rest of (?:the )?(?:code|file)|\.\.\.|…)/i
  if (
    oldLines > 50 &&
    splitLines(input.content).length <= oldLines * 0.3 &&
    omission.test(input.content)
  ) {
    throw new AppError('OMISSION_DETECTED', '文件大幅缩短且包含省略注释')
  }
  const content = previous
    ? withNewline(input.content, previous.newline)
    : input.content
  const data = encodeText(content, previous?.encoding ?? 'utf8')
  await atomicWrite(guard, target.relative, data, file?.stat, signal)
  return {
    path: target.relative,
    contentHash: decodeText(data).contentHash,
    created: !file,
    ok: true,
  }
}
