import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  TldrawUiButton,
  TldrawUiButtonIcon,
  TldrawUiButtonLabel,
  TldrawUiDropdownMenuContent,
  TldrawUiDropdownMenuGroup,
  TldrawUiDropdownMenuItem,
  TldrawUiDropdownMenuRoot,
  TldrawUiDropdownMenuTrigger,
  useDialogs,
} from 'tldraw'
import {
  DEFAULT_IMAGE_TYPE,
  DEFAULT_VIDEO_TYPE,
  canExport,
  renderPoster,
  scenes,
  type ImageType,
  type VideoType,
} from '../app/engineAdapter'
import { COMPACT_NOTE, useCompact } from '../app/useCompact'
import { useProjectActions } from '../app/useProjectActions'
import { ExportDialog } from '../components/ExportDialog'
import { HoldMenuItem } from '../components/HoldMenuItem'
import { PreferenceItems } from '../components/menus'
import { Sidebar, TextField } from '../components/Sidebar'
import { Stage } from '../components/Stage'
import { SolidButton } from '../components/ui'
import { getLogo, getProject, putLogo, updateProject } from '../lib/db'
import { isAcceptedFile, prepareLogo, type PreparedLogo } from '../lib/logo'
import { customerOfLogo, loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import {
  DEFAULT_SETTINGS,
  LOGO_SCALE_MAX,
  LOGO_SCALE_MIN,
  UNTITLED,
  magneticLogoScale,
  withCustomerName,
  type SceneId,
  type Settings,
} from '../lib/settings'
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
  const compact = useCompact()

  const [project, setProject] = useState<ProjectRecord | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [name, setName] = useState('')
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  const [logoName, setLogoName] = useState<string | null>(null)
  const [logoSample, setLogoSample] = useState<string | null>(null)
  const [logoError, setLogoError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [activeFormatId, setActiveFormatId] = useState<string | null>(null)
  const [showSafeZone, setShowSafeZone] = useState(false)
  const [withPoster, setWithPoster] = useState(true)
  const [videoType, setVideoType] = useState<VideoType>(DEFAULT_VIDEO_TYPE)
  const [imageType, setImageType] = useState<ImageType>(DEFAULT_IMAGE_TYPE)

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
      setSettings(p.settings)
      setName(p.name)
      setLogoName(p.logoName)
      setLogoSample(p.logoSample ?? null)
      // The first ticked format in the order of the format table: 16:9 for a new video.
      setActiveFormatId(FORMATS.find((f) => p.settings.formats.includes(f.id))?.id ?? null)
    })()
    return () => {
      cancelled = true
    }
  }, [id])

  // What the engine renders: the settings with the customer's name. It follows the logo, a sample's
  // name or what the file is called, and so changes with the logo, until one is typed in by hand.
  const videoSettings = useMemo(
    () => (settings ? withCustomerName(settings, name, customerOfLogo(logoName, logoSample)) : null),
    [settings, name, logoName, logoSample],
  )

  // ── Autosave ──
  // Only after a real change, so opening a video does not bump its "edited" time.
  const [logoVersion, setLogoVersion] = useState(0)
  const lastSaved = useRef<string | null>(null)
  const pendingSave = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!id || !settings || !videoSettings) return
    const key = JSON.stringify([settings, name, logoName, logoSample, logoVersion])
    if (lastSaved.current === null) lastSaved.current = key
    if (lastSaved.current === key) return
    lastSaved.current = key
    setSaveState('saving')
    const save = async () => {
      pendingSave.current = null
      try {
        // Without a logo the dashboard says so instead of showing an empty canvas.
        const thumbnail = logo ? await renderPoster({ logo, settings: videoSettings, format: POSTER_FORMAT, width: 640 }) : null
        await updateProject(id, { settings, name: name.trim() || UNTITLED, logoName, logoSample, thumbnail })
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }
    pendingSave.current = save
    const timer = setTimeout(save, 600)
    return () => clearTimeout(timer)
  }, [id, settings, videoSettings, name, logo, logoName, logoSample, logoVersion])

  // Flush an unsaved change when leaving the editor.
  useEffect(() => () => pendingSave.current?.(), [])

  // ── Style posters ──
  // The same logo and settings in each scene, so the three cards compare like for like.
  const [stylePosters, setStylePosters] = useState<Partial<Record<SceneId, string>>>({})
  const posterKey = videoSettings ? JSON.stringify({ ...videoSettings, sceneId: null, formats: null }) : null
  const posterInput = useRef({ settings: videoSettings, logo })
  posterInput.current = { settings: videoSettings, logo }
  useEffect(() => {
    if (!posterKey) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const { settings, logo } = posterInput.current
      if (!settings) return
      const entries = await Promise.all(
        scenes.map(async (scene) => {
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

  // Scrolling over the preview moves a position of its own, finer than the size's steps, so slow
  // scrolling adds up instead of being rounded away. The size follows it and is held on S, M and L
  // while the position is near one. A size set elsewhere, by the slider or a reset, is where the
  // next scroll starts from.
  const logoScale = useRef<number | null>(null)
  logoScale.current = settings?.logoScale ?? null
  const scrolled = useRef({ position: 1, size: Number.NaN })
  const scaleLogo = useCallback(
    (delta: number) => {
      const current = logoScale.current
      if (current === null) return
      const scroll = scrolled.current
      if (scroll.size !== current) scroll.position = current
      scroll.position = Math.max(LOGO_SCALE_MIN, Math.min(LOGO_SCALE_MAX, scroll.position + delta))
      scroll.size = magneticLogoScale(scroll.position)
      if (scroll.size === current) return
      logoScale.current = scroll.size
      update('logoScale', scroll.size)
    },
    [update],
  )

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
    // `sample` is the file name of the sample the file is; an upload has none.
    async (file: File, sample: string | null = null) => {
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
        setLogoSample(sample)
        setLogoVersion((v) => v + 1)
        // "In black" was said of the logo before. A new one is shown as it is.
        setSettings((s) => (s && s.logoInk !== 'original' ? { ...s, logoInk: 'original' } : s))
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
        await handleFile(await loadSampleLogo(sample), sample.fileName)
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
  if (!project || !settings || !videoSettings) return null

  const formats = FORMATS.filter((f) => settings.formats.includes(f.id))
  const activeFormat = formats.find((f) => f.id === activeFormatId) ?? formats[0] ?? getFormat('landscape')
  const current = { id: project.id, name: name.trim() || UNTITLED }

  const startExport = () => {
    addDialog({
      preventBackgroundClose: true,
      component: ({ onClose }) => (
        <ExportDialog
          project={{ name: current.name, settings: videoSettings, logo }}
          formats={formats}
          poster={withPoster}
          video={videoType}
          image={imageType}
          onClose={onClose}
        />
      ),
    })
  }

  // A narrow window has no room for the settings: the video plays and can be downloaded as it is.
  if (compact) {
    return (
      <div className="ca-viewer">
        <header className="ca-viewer__bar">
          <TldrawUiButton type="icon" title="All videos" onClick={() => navigate('/')}>
            <TldrawUiButtonIcon icon="chevron-left" />
          </TldrawUiButton>
          <h1 className="ca-title ca-viewer__title">{current.name}</h1>
          <SolidButton disabled={!canExport() || !logo || formats.length === 0} onClick={startExport}>
            <TldrawUiButtonIcon icon="download" small />
            <TldrawUiButtonLabel>Download</TldrawUiButtonLabel>
          </SolidButton>
        </header>
        <p className="ca-compact-note">{COMPACT_NOTE}</p>
        <Stage
          settings={videoSettings}
          logo={logo}
          logoVersion={logoVersion}
          formats={formats}
          activeFormat={activeFormat}
          onSelectFormat={setActiveFormatId}
          showSafeZone={false}
          onScaleLogo={scaleLogo}
          onDropFile={handleFile}
          readOnly
        />
      </div>
    )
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
          <TldrawUiButton type="icon" className="ca-more" title="More">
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
          <PreferenceItems />
          <TldrawUiDropdownMenuGroup>
            <HoldMenuItem label="Delete" hint="Hold to delete" onConfirm={() => actions.remove(current, () => navigate('/'))} />
          </TldrawUiDropdownMenuGroup>
        </TldrawUiDropdownMenuContent>
      </TldrawUiDropdownMenuRoot>
    </header>
  )

  return (
    <div className="ca-editor">
      <Sidebar
        header={header}
        title={name}
        settings={settings}
        update={update}
        onReset={reset}
        logo={logo}
        logoName={logoName}
        logoSample={logoSample}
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
        videoType={videoType}
        onVideoType={setVideoType}
        imageType={imageType}
        onImageType={setImageType}
        onExport={startExport}
      />
      <Stage
        settings={videoSettings}
        logo={logo}
        logoVersion={logoVersion}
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
