import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
    // tldraw reads localStorage when it loads; Node 26 has one that warns unless it is given a file.
    execArgv: ['--no-experimental-webstorage'],
  },
})
