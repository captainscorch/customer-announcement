// Measure a scene's motion, frame by frame, through the harness: how fast every cursor moves and
// how long the finished logo stands still.
//
//   node scripts/motion-check.mjs [--scenes=sketch,together,canvas] [--formats=landscape,portrait,square,vertical]
//                                 [--logos=google] [--speeds=calm,normal,lively] [--settings='{"fill":"none"}']
//                                 [--json=out.json] [--trace=together-2] [--logo-dir=/path/to/logos]
//
// 240 frames from the poster frame; distances in export pixels per frame, cursors only while inside the picture.
// - Cursors: "pen" draws while its line grows, "travel" is every other move (the pen's hops included).
// - Activity: "total" way and "moves" (sets off from rest) per loop, which tell the speeds apart.
// - Fills: a filled outline covering a counter after the pen has passed it. Must be none.
// - Images: an image shape in the picture before its asset loaded (an empty box). Must be none.
// - Seam: last frame against first, pixel by pixel.
// - Hold: frames with the finished logo where frame 0 has it, across the seam (reset second, return second).
// - Clear space: on frame 0 no cursor tip on the logo or within a quarter of its height.
// --trace prints one cursor's speed for every frame it moves more than 20 px.
// --logo-dir adds a folder's SVGs, PNGs and JPGs, never committed (served via LOGO_DIR in browser.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { launch, openHarness } from './browser.mjs'
import { formatMotion, measureMotion } from './measure-motion.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) =>
	args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const scenes = option('scenes', 'sketch,together,canvas').split(',')
const formats = option('formats', 'landscape,portrait,square,vertical').split(',')
const logoDir = option('logo-dir', '')
if (logoDir) process.env.LOGO_DIR = path.resolve(logoDir)
const extraLogos = logoDir
	? fs
			.readdirSync(logoDir)
			.filter((file) => /^[\w.-]+\.(svg|png|jpg)$/.test(file))
			.map((file) => file.replace(/\.(svg|png|jpg)$/, ''))
			.sort()
	: []
const logos = [
	...option('logos', logoDir ? '' : 'google')
		.split(',')
		.filter(Boolean),
	...extraLogos,
]
const speeds = option('speeds', '').split(',').filter(Boolean)
const settings = JSON.parse(option('settings', '{}'))
const jsonOut = option('json', '')
const trace = option('trace', '')

const browser = await launch()
const rows = []
try {
	for (const scene of scenes) {
		for (const logo of logos) {
			for (const format of formats) {
				for (const speed of speeds.length ? speeds : [settings.speed ?? 'normal']) {
					const page = await openHarness(browser, {
						logo,
						format,
						scene,
						settings: JSON.stringify({ ...settings, speed, sceneId: scene }),
					})
					const { poster, ...measured } = await measureMotion(page, scene, { trace })
					await page.close()
					const row = { scene, logo, format, speed, ...measured }
					rows.push(row)
					console.log(formatMotion(row, poster))
				}
			}
		}
	}
} finally {
	await browser.close()
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 2))
