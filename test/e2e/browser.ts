import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll } from 'vitest'
import { launch } from '../../scripts/browser.mjs'

type Browser = Awaited<ReturnType<typeof launch>>

/**
 * One headless Chrome for the tests of a file, on a profile of its own: Chrome locks the profile it runs on, and a
 * dev session's check scripts may be using the default one.
 */
export function useBrowser(size?: { width: number; height: number }): () => Browser {
  let browser: Browser | undefined
  let profile = ''
  beforeAll(async () => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-chrome-'))
    process.env.CHROME_PROFILE = profile
    browser = await launch(size)
  })
  afterAll(async () => {
    await browser?.close()
    if (profile) fs.rmSync(profile, { recursive: true, force: true })
  })
  return () => {
    if (!browser) throw new Error('The browser is not running yet.')
    return browser
  }
}
