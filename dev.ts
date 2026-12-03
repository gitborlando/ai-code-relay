import { spawn } from 'node:child_process'

// 从仓库根目录并发启动本机代理和 Vite。
const children = ['dev:agent', 'dev:web'].map((script) =>
  spawn('pnpm', [script], { stdio: 'inherit', shell: process.platform === 'win32' }),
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
    console.error('开发服务启动失败：', error.message)
    stop(1)
  })
  child.on('exit', (code) => stop(code ?? 1))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
