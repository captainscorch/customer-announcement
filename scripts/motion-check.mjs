// Measure a scene's motion, frame by frame, through the harness: how fast every cursor moves and
// how long the finished logo stands still.
//
//   node scripts/motion-check.mjs [--scenes=sketch,together,canvas] [--formats=landscape,portrait,square,vertical]
//                                 [--logos=google] [--speeds=calm,normal,lively] [--settings='{"fill":"none"}']
//                                 [--json=out.json] [--trace=together-2] [--logo-dir=/path/to/logos]
//
// A video has 240 frames; frame 0 is the scene's poster frame. For each frame the scene is applied
// and the store is read.
//
// Cursors: the viewer's pointer (Sketch) and every collaborator's presence cursor, as long as it is
// inside the picture. Distances are in pixels of the export per frame. "pen" is the cursor that
// draws, while its line grows (it has to cover a contour in the time the stroke has); "travel" is
// every other move of any cursor, the pen's way from one contour to the next included.
//
// Activity: "total" is the way all cursors go in one loop, in pixels of the export, and "moves"
// how often a cursor sets off from rest. Both are what a speed setting is told apart by.
//
// Fills: a frame in which a filled outline covers one of its counters after the pen has gone past
// it, because the counter is not drawn or not cut out. There must be none.
//
// Images: played frame by frame as the live preview plays them, no image shape shows in the picture
// before its asset has loaded (an empty box). There must be none.
//
// Seam: the last frame and the first are rendered and compared pixel by pixel.
//
// Hold: the frames in which the logo is the finished image, at full opacity, flat, not under an
// eraser, and where frame 0 has it. The run goes across the loop's seam, so it is given as the
// second it ends (the reset) and the second it begins again.
//
// Clear space: on frame 0 no cursor's tip stands on the logo or within a quarter of its height
// around it.
//
// --trace prints one cursor's speed for every frame it moves more than 20 px.
//
// --logo-dir runs every SVG and PNG in a folder outside the repository as well, after the logos of --logos (none
// unless given): a stress test with real-world marks that are never committed. The files are served to the harness
// as fixtures (see LOGO_DIR in browser.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { launch, openHarness } from './browser.mjs'
import { formatMotion, measureMotion } from './measure-motion.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const scenes = option('scenes', 'sketch,together,canvas').split(',')
const formats = option('formats', 'landscape,portrait,square,vertical').split(',')
const logoDir = option('logo-dir', '')
if (logoDir) process.env.LOGO_DIR = path.resolve(logoDir)
const extraLogos = logoDir
  ? fs.readdirSync(logoDir).filter((file) => /^[\w.-]+\.(svg|png)$/.test(file)).map((file) => file.replace(/\.(svg|png)$/, '')).sort()
  : []
const logos = [...option('logos', logoDir ? '' : 'google').split(',').filter(Boolean), ...extraLogos]
const speeds = option('speeds', '').split(',').filter(Boolean)
const settings = JSON.parse(option('settings', '{}'))
const jsonOut = option('json', '')
const trace = option('trace', '')

const browser = await launch()
const rows = []
try {
  for (const scene of scenes) {
    for (const logo of logos) {
      for (const format of formats) {
        for (const speed of speeds.length ? speeds : [settings.speed ?? 'normal']) {
          const page = await openHarness(browser, { logo, format, scene, settings: JSON.stringify({ ...settings, speed, sceneId: scene }) })
          const { poster, ...measured } = await measureMotion(page, scene, { trace })
          await page.close()
          const row = { scene, logo, format, speed, ...measured }
          rows.push(row)
          console.log(formatMotion(row, poster))
        }
      }
    }
  }
} finally {
  await browser.close()
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 2))
