import type { Page } from 'puppeteer-core'
import { expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { useBrowser } from './browser'

// Deleting the selection on the dashboard: a hold or a key, one toast, one undo for all of it.
const browser = useBrowser({ width: 1440, height: 900 })

const NAMES = ['Alpha', 'Bravo', 'Charlie']
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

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

/** The bar's count and buttons, as widths: a label that changes must not move the others. */
const barWidths = (page: Page) =>
	page.$eval('.ca-selection-bar', (bar) =>
		[bar, ...bar.querySelectorAll(':scope > *')].map((el) =>
			Math.round(el.getBoundingClientRect().width)
		)
	)

const cardNames = (page: Page) =>
	page.$$eval('.ca-card[data-project-id] .ca-card__title', (titles) =>
		titles.map((el) => el.textContent).sort()
	)

/** Presses the selection bar's delete button for `ms`, with the mouse. */
async function holdDelete(page: Page, ms: number) {
	const button = await page.waitForSelector('.ca-selection-bar .ca-hold:not([disabled])')
	const box = (await button!.boundingBox())!
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.down()
	await wait(ms)
	await page.mouse.up()
}

test('a held delete removes the selected videos, and one undo brings them all back', async () => {
	const page = await browser().newPage()
	const errors: string[] = []
	page.on('pageerror', (error) => errors.push(String(error)))
	await page.goto(BASE, { waitUntil: 'domcontentloaded' })

	for (const name of NAMES) {
		await clickText(page, '.ca-dashboard__bar .ca-solid', 'New video')
		await page.waitForSelector('[role="dialog"] input')
		await page.keyboard.type(name)
		await page.keyboard.press('Enter')
		await page.waitForSelector('.ca-editor')
		await page.click('button[aria-label="All videos"]')
		await page.waitForSelector('.ca-dashboard .ca-grid')
	}
	await page.waitForFunction(
		(n) => document.querySelectorAll('.ca-card[data-project-id]').length === n,
		{},
		NAMES.length
	)

	await clickText(page, '.ca-dashboard__bar button', 'Select')
	await page.waitForSelector('.ca-selection-bar')
	const unselected = await barWidths(page)
	await clickText(page, '.ca-selection-bar button', 'Select all')
	// innerText: the labels the bar holds only for their width are hidden.
	await page.waitForFunction(
		() =>
			(document.querySelector('.ca-selection-bar__count') as HTMLElement | null)?.innerText ===
			'3 selected'
	)
	expect(
		await page.$eval('.ca-selection-bar .ca-hold', (el) => [
			(el as HTMLElement).innerText,
			el.getAttribute('aria-label'),
		])
	).toEqual(['Delete 3', 'Hold to delete 3 videos'])
	// Export stays the one primary button.
	expect(
		await page.$eval('.ca-selection-bar .ca-solid', (el) => (el as HTMLElement).innerText)
	).toBe('Export 3 videos')

	// Let go too early: nothing goes, the button says how.
	await holdDelete(page, 200)
	await page.waitForFunction(
		() =>
			(document.querySelector('.ca-selection-bar .ca-hold') as HTMLElement | null)?.innerText ===
			'Hold to delete'
	)
	// Every label the bar can show takes the room of its widest: none of this moves the bar.
	expect(await barWidths(page)).toEqual(unselected)
	expect(await cardNames(page)).toEqual(NAMES)

	await holdDelete(page, 1200)
	await page.waitForFunction(
		() => document.querySelectorAll('.ca-card[data-project-id]').length === 0
	)
	// Nothing left to pick: select mode ends with it.
	await page.waitForFunction(() => !document.querySelector('.ca-selection-bar'))
	await page.waitForFunction(() =>
		[...document.querySelectorAll('.ca-toast')].some((el) =>
			el.textContent!.includes('Deleted 3 videos')
		)
	)

	await clickText(page, '.ca-toast button', 'Undo')
	await page.waitForFunction(
		(n) => document.querySelectorAll('.ca-card[data-project-id]').length === n,
		{},
		NAMES.length
	)
	expect(await cardNames(page)).toEqual(NAMES)
	// Brought back for good: still there after a reload.
	await page.reload({ waitUntil: 'domcontentloaded' })
	await page.waitForFunction(
		(n) => document.querySelectorAll('.ca-card[data-project-id]').length === n,
		{},
		NAMES.length
	)
	expect(errors).toEqual([])
	await page.close()
})

test('Backspace deletes the selection at once, not while typing or with a menu open, and Undo brings it back', async () => {
	const page = await browser().newPage()
	const errors: string[] = []
	page.on('pageerror', (error) => errors.push(String(error)))
	// The videos the test above brought back.
	await page.goto(BASE, { waitUntil: 'domcontentloaded' })
	await page.waitForFunction(
		(n) => document.querySelectorAll('.ca-card[data-project-id]').length === n,
		{},
		NAMES.length
	)

	await clickText(page, '.ca-dashboard__bar button', 'Select')
	for (const name of ['Alpha', 'Bravo']) {
		await page.evaluate((name) => {
			const card = [...document.querySelectorAll('.ca-card[data-project-id]')].find(
				(el) => el.querySelector('.ca-card__title')?.textContent === name
			)
			card!.querySelector<HTMLElement>('.ca-card__link')!.click()
		}, name)
	}
	await page.waitForFunction(
		() =>
			(document.querySelector('.ca-selection-bar__count') as HTMLElement | null)?.innerText ===
			'2 selected'
	)

	// In the search field the key edits the text.
	await page.click('.ca-field--search input')
	await page.keyboard.type('a')
	await page.keyboard.press('Backspace')
	expect(await page.$eval('.ca-field--search input', (el) => (el as HTMLInputElement).value)).toBe(
		''
	)
	// With a menu open the key is the menu's.
	await page.click('.ca-dashboard__bar button[title="Menu"]')
	await page.waitForSelector('[role="menu"]')
	await page.keyboard.press('Delete')
	await page.keyboard.press('Escape')
	await page.waitForFunction(() => !document.querySelector('[role="menu"]'))
	await wait(300)
	expect(await cardNames(page)).toEqual(NAMES)
	expect(await page.$('.ca-toast')).toBeNull()

	// Escape closes the menu and keeps the selection.
	expect(await page.$eval('.ca-selection-bar__count', (el) => (el as HTMLElement).innerText)).toBe(
		'2 selected'
	)
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
	await page.keyboard.press('Backspace')
	await page.waitForFunction(() =>
		[...document.querySelectorAll('.ca-toast')].some((el) =>
			el.textContent!.includes('Deleted 2 videos')
		)
	)
	await page.waitForFunction(
		() => document.querySelectorAll('.ca-card[data-project-id]').length === 1
	)
	expect(await cardNames(page)).toEqual(['Charlie'])
	// No confirm dialog, and select mode stays for the video that is left.
	expect(await page.$('.tlui-dialog__overlay')).toBeNull()
	expect(await page.$eval('.ca-selection-bar__count', (el) => (el as HTMLElement).innerText)).toBe(
		'Select videos'
	)

	await clickText(page, '.ca-toast button', 'Undo')
	await page.waitForFunction(
		(n) => document.querySelectorAll('.ca-card[data-project-id]').length === n,
		{},
		NAMES.length
	)
	expect(await cardNames(page)).toEqual(NAMES)
	expect(errors).toEqual([])
	await page.close()
})

test('Cmd+A selects every video shown, but not while typing in the search field', async () => {
	const page = await browser().newPage()
	const errors: string[] = []
	page.on('pageerror', (error) => errors.push(String(error)))
	await page.goto(BASE, { waitUntil: 'domcontentloaded' })
	await page.waitForFunction(
		(n) => document.querySelectorAll('.ca-card[data-project-id]').length === n,
		{},
		NAMES.length
	)

	// In the search field the keys select the text and leave the videos alone.
	await page.click('.ca-field--search input')
	await page.keyboard.type('x')
	await page.keyboard.down('Meta')
	await page.keyboard.press('a')
	await page.keyboard.up('Meta')
	expect(await page.$('.ca-selection-bar__count')).toBeNull()
	await page.keyboard.press('Backspace')

	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
	await page.keyboard.down('Meta')
	await page.keyboard.press('a')
	await page.keyboard.up('Meta')
	await page.waitForFunction(
		(n) =>
			(document.querySelector('.ca-selection-bar__count') as HTMLElement | null)?.innerText ===
			`${n} selected`,
		{},
		NAMES.length
	)
	await page.keyboard.press('Escape')
	await page.waitForFunction(() => !document.querySelector('.ca-selection-bar__count'))
	expect(errors).toEqual([])
	await page.close()
})
