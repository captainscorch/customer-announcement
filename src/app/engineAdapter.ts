/**
 * The one place where the app meets the video engine in `src/engine/`.
 *
 * The UI asks five things of it: which scenes exist, how a frame is previewed, how a poster is
 * rendered, how videos are exported and where a format's safe zone lies. Everything else about the
 * engine stays behind this file.
 */
import { DEFAULT_THEME } from 'tldraw'
import * as engine from '../engine'
import {
  canEncodeVideoType,
  canExportVideo,
  coverNameFor,
  DEFAULT_IMAGE_TYPE,
  DEFAULT_VIDEO_TYPE,
  IMAGE_TYPES,
  imageTypeOf,
  posterNameFor,
  VIDEO_TYPES,
  type ImageType,
  type VideoType,
} from '../lib/export'
import type { PreparedLogo } from '../lib/logo'
import { SCENE_IDS, type SceneId, type Settings } from '../lib/settings'
import { COVER_FORMAT, needsCover, type Format } from '../lib/types'
import { toWebp } from '../lib/webp'

// ── Scenes ──

export interface SceneOption {
  id: SceneId
  name: string
}

/** Every style the app offers, in the order of `SCENE_IDS`. The engine brings the names. */
export const scenes: SceneOption[] = SCENE_IDS.flatMap((id) => {
  const scene = engine.scenes.find((s) => s.id === id)
  return scene ? [{ id, name: scene.name }] : []
})

export function getScene(id: SceneId): SceneOption {
  return scenes.find((s) => s.id === id) ?? scenes[0]
}

// ── Colors ──

/** Whether Canvas can set one part of the logo down finished: the logo comes apart between words or mark and wordmark. */
export const hasCleanCut = engine.hasCleanCut

/** The canvas color of a theme. */
export function canvasColor(theme: Settings['theme']): string {
  return DEFAULT_THEME.colors[theme].background
}

// ── Logo notices ──

/**
 * What the editor may say about a logo. The engine's warnings, and two it does not give: `dark`, a
 * dark logo on a dark canvas somebody chose, and `liveText`, which is read from the file.
 */
export type LogoNotice = engine.LogoWarning | 'dark' | 'liveText'

/** The most pressing first. Whether the logo can be seen at all comes before how it is drawn. */
const NOTICE_ORDER: LogoNotice[] = ['light', 'dark', 'tile', 'lowRes', 'liveText', 'intricate', 'faint']

/**
 * The one thing worth saying about a logo in a video with these settings, or null. The engine
 * renders every logo and never changes the theme by itself: it says what it sees (`logoWarnings`,
 * `isLostOn`), and the editor shows the first of it.
 */
export function logoNotice(logo: PreparedLogo | null, settings: Pick<Settings, 'theme' | 'logoInk'>): LogoNotice | null {
  if (!logo) return null
  const found = new Set<LogoNotice>(engine.logoWarnings(logo))
  // In ink the logo is tldraw's black, which is dark on the light canvas and light on the dark one: it is never lost.
  if (isInked(logo, settings)) found.delete('light')
  // On the dark canvas a light logo is where it belongs. A dark one is lost there instead.
  else if (settings.theme === 'dark') {
    found.delete('light')
    if (engine.isLostOn(logo, 'dark')) found.add('dark')
  }
  if (logo.hasLiveText) found.add('liveText')
  return NOTICE_ORDER.find((notice) => found.has(notice)) ?? null
}

// ── Logo color ──

/**
 * Whether a logo can be shown in one color, tldraw's black (`settings.logoInk: 'ink'`): it is one
 * color already, a white, a black or a single-color mark. A logo of several colors would become
 * a silhouette, and an image shown as a tile a black rectangle. The engine decides
 * (`src/engine/ink.ts`), so the row, the notice and the video agree.
 */
export const canInk: (logo: PreparedLogo | null) => boolean = engine.canInk

/** Whether the video shows the logo in ink: it is asked for, and the logo can be. */
export function isInked(logo: PreparedLogo | null, settings: Pick<Settings, 'logoInk'>): boolean {
  return settings.logoInk === 'ink' && canInk(logo)
}

// ── License ──

/** Whether the tldraw SDK runs without a valid license key, as its editors report it. */
export const useUnlicensed = engine.useUnlicensed

// ── Preview ──

/** A live preview of one format, filling the box it is put in. The caller gives that box the format's ratio. */
export const ScenePreview = engine.ScenePreview

/** One loop position for several previews: the overview plays every format on it, frame for frame together. */
export const createLoopClock = engine.createLoopClock
export type LoopClock = engine.LoopClock

// ── Safe zone ──

/**
 * The part of a format that stays clear of platform chrome, as margins in shares of its width and
 * height. The engine composes by it, so the guide the editor draws is the one the video follows.
 */
export const safeZone = engine.safeZone

/**
 * The size, in CSS pixels, of the tldraw editor a format's frames are rendered in. What tldraw lays out in that
 * editor, its license notice for one, shows in a preview at the preview's width divided by this one.
 */
export const stageSize = (format: Format) => {
  const { width, height } = engine.stageLayout(format)
  return { width, height }
}

// ── Poster ──

export interface PosterOptions {
  logo: PreparedLogo | null
  /** `settings.sceneId` picks the scene. */
  settings: Settings
  format: Format
  /** Output width in pixels. Defaults to the format's full width. */
  width?: number
}

/** The finished-logo frame as a PNG. */
export function renderPoster({ logo, settings, format, width }: PosterOptions): Promise<Blob> {
  return engine.renderPoster({ logo, settings }, format, { width })
}

// ── Export ──

export interface ExportProject {
  name: string
  settings: Settings
  logo: PreparedLogo | null
}

export interface ExportedFile {
  formatId: string
  kind: 'video' | 'poster'
  /** The file type as a button says it: MP4, WebM, PNG, WebP. */
  label: string
  fileName: string
  blob: Blob
}

export type ExportProgress =
  /** Before the first frame: the engine sets up a tldraw editor for the format and renders its poster. */
  | { formatId: string; status: 'preparing' }
  /** Frames flow. `fraction` is the share that is encoded. */
  | { formatId: string; status: 'rendering'; fraction: number }
  | { formatId: string; status: 'done'; files: ExportedFile[] }
  | { formatId: string; status: 'error'; message: string }

export interface ExportOptions {
  /**
   * Also hand out the first frame of every video, the finished logo, as an image, and a 3:4 cover
   * with them if 4:5 or 9:16 is among the videos.
   */
  poster?: boolean
  /** The file the videos are written as. MP4 unless asked otherwise. */
  video?: VideoType
  /** The file the posters and the cover are written as. PNG unless asked otherwise. */
  image?: ImageType
  signal?: AbortSignal
}

export function canExport(): boolean {
  return canExportVideo()
}

export { DEFAULT_IMAGE_TYPE, DEFAULT_VIDEO_TYPE, IMAGE_TYPES, VIDEO_TYPES, type ImageType, type VideoType }

/** The video types this browser can encode. Safari, for one, has H.264 and no VP9 encoder. */
export async function exportableVideoTypes(): Promise<VideoType[]> {
  const types = Object.keys(VIDEO_TYPES) as VideoType[]
  const able = await Promise.all(types.map((type) => canEncodeVideoType(type)))
  return types.filter((_, i) => able[i])
}

/** Whether an export of these formats comes with the 3:4 cover. */
export function exportsCover(formats: Format[], poster: boolean): boolean {
  return poster && needsCover(formats.map((format) => format.id))
}

/**
 * Renders one video per format, one after the other, and reports on each through `onProgress`.
 * A format that fails is reported and skipped; the others still export. The cover, if there is
 * one, comes last and reports under the id of `COVER_FORMAT`.
 */
export async function exportVideos(
  project: ExportProject,
  formats: Format[],
  onProgress: (progress: ExportProgress) => void,
  options: ExportOptions = {},
): Promise<ExportedFile[]> {
  const { signal, poster = true, video = DEFAULT_VIDEO_TYPE, image = DEFAULT_IMAGE_TYPE } = options
  if (!project.logo) return []

  /**
   * A poster as the type that was asked for. The engine's canvas writes a PNG, in every browser;
   * a WebP is encoded from that PNG's pixels. Should the encoder fail to load, the PNG is handed
   * out, and named as one.
   */
  const posterFile = async (png: Blob, formatId: string, nameFor: (type: ImageType) => string): Promise<ExportedFile> => {
    let blob = png
    if (image === 'webp') {
      blob = await toWebp(png, IMAGE_TYPES.webp.quality ?? 1).catch((e) => {
        console.warn('[export] WebP could not be encoded, the poster stays a PNG.', e)
        return png
      })
    }
    const written = imageTypeOf(blob)
    return { formatId, kind: 'poster', label: IMAGE_TYPES[written].label, fileName: nameFor(written), blob }
  }

  const filesOf = async (result: engine.ExportedVideo): Promise<ExportedFile[]> => {
    const formatId = result.format.id
    const files: ExportedFile[] = [
      { formatId, kind: 'video', label: VIDEO_TYPES[video].label, fileName: result.videoName, blob: result.video },
    ]
    if (poster) files.push(await posterFile(result.poster, formatId, (type) => posterNameFor(project.name, result.format, type)))
    return files
  }

  // A format is done when its poster is encoded too; the engine renders the next one meanwhile.
  const done: Promise<ExportedFile[]>[] = []
  await engine.exportVideos(
    // A snapshot, so edits made while exporting do not change the output.
    { name: project.name, logo: project.logo, settings: structuredClone(project.settings) },
    formats,
    (progress) => {
      const formatId = progress.format.id
      // The engine reports a format as rendering from the start, at zero. Until the first frame is
      // encoded that is preparation, and the dialog says so instead of showing an empty bar.
      if (progress.status === 'rendering') {
        onProgress(progress.progress > 0 ? { formatId, status: 'rendering', fraction: progress.progress } : { formatId, status: 'preparing' })
      }
      else if (progress.status === 'done') {
        done.push(
          filesOf(progress.result).then((files) => {
            onProgress({ formatId, status: 'done', files })
            return files
          }),
        )
      } else onProgress({ formatId, status: 'error', message: progress.message })
    },
    { video, image: 'png', signal },
  )
  const files = (await Promise.all(done)).flat()

  if (exportsCover(formats, poster) && !signal?.aborted) {
    const formatId = COVER_FORMAT.id
    // A still has no frames to count.
    onProgress({ formatId, status: 'preparing' })
    try {
      const png = await engine.renderPoster({ logo: project.logo, settings: project.settings }, COVER_FORMAT)
      const cover = await posterFile(png, formatId, (type) => coverNameFor(project.name, COVER_FORMAT, type))
      files.push(cover)
      onProgress({ formatId, status: 'done', files: [cover] })
    } catch (e) {
      onProgress({ formatId, status: 'error', message: (e as Error).message })
    }
  }
  return files
}
