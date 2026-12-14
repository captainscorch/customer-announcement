import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiDropdownMenuContent,
  TldrawUiDropdownMenuRoot,
  TldrawUiDropdownMenuTrigger,
  TldrawUiMenuContextProvider,
  TldrawUiMenuGroup,
  TldrawUiMenuItem,
  TldrawUiRow,
  TldrawUiToolbar,
  TldrawUiToolbarButton,
  TldrawUiToolbarToggleGroup,
  TldrawUiToolbarToggleItem,
} from 'tldraw'
import { canInk, logoNotice, renderPoster, safeZone, ScenePreview, useUnlicensed } from '../app/engineAdapter'
import { useAppToasts } from '../app/toasts'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import { isRead } from '../lib/wordBreaks'
import { FRAME_COUNT, LOOP_SECONDS, type Format } from '../lib/types'
import { FormatIcon, Notice, QuietSlider } from './ui'

/** Room around the frames, in CSS pixels. */
const PADDING = 32
const GAP = 24
/** Height of the caption under each frame in the overview. */
const LABEL = 28

/** How large the preview is shown: as large as fits, or at a share of the video's pixels (1 is 100 %). */
type Zoom = 'fit' | number

/** Where "Zoom in" and "Zoom out" stop: the steps of tldraw's camera between 10 and 200 %. */
const ZOOM_STEPS = [0.1, 0.25, 0.5, 1, 2]

/** A pinch or a Cmd/Ctrl wheel over the preview: how much the logo's size changes per pixel, and at most per event. */
const PINCH_SCALE_PER_PIXEL = 0.02
const MAX_PINCH_STEP = 0.05

/** The next step above or below a scale, if there is one. A fitted preview is between two steps. */
function zoomStep(scale: number, direction: 1 | -1): number | undefined {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > scale + 0.001)
  return [...ZOOM_STEPS].reverse().find((step) => step < scale - 0.001)
}

/**
 * The main area: the video at the chosen format with the transport below, or stills of all chosen
 * formats side by side. Holds the playback state, so the sidebar does not re-render every frame.
 */
/**
 * Whether a dialog or a menu is open. The preview's shortcuts belong to the page behind it, and
 * that page is not what the keys are meant for then.
 */
function overlayOpen(): boolean {
  return !!document.querySelector('.tlui-dialog__content, [data-radix-menu-content], [data-radix-popper-content-wrapper]')
}

/** How long the preview holds its first frame for a reading of the logo's words before it plays without. */
const READING_WAIT_MS = 3000

/** Whether the keyboard has Cmd, for the hints that name it. */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

export function Stage({
  settings,
  logo: givenLogo,
  logoVersion,
  reading = false,
  formats,
  activeFormat,
  onSelectFormat,
  showSafeZone,
  onScaleLogo,
  onDropFile,
  onChange,
  readOnly = false,
}: {
  settings: Settings
  logo: PreparedLogo | null
  /** Counts the logos this video has been given since it was opened: an upload, a replacement, a sample. */
  logoVersion: number
  /** The logo's words are being read: the preview holds its first frame for them, for a while (`READING_WAIT_MS`). */
  reading?: boolean
  /** The formats ticked for export. */
  formats: Format[]
  activeFormat: Format
  onSelectFormat: (id: string) => void
  showSafeZone: boolean
  /** Changes the logo's size by this much, from a pinch over the preview. */
  onScaleLogo?: (delta: number) => void
  onDropFile: (file: File) => void
  /** Changes a setting: the contrast notice's ways out. */
  onChange?: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  /** Only to look at: the logo is neither resized by a pinch nor replaced by a dropped file. */
  readOnly?: boolean
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [overview, setOverview] = useState(false)
  const [zoom, setZoom] = useState<Zoom>('fit')
  const [dragOver, setDragOver] = useState(false)
  // A toast stands beside the transport, on its baseline, while there is room after the zoom button.
  const { dock } = useAppToasts()
  // ── Waiting for the logo's words ──
  // The scenes cut a wordmark where its words meet, and the reading of them can land after the logo
  // is on show (the first time with a 4 MB download). A preview that played with the gap cut and
  // then took the word cut would visibly switch, so it holds the first frame, the whole logo, which
  // no cut changes, until the reading lands or fails. After `READING_WAIT_MS` it plays with the gap
  // cut, and a reading that comes later is taken only where the loop starts over.
  const [gaveUpOn, setGaveUpOn] = useState<PreparedLogo | null>(null)
  const held = reading && !!givenLogo && gaveUpOn !== givenLogo
  useEffect(() => {
    if (!held) return
    const timer = setTimeout(() => setGaveUpOn(givenLogo), READING_WAIT_MS)
    return () => clearTimeout(timer)
  }, [held, givenLogo])
  // The logo on show. It follows the one given, except for a reading that comes in after the wait
  // was given up: that one waits for the loop to start over (`onLoopTime`).
  const [logo, setLogo] = useState(givenLogo)
  const late = !!logo && !!givenLogo && givenLogo !== logo && gaveUpOn === logo && givenLogo.src === logo.src && !isRead(logo) && isRead(givenLogo)
  if (givenLogo !== logo && !late) setLogo(givenLogo)

  // A new style, a new format or a new logo starts at its poster frame and plays from there, also
  // if the loop was paused: whoever changes the logo wants to see it drawn. So does the end of the
  // wait for a reading.
  const restart = `${settings.sceneId}|${activeFormat.id}|${logoVersion}${held ? '|held' : ''}`
  const { t, playing: running, setPlaying, seek, hold, onTime } = usePlayback(restart)
  const playing = running && !held
  const lastT = useRef(0)
  const onLoopTime = useCallback(
    (next: number) => {
      if (late && next < lastT.current) setLogo(givenLogo)
      lastT.current = next
      onTime(next)
    },
    [late, givenLogo, onTime],
  )

  useLayoutEffect(() => {
    const el = viewportRef.current!
    const observer = new ResizeObserver(([entry]) => {
      setBox({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const showOverview = overview && formats.length > 1
  // With no format ticked there is nothing to preview: the viewport says so instead of playing a 16:9 nobody chose.
  const shown = formats.length === 0 ? [] : showOverview ? formats : [activeFormat]

  const highlight = useTabHighlight(`${showOverview ? '' : activeFormat.id}|${formats.map((format) => format.id).join()}`)
  const room = { w: box.w - PADDING * 2, h: box.h - PADDING * 2 }
  const fit = useMemo(() => fitScale(shown, room.w, room.h, showOverview ? LABEL : 0), [shown, room.w, room.h, showOverview])
  // The overview always fits. One format is shown as large as fits, or at a share of its pixels.
  const zoomed = !showOverview && zoom !== 'fit'
  const scale = zoomed && fit > 0 ? zoom : fit
  const zoomIn = zoomStep(scale, 1)
  const zoomOut = zoomStep(scale, -1)

  // A new zoom keeps the middle of the viewport where it was on screen, as tldraw's keys and menu
  // zoom its camera. The point is taken before the size changes and the scroll moved to it once the
  // frame has its new size.
  const anchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  const zoomTo = useCallback((next: Zoom) => {
    const scroller = scrollRef.current
    const frame = scroller?.querySelector<HTMLElement>('.ca-frame')
    if (scroller && frame) {
      const view = scroller.getBoundingClientRect()
      const point = { x: view.left + view.width / 2, y: view.top + view.height / 2 }
      const box = frame.getBoundingClientRect()
      anchor.current = { fx: (point.x - box.left) / box.width, fy: (point.y - box.top) / box.height, x: point.x, y: point.y }
    }
    setZoom(next)
  }, [])
  useLayoutEffect(() => {
    const at = anchor.current
    anchor.current = null
    const scroller = scrollRef.current
    const frame = scroller?.querySelector<HTMLElement>('.ca-frame')
    if (!at || !scroller || !frame) return
    const box = frame.getBoundingClientRect()
    scroller.scrollLeft += box.left + at.fx * box.width - at.x
    scroller.scrollTop += box.top + at.fy * box.height - at.y
  })

  // Gestures over the preview. The preview's camera belongs to the video, so the direct gesture
  // resizes what the user dials, the logo: a pinch, which a trackpad sends as a wheel with Ctrl, a
  // wheel with Cmd or Ctrl held, and Safari's own gesture events, which are taken from the page so
  // a pinch never zooms it. The editor holds the size on S, M and L for a moment and records one
  // gesture as one step of undo. Zooming the view is a tool to check details and stays on the keys
  // and the zoom menu. A plain wheel or two fingers pan a preview that is larger than its area (the
  // browser scrolls it) and do nothing otherwise.
  const pinch = useRef(onScaleLogo)
  pinch.current = readOnly || !logo ? undefined : onScaleLogo
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const scaleBy = (delta: number) => pinch.current?.(Math.max(-MAX_PINCH_STEP, Math.min(MAX_PINCH_STEP, delta)))
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        if (!el.querySelector('.ca-stage__scroll--zoomed')) e.preventDefault()
        return
      }
      // Without a logo to resize, a pinch is the browser's: the page zooms.
      if (!pinch.current) return
      e.preventDefault()
      // A wheel that reports lines, as Firefox's does, is counted at 16 px a line.
      const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY
      scaleBy(-pixels * PINCH_SCALE_PER_PIXEL)
    }
    // Safari reports a pinch as a scale since the gesture began: each change is taken as the wheel
    // pixels it matches (Chrome sends about 100 px for each factor of e).
    let lastScale = 1
    const onGesture = (e: Event) => {
      if (!el.contains(e.target as Node)) return
      e.preventDefault()
      const scale = (e as Event & { scale?: number }).scale ?? 1
      if (e.type === 'gesturestart') lastScale = scale
      if (e.type !== 'gesturechange' || scale <= 0 || lastScale <= 0) return
      scaleBy(100 * Math.log(scale / lastScale) * PINCH_SCALE_PER_PIXEL)
      lastScale = scale
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, onGesture)
    return () => {
      el.removeEventListener('wheel', onWheel)
      for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.removeEventListener(type, onGesture)
    }
  }, [])

  // tldraw's zoom shortcuts, for the preview, wherever the focus is in the editor except in a
  // text field: Cmd or Ctrl with = and −, or the bare keys, step in and out, Shift + 0 is 100 %
  // and Shift + 1 fits. With Cmd or Ctrl the browser would zoom the page instead, so the keys are
  // taken from it, as tldraw's canvas takes them.
  const zoomKeys = useRef({ zoomIn, zoomOut })
  zoomKeys.current = { zoomIn, zoomOut }
  useEffect(() => {
    if (showOverview) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || overlayOpen() || (e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return
      const command = e.metaKey || e.ctrlKey
      let next: Zoom | undefined
      let handled = true
      // By the key's place first: on some layouts Shift + 0 types "=".
      if (e.shiftKey && !command && e.code === 'Digit0') next = 1
      else if (e.shiftKey && !command && e.code === 'Digit1') next = 'fit'
      else if (e.key === '=' || e.key === '+') next = zoomKeys.current.zoomIn
      else if (e.key === '-') next = zoomKeys.current.zoomOut
      else handled = false
      if (!handled) return
      e.preventDefault()
      if (next !== undefined) zoomTo(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showOverview, zoomTo])

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file && !readOnly) onDropFile(file)
  }

  const seconds = t * LOOP_SECONDS

  return (
    <main className="ca-stage">
      <div className="ca-stage__top">
        {formats.length === 0 ? null : (
          <TldrawUiToolbar label="Preview format" className="ca-panel ca-tabs">
            <TldrawUiToolbarToggleGroup type="single" value={showOverview ? '' : activeFormat.id} asChild>
              <TldrawUiRow>
                <span
                  ref={highlight.ref}
                  className="ca-tabs__highlight"
                  aria-hidden
                  data-shown={!!highlight.box && !showOverview}
                  data-slides={highlight.slides}
                  style={highlight.box ? { width: highlight.box.width, transform: `translateX(${highlight.box.x}px)` } : undefined}
                />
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
          if (!readOnly) setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <div
          ref={scrollRef}
          className={zoomed ? 'ca-stage__scroll ca-stage__scroll--zoomed' : 'ca-stage__scroll'}
          style={{ padding: PADDING }}
        >
          {formats.length === 0 && (
            <div className="ca-stage__empty">
              <strong>No format chosen</strong>
              <span>Tick one under Formats to preview it</span>
            </div>
          )}
          {scale > 0 && (
            <div className={zoomed ? 'ca-frames ca-frames--zoomed' : 'ca-frames'} style={{ gap: GAP }}>
              {shown.map((format, index) => {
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
                        t={held ? 0 : t}
                        playing={playing}
                        onTime={onLoopTime}
                        restart={restart}
                        label={`Preview of the video, ${format.label} ${format.ratio}`}
                      />
                    )}
                    {showSafeZone && <SafeZone format={format} />}
                    {index === 0 && <LicenseNotice />}
                    {!logo && !showOverview && (
                      <div className="ca-frame__empty">
                        <strong>{readOnly ? 'No logo yet' : 'Drop a logo here'}</strong>
                        {!readOnly && <span>SVG or PNG, best with a transparent background</span>}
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
        </div>
        {!readOnly && onChange && <ContrastNotice logo={logo} settings={settings} onChange={onChange} />}
        {!showOverview && formats.length > 0 && (
          <div className="ca-stage__caption">
            {activeFormat.label} · {activeFormat.ratio} · {activeFormat.width} × {activeFormat.height}
            {held ? ' · Reading the logo…' : logo && !readOnly && ` · Pinch or ${IS_MAC ? '⌘' : 'Ctrl'} + scroll to resize the logo`}
          </div>
        )}
      </div>

      <div ref={dock} className="ca-stage__bottom">
        {showOverview ? (
          <div className="ca-panel ca-panel--note">Stills of the finished logo. Pick a format to play it.</div>
        ) : (
          <>
            <div className="ca-panel ca-transport">
              <TldrawUiButton
                type="icon"
                className="ca-transport__play"
                title={playing ? 'Pause (Space)' : 'Play (Space)'}
                aria-label={playing ? 'Pause' : 'Play'}
                // While the preview waits for a reading, Play stops the wait and plays with the cut it has.
                onClick={() => (held ? setGaveUpOn(givenLogo) : setPlaying(!playing))}
              >
                <TldrawUiButtonIcon icon={playing ? 'pause' : 'play'} />
              </TldrawUiButton>
              {/* A press holds the loop for as long as it lasts, also on the thumb itself, where no value changes. */}
              <div className="ca-transport__scrub" onPointerDownCapture={hold}>
                <QuietSlider
                  title="Timeline"
                  label={`${seconds.toFixed(1)} s`}
                  steps={FRAME_COUNT}
                  value={Math.round(t * FRAME_COUNT)}
                  onValueChange={(frame) => seek(frame / FRAME_COUNT)}
                />
              </div>
              <span className="ca-transport__time">
                {seconds.toFixed(1)} / {LOOP_SECONDS.toFixed(1)} s
              </span>
            </div>
            <div className="ca-panel ca-zoom">
              <ZoomMenu scale={scale} zoomIn={zoomIn} zoomOut={zoomOut} onZoom={zoomTo} />
            </div>
          </>
        )}
      </div>
    </main>
  )
}

/**
 * tldraw's zoom menu, for the preview. The button states the size the preview has, in percent of
 * the video's pixels, also while it is fitted; the menu has tldraw's four commands with tldraw's
 * labels and shortcuts. tldraw's own `DefaultZoomMenu` reads the zoom from an editor's camera,
 * which this page does not have, so this is the same button (`tlui-zoom-menu__button`) and the same
 * menu items on the preview's size. "Zoom in" and "Zoom out" leave the menu open, as in tldraw.
 */
function ZoomMenu({
  scale,
  zoomIn,
  zoomOut,
  onZoom,
}: {
  scale: number
  /** The sizes one step in and out, if there is one. */
  zoomIn: number | undefined
  zoomOut: number | undefined
  onZoom: (zoom: Zoom) => void
}) {
  const value = `${Math.floor(scale * 100)}%`
  return (
    <TldrawUiDropdownMenuRoot id="zoom-menu">
      <TldrawUiDropdownMenuTrigger>
        <TldrawUiButton type="icon" className="tlui-zoom-menu__button" title={`Zoom — ${value}`} aria-label={`Zoom — ${value}`}>
          <span style={{ flexGrow: 0, textAlign: 'center' }}>{value}</span>
        </TldrawUiButton>
      </TldrawUiDropdownMenuTrigger>
      <TldrawUiDropdownMenuContent className="ca-menu" side="top" align="end" alignOffset={0} sideOffset={8}>
        <TldrawUiMenuContextProvider type="menu" sourceId="zoom-menu">
          <TldrawUiMenuGroup id="zoom">
            <TldrawUiMenuItem
              id="zoom-in"
              label="action.zoom-in"
              kbd="cmd+=,ctrl+=,="
              readonlyOk
              noClose
              disabled={zoomIn === undefined}
              onSelect={() => {
                if (zoomIn !== undefined) onZoom(zoomIn)
              }}
            />
            <TldrawUiMenuItem
              id="zoom-out"
              label="action.zoom-out"
              kbd="cmd+-,ctrl+-,-"
              readonlyOk
              noClose
              disabled={zoomOut === undefined}
              onSelect={() => {
                if (zoomOut !== undefined) onZoom(zoomOut)
              }}
            />
            <TldrawUiMenuItem id="zoom-to-100" label="action.zoom-to-100" kbd="shift+0" readonlyOk onSelect={() => onZoom(1)} />
            <TldrawUiMenuItem id="zoom-to-fit" label="action.zoom-to-fit" kbd="shift+1" readonlyOk onSelect={() => onZoom('fit')} />
          </TldrawUiMenuGroup>
        </TldrawUiMenuContextProvider>
      </TldrawUiDropdownMenuContent>
    </TldrawUiDropdownMenuRoot>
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

/** tldraw insets a button's highlight by this much from the button's box. */
const HIGHLIGHT_INSET = 4

/**
 * The highlight of the selected format tab, as one shape that slides to the tab that was picked
 * instead of one background vanishing and another appearing: the preview changes with the tab, and
 * the eye follows the selection there. It has the shape and color of tldraw's own highlight, takes
 * its first place without a slide, and jumps when reduced motion is on (see styles.css).
 *
 * Only the format tabs have it. Every other row of choices keeps tldraw's static highlight.
 *
 * @param layout Changes whenever the selected tab or the row of tabs does.
 */
function useTabHighlight(layout: string) {
  const ref = useRef<HTMLSpanElement>(null)
  const [box, setBox] = useState<{ x: number; width: number } | null>(null)
  const [slides, setSlides] = useState(false)

  useLayoutEffect(() => {
    const row = ref.current?.parentElement
    if (!row) return
    const measure = () => {
      const active = row.querySelector<HTMLElement>('[data-isactive="true"]')
      // Without a selected tab the highlight stays where it was, hidden.
      if (!active) return
      const next = { x: active.offsetLeft + HIGHLIGHT_INSET, width: active.offsetWidth - HIGHLIGHT_INSET * 2 }
      setBox((current) => (current && current.x === next.x && current.width === next.width ? current : next))
    }
    measure()
    // Labels change width with the fonts and with the formats that are ticked. A tab can move
    // while the row keeps its width (the narrow layout drops labels), so every tab is watched too.
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    for (const tab of row.children) observer.observe(tab)
    let live = true
    void document.fonts.ready.then(() => live && measure())
    return () => {
      live = false
      observer.disconnect()
    }
  }, [layout])

  useEffect(() => {
    if (!box || slides) return
    const frame = requestAnimationFrame(() => setSlides(true))
    return () => cancelAnimationFrame(frame)
  }, [box, slides])

  return { ref, box, slides }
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
 * The transport's state, which behaves like a video player's. While the loop plays, the preview
 * owns the clock and reports it here; while it is paused, the slider sets the position.
 *
 * A click on the timeline moves the loop there and leaves it as it was: playing goes on from that
 * point, paused stays paused. A drag holds the loop for as long as it lasts, so the frame under
 * the thumb can be read, and lets go of it in the state it took it in. Space and the play button
 * are the only things that play or pause. When `restart` changes, the loop is back at its first
 * frame, the scene's poster, and playing.
 */
function usePlayback(restart: string) {
  const [t, setT] = useState(0)
  const [playing, setRunning] = useState(true)
  /** What the user asked for, play or pause. The loop itself also stands still during a drag and for the moment of a seek. */
  const wanted = useRef(true)
  /** True while a pointer is down on the timeline. */
  const holding = useRef(false)
  /** Set by a seek that stopped a playing loop to move it; the loop plays on once the preview has the position. */
  const resume = useRef(false)

  // Reset while rendering, not in an effect: a format's preview mounts anew and reads `t` as it mounts.
  const [started, setStarted] = useState(restart)
  if (started !== restart) {
    setStarted(restart)
    setT(0)
    setRunning(true)
    wanted.current = true
  }

  const setPlaying = useCallback((play: boolean) => {
    wanted.current = play
    // During a drag the choice waits for the release.
    if (!holding.current) setRunning(play)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.code !== 'Space' || /INPUT|TEXTAREA|BUTTON/.test(target.tagName) || target.isContentEditable || overlayOpen()) return
      e.preventDefault()
      setPlaying(!wanted.current)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setPlaying])

  // The preview reads a position only while it stands still. This runs after the preview's own
  // effects, so by now it has the position a seek gave it.
  useEffect(() => {
    if (!resume.current || holding.current) return
    resume.current = false
    setRunning(wanted.current)
  })

  /** A pointer went down on the timeline: the loop waits until it is released, wherever that is. */
  const hold = useCallback(() => {
    if (holding.current) return
    holding.current = true
    setRunning(false)
    const release = () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      holding.current = false
      resume.current = false
      setRunning(wanted.current)
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }, [])

  const seek = useCallback((next: number) => {
    // From the keyboard there is no press to wait for: a playing loop stops for the jump and plays on.
    if (!holding.current && wanted.current) {
      resume.current = true
      setRunning(false)
    }
    setT(Math.min(next, 1 - 1 / FRAME_COUNT))
  }, [])

  return { t, playing, setPlaying, seek, hold, onTime: setT }
}

const LICENSE_URL = 'https://tldraw.dev/pricing?utm_source=sdk&utm_medium=organic&utm_campaign=watermark'

/**
 * tldraw's notice for a missing license key, live. The SDK puts it into every editor, and so into
 * every frame of the preview and the export, but those editors work out of sight and inert: the
 * notice in the picture cannot be clicked. This is the same notice once more, over the first
 * preview: the SDK's class, markup, text, tooltip and link, so tldraw's own styles lay it out and
 * the picture's copy stays as it is.
 */
function LicenseNotice() {
  const unlicensed = useUnlicensed()
  if (!unlicensed) return null
  return (
    <div className="tl-watermark_SEE-LICENSE ca-license-notice" data-unlicensed="true" data-testid="ca-license-notice">
      <button
        type="button"
        title="The tldraw SDK requires a license key to work in production. You can get a free 100-day trial license at tldraw.dev/pricing."
        onClick={() => window.open(LICENSE_URL, '_blank')}
      >
        Get a license for production
      </button>
    </div>
  )
}

/**
 * A logo that is lost on its canvas, said where it is lost: over the preview, at its top, with the
 * two ways out as buttons. Not a dialog, and nothing changes until one is pressed. A light logo on
 * the light canvas is drawn in black or goes on the dark canvas; a dark logo on the dark canvas,
 * as after replacing a white logo there, is drawn in white or goes on the light canvas. Drawn in
 * one color is offered only for a logo of one color (`canInk`).
 */
function ContrastNotice({
  logo,
  settings,
  onChange,
}: {
  logo: PreparedLogo | null
  settings: Settings
  onChange: <K extends keyof Settings>(key: K, value: Settings[K]) => void
}) {
  const about = logoNotice(logo, settings)
  if (about !== 'light' && about !== 'dark') return null
  const light = about === 'light'
  const ink = { label: light ? 'Draw it in black' : 'Draw it in white', onClick: () => onChange('logoInk', 'ink') }
  const canvas = { label: light ? 'Use dark canvas' : 'Use light canvas', onClick: () => onChange('theme', light ? 'dark' : 'light') }
  const actions = canInk(logo) ? [canvas, ink] : [canvas]
  return (
    <div className="ca-stage__notice">
      <Notice tone="warning" actions={actions}>
        {light ? 'This logo is light and hard to see on the light canvas.' : 'This logo is dark and hard to see on the dark canvas.'}
      </Notice>
    </div>
  )
}
