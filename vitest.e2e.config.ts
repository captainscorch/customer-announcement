import { defineConfig } from 'vitest/config'
import { E2E_URL } from './test/e2e/env.ts'

export default defineConfig({
  test: {
    include: ['test/e2e/**/*.test.ts'],
    globalSetup: ['test/e2e/server.ts'],
    env: { ENGINE_URL: E2E_URL },
    // One Chrome at a time: each renders 1080p frames and takes a few cores.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 60_000,
    silent: 'passed-only',
  },
})
