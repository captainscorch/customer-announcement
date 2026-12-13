import { DEFAULT_THEME, type TLDefaultColorStyle, type TLThemes } from 'tldraw'
import { hexToRgb, mix } from '../lib/color'
import { lowContrastShare, type PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { MAX_LOGO_COLORS } from './trace'

/**
 * The logo's exact colours as real entries of tldraw's palette. Keys added to
 * the theme show up in the style panel and are valid `color` props, so strokes
 * are drawn in the brand's own hex values instead of the nearest tldraw colour.
 */
export function logoColorKey(index: number): TLDefaultColorStyle {
  return `logo-${index + 1}` as TLDefaultColorStyle
}

/** The `color` prop for a contour, following the colour source setting. */
export function strokeColor(settings: Settings, colorIndex: number): TLDefaultColorStyle {
  if (settings.colorSource === 'logo') return logoColorKey(colorIndex)
  // An unknown name would fail tldraw's validation and take the editor down with it.
  const known = typeof (DEFAULT_THEME.colors.light as Record<string, unknown>)[settings.paletteColor] === 'object'
  return (known ? settings.paletteColor : 'black') as TLDefaultColorStyle
}

/**
 * tldraw's theme with the logo's colours added as `logo-1` to `logo-12`.
 *
 * All twelve names are always there, with tldraw's black standing in where the
 * logo has fewer colours. tldraw keeps one list of valid colour names for
 * every editor on the page, and each editor that mounts replaces the list with
 * the names of its own theme. A stage for a logo with two colours, or for no
 * logo, would so take `logo-3` away from a stage that is still drawing with
 * it, and that editor fails its next write. With the same names in every
 * theme, no stage can do that to another.
 */
export function logoThemes(logo: PreparedLogo | null): Partial<TLThemes> {
  const light: Record<string, unknown> = { ...DEFAULT_THEME.colors.light }
  const dark: Record<string, unknown> = { ...DEFAULT_THEME.colors.dark }
  for (let i = 0; i < MAX_LOGO_COLORS; i++) {
    const key = logoColorKey(i)
    const hex = logo?.trace.colors[i]
    if (!hex) {
      light[key] = DEFAULT_THEME.colors.light.black
      dark[key] = DEFAULT_THEME.colors.dark.black
      continue
    }
    // Same roles as tldraw's own colours: `solid` strokes, `pattern` hatches, `semi` tints.
    light[key] = {
      ...DEFAULT_THEME.colors.light.black,
      solid: hex,
      fill: hex,
      semi: mix(hex, '#ffffff', 0.86),
      pattern: mix(hex, '#ffffff', 0.2),
      linedFill: mix(hex, '#ffffff', 0.86),
      highlightSrgb: hex,
      highlightP3: hex,
    }
    dark[key] = {
      ...DEFAULT_THEME.colors.dark.black,
      solid: hex,
      fill: hex,
      semi: mix(hex, '#000000', 0.8),
      pattern: mix(hex, '#000000', 0.3),
      linedFill: mix(hex, '#000000', 0.8),
      highlightSrgb: hex,
      highlightP3: hex,
    }
  }
  return {
    default: { ...DEFAULT_THEME, colors: { light, dark } as unknown as TLThemes['default']['colors'] },
  }
}

/** The canvas colour of a theme, for the parts of the stage the editor does not cover. */
export function canvasColor(theme: Settings['theme']): string {
  return DEFAULT_THEME.colors[theme].background
}

/** Above this share of hard-to-see pixels a logo counts as lost on a canvas. */
const LOST = 0.2

/**
 * Whether a logo would be lost on a theme's canvas: more than a fifth of it
 * is hard to tell from the canvas colour, a black wordmark on the dark canvas
 * or a white one on the light.
 *
 * A logo that came without transparency and is shown as a tile is never lost:
 * it stands on its own ground, whatever that is. A white PNG is a white tile
 * on the light canvas, not a white logo.
 */
export function isLostOn(logo: PreparedLogo | null, theme: Settings['theme']): boolean {
  if (!logo || logo.isTile) return false
  return lowContrastShare(logo, hexToRgb(canvasColor(theme))) > LOST
}

/**
 * Whether a logo is a light one on transparency: lost on the light canvas,
 * and the dark canvas shows more of it.
 *
 * The engine only says so. A video is rendered in the theme that is set and
 * never in another one: tldraw's own posts are light, and a video that turns
 * dark by itself shows a canvas nobody chose. Whoever shows the settings can
 * warn by this and offer the dark canvas as a choice.
 */
export function isLightLogo(logo: PreparedLogo | null): boolean {
  if (!logo || !isLostOn(logo, 'light')) return false
  return lowContrastShare(logo, hexToRgb(canvasColor('dark'))) < lowContrastShare(logo, hexToRgb(canvasColor('light')))
}

/**
 * The theme a video is rendered in: the one that is set. It used to give the
 * other theme for a logo that was lost on the chosen one.
 *
 * @deprecated The engine no longer changes the theme. Ask `isLightLogo` or `isLostOn` and let the user choose.
 */
export function legibleTheme(theme: Settings['theme'], _logo: PreparedLogo | null): Settings['theme'] {
  return theme
}
