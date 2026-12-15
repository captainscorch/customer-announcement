// Renders the dashboard's shipped stills (640 px WebP in src/assets/styles/): each style's poster frame with the
// Google sample and default settings, and `empty.webp`, the stage without a logo, for the "New video" card.
// Rerun when a first frame, the stage or a default changes. Needs `npm run dev`.
//
//   node scripts/style-stills.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, openHarness } from './browser.mjs'

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/assets/styles')
// The ids of SCENE_IDS in src/lib/settings.ts.
const scenes = ['canvas', 'together', 'sketch', 'connect']
const WIDTH = 640

fs.mkdirSync(outDir, { recursive: true })
const browser = await launch()
try {
  // DEFAULT_SETTINGS in each style, then the stage with no logo.
  const stills = [
    ...scenes.map((sceneId) => ({ name: sceneId, query: { logo: 'google', settings: JSON.stringify({ sceneId }) } })),
    { name: 'empty', query: { logo: 'none', settings: JSON.stringify({ sceneId: scenes[0] }) } },
  ]
  for (const { name, query } of stills) {
    const page = await openHarness(browser, { ...query, format: 'landscape' })
    const dataUrl = await page.evaluate(async (width) => {
      const frame = new Image()
      frame.src = await window.__engine.png(window.__engine.posterT)
      await frame.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = Math.round((width * frame.naturalHeight) / frame.naturalWidth)
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(frame, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/webp', 0.9)
    }, WIDTH)
    const file = path.join(outDir, `${name}.webp`)
    fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'))
    console.log(`${name}.webp`, `${Math.round(fs.statSync(file).size / 1024)} KB`)
    await page.close()
  }
} finally {
  await browser.close()
}
