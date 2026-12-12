import { DEFAULT_THEME, type TLDefaultColorStyle, type TLThemes } from 'tldraw'
import { mix } from '../lib/color'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'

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

export function logoThemes(logo: PreparedLogo | null): Partial<TLThemes> {
  const light: Record<string, unknown> = { ...DEFAULT_THEME.colors.light }
  const dark: Record<string, unknown> = { ...DEFAULT_THEME.colors.dark }
  logo?.trace.colors.forEach((hex, i) => {
    const key = logoColorKey(i)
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
  })
  return {
    default: { ...DEFAULT_THEME, colors: { light, dark } as unknown as TLThemes['default']['colors'] },
  }
}

/** The canvas colour of a theme, for the parts of the stage the editor does not cover. */
export function canvasColor(theme: Settings['theme']): string {
  return DEFAULT_THEME.colors[theme].background
}
