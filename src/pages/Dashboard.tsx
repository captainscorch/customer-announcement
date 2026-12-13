import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'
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
} from 'tldraw'
import { useDeletions } from '../app/deletions'
import { getScene, renderPoster, ScenePreview, scenes } from '../app/engineAdapter'
import { COMPACT_NOTE, useCompact } from '../app/useCompact'
import { useProjectActions } from '../app/useProjectActions'
import { HoldMenuItem } from '../components/HoldMenuItem'
import { PreferenceItems } from '../components/menus'
import { TextField } from '../components/Sidebar'
import { SolidButton } from '../components/ui'
import { listProjects } from '../lib/db'
import { prepareLogo, type PreparedLogo } from '../lib/logo'
import { loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import { DEFAULT_SETTINGS, withCustomerName, type SceneId, type Settings } from '../lib/settings'
import { getFormat, type ProjectRecord } from '../lib/types'

export function Dashboard() {
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null)
  const [query, setQuery] = useState('')
  const actions = useProjectActions()
  const { restored } = useDeletions()
  // A narrow window lists the videos to play and download, and has nothing to make or change them with.
  const compact = useCompact()

  const refresh = useCallback(() => {
    listProjects().then(setProjects)
  }, [])

  // Read again when a deleted video is brought back.
  useEffect(refresh, [refresh, restored])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!projects || !q) return projects
    return projects.filter((p) => p.name.toLowerCase().includes(q))
  }, [projects, query])

  return (
    <div className="ca-dashboard">
      {/* tldraw's own order: the menu and the name at the leading edge, the actions at the trailing one. */}
      <header className="ca-dashboard__bar">
        <TldrawUiDropdownMenuRoot id="dashboard-menu">
          <TldrawUiDropdownMenuTrigger>
            <TldrawUiButton type="icon" title="Menu">
              <TldrawUiButtonIcon icon="menu" small />
            </TldrawUiButton>
          </TldrawUiDropdownMenuTrigger>
          <TldrawUiDropdownMenuContent className="ca-menu" side="bottom" align="start" alignOffset={0} sideOffset={0}>
            <PreferenceItems />
          </TldrawUiDropdownMenuContent>
        </TldrawUiDropdownMenuRoot>
        <h1 className="ca-dashboard__title">Customer announcements</h1>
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
          {!compact && (
            <SolidButton onClick={actions.create}>
              <TldrawUiButtonIcon icon="plus" small />
              <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
            </SolidButton>
          )}
        </div>
      </header>

      <main className="ca-dashboard__main">
        {compact && <p className="ca-compact-note">{COMPACT_NOTE}</p>}
        {projects === null ? null : projects.length === 0 ? (
          compact ? (
            <div className="ca-empty">
              <h2>No videos yet</h2>
            </div>
          ) : (
            <EmptyDashboard onCreate={actions.create} />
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
            {!query.trim() && !compact && <NewVideoCard />}
            {filtered!.map((project) => (
              <ProjectCard key={project.id} project={project} onChange={refresh} readOnly={compact} />
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}

/** What each style does, in a line. */
const STYLE_LINES: Record<SceneId, string> = {
  canvas: 'A flight across the canvas',
  together: 'Three people build it',
  sketch: 'One pen draws the logo',
}

/** The sample the empty dashboard shows its styles with. */
const SAMPLE = SAMPLE_LOGOS.find((sample) => sample.fileName === 'google.svg') ?? SAMPLE_LOGOS[0]
const POSTER_FORMAT = getFormat('landscape')

/**
 * The same frames, rendered ahead by `scripts/style-stills.mjs` and shipped with the app. The
 * engine needs a second or two for its own: it loads and traces the sample and mounts an editor
 * per style. Until then a card shows its still, so the cards never stand there empty.
 */
const STILLS = import.meta.glob<string>('../assets/styles/*.webp', { query: '?url', import: 'default', eager: true })
const stillOf = (sceneId: SceneId): string | undefined => STILLS[`../assets/styles/${sceneId}.webp`]
/** The stage with no logo on it: the canvas and tldraw's toolbar. */
const EMPTY_STILL = STILLS['../assets/styles/empty.webp']
// Fetched with the dashboard, so they are there the moment the last video is deleted.
for (const url of Object.values(STILLS)) new Image().src = url

/**
 * The frames the engine rendered in this visit, kept for the next time the dashboard is empty:
 * they are always of the same sample and settings. Never revoked; there are three, of a few
 * kilobytes each.
 */
const renderedPosters: Partial<Record<SceneId, string>> = {}

/**
 * The dashboard before the first video. It says what the place is for and shows what comes out:
 * the three styles as real frames of the engine, with a sample logo, each playing while it is
 * pointed at. A card shows a picture from the first moment: the still that ships with the app,
 * then the frame the engine renders, then, pointed at, the running loop over it. A click on one
 * opens a finished video in that style to play with; "New video" starts with the user's own logo.
 */
function EmptyDashboard({ onCreate }: { onCreate: () => void }) {
  const actions = useProjectActions()
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  const [posters, setPosters] = useState<Partial<Record<SceneId, string>>>(() => ({ ...renderedPosters }))
  const [playing, setPlaying] = useState<SceneId | null>(null)
  const [busy, setBusy] = useState(false)

  const settings = useMemo<Settings | null>(() => {
    if (!logo || !SAMPLE) return null
    // A new video's settings, so the cards show what a click on them opens: a light video, also in the dark app.
    return withCustomerName(DEFAULT_SETTINGS, SAMPLE.name)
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

  const trySample = async (sceneId: SceneId) => {
    if (!SAMPLE || busy) return
    setBusy(true)
    try {
      await actions.createFromSample(SAMPLE, sceneId)
    } finally {
      setBusy(false)
    }
  }

  // Motion that nobody asked for stays off for people who asked for less of it.
  const mayPlay = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !!logo && !!settings

  return (
    <div className="ca-empty ca-empty--start">
      <h2>Announce a new customer</h2>
      <p>Upload their logo and tldraw draws it: an 8-second loop for social, in three styles.</p>
      {SAMPLE && (
        <ul className="ca-empty__styles">
          {scenes.map((scene) => (
            <li key={scene.id}>
              <button
                className="ca-card ca-card--style"
                disabled={busy}
                title={`Try ${scene.name} with the ${SAMPLE.name} sample`}
                onClick={() => trySample(scene.id)}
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
      )}
      <div className="ca-empty__actions">
        <SolidButton onClick={onCreate}>
          <TldrawUiButtonIcon icon="plus" small />
          <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
        </SolidButton>
        {SAMPLE && (
          <TldrawUiButton type="normal" disabled={busy} onClick={() => trySample(DEFAULT_SETTINGS.sceneId)}>
            <TldrawUiButtonLabel>Try with a sample logo</TldrawUiButtonLabel>
          </TldrawUiButton>
        )}
      </div>
    </div>
  )
}

/** Whether what is dragged is files from outside the page, not a selection or an image of the page. */
const dragsFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')

/**
 * The first card of the grid: a new video, as an empty canvas. A click asks for the name, like
 * "New video" in the header. A logo file dropped on it becomes a video at once, named after the
 * file. Pointed at or focused, a cursor like a collaborator's draws a plus on the canvas; for
 * people who asked for less motion, and where nothing can point, the plus is simply there.
 *
 * The canvas is the engine's stage without a logo, as `scripts/style-stills.mjs` renders it, so
 * its colour and its toolbar are the ones on the cards beside it. A new video is light, whatever
 * theme the app is in.
 */
function NewVideoCard() {
  const actions = useProjectActions()
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A file dropped beside the card would make the browser leave the app and show the file.
  useEffect(() => {
    const refuse = (e: globalThis.DragEvent) => {
      // The card has taken it already.
      if (e.defaultPrevented || !dragsFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', refuse)
    window.addEventListener('drop', refuse)
    return () => {
      window.removeEventListener('dragover', refuse)
      window.removeEventListener('drop', refuse)
    }
  }, [])

  const onDragOver = (e: DragEvent) => {
    if (!dragsFiles(e) || busy) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setOver(true)
    setError(null)
  }
  const onDrop = async (e: DragEvent) => {
    if (!dragsFiles(e)) return
    e.preventDefault()
    setOver(false)
    const file = e.dataTransfer.files[0]
    if (!file || busy) return
    setBusy(true)
    try {
      await actions.createFromFile(file)
    } catch (reason) {
      setError((reason as Error).message)
      setBusy(false)
    }
  }

  const line = error ?? (busy ? 'Creating the video…' : over ? 'Drop the logo to start' : 'Upload an SVG or PNG')

  return (
    <li
      className="ca-card ca-card--new"
      data-over={over || undefined}
      data-busy={busy || undefined}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={onDrop}
    >
      <button
        type="button"
        className="ca-card__button"
        disabled={busy}
        onClick={() => {
          setError(null)
          actions.create()
        }}
      >
        <span className="ca-card__thumb">
          <img src={EMPTY_STILL} alt="" draggable={false} />
          <svg className="ca-plus" viewBox="0 0 320 180" aria-hidden="true">
            {/* Two strokes of a hand: neither quite straight nor quite centred. */}
            <path className="ca-plus__stroke ca-plus__stroke--across" pathLength={1} d="M146 80.7 C153 79.5 166 80.6 174 79.3" />
            <path className="ca-plus__stroke ca-plus__stroke--down" pathLength={1} d="M160.4 66 C159.5 73 160.7 87 159.7 94" />
            {/* tldraw's cursor for a collaborator, with its point at the origin. */}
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
        </span>
        <span className="ca-card__meta">
          <span className="ca-card__title">New video</span>
          <span className={`ca-card__sub${error ? ' ca-card__sub--error' : ''}`} role={error ? 'alert' : undefined}>
            {line}
          </span>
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

function ProjectCard({ project, onChange, readOnly }: { project: ProjectRecord; onChange: () => void; readOnly: boolean }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!project.thumbnail) {
      setThumbUrl(null)
      return
    }
    const url = URL.createObjectURL(project.thumbnail)
    setThumbUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [project.thumbnail])

  const ratios = [...new Set(project.settings.formats.map((id) => getFormat(id).ratio))]
  const details = [getScene(project.settings.sceneId).name, ...ratios, formatDate(project.updatedAt)]

  return (
    <li className={readOnly ? 'ca-card ca-card--plain' : 'ca-card'}>
      <Link to={`/p/${project.id}`} className="ca-card__link" draggable={false}>
        <span className={`ca-card__thumb ca-card__thumb--${project.settings.theme}`}>
          {thumbUrl ? <img src={thumbUrl} alt="" draggable={false} /> : <span className="ca-muted">No logo yet</span>}
        </span>
        <span className="ca-card__meta">
          <span className="ca-card__title" title={project.name}>
            {project.name}
          </span>
          <span className="ca-card__sub">{details.join(' · ')}</span>
        </span>
      </Link>
      {/* Rename, duplicate and delete change things; a narrow window only shows them. */}
      {!readOnly && <CardMenu project={project} onChange={onChange} />}
    </li>
  )
}

function CardMenu({ project, onChange }: { project: ProjectRecord; onChange: () => void }) {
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
