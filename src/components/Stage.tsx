import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fromPrototypeSettings, ScenePreview } from '../engine'
import type { PreparedLogo } from '../lib/logo'
import { LOOP_SECONDS, type Format, type Settings } from '../lib/types'

const PADDING = 48

/**
 * Live preview of the loop at the chosen format. Owns playback state so the
 * sidebar doesn't re-render every frame.
 */
export function Stage({
  settings,
  logo,
  format,
  onScaleLogo,
  onDropFile,
  suspended = false,
}: {
  settings: Settings
  logo: PreparedLogo | null
  format: Format
  onScaleLogo: (delta: number) => void
  onDropFile: (file: File) => void
  /** Pause the preview, for example while an export is rendering. */
  suspended?: boolean
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const engineSettings = useMemo(() => fromPrototypeSettings(settings), [settings])
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [playing, setPlaying] = useState(true)
  const [time, setTime] = useState(0)
  const [dragOver, setDragOver] = useState(false)

  // Latest values for the wheel handler and the clock without re-subscribing.
  const live = useRef({ logo, lastReported: -1 })
  live.current.logo = logo

  useLayoutEffect(() => {
    const el = wrapRef.current!
    const ro = new ResizeObserver(([entry]) => {
      setBox({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Fit the frame into the available space.
  const availW = Math.max(0, box.w - PADDING * 2)
  const availH = Math.max(0, box.h - PADDING * 2)
  const fit = Math.min(availW / format.width, availH / format.height)
  const cssW = Math.floor(format.width * fit)
  const cssH = Math.floor(format.height * fit)

  // The preview runs its own clock; report it to the timeline about 20 times a second.
  const onTime = (t: number) => {
    const seconds = t * LOOP_SECONDS
    const rounded = Math.round(seconds * 20) / 20
    if (rounded === live.current.lastReported) return
    live.current.lastReported = rounded
    setTime(seconds)
  }

  // Scroll / pinch over the frame to resize the logo.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const onWheel = (e: WheelEvent) => {
      if (!live.current.logo) return
      e.preventDefault()
      const factor = e.ctrlKey ? 0.01 : 0.0015
      onScaleLogo(-e.deltaY * factor)
    }
    frame.addEventListener('wheel', onWheel, { passive: false })
    return () => frame.removeEventListener('wheel', onWheel)
  }, [onScaleLogo])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.code !== 'Space' || /INPUT|TEXTAREA|SELECT|BUTTON/.test(target.tagName)) return
      e.preventDefault()
      setPlaying((p) => !p)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="stage">
      <div
        ref={wrapRef}
        className={`stage-canvas-wrap ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          const file = e.dataTransfer.files[0]
          if (file) onDropFile(file)
        }}
      >
        <div ref={frameRef} className="stage-frame" style={{ width: cssW, height: cssH }}>
          <ScenePreview
            sceneId={engineSettings.sceneId}
            logo={logo}
            settings={engineSettings}
            format={format}
            t={time / LOOP_SECONDS}
            playing={playing && !suspended}
            onTime={onTime}
          />
          {!logo && (
            <div className="stage-placeholder">
              <strong>Drop a logo here</strong>
              <span>SVG or PNG with a transparent background works best</span>
            </div>
          )}
        </div>
        <div className="stage-caption">
          {format.label} · {format.ratio} · {format.width}×{format.height}
          {logo && <span className="stage-tip"> · Scroll over the frame to resize the logo</span>}
        </div>
      </div>

      <div className="transport">
        <button className="button transport-play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <input
          className="transport-scrub"
          type="range"
          min={0}
          max={LOOP_SECONDS}
          step={1 / 30}
          value={time}
          onChange={(e) => {
            setPlaying(false)
            setTime(Number(e.target.value))
          }}
          aria-label="Timeline"
        />
        <span className="transport-time mono">
          {time.toFixed(1)}s / {LOOP_SECONDS.toFixed(1)}s
        </span>
      </div>
    </div>
  )
}
