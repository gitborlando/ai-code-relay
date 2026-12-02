import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

// 同时启动本机代理与 EdgeOne 本地开发服务。
const commands = [
  { command: 'pnpm', args: ['dev:agent'], cwd: process.cwd() },
  { command: 'edgeone', args: ['pages', 'dev'], cwd: resolve('apps/web') },
]
const children = commands.map(({ command, args, cwd }) =>
  spawn(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }),
)

// 任一进程退出或启动失败时，关闭另一个进程。
let closing = false
const stop = (code: number) => {
  if (closing) return

  closing = true
  for (const child of children) child.kill()
  process.exitCode = code
}
for (const child of children) {
  child.on('error', (error) => {
    console.error('启动失败，请确认已安装 EdgeOne CLI：', error.message)
    stop(1)
  })
  child.on('exit', (code) => stop(code ?? 1))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
