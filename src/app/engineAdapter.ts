/**
 * The one place where the app meets the video engine in `src/engine/`.
 *
 * The UI asks five things of it: which scenes exist, how a frame is previewed, how a poster is
 * rendered, how videos are exported and where a format's safe zone lies. Everything else about the
 * engine stays behind this file.
 */
import { DEFAULT_THEME, getColorValue } from 'tldraw'
import * as engine from '../engine'
import { canExportVideo, coverNameFor } from '../lib/export'
import type { PreparedLogo } from '../lib/logo'
import { SCENE_IDS, type PaletteColor, type SceneId, type Settings } from '../lib/settings'
import { COVER_FORMAT, needsCover, type Format } from '../lib/types'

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

// ── Colours ──

/** The hex value tldraw draws a palette colour with in the given theme. */
export function paletteColorValue(color: PaletteColor, theme: Settings['theme']): string {
  return getColorValue(DEFAULT_THEME.colors[theme], color, 'solid')
}

/**
 * The theme the video is rendered in: the chosen one, unless the logo would be lost on it
 * (a black wordmark on the dark canvas) and the other theme shows it.
 */
export function renderedTheme(settings: Settings, logo: PreparedLogo | null): Settings['theme'] {
  return engine.legibleTheme(settings.theme, logo)
}

/** The canvas colour of a theme. */
export function canvasColor(theme: Settings['theme']): string {
  return DEFAULT_THEME.colors[theme].background
}

// ── Preview ──

/** A live preview of one format, filling the box it is put in. The caller gives that box the format's ratio. */
export const ScenePreview = engine.ScenePreview

// ── Safe zone ──

/**
 * The part of a format that stays clear of platform chrome, as margins in shares of its width and
 * height. The engine composes by it, so the guide the editor draws is the one the video follows.
 */
export const safeZone = engine.safeZone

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
  fileName: string
  blob: Blob
}

export type ExportProgress =
  | { formatId: string; status: 'rendering'; fraction: number }
  | { formatId: string; status: 'done'; files: ExportedFile[] }
  | { formatId: string; status: 'error'; message: string }

export interface ExportOptions {
  /**
   * Also hand out the first frame of every video, the finished logo, as a PNG, and a 3:4 cover
   * with them if a vertical feed format is among the videos.
   */
  poster?: boolean
  signal?: AbortSignal
}

export function canExport(): boolean {
  return canExportVideo()
}

/** Whether an export of these formats comes with the 3:4 cover. */
export function exportsCover(formats: Format[], poster: boolean): boolean {
  return poster && needsCover(formats.map((format) => format.id))
}

/**
 * Renders one MP4 per format, one after the other, and reports on each through `onProgress`.
 * A format that fails is reported and skipped; the others still export. The cover, if there is
 * one, comes last and reports under the id of `COVER_FORMAT`.
 */
export async function exportVideos(
  project: ExportProject,
  formats: Format[],
  onProgress: (progress: ExportProgress) => void,
  options: ExportOptions = {},
): Promise<ExportedFile[]> {
  const { signal, poster = true } = options
  if (!project.logo) return []

  const filesOf = (result: engine.ExportedVideo): ExportedFile[] => {
    const formatId = result.format.id
    const files: ExportedFile[] = [{ formatId, kind: 'video', fileName: result.videoName, blob: result.video }]
    if (poster) files.push({ formatId, kind: 'poster', fileName: result.posterName, blob: result.poster })
    return files
  }

  const results = await engine.exportVideos(
    // A snapshot, so edits made while exporting do not change the output.
    { name: project.name, logo: project.logo, settings: structuredClone(project.settings) },
    formats,
    (progress) => {
      const formatId = progress.format.id
      if (progress.status === 'rendering') onProgress({ formatId, status: 'rendering', fraction: progress.progress })
      else if (progress.status === 'done') onProgress({ formatId, status: 'done', files: filesOf(progress.result) })
      else onProgress({ formatId, status: 'error', message: progress.message })
    },
    signal,
  )
  const files = results.flatMap(filesOf)

  if (exportsCover(formats, poster) && !signal?.aborted) {
    const formatId = COVER_FORMAT.id
    onProgress({ formatId, status: 'rendering', fraction: 0 })
    try {
      const blob = await engine.renderPoster({ logo: project.logo, settings: project.settings }, COVER_FORMAT)
      const cover: ExportedFile = { formatId, kind: 'poster', fileName: coverNameFor(project.name, COVER_FORMAT), blob }
      files.push(cover)
      onProgress({ formatId, status: 'done', files: [cover] })
    } catch (e) {
      onProgress({ formatId, status: 'error', message: (e as Error).message })
    }
  }
  return files
}
