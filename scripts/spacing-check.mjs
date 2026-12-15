// How the people on frame 0 stand around the logo, in every style, format and logo: the gap from each cursor and name
// tag to the logo's ink, in pixels of the export and in clear spaces, and whether any of them lies on the caption, the
// badge, the license notice or the toolbar. Writes a table and a contact sheet per style, worst frames first.
//
//   node scripts/spacing-check.mjs <out-dir> [--scenes=sketch,together,canvas,connect] [--formats=landscape,...]
//                                  [--logos=google,replit] [--logo-dir=/path/to/logos] [--captions=off,on]
//                                  [--settings='{"showTldrawMark":true}'] [--sheet=24] [--pages=3]
//
// Without --logos every sample logo is checked; --logo-dir adds every SVG and PNG of a folder (see motion-check.mjs).
// The caption, when on, is "Welcome to tldraw, Acme". Needs `npm run dev` (or ENGINE_URL).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, openHarness } from './browser.mjs'
import { annotatedStill, measureSpacing, spacingFlags } from './measure-spacing.mjs'

const args = process.argv.slice(2)
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'spacing-check')
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const scenes = option('scenes', 'sketch,together,canvas,connect').split(',')
const formats = option('formats', 'landscape,portrait,square,vertical,classic').split(',')
const captions = option('captions', 'off,on').split(',')
const settings = JSON.parse(option('settings', '{}'))
const sheetSize = Number(option('sheet', '24'))
const pages = Number(option('pages', '3'))
const CAPTION = 'Welcome to tldraw, Acme'
const logoDir = option('logo-dir', '')
if (logoDir) process.env.LOGO_DIR = path.resolve(logoDir)
const listed = (dir) => fs.readdirSync(dir).filter((file) => /^[\w.-]+\.(svg|png)$/.test(file)).map((file) => file.replace(/\.(svg|png)$/, '')).sort()
const samples = listed(fileURLToPath(new URL('../sample-logos', import.meta.url)))
const logos = [...option('logos', samples.join(',')).split(',').filter(Boolean), ...(logoDir ? listed(logoDir) : [])]

/** Worst first: a cursor in the clear space, then on the interface, then cramped, then lost, then the rest by how close. */
function severity(row) {
  const nearest = Math.min(...row.spacing.cursors.map((c) => c.ratio), Infinity)
  const farthest = Math.max(...row.spacing.cursors.map((c) => (Number.isFinite(c.ratio) ? c.ratio : 0)), 0)
  const kinds = new Set(row.flags.map((f) => f.kind))
  if (kinds.has('inside')) return nearest
  if (kinds.has('overlap')) return 10
  if (kinds.has('cramped')) return 20 + nearest
  if (kinds.has('lost')) return 40 - Math.min(farthest, 19)
  return 60 + nearest
}

fs.mkdirSync(outDir, { recursive: true })
const jobs = scenes.flatMap((scene) => logos.flatMap((logo) => formats.flatMap((format) => captions.map((caption) => ({ scene, logo, format, caption })))))
const rows = []
const browser = await launch()
try {
  let next = 0
  const started = Date.now()
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++]
      const query = { logo: job.logo, format: job.format, scene: job.scene, settings: JSON.stringify({ ...settings, sceneId: job.scene, caption: job.caption === 'on' ? CAPTION : '' }) }
      // A frame that times out under load gets one more try on its own page.
      for (let attempt = 1; attempt <= 2; attempt++) {
        let page
        try {
          page = await openHarness(browser, query, { errors: [] })
          const spacing = await measureSpacing(page, job.scene)
          const flags = spacingFlags(spacing)
          if (!spacing.logo) flags.unshift({ kind: 'nologo', text: 'frame 0 shows no whole logo' })
          rows.push({ ...job, spacing, flags, still: await annotatedStill(page, spacing, 600) })
          break
        } catch (error) {
          if (attempt === 2) rows.push({ ...job, spacing: { cursors: [], chrome: {}, logo: null, clear: 0 }, flags: [{ kind: 'error', text: String(error.message ?? error).split('\n')[0] }] })
        } finally {
          await page?.close().catch(() => {})
        }
      }
      if (rows.length % 50 === 0) console.log(`${rows.length} / ${jobs.length} in ${Math.round((Date.now() - started) / 1000)} s`)
    }
  }
  await Promise.all(Array.from({ length: pages }, worker))
  rows.sort((a, b) => severity(a) - severity(b))

  // The table: one line per frame, its nearest cursor and what is wrong with it.
  const csv = ['scene,format,logo,caption,clear_px,nearest,nearest_gap_px,nearest_ratio,farthest,farthest_ratio,flags']
  const md = ['| style | format | logo | caption | clear | nearest | gap | × clear | farthest × clear | flags |', '|---|---|---|---|---:|---|---:|---:|---:|---|']
  for (const row of rows) {
    const { cursors, clear } = row.spacing
    const near = [...cursors].sort((a, b) => a.ratio - b.ratio)[0]
    const far = [...cursors].sort((a, b) => b.ratio - a.ratio)[0]
    const flags = row.flags.map((f) => `${f.kind}: ${f.text}`).join('; ')
    const label = (c) => (c ? c.name || c.id : '')
    csv.push([row.scene, row.format, row.logo, row.caption, clear.toFixed(1), label(near), near ? near.gap.toFixed(1) : '', near ? near.ratio.toFixed(2) : '', label(far), far ? far.ratio.toFixed(2) : '', `"${flags}"`].join(','))
    md.push(`| ${row.scene} | ${row.format} | ${row.logo} | ${row.caption} | ${clear.toFixed(0)} | ${label(near)} | ${near ? near.gap.toFixed(0) : ''} | ${near ? near.ratio.toFixed(2) : ''} | ${far ? far.ratio.toFixed(2) : ''} | ${flags} |`)
  }
  fs.writeFileSync(path.join(outDir, 'spacing.csv'), csv.join('\n') + '\n')
  fs.writeFileSync(path.join(outDir, 'spacing.md'), md.join('\n') + '\n')

  // One contact sheet per style: its worst frames, four to a row.
  const sheetPage = await browser.newPage()
  for (const scene of scenes) {
    const worst = rows.filter((row) => row.scene === scene && row.still).slice(0, sheetSize)
    const cells = worst.map((row) => ({ src: row.still, label: `${row.logo} · ${row.format} · caption ${row.caption}`, flags: row.flags.map((f) => f.text).join(', ') || 'ok' }))
    const png = await sheetPage.evaluate(async (cells, title) => {
      const CELL = 600
      const LABEL = 44
      const COLUMNS = 4
      const rowsCount = Math.ceil(cells.length / COLUMNS)
      const canvas = document.createElement('canvas')
      canvas.width = COLUMNS * CELL
      canvas.height = 48 + rowsCount * (CELL + LABEL)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#111111'
      ctx.font = '600 22px sans-serif'
      ctx.fillText(title, 12, 32)
      for (const [i, cell] of cells.entries()) {
        const img = new Image()
        img.src = cell.src
        await img.decode()
        const x = (i % COLUMNS) * CELL
        const y = 48 + Math.floor(i / COLUMNS) * (CELL + LABEL)
        const k = Math.min((CELL - 8) / img.width, (CELL - 8) / img.height)
        ctx.fillStyle = '#eeeeee'
        ctx.fillRect(x + 2, y, CELL - 4, CELL)
        ctx.drawImage(img, x + (CELL - img.width * k) / 2, y + (CELL - img.height * k) / 2, img.width * k, img.height * k)
        ctx.fillStyle = '#111111'
        ctx.font = '13px sans-serif'
        ctx.fillText(cell.label, x + 6, y + CELL + 17)
        ctx.fillStyle = '#b3261e'
        ctx.fillText(cell.flags.slice(0, 70), x + 6, y + CELL + 35)
      }
      return canvas.toDataURL('image/png')
    }, cells, `${scene}: frame 0, worst ${cells.length} of ${rows.filter((row) => row.scene === scene).length}. Blue: ink and clear space; red: inside it; orange: cramped or lost`)
    fs.writeFileSync(path.join(outDir, `sheet-${scene}.png`), Buffer.from(png.split(',')[1], 'base64'))
  }
  await sheetPage.close()
} finally {
  await browser.close()
}

const count = (kind) => rows.filter((row) => row.flags.some((f) => f.kind === kind)).length
console.log(`${rows.length} frames: ${count('inside')} with a cursor in the clear space, ${count('overlap')} with an overlap, ${count('cramped')} cramped, ${count('lost')} lost, ${count('nologo')} without a whole logo, ${count('error')} errors`)
