import type { Format } from '../lib/types'

/**
 * tldraw is laid out at half the export size and painted at 2×, so its real UI
 * (toolbar, style panel, cursors) is large enough to read in a feed.
 */
export const RENDER_SCALE = 2

export interface StageLayout {
  /** Size of the stage in CSS pixels. */
  width: number
  height: number
  /** Export pixels per CSS pixel. */
  scale: number
  /**
   * Space kept free above and below the editor, in CSS pixels. Stories and
   * Reels cover the top and bottom of a 9:16 clip with their own interface,
   * so tldraw's UI moves inside that zone. The stage is filled with the
   * canvas colour, so the inset is invisible.
   */
  inset: { top: number; bottom: number }
}

export function stageLayout(format: Format): StageLayout {
  const width = format.width / RENDER_SCALE
  const height = format.height / RENDER_SCALE
  const isStory = format.width / format.height < 0.6
  return {
    width,
    height,
    scale: RENDER_SCALE,
    inset: isStory ? { top: Math.round(height * 0.14), bottom: Math.round(height * 0.2) } : { top: 0, bottom: 0 },
  }
}
