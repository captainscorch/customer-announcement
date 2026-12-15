/** Mediabunny over WebCodecs, in its own chunk so the app starts without it. */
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
import { VIDEO_TYPES, type VideoType } from './export'
import { FPS, FRAME_COUNT } from './types'

function qualityOf(type: VideoType, width: number, height: number): Quality {
  return new Quality({ bitrate: Math.round(width * height * FPS * VIDEO_TYPES[type].bitsPerPixel) })
}

/** Whether this browser can encode the type's codec, asked for a full HD frame. */
export async function canEncodeVideoType(type: VideoType, width = 1920, height = 1080): Promise<boolean> {
  return canEncodeVideo(VIDEO_TYPES[type].codec, { width, height, quality: qualityOf(type, width, height), frameRate: FPS }).catch(() => false)
}

/**
 * Encode one loop as H.264/MP4 or VP9/WebM from `frameAt(index)`. Mediabunny picks profile and
 * level, and `add` resolves only when encoder and writer take the next frame (backpressure).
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
      // The first report above zero says frames flow.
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
