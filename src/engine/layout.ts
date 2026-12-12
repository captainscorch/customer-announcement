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

export interface StageLayout {
  /** Size of the stage in CSS pixels. */
  width: number
  height: number
  /** Export pixels per CSS pixel. */
  scale: number
  /**
   * What a platform covers with its own interface, in CSS pixels from the top
   * and from the bottom: the account bar and the caption of a story or reel
   * on a 9:16 clip. Logo, caption and cursors stay between the two. tldraw's
   * toolbar does not: it sits at the bottom of the picture as it does in the
   * app, where a stage that ends at the safe zone left it floating at three
   * quarters of the height.
   */
  covered: { top: number; bottom: number }
}

export function stageLayout(format: Format): StageLayout {
  const scale = Math.min(format.width, format.height) / SHORT_SIDE
  const width = Math.round(format.width / scale)
  const height = Math.round(format.height / scale)
  const isStory = format.width / format.height < 0.6
  return {
    width,
    height,
    scale,
    covered: isStory ? { top: Math.round(height * 0.14), bottom: Math.round(height * 0.2) } : { top: 0, bottom: 0 },
  }
}
