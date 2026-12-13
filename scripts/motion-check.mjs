// Measure a scene's motion, frame by frame, through the harness: how fast every cursor moves and
// how long the finished logo stands still.
//
//   node scripts/motion-check.mjs [--scenes=sketch,together,canvas] [--formats=landscape,portrait,square,vertical]
//                                 [--logos=google] [--speeds=calm,normal,lively] [--settings='{"fill":"none"}']
//                                 [--json=out.json] [--trace=together-2]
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
// Fills: a frame in which a filled outline covers one of its counters, because the counter is not
// drawn or not cut out yet. There must be none.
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
import fs from 'node:fs'
import { launch, openHarness } from './browser.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const scenes = option('scenes', 'sketch,together,canvas').split(',')
const formats = option('formats', 'landscape,portrait,square,vertical').split(',')
const logos = option('logos', 'google').split(',')
const speeds = option('speeds', '').split(',').filter(Boolean)
const settings = JSON.parse(option('settings', '{}'))
const jsonOut = option('json', '')
const trace = option('trace', '')

const FRAMES = 240
/** Who draws in each scene: the ids of the pointer or of the presence records. */
const PEN = { sketch: ['pointer'], together: ['together-1'], canvas: ['team-0', 'team-1', 'team-2'], 'canvas-plus': ['team-0', 'team-1', 'team-2'], 'make-real': ['pointer', 'makereal-0', 'makereal-1', 'makereal-2'], 'zoom-out': ['zoom-3'], connect: [], 'connect-plus': ['connect-2'] }

const browser = await launch()
const rows = []
try {
  for (const scene of scenes) {
    for (const logo of logos) {
      for (const format of formats) {
       for (const speed of speeds.length ? speeds : [settings.speed ?? 'normal']) {
        const page = await openHarness(browser, { logo, format, scene, settings: JSON.stringify({ ...settings, speed, sceneId: scene }) })
        const frames = await page.evaluate(
          (FRAMES, scene) => {
            const { stage, posterT, logo: prepared } = window.__engine
            const contours = prepared?.trace.contours ?? []
            const { editor } = stage
            const scale = stage.canvas.width / editor.getContainer().offsetWidth
            const out = []
            const inPicture = (p) => p.x >= 0 && p.y >= 0 && p.x <= stage.canvas.width && p.y <= stage.canvas.height
            for (let i = 0; i <= FRAMES; i++) {
              stage.show((posterT + i / FRAMES) % 1)
              const cursors = {}
              const camera = editor.getCamera()
              if (scene === 'sketch' || scene === 'make-real') {
                const pointer = editor.store.get('pointer:pointer')
                const at = editor.pageToViewport(pointer)
                cursors.pointer = { x: at.x * scale, y: at.y * scale }
              }
              for (const record of editor.store.allRecords()) {
                if (record.typeName !== 'instance_presence' || !record.cursor) continue
                // Presence is in page coordinates; where the camera has moved (Zoom Out), the picture shows it elsewhere.
                const seen = camera.x === 0 && camera.y === 0 && camera.z === 1 ? record.cursor : editor.pageToViewport(record.cursor)
                const at = { x: seen.x * scale, y: seen.y * scale }
                // Outside the picture nobody sees the cursor, or how it gets from one place to another.
                if (inPicture(at)) cursors[record.id.replace('instance_presence:', '')] = at
              }
              const shapes = editor.getCurrentPageShapes()
              const drawing = shapes.some((shape) => shape.type === 'draw' && !shape.props.isComplete)
              // The finished logo: one whole image, nothing of a sketch beside it.
              // tldraw's own logo in Connect is an image too, and not the customer's.
              const images = shapes.filter((shape) => shape.type === 'image' && !shape.id.includes('connect-mark') && !shape.id.includes('connect-plus-fetched') && !shape.id.includes('canvas-plus-fetched') && !shape.id.includes('canvas-plus-ready'))
              const sketched = shapes.some((shape) => shape.type === 'draw' && /sketch-|stroke-/.test(shape.id))
              // The Canvas scene looks at the page through a matrix of its own.
              const plane = /matrix\(([^)]+)\)/.exec(editor.getContainer().style.getPropertyValue('--canvas-plane'))
              const m = plane ? plane[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]
              const flat = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1
              let logo = null
              if (images.length === 1 && !sketched && flat && images[0].opacity === 1 && !images[0].props.crop && !editor.getErasingShapeIds().length) {
                const at = plane ? { x: images[0].x + m[4], y: images[0].y + m[5] } : editor.pageToViewport(images[0])
                const zoom = plane ? 1 : camera.z
                logo = { x: at.x * scale, y: at.y * scale, w: images[0].props.w * scale * zoom, h: images[0].props.h * scale * zoom }
              }
              // A filled outline whose counter is not there, not closed or not cut out yet.
              const drawn = new Map()
              for (const shape of shapes) {
                const index = /(?:sketch|stroke)-(\d+)$/.exec(shape.id)
                if (shape.type === 'draw' && index) drawn.set(Number(index[1]), shape)
              }
              let covered = false
              for (const [index, shape] of drawn) {
                if (shape.props.fill === 'none' || shape.props.fill === 'semi' || !shape.props.isClosed) continue
                contours.forEach((contour, i) => {
                  if (contour.parent !== index || contour.depth % 2 !== 1) return
                  const counter = drawn.get(i)
                  if (!counter || !counter.props.isClosed || counter.props.fill !== 'semi') covered = true
                })
              }
              // Everything on the page and the camera, as one number: frames that equal frame 0 in it show the finished picture.
              const text = JSON.stringify([camera, shapes.map((shape) => [shape.id, shape.x, shape.y, shape.opacity, shape.props]).sort((a, b) => (a[0] < b[0] ? -1 : 1)), editor.store.allRecords().filter((record) => record.typeName === 'binding').length])
              let page = 5381
              for (let c = 0; c < text.length; c++) page = ((page << 5) + page + text.charCodeAt(c)) | 0
              out.push({ cursors, drawing, logo, covered, page })
            }
            return out
          },
          FRAMES,
          scene,
        )
        // The seam: the last frame of the video against the first, as pictures.
        const seam = await page.evaluate(async (FRAMES) => {
          const { stage, posterT } = window.__engine
          const read = async (i) => {
            await stage.render((posterT + i / FRAMES) % 1)
            return stage.canvas.getContext('2d').getImageData(0, 0, stage.canvas.width, stage.canvas.height).data
          }
          const last = await read(FRAMES - 1)
          const first = await read(0)
          let differing = 0
          for (let i = 0; i < first.length; i += 4) if (Math.abs(first[i] - last[i]) + Math.abs(first[i + 1] - last[i + 1]) + Math.abs(first[i + 2] - last[i + 2]) > 6) differing++
          return differing
        }, FRAMES)
        await page.close()

        const penIds = PEN[scene] ?? []
        const drawFrames = frames.map((f, i) => (f.drawing ? i : -1)).filter((i) => i >= 0)
        const penFrom = drawFrames[0] ?? -1
        const penTo = drawFrames[drawFrames.length - 1] ?? -1
        const best = { travel: { v: 0 }, pen: { v: 0 } }
        let total = 0
        let moves = 0
        const moving = {}
        for (let i = 1; i <= FRAMES; i++) {
          for (const [id, now] of Object.entries(frames[i].cursors)) {
            const before = frames[i - 1].cursors[id]
            if (!before) continue
            const v = Math.hypot(now.x - before.x, now.y - before.y)
            // The pen draws while a line grows: in this frame, or in the one before it that the line was closed in.
            const kind = penIds.includes(id) && i >= penFrom && i <= penTo + 1 && (frames[i].drawing || frames[i - 1].drawing) ? 'pen' : 'travel'
            if (v > best[kind].v) best[kind] = { v, id, second: i / 30 }
            if (id === trace && v > 20) console.log(`  ${id} frame ${i} (${(i / 30).toFixed(2)} s) ${v.toFixed(1)} px ${kind}`)
            total += v
            // A move: a cursor that was at rest sets off. The pen's hops between contours are one stretch of work, not moves.
            const sets = v > 1 && !moving[id] && kind === 'travel' && !(penIds.includes(id) && i >= penFrom && i <= penTo + 1)
            if (sets) moves++
            moving[id] = v > 1
          }
        }
        const covered = frames.filter((f) => f.covered).length
        // The hold: frames that show the finished logo where frame 0 has it.
        const poster = frames[0].logo
        const held = frames.slice(0, FRAMES).map((f) => !!poster && !!f.logo && Math.abs(f.logo.x - poster.x) < 1 && Math.abs(f.logo.y - poster.y) < 1 && Math.abs(f.logo.w - poster.w) < 1)
        const count = held.filter(Boolean).length
        const resetAt = held.indexOf(false)
        const backAt = held.lastIndexOf(false) + 1
        // One run across the seam: held from frame 0 to the reset and from the logo's return to the end.
        const oneRun = held.every((on, i) => on === (i < resetAt || i >= backAt))
        // The finished picture: frames whose page is frame 0's, shapes and camera, whatever the cursors do.
        const finished = frames.slice(0, FRAMES).filter((f) => f.page === frames[0].page).length / 30
        const hold = { seconds: count / 30, share: count / FRAMES, resetAt: resetAt / 30, backAt: backAt / 30, oneRun, finished }

        // Frame 0: who stands in the logo's clear space.
        const air = poster ? poster.h * 0.25 : 0
        const crowding = poster
          ? Object.entries(frames[0].cursors)
              .filter(([, at]) => at.x > poster.x - air && at.x < poster.x + poster.w + air && at.y > poster.y - air && at.y < poster.y + poster.h + air)
              .map(([id]) => id)
          : []

        const row = { scene, logo, format, speed, travel: best.travel, pen: best.pen, total: Math.round(total), moves, hold, crowding, covered, seam }
        rows.push(row)
        const show = (b) => (b.v ? `${b.v.toFixed(1).padStart(6)} px/frame (${b.id} at ${b.second.toFixed(2)} s)` : '     –')
        const holdText = poster ? `hold ${hold.seconds.toFixed(2)} s (${Math.round(hold.share * 100)} %), gone ${hold.resetAt.toFixed(2)}–${hold.backAt.toFixed(2)} s${oneRun ? '' : ' NOT ONE RUN'}, finished ${finished.toFixed(2)} s` : 'frame 0 is not the finished logo'
        const crowdText = crowding.length ? `   IN CLEAR SPACE on frame 0: ${crowding.join(', ')}` : ''
        const coverText = covered ? `   FILL OVER A COUNTER in ${covered} frame(s)` : ''
        const seamText = seam ? `   SEAM: ${seam} px differ between the last frame and the first` : ''
        console.log(
          `${scene.padEnd(9)} ${logo.padEnd(14)} ${format.padEnd(10)} ${speed.padEnd(7)} travel ${show(best.travel)}   pen ${show(best.pen)}   total ${String(Math.round(total)).padStart(6)} px, ${String(moves).padStart(2)} moves   ${holdText}${crowdText}${coverText}${seamText}`,
        )
       }
      }
    }
  }
} finally {
  await browser.close()
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 2))
