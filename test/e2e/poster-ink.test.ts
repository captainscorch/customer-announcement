import { expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { useBrowser } from './browser'

// A poster stage is kept and reused: switched between the logo as uploaded and in ink, it draws the color asked for,
// not the one before. The style cards are such posters.
const browser = useBrowser({ width: 1600, height: 1000 })

// Runs in the page, as a string: the engine's modules come from the dev server, which Vitest would otherwise rewrite.
const RENDER_BOTH_WAYS = `(async () => {
	const { prepareLogo } = await import('/src/lib/logo.ts')
	const { renderPoster } = await import('/src/engine/export.ts')
	const { DEFAULT_SETTINGS } = await import('/src/lib/settings.ts')
	const { FORMATS } = await import('/src/lib/types.ts')
	const file = await fetch('/test/fixtures/logos/white-on-transparent.svg').then((r) => r.blob())
	const logo = await prepareLogo(file)
	const dark = async (blob) => {
		const bitmap = await createImageBitmap(blob)
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
		const ctx = canvas.getContext('2d')
		ctx.drawImage(bitmap, 0, 0)
		const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
		let count = 0
		for (let i = 0; i < data.length; i += 4)
			if (data[i] + data[i + 1] + data[i + 2] < 150 && data[i + 3] > 200) count++
		return count
	}
	const result = {}
	for (const sceneId of ['canvas', 'together', 'sketch', 'connect']) {
		result[sceneId] = []
		for (const logoInk of ['original', 'ink', 'original', 'ink']) {
			const settings = { ...DEFAULT_SETTINGS, sceneId, logoInk }
			result[sceneId].push(await dark(await renderPoster({ logo, settings }, FORMATS[0], { width: 480 })))
		}
	}
	return result
})()`

test('a reused poster stage follows the logo color both ways, in every style', async () => {
	const page = await browser().newPage()
	await page.goto(BASE, { waitUntil: 'domcontentloaded' })
	const darkness = (await page.evaluate(RENDER_BOTH_WAYS)) as Record<string, number[]>
	for (const [scene, [original, ink, originalAgain, inkAgain]] of Object.entries(darkness)) {
		// In ink the logo adds thousands of near-black pixels; as uploaded it is white and adds none.
		expect(ink, scene).toBeGreaterThan(original + 1000)
		expect(originalAgain, scene).toBe(original)
		expect(inkAgain, scene).toBe(ink)
	}
	await page.close()
})
