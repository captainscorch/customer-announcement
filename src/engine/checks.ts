import type { PreparedLogo } from '../lib/logo'
import { isLightLogo } from './palette'

/**
 * What a logo does to a video that whoever uploads it should know before the
 * export. The engine renders every one of these without failing; it only says
 * so, and the settings can show a notice by it.
 *
 * - `light`: a light logo on transparency. It is lost on the light canvas;
 *   the dark canvas shows it. The video never changes its theme by itself.
 * - `tile`: the image came with an opaque background. Either it is shown
 *   whole, as a tile with round corners, and what is drawn is the tile's
 *   edge, not the mark on it; or a plain backdrop was taken away from the
 *   edge, and what the mark encloses stays as the file has it, since nobody
 *   can tell an enclosed backdrop from ink. A version on transparency builds
 *   the mark itself and says what is ink.
 * - `faint`: hairlines. The finished logo's lines are under a pixel and a
 *   half wide in the video and do not survive its compression, while the
 *   sketch of them is drawn in a pen of normal width.
 * - `intricate`: hundreds of separate parts. The pen cannot draw them one
 *   after the other in the time there is: it draws the largest it has time
 *   for, and the rest come with the finished logo (`planStrokes`).
 * - `lowRes`: fewer pixels than the video shows it with, so it is blurred.
 */
export type LogoWarning = 'light' | 'tile' | 'faint' | 'intricate' | 'lowRes'

/** The mean width of the logo's ink under which it counts as hairlines, as a share of its longer side: 1.5 px of a logo shown 500 px wide. */
const FAINT = 0.003
/** More contours than this are not drawn one by one any more. The sample logos have 6 to 40. */
const INTRICATE = 200
/** A logo is shown up to about 800 px wide in a 1080p video; under half of that it is visibly soft. */
const LOW_RES = 400

/** The warnings for a logo, in the order above. Empty for a logo that needs none, and for no logo. */
export function logoWarnings(logo: PreparedLogo | null): LogoWarning[] {
  if (!logo) return []
  const warnings: LogoWarning[] = []
  if (isLightLogo(logo)) warnings.push('light')
  if (logo.isTile || logo.hasBackdrop) warnings.push('tile')
  const { contours, width, height } = logo.trace
  // Ink is what the outlines enclose less what the counters take out; over half its edge that is its mean width.
  const ink = contours.reduce((sum, contour) => sum + (contour.depth % 2 ? -contour.area : contour.area), 0)
  const edge = contours.reduce((sum, contour) => sum + contour.length, 0)
  if (!logo.isTile && edge > 0 && (2 * ink) / edge / Math.max(width, height) < FAINT) warnings.push('faint')
  if (contours.length > INTRICATE) warnings.push('intricate')
  if (Math.max(logo.width, logo.height) < LOW_RES) warnings.push('lowRes')
  return warnings
}

/**
 * Whether an SVG's source has text that is not converted to outlines. Such a
 * logo is set in whatever font the browser that opens it has for the name,
 * so the video may show another typeface than the designer's.
 */
export function hasLiveText(svg: string): boolean {
  return /<text[\s>]/i.test(svg)
}
