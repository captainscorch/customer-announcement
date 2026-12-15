import { DEFAULT_THEME, type TLDefaultColorStyle, type TLThemes } from 'tldraw'
import { hexToRgb, mix } from '../lib/color'
import { lowContrastShare, type PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { MAX_LOGO_COLORS } from './trace'

/** The logo's exact colors as theme entries: valid `color` props, so strokes use the brand's hex values. */
function logoColorKey(index: number): TLDefaultColorStyle {
  return `logo-${index + 1}` as TLDefaultColorStyle
}

/** A contour's `color` prop: always the logo's own; a sketch in another color would visibly change at the resolve. */
export function strokeColor(colorIndex: number): TLDefaultColorStyle {
  return logoColorKey(colorIndex)
}

/**
 * tldraw's theme plus `logo-1` to `logo-12`, all twelve always (black where unused): tldraw keeps one list of valid
 * color names per page, replaced by each editor that mounts, so a stage with fewer names would break another's writes.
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

/** Whether over a fifth of a logo is hard to tell from the canvas. A tile never is: it stands on its own ground. */
export function isLostOn(logo: PreparedLogo | null, theme: Settings['theme']): boolean {
  if (!logo || logo.isTile) return false
  return lowContrastShare(logo, hexToRgb(canvasColor(theme))) > LOST
}

/** Whether a logo is light on transparency. The engine only says so; switching to the dark canvas is the user's choice. */
export function isLightLogo(logo: PreparedLogo | null): boolean {
  if (!logo || !isLostOn(logo, 'light')) return false
  return lowContrastShare(logo, hexToRgb(canvasColor('dark'))) < lowContrastShare(logo, hexToRgb(canvasColor('light')))
}
