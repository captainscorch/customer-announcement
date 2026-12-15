import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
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
import { useAppToasts } from '../app/toasts'
import { HoldMenuItem } from '../components/HoldMenuItem'
import { PreferenceItems } from '../components/menus'
import { Sidebar, TextField } from '../components/Sidebar'
import { Stage } from '../components/Stage'
import { SolidButton } from '../components/ui'
import { getLogo, getProject, putLogo, updateProject } from '../lib/db'
import type { ExportChoices } from '../lib/export'
import { isAcceptedFile, LogoError, prepareLogo, type PreparedLogo } from '../lib/logo'
import { loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import {
  DEFAULT_SETTINGS,
  UNTITLED,
  nameFromLogoFile,
  type SceneId,
  type Settings,
} from '../lib/settings'
import { FORMATS, getFormat, type ProjectRecord } from '../lib/types'
import { isRead, readBreaks, storedBreaks, withBreaks } from '../lib/wordBreaks'

// The export dialog and what it pulls in load when an export starts, not with the editor.
const ExportDialog = lazy(() => import('../components/ExportDialog').then((m) => ({ default: m.ExportDialog })))

type SaveState = 'saved' | 'saving' | 'error'

const SAVE_LABELS: Record<SaveState, string> = { saved: 'Saved', saving: 'Saving…', error: 'Not saved' }

/** Changes closer together than this are one step of undo. */
const UNDO_MERGE_MS = 600
const UNDO_DEPTH = 100

/** The settings as they were and as they were undone, and how the latest change is to be recorded. */
function newHistory() {
  return {
    past: [] as Settings[],
    future: [] as Settings[],
    current: null as Settings | null,
    at: 0,
    /** A drag of a handle over the preview: its first change starts a step, the rest join it however slow. */
    gesture: 'none' as 'none' | 'starts' | 'joins',
  }
}

/** Thumbnails and style posters are landscape, like the dashboard's cards. */
const POSTER_FORMAT = getFormat('landscape')

/**
 * One editor per video. Keyed by the id, so going from a video to its copy mounts a new editor:
 * the old one writes what it had not saved yet, and the new one starts from what is stored.
 */
export function EditorRoute() {
  const { id } = useParams<{ id: string }>()
  return <Editor key={id} />
}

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
  // The posters side by side over the preview: its own button and the sidebar's export section open them.
  const [overview, setOverview] = useState(false)
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  /** The logo whose words are being read right now, so the preview can wait for them (see `Stage`). */
  const [readingLogo, setReadingLogo] = useState<PreparedLogo | null>(null)
  const [logoName, setLogoName] = useState<string | null>(null)
  const [logoSample, setLogoSample] = useState<string | null>(null)
  const [logoError, setLogoError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [activeFormatId, setActiveFormatId] = useState<string | null>(null)
  const [showSafeZone, setShowSafeZone] = useState(false)
  const [withPoster, setWithPoster] = useState(true)
  // The export dialog is open: it says what the preview's notice about a logo hard to see would say.
  const [exporting, setExporting] = useState(false)
  // The largest size setting that still makes the logo larger in the format on show, as the preview's stage finds it.
  const [logoScaleLimit, setLogoScaleLimit] = useState<number | null>(null)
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
          prepared = await withStoredBreaks(await prepareLogo(blob))
        } catch (e) {
          setLogoError((e as Error).message)
        }
      }
      if (cancelled) return
      setProject(p)
      setLogo(prepared)
      // A logo stored before there were readings is read once now.
      if (prepared && !isRead(prepared)) readLater(prepared, setLogo, setReadingLogo)
      setSettings(p.settings)
      setName(p.name)
      setLogoName(p.logoName)
      setLogoSample(p.logoSample ?? null)
      setWithPoster(p.exportChoices.poster)
      setVideoType(p.exportChoices.video)
      setImageType(p.exportChoices.image)
      // The first ticked format in the order of the format table: 16:9 for a new video.
      setActiveFormatId(FORMATS.find((f) => p.settings.formats.includes(f.id))?.id ?? null)
    })()
    return () => {
      cancelled = true
    }
  }, [id])

  // What the engine renders.
  const videoSettings = settings

  // ── Autosave ──
  // Only after a real change, so opening a video does not bump its "edited" time. A change is
  // written 300 ms after the last one, and at once when the editor goes or the tab is hidden.
  // What is written is always the latest state, whenever the write runs, and writes run one after
  // another: a slow write can never land after a newer one. The thumbnail follows on its own; it
  // takes a stage to draw, and "Saved" does not wait for it.
  const [logoVersion, setLogoVersion] = useState(0)
  const latest = useRef<{
    key: string
    look: string
    settings: Settings
    exportChoices: ExportChoices
    name: string
    logo: PreparedLogo | null
    logoName: string | null
    logoSample: string | null
  } | null>(null)
  const lastSaved = useRef<string | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const writes = useRef<Promise<void>>(Promise.resolve())
  const thumbnailFor = useRef<string | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const thumbnailBusy = useRef(false)
  const failed = useRef(false)
  const drawThumbnail = useCallback(() => {
    if (!id || thumbnailBusy.current) return
    thumbnailBusy.current = true
    void (async () => {
      try {
        // One thumbnail at a time, of the latest state; a change while it draws draws it again after.
        for (;;) {
          const state = latest.current
          if (!state || thumbnailFor.current === state.look) return
          // Without a logo the dashboard says so instead of showing an empty canvas.
          const thumbnail = state.logo ? await renderPoster({ logo: state.logo, settings: state.settings, format: POSTER_FORMAT, width: 640 }).catch(() => undefined) : null
          // Written only if nothing has changed since: the newer state is drawn next.
          if (latest.current?.look !== state.look) continue
          thumbnailFor.current = state.look
          if (thumbnail === undefined) return
          // Its own patch: IndexedDB runs the writes in order and neither touches the other's fields.
          await updateProject(id, { thumbnail }).catch(() => {})
        }
      } finally {
        thumbnailBusy.current = false
      }
    })()
  }, [id])

  /** "Saved" once every write asked for so far has landed and nothing newer waits. */
  const settleState = useCallback(() => {
    const written = writes.current
    void written.then(() => {
      if (mountedRef.current && !failed.current && writes.current === written && !saveTimer.current && latest.current?.key === lastSaved.current) setSaveState('saved')
    })
  }, [])

  const writeNow = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    const state = latest.current
    if (!id || !state) return writes.current
    if (lastSaved.current !== state.key) {
      lastSaved.current = state.key
      writes.current = writes.current.then(async () => {
        // The newest state when the write runs, not the one that asked for it.
        const now = latest.current ?? state
        try {
          await updateProject(id, {
            settings: now.settings,
            exportChoices: now.exportChoices,
            name: now.name.trim() || UNTITLED,
            logoName: now.logoName,
            logoSample: now.logoSample,
          })
          failed.current = false
        } catch {
          failed.current = true
          if (mountedRef.current) setSaveState('error')
        }
      })
      drawThumbnail()
    }
    settleState()
    return writes.current
  }, [id, drawThumbnail, settleState])

  useEffect(() => {
    if (!id || !settings) return
    const exportChoices: ExportChoices = { poster: withPoster, video: videoType, image: imageType }
    const key = JSON.stringify([settings, exportChoices, name, logoName, logoSample, logoVersion])
    // What the thumbnail shows: the name is not in it.
    const look = JSON.stringify([settings, logoVersion])
    latest.current = { key, look, settings, exportChoices, name, logo, logoName, logoSample }
    if (lastSaved.current === null) {
      // What was loaded is what is stored, thumbnail included.
      lastSaved.current = key
      thumbnailFor.current = look
      return
    }
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    // Back to what is stored, by an undo: nothing to write.
    if (lastSaved.current === key) return settleState()
    setSaveState('saving')
    saveTimer.current = setTimeout(writeNow, 300)
  }, [id, settings, withPoster, videoType, imageType, name, logo, logoName, logoSample, logoVersion, writeNow, settleState])

  /** Write an unsaved change now, and wait for it: before the video is copied, and when the editor goes. */
  const flushSave = useCallback(() => writeNow(), [writeNow])
  useEffect(() => {
    // A tab that is hidden may be closed or frozen next: what is pending is written now.
    const onHide = () => {
      if (document.visibilityState === 'hidden') void writeNow()
    }
    const onPageHide = () => void writeNow()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
      // Leaving the editor: the change is written at once, the thumbnail follows and the dashboard reads it then.
      void writeNow()
    }
  }, [writeNow])

  // The tab says which video is open.
  useEffect(() => {
    if (!project) return
    const before = document.title
    document.title = `${name.trim() || UNTITLED} · Customer announcements`
    return () => {
      document.title = before
    }
  }, [project, name])

  // ── Style posters ──
  // The same logo and settings in each scene, so the three cards compare like for like.
  const [stylePosters, setStylePosters] = useState<Partial<Record<SceneId, string>>>({})
  // The posters are object URLs: the ones on show are given back when the editor goes.
  const postersShown = useRef(stylePosters)
  postersShown.current = stylePosters
  useEffect(
    () => () => {
      for (const url of Object.values(postersShown.current)) if (url) URL.revokeObjectURL(url)
    },
    [],
  )
  const posterKey = videoSettings ? JSON.stringify({ ...videoSettings, sceneId: null, formats: null }) : null
  const posterInput = useRef({ settings: videoSettings, logo })
  posterInput.current = { settings: videoSettings, logo }
  useEffect(() => {
    if (!posterKey) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const { settings, logo } = posterInput.current
      if (!settings) return
      // Each style's frame is shown as soon as it is drawn, not when the slowest is.
      await Promise.all(
        scenes.map(async (scene) => {
          const blob = await renderPoster({
            logo,
            settings: { ...settings, sceneId: scene.id },
            format: POSTER_FORMAT,
            width: 256,
          }).catch(() => null)
          if (!blob) return
          const url = URL.createObjectURL(blob)
          if (cancelled) return URL.revokeObjectURL(url)
          setStylePosters((previous) => {
            const before = previous[scene.id]
            if (before) URL.revokeObjectURL(before)
            return { ...previous, [scene.id]: url }
          })
        }),
      )
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [posterKey, logo])

  // ── Undo ──
  // A stack of settings as they were, for Cmd or Ctrl + Z and Shift + Cmd or Ctrl + Z. Changes
  // that follow one another closely, a slider dragged or a name typed, are one step. One drag of
  // the logo's handles is one step, however long it takes (`resizeLogo`).
  const history = useRef(newHistory())
  useEffect(() => {
    history.current = newHistory()
  }, [id])
  useEffect(() => {
    const h = history.current
    if (!settings || h.current === settings) return
    if (h.current === null) {
      h.current = settings
      return
    }
    const now = performance.now()
    if (h.gesture === 'starts' || (h.gesture === 'none' && now - h.at > UNDO_MERGE_MS)) {
      h.past.push(h.current)
      if (h.past.length > UNDO_DEPTH) h.past.shift()
    }
    if (h.gesture === 'starts') h.gesture = 'joins'
    h.future = []
    h.current = settings
    h.at = now
  }, [settings])
  const step = useCallback((back: boolean) => {
    const h = history.current
    const to = (back ? h.past : h.future).pop()
    if (!to || !h.current) return
    ;(back ? h.future : h.past).push(h.current)
    h.current = to
    h.at = 0
    setSettings(to)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A deletion's undo (DeletionsProvider) may have taken the keys already.
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey) return
      const key = e.key.toLowerCase()
      const back = key === 'z' && !e.shiftKey
      const forward = (key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !e.shiftKey)
      if (!back && !forward) return
      // A text field has its own undo, and a dialog or a menu is not the settings.
      if ((e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return
      if (document.querySelector('.tlui-dialog__content, [data-radix-menu-content]')) return
      e.preventDefault()
      step(back)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  const toasts = useAppToasts()
  const resetAll = useCallback(() => {
    const before = history.current.current
    // Its own step, whatever was changed just before it.
    history.current.at = 0
    setSettings((s) => (s ? structuredClone(DEFAULT_SETTINGS) : s))
    if (!before) return
    toasts.show({
      id: 'reset-settings',
      title: 'Settings reset',
      action: {
        label: 'Undo',
        onClick: () => {
          history.current.at = 0
          setSettings(before)
        },
      },
    })
  }, [toasts])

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

  // The logo's handles over the preview: one drag, one step of undo.
  const resizeLogo = useCallback(
    (value: number, phase: 'start' | 'move' | 'end') => {
      const h = history.current
      if (phase === 'start') h.gesture = 'starts'
      else if (phase === 'move') update('logoScale', value)
      else {
        h.gesture = 'none'
        h.at = 0
      }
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

  // The name as it is now, for a logo that arrives after an await.
  const naming = useRef({ name, logoName, logoSample })
  naming.current = { name, logoName, logoSample }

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
        const prepared = await withStoredBreaks(await prepareLogo(file))
        await putLogo(id, file).catch(() => {
          throw new LogoError('The logo could not be saved in this browser. Try again.')
        })
        // A name that came from the old logo comes from the new one; a name somebody typed stays.
        const before = naming.current
        if (isNamedAfterLogo(before.name, before.logoName, before.logoSample)) setName(nameOfLogo(file.name, sample) || UNTITLED)
        setLogo(prepared)
        if (!isRead(prepared)) readLater(prepared, setLogo, setReadingLogo)
        setLogoName(file.name)
        setLogoSample(sample)
        setLogoVersion((v) => v + 1)
        // "In black" was said of the logo before. A new one is shown as it is.
        setSettings((s) => (s && s.logoInk !== 'original' ? { ...s, logoInk: 'original' } : s))
      } catch (e) {
        setLogoError(e instanceof LogoError ? e.message : 'This file could not be read. Try exporting it as a plain SVG or PNG.')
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

  if (notFound) return <NotFound message="This video does not exist." />
  if (!project || !settings || !videoSettings) return null

  const formats = FORMATS.filter((f) => settings.formats.includes(f.id))
  const activeFormat = formats.find((f) => f.id === activeFormatId) ?? formats[0] ?? getFormat('landscape')
  const current = { id: project.id, name: name.trim() || UNTITLED }

  const startExport = () => {
    setExporting(true)
    addDialog({
      preventBackgroundClose: true,
      onClose: () => setExporting(false),
      component: ({ onClose }) => (
        <Suspense fallback={null}>
          <ExportDialog
            project={{ name: current.name, settings: videoSettings, logo }}
            formats={formats}
            poster={withPoster}
            video={videoType}
            image={imageType}
            onClose={onClose}
            // Only where the video can be changed: the narrow window's player shows it as it is.
            onChange={
              compact
                ? undefined
                : (patch) => {
                    for (const [key, value] of Object.entries(patch)) update(key as keyof Settings, value as Settings[keyof Settings])
                  }
            }
          />
        </Suspense>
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
          reading={!!logo && readingLogo === logo}
          formats={formats}
          activeFormat={activeFormat}
          onSelectFormat={setActiveFormatId}
          showSafeZone={false}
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
      {/* The page's heading for screen readers; on screen the field is the title. */}
      <h1 className="ca-visually-hidden">{current.name}</h1>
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
              {/* A new logo here would replace this video's: another customer gets a video of its own. */}
              <TldrawUiButton
                type="menu"
                onClick={async () => {
                  await flushSave()
                  actions.create()
                }}
              >
                <TldrawUiButtonLabel>New video</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton
                type="menu"
                onClick={async () => {
                  // The copy is made from what is stored: a change of the last 300 ms is written first.
                  await flushSave()
                  const copy = await actions.duplicate(current)
                  if (copy) navigate(`/p/${copy.id}`)
                }}
              >
                <TldrawUiButtonLabel>Duplicate</TldrawUiButtonLabel>
              </TldrawUiButton>
            </TldrawUiDropdownMenuItem>
            <TldrawUiDropdownMenuItem>
              <TldrawUiButton type="menu" onClick={resetAll}>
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
        activeFormatId={formats.length ? activeFormat.id : null}
        onToggleFormat={toggleFormat}
        withPoster={withPoster}
        onWithPoster={setWithPoster}
        videoType={videoType}
        onVideoType={setVideoType}
        imageType={imageType}
        onImageType={setImageType}
        onExport={startExport}
        onPreviewPosters={() => setOverview(true)}
        logoScaleLimit={logoScaleLimit}
        videoName={name}
      />
      <Stage
        settings={videoSettings}
        logo={logo}
        logoVersion={logoVersion}
        reading={!!logo && readingLogo === logo}
        formats={formats}
        activeFormat={activeFormat}
        onSelectFormat={setActiveFormatId}
        showSafeZone={showSafeZone}
        onShowSafeZone={setShowSafeZone}
        onDropFile={handleFile}
        onChange={update}
        onResizeLogo={resizeLogo}
        overview={overview}
        hideContrastNotice={exporting}
        onLogoScaleLimit={setLogoScaleLimit}
        onOverview={setOverview}
      />
    </div>
  )
}

/** The logo with the reading of its words, where one is stored: a video opens with its final cuts. */
async function withStoredBreaks(logo: PreparedLogo): Promise<PreparedLogo> {
  const breaks = await storedBreaks(logo)
  return breaks ? withBreaks(logo, breaks) : logo
}

/**
 * Read the logo's words (once, then stored) and hand the editor the logo with them, if it is still the one on show.
 * While the reading runs, `setReading` names the logo, and the preview holds its first frame for it (see `Stage`).
 * An export waits for it.
 */
function readLater(
  logo: PreparedLogo,
  setLogo: (update: (current: PreparedLogo | null) => PreparedLogo | null) => void,
  setReading: (update: (current: PreparedLogo | null) => PreparedLogo | null) => void,
) {
  setReading(() => logo)
  void readBreaks(logo).then((breaks) => {
    // In one update: the preview takes the read logo in the same render that ends its wait.
    if (breaks) setLogo((current) => (current === logo ? withBreaks(logo, breaks) : current))
    setReading((current) => (current === logo ? null : current))
  })
}

/** The name a video gets from its logo: the sample's name, or the customer the file is named after. */
function nameOfLogo(fileName: string | null, sample: string | null): string {
  const known = sample ? SAMPLE_LOGOS.find((s) => s.fileName === sample) : undefined
  return known?.name ?? nameFromLogoFile(fileName)
}

/** Whether the video's name is the one it was given from its logo, or none at all, rather than one somebody chose. */
function isNamedAfterLogo(name: string, logoName: string | null, logoSample: string | null): boolean {
  const trimmed = name.trim()
  if (!trimmed || trimmed === UNTITLED) return true
  if (!logoName) return false
  return trimmed === nameOfLogo(logoName, logoSample) || trimmed === nameFromLogoFile(logoName)
}

/** A page for an address the app has nothing for: a deleted video, or a path that never was one. */
export function NotFound({ message = 'There is no page here.' }: { message?: string }) {
  return (
    <div className="ca-centered">
      <p>{message}</p>
      <Link to="/" className="tlui-button tlui-button__primary">
        Back to all videos
      </Link>
    </div>
  )
}
