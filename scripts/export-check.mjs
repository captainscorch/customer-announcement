// Drives the real app in headless Chrome: creates a video, picks a sample logo,
// ticks the formats and exports. The downloads land in <out-dir>.
//
//   node scripts/export-check.mjs <out-dir> [--logo=Google] [--formats=square,vertical,landscape]
//
// Check the files with:
//   ffprobe -v error -show_entries stream=width,height,r_frame_rate,nb_frames,duration <file>
import fs from 'node:fs'
import path from 'node:path'
import { BASE, launch } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'export-check')
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const logo = option('logo', 'Google')
const formats = option('formats', 'square,vertical,landscape').split(',')
// The order of FORMATS in src/lib/types.ts, which is the order of the switches.
const FORMAT_IDS = ['square', 'portrait', 'vertical', 'landscape', 'landscape-hd', 'link', 'classic']
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const exported = () => fs.readdirSync(outDir).filter((f) => f.endsWith('.mp4') || f.endsWith('-poster.png'))

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch({ width: 1600, height: 1000 })
try {
  const page = await browser.newPage()
  page.on('pageerror', (error) => console.log('  [pageerror]', error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' || message.text().includes('[engine]')) {
      console.log('  [page]', message.text().slice(0, 300))
    }
  })
  const cdp = await browser.target().createCDPSession()
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: outDir })

  const clickText = async (selector, text) => {
    const handle = await page.evaluateHandle(
      (selector, text) => [...document.querySelectorAll(selector)].find((el) => el.textContent.trim().startsWith(text)),
      selector,
      text,
    )
    if (!handle.asElement()) throw new Error(`Nothing matches ${selector} with "${text}"`)
    await handle.asElement().click()
  }

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.ca-dashboard')
  await clickText('.ca-dashboard__bar .ca-solid', 'New video')
  await page.waitForSelector('[role="dialog"] input')
  await page.keyboard.type('Export check')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ca-editor')
  await clickText('.ca-menu-trigger', 'Use a sample logo')
  await page.waitForSelector('[role="menuitem"]')
  await clickText('[role="menuitem"]', logo)
  await page.waitForSelector('.engine-preview canvas')

  const switches = () =>
    page.evaluateHandle(() => {
      const section = [...document.querySelectorAll('.ca-section')].find((s) => s.querySelector('.ca-section__title')?.textContent === 'Formats')
      return [...section.querySelectorAll('.ca-toggle')]
    })
  const setFormat = async (id, on) => {
    const toggle = await (await switches()).getProperty(String(FORMAT_IDS.indexOf(id)))
    const checked = await toggle.evaluate((el) => el.getAttribute('aria-checked') === 'true')
    if (checked !== on) await toggle.click()
    await wait(100)
  }
  const shownFormat = () =>
    page.$eval('[data-testid^="format-tab."][data-state="on"]', (el) => el.dataset.testid.replace('format-tab.', '')).catch(() => 'none')

  // A format that gets ticked has to become the previewed one, and unticking it falls back.
  const probe = FORMAT_IDS.find((id) => !formats.includes(id))
  await setFormat(probe, true)
  console.log(`ticked ${probe}: preview shows ${await shownFormat()}`)
  await setFormat(probe, false)
  console.log(`unticked ${probe}: preview shows ${await shownFormat()}`)

  for (const id of FORMAT_IDS) await setFormat(id, formats.includes(id))
  await wait(2500)
  await page.screenshot({ path: path.join(outDir, 'editor.png') })

  const started = Date.now()
  await clickText('.ca-sidebar__footer .ca-solid', 'Export')
  await page.waitForFunction(() => /Exported \d+ of \d+/.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), {
    timeout: 15 * 60_000,
  })
  console.log(`exported in ${Math.round((Date.now() - started) / 1000)} s`)
  await page.screenshot({ path: path.join(outDir, 'export-dialog.png') })

  await clickText('[role="dialog"] button', 'Download all')
  const deadline = Date.now() + 60_000
  while (exported().length < formats.length * 2 && Date.now() < deadline) await wait(500)
  await wait(1000)
  for (const file of exported().sort()) console.log(' ', file, fs.statSync(path.join(outDir, file)).size)
  if (exported().length < formats.length * 2) throw new Error('Not every file was downloaded.')
} finally {
  await browser.close()
}
