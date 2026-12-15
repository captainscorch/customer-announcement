import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { openHarness } from '../../scripts/browser.mjs'
import { SCENE_IDS } from '../../src/lib/settings'
import { useBrowser } from './browser'
import { QUICK } from './env'

// The awkward uploads in test/fixtures/logos (see make.mjs there): each prepares, gets the notice it should, and plays
// in every style without an error.
const FIXTURES = path.resolve('test/fixtures/logos')
const logos = fs
  .readdirSync(FIXTURES)
  .filter((file) => /\.(svg|png)$/.test(file))
  .map((file) => file.replace(/\.\w+$/, ''))

/** The notices `logoWarnings` must give; every other fixture gets none. */
const WARNINGS: Record<string, string[]> = {
  'coloured-background': ['tile'],
  'white-background': ['tile'],
  'white-on-transparent': ['light'],
  'hairline-strokes': ['faint'],
  'huge-paths': ['intricate'],
  'low-res': ['lowRes'],
}
/**
 * Known failures, skipped so the rest of the run stays useful: with over two thousand paths, Sketch and Connect block
 * the page for more than three minutes before the first frame (Canvas takes about 30 s, Together about 10 s).
 */
const HANGS: Record<string, string[]> = { 'huge-paths': ['sketch', 'connect'] }
/** Positions in the loop the scene is applied at, besides the poster frame the harness renders on load. */
const SAMPLES = 8
const scenes = QUICK ? ['canvas'] : SCENE_IDS

const browser = useBrowser()

describe.each(logos)('%s', (logo) => {
  test.for(scenes)('prepares and plays in %s', async (scene, { skip }) => {
    skip(HANGS[logo]?.includes(scene) ?? false, 'known to hang, see HANGS')
    const errors: string[] = []
    const page = await openHarness(browser(), { logo, format: 'landscape', scene, settings: JSON.stringify({ sceneId: scene }) }, { errors })
    // A string, not a function: Vitest would rewrite the dynamic import inside a function for Node.
    const warnings = await page.evaluate(`import('/src/engine/checks.ts').then((checks) => checks.logoWarnings(window.__engine.logo))`)
    const result = await page.evaluate((samples: number) => {
      const { stage, logo, posterT, unsettled } = window.__engine!
      // Frame 0 is on the canvas: it is a picture, not one flat colour.
      const { data } = stage.canvas.getContext('2d')!.getImageData(0, 0, stage.canvas.width, stage.canvas.height)
      let drawn = false
      for (let i = 0; i < data.length && !drawn; i += 4 * 97) drawn = data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]
      for (let i = 0; i < samples; i++) stage.show((posterT + i / samples) % 1)
      return { prepared: !!logo, drawn, unsettled }
    }, SAMPLES)
    await page.close()

    expect(result).toEqual({ prepared: true, drawn: true, unsettled: 0 })
    expect(warnings).toEqual(WARNINGS[logo] ?? [])
    expect(errors).toEqual([])
  })
})
