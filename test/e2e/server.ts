import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { E2E_PORT } from './env'

/**
 * Vitest's global setup: one Vite dev server for every end-to-end test, since the harness is a dev-only page. It
 * runs on a port of its own, so a dev server on the usual one can stay up, and without Vite's lock for the same
 * reason.
 */
export default async function startServer() {
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(E2E_PORT), '--strictPort', '--bypass-lock'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  vite.stdout.on('data', (chunk) => (output += chunk))
  vite.stderr.on('data', (chunk) => (output += chunk))
  const exited = once(vite, 'exit').then(([code]) => {
    throw new Error(`Vite exited with ${code} before it was ready:\n${output}`)
  })

  // Ready when Vite says it listens on the port: a server another session left on it answers too, but this one exits.
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Vite did not start within 30 s:\n${output}`)), 30_000)
    const check = () => {
      // Vite colours the port where the terminal allows it: strip its ANSI escapes before reading it.
      // oxlint-disable-next-line no-control-regex -- the escape character is what is being matched
      if (!output.replace(/\x1b\[[\d;]*m/g, '').includes(`localhost:${E2E_PORT}/`)) return
      clearTimeout(timer)
      vite.stdout.off('data', check)
      resolve()
    }
    vite.stdout.on('data', check)
  })
  try {
    await Promise.race([ready, exited])
  } catch (error) {
    vite.kill()
    throw error
  }
  exited.catch(() => {})

  return async () => {
    if (vite.exitCode !== null) return
    vite.kill()
    await once(vite, 'exit')
  }
}
