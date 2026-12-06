import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// dev 模式下 /api 代理到 Fastify（默认 3001 端口，可用 VITE_API_TARGET 覆盖）
export default defineConfig({
  plugins: [react()],
  test: {
    // 纯 Node DOM 环境，无外网、无浏览器二进制（spec 5.2.1 网络隔离约束）
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    // 用例默认走 API 数据层，由 fetch 桩承接；双模式契约用例内自行 stubEnv 切换
    env: { VITE_USE_API: '1' },
  },
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET ?? 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
})
