import { serve } from '@hono/node-server'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { systemCode } from './security/path-guard.js'
import { configDirectory, migrateConfigDirectory } from './workspace/root-store.js'

// 子包启动命令也从仓库根目录读取环境变量。
try {
  process.loadEnvFile?.(fileURLToPath(new URL('../../../.env', import.meta.url)))
} catch (error) {
  if (systemCode(error) !== 'ENOENT') throw error
}

// 先迁移本机配置，再初始化鉴权与目录绑定。
await migrateConfigDirectory()
const app = await createApp()

// 只监听回环接口，打印配对提示而不将令牌写入日志。
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3721 }, () => {
  console.log('本机代理正在监听 http://127.0.0.1:3721')
  console.log(
    process.env.LOCAL_AGENT_TOKEN
      ? '配对使用 LOCAL_AGENT_TOKEN 中配置的令牌'
      : '令牌文件：' + path.join(configDirectory, 'agent-token'),
  )
})
