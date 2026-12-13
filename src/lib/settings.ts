import { isDark } from './color'
import { FORMATS } from './types'

/**
 * The video styles, in the order the app shows them: on the empty dashboard, in the editor's style
 * picker. The first is the one a new video starts in. An id the engine has no scene for is left
 * out of every picker (`scenes` in `src/app/engineAdapter.ts`), so a style can be named here
 * before the engine brings it: `canvas-plus` is a second Canvas, to compare the first with.
 */
export const SCENE_IDS = ['canvas', 'canvas-plus', 'together', 'sketch', 'make-real', 'zoom-out', 'connect'] as const
export type SceneId = (typeof SCENE_IDS)[number]

/** tldraw's twelve palette colors, in the order of its style panel. */
export const PALETTE_COLORS = [
  'black',
  'grey',
  'light-violet',
  'violet',
  'blue',
  'light-blue',
  'yellow',
  'orange',
  'green',
  'light-green',
  'light-red',
  'red',
] as const
export type PaletteColor = (typeof PALETTE_COLORS)[number]

export const COLOR_SOURCES = ['logo', 'palette'] as const
export const THEMES = ['light', 'dark'] as const
/** The engine's values, see `LOGO_INKS` in `src/engine/ink.ts`. */
export const LOGO_INKS = ['original', 'ink'] as const
export const SPEEDS = ['calm', 'normal', 'lively'] as const
export const STROKE_SIZES = ['s', 'm', 'l', 'xl'] as const
export const FILLS = ['none', 'semi', 'solid', 'pattern'] as const
export const DASHES = ['draw', 'solid', 'dashed', 'dotted'] as const
/** On or off. A third, stronger shadow was a quarter more blur and reach, and nobody could tell it from soft. */
export const TILE_SHADOWS = ['off', 'soft'] as const

/**
 * What a user can dial in for one video. The engine reads these; a scene may ignore
 * the fields that do not apply to it.
 */
export interface Settings {
  /** Which scene from the engine's registry renders the video. */
  sceneId: SceneId
  /**
   * The customer's name as the video shows it: on the name tag of the cursor that draws the logo
   * and on a sticky note. Stored empty while it follows the logo, and a name that is stored was
   * typed in by hand; the editor fills the logo's name in before the engine reads it, see
   * `withCustomerName`.
   */
  customerName: string
  /** 0.6 – 1.4. At 1 the logo is fitted automatically by its area. */
  logoScale: number
  /** Draw in the logo's own colors, or in one color of tldraw's palette. */
  colorSource: (typeof COLOR_SOURCES)[number]
  /** A tldraw color name such as `black` or `blue`, used when `colorSource` is `palette`. */
  paletteColor: PaletteColor
  theme: (typeof THEMES)[number]
  /**
   * The logo as it was uploaded, or in one color, tldraw's black. Only a logo of one color can
   * be shown in ink; for any other the engine leaves it as it is. A new logo starts as `original`.
   */
  logoInk: (typeof LOGO_INKS)[number]
  speed: (typeof SPEEDS)[number]
  /** tldraw's own style values for the strokes. */
  strokeSize: (typeof STROKE_SIZES)[number]
  fill: (typeof FILLS)[number]
  dash: (typeof DASHES)[number]
  showCursors: boolean
  /** Three names for the collaborators, by position. An empty one leaves that person unnamed or off the canvas. */
  collaborators: string[]
  /** One short line under the logo, at most 40 characters. Empty for none. */
  caption: string
  showToolbar: boolean
  /** tldraw's "made with tldraw" badge in the bottom right corner, as the sender's mark. Off unless asked for. */
  showTldrawMark: boolean
  tileShadow: (typeof TILE_SHADOWS)[number]
  /** Ids of the export formats, see `FORMATS`. */
  formats: string[]
}

export const MAX_CAPTION_LENGTH = 40
/**
 * What the field takes. The name stands on a cursor's tag, which tldraw makes at most 120 px wide:
 * about 18 characters. The engine cuts a wider name at a word (`fitNameTag`), so the field may take
 * more and says what the tag will show.
 */
export const MAX_CUSTOMER_NAME_LENGTH = 32
export const MAX_COLLABORATORS = 3
export const MAX_COLLABORATOR_NAME_LENGTH = 16
export const LOGO_SCALE_MIN = 0.6
export const LOGO_SCALE_MAX = 1.4
/** One percent: fine enough to sit beside a mark, and the marks pull the thumb in. */
export const LOGO_SCALE_STEP = 0.01
/** The sizes the slider marks and snaps to. */
export const LOGO_SCALE_MARKS = [
  { value: 0.8, label: 'S', name: 'Small' },
  { value: 1, label: 'M', name: 'Medium' },
  { value: 1.2, label: 'L', name: 'Large' },
] as const
/** How close to a mark a dragged thumb or a scrolled size is pulled onto it. */
export const LOGO_SCALE_SNAP = 0.03

export const DEFAULT_SETTINGS: Settings = {
  sceneId: SCENE_IDS[0],
  customerName: '',
  logoScale: 1,
  colorSource: 'logo',
  paletteColor: 'black',
  theme: 'light',
  logoInk: 'original',
  speed: 'normal',
  strokeSize: 'm',
  fill: 'pattern',
  // Solid, not tldraw's hand-drawn "draw": a logo's contours look cleaner without the wobble.
  dash: 'solid',
  showCursors: true,
  collaborators: ['Steve', 'Lu', 'Peter'],
  caption: '',
  showToolbar: true,
  showTldrawMark: false,
  tileShadow: 'soft',
  formats: ['landscape', 'portrait', 'square'],
}

export function clampLogoScale(value: number): number {
  const stepped = Math.round(value / LOGO_SCALE_STEP) * LOGO_SCALE_STEP
  return Number(Math.max(LOGO_SCALE_MIN, Math.min(LOGO_SCALE_MAX, stepped)).toFixed(2))
}

/**
 * The size for a position that was scrolled to: a mark while the position is within
 * `LOGO_SCALE_SNAP` of it, the nearest step otherwise. The position itself moves on freely, so
 * scrolling further leaves the mark again.
 */
export function magneticLogoScale(position: number): number {
  const mark = LOGO_SCALE_MARKS.find((mark) => Math.abs(mark.value - position) <= LOGO_SCALE_SNAP)
  return mark ? mark.value : clampLogoScale(position)
}

/** Keeps a caption on one line and inside the limit. */
export function cleanCaption(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, ' ').slice(0, MAX_CAPTION_LENGTH)
}

/** Keeps a name on one line and inside the limit. */
export function cleanCustomerName(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, ' ').slice(0, MAX_CUSTOMER_NAME_LENGTH)
}

/** A name that is read from somewhere, inside the limit: cut after a whole word, never in one. */
function nameWithin(value: string): string {
  const line = value.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  if (line.length <= MAX_CUSTOMER_NAME_LENGTH) return line
  const cut = line.slice(0, MAX_CUSTOMER_NAME_LENGTH + 1).replace(/\s+\S*$/, '')
  return cut || line.slice(0, MAX_CUSTOMER_NAME_LENGTH)
}

/** The title a video has before it is given one. It is nobody's name. */
export const UNTITLED = 'Untitled'

/** What a logo's file name says after the name: "acme-logo_final-rgb.svg". Only taken off the end. */
const FILE_NAME_SUFFIXES = new Set([
  'logo',
  'logos',
  'logotype',
  'wordmark',
  'lockup',
  'icon',
  'symbol',
  'final',
  'rgb',
  'cmyk',
  'color',
  'colour',
  'black',
  'white',
  'dark',
  'light',
  'mono',
  'primary',
  'horizontal',
  'vertical',
  'stacked',
  'transparent',
  'svg',
  'png',
  'copy',
])
/** File names that name the file and nobody: "image.png", "Frame 12.png", "Untitled-1.svg". */
const FILE_NAME_NOBODY = new Set(['logo', 'image', 'img', 'frame', 'group', 'vector', 'layer', 'artboard', 'asset', 'file', 'download', 'export', 'untitled', 'unnamed', 'screenshot'])
/** A version, a size or a count: "2", "v3", "2x", "512x512", "400px". */
const FILE_NAME_NUMBER = /^(v?\d+|@?\d+x|\d+x\d+|\d+px)$/i

/**
 * The customer a logo file is named after: "blackrock.svg" gives "Blackrock", "luma-ai_logo.png"
 * gives "Luma AI". A word that has capitals keeps them. Empty if the file name names nobody.
 */
export function nameFromLogoFile(fileName: string | null | undefined): string {
  if (!fileName) return ''
  const words = fileName
    .replace(/\.[a-z0-9]+$/i, '')
    .split(/[\s._\-+@()[\]]+/)
    .filter(Boolean)
  const says = (word: string) => !FILE_NAME_SUFFIXES.has(word.toLowerCase()) && !FILE_NAME_NUMBER.test(word)
  while (words.length && !says(words[words.length - 1])) words.pop()
  if (!words.length || FILE_NAME_NOBODY.has(words[0].toLowerCase())) return ''
  const name = words.map((word) => (word === 'ai' ? 'AI' : word === word.toLowerCase() ? word[0].toUpperCase() + word.slice(1) : word)).join(' ')
  return nameWithin(name)
}

/**
 * The customer's name a video shows: the one typed in, or else the logo's (`fromLogo`, a sample's
 * name or what `nameFromLogoFile` reads), or else the video's title.
 */
export function customerNameFor(settings: Settings, title: string, fromLogo = ''): string {
  const typed = settings.customerName.trim()
  if (typed) return typed
  if (fromLogo.trim()) return nameWithin(fromLogo)
  const fromTitle = title.trim()
  return fromTitle === UNTITLED ? '' : nameWithin(fromTitle)
}

/** The settings as the engine reads them: with the customer's name filled in. */
export function withCustomerName(settings: Settings, title: string, fromLogo = ''): Settings {
  const customerName = customerNameFor(settings, title, fromLogo)
  return customerName === settings.customerName ? settings : { ...settings, customerName }
}

/** The prototype stored the logo size as a share of the frame's short side, 0.34 by default. */
const LEGACY_LOGO_SCALE = 0.34

/** True for settings saved by the prototype, before scenes existed. */
export function isLegacySettings(raw: unknown): boolean {
  return !raw || typeof raw !== 'object' || !('sceneId' in raw)
}

/**
 * Turns whatever is stored into valid settings: fills in what is missing, drops what is out of
 * bounds and carries the prototype's logo size, caption, theme and formats over.
 */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  const legacy = isLegacySettings(raw)

  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback
  const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback)

  let logoScale = typeof r.logoScale === 'number' && Number.isFinite(r.logoScale) ? r.logoScale : d.logoScale
  if (legacy && typeof r.logoScale === 'number') logoScale = r.logoScale / LEGACY_LOGO_SCALE

  const caption = legacy ? r.captionText : r.caption
  const legacyTheme = typeof r.bgColor === 'string' && isDark(r.bgColor) ? 'dark' : 'light'

  // A format that no longer exists (the prototype's 1280 × 720 and 1.91:1) is dropped without a word.
  const known = new Set(FORMATS.map((f) => f.id))
  const formats = Array.isArray(r.formats)
    ? [...new Set(r.formats.filter((id): id is string => typeof id === 'string' && known.has(id)))]
    : d.formats

  // One name per person, by position: an empty one stays empty. A list without any name is read
  // as never set, so a project always comes back with people in it.
  const stored = Array.isArray(r.collaborators)
    ? r.collaborators.slice(0, MAX_COLLABORATORS).map((name) => (typeof name === 'string' ? name.trim().slice(0, MAX_COLLABORATOR_NAME_LENGTH) : ''))
    : []
  const collaborators = stored.some(Boolean)
    ? Array.from({ length: MAX_COLLABORATORS }, (_, i) => stored[i] ?? '')
    : d.collaborators

  return {
    sceneId: oneOf(r.sceneId, SCENE_IDS, d.sceneId),
    customerName: typeof r.customerName === 'string' ? cleanCustomerName(r.customerName) : d.customerName,
    logoScale: clampLogoScale(logoScale),
    colorSource: oneOf(r.colorSource, COLOR_SOURCES, d.colorSource),
    paletteColor: oneOf(r.paletteColor, PALETTE_COLORS, d.paletteColor),
    theme: oneOf(r.theme, THEMES, legacy ? legacyTheme : d.theme),
    logoInk: oneOf(r.logoInk, LOGO_INKS, d.logoInk),
    speed: oneOf(r.speed, SPEEDS, d.speed),
    strokeSize: oneOf(r.strokeSize, STROKE_SIZES, d.strokeSize),
    fill: oneOf(r.fill, FILLS, d.fill),
    dash: oneOf(r.dash, DASHES, d.dash),
    showCursors: flag(r.showCursors, d.showCursors),
    collaborators,
    caption: typeof caption === 'string' ? cleanCaption(caption) : d.caption,
    showToolbar: flag(r.showToolbar, d.showToolbar),
    showTldrawMark: flag(r.showTldrawMark, d.showTldrawMark),
    // A video saved with the strong shadow, which is gone, keeps a shadow.
    tileShadow: r.tileShadow === 'strong' ? 'soft' : oneOf(r.tileShadow, TILE_SHADOWS, d.tileShadow),
    formats,
  }
}
