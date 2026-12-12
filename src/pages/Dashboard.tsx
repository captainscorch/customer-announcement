import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiDropdownMenuCheckboxItem,
  TldrawUiDropdownMenuContent,
  TldrawUiDropdownMenuGroup,
  TldrawUiDropdownMenuItem,
  TldrawUiDropdownMenuRoot,
  TldrawUiDropdownMenuTrigger,
  TldrawUiIcon,
} from 'tldraw'
import { useAppTheme } from '../app/AppShell'
import { getScene } from '../app/engineAdapter'
import { useProjectActions } from '../app/useProjectActions'
import { TextField } from '../components/Sidebar'
import { SolidButton } from '../components/ui'
import { listProjects } from '../lib/db'
import { getFormat, type ProjectRecord } from '../lib/types'

export function Dashboard() {
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null)
  const [query, setQuery] = useState('')
  const actions = useProjectActions()
  const { theme, setTheme } = useAppTheme()

  const refresh = useCallback(() => {
    listProjects().then(setProjects)
  }, [])

  useEffect(refresh, [refresh])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!projects || !q) return projects
    return projects.filter((p) => p.name.toLowerCase().includes(q))
  }, [projects, query])

  return (
    <div className="ca-dashboard">
      <header className="ca-dashboard__bar">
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
          <TldrawUiDropdownMenuRoot id="dashboard-menu">
            <TldrawUiDropdownMenuTrigger>
              <TldrawUiButton type="icon" title="Preferences">
                <TldrawUiButtonIcon icon="dots-vertical" small />
              </TldrawUiButton>
            </TldrawUiDropdownMenuTrigger>
            <TldrawUiDropdownMenuContent className="ca-menu" side="bottom" align="end" alignOffset={0} sideOffset={0}>
              <TldrawUiDropdownMenuGroup>
                <TldrawUiDropdownMenuCheckboxItem
                  title="Dark mode"
                  checked={theme === 'dark'}
                  onSelect={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                >
                  <TldrawUiButtonLabel>Dark mode</TldrawUiButtonLabel>
                </TldrawUiDropdownMenuCheckboxItem>
              </TldrawUiDropdownMenuGroup>
            </TldrawUiDropdownMenuContent>
          </TldrawUiDropdownMenuRoot>
          <SolidButton onClick={actions.create}>
            <TldrawUiButtonIcon icon="plus" small />
            <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
          </SolidButton>
        </div>
      </header>

      <main className="ca-dashboard__main">
        {projects === null ? null : projects.length === 0 ? (
          <div className="ca-empty">
            <h2>No videos yet</h2>
            <p>Upload a customer’s logo and turn it into an 8-second looping video for social.</p>
            <SolidButton onClick={actions.create}>
              <TldrawUiButtonIcon icon="plus" small />
              <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
            </SolidButton>
          </div>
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
              <TldrawUiDropdownMenuItem>
                <TldrawUiButton type="menu" onClick={() => actions.remove(project, onChange)}>
                  <TldrawUiButtonLabel>Delete…</TldrawUiButtonLabel>
                </TldrawUiButton>
              </TldrawUiDropdownMenuItem>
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
