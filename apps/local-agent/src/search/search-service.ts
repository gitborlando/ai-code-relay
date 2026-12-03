import {
  AppError,
  type SearchTextRequest,
  type SearchTextResponse,
  SearchTextResponseSchema,
} from '@code/contracts'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import ignore from 'ignore'
import { decodeText, MAX_FILE_BYTES } from '../fs/codec.js'
import { readBytes } from '../fs/file-service.js'
import { checkAbort } from '../fs/write-queue.js'
import { runTool } from '../process-tools.js'
import { PathGuard, isBlockedPath } from '../security/path-guard.js'

// 描述一层从根目录继承的忽略规则。
type IgnoreRule = { base: string; matcher: ReturnType<typeof ignore> }

// 允许搜索在有限字节数、候选数和匹配行数内完成。
const MAX_SEARCH_BYTES = 32 * MAX_FILE_BYTES
const MAX_CANDIDATES = 12_000

// 读取目录自己的忽略规则，跳过损坏、过大或不安全的规则文件。
async function addRules(
  guard: PathGuard,
  base: string,
  inherited: IgnoreRule[],
): Promise<IgnoreRule[]> {
  try {
    const { data } = await readBytes(
      guard,
      path.posix.join(base, '.gitignore'),
      MAX_FILE_BYTES,
    )
    return [...inherited, { base, matcher: ignore().add(decodeText(data).content) }]
  } catch (error) {
    if (!isSkippable(error)) throw error
    return inherited
  }
}

// 计算从父目录到当前目录的忽略规则及后续否定规则。
function ignored(
  relative: string,
  directory: boolean,
  rules: IgnoreRule[],
): boolean {
  let result = false
  for (const { base, matcher } of rules) {
    const scoped = path.posix.relative(base, relative)
    if (!scoped) continue
    const match = matcher.test(scoped + (directory ? '/' : ''))
    if (match.ignored) result = true
    else if (match.unignored) result = false
  }
  return result
}

// 判断遍历和文本解码期间可直接跳过的路径。
function isSkippable(error: unknown): boolean {
  return (
    isBlockedPath(error) ||
    (AppError.isAppError(error) &&
      (error.code === 'FILE_TOO_LARGE' ||
        error.code === 'BINARY_FILE_UNSUPPORTED' ||
        error.code === 'FILE_CONFLICT'))
  )
}

// 在原生搜索不可用时，按目录继承规则遍历安全节点。
async function* nodeFiles(
  guard: PathGuard,
  start: string,
  rules: IgnoreRule[],
  signal?: AbortSignal,
): AsyncGenerator<string> {
  checkAbort(signal)
  const node = await guard.resolve(start)
  if (!node.stat?.isDirectory()) {
    yield start
    return
  }
  const active = await addRules(guard, start, rules)
  for (const entry of await readdir(node.absolute, { withFileTypes: true })) {
    // 禁止将文件系统返回的名称误读为另一条相对路径。
    if (
      entry.isSymbolicLink() ||
      /[\\/]/.test(entry.name) ||
      PathGuard.isSensitivePath(entry.name)
    )
      continue
    const child = path.posix.join(start, entry.name)
    if (ignored(child, entry.isDirectory(), active)) continue
    try {
      yield* nodeFiles(guard, child, active, signal)
    } catch (error) {
      if (!isSkippable(error)) throw error
    }
  }
}

// 计算显式搜索范围从其祖先继承的规则，同时检查祖先是否已被排除。
async function scopeRules(guard: PathGuard, start: string, directory: boolean) {
  let base = '.'
  let rules: IgnoreRule[] = []
  const segments = start === '.' ? [] : start.split('/')
  for (const [index, segment] of segments.entries()) {
    rules = await addRules(guard, base, rules)
    base = path.posix.join(base, segment)
    if (ignored(base, index < segments.length - 1 || directory, rules))
      return undefined
  }
  return rules
}

// 在线程隔离的固定脚本中匹配，超时即可终止正则运行。
const workerSource = String.raw`
  // 固定线程入口，仅把表达式作为数据使用。
  import { parentPort, workerData } from 'node:worker_threads'
  const { input, files } = workerData
  const special = '\\^$.*+?()[]{}|'
  const literal = Array.from(input.query, (character) =>
    special.includes(character) ? '\\' + character : character).join('')
  const matcher = new RegExp(input.isRegex ? input.query : literal, input.caseSensitive ? 'u' : 'iu')

  // 每个匹配行最多返回一次，偏移以返回文本的 UTF-16 下标表示。
  function search() {
    const results = []
    const limit = input.maxResults ?? 200
    for (const file of files) {
      const lines = file.content.matchAll(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g)
      let number = 0
      for (const [raw] of lines) {
        number++
        const line = raw.replace(/(?:\r\n|\r|\n)$/, '')
        const match = matcher.exec(line)
        if (!match) continue
        if (results.length === limit) return { results, truncated: true }
        const from = Math.max(0, match.index - 256)
        const text = line.slice(from, Math.max(from + 1024, match.index + Math.min(match[0].length, 1024)))
        results.push({ path: file.path, line: number, text,
          matchStart: match.index - from, matchEnd: Math.min(text.length, match.index - from + match[0].length) })
      }
    }
    return { results, truncated: false }
  }
  parentPort.postMessage(search())
`

// 验证查询并按同一匹配语义处理所有引擎收集的文本。
async function matchFiles(
  input: SearchTextRequest,
  files: Array<{ path: string; content: string }>,
  signal?: AbortSignal,
): Promise<Pick<SearchTextResponse, 'results' | 'truncated'>> {
  checkAbort(signal)
  return new Promise((resolve, reject) => {
    // 通过固定的 ESM 源码地址启动，不继承启动器的模块加载参数。
    const worker = new Worker(
      new URL('data:text/javascript,' + encodeURIComponent(workerSource)),
      { execArgv: [], workerData: { input, files } },
    )
    // 将事件及超时收敛到一次清理，取消时不等待线程完成。
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      void worker.terminate()
    }
    // 请求中断时停止搜索并返回标准错误。
    const abort = () => {
      finish()
      reject(new AppError('ABORTED', '搜索已取消'))
    }
    const timer = setTimeout(() => {
      finish()
      reject(
        new AppError(
          'VALIDATION_ERROR',
          '搜索表达式执行超时，请缩小搜索范围或简化表达式',
        ),
      )
    }, 2_000)
    signal?.addEventListener('abort', abort, { once: true })
    worker.once('message', (output: unknown) => {
      finish()
      const result = searchOutput.safeParse(output)
      if (result.success) resolve(result.data)
      else reject(new AppError('INTERNAL_ERROR', '搜索线程返回了无效结果'))
    })
    worker.once('error', (error: Error) => {
      finish()
      reject(error)
    })
  })
}

// 验证隔离线程返回的共享响应字段。
const searchOutput = SearchTextResponseSchema.omit({ engine: true })

// 从原生命令获取遵循 Git 忽略规则的候选路径。
async function nativeCandidates(
  commands: { rg?: string; git?: string },
  guard: PathGuard,
  scope: string,
  signal?: AbortSignal,
): Promise<{ files: string[]; engine: SearchTextResponse['engine'] } | undefined> {
  const argument = './' + scope
  if (commands.rg) {
    try {
      const result = await runTool(
        commands.rg,
        [
          '--no-config',
          '--files',
          '--hidden',
          '--path-separator',
          '/',
          '-0',
          '--',
          argument,
        ],
        { cwd: guard.root, signal, accept: [1] },
      )
      return {
        files: result.toString('utf8').split('\0').filter(Boolean),
        engine: 'rg',
      }
    } catch {
      checkAbort(signal)
    }
  }
  if (commands.git) {
    try {
      // 以空字面量匹配任意非空文本，统一交由线程处理编码、正则和行号。
      const result = await runTool(
        commands.git,
        [
          '--literal-pathspecs',
          '-c',
          'core.fsmonitor=false',
          'grep',
          '--no-index',
          '--exclude-standard',
          '-a',
          '-l',
          '-z',
          '-F',
          '-e',
          '',
          '--',
          argument,
        ],
        { cwd: guard.root, signal, accept: [1] },
      )
      return {
        files: result.toString('utf8').split('\0').filter(Boolean),
        engine: 'git-grep',
      }
    } catch {
      checkAbort(signal)
    }
  }
}

// 依次使用原生候选引擎与 Node 回退，并在读取前重新检查每条路径。
export async function searchText(
  commands: { rg?: string; git?: string },
  guard: PathGuard,
  input: SearchTextRequest,
  signal?: AbortSignal,
): Promise<SearchTextResponse> {
  if (input.query.length > 1000 || /[\0\r\n]/.test(input.query)) {
    throw new AppError('VALIDATION_ERROR', '搜索查询必须是最多 1000 字符的单行文本')
  }
  if (input.isRegex) {
    // 仅编译表达式做语法检查，所有匹配都在可终止的线程中运行。
    try {
      new RegExp(input.query, input.caseSensitive ? 'u' : 'iu')
    } catch {
      throw new AppError('VALIDATION_ERROR', '搜索正则表达式无效')
    }
  }
  const scope = await guard.resolve(input.relativePath)
  const rules = await scopeRules(
    guard,
    scope.relative,
    Boolean(scope.stat?.isDirectory()),
  )
  if (!rules) return { results: [], truncated: false, engine: 'node' }
  const native = await nativeCandidates(commands, guard, scope.relative, signal)
  const files: Array<{ path: string; content: string }> = []
  let scanned = 0
  let totalBytes = 0
  let truncated = false
  for await (const candidate of native?.files ??
    nodeFiles(guard, scope.relative, rules, signal)) {
    checkAbort(signal)
    // Windows 候选路径统一使用斜杠，其他系统跳过名称中含反斜杠的文件。
    const relative = (
      process.platform === 'win32' ? candidate.replaceAll('\\', '/') : candidate
    ).replace(/^(?:\.\/)+/, '')
    if (
      relative.includes('\\') ||
      relative.includes('\ufffd') ||
      PathGuard.isSensitivePath(relative)
    )
      continue
    if (
      scope.relative !== '.' &&
      relative !== scope.relative &&
      !relative.startsWith(scope.relative + '/')
    )
      continue
    if (++scanned > MAX_CANDIDATES || totalBytes >= MAX_SEARCH_BYTES) {
      truncated = true
      break
    }
    try {
      const node = await guard.resolve(relative)
      if (!node.stat?.isFile()) continue
      const { data } = await readBytes(guard, relative, MAX_FILE_BYTES)
      if (totalBytes + data.length > MAX_SEARCH_BYTES) {
        truncated = true
        break
      }
      totalBytes += data.length
      files.push({ path: relative, content: decodeText(data).content })
    } catch (error) {
      if (!isSkippable(error)) throw error
    }
  }
  if (!files.length)
    return { results: [], truncated, engine: native?.engine ?? 'node' }
  const matched = await matchFiles(input, files, signal)
  return {
    ...matched,
    truncated: truncated || matched.truncated,
    engine: native?.engine ?? 'node',
  }
}
