import { DEFAULT_THEME } from 'tldraw'
import { hexToRgb, type RGB } from '../lib/color'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'

/**
 * A logo in ink: the mark in tldraw's black (`#1d1d1d` light, `#f2f2f2` dark), each pixel keeping its opacity, the
 * pen in the same black. A brand's own answer to a white logo on a light canvas is its one-color version.
 * Inking pixels equals rewriting every SVG fill and stroke, however the file sets them; for a PNG it is the alpha.
 * `ink` applies only where `canInk`; otherwise the logo stays `original`.
 */
export const LOGO_INKS = ['original', 'ink'] as const
export type LogoInk = (typeof LOGO_INKS)[number]

/** The settings as the engine reads them: `logoInk` may be missing, which is `original`. */
type InkSettings = Settings & { logoInk?: LogoInk }

/** RGB distance within which two tones count as one color: black and dark gray, not black and red. */
const ONE_COLOUR = 64
/** The share of a logo's pixels that may be another colour: what a resized edge or a compressed PNG leaves behind. */
const STRAY = 0.02

/** The logo's middle color: the median of its sampled pixels, channel by channel. */
function middleOf(samples: RGB[]): RGB {
	return ([0, 1, 2] as const).map((channel) => {
		const values = samples.map((pixel) => pixel[channel]).sort((a, b) => a - b)
		return values[values.length >> 1]
	}) as RGB
}

/**
 * Whether a logo can be inked: it is (nearly) one color. Not for several colors (touching shapes would merge and the
 * colors are the brand), a tile (a black rectangle), or an image from an opaque backdrop (white inside the mark may
 * be backdrop or ink, so a badge's lettering would fill in).
 */
export function canInk(logo: PreparedLogo | null): boolean {
	if (!logo || logo.isTile || logo.hasBackdrop || !logo.samples.length) return false
	const middle = middleOf(logo.samples)
	const near = (pixel: RGB) =>
		Math.hypot(pixel[0] - middle[0], pixel[1] - middle[1], pixel[2] - middle[2]) <= ONE_COLOUR
	const stray = logo.samples.filter((pixel) => !near(pixel)).length / logo.samples.length
	// A small part in another colour, the dot of an i, is a few pixels of the sample and a colour of its own in the trace.
	const { colors } = logo.trace
	return stray <= STRAY && (colors.length < 2 || colors.every((hex) => near(hexToRgb(hex))))
}

/** Whether ink would visibly change the logo on this theme's canvas: it can be inked and is not tldraw's black there already. */
export function inkChanges(logo: PreparedLogo | null, theme: Settings['theme']): boolean {
	if (!logo || !canInk(logo)) return false
	const middle = middleOf(logo.samples)
	const ink = hexToRgb(inkColor(theme))
	// One color by the same measure as `canInk`: black, #333 and a dark navy all read as tldraw's black.
	return Math.hypot(middle[0] - ink[0], middle[1] - ink[1], middle[2] - ink[2]) > ONE_COLOUR
}

/** tldraw's black on a theme's canvas. */
function inkColor(theme: Settings['theme']): string {
	return DEFAULT_THEME.colors[theme].black.solid
}

const inked = new WeakMap<PreparedLogo, Map<string, PreparedLogo>>()

/** A logo in ink for a theme: same shape, size and contours. Made once per logo and theme. */
function inkLogo(logo: PreparedLogo, theme: Settings['theme']): PreparedLogo {
	let known = inked.get(logo)
	if (!known) inked.set(logo, (known = new Map()))
	const hit = known.get(theme)
	if (hit) return hit

	const hex = inkColor(theme)
	const image = document.createElement('canvas')
	image.width = logo.image.width
	image.height = logo.image.height
	const ctx = image.getContext('2d')!
	ctx.drawImage(logo.image, 0, 0)
	ctx.globalCompositeOperation = 'source-in'
	ctx.fillStyle = hex
	ctx.fillRect(0, 0, image.width, image.height)

	const rgb = hexToRgb(hex)
	const made: PreparedLogo = {
		...logo,
		image,
		src: image.toDataURL('image/png'),
		brandColors: [],
		samples: logo.samples.map(() => rgb),
		outline: logo.outline.map(() => rgb),
		trace: {
			...logo.trace,
			colors: [hex],
			contours: logo.trace.contours.map((contour) =>
				contour.color === 0 ? contour : { ...contour, color: 0 }
			),
		},
	}
	known.set(theme, made)
	return made
}

/** The logo and settings a scene gets: inked where set and possible, with the pen in the same black so the sketch matches. */
export function dressed(
	logo: PreparedLogo | null,
	settings: Settings
): { logo: PreparedLogo | null; settings: Settings } {
	if (!logo || (settings as InkSettings).logoInk !== 'ink' || !canInk(logo))
		return { logo, settings }
	return { logo: inkLogo(logo, settings.theme), settings }
}
