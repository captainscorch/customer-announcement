// Drives the real app in headless Chrome: creates a video, picks a sample logo
// and a style, plays the live preview, ticks the formats and exports. The
// downloads land in <out-dir>: one zip named after the video, unpacked there for
// the check. Exits with 1 if the page logged an error.
//
//   node scripts/export-check.mjs <out-dir> [--logo=Google] [--style=Sketch] [--formats=landscape,portrait,square]
//                                 [--play=8] [--video=MP4|WebM] [--image=PNG|WebP]
//
// Check the files with:
//   ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,duration <file>
// A WebM does not store its frame count; count them with -count_frames and read nb_read_frames
// and format=duration.
import fs from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { BASE, launch } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'export-check')
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const logo = option('logo', 'Google')
const style = option('style', 'Sketch')
// One whole loop by default: most of a loop is the logo standing still.
const playSeconds = Number(option('play', '8'))
const formats = option('formats', 'landscape,portrait,square').split(',')
// The file type as the "Export as" menu names it.
const video = option('video', 'MP4')
const image = option('image', 'PNG')
// The order of FORMATS in src/lib/types.ts, which is the order of the switches.
const FORMAT_IDS = ['landscape', 'portrait', 'square', 'vertical', 'classic']
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const exported = () => fs.readdirSync(outDir).filter((f) => f.endsWith(`.${video.toLowerCase()}`) || f.endsWith(`-poster.${image.toLowerCase()}`))

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch({ width: 1600, height: 1000 })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.log('  [pageerror]', error.message)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' || message.text().includes('[engine]')) {
      errors.push(message.text())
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
  // The title names the card and the exported files. The customer's name in the video follows the logo.
  await page.keyboard.type(logo)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ca-editor')
  await clickText('.ca-menu-trigger', 'Use a sample logo')
  await page.waitForSelector('[role="menuitem"]')
  await clickText('[role="menuitem"]', logo)
  await page.waitForSelector('.engine-preview canvas')
  await clickText('.ca-style', style)
  await page.waitForFunction((style) => document.querySelector('.ca-style[aria-checked="true"]')?.textContent.trim() === style, {}, style)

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
  // The probe is a format that is neither asked for nor ticked already.
  const ticked = await (await switches()).evaluate((toggles) => toggles.map((el) => el.getAttribute('aria-checked') === 'true'))
  const probe = FORMAT_IDS.find((id, i) => !formats.includes(id) && !ticked[i])
  // An export of every format leaves none to probe with.
  if (probe) {
    await setFormat(probe, true)
    console.log(`ticked ${probe}: preview shows ${await shownFormat()}`)
    await setFormat(probe, false)
    console.log(`unticked ${probe}: preview shows ${await shownFormat()}`)
  }

  for (const id of FORMAT_IDS) await setFormat(id, formats.includes(id))
  await wait(2500)
  await page.screenshot({ path: path.join(outDir, 'editor.png') })

  // The live preview has to advance: the clock runs and the picture changes.
  if (playSeconds > 0) {
    const sample = () =>
      page.evaluate(() => {
        const canvas = document.querySelector('.engine-preview canvas')
        const probe = document.createElement('canvas')
        probe.width = 96
        probe.height = Math.round((96 * canvas.height) / canvas.width)
        const ctx = probe.getContext('2d')
        ctx.drawImage(canvas, 0, 0, probe.width, probe.height)
        const { data } = ctx.getImageData(0, 0, probe.width, probe.height)
        let hash = 2166136261
        for (let i = 0; i < data.length; i += 4) hash = Math.imul(hash ^ data[i] ^ (data[i + 1] << 8) ^ (data[i + 2] << 16), 16777619)
        return { hash: hash >>> 0, time: document.querySelector('.ca-transport__time')?.textContent.trim() }
      })
    // A video opens playing; start it if this one is paused.
    if ((await page.$eval('.ca-transport__play', (el) => el.getAttribute('aria-label'))) === 'Play') await page.click('.ca-transport__play')
    const seen = new Set()
    const times = []
    const steps = Math.max(2, Math.round(playSeconds * 4))
    for (let i = 0; i < steps; i++) {
      await wait(250)
      const { hash, time } = await sample()
      seen.add(hash)
      times.push(time)
    }
    await page.screenshot({ path: path.join(outDir, 'editor-playing.png') })
    console.log(`preview: ${times[0]} → ${times[times.length - 1]}, ${seen.size} different pictures in ${steps} samples`)
    // Not first against last: sampling one whole loop ends on the time it began with.
    if (seen.size < 3 || new Set(times).size < 3) throw new Error('The live preview does not advance.')
  }

  // The file type, from the menu beside "Export as".
  const pick = async (title, label) => {
    await page.click(`.ca-sidebar__footer button[aria-label^="${title} —"]`)
    await page.waitForSelector('[role="menuitemradio"]')
    await clickText('[role="menuitemradio"]', label)
    await page.waitForFunction((title, label) => document.querySelector(`.ca-sidebar__footer button[aria-label="${title} — ${label}"]`), {}, title, label)
  }
  await pick('Export as', video)
  if (image !== 'PNG') await pick('Posters as', image)

  const started = Date.now()
  await clickText('.ca-sidebar__footer .ca-solid', 'Export')
  await page.waitForFunction(() => /Exported \d+ of \d+/.test(document.querySelector('[role="dialog"]')?.textContent ?? ''), {
    timeout: 15 * 60_000,
  })
  console.log(`exported in ${Math.round((Date.now() - started) / 1000)} s`)
  await page.screenshot({ path: path.join(outDir, 'export-dialog.png') })

  // Several files come as one zip, named after the video and the day.
  const day = new Date()
  const zipName = `${logo.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}-${[day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-')}.zip`
  const zipPath = path.join(outDir, zipName)
  fs.rmSync(zipPath, { force: true })
  await clickText('[role="dialog"] button', 'Download all')
  const deadline = Date.now() + 60_000
  while (!fs.existsSync(zipPath) && Date.now() < deadline) await wait(500)
  await wait(1000)
  if (!fs.existsSync(zipPath)) throw new Error(`No ${zipName} was downloaded.`)
  const entries = unzipSync(new Uint8Array(fs.readFileSync(zipPath)))
  console.log(`${zipName}, ${fs.statSync(zipPath).size} bytes:`)
  for (const [name, data] of Object.entries(entries)) {
    console.log(' ', name, data.length)
    fs.writeFileSync(path.join(outDir, name), data)
  }
  const strays = fs.readdirSync(outDir).filter((f) => f.endsWith('.crdownload'))
  if (strays.length) throw new Error(`Downloads besides the zip: ${strays.join(', ')}`)
  if (exported().length < formats.length * 2) throw new Error('Not every file was downloaded.')
  if (errors.length) {
    console.log(`${errors.length} error(s) on the page`)
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
