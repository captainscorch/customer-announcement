import { encodeVideo, fileNameFor, posterNameFor } from '../lib/export'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { FRAME_COUNT, type Format } from '../lib/types'
import { getScene } from './scenes'
import { mountStage, stageKey, type Stage } from './stage'

/** What it takes to render a video: the app's project, reduced to what the engine reads. */
export interface RenderProject {
  name: string
  logo: PreparedLogo
  settings: Settings
}

export interface ExportedVideo {
  format: Format
  video: Blob
  videoName: string
  /** The first frame of the video as PNG, for the post's thumbnail. */
  poster: Blob
  posterName: string
}

export type ExportProgress =
  | { format: Format; status: 'rendering'; progress: number }
  | { format: Format; status: 'done'; result: ExportedVideo }
  | { format: Format; status: 'error'; message: string }

/**
 * Render one MP4 and one PNG poster per format, one format after the other.
 * Every video starts at the scene's poster frame, so frame 1 (what a feed shows
 * before playback) is the finished logo. A failed format is reported through
 * `onProgress` and does not stop the others; aborting the signal does.
 */
export async function exportVideos(
  project: RenderProject,
  formats: Format[],
  onProgress: (progress: ExportProgress) => void,
  signal?: AbortSignal,
): Promise<ExportedVideo[]> {
  const results: ExportedVideo[] = []
  for (const format of formats) {
    if (signal?.aborted) break
    try {
      onProgress({ format, status: 'rendering', progress: 0 })
      const result = await exportVideo(project, format, (progress) => onProgress({ format, status: 'rendering', progress }), signal)
      results.push(result)
      onProgress({ format, status: 'done', result })
    } catch (e) {
      if (signal?.aborted) break
      onProgress({ format, status: 'error', message: (e as Error).message || 'Export failed' })
    }
  }
  return results
}

async function exportVideo(
  project: RenderProject,
  format: Format,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<ExportedVideo> {
  const scene = getScene(project.settings.sceneId)
  // The stage works out of sight; its output canvas does not need to be in the document.
  const stage = await mountStage(document.createElement('div'), { format, scene, logo: project.logo, settings: project.settings })
  try {
    let poster: Blob | null = null
    let unsettled = 0
    const video = await encodeVideo(
      format.width,
      format.height,
      async (index) => {
        if (!(await stage.render((scene.posterT + index / FRAME_COUNT) % 1))) unsettled++
        if (index === 0) poster = await canvasBlob(stage.canvas, 'image/png')
        return stage.canvas
      },
      onProgress,
      signal,
    )
    if (unsettled) console.warn(`[engine] ${format.id}: ${unsettled} of ${FRAME_COUNT} frames were captured before tldraw finished rendering`)
    return {
      format,
      video,
      videoName: fileNameFor(project.name, format),
      poster: poster!,
      posterName: posterNameFor(project.name, format),
    }
  } finally {
    stage.dispose()
  }
}

export interface PosterOptions {
  /** Width in pixels. Defaults to the format's export width. */
  width?: number
  type?: 'image/png' | 'image/jpeg'
  quality?: number
}

// Posters are rendered one at a time, and the stage is kept for a moment:
// a thumbnail after every edit should not mount a new editor each time.
let posterQueue: Promise<unknown> = Promise.resolve()
let posterStage: { key: string; stage: Stage; release: ReturnType<typeof setTimeout> | null } | null = null

/** The scene's poster frame (the finished logo) as an image, for thumbnails and previews. Without a logo it is the empty canvas. */
export function renderPoster(
  project: { logo: PreparedLogo | null; settings: Settings },
  format: Format,
  options: PosterOptions = {},
): Promise<Blob> {
  const job = posterQueue.then(async () => {
    const scene = getScene(project.settings.sceneId)
    const width = options.width ?? format.width
    const key = `${stageKey(format, project.logo, project.settings)}|${width}`
    if (posterStage && posterStage.key !== key) {
      posterStage.stage.dispose()
      posterStage = null
    }
    if (posterStage?.release) clearTimeout(posterStage.release)
    posterStage ??= {
      key,
      stage: await mountStage(document.createElement('div'), { format, scene, logo: project.logo, settings: project.settings, pixelWidth: width }),
      release: null,
    }
    const current = posterStage
    current.stage.update({ scene, settings: project.settings })
    await current.stage.render(scene.posterT)
    const blob = await canvasBlob(current.stage.canvas, options.type ?? 'image/png', options.quality)
    current.release = setTimeout(() => {
      current.stage.dispose()
      if (posterStage === current) posterStage = null
    }, 10_000)
    return blob
  })
  posterQueue = job.catch(() => {})
  return job
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The frame could not be encoded.'))), type, quality),
  )
}
