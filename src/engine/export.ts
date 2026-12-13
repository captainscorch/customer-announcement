import {
  DEFAULT_IMAGE_TYPE,
  DEFAULT_VIDEO_TYPE,
  encodeVideo,
  fileNameFor,
  IMAGE_TYPES,
  imageTypeOf,
  posterNameFor,
  type ImageType,
  type VideoType,
} from '../lib/export'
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
  /** The first frame of the video as an image, for the post's thumbnail. */
  poster: Blob
  posterName: string
}

export type ExportProgress =
  | { format: Format; status: 'rendering'; progress: number }
  | { format: Format; status: 'done'; result: ExportedVideo }
  | { format: Format; status: 'error'; message: string }

export interface ExportVideoOptions {
  /** The file the videos are written as. MP4 unless asked otherwise. */
  video?: VideoType
  /** The file the posters are written as. PNG unless asked otherwise, and where the browser cannot write the other. */
  image?: ImageType
  signal?: AbortSignal
}

/**
 * Render one video and one poster per format, one format after the other.
 * Every video starts at the scene's poster frame, so frame 1 (what a feed shows
 * before playback) is the finished logo. A failed format is reported through
 * `onProgress` and does not stop the others; aborting the signal does.
 */
export async function exportVideos(
  project: RenderProject,
  formats: Format[],
  onProgress: (progress: ExportProgress) => void,
  options: ExportVideoOptions = {},
): Promise<ExportedVideo[]> {
  const { video = DEFAULT_VIDEO_TYPE, image = DEFAULT_IMAGE_TYPE, signal } = options
  const results: ExportedVideo[] = []
  for (const format of formats) {
    if (signal?.aborted) break
    try {
      onProgress({ format, status: 'rendering', progress: 0 })
      const result = await exportVideo(project, format, video, image, (progress) => onProgress({ format, status: 'rendering', progress }), signal)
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
  type: VideoType,
  image: ImageType,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<ExportedVideo> {
  const scene = getScene(project.settings.sceneId)
  // The stage works out of sight; its output canvas does not need to be in the document.
  const stage = await mountStage(document.createElement('div'), { format, scene, logo: project.logo, settings: project.settings })
  try {
    // The poster is the first frame. The browser copies the canvas when it is asked for the image and encodes the copy
    // on its own, so the video does not wait for it: the first frames, and the first progress, come at once.
    let posterJob: Promise<Blob> | null = null
    let unsettled = 0
    const video = await encodeVideo(
      type,
      format.width,
      format.height,
      async (index) => {
        if (!(await stage.render((scene.posterT + index / FRAME_COUNT) % 1))) unsettled++
        if (index === 0) {
          posterJob = canvasBlob(stage.canvas, IMAGE_TYPES[image].mime, IMAGE_TYPES[image].quality)
          // Asked for after the video; an export that fails before that must not leave a rejection nobody handles.
          posterJob.catch(() => {})
        }
        return stage.canvas
      },
      onProgress,
      signal,
    )
    const poster = await posterJob!
    if (unsettled) console.warn(`[engine] ${format.id}: ${unsettled} of ${FRAME_COUNT} frames were captured before tldraw finished rendering`)
    return {
      format,
      video,
      videoName: fileNameFor(project.name, format, type),
      poster,
      // Named by what the browser wrote: a canvas that cannot write the type answers with a PNG.
      posterName: posterNameFor(project.name, format, imageTypeOf(poster)),
    }
  } finally {
    stage.dispose()
  }
}

export interface PosterOptions {
  /** Width in pixels. Defaults to the format's export width. */
  width?: number
  type?: 'image/png' | 'image/jpeg' | 'image/webp'
  quality?: number
}

// Posters are rendered one at a time, on stages that are kept for a moment: a
// thumbnail after every edit, or stills of all formats side by side, should
// not mount a new editor each time. One stage serves every size of one format.
// Each is a live tldraw editor, so few are kept: the formats of the logo in use.
// A stage of a logo that was replaced is not needed again and goes at once.
const POSTER_STAGES = 3
const POSTER_STAGE_IDLE_MS = 10_000
let posterQueue: Promise<unknown> = Promise.resolve()
const posterStages = new Map<string, { stage: Stage; logo: PreparedLogo | null; idle: ReturnType<typeof setTimeout> | null }>()

function releasePosterStage(key: string) {
  const entry = posterStages.get(key)
  if (!entry) return
  if (entry.idle) clearTimeout(entry.idle)
  entry.stage.dispose()
  posterStages.delete(key)
}

/** The scene's poster frame (the finished logo) as an image, for thumbnails and previews. Without a logo it is the empty canvas. */
export function renderPoster(
  project: { logo: PreparedLogo | null; settings: Settings },
  format: Format,
  options: PosterOptions = {},
): Promise<Blob> {
  const job = posterQueue.then(async () => {
    const scene = getScene(project.settings.sceneId)
    const key = stageKey(format, project.logo, project.settings)
    let entry = posterStages.get(key)
    if (entry) {
      if (entry.idle) clearTimeout(entry.idle)
      posterStages.delete(key)
    } else {
      // Stages of another logo go; then the one that was used longest ago makes room.
      for (const [other, { logo }] of posterStages) if (logo !== project.logo) releasePosterStage(other)
      if (posterStages.size >= POSTER_STAGES) releasePosterStage(posterStages.keys().next().value!)
      const stage = await mountStage(document.createElement('div'), { format, scene, logo: project.logo, settings: project.settings })
      entry = { stage, logo: project.logo, idle: null }
    }
    posterStages.set(key, entry)
    entry.stage.update({ scene, settings: project.settings })
    await entry.stage.render(scene.posterT)
    const blob = await canvasBlob(scaledTo(entry.stage.canvas, options.width), options.type ?? 'image/png', options.quality)
    entry.idle = setTimeout(() => releasePosterStage(key), POSTER_STAGE_IDLE_MS)
    return blob
  })
  posterQueue = job.catch(() => {})
  return job
}

/** The frame at another width; the frame itself if no smaller one is asked for. */
function scaledTo(frame: HTMLCanvasElement, width?: number): HTMLCanvasElement {
  if (!width || width >= frame.width) return frame
  const scaled = document.createElement('canvas')
  scaled.width = Math.round(width)
  scaled.height = Math.round((width * frame.height) / frame.width)
  const ctx = scaled.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(frame, 0, 0, scaled.width, scaled.height)
  return scaled
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The frame could not be encoded.'))), type, quality),
  )
}
