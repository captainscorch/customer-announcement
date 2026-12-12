// Render stills through the export's capture path.
//
//   node scripts/stills.mjs <out-dir> [--logos=google,blackrock] [--formats=landscape,vertical,square]
//                           [--offsets=0,0.25,0.5] [--times=0.1,0.2] [--capture=hybrid] [--settings='{"fill":"none"}']
//
// Offsets count from the scene's poster frame, like the frames of an export.
// `--times` renders absolute scene positions instead.
import fs from 'node:fs'
import path from 'node:path'
import { launch, openHarness } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = args.find((a) => !a.startsWith('--')) ?? 'stills'
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const logos = option('logos', 'google,blackrock,roam-research').split(',')
const formats = option('formats', 'landscape,vertical,square').split(',')
const offsets = option('offsets', '0,0.25,0.5').split(',').map(Number)
const times = option('times', '').split(',').filter(Boolean).map(Number)
const capture = option('capture', '')
const settings = option('settings', '')

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch()
try {
  for (const logo of logos) {
    for (const format of formats) {
      const query = { logo, format }
      if (capture) query.capture = capture
      if (settings) query.settings = settings
      const page = await openHarness(browser, query)
      const frames = times.length
        ? times.map((t) => ({ t, label: `t${t.toFixed(3)}` }))
        : offsets.map((o) => ({ offset: o, label: `poster+${o.toFixed(2)}` }))
      for (const frame of frames) {
        const dataUrl = await page.evaluate((f) => window.__engine.png(f.t ?? (window.__engine.posterT + f.offset) % 1), frame)
        const name = `${logo}-${format}-${frame.label}${capture ? `-${capture}` : ''}.png`
        fs.writeFileSync(path.join(outDir, name), Buffer.from(dataUrl.split(',')[1], 'base64'))
        console.log(name)
      }
      const unsettled = await page.evaluate(() => window.__engine.unsettled)
      if (unsettled) console.log(`  ${unsettled} frame(s) did not settle`)
      await page.close()
    }
  }
} finally {
  await browser.close()
}
