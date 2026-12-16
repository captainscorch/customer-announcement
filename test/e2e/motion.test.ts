import { describe, expect, test } from 'vitest'
import { openHarness } from '../../scripts/browser.mjs'
import { measureMotion, SPEED_CAP } from '../../scripts/measure-motion.mjs'
import { SCENE_IDS } from '../../src/lib/settings'
import { FORMATS } from '../../src/lib/types'
import { useBrowser } from './browser'
import { QUICK } from './env'

// The same measurements as `npm run motion-check`, as assertions: every style in every format, with the Google sample.
const formats = QUICK ? ['landscape', 'vertical'] : FORMATS.map((f) => f.id)
const browser = useBrowser()

describe.each(SCENE_IDS)('%s', (scene) => {
	test.each(formats)('%s', async (format) => {
		const errors: string[] = []
		const page = await openHarness(
			browser(),
			{ logo: 'google', format, scene, settings: JSON.stringify({ sceneId: scene }) },
			{ errors }
		)
		const motion = await measureMotion(page, scene)
		await page.close()

		expect.soft(motion.poster, 'frame 0 shows the finished logo').not.toBeNull()
		expect.soft(motion.seam, 'pixels that differ between frame 239 and frame 0').toBe(0)
		expect
			.soft(
				motion.travel.v,
				`fastest cursor (${motion.travel.id} at ${motion.travel.second?.toFixed(2)} s), px/frame`
			)
			.toBeLessThanOrEqual(SPEED_CAP)
		expect
			.soft(
				motion.pen.v,
				`fastest pen (${motion.pen.id} at ${motion.pen.second?.toFixed(2)} s), px/frame`
			)
			.toBeLessThanOrEqual(SPEED_CAP)
		expect.soft(motion.crowding, 'cursors in the logo’s clear space on frame 0').toEqual([])
		expect.soft(motion.underToolbar, 'cursors under tldraw’s toolbar').toEqual([])
		expect.soft(motion.covered, 'frames with a fill over a counter').toBe(0)
		expect.soft(motion.unloaded, 'image shapes shown without their picture').toEqual([])
		expect.soft(errors, 'errors on the page').toEqual([])
	})
})

// A caption fills the room below the lockup: the selection must not start from under the toolbar (Roam Research, 16:9).
test('connect keeps every cursor off the toolbar with a long caption', async () => {
	const settings = { sceneId: 'connect', caption: 'Welcome to the team, Roam Research folks' }
	const page = await openHarness(browser(), {
		logo: 'roam-research',
		format: 'landscape',
		scene: 'connect',
		settings: JSON.stringify(settings),
	})
	const motion = await measureMotion(page, 'connect')
	await page.close()
	expect.soft(motion.underToolbar, 'cursors under tldraw’s toolbar').toEqual([])
	expect.soft(motion.travel.v, 'fastest cursor, px/frame').toBeLessThanOrEqual(SPEED_CAP)
	expect.soft(motion.seam, 'pixels that differ between frame 239 and frame 0').toBe(0)
})
