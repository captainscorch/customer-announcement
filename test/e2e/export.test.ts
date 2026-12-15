import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ElementHandle, Page } from 'puppeteer-core'
import { afterAll, expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { FORMATS, FPS, LOOP_SECONDS } from '../../src/lib/types'
import { useBrowser } from './browser'

// The app as someone uses it: a new video from a sample logo, another style, one MP4. The longer walk through every
// format and the preview is `scripts/export-check.mjs`.
const browser = useBrowser({ width: 1600, height: 1000 })
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-export-'))
afterAll(() => fs.rmSync(downloads, { recursive: true, force: true }))

const hasFfprobe = (() => {
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

/** The first element matching `selector` whose text starts with `text`. */
async function byText(page: Page, selector: string, text: string): Promise<ElementHandle<Element>> {
  await page.waitForFunction((selector, text) => [...document.querySelectorAll(selector)].some((el) => el.textContent!.trim().startsWith(text)), {}, selector, text)
  const handle = await page.evaluateHandle((selector, text) => [...document.querySelectorAll(selector)].find((el) => el.textContent!.trim().startsWith(text))!, selector, text)
  return handle as ElementHandle<Element>
}

test('a new video from a sample logo, in another style, exports an 8 s MP4 of 240 frames', { timeout: 5 * 60_000 }, async () => {
  const page = await browser().newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const cdp = await browser().target().createCDPSession()
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await (await byText(page, '.ca-dashboard__bar .ca-solid', 'New video')).click()
  await page.waitForSelector('[role="dialog"] input')
  await page.keyboard.type('Google')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ca-editor')
  await (await byText(page, '.ca-menu-trigger', 'Use a sample logo')).click()
  await (await byText(page, '[role="menuitem"]', 'Google')).click()
  await page.waitForSelector('.engine-preview canvas')

  await (await byText(page, '.ca-style', 'Together')).click()
  await page.waitForFunction(() => document.querySelector('.ca-style[aria-checked="true"]')?.textContent!.trim() === 'Together')

  // Landscape only. The switches are in the order of FORMATS.
  const switches = () =>
    page.evaluateHandle(() => {
      const section = [...document.querySelectorAll('.ca-section')].find((s) => s.querySelector('.ca-section__title')?.textContent === 'Formats')
      return [...(section?.querySelectorAll<HTMLElement>('.ca-toggle') ?? [])]
    })
  const ticked = await (await switches()).evaluate((toggles) => toggles.map((el) => el.getAttribute('aria-checked') === 'true'))
  expect(ticked).toHaveLength(FORMATS.length)
  for (const [i, on] of ticked.entries()) if (on !== (FORMATS[i].id === 'landscape')) await (await switches()).evaluate((toggles, i) => toggles[i].click(), i)

  await page.click('.ca-sidebar__footer button[aria-label^="Export as —"]')
  await (await byText(page, '[role="menuitemradio"]', 'MP4')).click()
  await (await byText(page, '.ca-sidebar__footer .ca-solid', 'Export')).click()
  await page.waitForFunction(() => /Exported 1 of 1/.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), { timeout: 4 * 60_000 })
  // The video's own button: "Download all" zips the video with its poster.
  await page.click('[role="dialog"] button[title^="Download "][title$=".mp4"]')

  const deadline = Date.now() + 30_000
  let video: string | undefined
  while (!video && Date.now() < deadline) {
    video = fs.readdirSync(downloads).find((file) => file.endsWith('.mp4'))
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  expect(video, 'the downloaded MP4').toBeDefined()
  expect(errors).toEqual([])
  // Without ffprobe the export is only checked to finish and download.
  if (!hasFfprobe) return

  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate:format=duration', '-of', 'json', path.join(downloads, video!)], {
      encoding: 'utf8',
    }),
  )
  expect(probe.streams[0]).toMatchObject({ width: 1920, height: 1080, r_frame_rate: `${FPS}/1`, nb_read_frames: String(LOOP_SECONDS * FPS) })
  expect(Number(probe.format.duration)).toBeCloseTo(LOOP_SECONDS, 1)
})
