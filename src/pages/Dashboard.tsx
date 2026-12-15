import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiDropdownMenuContent,
  TldrawUiDropdownMenuGroup,
  TldrawUiDropdownMenuItem,
  TldrawUiDropdownMenuRoot,
  TldrawUiDropdownMenuTrigger,
  TldrawUiIcon,
  useDialogs,
} from 'tldraw'
import { useDeletions } from '../app/deletions'
import { canExport, getScene, renderPoster, ScenePreview, scenes } from '../app/engineAdapter'
import { useAppToasts } from '../app/toasts'
import { COMPACT_NOTE, useCompact } from '../app/useCompact'
import { useProjectActions } from '../app/useProjectActions'
import { HoldMenuItem } from '../components/HoldMenuItem'
import { PreferenceItems } from '../components/menus'
import { TextField } from '../components/Sidebar'
import { SolidButton } from '../components/ui'
import { listProjects, PROJECT_CHANGED } from '../lib/db'
import { ACCEPTED_TYPES, prepareLogo, type PreparedLogo } from '../lib/logo'
import { loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import { EMPTY_STILL, stillOf } from '../lib/styleStills'
import { DEFAULT_SETTINGS, type SceneId, type Settings } from '../lib/settings'
import { getFormat, type ProjectRecord } from '../lib/types'

/** How a click on a card selects: the card alone added, the card in or out, or every card from the last one clicked. */
type SelectHow = 'add' | 'toggle' | 'range'

const BatchExportDialog = lazy(() => import('../components/ExportDialog').then((m) => ({ default: m.BatchExportDialog })))

export function Dashboard() {
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null)
  const [query, setQuery] = useState('')
  const actions = useProjectActions()
  const { restored } = useDeletions()
  // A narrow window lists the videos to play and download, and has nothing to make or change them with.
  const compact = useCompact()
  const drop = useLogoDrop(!compact)

  const refresh = useCallback(() => {
    listProjects().then(setProjects)
  }, [])

  // Read again when a deleted video is brought back.
  useEffect(refresh, [refresh, restored])
  // And when a video is written while the dashboard is on show: the editor that was just left
  // writes its last change and then its new thumbnail, which can take a moment longer.
  useEffect(() => {
    window.addEventListener(PROJECT_CHANGED, refresh)
    return () => window.removeEventListener(PROJECT_CHANGED, refresh)
  }, [refresh])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!projects || !q) return projects
    return projects.filter((p) => p.name.toLowerCase().includes(q))
  }, [projects, query])

  // Selecting videos to export together, as files in a file browser or shapes on tldraw's canvas: "Select" in the
  // bar or in a card's menu, a shift- or cmd-click on a card, or a drag on the empty page starts it. A narrow window
  // only lists the videos and offers none of it.
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const selecting = selection !== null && !compact
  // The card clicked last, where a shift-click's range starts. The range runs in the order the grid shows.
  const anchor = useRef<string | null>(null)
  const shown = useRef(filtered)
  shown.current = filtered
  const select = useCallback((id: string, how: SelectHow) => {
    const order = (shown.current ?? []).map((p) => p.id)
    const from = anchor.current && order.includes(anchor.current) ? order.indexOf(anchor.current) : order.indexOf(id)
    const to = order.indexOf(id)
    const range = how === 'range' ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : []
    setSelection((current) => {
      const next = new Set(current)
      if (how === 'range') for (const each of range) next.add(each)
      else if (how === 'toggle' && next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    if (how !== 'range') anchor.current = id
  }, [])
  // Ids of videos that are gone meanwhile do not count.
  const selected = useMemo(() => (projects ?? []).filter((p) => selection?.has(p.id)), [projects, selection])
  const allSelected = !!filtered?.length && filtered.every((p) => selection?.has(p.id))
  useEffect(() => {
    if (!selecting) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.tlui-dialog__overlay, [role="menu"]')) setSelection(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selecting])

  const { addDialog } = useDialogs()
  const exportSelected = () => {
    addDialog({
      preventBackgroundClose: true,
      component: ({ onClose }) => (
        <Suspense fallback={null}>
          <BatchExportDialog projects={selected} onClose={onClose} />
        </Suspense>
      ),
    })
  }

  // A drag that starts on the empty page draws tldraw's selection box and selects every card it touches; with shift,
  // those come on top of the selection there is. A click there without a drag clears the selection.
  const root = useRef<HTMLDivElement>(null)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const startMarquee = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (compact || e.pointerType !== 'mouse' || e.button !== 0 || !projects?.length) return
    if ((e.target as Element).closest('.ca-card, button, a, input, [role="toolbar"], .ca-dashboard__bar')) return
    const el = e.currentTarget
    // In the page's own coordinates, which scroll with it.
    const at = (x: number, y: number) => {
      const box = el.getBoundingClientRect()
      return { x: x - box.left + el.scrollLeft, y: y - box.top + el.scrollTop }
    }
    const start = at(e.clientX, e.clientY)
    const base = e.shiftKey && selection ? [...selection] : []
    const wasSelecting = selecting
    let dragged = false
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    const onMove = (event: PointerEvent) => {
      const end = at(event.clientX, event.clientY)
      if (!dragged && Math.hypot(end.x - start.x, end.y - start.y) < 4) return
      dragged = true
      const box = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) }
      setMarquee(box)
      const touched = [...el.querySelectorAll<HTMLElement>('[data-project-id]')].filter((card) => {
        const rect = card.getBoundingClientRect()
        const corner = at(rect.left, rect.top)
        return corner.x < box.x + box.w && corner.x + rect.width > box.x && corner.y < box.y + box.h && corner.y + rect.height > box.y
      })
      setSelection(new Set([...base, ...touched.map((card) => card.dataset.projectId!)]))
    }
    const onUp = () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      setMarquee(null)
      if (!dragged && wasSelecting && !e.shiftKey) setSelection(new Set())
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
  }

  return (
    <div ref={root} className="ca-dashboard" onPointerDown={startMarquee}>
      {/* tldraw.com's order: the name in the corner with the menu behind three dots after it, the actions at the trailing edge. */}
      <header className="ca-dashboard__bar">
        <div className="ca-dashboard__name">
          <h1 className="ca-title">Customer announcements</h1>
          <TldrawUiDropdownMenuRoot id="dashboard-menu">
            <TldrawUiDropdownMenuTrigger>
              <TldrawUiButton type="icon" className="ca-more" title="Menu">
                <TldrawUiButtonIcon icon="dots-vertical" small />
              </TldrawUiButton>
            </TldrawUiDropdownMenuTrigger>
            <TldrawUiDropdownMenuContent className="ca-menu" side="bottom" align="start" alignOffset={0} sideOffset={0}>
              <PreferenceItems />
            </TldrawUiDropdownMenuContent>
          </TldrawUiDropdownMenuRoot>
        </div>
        <div className="ca-dashboard__tools">
          {projects && projects.length > 0 && (
            <TextField
              className="ca-field--search"
              ariaLabel="Search videos"
              placeholder="Search"
              value={query}
              onChange={setQuery}
              trailing={<TldrawUiIcon icon="search" label="" small />}
            />
          )}
          {!compact && projects && projects.length > 0 && (
            <TldrawUiButton type="normal" aria-pressed={selecting} onClick={() => setSelection(selecting ? null : new Set())}>
              <TldrawUiButtonLabel>{selecting ? 'Done' : 'Select'}</TldrawUiButtonLabel>
            </TldrawUiButton>
          )}
          {!compact && (
            <SolidButton onClick={() => actions.create()}>
              <TldrawUiButtonIcon icon="plus" small />
              <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
            </SolidButton>
          )}
        </div>
      </header>

      <main className="ca-dashboard__main" data-selecting={selecting || undefined}>
        {compact && <p className="ca-compact-note">{COMPACT_NOTE}</p>}
        {projects === null ? null : projects.length === 0 ? (
          compact ? (
            <div className="ca-empty">
              <h2>No videos yet</h2>
            </div>
          ) : (
            <EmptyDashboard drop={drop} />
          )
        ) : filtered!.length === 0 ? (
          <div className="ca-empty">
            <h2>No video matches “{query.trim()}”</h2>
            <TldrawUiButton type="primary" onClick={() => setQuery('')}>
              <TldrawUiButtonLabel>Clear search</TldrawUiButtonLabel>
            </TldrawUiButton>
          </div>
        ) : (
          <ul className="ca-grid">
            {/* Not among the results of a search: those are the videos that match. */}
            {/* Out of use while selecting, and in its place, so the cards do not move under the pointer. */}
            {!query.trim() && !compact && <NewVideoCard disabled={selecting} />}
            {filtered!.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onChange={refresh}
                readOnly={compact}
                selected={selecting ? selection.has(project.id) : null}
                onSelect={compact ? undefined : select}
              />
            ))}
          </ul>
        )}
      </main>
      {marquee && <div className="ca-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      {selecting && (
        <div className="ca-selection-bar" role="toolbar" aria-label="Selected videos">
          <span className="ca-selection-bar__count" role="status">
            {selected.length ? `${selected.length} selected` : 'Select videos to export'}
          </span>
          <TldrawUiButton
            type="normal"
            disabled={!filtered?.length}
            onClick={() => setSelection(allSelected ? new Set() : new Set([...selection, ...filtered!.map((p) => p.id)]))}
          >
            <TldrawUiButtonLabel>{allSelected ? 'Select none' : 'Select all'}</TldrawUiButtonLabel>
          </TldrawUiButton>
          <SolidButton disabled={!selected.length || !canExport()} onClick={exportSelected}>
            <TldrawUiButtonIcon icon="download" small />
            <TldrawUiButtonLabel>{selected.length === 1 ? 'Export 1 video' : `Export ${selected.length} videos`}</TldrawUiButtonLabel>
          </SolidButton>
        </div>
      )}
      {(drop.over || drop.busy) && (
        <div
          className="ca-drop"
          // Everything is under this while a file is held over the window, so leaving it is leaving the window.
          onDragLeave={drop.leave}
        >
          <div className="ca-drop__frame">
            <div className="ca-drop__label">
              <DrawnPlus viewBox={PLUS_BOX} />
              <strong>{drop.busy ? 'Creating the video…' : 'Drop to create a video'}</strong>
              <span>SVG or PNG</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Whether what is dragged is files from outside the page, not a selection or an image of the page. */
const dragsFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')

interface LogoDrop {
  /** A file is held over the window. */
  over: boolean
  /** A video is being made of a file. */
  busy: boolean
  /** Makes a video of a logo file and opens it. A file that is refused is said in a toast. */
  create: (file: File) => void
  leave: () => void
}

/**
 * A logo file dropped anywhere on the dashboard becomes a video, named after the file, and opens
 * in the editor: on the empty dashboard and on the one with videos alike. While a file is held
 * over the window the dashboard says so, see `.ca-drop`. Where nothing can be made, in a narrow
 * window, and while a dialog is open, a file is refused; either way the browser never opens it
 * in place of the app.
 */
function useLogoDrop(enabled: boolean): LogoDrop {
  const actions = useProjectActions()
  const toasts = useAppToasts()
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)

  const create = useCallback(
    async (file: File) => {
      if (working.current) return
      working.current = true
      setBusy(true)
      try {
        // Leaves the dashboard for the editor.
        await actions.createFromFile(file)
      } catch (reason) {
        toasts.show({ id: 'logo-refused', title: (reason as Error).message, tone: 'danger' })
        working.current = false
        setBusy(false)
      }
    },
    [actions, toasts],
  )

  useEffect(() => {
    const takes = () => enabled && !working.current && !document.querySelector('.tlui-dialog__overlay')
    const onEnter = (e: DragEvent) => {
      if (dragsFiles(e) && takes()) setOver(true)
    }
    const onOver = (e: DragEvent) => {
      if (!dragsFiles(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = takes() ? 'copy' : 'none'
    }
    const onDrop = (e: DragEvent) => {
      if (!dragsFiles(e)) return
      e.preventDefault()
      setOver(false)
      const file = e.dataTransfer!.files[0]
      if (file && takes()) void create(file)
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [enabled, create])

  const leave = useCallback(() => setOver(false), [])
  return useMemo(() => ({ over, busy, create, leave }), [over, busy, create, leave])
}

/** What each style does, in a line short enough for four cards in a row (135 px at the least). */
const STYLE_LINES: Record<SceneId, string> = {
  canvas: 'A flight over the tiles',
  together: 'Three people build it',
  sketch: 'One pen draws it',
  connect: 'Built, then connected',
}

/** The sample the empty dashboard shows its styles with. */
const SAMPLE = SAMPLE_LOGOS.find((sample) => sample.fileName === 'google.svg') ?? SAMPLE_LOGOS[0]
const POSTER_FORMAT = getFormat('landscape')

// The stills (src/lib/styleStills.ts) stand in until the engine has drawn its own frames, which
// takes a second or two: it loads and traces the sample and mounts an editor per style.

/**
 * The frames the engine rendered in this visit, kept for the next time the dashboard is empty:
 * they are always of the same sample and settings. Never revoked; there are three, of a few
 * kilobytes each.
 */
const renderedPosters: Partial<Record<SceneId, string>> = {}

/**
 * The dashboard before the first video, built around the "New video" card: one large place to drop
 * a logo, drawn like a canvas, with the plus a collaborator's cursor draws. "Choose file" opens the
 * file dialog, as a click anywhere on it does, and "Try with a sample logo" opens a finished video
 * of the sample. Either way the video is named after the logo and opens in the editor.
 *
 * Below it, smaller, the three styles as real frames of the engine with a sample logo, each
 * playing while it is pointed at. A card shows a picture from the first moment: the still that
 * ships with the app, then the frame the engine renders, then, pointed at, the running loop over
 * it. A click on one starts a new video in that style.
 */
function EmptyDashboard({ drop }: { drop: LogoDrop }) {
  const actions = useProjectActions()
  const input = useRef<HTMLInputElement>(null)
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  const [posters, setPosters] = useState<Partial<Record<SceneId, string>>>(() => ({ ...renderedPosters }))
  const [playing, setPlaying] = useState<SceneId | null>(null)
  const [opening, setOpening] = useState(false)
  const busy = opening || drop.busy

  const settings = useMemo<Settings | null>(() => {
    if (!logo || !SAMPLE) return null
    // A new video's settings, so the cards show what a new video looks like: light, also in the dark app.
    return DEFAULT_SETTINGS
  }, [logo])

  useEffect(() => {
    if (!SAMPLE) return
    let cancelled = false
    loadSampleLogo(SAMPLE)
      .then(prepareLogo)
      .then((prepared) => {
        if (!cancelled) setLogo(prepared)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!logo || !settings) return
    let cancelled = false
    void (async () => {
      for (const scene of scenes) {
        if (renderedPosters[scene.id]) continue
        const blob = await renderPoster({ logo, settings: { ...settings, sceneId: scene.id }, format: POSTER_FORMAT, width: 640 }).catch(() => null)
        if (!blob) continue
        // Kept even if the dashboard has moved on meanwhile: the frame is the same next time.
        renderedPosters[scene.id] ??= URL.createObjectURL(blob)
        if (!cancelled) setPosters({ ...renderedPosters })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [logo, settings])

  const trySample = async () => {
    if (!SAMPLE || busy) return
    setOpening(true)
    try {
      await actions.createFromSample(SAMPLE, DEFAULT_SETTINGS.sceneId)
    } finally {
      setOpening(false)
    }
  }

  // Motion that nobody asked for stays off for people who asked for less of it.
  const mayPlay = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !!logo && !!settings

  return (
    <div className="ca-start">
      <div
        className="ca-start__zone"
        data-busy={busy || undefined}
        data-over={drop.over || undefined}
        // The whole of it opens the file dialog. Its two buttons do what they say.
        onClick={(e) => {
          if (!busy && !(e.target as Element).closest('button')) input.current?.click()
        }}
      >
        <input
          ref={input}
          type="file"
          accept={ACCEPTED_TYPES}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) drop.create(file)
            e.target.value = ''
          }}
        />
        <DrawnPlus viewBox={PLUS_BOX} />
        <h2>{drop.busy ? 'Creating the video…' : 'Drop a logo here'}</h2>
        <p>SVG or PNG, transparent background works best</p>
        <div className="ca-start__actions">
          <SolidButton disabled={busy} onClick={() => input.current?.click()}>
            <TldrawUiButtonLabel>Choose file</TldrawUiButtonLabel>
          </SolidButton>
          {SAMPLE && (
            <TldrawUiButton type="normal" disabled={busy} onClick={trySample}>
              <TldrawUiButtonLabel>Try with a sample logo</TldrawUiButtonLabel>
            </TldrawUiButton>
          )}
        </div>
      </div>

      {SAMPLE && (
        <section className="ca-start__styles">
          <h3>Styles</h3>
          <ul>
            {scenes.map((scene) => (
              <li key={scene.id}>
                <button
                  className="ca-card ca-card--style"
                  disabled={busy}
                  title={`New video in the ${scene.name} style`}
                  onClick={() => actions.create(scene.id)}
                  onPointerEnter={() => mayPlay() && setPlaying(scene.id)}
                  onPointerLeave={() => setPlaying((current) => (current === scene.id ? null : current))}
                  onFocus={() => mayPlay() && setPlaying(scene.id)}
                  onBlur={() => setPlaying((current) => (current === scene.id ? null : current))}
                >
                  <span className={`ca-card__thumb ca-card__thumb--${settings?.theme ?? DEFAULT_SETTINGS.theme}`}>
                    <StylePoster still={stillOf(scene.id)} rendered={posters[scene.id]} />
                    {playing === scene.id && logo && settings && (
                      <span className="ca-card__live">
                        <ScenePreview sceneId={scene.id} logo={logo} settings={{ ...settings, sceneId: scene.id }} format={POSTER_FORMAT} />
                      </span>
                    )}
                  </span>
                  <span className="ca-card__meta">
                    <span className="ca-card__title">{scene.name}</span>
                    <span className="ca-card__sub">{STYLE_LINES[scene.id]}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** The part of the canvas the plus and its cursor move in, for where the plus stands alone. */
const PLUS_BOX = '116 50 88 72'

/**
 * The plus of a new video, in the units of a 320 × 180 canvas: two strokes of a hand, neither
 * quite straight nor quite centered, and tldraw's cursor for a collaborator, who draws them.
 * styles.css says when.
 */
function DrawnPlus({ viewBox = '0 0 320 180' }: { viewBox?: string }) {
  return (
    <svg className="ca-plus" viewBox={viewBox} aria-hidden="true">
      <path className="ca-plus__stroke ca-plus__stroke--across" pathLength={1} d="M146 80.7 C153 79.5 166 80.6 174 79.3" />
      <path className="ca-plus__stroke ca-plus__stroke--down" pathLength={1} d="M160.4 66 C159.5 73 160.7 87 159.7 94" />
      {/* With its point at the origin. */}
      <g className="ca-plus__cursor">
        <g fill="rgba(0,0,0,.2)" transform="translate(-11,-9)">
          <path d="m12 24.4219v-16.015l11.591 11.619h-6.781l-.411.124z" />
          <path d="m21.0845 25.0962-3.605 1.535-4.682-11.089 3.686-1.553z" />
        </g>
        <g fill="white" transform="translate(-12,-10)">
          <path d="m12 24.4219v-16.015l11.591 11.619h-6.781l-.411.124z" />
          <path d="m21.0845 25.0962-3.605 1.535-4.682-11.089 3.686-1.553z" />
        </g>
        <g fill="currentColor" transform="translate(-12,-10)">
          <path d="m19.751 24.4155-1.844.774-3.1-7.374 1.841-.775z" />
          <path d="m13 10.814v11.188l2.969-2.866.428-.139h4.768z" />
        </g>
      </g>
    </svg>
  )
}

/**
 * The first card of the grid: a new video, as an empty canvas with tldraw's dots and a plus, the
 * motif of the empty dashboard. A click asks for the name, like "New video" in the header. Pointed
 * at or focused, a cursor like a collaborator's draws the plus once more; for people who asked for
 * less motion, and where nothing can point, the plus only stands there. A logo file is dropped anywhere on the dashboard, see `useLogoDrop`, and the card
 * says so.
 *
 * The canvas is the engine's stage without a logo, as `scripts/style-stills.mjs` renders it, so
 * its color and its toolbar are the ones on the cards beside it. A new video is light, whatever
 * theme the app is in.
 */
function NewVideoCard({ disabled = false }: { disabled?: boolean }) {
  const actions = useProjectActions()
  return (
    <li className="ca-card ca-card--new" data-disabled={disabled || undefined}>
      <button type="button" className="ca-card__button" disabled={disabled} onClick={() => actions.create()}>
        <span className="ca-card__thumb">
          <img src={EMPTY_STILL} alt="" draggable={false} />
          <span className="ca-card__grid" aria-hidden="true" />
          <DrawnPlus />
        </span>
        <span className="ca-card__meta">
          <span className="ca-card__title">New video</span>
          <span className="ca-card__sub">or drop a logo anywhere</span>
        </span>
      </button>
    </li>
  )
}

/**
 * A style's first frame: the shipped still, and over it the engine's own frame once that is
 * decoded, so the picture is never taken away to be replaced.
 */
function StylePoster({ still, rendered }: { still?: string; rendered?: string }) {
  return (
    <>
      {still && <img src={still} alt="" draggable={false} />}
      {rendered && <img src={rendered} alt="" draggable={false} />}
    </>
  )
}

/**
 * Whether an element has come near the visible part of the page, and so is worth drawing. Once
 * near, it stays so: scrolling back up does not take a picture away. 200 videos stay one list
 * without pages; only the cards in reach decode their thumbnails.
 */
function useNearView<T extends Element>(margin = '600px'): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin: margin },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [near, margin])
  return [ref, near]
}

function ProjectCard({
  project,
  onChange,
  readOnly,
  selected,
  onSelect,
}: {
  project: ProjectRecord
  onChange: () => void
  readOnly: boolean
  /** In or out of the selection while videos are being selected; null otherwise. */
  selected: boolean | null
  /** A click while selecting, a shift- or cmd-click, or "Select" in the card's menu. */
  onSelect?: (id: string, how: SelectHow) => void
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [cardRef, near] = useNearView<HTMLLIElement>()

  useEffect(() => {
    if (!near) return
    if (!project.thumbnail) {
      setThumbUrl(null)
      return
    }
    const url = URL.createObjectURL(project.thumbnail)
    setThumbUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [project.thumbnail, near])

  const ratios = [...new Set(project.settings.formats.map((id) => getFormat(id).ratio))]
  const details = [getScene(project.settings.sceneId).name, ...ratios, formatDate(project.updatedAt)]
  const selecting = selected !== null

  const content = (
    <>
      <span className={`ca-card__thumb ca-card__thumb--${project.settings.theme}`}>
        {thumbUrl ? (
          <img src={thumbUrl} alt="" draggable={false} decoding="async" />
        ) : near && !project.thumbnail ? (
          <span className="ca-muted">No logo yet</span>
        ) : null}
        {selecting && (
          <span className="ca-card__check" aria-hidden="true">
            {selected && <TldrawUiIcon icon="check" label="" small />}
          </span>
        )}
      </span>
      <span className="ca-card__meta">
        <span className="ca-card__title" title={project.name}>
          {project.name}
        </span>
        <span className="ca-card__sub">{details.join(' · ')}</span>
      </span>
    </>
  )

  // As in a file browser: shift selects the range from the card clicked last, cmd or ctrl adds or removes one card.
  const how = (e: MouseEvent): SelectHow => (e.shiftKey ? 'range' : 'toggle')
  const onLinkClick = (e: MouseEvent) => {
    if (!onSelect || !(e.shiftKey || e.metaKey || e.ctrlKey)) return
    e.preventDefault()
    onSelect(project.id, how(e))
  }

  return (
    <li ref={cardRef} className={readOnly ? 'ca-card ca-card--plain' : 'ca-card'} data-project-id={project.id} data-selected={selected || undefined}>
      {selecting ? (
        <button type="button" role="checkbox" aria-checked={selected} className="ca-card__link ca-card__button" onClick={(e) => onSelect?.(project.id, how(e))}>
          {content}
        </button>
      ) : (
        <Link to={`/p/${project.id}`} className="ca-card__link" draggable={false} onClick={onLinkClick}>
          {content}
        </Link>
      )}
      {/* Rename, duplicate and delete change things; a narrow window only shows them, and selecting puts them away. */}
      {!readOnly && !selecting && <CardMenu project={project} onChange={onChange} onSelect={onSelect && (() => onSelect(project.id, 'add'))} />}
    </li>
  )
}

function CardMenu({ project, onChange, onSelect }: { project: ProjectRecord; onChange: () => void; onSelect?: () => void }) {
  const actions = useProjectActions()
  return (
    <div className="ca-card__menu">
      <TldrawUiDropdownMenuRoot id={`project-${project.id}`}>
        <TldrawUiDropdownMenuTrigger>
          <TldrawUiButton type="icon" title={`Actions for ${project.name}`}>
            <TldrawUiButtonIcon icon="dots-vertical" small />
          </TldrawUiButton>
        </TldrawUiDropdownMenuTrigger>
        <TldrawUiDropdownMenuContent className="ca-menu" side="bottom" align="end" alignOffset={0} sideOffset={0}>
          <TldrawUiDropdownMenuGroup>
            {onSelect && (
              <TldrawUiDropdownMenuItem>
                <TldrawUiButton type="menu" onClick={onSelect}>
                  <TldrawUiButtonLabel>Select</TldrawUiButtonLabel>
                </TldrawUiButton>
              </TldrawUiDropdownMenuItem>
            )}
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton type="menu" onClick={() => actions.rename(project, onChange)}>
                <TldrawUiButtonLabel>Rename…</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton
                type="menu"
                onClick={async () => {
                  await actions.duplicate(project)
                  onChange()
                }}
              >
                <TldrawUiButtonLabel>Duplicate</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
          </TldrawUiDropdownMenuGroup>
          <TldrawUiDropdownMenuGroup>
            <HoldMenuItem label="Delete" hint="Hold to delete" onConfirm={() => actions.remove(project, onChange)} />
          </TldrawUiDropdownMenuGroup>
        </TldrawUiDropdownMenuContent>
      </TldrawUiDropdownMenuRoot>
    </div>
  )
}

function formatDate(ts: number): string {
  const diff = Date.now() - ts
  const minute = 60_000
  if (diff < minute) return 'just now'
  if (diff < 60 * minute) return `${Math.floor(diff / minute)}m ago`
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))}h ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
