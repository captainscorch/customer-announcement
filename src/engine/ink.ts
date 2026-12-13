import { DEFAULT_THEME } from 'tldraw'
import { hexToRgb, type RGB } from '../lib/color'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'

/**
 * A logo in ink: the customer's mark in one colour, tldraw's black.
 *
 * A white logo is lost on the light canvas, and tldraw's posts are light. The
 * way out a brand itself offers for that is its one-colour version, and this
 * is it: every pixel of the logo takes the `black` of tldraw's palette and
 * keeps its opacity. The pen draws in the same black, so the sketch and the
 * logo it resolves into are one colour from the first stroke to the hold.
 * The black is the theme's: `#1d1d1d` on the light canvas, `#f2f2f2` on the
 * dark one, where tldraw's black is its white.
 *
 * The engine gets a logo as pixels, whether it was an SVG or a PNG, and inks
 * the pixels. For an SVG that is the picture one gets by rewriting every fill
 * and stroke to black, whatever way the file sets them (attributes, a style
 * sheet, inherited, a gradient), because only the colour changes and the
 * coverage stays. For a PNG it is the silhouette of its alpha; a plain white,
 * black or grey backdrop has been made transparent before (`openBackground`).
 *
 * - `original`: the logo as it was uploaded. The default.
 * - `ink`: the logo in tldraw's black. Only for a logo of one colour, see
 *   `canInk`; for any other the setting is ignored and the logo stays as it is.
 */
export const LOGO_INKS = ['original', 'ink'] as const
export type LogoInk = (typeof LOGO_INKS)[number]

/** The settings as the engine reads them: `logoInk` may be missing, which is `original`. */
type InkSettings = Settings & { logoInk?: LogoInk }

/** RGB distance within which two tones are one colour to the eye of whoever inks a logo: a black with a dark grey, not a black with a red. */
const ONE_COLOUR = 64
/** The share of a logo's pixels that may be another colour: what a resized edge or a compressed PNG leaves behind. */
const STRAY = 0.02

/**
 * Whether a logo can be shown in ink: it is one colour, or so near to one
 * that nothing is lost when it becomes one. That is the case for a white, a
 * black or a single-colour mark, light or not.
 *
 * False for a logo of several colours. In ink it would be a silhouette: two
 * shapes of different colours that touch become one shape, and the colours
 * are the brand. False for an image that is shown as a tile, which in ink
 * would be a black rectangle, and for no logo. False for an image that came
 * on an opaque backdrop: white enclosed by its mark may be backdrop or ink,
 * and in black a white lettering on a badge would be filled in. The logo is
 * never falsified; a transparent PNG or an SVG says what is ink.
 */
export function canInk(logo: PreparedLogo | null): boolean {
  if (!logo || logo.isTile || logo.hasBackdrop || !logo.samples.length) return false
  const middle = ([0, 1, 2] as const).map((channel) => {
    const values = logo.samples.map((pixel) => pixel[channel]).sort((a, b) => a - b)
    return values[values.length >> 1]
  }) as RGB
  const near = (pixel: RGB) => Math.hypot(pixel[0] - middle[0], pixel[1] - middle[1], pixel[2] - middle[2]) <= ONE_COLOUR
  const stray = logo.samples.filter((pixel) => !near(pixel)).length / logo.samples.length
  // A small part in another colour, the dot of an i, is a few pixels of the sample and a colour of its own in the trace.
  const { colors } = logo.trace
  return stray <= STRAY && (colors.length < 2 || colors.every((hex) => near(hexToRgb(hex))))
}

/** tldraw's black on a theme's canvas. */
function inkColor(theme: Settings['theme']): string {
  return DEFAULT_THEME.colors[theme].black.solid
}

const inked = new WeakMap<PreparedLogo, Map<string, PreparedLogo>>()

/**
 * A logo in ink for a theme: the same shape, size and contours, one colour.
 * Made once per logo and theme.
 */
function inkLogo(logo: PreparedLogo, theme: Settings['theme']): PreparedLogo {
  let known = inked.get(logo)
  if (!known) inked.set(logo, (known = new Map()))
  const hit = known.get(theme)
  if (hit) return hit

  const hex = inkColor(theme)
  const image = document.createElement('canvas')
  image.width = logo.image.width
  image.height = logo.image.height
  const ctx = image.getContext('2d')!
  ctx.drawImage(logo.image, 0, 0)
  // Where the logo is, and as much as it is there: the colour changes, the opacity of every pixel stays.
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = hex
  ctx.fillRect(0, 0, image.width, image.height)

  const rgb = hexToRgb(hex)
  const made: PreparedLogo = {
    ...logo,
    image,
    src: image.toDataURL('image/png'),
    brandColors: [],
    samples: logo.samples.map(() => rgb),
    outline: logo.outline.map(() => rgb),
    trace: { ...logo.trace, colors: [hex], contours: logo.trace.contours.map((contour) => (contour.color === 0 ? contour : { ...contour, color: 0 })) },
  }
  known.set(theme, made)
  return made
}

/**
 * The logo and the settings a scene gets. With `logoInk: 'ink'` and a logo
 * that can be inked, the logo is the inked one and the pen draws in tldraw's
 * black, whatever colour source is set: the option says what colour the logo
 * is, and a sketch in another colour would resolve into a logo that is not
 * the sketch's. Anything else passes through untouched.
 */
export function dressed(logo: PreparedLogo | null, settings: Settings): { logo: PreparedLogo | null; settings: Settings } {
  if (!logo || (settings as InkSettings).logoInk !== 'ink' || !canInk(logo)) return { logo, settings }
  return { logo: inkLogo(logo, settings.theme), settings: { ...settings, colorSource: 'palette', paletteColor: 'black' } }
}
