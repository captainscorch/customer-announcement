// Shared headless-Chrome launcher for the engine scripts. Needs `npm run dev`
// running (the harness is a dev-only page) and a local Chrome.
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

export const BASE = process.env.ENGINE_URL ?? 'http://localhost:5173'
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

export async function launch({ width = 1920, height = 1080 } = {}) {
  return puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    // Two checks at once need a profile each: Chrome locks the one it runs on.
    userDataDir: process.env.CHROME_PROFILE ?? path.join(process.env.TMPDIR ?? os.tmpdir(), 'chrome-engine-scripts'),
    defaultViewport: { width, height, deviceScaleFactor: 1 },
    args: [`--window-size=${width},${height}`, '--hide-scrollbars', '--force-color-profile=srgb'],
  })
}

/** Open the harness for one logo and format and wait until its first frame is rendered. */
export async function openHarness(browser, query) {
  const page = await browser.newPage()
  page.on('console', (message) => {
    const text = message.text()
    if (!text.includes('[vite]') && !text.includes('React DevTools')) console.log('  [page]', text.slice(0, 300))
  })
  page.on('pageerror', (error) => console.log('  [pageerror]', error.message))
  await page.goto(`${BASE}/harness.html?${new URLSearchParams(query)}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', { timeout: 60_000 })
  return page
}
