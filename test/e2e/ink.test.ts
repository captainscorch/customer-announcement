import path from 'node:path'
import type { Page } from 'puppeteer-core'
import { expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { useBrowser } from './browser'

// A white logo drawn in black: the preview follows the switch at once and after a reload, in every style.
const browser = useBrowser({ width: 1600, height: 1000 })

const WHITE_LOGO = path.resolve('test/fixtures/logos/white-on-transparent.svg')
const INK = '#1d1d1d'
const ORIGINAL = '#ffffff'

async function clickText(page: Page, selector: string, text: string) {
	await page.waitForFunction(
		(selector, text) =>
			[...document.querySelectorAll(selector)].some((el) =>
				el.textContent!.trim().startsWith(text)
			),
		{},
		selector,
		text
	)
	await page.evaluate(
		(selector, text) =>
			[...document.querySelectorAll<HTMLElement>(selector)]
				.find((el) => el.textContent!.trim().startsWith(text))!
				.click(),
		selector,
		text
	)
}

/**
 * The colors the stages draw in, gathered over most of a loop: the pen's strokes as tldraw renders
 * them (the scenes draw nothing else in white), and each image's mean opaque gray (the logo's, and
 * Canvas's own tiles).
 */
async function drawnColors(page: Page): Promise<{ strokes: string[]; images: number[] }> {
	const strokes = new Set<string>()
	const images = new Set<number>()
	// A change reaches the stage with React's next commit.
	await new Promise((resolve) => setTimeout(resolve, 300))
	const until = Date.now() + 7000
	while (Date.now() < until) {
		const seen = await page.evaluate(async () => {
			const strokes: string[] = []
			const images: number[] = []
			for (const shape of document.querySelectorAll('.engine-backstage .tl-shape')) {
				if (shape.getAttribute('data-shape-type') === 'draw')
					for (const path of shape.querySelectorAll('path[stroke]'))
						strokes.push(path.getAttribute('stroke')!.toLowerCase())
				for (const img of shape.querySelectorAll('img')) {
					if (!img.src.startsWith('data:image/png')) continue
					await img.decode().catch(() => {})
					const canvas = document.createElement('canvas')
					canvas.width = img.naturalWidth
					canvas.height = img.naturalHeight
					const ctx = canvas.getContext('2d')!
					ctx.drawImage(img, 0, 0)
					const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
					let count = 0
					let sum = 0
					for (let i = 0; i < data.length; i += 4)
						if (data[i + 3] > 128) {
							count++
							sum += (data[i] + data[i + 1] + data[i + 2]) / 3
						}
					if (count) images.push(Math.round(sum / count))
				}
			}
			return { strokes, images }
		})
		seen.strokes.forEach((color) => strokes.add(color))
		seen.images.forEach((gray) => images.add(gray))
		await new Promise((resolve) => setTimeout(resolve, 200))
	}
	return { strokes: [...strokes], images: [...images] }
}

async function pickStyle(page: Page, name: string) {
	await clickText(page, '.ca-style', name)
	await page.waitForFunction(
		(name) =>
			document.querySelector('.ca-style[aria-checked="true"]')?.textContent!.trim() === name,
		{},
		name
	)
}

const expectInk = async (page: Page) => {
	const { strokes, images } = await drawnColors(page)
	expect(strokes).toContain(INK)
	expect(strokes).not.toContain(ORIGINAL)
	// The finished logo, in black.
	expect(Math.min(...images)).toBeLessThan(80)
}

test(
	'a white logo switched to black is drawn in black at once and after a reload, in Canvas and Together',
	{ timeout: 4 * 60_000 },
	async () => {
		const page = await browser().newPage()
		const errors: string[] = []
		page.on('pageerror', (error) => errors.push(String(error)))
		await page.goto(BASE, { waitUntil: 'domcontentloaded' })
		await clickText(page, '.ca-dashboard__bar .ca-solid', 'New video')
		await page.waitForSelector('[role="dialog"] input')
		await page.keyboard.type('White')
		await page.keyboard.press('Enter')
		await page.waitForSelector('.ca-editor')
		const input = await page.waitForSelector('.ca-sidebar input[type="file"]')
		await input!.uploadFile(WHITE_LOGO)
		await page.waitForSelector('.engine-preview canvas')

		// The notice's way out.
		await clickText(page, 'button', 'Draw it in black')
		for (const style of ['Canvas', 'Together']) {
			await pickStyle(page, style)
			await expectInk(page)
		}

		// The row in the sidebar, there and back.
		await page.click('button[aria-label="Logo color — Original"]')
		const original = await drawnColors(page)
		expect(original.strokes).toContain(ORIGINAL)
		expect(original.strokes).not.toContain(INK)
		await page.click('button[aria-label="Logo color — Black"]')
		await expectInk(page)

		// After a reload: the saved color from the first frame, and never the sample's still for this logo.
		await pickStyle(page, 'Canvas')
		// Autosave waits 300 ms after the last change.
		await new Promise((resolve) => setTimeout(resolve, 1000))
		await page.waitForSelector('.ca-save--saved')
		await page.evaluateOnNewDocument(() => {
			const stills: string[] = []
			Object.assign(window, { stillsShown: stills })
			new MutationObserver(() => {
				for (const img of document.querySelectorAll<HTMLImageElement>('.ca-style__poster img'))
					if (!img.src.startsWith('blob:') && !stills.includes(img.src.slice(0, 40)))
						stills.push(img.src.slice(0, 40))
			}).observe(document, { childList: true, subtree: true, attributes: true })
		})
		await page.reload({ waitUntil: 'domcontentloaded' })
		await page.waitForSelector('.engine-preview canvas')
		await expectInk(page)
		await page.waitForFunction(
			() =>
				[...document.querySelectorAll('.ca-style__poster')].every((poster) =>
					poster.querySelector('img[src^="blob:"]')
				),
			{ timeout: 30_000 }
		)
		expect(
			await page.evaluate(() => (window as unknown as { stillsShown: string[] }).stillsShown)
		).toEqual([])
		expect(errors).toEqual([])
		await page.close()
	}
)
