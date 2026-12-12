import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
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
  useDialogs,
} from 'tldraw'
import { useAppTheme } from '../app/AppShell'
import { availableSceneId, backgroundColor, renderPoster, scenes } from '../app/engineAdapter'
import { useProjectActions } from '../app/useProjectActions'
import { ExportDialog } from '../components/ExportDialog'
import { Sidebar, TextField } from '../components/Sidebar'
import { Stage } from '../components/Stage'
import { hexToRgb } from '../lib/color'
import { getLogo, getProject, putLogo, updateProject } from '../lib/db'
import { isAcceptedFile, lowContrastShare, prepareLogo, type PreparedLogo } from '../lib/logo'
import { loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import { DEFAULT_SETTINGS, clampLogoScale, type SceneId, type Settings } from '../lib/settings'
import { FORMATS, getFormat, type ProjectRecord } from '../lib/types'

type SaveState = 'saved' | 'saving' | 'error'

const SAVE_LABELS: Record<SaveState, string> = { saved: 'Saved', saving: 'Saving…', error: 'Not saved' }

/** Thumbnails and style posters are landscape, like the dashboard's cards. */
const POSTER_FORMAT = getFormat('landscape')

export function Editor() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const actions = useProjectActions()
  const { addDialog } = useDialogs()
  const { theme: appTheme, setTheme: setAppTheme } = useAppTheme()

  const [project, setProject] = useState<ProjectRecord | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [name, setName] = useState('')
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  const [logoName, setLogoName] = useState<string | null>(null)
  const [logoError, setLogoError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [activeFormatId, setActiveFormatId] = useState<string | null>(null)
  const [showSafeZone, setShowSafeZone] = useState(false)
  const [withPoster, setWithPoster] = useState(true)

  // ── Load ──
  useEffect(() => {
    if (!id) return
    let cancelled = false
    ;(async () => {
      const p = await getProject(id)
      if (cancelled) return
      if (!p) {
        setNotFound(true)
        return
      }
      let prepared: PreparedLogo | null = null
      const blob = await getLogo(id)
      if (blob) {
        try {
          prepared = await prepareLogo(blob)
        } catch (e) {
          setLogoError((e as Error).message)
        }
      }
      if (cancelled) return
      setProject(p)
      setLogo(prepared)
      // A style the engine does not render yet falls back to one it does.
      setSettings({ ...p.settings, sceneId: availableSceneId(p.settings.sceneId) })
      setName(p.name)
      setLogoName(p.logoName)
      setActiveFormatId(p.settings.formats[0] ?? null)
    })()
    return () => {
      cancelled = true
    }
  }, [id])

  // ── Autosave ──
  // Only after a real change, so opening a video does not bump its "edited" time.
  const [logoVersion, setLogoVersion] = useState(0)
  const lastSaved = useRef<string | null>(null)
  const pendingSave = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!id || !settings) return
    const key = JSON.stringify([settings, name, logoName, logoVersion])
    if (lastSaved.current === null) lastSaved.current = key
    if (lastSaved.current === key) return
    lastSaved.current = key
    setSaveState('saving')
    const save = async () => {
      pendingSave.current = null
      try {
        const thumbnail = await renderPoster({ logo, settings, format: POSTER_FORMAT, width: 640 })
        await updateProject(id, { settings, name: name.trim() || 'Untitled', logoName, thumbnail })
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }
    pendingSave.current = save
    const timer = setTimeout(save, 600)
    return () => clearTimeout(timer)
  }, [id, settings, name, logo, logoName, logoVersion])

  // Flush an unsaved change when leaving the editor.
  useEffect(() => () => pendingSave.current?.(), [])

  // ── Style posters ──
  // The same logo and settings in each scene, so the three cards compare like for like.
  const [stylePosters, setStylePosters] = useState<Partial<Record<SceneId, string>>>({})
  const posterKey = settings ? JSON.stringify({ ...settings, sceneId: null, formats: null }) : null
  const posterInput = useRef({ settings, logo })
  posterInput.current = { settings, logo }
  useEffect(() => {
    if (!posterKey) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const { settings, logo } = posterInput.current
      if (!settings) return
      const entries = await Promise.all(
        scenes
          .filter((scene) => scene.available)
          .map(async (scene) => {
            const blob = await renderPoster({
              logo,
              settings: { ...settings, sceneId: scene.id },
              format: POSTER_FORMAT,
              width: 256,
            }).catch(() => null)
            return [scene.id, blob ? URL.createObjectURL(blob) : undefined] as const
          }),
      )
      if (cancelled) {
        for (const [, url] of entries) if (url) URL.revokeObjectURL(url)
        return
      }
      setStylePosters((previous) => {
        for (const url of Object.values(previous)) if (url) URL.revokeObjectURL(url)
        return Object.fromEntries(entries)
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [posterKey, logo])

  // ── Changes ──
  const update = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((s) => (s ? { ...s, [key]: value } : s))
  }, [])

  const reset = useCallback((keys: (keyof Settings)[]) => {
    setSettings((s) => {
      if (!s) return s
      const defaults = Object.fromEntries(keys.map((key) => [key, structuredClone(DEFAULT_SETTINGS[key])]))
      return { ...s, ...defaults }
    })
  }, [])

  const scaleLogo = useCallback((delta: number) => {
    setSettings((s) => (s ? { ...s, logoScale: clampLogoScale(s.logoScale + delta) } : s))
  }, [])

  /** Ticking a format shows it; unticking the one on show moves on to the next. */
  const toggleFormat = useCallback(
    (formatId: string) => {
      if (!settings) return
      const checked = settings.formats.includes(formatId)
      const ids = checked ? settings.formats.filter((x) => x !== formatId) : [...settings.formats, formatId]
      // Keep the list in the order of the format table, whatever order they were ticked in.
      const formats = FORMATS.filter((f) => ids.includes(f.id)).map((f) => f.id)
      update('formats', formats)
      if (!checked) setActiveFormatId(formatId)
      else if (activeFormatId === formatId) setActiveFormatId(formats[0] ?? null)
    },
    [settings, activeFormatId, update],
  )

  const handleFile = useCallback(
    async (file: File) => {
      if (!id) return
      if (!isAcceptedFile(file)) {
        setLogoError('Please choose an SVG or PNG file.')
        return
      }
      setLogoError(null)
      try {
        const prepared = await prepareLogo(file)
        await putLogo(id, file)
        setLogo(prepared)
        setLogoName(file.name)
        setLogoVersion((v) => v + 1)
        setSettings((s) => (s ? { ...s, theme: readableTheme(s, prepared) } : s))
      } catch (e) {
        setLogoError((e as Error).message)
      }
    },
    [id],
  )

  const handleSample = useCallback(
    async (fileName: string) => {
      const sample = SAMPLE_LOGOS.find((s) => s.fileName === fileName)
      if (!sample) return
      try {
        await handleFile(await loadSampleLogo(sample))
      } catch (e) {
        setLogoError((e as Error).message)
      }
    },
    [handleFile],
  )

  if (notFound) {
    return (
      <div className="ca-centered">
        <p>This video does not exist.</p>
        <Link to="/" className="tlui-button tlui-button__primary">
          Back to all videos
        </Link>
      </div>
    )
  }
  if (!project || !settings) return null

  const formats = FORMATS.filter((f) => settings.formats.includes(f.id))
  const activeFormat = formats.find((f) => f.id === activeFormatId) ?? formats[0] ?? getFormat('landscape')
  const current = { id: project.id, name: name.trim() || 'Untitled' }

  const startExport = () => {
    addDialog({
      preventBackgroundClose: true,
      component: ({ onClose }) => (
        <ExportDialog
          project={{ name: current.name, settings, logo }}
          formats={formats}
          poster={withPoster}
          onClose={onClose}
        />
      ),
    })
  }

  const header = (
    <header className="ca-sidebar__header">
      <TldrawUiButton type="icon" title="All videos" tooltip="All videos" onClick={() => navigate('/')}>
        <TldrawUiButtonIcon icon="chevron-left" />
      </TldrawUiButton>
      <TextField className="ca-field--title" ariaLabel="Video name" value={name} maxLength={80} onChange={setName} />
      <span className={`ca-save ca-save--${saveState}`} aria-live="polite">
        {SAVE_LABELS[saveState]}
      </span>
      <TldrawUiDropdownMenuRoot id="project-menu">
        <TldrawUiDropdownMenuTrigger>
          <TldrawUiButton type="icon" title="More">
            <TldrawUiButtonIcon icon="dots-vertical" small />
          </TldrawUiButton>
        </TldrawUiDropdownMenuTrigger>
        <TldrawUiDropdownMenuContent className="ca-menu" side="bottom" align="end" alignOffset={0} sideOffset={0}>
          <TldrawUiDropdownMenuGroup>
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton
                type="menu"
                onClick={async () => {
                  const copy = await actions.duplicate(current)
                  if (copy) navigate(`/p/${copy.id}`)
                }}
              >
                <TldrawUiButtonLabel>Duplicate</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton type="menu" onClick={() => reset(Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[])}>
                <TldrawUiButtonLabel>Reset all settings</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
          </TldrawUiDropdownMenuGroup>
          <TldrawUiDropdownMenuGroup>
            <TldrawUiDropdownMenuCheckboxItem
              title="Dark mode"
              checked={appTheme === 'dark'}
              onSelect={() => setAppTheme(appTheme === 'dark' ? 'light' : 'dark')}
            >
              <TldrawUiButtonLabel>Dark mode</TldrawUiButtonLabel>
            </TldrawUiDropdownMenuCheckboxItem>
          </TldrawUiDropdownMenuGroup>
          <TldrawUiDropdownMenuGroup>
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton type="menu" onClick={() => actions.remove(current, () => navigate('/'))}>
                <TldrawUiButtonLabel>Delete…</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
          </TldrawUiDropdownMenuGroup>
        </TldrawUiDropdownMenuContent>
      </TldrawUiDropdownMenuRoot>
    </header>
  )

  return (
    <div className="ca-editor">
      <Sidebar
        header={header}
        settings={settings}
        update={update}
        onReset={reset}
        logo={logo}
        logoName={logoName}
        logoError={logoError}
        onFile={handleFile}
        onSample={handleSample}
        stylePosters={stylePosters}
        showSafeZone={showSafeZone}
        onShowSafeZone={setShowSafeZone}
        activeFormatId={formats.length ? activeFormat.id : null}
        onToggleFormat={toggleFormat}
        withPoster={withPoster}
        onWithPoster={setWithPoster}
        onExport={startExport}
      />
      <Stage
        settings={settings}
        logo={logo}
        formats={formats}
        activeFormat={activeFormat}
        onSelectFormat={setActiveFormatId}
        showSafeZone={showSafeZone}
        onScaleLogo={scaleLogo}
        onDropFile={handleFile}
      />
    </div>
  )
}

/**
 * The theme a freshly uploaded logo reads best on: the current one, unless a good part of the logo
 * disappears on it and the other theme shows more (a white logo gets the dark canvas).
 */
function readableTheme(settings: Settings, logo: PreparedLogo): Settings['theme'] {
  const other = settings.theme === 'light' ? 'dark' : 'light'
  const here = lowContrastShare(logo, hexToRgb(backgroundColor(settings)))
  const there = lowContrastShare(logo, hexToRgb(backgroundColor({ ...settings, theme: other })))
  return here > 0.2 && there < here ? other : settings.theme
}
