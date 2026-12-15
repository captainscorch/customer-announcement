import type { PreparedLogo } from '../lib/logo'
import { isLightLogo } from './palette'

/**
 * What an uploader should know before exporting; the engine renders all of these, it only says so.
 * - `light`: light on transparency, lost on the light canvas.
 * - `tile`: opaque background; drawn as a tile, or with a plain backdrop cut from the edge (enclosed backdrop stays).
 * - `faint`: hairlines under 1.5 px, lost to compression.
 * - `intricate`: too many parts to draw in time; the largest are drawn, the rest come with the logo (`planStrokes`).
 * - `lowRes`: fewer pixels than shown, so blurred.
 */
export type LogoWarning = 'light' | 'tile' | 'faint' | 'intricate' | 'lowRes'

/** The mean width of the logo's ink under which it counts as hairlines, as a share of its longer side: 1.5 px of a logo shown 500 px wide. */
const FAINT = 0.003
/** Above this many contours not all are drawn one by one; the sample logos have 6 to 40. */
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

/** Whether an SVG has live text: it renders in whatever font the browser has, maybe not the designer's. */
export function hasLiveText(svg: string): boolean {
  return /<text[\s>]/i.test(svg)
}
