// Drives the dashboard's selection and a few editor details in headless Chrome. Needs an empty
// profile (CHROME_PROFILE set to a new folder) and `npm run dev`. Checks, with screenshots into
// <out-dir>:
//   - a cmd-click and a shift-click select the range between them, in the grid's order (range.png)
//   - a drag on the empty page draws the selection box and selects the cards it touches (marquee.png)
//   - "Select" in a card's menu starts selecting with that card (card-menu.png)
//   - a wide wordmark that stops growing says so at the size slider (slider-cap.png, slider-cap-track.png)
//   - the caption's example names the video (caption-placeholder.png)
//   - the preview's notice about a logo hard to see is gone while the export dialog is open
//   - one live license notice over the preview, standing on the one in the picture (license.png)
// Exits with 1 if a check fails or the page logged an error.
//
//   node scripts/selection-check.mjs <out-dir>
import fs from 'node:fs'
import path from 'node:path'
import { BASE, launch } from './browser.mjs'

const outDir = path.resolve(process.argv[2] ?? 'selection-check')
const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']
const WIDE = 'Blackrock'
const LIGHT_LOGO = path.resolve('test/fixtures/logos/white-on-transparent.svg')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (ok, message) => {
  if (!ok) throw new Error(message)
  console.log(`ok: ${message}`)
}

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch({ width: 1440, height: 900 })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))

  const find = async (selector, text) => {
    const handle = await page.evaluateHandle(
      (selector, text) => [...document.querySelectorAll(selector)].find((el) => el.textContent.trim().startsWith(text)),
      selector,
      text,
    )
    if (!handle.asElement()) throw new Error(`Nothing matches ${selector} with "${text}"`)
    return handle.asElement()
  }
  const clickText = async (selector, text) => (await find(selector, text)).click()
  const newVideo = async (name) => {
    await clickText('.ca-dashboard__bar .ca-solid', 'New video')
    await page.waitForSelector('[role="dialog"] input')
    await page.keyboard.type(name)
    const typed = await page.$eval('[role="dialog"] input', (el) => el.value)
    if (typed !== name) throw new Error(`The name field holds "${typed}" after typing "${name}".`)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.ca-editor')
  }
  const toDashboard = async () => {
    await page.waitForFunction(() => !/Saving/.test(document.querySelector('.ca-editor')?.textContent ?? ''), { timeout: 10_000 })
    await wait(600)
    await page.click('button[aria-label="All videos"]')
    await page.waitForSelector('.ca-dashboard .ca-grid')
    await wait(500)
  }
  const cardOf = async (name) => {
    const handle = await page.evaluateHandle((name) => [...document.querySelectorAll('.ca-card[data-project-id]')].find((el) => el.querySelector('.ca-card__title')?.textContent === name), name)
    if (!handle.asElement()) throw new Error(`No card for ${name}`)
    return handle.asElement()
  }
  const card = async (name) => (await cardOf(name)).$('.ca-card__link')
  const selectedNames = () =>
    page.$$eval('.ca-card[data-selected] .ca-card__title', (els) => els.map((el) => el.textContent).sort())
  const gridNames = () => page.$$eval('.ca-card[data-project-id] .ca-card__title', (els) => els.map((el) => el.textContent))

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.ca-dashboard')
  for (const name of NAMES) {
    await newVideo(name)
    await toDashboard()
  }

  // A cmd-click starts the selection; a shift-click selects the range from it, in the grid's order.
  const order = await gridNames()
  const [from, to] = [order[1], order[4]]
  await page.keyboard.down('Meta')
  await (await card(from)).click()
  await page.keyboard.up('Meta')
  await page.keyboard.down('Shift')
  await (await card(to)).click()
  await page.keyboard.up('Shift')
  await wait(200)
  check(JSON.stringify(await selectedNames()) === JSON.stringify(order.slice(1, 5).sort()), `shift-click selects ${order.slice(1, 5).join(', ')}`)
  // A cmd-click takes one out again.
  await page.keyboard.down('Meta')
  await (await card(order[2])).click()
  await page.keyboard.up('Meta')
  await wait(200)
  check((await selectedNames()).length === 3 && !(await selectedNames()).includes(order[2]), `cmd-click takes ${order[2]} out`)
  await page.screenshot({ path: path.join(outDir, 'range.png') })
  await page.keyboard.press('Escape')
  await wait(200)

  // A drag from the empty page below the cards up over the second row.
  const rows = await page.$$eval('.ca-card[data-project-id]', (els) => els.map((el) => el.getBoundingClientRect().toJSON()))
  const last = rows[rows.length - 1]
  const start = { x: last.right + 40, y: last.bottom + 60 }
  const end = { x: rows[rows.length - 2].left + 30, y: last.top + 30 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(start.x + ((end.x - start.x) * i) / 10, start.y + ((end.y - start.y) * i) / 10)
  await wait(150)
  check(!!(await page.$('.ca-marquee')), 'the drag draws the selection box')
  await page.screenshot({ path: path.join(outDir, 'marquee.png') })
  await page.mouse.up()
  await wait(200)
  const boxed = await selectedNames()
  check(!(await page.$('.ca-marquee')) && boxed.length === 2 && !!(await page.$('.ca-selection-bar')), `the box selects ${boxed.join(', ')} and starts selecting`)
  // A click on the empty page clears the selection and stays in selection mode.
  await page.mouse.click(start.x, start.y)
  await wait(200)
  check((await selectedNames()).length === 0 && !!(await page.$('.ca-selection-bar')), 'a click on the empty page clears the selection')
  await page.keyboard.press('Escape')
  await wait(200)

  // "Select" in a card's menu.
  await (await (await cardOf(order[0])).$('.ca-card__menu button')).click()
  await page.waitForSelector('[role="menuitem"]')
  await wait(200)
  await page.screenshot({ path: path.join(outDir, 'card-menu.png') })
  await clickText('[role="menuitem"]', 'Select')
  await wait(300)
  check(JSON.stringify(await selectedNames()) === JSON.stringify([order[0]]), `"Select" in the menu selects ${order[0]}`)
  await page.keyboard.press('Escape')

  // A wide wordmark at the largest size.
  await newVideo(WIDE)
  await clickText('.ca-menu-trigger', 'Use a sample logo')
  await page.waitForSelector('[role="menuitem"]')
  await clickText('[role="menuitem"]', 'Blackrock')
  await page.waitForSelector('.engine-preview canvas')
  // In 1:1 the wordmark reaches the width it may take before the size setting runs out.
  await page.click('[data-testid="format-tab.square"]')
  await clickText('.ca-slider__mark', 'L')
  await page.waitForFunction(() => /Largest this logo fits/.test(document.querySelector('.ca-sidebar')?.textContent ?? ''), { timeout: 15_000 })
  const slider = await page.$eval('.ca-slider__value', (el) => el.textContent)
  const dimmed = await page.$$eval('.ca-slider__mark[data-beyond]', (els) => els.map((el) => el.textContent))
  check(dimmed.includes('L'), `the slider shows ${slider} with ${dimmed.join(', ')} dimmed and the hint`)
  const section = await page.evaluateHandle(() => [...document.querySelectorAll('.ca-section')].find((s) => s.querySelector('.ca-section__title')?.textContent === 'Size'))
  await section.asElement().screenshot({ path: path.join(outDir, 'slider-cap.png') })
  const beyond = await section.asElement().$eval('.ca-slider__beyond', (el) => el.getBoundingClientRect().toJSON()).catch(() => null)
  const thumb = await section.asElement().$eval('.tlui-slider__thumb', (el) => el.getBoundingClientRect().toJSON())
  check(!!beyond && beyond.left < thumb.left, 'the range stops at the largest size, the thumb stays at the setting')
  await section.asElement().screenshot({ path: path.join(outDir, 'slider-cap-track.png') })
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
  await wait(500)
  await section.asElement().screenshot({ path: path.join(outDir, 'slider-cap-track@2x.png') })
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
  await wait(500)

  // The caption's example takes the video's name.
  const caption = await page.$eval('input[aria-label="Caption"]', (el) => ({ value: el.value, placeholder: el.placeholder }))
  check(caption.value === '' && caption.placeholder === `Welcome to tldraw, ${WIDE}`, `the caption is empty with the example "${caption.placeholder}"`)
  const captionSection = await page.evaluateHandle(() => document.querySelector('input[aria-label="Caption"]').closest('.ca-section'))
  await captionSection.asElement().screenshot({ path: path.join(outDir, 'caption-placeholder.png') })

  // One live license notice, over the one in the picture.
  const notices = await page.$$('.ca-license-notice')
  check(notices.length <= 1, `${notices.length} live license notice over the preview`)
  const notice = await page.$('.ca-license-notice')
  const box = await notice.boundingBox()
  await page.screenshot({ path: path.join(outDir, 'license.png'), clip: { x: box.x - 160, y: box.y - 90, width: box.width + 200, height: box.height + 110 } })
  await page.screenshot({ path: path.join(outDir, 'editor.png') })

  // The preview's contrast notice steps aside while the export dialog says the same.
  await (await page.$('.ca-sidebar input[type="file"]')).uploadFile(LIGHT_LOGO)
  await page.waitForSelector('.ca-stage__notice')
  await clickText('.ca-sidebar__footer .ca-solid', 'Export')
  await page.waitForSelector('[role="dialog"] .ca-export__notice')
  check(!(await page.$('.ca-stage__notice')), 'the preview notice is gone while the export dialog is open')
  await clickText('[role="dialog"] .tlui-dialog__footer button', 'Cancel')
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  await page.waitForSelector('.ca-stage__notice', { timeout: 5000 })
  check(true, 'the preview notice is back after the dialog closed')

  if (errors.length) {
    console.log(`${errors.length} error(s) on the page:\n${errors.join('\n')}`)
    process.exitCode = 1
  }
} finally {
  await browser.close()
}
