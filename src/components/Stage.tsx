import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiRow,
  TldrawUiSlider,
  TldrawUiToolbar,
  TldrawUiToolbarButton,
  TldrawUiToolbarToggleGroup,
  TldrawUiToolbarToggleItem,
} from 'tldraw'
import { renderPoster, ScenePreview } from '../app/engineAdapter'
import { safeZone } from '../app/safeZones'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { FRAME_COUNT, LOOP_SECONDS, type Format } from '../lib/types'
import { FormatIcon } from './ui'

/** Room around the frames, in CSS pixels. */
const PADDING = 32
const GAP = 24
/** Height of the caption under each frame in the overview. */
const LABEL = 28

/**
 * The main area: the video at the chosen format with the transport below, or stills of all chosen
 * formats side by side. Holds the playback state, so the sidebar does not re-render every frame.
 */
export function Stage({
  settings,
  logo,
  formats,
  activeFormat,
  onSelectFormat,
  showSafeZone,
  onScaleLogo,
  onDropFile,
}: {
  settings: Settings
  logo: PreparedLogo | null
  /** The formats ticked for export. */
  formats: Format[]
  activeFormat: Format
  onSelectFormat: (id: string) => void
  showSafeZone: boolean
  onScaleLogo: (delta: number) => void
  onDropFile: (file: File) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [overview, setOverview] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const { t, playing, setPlaying, seek, onTime } = usePlayback()

  useLayoutEffect(() => {
    const el = viewportRef.current!
    const observer = new ResizeObserver(([entry]) => {
      setBox({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Scroll or pinch over the viewport to resize the logo.
  const hasLogo = !!logo
  useEffect(() => {
    const el = viewportRef.current
    if (!el || !hasLogo) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      onScaleLogo(-e.deltaY * (e.ctrlKey ? 0.02 : 0.004))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [onScaleLogo, hasLogo])

  const showOverview = overview && formats.length > 1
  const shown = showOverview ? formats : [activeFormat]
  const scale = useMemo(
    () => fitScale(shown, box.w - PADDING * 2, box.h - PADDING * 2, showOverview ? LABEL : 0),
    [shown, box, showOverview],
  )

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) onDropFile(file)
  }

  const seconds = t * LOOP_SECONDS

  return (
    <main className="ca-stage">
      <div className="ca-stage__top">
        {formats.length === 0 ? (
          <div className="ca-panel ca-panel--note">Choose a format to preview it</div>
        ) : (
          <TldrawUiToolbar label="Preview format" className="ca-panel ca-tabs">
            <TldrawUiToolbarToggleGroup type="single" value={showOverview ? '' : activeFormat.id} asChild>
              <TldrawUiRow>
                {formats.map((format) => {
                  const active = !showOverview && format.id === activeFormat.id
                  return (
                    <TldrawUiToolbarToggleItem
                      key={format.id}
                      type="icon"
                      value={format.id}
                      title={`${format.label} — ${format.width} × ${format.height}`}
                      aria-label={`${format.label}, ${format.ratio}`}
                      data-testid={`format-tab.${format.id}`}
                      data-state={active ? 'on' : 'off'}
                      data-isactive={active}
                      onClick={() => {
                        setOverview(false)
                        onSelectFormat(format.id)
                      }}
                    >
                      <FormatIcon width={format.width} height={format.height} />
                      <TldrawUiButtonLabel>{tabLabel(format, formats)}</TldrawUiButtonLabel>
                    </TldrawUiToolbarToggleItem>
                  )
                })}
              </TldrawUiRow>
            </TldrawUiToolbarToggleGroup>
            {formats.length > 1 && (
              <TldrawUiToolbarButton
                type="icon"
                className="ca-tabs__all"
                title="Show all formats side by side"
                isActive={showOverview}
                aria-pressed={showOverview}
                onClick={() => setOverview((v) => !v)}
              >
                <TldrawUiButtonIcon icon="pack" />
                <TldrawUiButtonLabel>All formats</TldrawUiButtonLabel>
              </TldrawUiToolbarButton>
            )}
          </TldrawUiToolbar>
        )}
      </div>

      <div
        ref={viewportRef}
        className={dragOver ? 'ca-stage__viewport ca-stage__viewport--drop' : 'ca-stage__viewport'}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        {scale > 0 && (
          <div className="ca-frames" style={{ gap: GAP }}>
            {shown.map((format) => {
              const width = Math.floor(format.width * scale)
              const height = Math.floor(format.height * scale)
              const frame = (
                <div className="ca-frame" style={{ width, height }}>
                  {showOverview ? (
                    <Poster logo={logo} settings={settings} format={format} width={width} />
                  ) : (
                    <ScenePreview
                      sceneId={settings.sceneId}
                      logo={logo}
                      settings={settings}
                      format={format}
                      t={t}
                      playing={playing}
                      onTime={onTime}
                    />
                  )}
                  {showSafeZone && <SafeZone format={format} />}
                  {!logo && !showOverview && (
                    <div className="ca-frame__empty">
                      <strong>Drop a logo here</strong>
                      <span>SVG or PNG, best with a transparent background</span>
                    </div>
                  )}
                </div>
              )
              if (!showOverview) return <div key={format.id}>{frame}</div>
              return (
                <button
                  key={format.id}
                  className="ca-frames__item"
                  title={`Preview ${format.label}`}
                  onClick={() => {
                    setOverview(false)
                    onSelectFormat(format.id)
                  }}
                >
                  {frame}
                  <span className="ca-frames__label" style={{ height: LABEL }}>
                    {format.label} <span className="ca-muted">{format.ratio}</span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {!showOverview && formats.length > 0 && (
          <div className="ca-stage__caption">
            {activeFormat.label} · {activeFormat.ratio} · {activeFormat.width} × {activeFormat.height}
            {logo && ' · Scroll over the preview to resize the logo'}
          </div>
        )}
      </div>

      <div className="ca-stage__bottom">
        {showOverview ? (
          <div className="ca-panel ca-panel--note">Stills of the finished logo. Pick a format to play it.</div>
        ) : (
          <div className="ca-panel ca-transport">
            <TldrawUiButton
              type="normal"
              className="ca-transport__play"
              title={playing ? 'Pause (Space)' : 'Play (Space)'}
              onClick={() => setPlaying(!playing)}
            >
              <TldrawUiButtonLabel>{playing ? 'Pause' : 'Play'}</TldrawUiButtonLabel>
            </TldrawUiButton>
            <TldrawUiSlider
              title="Timeline"
              label={`${seconds.toFixed(1)} s`}
              steps={FRAME_COUNT}
              value={Math.round(t * FRAME_COUNT)}
              onValueChange={(frame) => seek(frame / FRAME_COUNT)}
            />
            <span className="ca-transport__time">
              {seconds.toFixed(1)} / {LOOP_SECONDS.toFixed(1)} s
            </span>
          </div>
        )}
      </div>
    </main>
  )
}

/**
 * The finished-logo frame of one format as a still. The overview shows these instead of live
 * previews: the engine renders them one after the other on editors it reuses, where a live preview
 * per format would keep one tldraw editor per format drawing at once.
 */
function Poster({ logo, settings, format, width }: { logo: PreparedLogo | null; settings: Settings; format: Format; width: number }) {
  const [url, setUrl] = useState<string | null>(null)
  const shown = useRef<string | null>(null)
  const pixelWidth = Math.round(width * (window.devicePixelRatio || 1))

  useEffect(() => {
    let cancelled = false
    // A moment of patience, so dragging a slider does not queue a still per step.
    const timer = setTimeout(() => {
      renderPoster({ logo, settings, format, width: pixelWidth })
        .then((blob) => {
          if (cancelled) return
          if (shown.current) URL.revokeObjectURL(shown.current)
          shown.current = URL.createObjectURL(blob)
          setUrl(shown.current)
        })
        .catch(() => {})
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [logo, settings, format, pixelWidth])

  useEffect(
    () => () => {
      if (shown.current) URL.revokeObjectURL(shown.current)
    },
    [],
  )

  return url ? <img className="ca-frame__poster" src={url} alt="" draggable={false} /> : null
}

/** The area that platform chrome leaves free, drawn over a frame. */
function SafeZone({ format }: { format: Format }) {
  const zone = safeZone(format)
  return (
    <div
      className="ca-safe-zone"
      style={{
        top: `${zone.top * 100}%`,
        right: `${zone.right * 100}%`,
        bottom: `${zone.bottom * 100}%`,
        left: `${zone.left * 100}%`,
      }}
    >
      <span className="ca-safe-zone__label">Safe zone</span>
    </div>
  )
}

/** The ratio, plus the height where two chosen formats share a ratio. */
function tabLabel(format: Format, formats: Format[]): string {
  const shared = formats.some((other) => other.id !== format.id && other.ratio === format.ratio)
  return shared ? `${format.ratio} · ${format.height}p` : format.ratio
}

/**
 * The largest scale at which all frames fit the box when laid out in rows, in order.
 * Frames keep their true relative sizes, so the overview compares formats honestly.
 */
function fitScale(formats: Format[], width: number, height: number, label: number): number {
  if (!formats.length || width <= 0 || height <= 0) return 0
  const fits = (scale: number) => {
    let rows = 1
    let rowWidth = 0
    let rowHeight = 0
    let total = 0
    for (const format of formats) {
      const w = format.width * scale
      const h = format.height * scale + label
      if (w > width) return false
      if (rowWidth > 0 && rowWidth + GAP + w > width) {
        total += rowHeight + GAP
        rows++
        rowWidth = 0
        rowHeight = 0
      }
      rowWidth += (rowWidth > 0 ? GAP : 0) + w
      rowHeight = Math.max(rowHeight, h)
    }
    return total + rowHeight <= height && rows > 0
  }
  let low = 0
  let high = 1
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    if (fits(mid)) low = mid
    else high = mid
  }
  return low
}

/**
 * The transport's state. While the loop plays, the preview owns the clock and reports it here;
 * while it is paused, the slider sets the position. Space toggles between the two.
 */
function usePlayback() {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(true)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.code !== 'Space' || /INPUT|TEXTAREA|BUTTON/.test(target.tagName) || target.isContentEditable) return
      e.preventDefault()
      setPlaying((p) => !p)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const seek = useCallback((next: number) => {
    setPlaying(false)
    setT(Math.min(next, 1 - 1 / FRAME_COUNT))
  }, [])

  return { t, playing, setPlaying, seek, onTime: setT }
}
