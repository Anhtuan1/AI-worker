import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  resolve: {
    alias: {
      '@ai-worker/shared': resolve(__dirname, 'packages/shared/src/index.ts'),
      '@ai-worker/mcp-server': resolve(__dirname, 'packages/mcp-server/src/index.ts'),
      '@ai-worker/agent-runtime': resolve(__dirname, 'packages/agent-runtime/src/index.ts'),
      '@ai-worker/pipeline-engine': resolve(__dirname, 'packages/pipeline-engine/src/index.ts'),
      '@ai-worker/dashboard-server': resolve(__dirname, 'packages/dashboard-server/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'dashboard/src/**/*.test.ts'],
  },
})
