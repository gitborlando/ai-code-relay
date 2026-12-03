import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { checkAbort } from './fs/write-queue.js'

// 执行固定参数的子进程，保留退出码与二进制输出。
const exec = promisify(execFile)

// 在可信启动环境中定位绝对可执行文件，避免从工作区搜索程序。
export async function detectTool(name: 'rg' | 'git'): Promise<string | undefined> {
  const filename = process.platform === 'win32' ? name + '.exe' : name
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    const absolute = folder.replace(/^"|"$/g, '')
    if (!path.isAbsolute(absolute)) continue
    const candidate = path.join(absolute, filename)
    try {
      await access(candidate, constants.X_OK)
      await runTool(candidate, ['--version'])
      return candidate
    } catch {
      // 当前目录中的程序不可用时继续检查其他路径项。
    }
  }
}

// 隔离会改写 Git 目标、启用外部程序或改变搜索配置的环境变量。
export const toolEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(?:GIT_|RIPGREP_CONFIG_PATH$)/i.test(key),
  ),
)

// 执行有时限且无 shell 的命令，对预期的非零码保留标准输出。
export async function runTool(
  program: string,
  args: string[],
  options: {
    cwd?: string
    signal?: AbortSignal
    env?: NodeJS.ProcessEnv
    maxBuffer?: number
    accept?: number[]
  } = {},
): Promise<Buffer> {
  const { accept = [], maxBuffer = 8 * 1024 * 1024, ...execution } = options
  checkAbort(options.signal)
  try {
    const { stdout } = await exec(program, args, {
      env: toolEnv,
      ...execution,
      timeout: 8_000,
      maxBuffer,
      encoding: 'buffer',
      windowsHide: true,
    })
    return stdout
  } catch (error) {
    checkAbort(options.signal)
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'number' &&
      accept.includes(error.code) &&
      'stdout' in error &&
      Buffer.isBuffer(error.stdout)
    )
      return error.stdout
    throw error
  }
}

// 将有限的机器生成数据送入 Git 标准输入，避免命令行长度限制。
export async function runInput(
  program: string,
  args: string[],
  input: Buffer,
  options: { cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal },
): Promise<void> {
  checkAbort(options.signal)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, {
      ...options,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    })
    const timer = setTimeout(() => child.kill(), 8_000)
    child.once('error', reject)
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('Git 写入快照索引失败'))
    })
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}
