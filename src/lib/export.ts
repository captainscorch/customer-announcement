import {
  BufferTarget,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from 'mediabunny'
import { FPS, FRAME_COUNT, type Format } from './types'

export function canExportVideo(): boolean {
  return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window
}

/** The file a video is exported as. */
export type VideoType = 'mp4' | 'webm'

interface VideoTypeSpec {
  label: string
  /** What the type is for, in the words of the people who export. The codec is not their concern. */
  use: string
  /** The codec in the file: H.264 or VP9. The interface does not name it, the README does. */
  codec: 'avc' | 'vp9'
  extension: string
  mime: string
  /** Bits per pixel per frame. Crisp for flat logo artwork without bloated files. */
  bitsPerPixel: number
}

/**
 * MP4 with H.264 is what every platform takes as an upload. WebM with VP9 is for a website: about
 * a third smaller at the same sharpness, and played by every current browser.
 */
export const VIDEO_TYPES: Record<VideoType, VideoTypeSpec> = {
  mp4: { label: 'MP4', use: 'for social', codec: 'avc', extension: 'mp4', mime: 'video/mp4', bitsPerPixel: 0.15 },
  webm: { label: 'WebM', use: 'for websites', codec: 'vp9', extension: 'webm', mime: 'video/webm', bitsPerPixel: 0.1 },
}

export const DEFAULT_VIDEO_TYPE: VideoType = 'mp4'

/** The file a poster or cover is exported as. */
export type ImageType = 'png' | 'webp'

interface ImageTypeSpec {
  label: string
  extension: string
  mime: 'image/png' | 'image/webp'
  /** 0 to 1. PNG has none. */
  quality?: number
}

/**
 * PNG is lossless and opens everywhere. WebP is for a website: at this quality a poster is a
 * fraction of the PNG and shows no difference on flat logo artwork. The canvas writes the PNG; the
 * WebP is encoded from it by `toWebp` in `./webp`, the same in every browser. No AVIF: its encoder
 * is a download of megabytes, where WebP's is about 130 KB.
 */
export const IMAGE_TYPES: Record<ImageType, ImageTypeSpec> = {
  png: { label: 'PNG', extension: 'png', mime: 'image/png' },
  webp: { label: 'WebP', extension: 'webp', mime: 'image/webp', quality: 0.9 },
}

export const DEFAULT_IMAGE_TYPE: ImageType = 'png'

/** The type an encoded image really has, whatever was asked for. */
export function imageTypeOf(blob: Blob): ImageType {
  return blob.type === IMAGE_TYPES.webp.mime ? 'webp' : 'png'
}

function qualityOf(type: VideoType, width: number, height: number): Quality {
  return new Quality({ bitrate: Math.round(width * height * FPS * VIDEO_TYPES[type].bitsPerPixel) })
}

/** Whether this browser can encode the type's codec, asked for a full HD frame. */
export async function canEncodeVideoType(type: VideoType, width = 1920, height = 1080): Promise<boolean> {
  if (!canExportVideo()) return false
  return canEncodeVideo(VIDEO_TYPES[type].codec, { width, height, quality: qualityOf(type, width, height), frameRate: FPS }).catch(() => false)
}

/**
 * Encode one loop as H.264 in MP4 or as VP9 in WebM. `frameAt` puts frame
 * `index` on a canvas and returns it; where the pixels come from is up to the
 * caller.
 *
 * Mediabunny drives the browser's WebCodecs encoder and writes the file. It
 * picks the profile and level that fit the size, and `add` resolves only when
 * encoder and writer are ready for the next frame. `onProgress` gets the share
 * of frames that are encoded, after each one.
 */
export async function encodeVideo(
  type: VideoType,
  width: number,
  height: number,
  frameAt: (index: number) => Promise<HTMLCanvasElement>,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { codec, label, mime } = VIDEO_TYPES[type]
  const quality = qualityOf(type, width, height)
  if (!(await canEncodeVideo(codec, { width, height, quality, frameRate: FPS }))) {
    throw new Error(`This browser cannot encode ${label} video. Try the latest Chrome or Edge.`)
  }

  const target = new BufferTarget()
  // In an MP4 the index sits at the start of the file, so a feed can play it while it loads.
  const format = type === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat()
  const output = new Output({ format, target })
  const source = new VideoSampleSource({ codec, quality, keyFrameInterval: 1 })
  // Every timestamp is snapped to the frame rate: 240 frames are 8.000 s.
  output.addVideoTrack(source, { frameRate: FPS })
  await output.start()

  try {
    for (let i = 0; i < FRAME_COUNT; i++) {
      if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError')
      const canvas = await frameAt(i)
      if (signal?.aborted) throw new DOMException('Export canceled', 'AbortError')

      const sample = new VideoSample(canvas, { timestamp: i / FPS, duration: 1 / FPS })
      try {
        await source.add(sample)
      } finally {
        sample.close()
      }
      // After every frame, counted once it is with the encoder: the first report above zero says that frames flow.
      onProgress((i + 1) / FRAME_COUNT)
    }
    await output.finalize()
  } catch (e) {
    if (output.state === 'started') await output.cancel().catch(() => {})
    throw e
  }

  onProgress(1)
  return new Blob([target.buffer!], { type: mime })
}

/**
 * What every file of one format is called, before its ending. Accents come off ("Café" gives
 * "cafe"), every other letter stays, in any script: "Größe" gives "große", "東京" stays "東京".
 */
function baseNameFor(projectName: string, format: Format): string {
  const slug =
    projectName
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 'logo-loop'
  return `${slug}-${format.ratio.replace(':', 'x')}-${format.width}x${format.height}`
}

export function fileNameFor(projectName: string, format: Format, type: VideoType = DEFAULT_VIDEO_TYPE): string {
  return `${baseNameFor(projectName, format)}.${VIDEO_TYPES[type].extension}`
}

/** The poster frame that goes with a video: same name, as an image. */
export function posterNameFor(projectName: string, format: Format, type: ImageType = DEFAULT_IMAGE_TYPE): string {
  return `${baseNameFor(projectName, format)}-poster.${IMAGE_TYPES[type].extension}`
}

/** The 3:4 cover of a project: one per export, whatever the formats. */
export function coverNameFor(projectName: string, format: Format, type: ImageType = DEFAULT_IMAGE_TYPE): string {
  return `${baseNameFor(projectName, format)}-cover.${IMAGE_TYPES[type].extension}`
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
