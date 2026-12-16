import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ElementHandle, Page } from 'puppeteer-core'
import { afterAll, expect, test } from 'vitest'
import { BASE } from '../../scripts/browser.mjs'
import { FORMATS, FPS, LOOP_SECONDS } from '../../src/lib/types'
import { useBrowser } from './browser'

// The export dialog opening from the editor; a new video from a sample logo, another style, one MP4.
// scripts/export-check.mjs walks every format.
const browser = useBrowser({ width: 1600, height: 1000 })
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-export-'))
afterAll(() => fs.rmSync(downloads, { recursive: true, force: true }))

const hasTool = (tool: string) => {
	try {
		execFileSync(tool, ['-version'], { stdio: 'ignore' })
		return true
	} catch {
		return false
	}
}
const hasFfprobe = hasTool('ffprobe')
const hasFfmpeg = hasTool('ffmpeg')

/** The first element matching `selector` whose text starts with `text`. */
async function byText(page: Page, selector: string, text: string): Promise<ElementHandle<Element>> {
	await page.waitForFunction(
		(selector, text) =>
			[...document.querySelectorAll(selector)].some((el) =>
				el.textContent!.trim().startsWith(text)
			),
		{},
		selector,
		text
	)
	const handle = await page.evaluateHandle(
		(selector, text) =>
			[...document.querySelectorAll(selector)].find((el) =>
				el.textContent!.trim().startsWith(text)
			)!,
		selector,
		text
	)
	return handle as ElementHandle<Element>
}

/** A new video named after a sample, with that sample's logo, open in the editor with its preview playing. */
async function newVideo(page: Page, sample = 'Google') {
	await page.goto(BASE, { waitUntil: 'domcontentloaded' })
	await (await byText(page, '.ca-dashboard__bar .ca-solid', 'New video')).click()
	await page.waitForSelector('[role="dialog"] input')
	await page.keyboard.type(sample)
	await page.keyboard.press('Enter')
	await page.waitForSelector('.ca-editor')
	await (await byText(page, '.ca-menu-trigger', 'Use a sample logo')).click()
	await (await byText(page, '[role="menuitem"]', sample)).click()
	await page.waitForSelector('.engine-preview canvas')
}

/** Export the video as an MP4 in 16:9 only and download it; the file's path. */
async function exportLandscapeMp4(page: Page): Promise<string> {
	const cdp = await browser().target().createCDPSession()
	await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
	const before = new Set(fs.readdirSync(downloads))

	// Landscape only. The switches are in the order of FORMATS.
	const switches = () =>
		page.evaluateHandle(() => {
			const section = [...document.querySelectorAll('.ca-section')].find(
				(s) => s.querySelector('.ca-section__title')?.textContent === 'Formats'
			)
			return [...(section?.querySelectorAll<HTMLElement>('.ca-toggle') ?? [])]
		})
	const ticked = await (
		await switches()
	).evaluate((toggles) => toggles.map((el) => el.getAttribute('aria-checked') === 'true'))
	expect(ticked).toHaveLength(FORMATS.length)
	for (const [i, on] of ticked.entries())
		if (on !== (FORMATS[i].id === 'landscape'))
			await (await switches()).evaluate((toggles, i) => toggles[i].click(), i)

	await page.click('.ca-sidebar__footer button[aria-label^="Export as —"]')
	await (await byText(page, '[role="menuitemradio"]', 'MP4')).click()
	await (await byText(page, '.ca-sidebar__footer .ca-solid', 'Export')).click()
	await page.waitForFunction(
		() => /Exported 1 of 1/.test(document.querySelector('[role="dialog"]')?.textContent ?? ''),
		{ timeout: 4 * 60_000 }
	)
	// The video's own button: "Download all" zips the video with its poster.
	await page.click('[role="dialog"] button[title^="Download "][title$=".mp4"]')

	const deadline = Date.now() + 30_000
	let video: string | undefined
	while (!video && Date.now() < deadline) {
		video = fs.readdirSync(downloads).find((file) => file.endsWith('.mp4') && !before.has(file))
		await new Promise((resolve) => setTimeout(resolve, 250))
	}
	expect(video, 'the downloaded MP4').toBeDefined()
	return path.join(downloads, video!)
}

// The playing preview sets state on every frame. On a slow machine that kept React from ever showing a
// dialog that suspended while its code loaded: the screen greyed and stayed empty until the editor closed.
test('export from the editor shows its dialog while the preview plays on a slow machine', async () => {
	const page = await browser().newPage()
	const errors: string[] = []
	page.on('pageerror', (error) => errors.push(String(error)))
	await newVideo(page)
	// Playing for real: the clock has moved on twice.
	const clock = () => page.$eval('.ca-transport__time', (el) => el.textContent)
	for (let i = 0; i < 2; i++) {
		const before = await clock()
		await page.waitForFunction(
			(before) => document.querySelector('.ca-transport__time')?.textContent !== before,
			{},
			before
		)
	}

	const cdp = await page.createCDPSession()
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
	try {
		await (await byText(page, '.ca-sidebar__footer .ca-solid', 'Export')).click()
		// Seen, not only in the DOM: the title is the topmost element where it stands.
		await page.waitForFunction(
			() => {
				const title = document.querySelector('[role="dialog"] .tlui-dialog__header')
				if (!title || !/^Export(ing|ed) /.test(title.textContent!.trim())) return false
				const box = title.getBoundingClientRect()
				if (box.height === 0) return false
				return title.contains(
					document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
				)
			},
			{ timeout: 20_000 }
		)
	} finally {
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
	}
	// No need to encode: Escape twice cancels, and with nothing done the dialog closes.
	await page.keyboard.press('Escape')
	await page.keyboard.press('Escape')
	await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
	expect(errors).toEqual([])
	await page.close()
})

test(
	'a new video from a sample logo, in another style, exports an 8 s MP4 of 240 frames',
	{ timeout: 5 * 60_000 },
	async () => {
		const page = await browser().newPage()
		const errors: string[] = []
		page.on('pageerror', (error) => errors.push(String(error)))
		page.on('console', (message) => {
			if (message.type() === 'error') errors.push(message.text())
		})
		await newVideo(page)

		await (await byText(page, '.ca-style', 'Together')).click()
		await page.waitForFunction(
			() =>
				document.querySelector('.ca-style[aria-checked="true"]')?.textContent!.trim() === 'Together'
		)

		const video = await exportLandscapeMp4(page)
		expect(errors).toEqual([])
		// Without ffprobe the export is only checked to finish and download.
		if (!hasFfprobe) return

		const probe = JSON.parse(
			execFileSync(
				'ffprobe',
				[
					'-v',
					'error',
					'-select_streams',
					'v:0',
					'-count_frames',
					'-show_entries',
					'stream=width,height,nb_read_frames,r_frame_rate:format=duration',
					'-of',
					'json',
					video,
				],
				{
					encoding: 'utf8',
				}
			)
		)
		expect(probe.streams[0]).toMatchObject({
			width: 1920,
			height: 1080,
			r_frame_rate: `${FPS}/1`,
			nb_read_frames: String(LOOP_SECONDS * FPS),
		})
		expect(Number(probe.format.duration)).toBeCloseTo(LOOP_SECONDS, 1)
	}
)

// Aries is white: on the light canvas only "Logo color: Black" makes it seen, and the export must draw it so too.
test(
	'a white logo set to black exports in black',
	{ timeout: 5 * 60_000, skip: !hasFfmpeg },
	async () => {
		const page = await browser().newPage()
		const errors: string[] = []
		page.on('pageerror', (error) => errors.push(String(error)))
		await newVideo(page, 'Aries')
		await (await page.waitForSelector('button[aria-label="Logo color — Black"]'))!.click()
		const video = await exportLandscapeMp4(page)
		expect(errors).toEqual([])
		await page.close()

		// The finished logo across the seam (frame 0 and the hold before it), gray, 192 × 108: the logo stands in the middle (no caption), the toolbar below it.
		const { width, height } = { width: 192, height: 108 }
		for (const second of [0, 7.8]) {
			const gray = execFileSync('ffmpeg', [
				'-v',
				'error',
				'-ss',
				String(second),
				'-i',
				video,
				'-frames:v',
				'1',
				'-vf',
				`scale=${width}:${height},format=gray`,
				'-f',
				'rawvideo',
				'-',
			])
			let dark = 0
			let seen = 0
			for (let y = Math.round(height * 0.3); y < height * 0.7; y++)
				for (let x = Math.round(width * 0.25); x < width * 0.75; x++) {
					seen++
					if (gray[y * width + x] < 90) dark++
				}
			expect(dark / seen, `dark share of the middle at ${second} s`).toBeGreaterThan(0.03)
		}
	}
)
