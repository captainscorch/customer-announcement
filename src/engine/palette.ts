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
 * tldraw's theme with the logo's colours added as `logo-1` to `logo-4`.
 *
 * All four names are always there, with tldraw's black standing in where the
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
 * The theme a video is rendered in. A logo keeps its own colours, so a black
 * wordmark would vanish on the dark canvas and a white one on the light: when
 * more than a fifth of the logo is lost on the chosen theme and the other one
 * shows more of it, the video uses the other one.
 *
 * Not a light tile behind the logo: a tile turns every dark logo into a badge,
 * it would be the one shape on the canvas that no scene draws, and the strokes
 * that sketch the logo before it appears would still be black on black.
 */
export function legibleTheme(theme: Settings['theme'], logo: PreparedLogo | null): Settings['theme'] {
  if (!logo) return theme
  const other = theme === 'light' ? 'dark' : 'light'
  const here = lowContrastShare(logo, hexToRgb(canvasColor(theme)))
  if (here <= LOST) return theme
  return lowContrastShare(logo, hexToRgb(canvasColor(other))) < here ? other : theme
}
