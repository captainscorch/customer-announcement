import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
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
import { createLoopClock, renderPoster, safeZone, ScenePreview, stageSize, useUnlicensed } from '../app/engineAdapter'
import { useAppToasts } from '../app/toasts'
import type { PreparedLogo } from '../lib/logo'
import { LOGO_SCALE_MAX, LOGO_SCALE_MIN, logoScaleLabel, magneticLogoScale, type Settings } from '../lib/settings'
import { isRead } from '../lib/wordBreaks'
import { FRAME_COUNT, LOOP_SECONDS, type Format } from '../lib/types'
import { contrastProblem } from './contrast'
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
const ZOOM_MIN = ZOOM_STEPS[0]
const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1]
/** A pinch or a Cmd/Ctrl wheel: tldraw's share of a zoom per pixel, and its most per event (10 px). */
const WHEEL_ZOOM_PER_PIXEL = 0.01
const WHEEL_ZOOM_MAX_PIXELS = 10

/** The next step above or below a scale, if there is one. A fitted preview is between two steps. */
function zoomStep(scale: number, direction: 1 | -1): number | undefined {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > scale + 0.001)
  return [...ZOOM_STEPS].reverse().find((step) => step < scale - 0.001)
}

/**
 * Whether a dialog or a menu is open. The preview's shortcuts belong to the page behind it, and
 * that page is not what the keys are meant for then.
 */
function overlayOpen(): boolean {
  return !!document.querySelector('.tlui-dialog__content, [data-radix-menu-content], [data-radix-popper-content-wrapper]')
}

/** How long the preview holds its first frame for a reading of the logo's words before it plays without. */
const READING_WAIT_MS = 3000

/**
 * The main area: the video at the chosen format with the transport below, or stills of all chosen
 * formats side by side. Holds the playback state, so the sidebar does not re-render every frame.
 */
export function Stage({
  settings,
  logo: givenLogo,
  logoVersion,
  reading = false,
  formats,
  activeFormat,
  onSelectFormat,
  showSafeZone,
  onShowSafeZone,
  onDropFile,
  onChange,
  onResizeLogo,
  readOnly = false,
  overview: givenOverview,
  onOverview,
  hideContrastNotice = false,
  onLogoScaleLimit,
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
  /** Shows or hides the safe zone over the preview. Without it the preview offers no switch. */
  onShowSafeZone?: (show: boolean) => void
  onDropFile: (file: File) => void
  /** Changes a setting: the contrast notice's ways out. */
  onChange?: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  /** Sets the logo's size from its handles over the preview: `start` and `end` bracket one drag, one step of undo. */
  onResizeLogo?: (value: number, phase: 'start' | 'move' | 'end') => void
  /** Only to look at: no dropped file replaces the logo, and the logo cannot be selected. */
  readOnly?: boolean
  /** The posters side by side instead of the playing video, where the editor holds it (the sidebar opens it too). */
  overview?: boolean
  onOverview?: (overview: boolean) => void
  /** Leaves the notice about a logo hard to see out, while a dialog says it instead. */
  hideContrastNotice?: boolean
  /** The largest size setting that still makes the logo larger in the format on show; null while unknown. */
  onLogoScaleLimit?: (limit: number | null) => void
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [ownOverview, setOwnOverview] = useState(false)
  const overview = givenOverview ?? ownOverview
  const setOverview = onOverview ?? setOwnOverview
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
  const showOverview = overview && formats.length > 0
  const single = usePlayback(restart, { autoplay: true, keys: !showOverview })
  // The overview opens on stills and plays only when asked, all formats on one clock.
  const all = usePlayback(String(showOverview), { autoplay: false, keys: showOverview })
  const { t, playing: running, setPlaying, seek, hold, onTime } = showOverview ? all : single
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

  // With no format ticked there is nothing to preview: the viewport says so instead of playing a 16:9 nobody chose.
  const shown = useMemo(() => (formats.length === 0 ? [] : showOverview ? formats : [activeFormat]), [formats, showOverview, activeFormat])

  // ── All formats, playing ──
  // Stills until the overview is first played or scrubbed; from then on a live preview per format, every one
  // painting the position of one clock, so they start, run and scrub together. The clock waits
  // until every preview has its stage, and the stills stay over them until then. It runs on the
  // time that has passed, so where painting cannot keep up a preview skips frames, never falls behind.
  const [live, setLive] = useState(false)
  if (showOverview && (playing || t > 0) && !live) setLive(true)
  if (!showOverview && live) setLive(false)
  const [painting, setPainting] = useState(0)
  const [clock] = useState(() => createLoopClock(setPainting))
  const ready = painting >= shown.length
  useEffect(() => {
    if (!live || !playing) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      if (clock.size >= shown.length) {
        const next = (clock.t + (now - last) / 1000 / LOOP_SECONDS) % 1
        clock.set(next)
        onLoopTime(next)
      }
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [live, playing, clock, shown.length, onLoopTime])
  // Stopped, the clock takes the timeline's position, also the 0 the overview opens at.
  useEffect(() => {
    if (!playing) clock.set(t)
  }, [playing, t, clock])

  const highlight = useTabHighlight(`${showOverview ? '' : activeFormat.id}|${formats.map((format) => format.id).join()}`)
  const room = { w: box.w - PADDING * 2, h: box.h - PADDING * 2 }
  const fit = useMemo(() => fitScale(shown, room.w, room.h, showOverview ? LABEL : 0), [shown, room.w, room.h, showOverview])
  // The overview always fits. One format is shown as large as fits, or at a share of its pixels.
  const zoomed = !showOverview && zoom !== 'fit'
  const scale = zoomed && fit > 0 ? zoom : fit
  const zoomIn = zoomStep(scale, 1)
  const zoomOut = zoomStep(scale, -1)

  // ── The logo, selected ──
  // A click on the logo in the preview selects it, as a click on a shape in tldraw: tldraw's
  // selection outline and corner handles go round it. A click hits the logo where it is in the frame
  // on show; the preview then goes to the finished logo, frame 0, and stops while it is selected,
  // and plays on after, if it played before. Dragging a corner scales the logo about its middle: the size the Size
  // slider sets, held on S, M and L for a moment, one drag one step of undo. Escape or a click
  // anywhere else lets go. Editor chrome only: it is over the preview, never in a frame.
  const measureLogo = useRef<LogoMeasure | null>(null)
  const onLogoBox = useCallback((measure: LogoMeasure | null) => {
    measureLogo.current = measure
  }, [])
  // Polled: the scene lays the logo out again on any change of settings, format or logo, and says nothing when it does.
  const measureLimit = useRef<(() => number | null) | null>(null)
  const onLogoLimit = useCallback((measure: (() => number | null) | null) => {
    measureLimit.current = measure
  }, [])
  const reportLimit = useRef(onLogoScaleLimit)
  reportLimit.current = onLogoScaleLimit
  const reportsLimit = !!onLogoScaleLimit
  useEffect(() => {
    if (!reportsLimit) return
    let last: number | null | undefined
    const read = () => {
      const limit = measureLimit.current?.() ?? null
      const rounded = limit === null ? null : Math.round(limit * 100) / 100
      if (rounded !== last) reportLimit.current?.((last = rounded))
    }
    read()
    const timer = setInterval(read, 400)
    return () => clearInterval(timer)
  }, [reportsLimit])
  const canSelect = !readOnly && !!logo && !held && !showOverview && !!onResizeLogo
  const [selected, setSelected] = useState(false)
  const [logoBox, setLogoBox] = useState<Box | null>(null)
  const playedBefore = useRef(false)
  const deselect = useCallback(() => {
    setSelected((was) => {
      if (was && playedBefore.current) setPlaying(true)
      return false
    })
  }, [setPlaying])
  if (selected && !canSelect) setSelected(false)
  const select = () => {
    if (selected) return
    playedBefore.current = playing
    setPlaying(false)
    seek(0)
    setSelected(true)
  }
  // Measured anew whenever the picture may have changed under it, once the preview has drawn it.
  useEffect(() => {
    if (!selected) return
    let frames = 0
    let raf = requestAnimationFrame(function measure() {
      setLogoBox(measureLogo.current?.() ?? null)
      if (++frames < 6) raf = requestAnimationFrame(measure)
    })
    return () => cancelAnimationFrame(raf)
  }, [selected, settings, activeFormat, logo, scale])
  // A new style, format or logo lets go of it.
  const selectedFor = useRef(restart)
  useEffect(() => {
    if (selectedFor.current !== restart) deselect()
    selectedFor.current = restart
  }, [restart, deselect])
  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !overlayOpen()) deselect()
    }
    // A press anywhere else lets go: not on the preview, which decides for itself, and not in the zoom menu,
    // whose "Zoom to selection" needs the selection.
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.('.ca-frame, .ca-zoom, [data-radix-menu-content]')) return
      deselect()
    }
    // Before a menu sees the key: Escape that closes a menu keeps the selection.
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [selected, deselect])
  const onFramePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canSelect || e.button !== 0) return
    const frame = e.currentTarget.getBoundingClientRect()
    // Where the logo is in the frame on show: as in tldraw, what is clicked is what is seen.
    const box = measureLogo.current?.()
    const x = (e.clientX - frame.left) / frame.width
    const y = (e.clientY - frame.top) / frame.height
    if (box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) select()
    else deselect()
  }

  // Dragging a corner. The size follows the pointer's distance from the logo's middle, from the
  // size it had when the drag began; a readout beside the pointer says where it is.
  const [readout, setReadout] = useState<{ x: number; y: number; text: string } | null>(null)
  const dragHandle = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!logoBox || !onResizeLogo) return
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    const frame = handle.closest('.ca-frame')!.getBoundingClientRect()
    const centre = { x: frame.left + (logoBox.x + logoBox.w / 2) * frame.width, y: frame.top + (logoBox.y + logoBox.h / 2) * frame.height }
    const from = Math.max(4, Math.hypot(e.clientX - centre.x, e.clientY - centre.y))
    const start = settings.logoScale
    let size = start
    handle.setPointerCapture(e.pointerId)
    onResizeLogo(start, 'start')
    setReadout({ x: e.clientX, y: e.clientY, text: logoScaleLabel(start, 'short') })
    const move = (event: PointerEvent) => {
      const position = Math.max(LOGO_SCALE_MIN, Math.min(LOGO_SCALE_MAX, (start * Math.hypot(event.clientX - centre.x, event.clientY - centre.y)) / from))
      const next = magneticLogoScale(position)
      if (next !== size) {
        size = next
        onResizeLogo(next, 'move')
      }
      setReadout({ x: event.clientX, y: event.clientY, text: logoScaleLabel(size, 'short') })
    }
    const end = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      onResizeLogo(size, 'end')
      setReadout(null)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  // A new size keeps one point of the frame where it was on screen: the pointer's for a pinch, the
  // middle of the viewport for a key or the menu, as tldraw zooms its camera. The point is taken
  // before the size changes and the scroll moved to it once the frame has its new size.
  const anchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  const zoomTo = useCallback((next: Zoom, at?: { x: number; y: number }, centre?: { fx: number; fy: number }) => {
    const scroller = scrollRef.current
    const frame = scroller?.querySelector<HTMLElement>('.ca-frame')
    if (scroller && frame) {
      const view = scroller.getBoundingClientRect()
      const point = at ?? { x: view.left + view.width / 2, y: view.top + view.height / 2 }
      const box = frame.getBoundingClientRect()
      // With `centre`, that point of the frame comes to the middle of the viewport instead.
      anchor.current = centre ? { ...centre, x: point.x, y: point.y } : { fx: (point.x - box.left) / box.width, fy: (point.y - box.top) / box.height, x: point.x, y: point.y }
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

  // tldraw's "Zoom to selection" (Shift + 2): the selected logo fills the viewport but for tldraw's
  // inset (28 % of the viewport's width, 256 px at most), no closer than 100 % or the zoom already
  // set, and comes to its middle.
  const zoomToSelection = useCallback(() => {
    if (!selected || !logoBox) return
    const inset = Math.min(256, room.w * 0.28)
    const fits = Math.min((room.w - inset) / (logoBox.w * activeFormat.width), (room.h - inset) / (logoBox.h * activeFormat.height))
    const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.max(1, scale), fits))
    zoomTo(next, undefined, { fx: logoBox.x + logoBox.w / 2, fy: logoBox.y + logoBox.h / 2 })
  }, [selected, logoBox, room.w, room.h, activeFormat, scale, zoomTo])

  // Gestures over the preview, as over tldraw's canvas. A pinch, which a trackpad sends as a wheel
  // with Ctrl, and a wheel with Cmd or Ctrl held zoom the preview at the pointer, between the zoom
  // menu's 10 and 200 %. A plain wheel or two fingers pan a preview that is larger than its area
  // (the browser scrolls it) and do nothing otherwise. Safari's own gesture events are taken from
  // the page, as tldraw takes them, and zoom the preview the same way. The logo's size is never
  // changed by a gesture: a stray pinch must not change the video. It has its handles (`LogoHandles`).
  const gesture = useRef({ scale, showOverview: false })
  gesture.current = { scale, showOverview }
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        if (!el.querySelector('.ca-stage__scroll--zoomed')) e.preventDefault()
        return
      }
      e.preventDefault()
      if (gesture.current.showOverview) return
      // A wheel that reports lines, as Firefox's does, is counted at 16 px a line.
      const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY
      const step = Math.max(-WHEEL_ZOOM_MAX_PIXELS, Math.min(WHEEL_ZOOM_MAX_PIXELS, pixels)) * WHEEL_ZOOM_PER_PIXEL
      const current = gesture.current.scale
      const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, current * (1 - step)))
      if (Math.abs(next - current) < 0.0001) return
      // Several events can come before the next render: each goes on from the last.
      gesture.current.scale = next
      zoomTo(next, { x: e.clientX, y: e.clientY })
    }
    // Safari reports a pinch as a scale since the gesture began: each change zooms by its ratio to the last.
    let lastScale = 1
    const onGesture = (e: Event) => {
      if (!el.contains(e.target as Node)) return
      e.preventDefault()
      const { scale = 1, clientX, clientY } = e as Event & { scale?: number; clientX: number; clientY: number }
      if (e.type === 'gesturestart') lastScale = scale
      if (e.type !== 'gesturechange' || scale <= 0 || lastScale <= 0 || gesture.current.showOverview) return
      const current = gesture.current.scale
      const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, current * (scale / lastScale)))
      lastScale = scale
      if (Math.abs(next - current) < 0.0001) return
      gesture.current.scale = next
      zoomTo(next, { x: clientX, y: clientY })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, onGesture)
    return () => {
      el.removeEventListener('wheel', onWheel)
      for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.removeEventListener(type, onGesture)
    }
  }, [zoomTo])

  // tldraw's zoom shortcuts, for the preview, wherever the focus is in the editor except in a
  // text field: Cmd or Ctrl with = and −, or the bare keys, step in and out, Shift + 0 is 100 %
  // and Shift + 1 fits, Shift + 2 zooms to the selected logo. With Cmd or Ctrl the browser would zoom the page instead, so the keys are
  // taken from it, as tldraw's canvas takes them.
  const zoomKeys = useRef({ zoomIn, zoomOut, zoomToSelection })
  zoomKeys.current = { zoomIn, zoomOut, zoomToSelection }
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
      else if (e.shiftKey && !command && e.code === 'Digit2') {
        e.preventDefault()
        zoomKeys.current.zoomToSelection()
        return
      }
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
            {/* With one format there is nothing to set side by side, and the same view shows that format's poster. */}
            <TldrawUiToolbarButton
              type="icon"
              className="ca-tabs__all"
              title={formats.length > 1 ? 'Show all formats side by side' : 'Show the poster of this format'}
              isActive={showOverview}
              aria-pressed={showOverview}
              onClick={() => setOverview(!showOverview)}
            >
              <TldrawUiButtonIcon icon="pack" />
              <TldrawUiButtonLabel>{postersLabel(formats.length)}</TldrawUiButtonLabel>
            </TldrawUiToolbarButton>
            {onShowSafeZone && (
              <TldrawUiToolbarButton
                type="icon"
                title="Show what feeds crop or cover"
                isActive={showSafeZone}
                aria-pressed={showSafeZone}
                onClick={() => onShowSafeZone(!showSafeZone)}
              >
                <TldrawUiButtonIcon icon="corners" />
                <TldrawUiButtonLabel>Safe zone</TldrawUiButtonLabel>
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
                  <div className="ca-frame" style={{ width, height }} onPointerDown={showOverview ? undefined : onFramePointerDown}>
                    {showOverview && live ? (
                      <>
                        <ScenePreview
                          sceneId={settings.sceneId}
                          logo={logo}
                          settings={settings}
                          format={format}
                          playing={false}
                          clock={clock}
                          label={`Preview of the video, ${format.label} ${format.ratio}`}
                        />
                        {!ready && <Poster logo={logo} settings={settings} format={format} width={width} over />}
                      </>
                    ) : showOverview ? (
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
                        onLogoBox={onLogoBox}
                        onLogoLimit={onLogoLimit}
                      />
                    )}
                    {selected && logoBox && !showOverview && <LogoHandles box={logoBox} onDrag={dragHandle} />}
                    {showSafeZone && <SafeZone format={format} />}
                    {index === 0 && !showOverview && <LicenseNotice format={format} width={width} />}
                    {!logo && !showOverview && (
                      <div className="ca-frame__empty">
                        <strong>{readOnly ? 'No logo yet' : 'Drop a logo here'}</strong>
                        {!readOnly && <span>SVG or PNG, best with a transparent background</span>}
                      </div>
                    )}
                  </div>
                )
                if (!showOverview) return <div key={format.id}>{frame}</div>
                // The license notice has a button of its own, which may not sit inside the frame's
                // button: it lies over the frame as the button's sibling instead.
                return (
                  <div key={format.id} className="ca-frames__cell">
                    <button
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
                    {index === 0 && (
                      <div className="ca-frames__over" style={{ width, height }}>
                        <LicenseNotice format={format} width={width} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
        {!readOnly && onChange && !hideContrastNotice && <ContrastNotice logo={logo} settings={settings} onChange={onChange} />}
        {!showOverview && formats.length > 0 && (
          <div className="ca-stage__caption">
            {activeFormat.label} · {activeFormat.ratio} · {activeFormat.width} × {activeFormat.height}
            {held && ' · Reading the logo…'}
          </div>
        )}
      </div>

      <div ref={dock} className="ca-stage__bottom">
        <div className="ca-panel ca-transport">
          <TldrawUiButton
            type="icon"
            className="ca-transport__play"
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={playing ? 'Pause' : 'Play'}
            // While the preview waits for a reading, Play stops the wait and plays with the cut it has; in the overview it also plays.
            onClick={() => {
              if (held) setGaveUpOn(givenLogo)
              if (!held || showOverview) setPlaying(!playing)
            }}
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
        {showOverview ? (
          <div className="ca-panel ca-panel--note">
            {formats.length > 1
              ? `${live ? '' : 'Stills of the finished logo. '}Click a format to open it.`
              : `${live ? '' : 'A still of the finished logo. '}Click it to open the format.`}
          </div>
        ) : (
          <div className="ca-panel ca-zoom">
            <ZoomMenu scale={scale} zoomIn={zoomIn} zoomOut={zoomOut} onZoom={zoomTo} onZoomToSelection={selected && logoBox ? zoomToSelection : undefined} />
          </div>
        )}
      </div>
      {readout && (
        <div className="ca-logo-readout" style={{ left: readout.x + 14, top: readout.y + 18 }} aria-hidden>
          {readout.text}
        </div>
      )}
    </main>
  )
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}
type LogoMeasure = () => Box | null

/** The corners of tldraw's selection, with the resize cursor each has in tldraw. */
const CORNERS = [
  { id: 'top-left', x: 0, y: 0, cursor: 'nwse-resize' },
  { id: 'top-right', x: 1, y: 0, cursor: 'nesw-resize' },
  { id: 'bottom-right', x: 1, y: 1, cursor: 'nwse-resize' },
  { id: 'bottom-left', x: 0, y: 1, cursor: 'nesw-resize' },
] as const

/**
 * tldraw's selection round the logo: its outline in the selection color and its square corner
 * handles, 8 px, filled with the canvas color, as `SelectionForegroundOverlayUtil` draws them.
 * Over the preview, so in no frame of the video.
 */
function LogoHandles({ box, onDrag }: { box: Box; onDrag: (e: ReactPointerEvent<HTMLDivElement>) => void }) {
  return (
    <div
      className="ca-logo-selection"
      style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
      data-testid="ca-logo-selection"
    >
      {CORNERS.map((corner) => (
        <div
          key={corner.id}
          className="ca-logo-selection__handle"
          data-corner={corner.id}
          style={{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%`, cursor: corner.cursor }}
          onPointerDown={onDrag}
        />
      ))}
    </div>
  )
}

/**
 * tldraw's zoom menu, for the preview. The button states the size the preview has, in percent of
 * the video's pixels, also while it is fitted; the menu has tldraw's five commands with tldraw's
 * labels and shortcuts, "Zoom to selection" on while the logo is selected. tldraw's own `DefaultZoomMenu` reads the zoom from an editor's camera,
 * which this page does not have, so this is the same button (`tlui-zoom-menu__button`) and the same
 * menu items on the preview's size. "Zoom in" and "Zoom out" leave the menu open, as in tldraw.
 */
function ZoomMenu({
  scale,
  zoomIn,
  zoomOut,
  onZoom,
  onZoomToSelection,
}: {
  scale: number
  /** The sizes one step in and out, if there is one. */
  zoomIn: number | undefined
  zoomOut: number | undefined
  onZoom: (zoom: Zoom) => void
  /** Zooms to the selected logo; off while nothing is selected. */
  onZoomToSelection: (() => void) | undefined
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
            <TldrawUiMenuItem
              id="zoom-to-selection"
              label="action.zoom-to-selection"
              kbd="shift+2"
              readonlyOk
              disabled={!onZoomToSelection}
              onSelect={() => onZoomToSelection?.()}
            />
          </TldrawUiMenuGroup>
        </TldrawUiMenuContextProvider>
      </TldrawUiDropdownMenuContent>
    </TldrawUiDropdownMenuRoot>
  )
}

/**
 * The finished-logo frame of one format as a still. The overview shows these until it is played:
 * the engine renders them one after the other on editors it reuses, where a live preview per
 * format keeps one tldraw editor per format drawing at once. `over` lays it over a live preview.
 */
function Poster({ logo, settings, format, width, over = false }: { logo: PreparedLogo | null; settings: Settings; format: Format; width: number; over?: boolean }) {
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

  return url ? <img className={over ? 'ca-frame__poster ca-frame__poster--over' : 'ca-frame__poster'} src={url} alt="" draggable={false} /> : null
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
 * frame, the scene's poster, and playing if `autoplay`. Space plays and pauses while `keys` is set.
 */
function usePlayback(restart: string, { autoplay, keys }: { autoplay: boolean; keys: boolean }) {
  const [t, setT] = useState(0)
  const [playing, setRunning] = useState(autoplay)
  /** What the user asked for, play or pause. The loop itself also stands still during a drag and for the moment of a seek. */
  const wanted = useRef(autoplay)
  /** True while a pointer is down on the timeline. */
  const holding = useRef(false)
  /** Set by a seek that stopped a playing loop to move it; the loop plays on once the preview has the position. */
  const resume = useRef(false)

  // Reset while rendering, not in an effect: a format's preview mounts anew and reads `t` as it mounts.
  const [started, setStarted] = useState(restart)
  if (started !== restart) {
    setStarted(restart)
    setT(0)
    setRunning(autoplay)
    wanted.current = autoplay
  }

  const setPlaying = useCallback((play: boolean) => {
    wanted.current = play
    // During a drag the choice waits for the release.
    if (!holding.current) setRunning(play)
  }, [])

  useEffect(() => {
    if (!keys) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      // A button that was clicked keeps the focus, but Space still means play: only a button reached with the keyboard keeps its Space.
      const keyboardButton = target.tagName === 'BUTTON' && target.matches(':focus-visible')
      if (e.code !== 'Space' || /INPUT|TEXTAREA|SELECT/.test(target.tagName) || keyboardButton || target.isContentEditable || overlayOpen()) return
      e.preventDefault()
      setPlaying(!wanted.current)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keys, setPlaying])

  // The preview reads a position only while it stands still. A seek changes `t` and stops the loop; this runs after
  // the preview's own effects for that render, so the preview has the position.
  useEffect(() => {
    if (!resume.current || holding.current) return
    resume.current = false
    setRunning(wanted.current)
  }, [t, playing])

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
 * notice in the picture cannot be clicked. This is the same notice once more: the SDK's class,
 * markup, text, tooltip and link, laid out by tldraw's own styles in a box of the stage editor's
 * size and scaled as the frame is. So it stands exactly over the notice in the picture, and the
 * two read as one, at every zoom of the preview.
 */
function LicenseNotice({ format, width }: { format: Format; width: number }) {
  const unlicensed = useUnlicensed()
  if (!unlicensed) return null
  const stage = stageSize(format)
  return (
    <div className="ca-license-layer" style={{ width: stage.width, height: stage.height, transform: `scale(${width / stage.width})` }}>
      <div className="tl-watermark_SEE-LICENSE ca-license-notice" data-unlicensed="true" data-testid="ca-license-notice">
        <button
          type="button"
          title="The tldraw SDK requires a license key to work in production. You can get a free 100-day trial license at tldraw.dev/pricing."
          onClick={() => window.open(LICENSE_URL, '_blank')}
        >
          Get a license for production
        </button>
      </div>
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
  const problem = contrastProblem(logo, settings)
  if (!problem) return null
  const actions = problem.fixes.map(({ label, patch }) => ({
    label,
    onClick: () => {
      for (const [key, value] of Object.entries(patch)) onChange(key as keyof Settings, value as Settings[keyof Settings])
    },
  }))
  return (
    <div className="ca-stage__notice">
      <Notice tone="warning" actions={actions}>
        {problem.message}
      </Notice>
    </div>
  )
}

/** The name of the button over the preview that shows the posters, which the sidebar quotes. */
export function postersLabel(formatCount: number): string {
  return formatCount > 1 ? 'All formats' : 'Preview posters'
}
