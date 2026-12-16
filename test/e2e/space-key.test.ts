import path from 'node:path'
import type { Page } from 'puppeteer-core'
import { expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { useBrowser } from './browser'

// Space plays and pauses, also after a click on a sidebar control. A control reached by keyboard keeps Space, and so
// does a text field.
const browser = useBrowser({ width: 1600, height: 1000 })
const LOGO = path.resolve('test/fixtures/logos/wide-wordmark.svg')

/** The play button shows `label`: Pause while the loop plays, Play while it stands. */
const showsPlay = (page: Page, label: 'Play' | 'Pause') =>
	page.waitForSelector(`.ca-transport__play[aria-label="${label}"]`, { timeout: 2000 })

const isChecked = (page: Page, label: string) =>
	page.waitForSelector(`[aria-label="${label}"][aria-checked="true"]`, { timeout: 2000 })

/** Waits a beat and checks the loop still plays: a Space that was not ours must not have paused it. */
const stillPlays = async (page: Page) => {
	await new Promise((resolve) => setTimeout(resolve, 300))
	expect(await page.$('.ca-transport__play[aria-label="Pause"]')).not.toBeNull()
}

test('Space plays and pauses unless a keyboard-focused control or a text field has it', async () => {
	const page = await browser().newPage()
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
	await page.keyboard.type('Space key')
	await page.keyboard.press('Enter')
	const input = await page.waitForSelector('.ca-sidebar input[type="file"]')
	await input!.uploadFile(LOGO)
	await page.waitForSelector('.engine-preview canvas')
	// The preview holds its first frame while it reads the logo's words, then plays.
	await page.waitForSelector('.ca-transport__play[aria-label="Pause"]', { timeout: 15_000 })

	// A click leaves the fill button focused; Space still pauses and plays, and the fill stays.
	await page.click('[aria-label="Fill — Solid"]')
	await page.keyboard.press('Space')
	await showsPlay(page, 'Play')
	await page.keyboard.press('Space')
	await showsPlay(page, 'Pause')
	await isChecked(page, 'Fill — Solid')

	// Reached by keyboard, the next fill takes Space and the loop goes on.
	await page.keyboard.press('ArrowRight')
	await page.waitForFunction(
		() => document.activeElement?.getAttribute('aria-label') === 'Fill — Pattern'
	)
	await page.keyboard.press('Space')
	await isChecked(page, 'Fill — Pattern')
	await stillPlays(page)

	// The click that opens All formats leaves its button focused; Space plays the formats and keeps the view.
	await page.click('[aria-label="Show all formats side by side"]')
	await page.waitForSelector('[aria-label="Show all formats side by side"][aria-pressed="true"]')
	await showsPlay(page, 'Play')
	const inOverview = async () => {
		await new Promise((resolve) => setTimeout(resolve, 300))
		expect(
			await page.$('[aria-label="Show all formats side by side"][aria-pressed="true"]')
		).not.toBeNull()
	}
	await page.keyboard.press('Space')
	await inOverview()
	await showsPlay(page, 'Pause')
	await page.keyboard.press('Space')
	await inOverview()
	await showsPlay(page, 'Play')
	await page.click('[aria-label="Show all formats side by side"]')
	await page.waitForSelector('[aria-label="Show all formats side by side"][aria-pressed="false"]')
	await page.keyboard.press('Space')
	await showsPlay(page, 'Play')
	await page.keyboard.press('Space')
	await showsPlay(page, 'Pause')

	// A menu hands focus back to its button; after a click in the menu Space still plays and pauses.
	await page.click('[aria-label="Fill — Solid"]')
	await page.click('.ca-sidebar button[aria-label="More"]')
	await page.waitForSelector('[role="menuitem"]')
	await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
			.find((item) => item.textContent!.trim() === 'Reset all settings')!
			.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
	)
	await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
			.find((item) => item.textContent!.trim() === 'Reset all settings')!
			.click()
	)
	await page.waitForFunction(() => !document.querySelector('[data-radix-menu-content]'))
	await page.keyboard.press('Space')
	await showsPlay(page, 'Play')
	expect(await page.$('[data-radix-menu-content]')).toBeNull()
	await page.keyboard.press('Space')
	await showsPlay(page, 'Pause')
	// With nothing left to reset, the menu offers no reset.
	await page.click('.ca-sidebar button[aria-label="More"]')
	await page.waitForSelector('[role="menuitem"]')
	expect(
		await page.evaluate(
			() =>
				[...document.querySelectorAll<HTMLButtonElement>('[data-radix-menu-content] button')].find(
					(button) => button.textContent!.trim() === 'Reset all settings'
				)!.disabled
		)
	).toBe(true)
	await page.keyboard.press('Escape')
	await page.waitForFunction(() => !document.querySelector('[data-radix-menu-content]'))

	// In a text field Space is a space.
	await page.click('.ca-sidebar textarea, .ca-sidebar input[aria-label="Caption"]')
	await page.keyboard.type('a b')
	await stillPlays(page)
	await page.close()
}, 60_000)

test('a format opened from All formats goes on where the formats were, playing or paused', async () => {
	const page = await browser().newPage()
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
	await page.keyboard.type('Formats')
	await page.keyboard.press('Enter')
	const input = await page.waitForSelector('.ca-sidebar input[type="file"]')
	await input!.uploadFile(LOGO)
	await page.waitForSelector('.ca-transport__play[aria-label="Pause"]', { timeout: 15_000 })
	const seconds = () =>
		page.$eval('.ca-transport__time', (el) => parseFloat(el.textContent!.split('/')[0]))

	// Playing: the format opens at the formats' time and plays on.
	await page.click('[aria-label="Show all formats side by side"]')
	await page.click('.ca-transport__play')
	await new Promise((resolve) => setTimeout(resolve, 2500))
	const items = await page.$$('.ca-frames__item')
	const before = await seconds()
	await items[1].click()
	await page.waitForSelector('.ca-frames__item', { hidden: true })
	expect(await seconds()).toBeGreaterThanOrEqual(before)
	expect(await seconds()).toBeLessThan(before + 1)
	await showsPlay(page, 'Pause')
	await new Promise((resolve) => setTimeout(resolve, 1000))
	expect(await seconds()).toBeGreaterThan(before + 0.3)

	// Paused: it opens paused at that frame.
	await page.click('[aria-label="Show all formats side by side"]')
	await page.click('.ca-transport__play')
	await new Promise((resolve) => setTimeout(resolve, 1500))
	await page.click('.ca-transport__play')
	await showsPlay(page, 'Play')
	const paused = await seconds()
	expect(paused).toBeGreaterThan(0.5)
	await (await page.$$('.ca-frames__item'))[0].click()
	await page.waitForSelector('.ca-frames__item', { hidden: true })
	await new Promise((resolve) => setTimeout(resolve, 500))
	expect(await seconds()).toBe(paused)
	await showsPlay(page, 'Play')
	await page.close()
}, 60_000)
