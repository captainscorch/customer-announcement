import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { getScene, renderedTheme, renderPoster, ScenePreview, scenes } from '../app/engineAdapter'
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
          <SolidButton onClick={actions.create}>
            <TldrawUiButtonIcon icon="plus" small />
            <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
          </SolidButton>
        </div>
      </header>

      <main className="ca-dashboard__main">
        {projects === null ? null : projects.length === 0 ? (
          <EmptyDashboard onCreate={actions.create} />
        ) : filtered!.length === 0 ? (
          <div className="ca-empty">
            <h2>No video matches “{query.trim()}”</h2>
            <TldrawUiButton type="primary" onClick={() => setQuery('')}>
              <TldrawUiButtonLabel>Clear search</TldrawUiButtonLabel>
            </TldrawUiButton>
          </div>
        ) : (
          <ul className="ca-grid">
            {filtered!.map((project) => (
              <ProjectCard key={project.id} project={project} onChange={refresh} />
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}

/** What each style does, in a line. */
const STYLE_LINES: Record<SceneId, string> = {
  sketch: 'One pen draws the logo',
  together: 'Three people build it',
  canvas: 'A flight across the canvas',
}

/** The sample the empty dashboard shows its styles with. */
const SAMPLE = SAMPLE_LOGOS.find((sample) => sample.fileName === 'google.svg') ?? SAMPLE_LOGOS[0]
const POSTER_FORMAT = getFormat('landscape')

/**
 * The dashboard before the first video. It says what the place is for and shows what comes out:
 * the three styles as real frames of the engine, with a sample logo, each playing while it is
 * pointed at. A click on one opens a finished video in that style to play with; "New video"
 * starts with the user's own logo.
 */
function EmptyDashboard({ onCreate }: { onCreate: () => void }) {
  const actions = useProjectActions()
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  const [posters, setPosters] = useState<Partial<Record<SceneId, string>>>({})
  const [playing, setPlaying] = useState<SceneId | null>(null)
  const [busy, setBusy] = useState(false)

  const settings = useMemo<Settings | null>(() => {
    if (!logo || !SAMPLE) return null
    // A new video's settings, so the cards show what a click on them opens: a light video, also in the dark app.
    return withCustomerName({ ...DEFAULT_SETTINGS, theme: renderedTheme(DEFAULT_SETTINGS, logo) }, SAMPLE.name)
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
    const urls: string[] = []
    void (async () => {
      for (const scene of scenes) {
        const blob = await renderPoster({ logo, settings: { ...settings, sceneId: scene.id }, format: POSTER_FORMAT, width: 640 }).catch(() => null)
        if (cancelled || !blob) continue
        const url = URL.createObjectURL(blob)
        urls.push(url)
        setPosters((all) => ({ ...all, [scene.id]: url }))
      }
    })()
    return () => {
      cancelled = true
      setPosters({})
      for (const url of urls) URL.revokeObjectURL(url)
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
  const mayPlay = (sceneId: SceneId) => !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !!posters[sceneId]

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
                onPointerEnter={() => mayPlay(scene.id) && setPlaying(scene.id)}
                onPointerLeave={() => setPlaying((current) => (current === scene.id ? null : current))}
                onFocus={() => mayPlay(scene.id) && setPlaying(scene.id)}
                onBlur={() => setPlaying((current) => (current === scene.id ? null : current))}
              >
                <span className={`ca-card__thumb ca-card__thumb--${settings?.theme ?? DEFAULT_SETTINGS.theme}`}>
                  {posters[scene.id] && <img src={posters[scene.id]} alt="" draggable={false} />}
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

function ProjectCard({ project, onChange }: { project: ProjectRecord; onChange: () => void }) {
  const actions = useProjectActions()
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
    <li className="ca-card">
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
    </li>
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
