import { useCallback, useEffect, useRef } from 'react'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { LOOP_SECONDS, type Format } from '../lib/types'
import { getScene } from './scenes'
import { mountStage, stageKey, type CaptureMode, type Stage } from './stage'

/**
 * One loop position for several previews, so they show the same frame. A preview paints every
 * position the clock is set to, from the moment its stage is mounted; it then ignores its own `t`,
 * `playing` and `restart`.
 */
export interface LoopClock {
  readonly t: number
  /** How many previews have a stage and paint along. */
  readonly size: number
  set(t: number): void
  subscribe(paint: (t: number) => void): () => void
}

/** `onSize` hears how many previews paint along, whenever that changes. */
export function createLoopClock(onSize?: (size: number) => void): LoopClock {
  let t = 0
  const painters = new Set<(t: number) => void>()
  return {
    get t() {
      return t
    },
    get size() {
      return painters.size
    },
    set(next) {
      t = next
      for (const paint of painters) paint(t)
    },
    subscribe(paint) {
      painters.add(paint)
      paint(t)
      onSize?.(painters.size)
      return () => {
        painters.delete(paint)
        onSize?.(painters.size)
      }
    },
  }
}

export interface ScenePreviewProps {
  sceneId: string
  /** Without a logo the preview shows the empty tldraw canvas. */
  logo: PreparedLogo | null
  settings: Settings
  format: Format
  /**
   * Position in the loop, 0 – 1, counted from the scene's poster frame: 0 is
   * the first frame of the exported video. Read while paused (to scrub) and
   * when playback starts.
   */
  t?: number
  /** Run the loop in real time. Defaults to true. */
  playing?: boolean
  /** Called on every frame while playing, with the loop position. */
  onTime?: (t: number) => void
  /**
   * Whenever this value changes, the loop starts over at the poster frame. The
   * app passes what the viewer just switched: the style and the format.
   */
  restart?: unknown
  /** A clock shared with other previews. Set, it alone says which frame is shown. */
  clock?: LoopClock
  /** Force a capture path, for testing the fallback. */
  capture?: CaptureMode
  /** What the preview shows, for screen readers: it is a picture to them. */
  label?: string
  /** Where the whole logo stands in the frame on show (see `Stage.logoBox`), while a stage is mounted. */
  onLogoBox?: (measure: (() => { x: number; y: number; w: number; h: number } | null) | null) => void
  /** The largest size setting that still makes the logo larger in this format (see `Stage.logoScaleLimit`), while a stage is mounted. */
  onLogoLimit?: (measure: (() => number | null) | null) => void
}

/** A preview is painted for at most this many device pixels per CSS pixel, and never wider than this. */
const MAX_PIXEL_RATIO = 2
const MAX_PIXEL_WIDTH = 4096

/** How many pixels wide the preview's box is on this screen. */
function pixelWidthOf(host: HTMLElement): number {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
  return Math.min(MAX_PIXEL_WIDTH, Math.max(1, Math.round(host.clientWidth * ratio)))
}

/**
 * A live preview of one scene in one format. It shows the engine's output
 * canvas, painted by the same stage an export uses, at the size the preview
 * has on screen: one picture pixel per device pixel, so it is sharp at "Fit"
 * and at 100 % alike, where a canvas at export size would be scaled by the
 * browser. It fills its parent, which should have the format's aspect ratio.
 */
export function ScenePreview({ sceneId, logo, settings, format, t, playing = true, onTime, restart, clock, capture, label, onLogoBox, onLogoLimit }: ScenePreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Stage | null>(null)
  const scene = getScene(sceneId)
  // Latest values for the clock and for a stage that finishes mounting later.
  const live = useRef({ t: clock?.t ?? t ?? 0, scene, settings, onTime, onLogoBox, onLogoLimit, clock })
  live.current.scene = scene
  live.current.settings = settings
  live.current.onTime = onTime
  live.current.onLogoBox = onLogoBox
  live.current.onLogoLimit = onLogoLimit

  // Reads refs only, so it is the same function for the component's life.
  const show = useCallback(() => stageRef.current?.show((live.current.scene.posterT + live.current.t) % 1), [])

  // A stage is built for one format, logo and theme; anything else updates it in place.
  const key = stageKey(format, logo, settings)
  useEffect(() => {
    let cancelled = false
    let mounted: Stage | null = null
    let unsubscribe: (() => void) | undefined
    // The same object for the effect's whole life: it is written to, never replaced.
    const latest = live.current
    const host = hostRef.current!
    void mountStage(host, { format, scene: live.current.scene, logo, settings, capture, pixelWidth: pixelWidthOf(host) }).then((stage) => {
      if (cancelled) {
        stage.dispose()
        return
      }
      mounted = stage
      stageRef.current = stage
      // A style or a setting chosen while the stage was mounting reached no stage: the new one takes the latest of both.
      stage.update({ scene: live.current.scene, settings: live.current.settings })
      stage.resize(pixelWidthOf(host))
      show()
      live.current.onLogoBox?.(() => stage.logoBox())
      live.current.onLogoLimit?.(() => stage.logoScaleLimit())
      unsubscribe = live.current.clock?.subscribe((next) => {
        live.current.t = next
        show()
      })
    })
    // The box changes with the window and the preview size, the pixel ratio with the screen the window is on.
    const fit = () => stageRef.current?.resize(pixelWidthOf(host))
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    window.addEventListener('resize', fit)
    return () => {
      cancelled = true
      unsubscribe?.()
      observer.disconnect()
      window.removeEventListener('resize', fit)
      mounted?.dispose()
      if (stageRef.current === mounted) {
        stageRef.current = null
        latest.onLogoBox?.(null)
        latest.onLogoLimit?.(null)
      }
    }
    // `key` stands for format, logo and theme; every other setting reaches the stage through `update` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, capture])

  useEffect(() => {
    stageRef.current?.update({ scene, settings })
    show()
  }, [scene, settings, show])

  const restarted = useRef(restart)
  useEffect(() => {
    if (restarted.current === restart || clock) return
    restarted.current = restart
    live.current.t = 0
    show()
  }, [restart, clock, show])

  useEffect(() => {
    if (playing || t === undefined || clock) return
    live.current.t = ((t % 1) + 1) % 1
    show()
  }, [t, playing, clock, show])

  useEffect(() => {
    if (!playing || clock) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      // The clock waits for its stage: a format that is still mounting starts at its first frame, not a second in.
      if (stageRef.current) {
        live.current.t = (live.current.t + (now - last) / 1000 / LOOP_SECONDS) % 1
        show()
        live.current.onTime?.(live.current.t)
      }
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, clock, show])

  return <div ref={hostRef} className="engine-preview" role="img" aria-label={label ?? `Preview, ${format.label} ${format.ratio}`} />
}
