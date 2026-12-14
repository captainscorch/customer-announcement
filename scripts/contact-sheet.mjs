// Contact sheets through the export's capture path: every nth frame of a video on one picture.
//
//   node scripts/contact-sheet.mjs <out-dir> [--scenes=sketch,together,canvas] [--logos=google] [--formats=landscape]
//                                  [--speeds=calm,normal,lively] [--settings='{"fill":"none"}']
//                                  [--every=6] [--from=0] [--to=240] [--columns=8] [--width=480] [--name=strip] [--ocr]
//
// Frames count from the poster frame, like the frames of an export: frame 0 is second 0, frame 239
// the last one before the loop starts again. `--from` and `--to` cut a strip out of the video, for
// a closer look at a few seconds. Every frame carries its second in the corner. The sheet is put
// together in the page, so nothing but Chrome is needed.
import fs from 'node:fs'
import path from 'node:path'
import { launch, openHarness } from './browser.mjs'

const args = process.argv.slice(2)
const outDir = args.find((a) => !a.startsWith('--')) ?? 'sheets'
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const scenes = option('scenes', 'sketch,together,canvas').split(',')
const logos = option('logos', 'google').split(',')
const formats = option('formats', 'landscape').split(',')
const speeds = option('speeds', 'normal').split(',')
const settings = JSON.parse(option('settings', '{}'))
const every = Number(option('every', '6'))
const from = Number(option('from', '0'))
const to = Number(option('to', '240'))
const columns = Number(option('columns', '8'))
const width = Number(option('width', '480'))
const name = option('name', '')
// --ocr: the logo's words read first, as the app does before an export (src/lib/wordBreaks.ts).
const ocr = args.includes('--ocr')

const FRAMES = 240

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch()
try {
  for (const scene of scenes) {
    for (const logo of logos) {
      for (const format of formats) {
        for (const speed of speeds) {
          const page = await openHarness(browser, { logo, format, scene, settings: JSON.stringify({ ...settings, speed, sceneId: scene }), ...(ocr ? { ocr: '1' } : {}) })
          const dataUrl = await page.evaluate(
            async ({ FRAMES, every, from, to, columns, width }) => {
              const { stage, posterT } = window.__engine
              const frames = []
              for (let i = from; i < to; i += every) frames.push(i)
              const height = Math.round((width * stage.canvas.height) / stage.canvas.width)
              const gap = 4
              const rows = Math.ceil(frames.length / columns)
              const sheet = document.createElement('canvas')
              sheet.width = columns * (width + gap) + gap
              sheet.height = rows * (height + gap) + gap
              const ctx = sheet.getContext('2d')
              ctx.fillStyle = '#222'
              ctx.fillRect(0, 0, sheet.width, sheet.height)
              ctx.imageSmoothingQuality = 'high'
              ctx.font = '600 13px sans-serif'
              for (const [n, i] of frames.entries()) {
                await stage.render((posterT + i / FRAMES) % 1)
                const x = gap + (n % columns) * (width + gap)
                const y = gap + Math.floor(n / columns) * (height + gap)
                ctx.drawImage(stage.canvas, x, y, width, height)
                const label = `${(i / 30).toFixed(2)} s`
                ctx.fillStyle = 'rgba(0, 0, 0, 0.7)'
                ctx.fillRect(x, y, ctx.measureText(label).width + 10, 19)
                ctx.fillStyle = '#fff'
                ctx.fillText(label, x + 5, y + 14)
              }
              return sheet.toDataURL('image/png')
            },
            { FRAMES, every, from, to, columns, width },
          )
          await page.close()
          const file = `${[name, scene, logo, format, speed].filter(Boolean).join('-')}.png`
          fs.writeFileSync(path.join(outDir, file), Buffer.from(dataUrl.split(',')[1], 'base64'))
          console.log(file)
        }
      }
    }
  }
} finally {
  await browser.close()
}
