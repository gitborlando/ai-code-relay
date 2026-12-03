import {
  AppError,
  type GitCheckpointRequest,
  type GitCheckpointResponse,
  type GitDiffRequest,
  type GitDiffResponse,
  type GitRestoreRequest,
  type GitRestoreResponse,
} from '@code/contracts'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { atomicWrite, readBytes, sameSnapshot } from '../fs/file-service.js'
import { checkAbort } from '../fs/write-queue.js'
import { runTool, toolEnv } from '../process-tools.js'
import { PathGuard, isBlockedPath, samePath } from '../security/path-guard.js'

// 保存已解析的 Git 工作树边界和基线信息。
type Repository = { top: string; head: string; prefix: string }

// 缓存检查点的原始文件数据和权限，不执行检出过滤器。
type SavedFile = { name: string; data: Buffer; mode: number }

// 记录检查点所属位置及恢复时需要保留的不可访问节点。
type Checkpoint = {
  repository: Repository
  root: string
  files: Map<string, SavedFile>
  blocked: Set<string>
}

// 描述工作树候选及其 HEAD 中的普通 blob。
type Candidate = { name: string; oid?: string; mode?: string; untracked: boolean }

// 针对已注册仓库关闭外部配置、替换对象和可选锁。
export const gitEnv = {
  ...toolEnv,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ATTR_NOSYSTEM: '1',
}

// 给快照和补丁计算设置字节及条目上限。
const snapshotBytes = 64 * 1024 * 1024
const snapshotFileBytes = 8 * 1024 * 1024
const maxSnapshotFiles = 12_000
const maxCheckpoints = 3

// 校验通过 Git 读取的对象标识，避免将路径或选项交给对象命令。
const oidPattern = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

// 测试路径是否位于根目录下的明确范围内。
function within(name: string, scope: string): boolean {
  if (process.platform === 'win32') {
    name = name.toLowerCase()
    scope = scope.toLowerCase()
  }
  return scope === '.' || name === scope || name.startsWith(scope + '/')
}

// 以当前系统的路径规则索引文件，防止大小写别名重复恢复。
function fileKey(name: string): string {
  return process.platform === 'win32' ? name.toLowerCase() : name
}

// 按 UTF-8 字节预算裁剪补丁并避免返回半个 Unicode 字符。
function trimPatch(text: string, budget: number): string {
  if (Buffer.byteLength(text) <= budget) return text
  const prefix = Buffer.from(text).subarray(0, budget)
  return new TextDecoder('utf-8').decode(prefix, { stream: true })
}

// 维护结构化 Git 差异及只针对绑定目录的检查点。
export class GitService {
  // 检查点引用由本次代理进程签发，且必须匹配工作区和根绑定。
  private readonly checkpoints = new Map<string, Checkpoint>()

  // 注入启动时探测到的可信 Git 可执行路径。
  constructor(private readonly binary?: string) {}

  // 在绑定仓库内调用固定 Git 子命令，不启用 shell 或仓库监控器。
  private command(
    cwd: string,
    args: string[],
    signal?: AbortSignal,
    options: { maxBuffer?: number; accept?: number[] } = {},
  ) {
    if (!this.binary) throw new AppError('GIT_REPO_REQUIRED', '本机没有可用的 Git')
    return runTool(
      this.binary,
      [
        '--literal-pathspecs',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd, signal, env: gitEnv, ...options },
    )
  }

  // 确认当前根目录处于有效工作树中，并获得用于限制作用域的前缀。
  private async repository(
    guard: PathGuard,
    signal?: AbortSignal,
  ): Promise<Repository> {
    await guard.resolve()
    try {
      const value = await this.command(
        guard.root,
        ['rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}'],
        signal,
      )
      const [top, head] = value
        .toString('utf8')
        .trimEnd()
        .split('\n')
        .map((line) => line.replace(/\r$/, ''))
      if (!top || !head || !oidPattern.test(head)) throw new Error('无有效基线')
      const canonical = await PathGuard.validateRoot(top)
      const prefix =
        path.relative(canonical, guard.root).split(path.sep).join('/') || '.'
      if (prefix !== '.') guard.relative(prefix)
      return { top: canonical, head, prefix }
    } catch (error) {
      checkAbort(signal)
      if (AppError.isAppError(error)) throw error
      throw new AppError(
        'GIT_REPO_REQUIRED',
        '工作区必须位于具有 HEAD 的 Git 工作树内',
      )
    }
  }

  // 合并 HEAD、索引与未忽略的新文件清单，源路径始终保留 Git 拼写。
  private async candidates(
    repo: Repository,
    scope = '.',
    signal?: AbortSignal,
  ): Promise<Candidate[]> {
    const scoped = path.posix.join(repo.prefix, scope)
    const args = scoped === '.' ? [] : [scoped]
    const [tree, index, others] = await Promise.all([
      this.command(
        repo.top,
        ['ls-tree', '-rz', '--full-tree', repo.head, '--', ...args],
        signal,
      ),
      this.command(repo.top, ['ls-files', '-z', '--cached', '--', ...args], signal),
      this.command(
        repo.top,
        ['ls-files', '-z', '--others', '--exclude-standard', '--', ...args],
        signal,
      ),
    ])
    const files = new Map<string, Candidate>()
    // 仓库根前缀和命令参数双重限制 Git 结果，过滤非法 UTF-8 文件名。
    const localName = (name: string) => {
      if (
        !name ||
        !within(name, scoped) ||
        name.includes('\\') ||
        name.includes('\ufffd') ||
        name.endsWith('/')
      )
        return undefined
      return repo.prefix === '.' ? name : name.slice(repo.prefix.length + 1)
    }
    for (const record of tree.toString('utf8').split('\0')) {
      const tab = record.indexOf('\t')
      if (tab < 0) continue
      const match = /^(100644|100755) blob ([0-9a-f]+)$/.exec(record.slice(0, tab))
      const name = localName(record.slice(tab + 1))
      if (name && match?.[2] && oidPattern.test(match[2])) {
        files.set(fileKey(name), {
          name,
          mode: match[1],
          oid: match[2],
          untracked: false,
        })
      }
    }
    for (const [list, untracked] of [
      [index, false],
      [others, true],
    ] as const) {
      for (const entry of list.toString('utf8').split('\0')) {
        const name = localName(entry)
        if (name && !files.has(fileKey(name)))
          files.set(fileKey(name), { name, untracked })
      }
    }
    return [...files.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'))
  }

  // 在隐藏或链接路径上返回跳过状态，不对其读取内容或执行修改。
  private async guarded(guard: PathGuard, name: string) {
    if (PathGuard.isSensitivePath(name)) return undefined
    try {
      return await guard.resolve(name, { missing: true })
    } catch (error) {
      if (!isBlockedPath(error)) throw error
    }
  }

  // 对每个安全文件生成相对 HEAD 的补丁，以独立字节预算汇总。
  async diff(
    guard: PathGuard,
    input: GitDiffRequest,
    signal?: AbortSignal,
  ): Promise<GitDiffResponse> {
    const scope = await guard.resolve(input.relativePath, { missing: true })
    const repo = await this.repository(guard, signal)
    const candidates = await this.candidates(repo, scope.relative, signal)
    const files: GitDiffResponse['files'] = []
    const summary = { filesChanged: 0, insertions: 0, deletions: 0 }
    const maxFile = Math.min(input.maxFileBytes ?? 64_000, 1_048_576)
    let remaining = Math.min(input.maxTotalBytes ?? 256_000, 4_194_304)
    const temp = await mkdtemp(path.join(tmpdir(), 'code-diff-'))
    try {
      for (const candidate of candidates) {
        checkAbort(signal)
        const { name, oid, mode } = candidate
        const node = await this.guarded(guard, name)
        if (!node || node.stat?.isDirectory() || (!node.stat && !oid)) continue
        const status = !oid ? 'added' : !node.stat ? 'deleted' : 'modified'
        let before: Buffer | undefined
        let after: Buffer | undefined
        let truncated = false
        let patch = ''
        let insertions = 0
        let deletions = 0
        // 比较原始 blob 和安全读取的工作树字节，隔离所有仓库过滤器。
        try {
          if (oid)
            before = await this.command(
              repo.top,
              ['cat-file', 'blob', oid],
              signal,
              { maxBuffer: snapshotFileBytes },
            )
          if (node.stat)
            after = (await readBytes(guard, name, snapshotFileBytes)).data
        } catch (error) {
          if (
            !(AppError.isAppError(error) && error.code === 'FILE_TOO_LARGE') &&
            !(
              typeof error === 'object' &&
              error &&
              'code' in error &&
              error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
            )
          )
            throw error
          truncated = true
        }
        const modeChanged =
          process.platform !== 'win32' &&
          node.stat &&
          mode &&
          (mode === '100755') !== Boolean(node.stat.mode & 0o100)
        if (!truncated && before && after && before.equals(after) && !modeChanged)
          continue
        if (!truncated) {
          // Git for Windows 同样要求使用 Git 的空设备路径。
          const left = before ? 'old' : '/dev/null'
          const right = after ? 'new' : '/dev/null'
          if (before) await writeFile(path.join(temp, left), before)
          if (after) await writeFile(path.join(temp, right), after)
          const diffArgs = [
            'diff',
            '--no-index',
            '--no-ext-diff',
            '--no-textconv',
            '--no-color',
          ]
          const counts = await this.command(
            temp,
            [...diffArgs, '--numstat', '-z', '--', left, right],
            signal,
            { accept: [1] },
          )
          const [added, deleted] = counts.toString('utf8').split('\t', 2)
          insertions = Number(added) || 0
          deletions = Number(deleted) || 0
          const noisy =
            /^(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/i.test(
              path.posix.basename(name),
            ) || /\.min\.js$/i.test(name)
          if (noisy || remaining === 0) truncated = true
          else {
            try {
              const raw = await this.command(
                temp,
                [...diffArgs, '--', left, right],
                signal,
                { accept: [1], maxBuffer: snapshotFileBytes * 3 },
              )
              // 仅替换补丁头中的临时文件名，避免影响真实文件内容。
              const text = raw
                .toString('utf8')
                .replace(
                  /^diff --git .*$/m,
                  () => 'diff --git a/' + name + ' b/' + name,
                )
                .replace(/^--- a\/old$/m, () => '--- a/' + name)
                .replace(/^\+\+\+ b\/new$/m, () => '+++ b/' + name)
              patch = trimPatch(text, Math.min(maxFile, remaining))
              truncated = Buffer.byteLength(patch) < Buffer.byteLength(text)
              remaining -= Buffer.byteLength(patch)
            } catch (error) {
              if (!(
                typeof error === 'object' &&
                error &&
                'code' in error &&
                error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
              ))
                throw error
              truncated = true
            }
          }
        }
        summary.insertions += insertions
        summary.deletions += deletions
        files.push({ path: name, status, patch, truncated })
      }
      summary.filesChanged = files.length
      return { summary, files, truncated: files.some((file) => file.truncated) }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }

  // 返回引用的工作区和根目录作用域键。
  private key(input: GitCheckpointRequest, ref: string) {
    return JSON.stringify([input.workspaceId, input.rootId, ref])
  }

  // 在调用者持有写队列期间保存根目录的原始文件快照。
  async checkpoint(
    guard: PathGuard,
    input: GitCheckpointRequest,
    signal?: AbortSignal,
  ): Promise<GitCheckpointResponse> {
    const repository = await this.repository(guard, signal)
    const candidates = await this.candidates(repository, '.', signal)
    if (candidates.length > maxSnapshotFiles)
      throw new AppError('TOOL_BUDGET_EXCEEDED', '检查点文件数超过上限')
    const saved: Checkpoint = {
      repository,
      root: guard.root,
      files: new Map(),
      blocked: new Set(),
    }
    let size = 0
    for (const { name } of candidates) {
      checkAbort(signal)
      const node = await this.guarded(guard, name)
      if (!node || node.stat?.isDirectory()) {
        saved.blocked.add(fileKey(name))
        continue
      }
      if (!node.stat) continue
      const { data, stat } = await readBytes(guard, name, snapshotFileBytes)
      size += data.byteLength
      if (size > snapshotBytes)
        throw new AppError('TOOL_BUDGET_EXCEEDED', '检查点快照超过大小上限')
      saved.files.set(fileKey(name), { name, data, mode: stat.mode & 0o777 })
    }
    checkAbort(signal)
    // 使用代理进程签发的独立引用标识内存快照。
    const ref = randomUUID()
    this.checkpoints.set(this.key(input, ref), saved)
    if (this.checkpoints.size > maxCheckpoints) {
      const first = this.checkpoints.keys().next().value
      if (first !== undefined) this.checkpoints.delete(first)
    }
    return { ref, createdAt: Date.now() }
  }

  // 使用属地快照修复工作树文件，不修改 Git 索引、分支、历史或 stash 栈。
  async restore(
    guard: PathGuard,
    input: GitRestoreRequest,
    signal?: AbortSignal,
  ): Promise<GitRestoreResponse> {
    const saved = this.checkpoints.get(this.key(input, input.ref))
    if (!saved || !samePath(saved.root, guard.root))
      throw new AppError('NOT_FOUND', '该工作区没有此检查点')
    const repo = await this.repository(guard, signal)
    if (
      !samePath(repo.top, saved.repository.top) ||
      repo.head !== saved.repository.head
    ) {
      throw new AppError('CONFLICT', '创建检查点后 Git 基线已变化')
    }
    const candidates = await this.candidates(repo, '.', signal)
    const names = new Map(candidates.map(({ name }) => [fileKey(name), name]))
    // 快照中的文件即使后来被忽略或从索引移除，也须纳入恢复计划。
    for (const [key, original] of saved.files)
      if (!names.has(key)) names.set(key, original.name)
    const plan = []
    for (const [key, name] of names) {
      checkAbort(signal)
      if (saved.blocked.has(key)) continue
      const original = saved.files.get(key)
      const node = await this.guarded(guard, name)
      if (!node || node.stat?.isDirectory()) {
        if (original)
          throw new AppError('FILE_CONFLICT', '恢复路径已变为不可访问的类型', {
            path: name,
          })
        continue
      }
      if (!node.stat && !original) continue
      const current = node.stat
        ? await readBytes(guard, name, snapshotFileBytes)
        : undefined
      if (
        current &&
        original &&
        current.data.equals(original.data) &&
        (current.stat.mode & 0o777) === original.mode
      )
        continue
      plan.push({ name, original, current })
    }
    checkAbort(signal)
    const restoredFiles: string[] = []
    // 写前重新检查每个文件的身份，避免覆盖准备完成后的外部修改。
    for (const { name, original, current } of plan) {
      if (original)
        await atomicWrite(
          guard,
          name,
          original.data,
          current?.stat,
          undefined,
          original.mode,
        )
      else {
        const node = await guard.resolve(name)
        if (!sameSnapshot(node.stat, current?.stat))
          throw new AppError('FILE_CONFLICT', '待删除的文件已发生变化', {
            path: name,
          })
        await unlink(node.absolute)
      }
      restoredFiles.push(name)
    }
    return { ok: true, restoredFiles }
  }
}
