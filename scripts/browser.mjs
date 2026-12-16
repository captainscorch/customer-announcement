// Shared headless-Chrome launcher for the engine scripts. Needs `npm run dev`
// running (the harness is a dev-only page) and a local Chrome.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

export const BASE = process.env.ENGINE_URL ?? 'http://localhost:5173'
/**
 * `LOGO_DIR=/path`: logos outside the repository, served as if in test/fixtures/logos (`--logos=<name>` finds them).
 * Read when a page opens, so a script can set it from its arguments.
 */
const logoDir = () => process.env.LOGO_DIR ?? ''
const CHROME =
	process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

export async function launch({ width = 1920, height = 1080 } = {}) {
	return puppeteer.launch({
		executablePath: CHROME,
		headless: true,
		// Two checks at once need a profile each: Chrome locks the one it runs on.
		userDataDir:
			process.env.CHROME_PROFILE ??
			path.join(process.env.TMPDIR ?? os.tmpdir(), 'chrome-engine-scripts'),
		defaultViewport: { width, height, deviceScaleFactor: 1 },
		args: [`--window-size=${width},${height}`, '--hide-scrollbars', '--force-color-profile=srgb'],
	})
}

/**
 * Open the harness for one logo and format and wait for its first frame. With `errors`, page errors are collected,
 * and one before the first frame rejects at once: the harness would never become ready.
 */
export async function openHarness(browser, query, { errors } = {}) {
	const page = await browser.newPage()
	let died
	const dead = new Promise((_, reject) => (died = reject))
	dead.catch(() => {})
	page.on('console', (message) => {
		const text = message.text()
		if (!text.includes('[vite]') && !text.includes('React DevTools'))
			console.log('  [page]', text.slice(0, 300))
		if (errors && message.type() === 'error' && !text.startsWith('Failed to load resource'))
			errors.push(text)
	})
	page.on('pageerror', (error) => {
		console.log('  [pageerror]', error.message)
		errors?.push(error.message)
		if (errors) died(error)
	})
	// The harness page has no icon; Chrome asks for one anyway.
	page.on('response', (response) => {
		if (errors && response.status() >= 400 && !response.url().endsWith('/favicon.ico'))
			errors.push(`${response.status()} ${response.url()}`)
	})
	const LOGO_DIR = logoDir()
	if (LOGO_DIR) {
		await page.setRequestInterception(true)
		page.on('request', (request) => {
			const name = /\/test\/fixtures\/logos\/([\w.-]+\.(svg|png|jpg))$/.exec(
				new URL(request.url()).pathname
			)
			const file = name && path.join(LOGO_DIR, name[1])
			if (file && fs.existsSync(file))
				void request.respond({
					status: 200,
					contentType: { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg' }[name[2]],
					body: fs.readFileSync(file),
				})
			else void request.continue()
		})
	}
	await page.goto(`${BASE}/harness.html?${new URLSearchParams(query)}`, {
		waitUntil: 'domcontentloaded',
	})
	await Promise.race([
		page.waitForFunction(() => document.documentElement.dataset.ready === '1', { timeout: 60_000 }),
		dead,
	])
	return page
}
