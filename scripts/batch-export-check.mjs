// Drives the dashboard's export of several videos in headless Chrome. Needs an empty profile
// (CHROME_PROFILE set to a new folder): it creates a video per --videos entry from a sample logo,
// with one format each, two with a white logo that is hard to see on the light canvas, and one video
// without a logo, which the export has to skip. The editor's export of the first white one has to warn
// and offer "Draw it in black", which starts it over without the warning; the second one keeps its
// white logo, and its row in the dashboard's export says "Logo hard to see". Then it
// selects all of them on the dashboard, exports, downloads the zip into <out-dir> and checks its
// folders and files. Screenshots of the selection and the dialog land in <out-dir> too. Exits with
// 1 if the page logged an error or the zip is not as expected.
//
//   node scripts/batch-export-check.mjs <out-dir> [--videos=Google:landscape,Replit:square:noposter,Runway:portrait] [--cancel]
//
// With --cancel the export is canceled once the first video is done: that one has to stay in the zip, alone.
import fs from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { BASE, launch } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'batch-export-check')
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const videos = option('videos', 'Google:landscape,Replit:square:noposter,Runway:portrait')
  .split(',')
  .map((entry) => {
    const [logo, format, poster] = entry.split(':')
    return { logo, format, poster: poster !== 'noposter' }
  })
const cancel = args.includes('--cancel')
const NO_LOGO = 'Acme'
// Two videos with a white logo, 16:9 without posters: the first is fixed from the editor's export, the second is not.
const LIGHT = ['Lumen', 'Nova']
const LIGHT_LOGO = path.resolve('test/fixtures/logos/white-on-transparent.svg')
// The order of FORMATS in src/lib/types.ts, which is the order of the switches.
const FORMATS = { landscape: '16x9-1920x1080', portrait: '4x5-1080x1350', square: '1x1-1080x1080', vertical: '9x16-1080x1920', classic: '4x3-1440x1080' }
const FORMAT_IDS = Object.keys(FORMATS)
const slug = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch({ width: 1440, height: 900 })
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

  const find = async (selector, text) => {
    const handle = await page.evaluateHandle(
      (selector, text) => [...document.querySelectorAll(selector)].find((el) => el.textContent.trim().startsWith(text)),
      selector,
      text,
    )
    if (!handle.asElement()) throw new Error(`Nothing matches ${selector} with "${text}"`)
    return handle.asElement()
  }
  const clickText = async (selector, text, options) => (await find(selector, text)).click(options)

  const newVideo = async (name) => {
    await clickText('.ca-dashboard__bar .ca-solid', 'New video')
    await page.waitForSelector('[role="dialog"] input')
    await page.keyboard.type(name)
    // Typed the moment the field is there: no letter may go astray.
    const typed = await page.$eval('[role="dialog"] input', (el) => el.value)
    if (typed !== name) throw new Error(`The name field holds "${typed}" after typing "${name}".`)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.ca-editor')
  }
  const backToDashboard = async () => {
    // The autosave writes 300 ms after the last change.
    await page.waitForFunction(() => !/Saving/.test(document.querySelector('.ca-editor')?.textContent ?? ''), { timeout: 10_000 })
    await wait(800)
    await page.click('button[aria-label="All videos"]')
    await page.waitForSelector('.ca-dashboard .ca-grid')
  }

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.ca-dashboard')

  for (const { logo, format, poster } of videos) {
    await newVideo(logo)
    await clickText('.ca-menu-trigger', 'Use a sample logo')
    await page.waitForSelector('[role="menuitem"]')
    await clickText('[role="menuitem"]', logo)
    await page.waitForSelector('.engine-preview canvas')
    const toggles = await page.evaluateHandle(() => {
      const section = [...document.querySelectorAll('.ca-section')].find((s) => s.querySelector('.ca-section__title')?.textContent === 'Formats')
      return [...section.querySelectorAll('.ca-toggle')]
    })
    for (const [i, id] of FORMAT_IDS.entries()) {
      const toggle = await toggles.getProperty(String(i))
      const checked = await toggle.evaluate((el) => el.getAttribute('aria-checked') === 'true')
      if (checked !== (id === format)) await toggle.click()
      await wait(100)
    }
    const posters = await find('.ca-sidebar__footer .ca-toggle', 'Include posters')
    if ((await posters.evaluate((el) => el.getAttribute('aria-checked') === 'true')) !== poster) await posters.click()
    console.log(`created ${logo}: ${format}, ${poster ? 'with' : 'without'} posters`)
    await backToDashboard()
  }
  const setFormats = async (format) => {
    const toggles = await page.evaluateHandle(() => {
      const section = [...document.querySelectorAll('.ca-section')].find((s) => s.querySelector('.ca-section__title')?.textContent === 'Formats')
      return [...section.querySelectorAll('.ca-toggle')]
    })
    for (const [i, id] of FORMAT_IDS.entries()) {
      const toggle = await toggles.getProperty(String(i))
      const checked = await toggle.evaluate((el) => el.getAttribute('aria-checked') === 'true')
      if (checked !== (id === format)) await toggle.click()
      await wait(100)
    }
  }
  const dialogTitle = () => page.$eval('[role="dialog"] .tlui-dialog__header', (el) => el.textContent.trim()).catch(() => '')
  for (const [n, name] of LIGHT.entries()) {
    await newVideo(name)
    await (await page.$('.ca-sidebar input[type="file"]')).uploadFile(LIGHT_LOGO)
    await page.waitForSelector('.engine-preview canvas')
    await page.waitForSelector('.ca-stage__notice')
    await setFormats('landscape')
    const posters = await find('.ca-sidebar__footer .ca-toggle', 'Include posters')
    if (await posters.evaluate((el) => el.getAttribute('aria-checked') === 'true')) await posters.click()
    if (n === 0) {
      // The editor's export warns, exports anyway, and "Draw it in black" starts it over with the logo in ink.
      await clickText('.ca-sidebar__footer .ca-solid', 'Export')
      await page.waitForSelector('[role="dialog"] .ca-export__notice')
      await page.waitForSelector('[role="dialog"] .ca-progress', { timeout: 60_000 })
      await page.screenshot({ path: path.join(outDir, 'export-warning.png') })
      console.log(`${name}: ${await page.$eval('[role="dialog"] .ca-export__notice', (el) => el.textContent.trim())}`)
      await clickText('[role="dialog"] .ca-notice__action', 'Draw it in black')
      await page.waitForFunction(() => !document.querySelector('[role="dialog"] .ca-export__notice'))
      for (const deadline = Date.now() + 5 * 60_000; !/^Exported 1 of 1/.test(await dialogTitle()); await wait(1000)) {
        if (Date.now() > deadline) throw new Error('The export after "Draw it in black" did not finish.')
      }
      await page.screenshot({ path: path.join(outDir, 'export-warning-fixed.png') })
      if (await page.$('.ca-stage__notice')) throw new Error('The preview still warns after "Draw it in black".')
      console.log(`${name}: drawn in black from the export dialog, exported again: ${await dialogTitle()}`)
      await clickText('[role="dialog"] .tlui-dialog__footer button', 'Close')
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
    }
    console.log(`created ${name} with a white logo`)
    await backToDashboard()
  }
  await newVideo(NO_LOGO)
  console.log(`created ${NO_LOGO} without a logo`)
  await page.click('button[aria-label="All videos"]')
  await page.waitForSelector('.ca-dashboard .ca-grid')
  await wait(1500)

  // A shift-click starts the selection with that card; in selection mode a plain click adds a card.
  const card = (name) => page.evaluateHandle((name) => [...document.querySelectorAll('.ca-card')].find((el) => el.querySelector('.ca-card__title')?.textContent === name)?.querySelector('.ca-card__link'), name)
  await page.keyboard.down('Shift')
  await (await card(videos[0].logo)).asElement().click()
  await page.keyboard.up('Shift')
  await page.waitForSelector('.ca-selection-bar')
  await wait(300)
  await page.screenshot({ path: path.join(outDir, 'selection-start.png') })
  for (const name of [...videos.slice(1).map((v) => v.logo), ...LIGHT, NO_LOGO]) {
    const handle = (await card(name)).asElement()
    if (!handle) throw new Error(`No card for ${name}: ${await page.$$eval('.ca-card__title', (els) => els.map((el) => el.textContent).join(', '))}`)
    await handle.click()
  }
  const count = await page.$eval('.ca-selection-bar__count', (el) => el.textContent)
  console.log(`selection: ${count}`)
  if (count !== `${videos.length + LIGHT.length + 1} selected`) throw new Error('The selection does not count every card.')
  await wait(300)
  await page.screenshot({ path: path.join(outDir, 'selection.png') })

  const started = Date.now()
  await clickText('.ca-selection-bar .ca-solid', 'Export')
  await page.waitForSelector('[role="dialog"] .ca-progress', { timeout: 60_000 })
  await page.screenshot({ path: path.join(outDir, 'export-progress.png') })
  if (cancel) {
    await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] .ca-export__status')].some((el) => /\d+ files?$/.test(el.textContent.trim())), {
      timeout: 5 * 60_000,
    })
    await clickText('[role="dialog"] .tlui-dialog__footer button', 'Cancel')
  }
  // Polled from here rather than on the page's animation frames, which the export keeps busy; the state is logged as it changes.
  let state = ''
  for (const deadline = Date.now() + 15 * 60_000; ; ) {
    const now = await page.$eval('[role="dialog"]', (el) =>
      [el.querySelector('.tlui-dialog__header').textContent.trim(), ...[...el.querySelectorAll('.ca-export__item')].map((row) => {
        const bar = row.querySelector('[role="progressbar"]')
        return bar ? `${bar.getAttribute('aria-valuenow')}%` : row.querySelector('.ca-export__status').textContent.trim()
      })].join(' | '),
    )
    if (now !== state) console.log(`  ${Math.round((Date.now() - started) / 1000)} s: ${(state = now)}`)
    if (/^(Exported |Canceled, )\d+ of \d+/.test(now)) break
    if (Date.now() > deadline) throw new Error('The export did not finish.')
    await wait(2000)
  }
  await page.screenshot({ path: path.join(outDir, 'export-dialog.png') })
  console.log(`exported in ${Math.round((Date.now() - started) / 1000)} s: ${state.split(' | ')[0]}`)

  const day = new Date()
  const zipName = `announcements-${[day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-')}.zip`
  const zipPath = path.join(outDir, zipName)
  fs.rmSync(zipPath, { force: true })
  await clickText('[role="dialog"] button', 'Download zip')
  const deadline = Date.now() + 60_000
  while (!fs.existsSync(zipPath) && Date.now() < deadline) await wait(500)
  await wait(1000)
  if (!fs.existsSync(zipPath)) throw new Error(`No ${zipName} was downloaded.`)

  const entries = unzipSync(new Uint8Array(fs.readFileSync(zipPath)))
  console.log(`${zipName}, ${fs.statSync(zipPath).size} bytes:`)
  for (const [name, data] of Object.entries(entries)) {
    console.log(' ', name, data.length)
    if (name.endsWith('/')) continue
    fs.mkdirSync(path.join(outDir, path.dirname(name)), { recursive: true })
    fs.writeFileSync(path.join(outDir, name), data)
  }
  // Canceled, only the videos that were done before stay.
  const done = await page.$$eval('[role="dialog"] .ca-export__item', (rows) =>
    rows.filter((row) => /files?$/.test(row.querySelector('.ca-export__status').textContent.trim())).map((row) => row.querySelector('.ca-export__name').textContent),
  )
  if (cancel && done.length !== 1) throw new Error(`Canceled after the first video, ${done.length} are done.`)
  const warned = await page.$$eval('[role="dialog"] .ca-export__item', (rows) =>
    rows.filter((row) => row.querySelector('.ca-export__warning')).map((row) => row.querySelector('.ca-export__name').textContent),
  )
  console.log(`rows that warn: ${warned.join(', ') || 'none'}`)
  if (warned.join() !== LIGHT[1]) throw new Error(`Only ${LIGHT[1]} should warn; ${warned.join(', ') || 'none'} do.`)
  const all = [...videos, ...LIGHT.map((logo) => ({ logo, format: 'landscape', poster: false }))]
  const expected = all.filter(({ logo }) => done.includes(logo)).flatMap(({ logo, format, poster }) => {
    const base = `${slug(logo)}/${slug(logo)}-${FORMATS[format]}`
    if (!poster) return [`${base}.mp4`]
    // 4:5 and 9:16 bring the 3:4 cover for Instagram's grid.
    const cover = ['portrait', 'vertical'].includes(format) ? [`${slug(logo)}/${slug(logo)}-3x4-1080x1440-cover.png`] : []
    return [`${base}.mp4`, `${base}-poster.png`, ...cover]
  })
  const files = Object.keys(entries).filter((name) => !name.endsWith('/'))
  const missing = expected.filter((name) => !files.includes(name))
  const extra = files.filter((name) => !expected.includes(name))
  if (missing.length || extra.length) throw new Error(`The zip is not as expected. Missing: ${missing.join(', ') || 'none'}. Extra: ${extra.join(', ') || 'none'}.`)
  console.log(`zip holds the ${expected.length} expected files of ${done.join(', ')}; ${NO_LOGO} skipped`)
  if (errors.length) {
    console.log(`${errors.length} error(s) on the page`)
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
