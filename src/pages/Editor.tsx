import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Field, Section, Segmented, Slider } from '../components/controls'
import { ExportDialog } from '../components/ExportDialog'
import { Stage } from '../components/Stage'
import { hexToRgb } from '../lib/color'
import { getLogo, getProject, putLogo, updateProject } from '../lib/db'
import { fromPrototypeSettings, renderPoster } from '../engine'
import { canExportVideo } from '../lib/export'
import { ACCEPTED_TYPES, isAcceptedFile, logoPalettes, NEUTRAL_PALETTES, lowContrastShare, prepareLogo, type PreparedLogo } from '../lib/logo'
import { loadSampleLogo, SAMPLE_LOGOS } from '../lib/samples'
import {
  FORMATS,
  getFormat,
  type CaptionSize,
  type Palette,
  type ProjectRecord,
  type Settings,
} from '../lib/types'

type SaveState = 'saved' | 'saving' | 'error'

export function Editor() {
  const { id } = useParams<{ id: string }>()
  const [project, setProject] = useState<ProjectRecord | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [name, setName] = useState('')
  const [logo, setLogo] = useState<PreparedLogo | null>(null)
  const [logoName, setLogoName] = useState<string | null>(null)
  const [logoError, setLogoError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [exporting, setExporting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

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
      // Prepare the logo before showing anything, so colours are derived in one pass.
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
      setSettings(prepared ? withLogoColors(p.settings, prepared) : p.settings)
      setName(p.name)
      setLogoName(p.logoName)
    })()
    return () => {
      cancelled = true
    }
  }, [id])

  // ── Autosave ──
  // Only save after a real change, so opening a video doesn't bump its "edited" time.
  const [logoVersion, setLogoVersion] = useState(0)
  const lastSaved = useRef<string | null>(null)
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
        // The dashboard shows the landscape poster frame: the finished logo on the tldraw canvas.
        const thumbnail = logo
          ? await renderPoster({ logo, settings: fromPrototypeSettings(settings) }, getFormat('landscape'), {
              width: 640,
              type: 'image/jpeg',
              quality: 0.85,
            })
          : null
        await updateProject(id, { settings, name: name.trim() || 'Untitled', logoName, thumbnail })
        setSaveState('saved')
      } catch {
        setSaveState('error')
      }
    }
    pendingSave.current = save
    const t = setTimeout(save, 600)
    return () => clearTimeout(t)
  }, [id, settings, name, logo, logoName, logoVersion])

  // Flush an unsaved change when leaving the editor.
  const pendingSave = useRef<(() => void) | null>(null)
  useEffect(() => () => pendingSave.current?.(), [])

  const update = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((s) => (s ? { ...s, [key]: value } : s))
  }, [])

  const scaleLogo = useCallback((delta: number) => {
    setSettings((s) => (s ? { ...s, logoScale: clamp(s.logoScale + delta, 0.2, 0.6) } : s))
  }, [])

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
        setSettings((s) => (s ? withLogoColors(s, prepared) : s))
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
      <div className="centered">
        <p>This video doesn't exist.</p>
        <Link to="/" className="button">
          Back to all videos
        </Link>
      </div>
    )
  }
  if (!project || !settings) return null

  const selectedFormats = FORMATS.filter((f) => settings.formats.includes(f.id))
  const previewFormat = selectedFormats.find((f) => f.id === settings.previewFormat) ?? selectedFormats[0] ?? getFormat('square')

  const exportSupported = canExportVideo()

  return (
    <div className="editor">
      <header className="topbar">
        <div className="topbar-left">
          <Link to="/" className="back-link">
            ← Videos
          </Link>
          <input
            className="title-input"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            aria-label="Video name"
          />
          <span className={`save-state ${saveState}`}>
            {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : 'Saved'}
          </span>
        </div>
        <button
          className="button primary"
          disabled={!logo || selectedFormats.length === 0 || !exportSupported}
          title={!exportSupported ? 'Video export needs a recent version of Chrome, Edge or Safari' : undefined}
          onClick={() => setExporting(true)}
        >
          Export {selectedFormats.length > 1 ? `${selectedFormats.length} videos` : 'video'}
        </button>
      </header>

      <div className="editor-body">
        <aside className="sidebar">
          <Section title="Logo">
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPTED_TYPES}
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) handleFile(file)
                e.target.value = ''
              }}
            />
            {logo ? (
              <div className="logo-file">
                <div className="logo-file-thumb">
                  <LogoThumb logo={logo} />
                </div>
                <div className="logo-file-name" title={logoName ?? ''}>
                  {logoName ?? 'Logo'}
                </div>
                <button className="button small" onClick={() => fileInput.current?.click()}>
                  Replace
                </button>
              </div>
            ) : (
              <button className="dropzone" onClick={() => fileInput.current?.click()}>
                <strong>Upload logo</strong>
                <span>SVG or PNG · or drop it on the preview</span>
              </button>
            )}
            {SAMPLE_LOGOS.length > 0 && (
              <select
                className="input"
                aria-label="Use a sample logo"
                value=""
                onChange={(e) => handleSample(e.target.value)}
              >
                <option value="" disabled>
                  Use a sample logo…
                </option>
                {SAMPLE_LOGOS.map((s) => (
                  <option key={s.fileName} value={s.fileName}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            {logoError && <p className="error small">{logoError}</p>}
            {logo?.isOpaque && (
              <p className="notice">
                This image has a solid background. A transparent PNG or SVG will look much better.
              </p>
            )}

            <Field label="Size">
              <Slider
                value={settings.logoScale}
                min={0.2}
                max={0.6}
                onChange={(v) => update('logoScale', v)}
                format={(v) => `${Math.round(((v - 0.2) / 0.4) * 100)}%`}
                disabled={!logo}
              />
            </Field>
          </Section>

          <Section title="Caption">
            <Field label="Text" hint="Optional. Keep it short — one line.">
              <input
                className="input"
                placeholder="e.g. Welcome, Acme!"
                value={settings.captionText}
                maxLength={48}
                onChange={(e) => update('captionText', e.target.value)}
              />
            </Field>
            {settings.captionText.trim() && (
              <Field label="Size">
                <Segmented<CaptionSize>
                  value={settings.captionSize}
                  onChange={(v) => update('captionSize', v)}
                  options={[
                    { value: 'small', label: 'Small' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'large', label: 'Large' },
                  ]}
                />
              </Field>
            )}
          </Section>

          <Section title="Export sizes" aside={<span className="muted small">{selectedFormats.length} selected</span>}>
            <div className="formats">
              {FORMATS.map((f) => {
                const checked = settings.formats.includes(f.id)
                return (
                  <label key={f.id} className={`format ${checked ? 'checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        // Ticking a size also shows it, so the preview follows the choice.
                        setSettings((s) =>
                          s
                            ? {
                                ...s,
                                formats: checked ? s.formats.filter((x) => x !== f.id) : [...s.formats, f.id],
                                previewFormat: checked ? s.previewFormat : f.id,
                              }
                            : s,
                        )
                      }
                    />
                    <RatioIcon w={f.width} h={f.height} />
                    <span className="format-text">
                      <span className="format-title">
                        {f.label} <span className="muted">{f.ratio}</span>
                      </span>
                      <span className="format-use">
                        {f.width}×{f.height} · {f.use}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
            {!exportSupported && (
              <p className="notice">Video export needs a recent version of Chrome, Edge or Safari.</p>
            )}
          </Section>
        </aside>

        <main className="editor-main">
          <div className="format-tabs" role="tablist">
            {selectedFormats.length === 0 ? (
              <span className="muted small">Select an export size to preview it</span>
            ) : (
              selectedFormats.map((f) => (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={f.id === previewFormat.id}
                  className={f.id === previewFormat.id ? 'active' : ''}
                  onClick={() => update('previewFormat', f.id)}
                >
                  <RatioIcon w={f.width} h={f.height} />
                  {f.ratio}
                  {f.id === 'landscape-hd' ? ' (small)' : ''}
                </button>
              ))
            )}
          </div>
          <Stage
            settings={settings}
            logo={logo}
            format={previewFormat}
            onScaleLogo={scaleLogo}
            onDropFile={handleFile}
            suspended={exporting}
          />
        </main>
      </div>

      {exporting && (
        <ExportDialog
          projectName={name}
          settings={settings}
          logo={logo}
          formats={selectedFormats}
          onClose={() => setExporting(false)}
        />
      )}
    </div>
  )
}

function RatioIcon({ w, h }: { w: number; h: number }) {
  const max = 16
  const s = max / Math.max(w, h)
  return (
    <span className="ratio-icon" aria-hidden>
      <span style={{ width: Math.round(w * s), height: Math.round(h * s) }} />
    </span>
  )
}

function LogoThumb({ logo }: { logo: PreparedLogo }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!
    const size = 80
    c.width = size
    c.height = size
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, size, size)
    const k = Math.min((size * 0.8) / logo.width, (size * 0.8) / logo.height)
    const w = logo.width * k
    const h = logo.height * k
    ctx.drawImage(logo.image, (size - w) / 2, (size - h) / 2, w, h)
  }, [logo])
  return <canvas ref={ref} />
}

/**
 * Background colours always come from the logo. Takes the first logo-derived palette
 * the logo stays clearly visible on (e.g. a white logo gets a dark background).
 */
function withLogoColors(settings: Settings, logo: PreparedLogo): Settings {
  const candidates = [...logoPalettes(logo), ...NEUTRAL_PALETTES]
  const readable = (p: Palette) =>
    Math.max(lowContrastShare(logo, hexToRgb(p.bgColor)), lowContrastShare(logo, hexToRgb(p.bgColor2))) < 0.2
  const palette = candidates.find(readable) ?? candidates[0]
  return { ...settings, bgColor: palette.bgColor, bgColor2: palette.bgColor2, accentColor: palette.accentColor }
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}
