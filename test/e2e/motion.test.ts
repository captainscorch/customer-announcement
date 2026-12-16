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

// While "builds with" is typed and while tldraw's logo is carried in, no name tag covers either, and no cursor stands
// on the label. The carrier's arrow tip holds the logo by its lower edge.
describe('connect keeps cursors off the label and tldraw’s logo', () => {
	test.each([
		['google', 'landscape'],
		['google', 'vertical'],
		['roam-research', 'square'],
	])('%s in %s', async (logo, format) => {
		const settings = { sceneId: 'connect', caption: 'Welcome to tldraw, Acme' }
		const page = await openHarness(browser(), {
			logo,
			format,
			scene: 'connect',
			settings: JSON.stringify(settings),
		})
		const hits = await page.evaluate(() => {
			const { stage } = window.__engine!
			const { editor } = stage
			const ruler = document.createElement('canvas').getContext('2d')!
			ruler.font = "500 12px 'Inter', sans-serif"
			interface Box {
				x: number
				y: number
				w: number
				h: number
			}
			const boxOf = (id: string): Box | null => {
				const b = editor.getShapePageBounds(id as never)
				return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null
			}
			const meets = (a: Box, b: Box | null) =>
				!!b && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
			stage.show(0)
			const label = boxOf('shape:connect-label')
			const out: string[] = []
			for (let i = 0; i < 240; i++) {
				stage.show(i / 240)
				const presences = editor.store
					.allRecords()
					.filter((r) => r.typeName === 'instance_presence') as {
					userName: string
					cursor: { x: number; y: number } | null
					brush: unknown
					selectedShapeIds: string[]
				}[]
				// Only the typist's label and the carrier's logo count: a brush selects whatever it touches.
				const busy = (id: string) =>
					presences.some(
						(r) => !r.brush && r.selectedShapeIds.length === 1 && r.selectedShapeIds[0] === id
					)
				const typing = busy('shape:connect-label')
				if (!typing && !busy('shape:connect-mark')) continue
				const mark = boxOf('shape:connect-mark')
				for (const r of presences) {
					if (!r.cursor) continue
					const { x, y } = r.cursor
					const tagWidth = Math.min(120, Math.ceil(ruler.measureText(r.userName).width) + 12)
					const arrow = { x, y, w: 12, h: 16 }
					const tag = { x: x + 13, y: y + 16, w: tagWidth, h: 22 }
					if (meets(tag, mark) || (typing && (meets(tag, label) || meets(arrow, label))))
						out.push(`${r.userName} at frame ${i}`)
				}
			}
			return out
		})
		await page.close()
		expect(hits).toEqual([])
	})
})
