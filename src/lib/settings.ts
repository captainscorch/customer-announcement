import { FORMATS } from './types'

/** The styles in display order; the first is a new video's. Ids without an engine scene are left out of pickers. */
export const SCENE_IDS = ['canvas', 'together', 'sketch', 'connect'] as const
export type SceneId = (typeof SCENE_IDS)[number]

const THEMES = ['light', 'dark'] as const
/** The engine's values, see `LOGO_INKS` in `src/engine/ink.ts`. */
export const LOGO_INKS = ['original', 'ink'] as const
const SPEEDS = ['calm', 'normal', 'lively'] as const
const STROKE_SIZES = ['s', 'm', 'l', 'xl'] as const
/** tldraw's fill styles less semi: its fill is the canvas's own color, so on the canvas it looks like none. */
const FILLS = ['none', 'solid', 'pattern'] as const
const DASHES = ['draw', 'solid', 'dashed', 'dotted'] as const
/** On or off: a stronger third step could not be told apart from soft. */
const TILE_SHADOWS = ['off', 'soft'] as const

/** What a user can dial in for one video; a scene ignores the fields that do not apply. */
export interface Settings {
	/** Which scene from the engine's registry renders the video. */
	sceneId: SceneId
	/** 0.6 – 1.4. At 1 the logo is fitted automatically by its area. */
	logoScale: number
	theme: (typeof THEMES)[number]
	/** As uploaded, or in tldraw's black; only a one-color logo can be inked. */
	logoInk: (typeof LOGO_INKS)[number]
	speed: (typeof SPEEDS)[number]
	/** tldraw's own style values for the strokes. */
	strokeSize: (typeof STROKE_SIZES)[number]
	fill: (typeof FILLS)[number]
	dash: (typeof DASHES)[number]
	showCursors: boolean
	/** Three names for the collaborators, by position. An empty one leaves that person unnamed or off the canvas. */
	collaborators: string[]
	/** One short line under the logo, at most 40 characters. Empty for none. */
	caption: string
	showToolbar: boolean
	/** tldraw's "made with tldraw" badge in the top right corner of the safe zone, as the sender's mark. Off unless asked for. */
	showTldrawMark: boolean
	tileShadow: (typeof TILE_SHADOWS)[number]
	/** Canvas: draw the whole logo instead of setting one clean part of it down finished. A logo without a clean cut is drawn whole anyway. */
	drawWholeLogo: boolean
	/** Ids of the export formats, see `FORMATS`. */
	formats: string[]
}

export const MAX_CAPTION_LENGTH = 40
/** The longest name a video takes from its logo's file name, cut at a word (`nameFromLogoFile`). */
const MAX_LOGO_NAME_LENGTH = 32
export const MAX_COLLABORATORS = 3
export const MAX_COLLABORATOR_NAME_LENGTH = 16
export const LOGO_SCALE_MIN = 0.6
export const LOGO_SCALE_MAX = 1.4
/** One percent: fine enough to sit beside a mark, and the marks pull the thumb in. */
export const LOGO_SCALE_STEP = 0.01
/** The sizes the slider marks and snaps to. */
export const LOGO_SCALE_MARKS = [
	{ value: 0.8, label: 'S', name: 'Small' },
	{ value: 1, label: 'M', name: 'Medium' },
	{ value: 1.2, label: 'L', name: 'Large' },
] as const
/** How close to a mark a dragged thumb or a dragged handle is pulled onto it. */
export const LOGO_SCALE_SNAP = 0.03

export const DEFAULT_SETTINGS: Settings = {
	sceneId: SCENE_IDS[0],
	logoScale: 1,
	theme: 'light',
	logoInk: 'original',
	speed: 'normal',
	strokeSize: 'm',
	fill: 'pattern',
	// Solid, not tldraw's hand-drawn "draw": a logo's contours look cleaner without the wobble.
	dash: 'solid',
	showCursors: true,
	collaborators: ['Steve', 'Lu', 'Peter'],
	caption: '',
	showToolbar: true,
	showTldrawMark: false,
	tileShadow: 'soft',
	drawWholeLogo: false,
	formats: ['landscape', 'portrait', 'square'],
}

/** Whether a reset would change nothing. Formats are a set: ticked in another order, they are the same choice. */
export function isDefaultSettings(settings: Settings): boolean {
	return (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).every((key) => {
		const value = settings[key]
		const fallback = DEFAULT_SETTINGS[key]
		if (key === 'formats')
			return (
				JSON.stringify([...settings.formats].sort()) ===
				JSON.stringify([...DEFAULT_SETTINGS.formats].sort())
			)
		return Array.isArray(value)
			? JSON.stringify(value) === JSON.stringify(fallback)
			: value === fallback
	})
}

export function clampLogoScale(value: number): number {
	const stepped = Math.round(value / LOGO_SCALE_STEP) * LOGO_SCALE_STEP
	return Number(Math.max(LOGO_SCALE_MIN, Math.min(LOGO_SCALE_MAX, stepped)).toFixed(2))
}

/** A dragged size: a mark within `LOGO_SCALE_SNAP`, else the nearest step. */
export function magneticLogoScale(position: number): number {
	// The epsilon keeps a position exactly `LOGO_SCALE_SNAP` away on the mark: 1.03 - 1 is 0.030000000000000027.
	const mark = LOGO_SCALE_MARKS.find(
		(mark) => Math.abs(mark.value - position) <= LOGO_SCALE_SNAP + 1e-9
	)
	return mark ? mark.value : clampLogoScale(position)
}

/** A size in words: `short` for the pointer readout ("M · 100%"), `long` for screen readers ("Medium, 100%"). */
export function logoScaleLabel(value: number, style: 'short' | 'long'): string {
	const percent = `${Math.round(value * 100)}%`
	const mark = LOGO_SCALE_MARKS.find((mark) => Math.abs(mark.value - value) < 0.005)
	if (!mark) return percent
	return style === 'short' ? `${mark.label} · ${percent}` : `${mark.name}, ${percent}`
}

/** Keeps a caption on one line and inside the limit. */
export function cleanCaption(value: string): string {
	return value.replace(/\s*[\r\n]+\s*/g, ' ').slice(0, MAX_CAPTION_LENGTH)
}

/** A name that is read from somewhere, inside the limit: cut after a whole word, never in one. */
function nameWithin(value: string): string {
	const line = value.replace(/\s*[\r\n]+\s*/g, ' ').trim()
	if (line.length <= MAX_LOGO_NAME_LENGTH) return line
	const cut = line.slice(0, MAX_LOGO_NAME_LENGTH + 1).replace(/\s+\S*$/, '')
	return cut || line.slice(0, MAX_LOGO_NAME_LENGTH)
}

/** The title a video has before it is given one. It is nobody's name. */
export const UNTITLED = 'Untitled'

/** What a logo's file name says after the name: "acme-logo_final-rgb.svg". Only taken off the end. */
const FILE_NAME_SUFFIXES = new Set([
	'logo',
	'logos',
	'logotype',
	'wordmark',
	'lockup',
	'icon',
	'symbol',
	'final',
	'rgb',
	'cmyk',
	'color',
	'colour',
	'black',
	'white',
	'dark',
	'light',
	'mono',
	'primary',
	'horizontal',
	'vertical',
	'stacked',
	'transparent',
	'svg',
	'png',
	'copy',
])
/** File names that name the file and nobody: "image.png", "Frame 12.png", "Untitled-1.svg". */
const FILE_NAME_NOBODY = new Set([
	'logo',
	'image',
	'img',
	'frame',
	'group',
	'vector',
	'layer',
	'artboard',
	'asset',
	'file',
	'download',
	'export',
	'untitled',
	'unnamed',
	'screenshot',
])
/** A version, a size or a count: "2", "v3", "2x", "512x512", "400px". */
const FILE_NAME_NUMBER = /^(v?\d+|@?\d+x|\d+x\d+|\d+px)$/i

/** The customer a file is named after: "luma-ai_logo.png" gives "Luma AI"; empty if it names nobody. */
export function nameFromLogoFile(fileName: string | null | undefined): string {
	if (!fileName) return ''
	const words = fileName
		.replace(/\.[a-z0-9]+$/i, '')
		.split(/[\s._\-+@()[\]]+/)
		.filter(Boolean)
	const says = (word: string) =>
		!FILE_NAME_SUFFIXES.has(word.toLowerCase()) && !FILE_NAME_NUMBER.test(word)
	while (words.length && !says(words[words.length - 1])) words.pop()
	if (!words.length || FILE_NAME_NOBODY.has(words[0].toLowerCase())) return ''
	const name = words
		.map((word) =>
			word === 'ai'
				? 'AI'
				: word === word.toLowerCase()
					? word[0].toUpperCase() + word.slice(1)
					: word
		)
		.join(' ')
	return nameWithin(name)
}

/** Turns whatever is stored into valid settings: defaults for the missing, unknown or out-of-bounds. */
export function normalizeSettings(raw: unknown): Settings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
	const d = DEFAULT_SETTINGS

	const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
		allowed.includes(value as T) ? (value as T) : fallback
	const flag = (value: unknown, fallback: boolean) =>
		typeof value === 'boolean' ? value : fallback

	const logoScale =
		typeof r.logoScale === 'number' && Number.isFinite(r.logoScale) ? r.logoScale : d.logoScale
	const caption = r.caption

	const known = new Set(FORMATS.map((f) => f.id))
	const formats = Array.isArray(r.formats)
		? [...new Set(r.formats.filter((id): id is string => typeof id === 'string' && known.has(id)))]
		: d.formats

	// A list without any name reads as never set, so a project always comes back with people.
	const stored = Array.isArray(r.collaborators)
		? r.collaborators
				.slice(0, MAX_COLLABORATORS)
				.map((name) =>
					typeof name === 'string' ? name.trim().slice(0, MAX_COLLABORATOR_NAME_LENGTH) : ''
				)
		: []
	const collaborators = stored.some(Boolean)
		? Array.from({ length: MAX_COLLABORATORS }, (_, i) => stored[i] ?? '')
		: d.collaborators

	return {
		sceneId: oneOf(r.sceneId, SCENE_IDS, d.sceneId),
		logoScale: clampLogoScale(logoScale),
		theme: oneOf(r.theme, THEMES, d.theme),
		logoInk: oneOf(r.logoInk, LOGO_INKS, d.logoInk),
		speed: oneOf(r.speed, SPEEDS, d.speed),
		strokeSize: oneOf(r.strokeSize, STROKE_SIZES, d.strokeSize),
		fill: oneOf(r.fill, FILLS, d.fill),
		dash: oneOf(r.dash, DASHES, d.dash),
		showCursors: flag(r.showCursors, d.showCursors),
		collaborators,
		caption: typeof caption === 'string' ? cleanCaption(caption) : d.caption,
		showToolbar: flag(r.showToolbar, d.showToolbar),
		showTldrawMark: flag(r.showTldrawMark, d.showTldrawMark),
		tileShadow: oneOf(r.tileShadow, TILE_SHADOWS, d.tileShadow),
		drawWholeLogo: flag(r.drawWholeLogo, d.drawWholeLogo),
		formats,
	}
}
