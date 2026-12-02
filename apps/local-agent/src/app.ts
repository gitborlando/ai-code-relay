import { Hono } from 'hono'
import ignore from 'ignore'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const MAX_FILE = 1024 * 1024
const MAX_RESULTS = 200
type Encoding = 'utf8' | 'utf8-bom' | 'utf16le' | 'utf16be'
type TextFile = {
  content: string
  encoding: Encoding
  newline: '\r\n' | '\n' | '\r'
}
type Root = { id: string; label: string; absolutePath: string }
type Workspace = { id: string; roots: Root[] }
type Body = {
  workspaceId?: unknown
  rootId?: unknown
  relativePath?: unknown
  query?: unknown
  content?: unknown
}
type Options = { origins?: string[] }

// 屏蔽依赖目录、版本库和常见凭据，所有文件接口共用此规则。
const sensitive = (name: string): boolean =>
  name
    .split(/[\\/]/)
    .some(
      (part) =>
        /^(?:node_modules|\.git|\.env(?:\..*)?|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|credentials(?:\..*)?|secrets?(?:\..*)?)$/i.test(
          part,
        ) || /\.(?:pem|key|p12|pfx)$/i.test(part),
    )
const decode = (data: Buffer): TextFile => {
  let encoding: Encoding = 'utf8'
  let bytes: Uint8Array = data
  if (data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) {
    encoding = 'utf8-bom'
    bytes = data.subarray(3)
  } else if (data[0] === 0xff && data[1] === 0xfe) {
    encoding = 'utf16le'
    bytes = data.subarray(2)
  } else if (data[0] === 0xfe && data[1] === 0xff) {
    encoding = 'utf16be'
    bytes = data.subarray(2)
  }
  const content = new TextDecoder(
    encoding === 'utf16le'
      ? 'utf-16le'
      : encoding === 'utf16be'
        ? 'utf-16be'
        : 'utf-8',
    { fatal: true },
  ).decode(bytes)
  if (content.includes('\0')) throw new Error('不支持二进制文件')
  const newline = content.match(/\r\n|\n|\r/)?.[0]
  return {
    content,
    encoding,
    newline: newline === '\r\n' || newline === '\r' ? newline : '\n',
  }
}
const encode = (content: string, encoding: Encoding): Buffer => {
  if (encoding === 'utf8' || encoding === 'utf8-bom')
    return Buffer.concat([
      encoding === 'utf8-bom' ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0),
      Buffer.from(content),
    ])
  const bytes = Buffer.from(content, 'utf16le')
  if (encoding === 'utf16be') bytes.swap16()
  return Buffer.concat([
    Buffer.from(encoding === 'utf16le' ? [0xff, 0xfe] : [0xfe, 0xff]),
    bytes,
  ])
}
const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof error.code === 'string'
    ? error.code
    : undefined
const read = async (file: string): Promise<TextFile> => {
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > MAX_FILE)
    throw new Error('文件必须为不超过 1 MiB 的文本文件')
  return decode(await fs.readFile(file))
}

export const createApp = async ({ origins = [] }: Options = {}): Promise<Hono> => {
  const allowed = new Set(
    origins.map((origin) => {
      const url = new URL(origin)
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin)
        throw new Error(`来源无效: ${origin}`)
      return origin
    }),
  )
  const workspaces = new Map<string, Workspace>()
  const writes = new Map<string, Promise<void>>()

  // 同一工作区依次执行写入；失败也要释放队列，避免后续请求卡住。
  const serializeWrite = async <T>(
    workspaceId: string,
    action: () => Promise<T>,
  ): Promise<T> => {
    const previous = writes.get(workspaceId) ?? Promise.resolve()
    const current = previous.then(action, action)
    const tail = current.then(
      () => undefined,
      () => undefined,
    )
    writes.set(workspaceId, tail)
    try {
      return await current
    } finally {
      if (writes.get(workspaceId) === tail) writes.delete(workspaceId)
    }
  }

  const app = new Hono()
  // 只信任明确配置的域名，以及常见本机 Vite 来源；拒绝其他来源的实际请求和预检。
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin')
    if (origin) {
      let local = false
      try {
        const url = new URL(origin)
        local =
          url.origin === origin &&
          url.protocol === 'http:' &&
          (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
      } catch {
        /* 无效来源直接拒绝。 */
      }
      if (!local && !allowed.has(origin))
        return c.json({ error: '来源未获允许' }, 403)
      c.header('Access-Control-Allow-Origin', origin)
      c.header('Vary', 'Origin')
      c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
      c.header('Access-Control-Allow-Headers', 'Content-Type')
      c.header('Access-Control-Allow-Private-Network', 'true')
    }
    // 未携带 Origin 的请求不能配置或操作文件，避免网页表单绕过来源校验。
    if (!origin && c.req.path !== '/health')
      return c.json({ error: '缺少来源' }, 403)
    if (c.req.method === 'OPTIONS') return c.body(null, 204)
    await next()
  })
  app.onError((error, c) =>
    c.json({ error: error.message }, errorCode(error) === 'ENOENT' ? 404 : 400),
  )
  app.get('/health', (c) => c.json({ ok: true }))
  app.get('/roots', (c) => {
    const workspaceId = c.req.query('workspaceId')
    if (!workspaceId?.trim()) throw new Error('请提供 workspaceId')
    return c.json({ workspaceId, roots: workspaces.get(workspaceId)?.roots ?? [] })
  })
  app.put('/roots', async (c) => {
    const body: { workspaceId?: unknown; roots?: unknown } = await c.req.json()
    if (
      typeof body.workspaceId !== 'string' ||
      !body.workspaceId.trim() ||
      !Array.isArray(body.roots)
    )
      throw new Error('请提供 workspaceId 和 roots 数组')
    const roots: Root[] = []
    for (const value of body.roots) {
      if (
        typeof value !== 'object' ||
        value === null ||
        typeof value.id !== 'string' ||
        !value.id.trim() ||
        typeof value.label !== 'string' ||
        !value.label.trim() ||
        typeof value.absolutePath !== 'string' ||
        !path.isAbsolute(value.absolutePath) ||
        sensitive(value.absolutePath)
      )
        throw new Error('根目录需要 id、label 和 absolutePath')
      if (roots.some((item) => item.id === value.id))
        throw new Error('根目录 id 重复')
      const resolved = await fs.realpath(value.absolutePath)
      if (sensitive(resolved) || !(await fs.stat(resolved)).isDirectory())
        throw new Error('根目录无效')
      roots.push({ id: value.id, label: value.label, absolutePath: resolved })
    }
    const workspace = { id: body.workspaceId, roots }
    workspaces.set(body.workspaceId, workspace)
    return c.json({ workspaceId: workspace.id, roots: workspace.roots })
  })
  // 每次请求必须选定所属 workspace 和根目录，防止不同工作区混用路径。
  const context = (body: Body) => {
    if (typeof body.workspaceId !== 'string' || typeof body.rootId !== 'string')
      throw new Error('请提供 workspaceId 和 rootId')
    const base = workspaces
      .get(body.workspaceId)
      ?.roots.find((item) => item.id === body.rootId)?.absolutePath
    if (!base) throw new Error('工作区或根目录不存在')
    const relative = (file: string): string =>
      path.relative(base, file).split(path.sep).join('/') || '.'
    const resolve = async (
      input: unknown,
      missing = false,
      createParents = false,
    ): Promise<string> => {
      if (
        typeof input !== 'string' ||
        !input ||
        input.includes('\0') ||
        path.isAbsolute(input) ||
        path.win32.isAbsolute(input) ||
        input.split(/[\\/]/).includes('..') ||
        sensitive(input)
      )
        throw new Error('路径无效或受保护')
      const target = path.resolve(base, input)
      const rel = path.relative(base, target)
      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
        throw new Error('路径超出根目录')
      // 根目录以及每一级父目录都必须是实际目录，不能通过链接跳转。
      const rootStat = await fs.lstat(base)
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
        throw new Error('根目录无效或为符号链接')
      let current = base
      const parts = rel.split(path.sep).filter(Boolean)
      for (let i = 0; i < parts.length; i++) {
        current = path.join(current, parts[i]!)
        const parent = i < parts.length - 1
        let stat
        try {
          stat = await fs.lstat(current)
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') throw error
          if (parent && createParents) {
            // 单级创建后重新检查，避免把其他请求创建的链接当目录使用。
            try {
              await fs.mkdir(current)
            } catch (cause) {
              if (errorCode(cause) !== 'EEXIST') throw cause
            }
            stat = await fs.lstat(current)
          } else if (missing) {
            // 已删除的目录也属于 Git 差异；不存在的后续路径无需再检查。
            break
          } else throw error
        }
        if (stat.isSymbolicLink()) throw new Error('不允许符号链接')
        if (parent && !stat.isDirectory()) throw new Error('父路径必须是目录')
      }
      return target
    }
    return { base, relative, resolve }
  }
  app.post('/fs/list_dir', async (c) => {
    const body: Body = await c.req.json()
    const { resolve, relative } = context(body)
    const dir = await resolve(body.relativePath ?? '.')
    const entries = (await fs.readdir(dir, { withFileTypes: true }))
      .filter((e) => !e.isSymbolicLink() && !sensitive(e.name))
      .map((e) => ({
        name: e.name,
        type: e.isDirectory() ? 'directory' : e.isFile() ? 'file' : 'other',
      }))
    return c.json({ path: relative(dir), entries })
  })
  app.post('/fs/read_file', async (c) => {
    const body: Body = await c.req.json()
    const { resolve, relative } = context(body)
    const file = await resolve(body.relativePath)
    return c.json({ path: relative(file), ...(await read(file)) })
  })
  app.post('/fs/write_file', async (c) => {
    const body: Body = await c.req.json()
    if (
      typeof body.content !== 'string' ||
      body.content.includes('\0') ||
      Buffer.byteLength(body.content) > MAX_FILE
    )
      throw new Error('内容必须为不超过 1 MiB 的文本')
    if (typeof body.workspaceId !== 'string' || !body.workspaceId.trim())
      throw new Error('请提供 workspaceId')
    const content = body.content
    const result = await serializeWrite(body.workspaceId, async () => {
      const { resolve, relative } = context(body)
      const file = await resolve(body.relativePath, true, true)
      let previous: TextFile | undefined
      try {
        previous = await read(file)
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error
      }
      // 大文件骤缩并出现省略注释时拒绝覆盖，防止模型输出不完整代码。
      const lines = (text: string): number =>
        text ? text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length : 0
      const omission =
        /(?:\/\/|\/\*|\*|#|<!--|--|;)[^\r\n]*(?:省略|略去|omitted|rest of (?:the )?(?:code|file)|\.\.\.|…)/i
      if (
        previous &&
        lines(previous.content) > 50 &&
        lines(content) <= lines(previous.content) * 0.3 &&
        omission.test(content)
      )
        throw new Error('拒绝写入：文件大幅缩短且包含省略注释')
      const normalized = previous
        ? content.replace(/\r\n|\r|\n/g, previous.newline)
        : content
      const data = encode(normalized, previous?.encoding ?? 'utf8')
      if (data.length > MAX_FILE) throw new Error('编码后的文件超过 1 MiB')
      await resolve(body.relativePath, !previous)
      await fs.writeFile(file, data, { flag: previous ? 'w' : 'wx' })
      return { path: relative(file), ok: true }
    })
    return c.json(result)
  })
  app.post('/fs/search_text', async (c) => {
    const body: Body = await c.req.json()
    if (typeof body.query !== 'string' || !body.query || body.query.length > 1000)
      throw new Error('查询必须是 1 到 1000 字符')
    const query = body.query
    const { base, resolve, relative } = context(body)
    const start = await resolve(body.relativePath ?? '.')
    const results: Array<{ path: string; line: number; text: string }> = []
    let truncated = false
    type Rules = Array<{ dir: string; matcher: ReturnType<typeof ignore> }>
    // 规则按目录层级生效，后面的否定规则可以覆盖上层规则。
    const addRules = async (dir: string, rules: Rules): Promise<Rules> => {
      const file = path.join(dir, '.gitignore')
      try {
        const stat = await fs.lstat(file)
        if (stat.isSymbolicLink() || !stat.isFile()) return rules
        const text = (await read(await resolve(relative(file)))).content
        return [...rules, { dir, matcher: ignore().add(text) }]
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return rules
        throw error
      }
    }
    const ignored = (file: string, directory: boolean, rules: Rules): boolean => {
      let result = false
      for (const rule of rules) {
        const name =
          path.relative(rule.dir, file).split(path.sep).join('/') +
          (directory ? '/' : '')
        if (!name || name === '/') continue
        const match = rule.matcher.test(name)
        if (match.ignored) result = true
        else if (match.unignored) result = false
      }
      return result
    }
    let rules: Rules = []
    let ancestor = base
    const parts = path.relative(base, start).split(path.sep).filter(Boolean)
    for (const part of parts) {
      rules = await addRules(ancestor, rules)
      ancestor = path.join(ancestor, part)
      if (ignored(ancestor, true, rules)) return c.json({ results, truncated })
    }
    const walk = async (dir: string, inherited: Rules): Promise<void> => {
      const active = await addRules(dir, inherited)
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || sensitive(entry.name)) continue
        const file = path.join(dir, entry.name)
        if (ignored(file, entry.isDirectory(), active)) continue
        if (entry.isDirectory()) await walk(file, active)
        else if (entry.isFile()) {
          let text: string
          try {
            text = (await read(await resolve(relative(file)))).content
          } catch {
            continue
          }
          const lines = text.split(/\r\n|\r|\n/)
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i]!
            if (!line.includes(query)) continue
            if (results.length >= MAX_RESULTS) {
              truncated = true
              return
            }
            results.push({ path: relative(file), line: i + 1, text: line })
          }
        }
        if (truncated) return
      }
    }
    await walk(start, rules)
    return c.json({ results, truncated })
  })
  app.post('/fs/task-diff', async (c) => {
    const body: Body = await c.req.json()
    const { base, resolve, relative } = context(body)
    const scope = relative(await resolve(body.relativePath ?? '.'))
    const pathspec = scope === '.' ? '.' : `:(literal)${scope}`
    const options = {
      cwd: base,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8' as const,
    }
    const tracked = await exec(
      'git',
      ['diff', '--name-only', '-z', 'HEAD', '--', pathspec],
      options,
    )
    const untracked = await exec(
      'git',
      ['ls-files', '--others', '--exclude-standard', '-z', '--', pathspec],
      options,
    )
    const names = [
      ...new Set(`${tracked.stdout}${untracked.stdout}`.split('\0').filter(Boolean)),
    ]
    const fresh = new Set(untracked.stdout.split('\0').filter(Boolean))
    const patches: string[] = []
    for (const name of names) {
      if (sensitive(name)) continue
      try {
        await resolve(name, true)
      } catch {
        continue
      }
      if (fresh.has(name)) {
        try {
          patches.push(
            (
              await exec(
                'git',
                ['diff', '--no-index', '--', '/dev/null', name],
                options,
              )
            ).stdout,
          )
        } catch (error) {
          if (
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            error.code === 1 &&
            'stdout' in error &&
            typeof error.stdout === 'string'
          )
            patches.push(error.stdout)
          else throw error
        }
      } else
        patches.push(
          (await exec('git', ['diff', 'HEAD', '--', `:(literal)${name}`], options))
            .stdout,
        )
    }
    return c.json({ diff: patches.join('') })
  })
  return app
}
