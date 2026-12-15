import type { Format } from '../lib/types'

/**
 * Every stage's short side in CSS px, so tldraw's UI takes the same share of every format (1.5× in a 1080p export).
 * 720 keeps 9:16, 1:1 and 4:5 on the desktop layout: the UI turns mobile below 640 px, the watermark shrinks below 700.
 */
const SHORT_SIDE = 720

/** Margins as shares of a picture's width and height, or in CSS pixels of its stage. */
export interface Margins {
  top: number
  right: number
  bottom: number
  left: number
}

/** What feeds crop or cover at any post's edges, as a share of the short side, so it is equal in pixels on all sides. */
const EDGE = 0.06
/**
 * What a story or reel lays over 9:16: Meta's ad guides keep the top 14 % and bottom 35 % free, 6 % at the sides,
 * the only figures a platform publishes. Third-party ones for TikTok and Shorts contradict each other and are left out.
 */
const STORY = { top: 0.14, bottom: 0.35 }

const isStory = (format: Pick<Format, 'width' | 'height'>) => format.width / format.height < 0.6

/** The safe zone as shares of width and height: the editor draws it as a guide, the stage composes by it. */
export function safeZone(format: Pick<Format, 'width' | 'height'>): Margins {
  const edge = EDGE * Math.min(format.width, format.height)
  const x = edge / format.width
  const y = edge / format.height
  return isStory(format) ? { top: STORY.top, right: x, bottom: STORY.bottom, left: x } : { top: y, right: x, bottom: y, left: x }
}

export interface StageLayout {
  /** Size of the stage in CSS pixels. */
  width: number
  height: number
  /** Export pixels per CSS pixel. */
  scale: number
  /** The safe zone in CSS px: logo, caption, resting cursors, badge and toolbar stay inside it. */
  safe: Margins
}

export function stageLayout(format: Format): StageLayout {
  const scale = Math.min(format.width, format.height) / SHORT_SIDE
  const width = Math.round(format.width / scale)
  const height = Math.round(format.height / scale)
  const zone = safeZone(format)
  const safe = {
    top: Math.round(height * zone.top),
    right: Math.round(width * zone.right),
    bottom: Math.round(height * zone.bottom),
    left: Math.round(width * zone.left),
  }
  return { width, height, scale, safe }
}
