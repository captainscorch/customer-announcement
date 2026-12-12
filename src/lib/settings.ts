/**
 * What a user can dial in for one video. The engine reads these; a scene may ignore
 * the fields that do not apply to it.
 */
export interface Settings {
  /** Which scene from the engine's registry renders the video. */
  sceneId: string
  /** 0.6 – 1.4. At 1 the logo is fitted automatically by its area. */
  logoScale: number
  /** Draw in the logo's own colours, or in one colour of tldraw's palette. */
  colorSource: 'logo' | 'palette'
  /** A tldraw colour name such as `black` or `blue`, used when `colorSource` is `palette`. */
  paletteColor: string
  theme: 'light' | 'dark'
  speed: 'calm' | 'normal' | 'lively'
  /** tldraw's own style values for the strokes. */
  strokeSize: 's' | 'm' | 'l' | 'xl'
  fill: 'none' | 'semi' | 'solid' | 'pattern'
  dash: 'draw' | 'solid' | 'dashed' | 'dotted'
  showCursors: boolean
  /** Up to three names for the collaborator cursors. */
  collaborators: string[]
  /** One short line under the logo, at most 40 characters. Empty for none. */
  caption: string
  showToolbar: boolean
  /** tldraw's "made with tldraw" badge in the bottom right corner, as the sender's mark. */
  showTldrawMark: boolean
  tileShadow: 'off' | 'soft' | 'strong'
  /** Ids of the export formats, see `FORMATS`. */
  formats: string[]
}

export const MAX_CAPTION_LENGTH = 40
export const MAX_COLLABORATORS = 3

export const DEFAULT_SETTINGS: Settings = {
  sceneId: 'sketch',
  logoScale: 1,
  colorSource: 'logo',
  paletteColor: 'black',
  theme: 'light',
  speed: 'normal',
  strokeSize: 'm',
  fill: 'pattern',
  dash: 'draw',
  showCursors: true,
  collaborators: ['Steve', 'Lu', 'Peter'],
  caption: '',
  showToolbar: true,
  showTldrawMark: true,
  tileShadow: 'soft',
  formats: ['square', 'vertical', 'landscape'],
}
