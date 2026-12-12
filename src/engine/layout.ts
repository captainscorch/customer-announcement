import type { Format } from '../lib/types'

/**
 * The short side of every stage in CSS pixels. tldraw is laid out at this size
 * and painted at the export's, so its real UI takes the same share of the
 * picture in every format, at 1.5 times its size in a 1080 px export.
 *
 * 720 keeps the narrowest formats (9:16, 1:1, 4:5) on tldraw's desktop layout
 * in both of its senses: the interface turns mobile at 640 px width, and the
 * SDK's watermark and license notice shrink below 700 px.
 */
const SHORT_SIDE = 720

/** Margins as shares of a picture's width and height, or in CSS pixels of its stage. */
export interface Margins {
  top: number
  right: number
  bottom: number
  left: number
}

/** What feeds crop or cover at the edges of any post. */
const EDGE = 0.06
/**
 * What a story or reel lays over a 9:16 clip: the account bar at the top, caption and buttons at
 * the bottom. Meta's ad guides ask for the top 14 % and the bottom 35 % to stay free, with 6 % at
 * each side; these are the only figures a platform publishes itself. TikTok publishes none, and
 * the third-party ones for TikTok and Shorts (a wider strip at the right for the buttons) are
 * unconfirmed and contradict each other, so they are not built in.
 */
const STORY = { top: 0.14, bottom: 0.35 }

const isStory = (format: Pick<Format, 'width' | 'height'>) => format.width / format.height < 0.6

/**
 * The part of a picture that stays clear of a platform's own interface, as
 * margins in shares of its width and height. Every format keeps an even edge
 * for rounded corners and cropped previews; full-screen vertical video also
 * loses its top and its bottom. The editor draws this as its safe-zone guide,
 * and the stage composes by it.
 */
export function safeZone(format: Pick<Format, 'width' | 'height'>): Margins {
  return isStory(format) ? { top: STORY.top, right: EDGE, bottom: STORY.bottom, left: EDGE } : { top: EDGE, right: EDGE, bottom: EDGE, left: EDGE }
}

export interface StageLayout {
  /** Size of the stage in CSS pixels. */
  width: number
  height: number
  /** Export pixels per CSS pixel. */
  scale: number
  /** The safe zone in CSS pixels. The tldraw badge and the people menu stay inside it in every format. */
  safe: Margins
  /**
   * What a platform's interface covers from each edge, in CSS pixels. Nothing
   * in most formats: the toolbar sits where it sits in the app. On a 9:16 clip
   * a story or reel covers the top and the bottom strip, so there the toolbar
   * is laid out inside the safe zone, and logo, caption and cursors stay
   * between the two strips as well. The people menu keeps to `safe` in every
   * format.
   */
  inset: Margins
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
  return { width, height, scale, safe, inset: isStory(format) ? safe : { top: 0, right: 0, bottom: 0, left: 0 } }
}
