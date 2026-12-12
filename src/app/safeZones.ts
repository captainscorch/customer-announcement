import type { Format } from '../lib/types'

/** Margins as shares of the frame's width and height. */
export interface SafeZone {
  top: number
  right: number
  bottom: number
  left: number
}

/** What feeds crop or cover at the edges of any post. */
const EDGE = 0.06

/**
 * The part of a frame that stays clear of platform chrome. Full-screen vertical video loses the
 * top to the account bar and the bottom to captions and buttons; everything else keeps an even
 * margin for rounded corners and cropped previews.
 */
export function safeZone(format: Format): SafeZone {
  const fullScreenVertical = format.height / format.width > 1.6
  if (fullScreenVertical) return { top: 0.14, right: EDGE, bottom: 0.2, left: EDGE }
  return { top: EDGE, right: EDGE, bottom: EDGE, left: EDGE }
}
