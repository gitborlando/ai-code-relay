import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [
    react({
      jsxImportSource: '@emotion/react',
      babel: {
        plugins: [
          ['@babel/plugin-proposal-decorators', { version: '2023-11' }],
          '@emotion/babel-plugin',
        ],
      },
    }),
  ],
  server: {
    port: 3722,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3721', changeOrigin: true },
      '/local-agent': {
        target: process.env.LOCAL_AGENT_URL || 'http://127.0.0.1:3721',
        changeOrigin: true,
        rewrite: (path) => path.slice('/local-agent'.length),
        configure: (proxy) =>
          proxy.on('proxyReq', (request) => {
            if (!request.getHeader('origin'))
              request.setHeader('origin', 'http://127.0.0.1:3722')
          }),
      },
    },
  },
})
