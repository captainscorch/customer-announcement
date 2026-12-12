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
  /** Listed only with "More options" on, or while it is ticked. */
  more?: boolean
}

/**
 * Every export format, in the order the editor lists them. The first three are the ones a new
 * video has ticked, for the feeds tldraw posts to (X, LinkedIn and Bluesky): 16:9, 4:5 and 1:1.
 * 9:16 for Stories, Reels, TikTok and Shorts and 4:3, which the brief names, follow. The last two
 * are a second size of 16:9 and a ratio for one kind of post; the editor lists them with "More
 * options" on. The first ticked format is the one the editor opens on.
 */
export const FORMATS: Format[] = [
  { id: 'landscape', label: 'Landscape', ratio: '16:9', width: 1920, height: 1080, use: 'YouTube, X, LinkedIn' },
  { id: 'portrait', label: 'Portrait', ratio: '4:5', width: 1080, height: 1350, use: 'Instagram, Facebook & LinkedIn feed' },
  { id: 'square', label: 'Square', ratio: '1:1', width: 1080, height: 1080, use: 'Instagram, LinkedIn, X feed' },
  { id: 'vertical', label: 'Vertical', ratio: '9:16', width: 1080, height: 1920, use: 'Stories, Reels, TikTok, Shorts' },
  { id: 'classic', label: 'Classic', ratio: '4:3', width: 1440, height: 1080, use: 'Slides, web embeds' },
  { id: 'landscape-hd', label: 'Landscape (small)', ratio: '16:9', width: 1280, height: 720, use: 'Smaller file for quick sharing', more: true },
  { id: 'link', label: 'Link post', ratio: '1.91:1', width: 1200, height: 628, use: 'LinkedIn & Facebook link posts', more: true },
]

/**
 * The cover that goes with a vertical post: a still, not a video format. Instagram's profile grid
 * shows every post at 3:4, and a cover uploaded at that size is not cropped there.
 */
export const COVER_FORMAT: Format = { id: 'cover', label: 'Cover', ratio: '3:4', width: 1080, height: 1440, use: 'Instagram grid' }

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
  logoName: string | null
  /** The sample the logo is, by file name. Null or missing for an uploaded logo. */
  logoSample?: string | null
  thumbnail: Blob | null
  /** When the video was deleted. It is hidden from then on and removed for good once the undo has run out. */
  deletedAt?: number
}
