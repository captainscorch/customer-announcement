// Drives "All formats" in headless Chrome: stills first, then all formats playing on one clock.
// Measures frame pacing while they play: the page's animation frames, and how often each
// preview's canvas is painted. Exits with 1 if the page logged an error or a check failed.
//
//   node scripts/overview-check.mjs <out-dir> [--formats=landscape,portrait,square] [--seconds=6] [--logo=Google] [--style=Sketch]
import fs from 'node:fs'
import path from 'node:path'
import { BASE, launch } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'overview-check')
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const logo = option('logo', 'Google')
const style = option('style', 'Sketch')
const formats = option('formats', 'landscape,portrait,square').split(',')
const seconds = Number(option('seconds', '6'))
const FORMAT_IDS = ['landscape', 'portrait', 'square', 'vertical', 'classic']
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tag = `${formats.length}-formats`

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch({ width: 1600, height: 1000 })
let failed = false
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`)
  if (!ok) failed = true
}
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  // Every full copy into a preview's canvas is one painted frame of that preview.
  await page.evaluateOnNewDocument(() => {
    window.__paints = new Map()
    const draw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (...a) {
      const canvas = this.canvas
      if (a.length === 3 && canvas.isConnected && canvas.closest?.('.engine-preview')) {
        const list = window.__paints.get(canvas) ?? []
        list.push(performance.now())
        window.__paints.set(canvas, list)
      }
      return draw.apply(this, a)
    }
  })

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
  await page.keyboard.type(`${logo} announcement`)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ca-editor')
  await clickText('.ca-menu-trigger', 'Use a sample logo')
  await page.waitForSelector('[role="menuitem"]')
  await clickText('[role="menuitem"]', logo)
  await page.waitForSelector('.engine-preview canvas')
  await clickText('.ca-style', style)

  const switches = () =>
    page.evaluateHandle(() => {
      const section = [...document.querySelectorAll('.ca-section')].find((s) => s.querySelector('.ca-section__title')?.textContent === 'Formats')
      return [...section.querySelectorAll('.ca-toggle')]
    })
  for (const id of FORMAT_IDS) {
    const toggle = await (await switches()).getProperty(String(FORMAT_IDS.indexOf(id)))
    const checked = await toggle.evaluate((el) => el.getAttribute('aria-checked') === 'true')
    if (checked !== formats.includes(id)) await toggle.click()
    await wait(100)
  }

  // ── Stopped: stills ──
  await page.click('.ca-tabs__all')
  await page.waitForFunction((n) => document.querySelectorAll('.ca-frames__item img.ca-frame__poster').length === n, { timeout: 30_000 }, formats.length)
  await wait(500)
  const stopped = await page.evaluate(() => ({
    previews: document.querySelectorAll('.ca-frames__item .engine-preview').length,
    play: document.querySelector('.ca-transport__play')?.getAttribute('aria-label'),
    note: document.querySelector('.ca-panel--note')?.textContent,
  }))
  check(stopped.previews === 0 && stopped.play === 'Play', `stopped: ${formats.length} stills, no live preview, button says ${stopped.play}`)
  // Without a license key tldraw's notice is over the first frame: shown, clickable, and not inside the frame's button.
  const notice = await page.evaluate(() => {
    const button = document.querySelector('.ca-frames .ca-license-notice button')
    if (!button) return null
    const box = button.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return { nested: !!button.parentElement.closest('button'), clickable: hit === button || button.contains(hit), visible: box.width > 0 && box.height > 0 }
  })
  if (notice) check(!notice.nested && notice.clickable && notice.visible, `license notice: visible ${notice.visible}, clickable ${notice.clickable}, inside a button ${notice.nested}`)
  console.log(`     note: "${stopped.note}"`)
  await page.screenshot({ path: path.join(outDir, `overview-stopped-${tag}.png`) })

  // ── Playing: one clock ──
  await page.click('.ca-transport__play')
  const mountStarted = Date.now()
  await page.waitForFunction(
    (n) => document.querySelectorAll('.ca-frames__item .engine-preview canvas').length === n && !document.querySelector('.ca-frame__poster--over'),
    { timeout: 60_000 },
    formats.length,
  )
  console.log(`     ${formats.length} live previews ready in ${Date.now() - mountStarted} ms`)
  const result = await page.evaluate(async (ms) => {
    window.__paints = new Map()
    const frames = []
    const times = []
    const start = performance.now()
    await new Promise((resolve) => {
      let last = start
      const tick = (now) => {
        frames.push(now - last)
        last = now
        if (now - start < ms) requestAnimationFrame(tick)
        else resolve()
      }
      requestAnimationFrame(tick)
      const read = setInterval(() => {
        times.push(document.querySelector('.ca-transport__time')?.textContent)
        if (performance.now() - start >= ms) clearInterval(read)
      }, 500)
    })
    const elapsed = (performance.now() - start) / 1000
    frames.shift()
    frames.sort((a, b) => a - b)
    const pick = (q) => frames[Math.min(frames.length - 1, Math.floor(q * frames.length))]
    const canvases = [...document.querySelectorAll('.ca-frames__item .engine-preview canvas')]
    const paints = canvases.map((canvas) => {
      const list = window.__paints.get(canvas) ?? []
      const gaps = list.slice(1).map((t, i) => t - list[i]).sort((a, b) => a - b)
      return {
        size: `${canvas.width}×${canvas.height}`,
        fps: +(list.length / elapsed).toFixed(1),
        worstGap: Math.round(gaps[gaps.length - 1] ?? 0),
      }
    })
    return {
      fps: +(frames.length / elapsed).toFixed(1),
      p50: +pick(0.5).toFixed(1),
      p95: +pick(0.95).toFixed(1),
      max: +frames[frames.length - 1].toFixed(1),
      paints,
      times,
    }
  }, seconds * 1000)
  console.log(`     page: ${result.fps} frames/s, interval p50 ${result.p50} ms, p95 ${result.p95} ms, max ${result.max} ms`)
  for (const p of result.paints) console.log(`     preview ${p.size}: ${p.fps} paints/s, longest gap ${p.worstGap} ms`)
  console.log(`     timeline: ${result.times.join(' → ')}`)
  check(new Set(result.times).size >= 3, 'the timeline advances while playing')
  await page.screenshot({ path: path.join(outDir, `overview-playing-${tag}.png`) })

  // ── Paused, scrubbed: every preview at one position ──
  await page.keyboard.press('Space')
  await wait(300)
  const hash = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.ca-frames__item .engine-preview canvas')].map((canvas) => {
        const probe = document.createElement('canvas')
        probe.width = 48
        probe.height = Math.max(1, Math.round((48 * canvas.height) / canvas.width))
        const ctx = probe.getContext('2d')
        ctx.drawImage(canvas, 0, 0, probe.width, probe.height)
        const { data } = ctx.getImageData(0, 0, probe.width, probe.height)
        let h = 2166136261
        for (let i = 0; i < data.length; i += 4) h = Math.imul(h ^ data[i] ^ (data[i + 1] << 8) ^ (data[i + 2] << 16), 16777619)
        return h >>> 0
      }),
    )
  const pausedAt = await page.$eval('.ca-transport__time', (el) => el.textContent)
  const a = await hash()
  await wait(800)
  const b = await hash()
  check(a.join() === b.join(), `paused at ${pausedAt}: the previews stand still`)
  const play = await page.$eval('.ca-transport__play', (el) => el.getAttribute('aria-label'))
  check(play === 'Play', 'Space paused the overview')
  // Scrub to the start: every preview shows its first frame, which the stills showed.
  await page.focus('.ca-transport__scrub [role="slider"]')
  await page.keyboard.press('Home')
  await wait(800)
  const atStart = await page.$eval('.ca-transport__time', (el) => el.textContent)
  check(atStart.startsWith('0.0'), `scrubbed to ${atStart}`)
  await page.screenshot({ path: path.join(outDir, `overview-paused-start-${tag}.png`) })

  // A click on a frame still opens its format.
  const target = Math.min(1, formats.length - 1)
  await page.click(`.ca-frames__cell:nth-child(${target + 1}) .ca-frames__item`)
  await page.waitForFunction(() => !document.querySelector('.ca-frames__item'))
  const opened = await page.$eval('[data-testid^="format-tab."][data-state="on"]', (el) => el.dataset.testid.replace('format-tab.', ''))
  check(opened === formats[target], `a click on frame ${target + 1} opens ${opened}`)

  if (errors.length) {
    console.log(`${errors.length} error(s) on the page:`, errors.slice(0, 5))
    failed = true
  }
} finally {
  await browser.close()
}
if (failed) process.exitCode = 1
