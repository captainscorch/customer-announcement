import { BufferTarget, canEncodeVideo, Mp4OutputFormat, Output, Quality, VideoSample, VideoSampleSource } from 'mediabunny'
import { FPS, FRAME_COUNT, type Format } from './types'

export function canExportVideo(): boolean {
  return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window
}

/**
 * Encode one loop as H.264 MP4. `frameAt` puts frame `index` on a canvas and
 * returns it; where the pixels come from is up to the caller.
 *
 * Mediabunny drives the browser's WebCodecs encoder and writes the file. It
 * picks the H.264 profile and level that fit the size, and `add` resolves only
 * when encoder and writer are ready for the next frame.
 */
export async function encodeVideo(
  width: number,
  height: number,
  frameAt: (index: number) => Promise<HTMLCanvasElement>,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  // ~0.15 bits per pixel per frame: crisp for flat logo artwork without bloated files.
  const quality = new Quality({ bitrate: Math.round(width * height * FPS * 0.15) })
  if (!(await canEncodeVideo('avc', { width, height, quality, frameRate: FPS }))) {
    throw new Error('This browser cannot encode H.264 video. Try the latest Chrome or Edge.')
  }

  const target = new BufferTarget()
  // The index sits at the start of the file, so a feed can play it while it loads.
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target })
  const source = new VideoSampleSource({ codec: 'avc', quality, keyFrameInterval: 1 })
  // Every timestamp is snapped to the frame rate: 240 frames are 8.000 s.
  output.addVideoTrack(source, { frameRate: FPS })
  await output.start()

  try {
    for (let i = 0; i < FRAME_COUNT; i++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
      const canvas = await frameAt(i)
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')

      const sample = new VideoSample(canvas, { timestamp: i / FPS, duration: 1 / FPS })
      try {
        await source.add(sample)
      } finally {
        sample.close()
      }
      if (i % 4 === 0) onProgress(i / FRAME_COUNT)
    }
    await output.finalize()
  } catch (e) {
    if (output.state === 'started') await output.cancel().catch(() => {})
    throw e
  }

  onProgress(1)
  return new Blob([target.buffer!], { type: 'video/mp4' })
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

/** The 3:4 cover of a project: one per export, whatever the formats. */
export function coverNameFor(projectName: string, format: Format): string {
  return fileNameFor(projectName, format).replace(/\.mp4$/, '-cover.png')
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
