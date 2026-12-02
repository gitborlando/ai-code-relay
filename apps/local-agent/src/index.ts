import { serve } from '@hono/node-server'
import { createApp } from './app.js'

const origins = (process.env.LOCAL_AGENT_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
const app = await createApp({ origins })
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 3721 }, () =>
  console.log('Local agent listening on 127.0.0.1:3721'),
)
