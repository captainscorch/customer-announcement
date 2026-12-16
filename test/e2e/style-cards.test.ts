import path from 'node:path'
import type { Page } from 'puppeteer-core'
import { expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { useBrowser } from './browser'

// A style card whose frame is not drawn yet is a gray skeleton that pulses, still where motion is reduced.
const browser = useBrowser({ width: 1600, height: 1000 })
const LOGO = path.resolve('test/fixtures/logos/wide-wordmark.svg')

interface Seen {
	animation: string
	background: string
}

/** Records every skeleton card as it is first seen, from the page's first paint on. */
async function watchSkeletons(page: Page) {
	await page.evaluateOnNewDocument(() => {
		const seen: Seen[] = []
		Object.assign(window, { skeletons: seen })
		const look = () => {
			for (const poster of document.querySelectorAll('.ca-style__poster[data-loading]')) {
				const style = getComputedStyle(poster)
				seen.push({ animation: style.animationName, background: style.backgroundColor })
			}
		}
		new MutationObserver(look).observe(document, {
			childList: true,
			subtree: true,
			attributes: true,
		})
	})
}

const skeletons = (page: Page) =>
	page.evaluate(() => (window as unknown as { skeletons: Seen[] }).skeletons)

/** Every card shows the engine's frame of the logo, and none is a skeleton. */
const allDrawn = (page: Page) =>
	page.waitForFunction(
		() =>
			[...document.querySelectorAll('.ca-style__poster')].every(
				(poster) =>
					poster.querySelector('img[src^="blob:"]') && !poster.hasAttribute('data-loading')
			),
		{ timeout: 30_000 }
	)

/** A gray with no hue: red, green and blue alike. */
const neutral = (color: string) => {
	const [r, g, b] = color.match(/\d+/g)!.map(Number)
	return r === g && g === b
}

test(
	'a style card is a gray skeleton until its frame is drawn',
	{ timeout: 2 * 60_000 },
	async () => {
		const page = await browser().newPage()
		await watchSkeletons(page)
		await page.goto(BASE, { waitUntil: 'domcontentloaded' })
		await page.waitForFunction(() =>
			[...document.querySelectorAll('.ca-dashboard__bar .ca-solid')].some((el) =>
				el.textContent!.trim().startsWith('New video')
			)
		)
		await page.evaluate(() =>
			[...document.querySelectorAll<HTMLElement>('.ca-dashboard__bar .ca-solid')]
				.find((el) => el.textContent!.trim().startsWith('New video'))!
				.click()
		)
		await page.waitForSelector('[role="dialog"] input')
		await page.keyboard.type('Skeleton')
		await page.keyboard.press('Enter')
		await page.waitForSelector('.ca-editor')
		const input = await page.waitForSelector('.ca-sidebar input[type="file"]')
		await input!.uploadFile(LOGO)
		await page.waitForSelector('.engine-preview canvas')
		await allDrawn(page)
		// Saved, so the reload opens the video with its logo and the cards start as skeletons.
		await page.waitForSelector('.ca-save--saved')

		await page.reload({ waitUntil: 'domcontentloaded' })
		await allDrawn(page)
		const moving = await skeletons(page)
		expect(moving.length).toBeGreaterThan(0)
		expect(moving.every((s) => s.animation === 'ca-skeleton' && neutral(s.background))).toBe(true)

		await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
		await page.reload({ waitUntil: 'domcontentloaded' })
		await allDrawn(page)
		const still = await skeletons(page)
		expect(still.length).toBeGreaterThan(0)
		expect(still.every((s) => s.animation === 'none' && neutral(s.background))).toBe(true)
		await page.close()
	}
)
