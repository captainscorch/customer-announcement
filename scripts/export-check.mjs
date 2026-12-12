// Drives the real app in headless Chrome: creates a video, picks a sample logo,
// ticks the sizes and exports. The downloads land in <out-dir>.
//
//   node scripts/export-check.mjs <out-dir> [--logo=google.svg] [--formats=square,vertical,landscape]
//
// Check the files with:
//   ffprobe -v error -show_entries stream=width,height,r_frame_rate,nb_frames,duration <file>
import fs from 'node:fs'
import path from 'node:path'
import { BASE, launch } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'export-check')
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const logo = option('logo', 'google.svg')
const formats = option('formats', 'square,vertical,landscape').split(',')
// The order of FORMATS in src/lib/types.ts, which is the order of the checkboxes.
const FORMAT_IDS = ['square', 'portrait', 'vertical', 'landscape', 'landscape-hd', 'link', 'classic']
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const exported = () => fs.readdirSync(outDir).filter((f) => f.endsWith('.mp4') || f.endsWith('-poster.png'))

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch({ width: 1440, height: 900 })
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

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.locator('.topbar .button.primary').click()
  await page.locator('form input.input').fill('Export check')
  await page.keyboard.press('Enter')
  await page.waitForSelector('select[aria-label="Use a sample logo"]')
  await page.select('select[aria-label="Use a sample logo"]', logo)
  await page.waitForSelector('.engine-preview canvas')

  // A size that gets ticked has to become the previewed one, and unticking it falls back.
  const boxes = () => page.$$('.formats input[type="checkbox"]')
  const activeTab = () => page.$eval('.format-tabs .active', (el) => el.textContent)
  const probe = FORMAT_IDS.findIndex((id) => !formats.includes(id))
  for (const step of ['ticked', 'unticked']) {
    const box = (await boxes())[probe]
    const checked = await box.evaluate((el) => el.checked)
    if (checked !== (step === 'ticked')) await box.click()
    await wait(100)
    console.log(`${step} ${FORMAT_IDS[probe]}: preview shows "${await activeTab()}"`)
  }

  // Tick exactly the wanted sizes.
  for (const [index, id] of FORMAT_IDS.entries()) {
    const box = (await boxes())[index]
    const checked = await box.evaluate((el) => el.checked)
    if (checked !== formats.includes(id)) await box.click()
  }
  await wait(2500)
  await page.screenshot({ path: path.join(outDir, 'editor.png') })

  const started = Date.now()
  await page.locator('header .button.primary').click()
  while (exported().length < formats.length * 2) {
    if (Date.now() - started > 15 * 60_000) throw new Error('The export did not finish in 15 minutes.')
    await wait(1000)
  }
  await wait(1500)
  await page.screenshot({ path: path.join(outDir, 'export-dialog.png') })
  console.log(`exported in ${Math.round((Date.now() - started) / 1000)} s:`)
  for (const file of exported().sort()) console.log(' ', file, fs.statSync(path.join(outDir, file)).size)
} finally {
  await browser.close()
}
