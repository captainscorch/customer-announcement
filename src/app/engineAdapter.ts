/**
 * The one place where the app meets the video engine in `src/engine/`.
 *
 * The UI asks four things of it: which scenes exist, how a frame is previewed, how a poster is
 * rendered and how videos are exported. Everything else about the engine stays behind this file.
 */
import { DEFAULT_THEME, getColorValue } from 'tldraw'
import * as engine from '../engine'
import { canExportVideo } from '../lib/export'
import type { PreparedLogo } from '../lib/logo'
import { SCENE_IDS, type PaletteColor, type SceneId, type Settings } from '../lib/settings'
import type { Format } from '../lib/types'

// ── Scenes ──

export interface SceneOption {
  id: SceneId
  name: string
  /** False for a style the app knows about but the engine does not render yet. */
  available: boolean
}

/** Names for styles that are planned; a registered scene brings its own. */
const PLANNED_NAMES: Record<SceneId, string> = { sketch: 'Sketch', together: 'Together', canvas: 'Canvas' }

/** Every style the app offers, in order. A scene becomes available by being registered in the engine. */
export const scenes: SceneOption[] = SCENE_IDS.map((id) => {
  const scene = engine.scenes.find((s) => s.id === id)
  return { id, name: scene?.name ?? PLANNED_NAMES[id], available: !!scene }
})

export function getScene(id: SceneId): SceneOption {
  return scenes.find((s) => s.id === id) ?? scenes[0]
}

/** The scene a project renders with: its own, or the first available one if the engine does not have it. */
export function availableSceneId(id: SceneId): SceneId {
  return getScene(id).available ? id : (scenes.find((s) => s.available)?.id ?? id)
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
  /** Also hand out the first frame of every video, the finished logo, as a PNG. */
  poster?: boolean
  signal?: AbortSignal
}

export function canExport(): boolean {
  return canExportVideo()
}

/**
 * Renders one MP4 per format, one after the other, and reports on each through `onProgress`.
 * A format that fails is reported and skipped; the others still export.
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
  return results.flatMap(filesOf)
}
