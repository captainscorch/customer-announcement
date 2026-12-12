import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { FPS, FRAME_COUNT, type Format } from './types'

export function canExportVideo(): boolean {
  return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window
}

/** H.264 profiles to try, best first. Level 5.1 comfortably covers 1080×1920. */
const CODECS = ['avc1.640033', 'avc1.64002a', 'avc1.4d0033', 'avc1.42e033']

async function pickConfig(width: number, height: number): Promise<VideoEncoderConfig> {
  // ~0.15 bits per pixel per frame: crisp for flat logo artwork without bloated files.
  const bitrate = Math.round(width * height * FPS * 0.15)
  for (const codec of CODECS) {
    const config: VideoEncoderConfig = { codec, width, height, bitrate, framerate: FPS }
    try {
      const { supported } = await VideoEncoder.isConfigSupported(config)
      if (supported) return config
    } catch {
      // try the next one
    }
  }
  throw new Error('This browser cannot encode H.264 video. Try the latest Chrome or Edge.')
}

const nextTick = () => new Promise((r) => setTimeout(r, 0))

/**
 * Encode one loop as H.264 MP4. `frameAt` puts frame `index` on a canvas and
 * returns it; where the pixels come from is up to the caller.
 */
export async function encodeVideo(
  width: number,
  height: number,
  frameAt: (index: number) => Promise<HTMLCanvasElement>,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const config = await pickConfig(width, height)
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height, frameRate: FPS },
    fastStart: 'in-memory',
  })

  let encodeError: unknown = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encodeError = e
    },
  })
  encoder.configure(config)

  const frameDuration = 1_000_000 / FPS
  try {
    for (let i = 0; i < FRAME_COUNT; i++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
      if (encodeError) throw encodeError

      const canvas = await frameAt(i)
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * frameDuration), duration: Math.round(frameDuration) })
      encoder.encode(frame, { keyFrame: i % FPS === 0 })
      frame.close()

      // Apply back-pressure and keep the UI responsive.
      while (encoder.encodeQueueSize > 6) await nextTick()
      if (i % 4 === 0) onProgress(i / FRAME_COUNT)
    }
    await encoder.flush()
    if (encodeError) throw encodeError
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }

  muxer.finalize()
  onProgress(1)
  return new Blob([muxer.target.buffer], { type: 'video/mp4' })
}

export function fileNameFor(projectName: string, format: Format): string {
  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'logo-loop'
  return `${slug}-${format.ratio.replace(':', 'x')}-${format.width}x${format.height}.mp4`
}

/** The poster frame that goes with a video: same name, PNG. */
export function posterNameFor(projectName: string, format: Format): string {
  return fileNameFor(projectName, format).replace(/\.mp4$/, '-poster.png')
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
