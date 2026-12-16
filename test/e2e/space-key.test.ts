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

	// In a text field Space is a space.
	await page.click('.ca-sidebar textarea, .ca-sidebar input[aria-label="Caption"]')
	await page.keyboard.type('a b')
	await stillPlays(page)
	await page.close()
}, 60_000)
