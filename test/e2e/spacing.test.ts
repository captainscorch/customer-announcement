import { describe, expect, test } from 'vitest'
import { openHarness } from '../../scripts/browser.mjs'
import { measureSpacing, spacingFlags } from '../../scripts/measure-spacing.mjs'
import { SCENE_IDS } from '../../src/lib/settings'
import { useBrowser } from './browser'
import { QUICK } from './env'

// Frame 0 with a caption in the tight formats, for the logos with the least room (a square tile, a tall mark): nobody
// in the clear space, no cursor or tag on the chrome. motion.test.ts covers the clear space in every format.
const LOGOS = ['coloured-background', 'huge-paths', 'tall-mark']
const formats = QUICK ? ['square'] : ['square', 'vertical']
const cases = SCENE_IDS.flatMap((scene) => formats.map((format) => [scene, format]))

const browser = useBrowser()

describe.each(LOGOS)('%s', (logo) => {
	test.each(cases)('%s, %s: nobody in the clear space on frame 0', async (scene, format) => {
		const settings = { sceneId: scene, showTldrawMark: true, caption: 'Welcome to tldraw, Acme' }
		const page = await openHarness(browser(), {
			logo,
			format,
			scene,
			settings: JSON.stringify(settings),
		})
		const spacing = await measureSpacing(page, scene)
		await page.close()

		expect(spacing.logo).not.toBeNull()
		const wrong = spacingFlags(spacing).filter(
			(flag: { kind: string }) => flag.kind === 'inside' || flag.kind === 'overlap'
		)
		expect(wrong.map((flag: { text: string }) => flag.text)).toEqual([])
	})
})
