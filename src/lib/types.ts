import type { ExportChoices } from './export'
import type { Settings as ProjectSettings } from './settings'

export const LOOP_SECONDS = 8
export const FPS = 30
export const FRAME_COUNT = LOOP_SECONDS * FPS

export interface Format {
	id: string
	label: string
	ratio: string
	width: number
	height: number
	use: string
}

/**
 * Export formats in editor order. A new video ticks the first three, the feeds tldraw posts to
 * (X, LinkedIn, Bluesky). No 1.91:1 link post: its preview is a still.
 */
export const FORMATS: Format[] = [
	{
		id: 'landscape',
		label: 'Landscape',
		ratio: '16:9',
		width: 1920,
		height: 1080,
		use: 'YouTube, X, LinkedIn',
	},
	{
		id: 'portrait',
		label: 'Portrait',
		ratio: '4:5',
		width: 1080,
		height: 1350,
		use: 'Instagram, Facebook & LinkedIn feed',
	},
	{
		id: 'square',
		label: 'Square',
		ratio: '1:1',
		width: 1080,
		height: 1080,
		use: 'Instagram, LinkedIn, X feed',
	},
	{
		id: 'vertical',
		label: 'Vertical',
		ratio: '9:16',
		width: 1080,
		height: 1920,
		use: 'Stories, Reels, TikTok, Shorts',
	},
	{
		id: 'classic',
		label: 'Classic',
		ratio: '4:3',
		width: 1440,
		height: 1080,
		use: 'Slides, web embeds',
	},
]

/** The still cover for a vertical post: Instagram's grid shows posts at 3:4 and does not crop a cover of that size. */
export const COVER_FORMAT: Format = {
	id: 'cover',
	label: 'Cover',
	ratio: '3:4',
	width: 1080,
	height: 1440,
	use: 'Instagram grid',
}

/** A cover is worth exporting when one of the two upright formats, 4:5 or 9:16, is ticked. */
export function needsCover(formatIds: readonly string[]): boolean {
	return formatIds.includes('portrait') || formatIds.includes('vertical')
}

export function getFormat(id: string): Format {
	return FORMATS.find((f) => f.id === id) ?? FORMATS[0]
}

export interface ProjectRecord {
	id: string
	name: string
	createdAt: number
	updatedAt: number
	settings: ProjectSettings
	/** What the editor's Export section is set to: the dashboard exports the project with the same. */
	exportChoices: ExportChoices
	logoName: string | null
	/** The sample the logo is, by file name. Null or missing for an uploaded logo. */
	logoSample?: string | null
	thumbnail: Blob | null
	/** When the video was deleted; removed for good once the undo has run out. */
	deletedAt?: number
}
