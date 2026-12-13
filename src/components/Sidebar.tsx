import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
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
  type TLUiIconType,
} from 'tldraw'
import {
  canExport,
  canInk,
  canvasColor,
  exportableVideoTypes,
  fitNameTag,
  IMAGE_TYPES,
  isInked,
  logoNotice,
  scenes,
  VIDEO_TYPES,
  type ImageType,
  type LogoNotice,
  type VideoType,
} from '../app/engineAdapter'
import { useMoreOptions } from '../app/AppShell'
import { sceneUses, showsNames } from '../app/sceneControls'
import { ACCEPTED_TYPES, type PreparedLogo } from '../lib/logo'
import { customerOfLogo, SAMPLE_LOGOS } from '../lib/samples'
import {
  DEFAULT_SETTINGS,
  LOGO_SCALE_MARKS,
  LOGO_SCALE_MAX,
  LOGO_SCALE_MIN,
  LOGO_SCALE_SNAP,
  LOGO_SCALE_STEP,
  MAX_CAPTION_LENGTH,
  MAX_COLLABORATOR_NAME_LENGTH,
  MAX_COLLABORATORS,
  MAX_CUSTOMER_NAME_LENGTH,
  cleanCaption,
  cleanCustomerName,
  customerNameFor,
  type SceneId,
  type Settings,
} from '../lib/settings'
import { stillOf } from '../lib/styleStills'
import { FORMATS, needsCover } from '../lib/types'
import {
  FormatIcon,
  IconPicker,
  MenuPicker,
  Notice,
  PalettePicker,
  Row,
  Section,
  SolidButton,
  TextPicker,
  Toggle,
  ValueSlider,
  type MenuPickerItem,
  type PickerItem,
} from './ui'

type Update = <K extends keyof Settings>(key: K, value: Settings[K]) => void

/** "MP4 · for social" and "WebM · for websites": the file type and what it is for, not its codec. */
const VIDEO_TYPE_ITEMS: MenuPickerItem<VideoType>[] = (Object.keys(VIDEO_TYPES) as VideoType[]).map((type) => ({
  value: type,
  label: VIDEO_TYPES[type].label,
  detail: VIDEO_TYPES[type].use,
}))

/** PNG for a post's thumbnail, WebP for a website. Both in every browser: the app brings the WebP encoder. */
const IMAGE_TYPE_ITEMS: MenuPickerItem<ImageType>[] = (Object.keys(IMAGE_TYPES) as ImageType[]).map((type) => ({
  value: type,
  label: IMAGE_TYPES[type].label,
  detail: type === 'webp' ? 'smaller, for websites' : undefined,
}))

// The icons are the ones tldraw's style panel shows for the same values.
const STROKE_ITEMS: (PickerItem<Settings['strokeSize']> & { icon: TLUiIconType })[] = [
  { value: 's', label: 'Small', icon: 'size-small' },
  { value: 'm', label: 'Medium', icon: 'size-medium' },
  { value: 'l', label: 'Large', icon: 'size-large' },
  { value: 'xl', label: 'Extra large', icon: 'size-extra-large' },
]
const FILL_ITEMS: (PickerItem<Settings['fill']> & { icon: TLUiIconType })[] = [
  { value: 'none', label: 'None', icon: 'fill-none' },
  { value: 'semi', label: 'Semi', icon: 'fill-semi' },
  { value: 'solid', label: 'Solid', icon: 'fill-solid' },
  { value: 'pattern', label: 'Pattern', icon: 'fill-pattern' },
]
const DASH_ITEMS: (PickerItem<Settings['dash']> & { icon: TLUiIconType })[] = [
  { value: 'draw', label: 'Draw', icon: 'dash-draw' },
  { value: 'solid', label: 'Solid', icon: 'dash-solid' },
  { value: 'dashed', label: 'Dashed', icon: 'dash-dashed' },
  { value: 'dotted', label: 'Dotted', icon: 'dash-dotted' },
]
const COLOR_SOURCE_ITEMS: PickerItem<Settings['colorSource']>[] = [
  { value: 'logo', label: 'From logo' },
  { value: 'palette', label: 'tldraw palette' },
]
const LOGO_INK_ITEMS: PickerItem<Settings['logoInk']>[] = [
  { value: 'original', label: 'Original' },
  { value: 'ink', label: 'Black' },
]
const THEME_ITEMS: PickerItem<Settings['theme']>[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]
// A dial with two stops, named as Steve names them; a strong shadow read as a mockup, not as tldraw.
const SHADOW_ITEMS: PickerItem<Settings['tileShadow']>[] = [
  { value: 'off', label: 'Off' },
  { value: 'soft', label: 'Soft' },
]
const SPEED_ITEMS: PickerItem<Settings['speed']>[] = [
  { value: 'calm', label: 'Calm' },
  { value: 'normal', label: 'Normal' },
  { value: 'lively', label: 'Lively' },
]

export function Sidebar({
  header,
  title,
  settings,
  update,
  onReset,
  logo,
  logoName,
  logoSample,
  logoError,
  onFile,
  onSample,
  stylePosters,
  showSafeZone,
  onShowSafeZone,
  activeFormatId,
  onToggleFormat,
  withPoster,
  onWithPoster,
  videoType,
  onVideoType,
  imageType,
  onImageType,
  onExport,
}: {
  header: ReactNode
  /** The video's title, which is the customer's name where neither a logo nor the user gives one. */
  title: string
  settings: Settings
  update: Update
  /** Puts the given settings back to their defaults. */
  onReset: (keys: (keyof Settings)[]) => void
  logo: PreparedLogo | null
  logoName: string | null
  /** The file name of the sample in use, if the logo is one. */
  logoSample: string | null
  logoError: string | null
  onFile: (file: File) => void
  onSample: (fileName: string) => void
  stylePosters: Partial<Record<SceneId, string>>
  showSafeZone: boolean
  onShowSafeZone: (show: boolean) => void
  activeFormatId: string | null
  onToggleFormat: (id: string) => void
  withPoster: boolean
  onWithPoster: (withPoster: boolean) => void
  videoType: VideoType
  onVideoType: (type: VideoType) => void
  imageType: ImageType
  onImageType: (type: ImageType) => void
  onExport: () => void
}) {
  const uses = (control: Parameters<typeof sceneUses>[1]) => sceneUses(settings.sceneId, control)

  /** A reset handler for a section, present only while one of its settings is off its default. */
  const resetFor = (...keys: (keyof Settings)[]) => {
    const changed = keys.some((key) => JSON.stringify(settings[key]) !== JSON.stringify(DEFAULT_SETTINGS[key]))
    return changed ? () => onReset(keys) : undefined
  }

  // On rails unless "More options" is on: the video's theme and the extra large stroke are put
  // away. One that a video already uses stays, so no setting is out of reach.
  const { moreOptions, setMoreOptions } = useMoreOptions()
  const showTheme = moreOptions || settings.theme !== DEFAULT_SETTINGS.theme
  const strokeItems = moreOptions || settings.strokeSize === 'xl' ? STROKE_ITEMS : STROKE_ITEMS.filter((item) => item.value !== 'xl')

  // In ink the pen draws in tldraw's black, whatever color is set here: the row would change nothing.
  const inked = isInked(logo, settings)

  const lookKeys: (keyof Settings)[] = ['colorSource', 'paletteColor', 'theme', 'strokeSize', 'showTldrawMark']
  if (uses('fill')) lookKeys.push('fill')
  if (uses('dash')) lookKeys.push('dash')
  if (uses('showToolbar')) lookKeys.push('showToolbar')
  if (uses('tileShadow')) lookKeys.push('tileShadow')

  const exportSupported = canExport()
  // Asked of the browser once. Until it answers, every type is on offer.
  const [videoTypes, setVideoTypes] = useState<VideoType[] | null>(null)
  useEffect(() => {
    let cancelled = false
    void exportableVideoTypes().then((types) => !cancelled && setVideoTypes(types))
    return () => {
      cancelled = true
    }
  }, [])
  const videoItems = VIDEO_TYPE_ITEMS.map((item) =>
    videoTypes && !videoTypes.includes(item.value) ? { ...item, detail: 'not in this browser', disabled: true } : item,
  )
  const count = settings.formats.length
  const exportHint = !exportSupported
    ? 'Video export needs a recent Chrome, Edge or Safari.'
    : !logo
      ? 'Upload a logo to export.'
      : count === 0
        ? 'Choose at least one format.'
        : null

  // Whether settings lie below the fold, for the shadow that says so. Measured after every render,
  // since a setting can add or remove rows, and when the list is scrolled or resized.
  const scroller = useRef<HTMLDivElement>(null)
  const [hasMore, setHasMore] = useState(false)
  const measure = () => {
    const el = scroller.current
    if (el) setHasMore(el.scrollHeight - el.scrollTop - el.clientHeight > 1)
  }
  useLayoutEffect(measure)
  useEffect(() => {
    const observer = new ResizeObserver(measure)
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [])

  // The switch shows rows above itself. The list is scrolled by as much as they take, so the
  // switch stays under the pointer that pressed it.
  const moreRow = useRef<HTMLDivElement>(null)
  const moreRowTop = useRef<number | null>(null)
  const toggleMoreOptions = (on: boolean) => {
    moreRowTop.current = moreRow.current?.getBoundingClientRect().top ?? null
    setMoreOptions(on)
  }
  useLayoutEffect(() => {
    if (moreRowTop.current === null || !moreRow.current || !scroller.current) return
    scroller.current.scrollTop += moreRow.current.getBoundingClientRect().top - moreRowTop.current
    moreRowTop.current = null
  }, [moreOptions])

  return (
    <aside className="ca-sidebar" data-more={hasMore}>
      {header}

      <div ref={scroller} className="ca-sidebar__scroll" onScroll={measure}>
        <LogoSection
          title={title}
          settings={settings}
          update={update}
          logo={logo}
          logoName={logoName}
          logoSample={logoSample}
          logoError={logoError}
          onFile={onFile}
          onSample={onSample}
        />

        <Section title="Style" onReset={resetFor('sceneId')}>
          {/* A radio group as the browser's own: one tab stop, the arrow keys choose. */}
          <div
            className="ca-styles"
            role="radiogroup"
            aria-label="Style"
            onKeyDown={(e) => {
              const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
              if (!step) return
              e.preventDefault()
              const at = scenes.findIndex((scene) => scene.id === settings.sceneId)
              const next = scenes[(at + step + scenes.length) % scenes.length]
              update('sceneId', next.id)
              e.currentTarget.querySelector<HTMLElement>(`[data-scene="${next.id}"]`)?.focus()
            }}
          >
            {scenes.map((scene) => {
              const active = scene.id === settings.sceneId
              return (
                <button
                  key={scene.id}
                  className="ca-style"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  data-scene={scene.id}
                  onClick={() => update('sceneId', scene.id)}
                >
                  <span className="ca-style__poster">
                    {/* The shipped still is there on the first paint; the engine's frame of this logo covers it once drawn. */}
                    {stillOf(scene.id) && <img src={stillOf(scene.id)} alt="" draggable={false} />}
                    {stylePosters[scene.id] && <img src={stylePosters[scene.id]} alt="" draggable={false} />}
                  </span>
                  <span className="ca-style__name">{scene.name}</span>
                </button>
              )
            })}
          </div>
        </Section>

        <Section title="Size" onReset={resetFor('logoScale')}>
          <ValueSlider
            title="Logo size"
            value={settings.logoScale}
            min={LOGO_SCALE_MIN}
            max={LOGO_SCALE_MAX}
            step={LOGO_SCALE_STEP}
            marks={LOGO_SCALE_MARKS}
            snap={LOGO_SCALE_SNAP}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => update('logoScale', v)}
          />
          <Toggle label="Show safe zone" checked={showSafeZone} onChange={onShowSafeZone} />
        </Section>

        <Section title="Look" onReset={resetFor(...lookKeys)}>
          {!inked && (
            <Row label="Color">
              <TextPicker
                title="Color"
                value={settings.colorSource}
                items={COLOR_SOURCE_ITEMS}
                onChange={(v) => update('colorSource', v)}
              />
            </Row>
          )}
          {!inked && settings.colorSource === 'palette' && (
            <PalettePicker
              value={settings.paletteColor}
              theme={settings.theme}
              onChange={(v) => update('paletteColor', v)}
            />
          )}
          <Row label="Stroke">
            <IconPicker
              title="Stroke"
              value={settings.strokeSize}
              items={strokeItems}
              onChange={(v) => update('strokeSize', v)}
            />
          </Row>
          {uses('fill') && (
            <Row label="Fill">
              <IconPicker title="Fill" value={settings.fill} items={FILL_ITEMS} onChange={(v) => update('fill', v)} />
            </Row>
          )}
          {uses('dash') && (
            <Row label="Dash">
              <IconPicker title="Dash" value={settings.dash} items={DASH_ITEMS} onChange={(v) => update('dash', v)} />
            </Row>
          )}
          {showTheme && (
            <Row label="Theme">
              <TextPicker title="Theme" value={settings.theme} items={THEME_ITEMS} onChange={(v) => update('theme', v)} />
            </Row>
          )}
          {uses('tileShadow') && (
            <Row label="Tile shadow">
              <TextPicker title="Tile shadow" value={settings.tileShadow} items={SHADOW_ITEMS} onChange={(v) => update('tileShadow', v)} />
            </Row>
          )}
          {uses('showToolbar') && (
            <Toggle label="Show toolbar" checked={settings.showToolbar} onChange={(v) => update('showToolbar', v)} />
          )}
          <Toggle
            label="tldraw logo"
            checked={settings.showTldrawMark}
            onChange={(v) => update('showTldrawMark', v)}
          />
        </Section>

        <Section title="Motion" aside="8 s loop" onReset={resetFor('speed')}>
          <TextPicker
            title="Speed"
            stretch
            value={settings.speed}
            items={SPEED_ITEMS}
            onChange={(v) => update('speed', v)}
          />
        </Section>

        {uses('showCursors') && (
          <Section
            title="People"
            onReset={uses('collaborators') ? resetFor('showCursors', 'collaborators') : resetFor('showCursors')}
          >
            <Toggle
              label={uses('collaborators') ? 'Show cursors' : 'Show cursor'}
              checked={settings.showCursors}
              onChange={(v) => update('showCursors', v)}
            />
            {showsNames(settings) && (
              <Collaborators names={settings.collaborators} onChange={(names) => update('collaborators', names)} />
            )}
          </Section>
        )}

        <Section title="Caption" aside="Optional" onReset={resetFor('caption')}>
          <TextField
            ariaLabel="Caption"
            placeholder="One line under the logo"
            value={settings.caption}
            maxLength={MAX_CAPTION_LENGTH}
            onChange={(v) => update('caption', cleanCaption(v))}
            trailing={
              settings.caption ? (
                <span className="ca-field__count">
                  {settings.caption.length}/{MAX_CAPTION_LENGTH}
                </span>
              ) : null
            }
          />
          <p className="ca-section__hint">Up to {MAX_CAPTION_LENGTH} characters, always on one line: where a format is too narrow, it is set smaller</p>
        </Section>

        <Section
          title="Formats"
          aside={count === 1 ? '1 selected' : `${count} selected`}
          onReset={resetFor('formats')}
        >
          {FORMATS.map((format) => (
            <Toggle
              key={format.id}
              leading={
                <span className={format.id === activeFormatId ? 'ca-format-mark ca-format-mark--active' : 'ca-format-mark'}>
                  <FormatIcon width={format.width} height={format.height} />
                </span>
              }
              label={
                <>
                  {format.label}{' '}
                  <span className="ca-muted">
                    {format.ratio} · {format.width} × {format.height}
                  </span>
                </>
              }
              detail={format.use}
              checked={settings.formats.includes(format.id)}
              onChange={() => onToggleFormat(format.id)}
            />
          ))}
        </Section>

        {/* After the last section, where a list of settings is expected to say that there are more. */}
        <div ref={moreRow} className="ca-more">
          <Toggle label="More options" checked={moreOptions} onChange={toggleMoreOptions} />
        </div>
      </div>

      <footer className="ca-sidebar__footer">
        <header className="ca-section__header">
          <h3 className="ca-section__title">Export</h3>
        </header>
        <Row label="Export as">
          <MenuPicker id="export-video" title="Export as" value={videoType} items={videoItems} onChange={onVideoType} side="top" />
        </Row>
        <Toggle
          label="Include posters"
          // One still per format; 4:5 and 9:16 bring a cover for Instagram's grid.
          detail={needsCover(settings.formats) ? 'One per format, plus a 3:4 cover' : 'One per format'}
          checked={withPoster}
          onChange={onWithPoster}
        />
        {withPoster && (
          <Row label="Posters as">
            <MenuPicker id="export-image" title="Posters as" value={imageType} items={IMAGE_TYPE_ITEMS} onChange={onImageType} side="top" />
          </Row>
        )}
        {exportHint && <p className="ca-sidebar__hint">{exportHint}</p>}
        <div className="ca-sidebar__action">
          <SolidButton disabled={!!exportHint} onClick={onExport}>
            <TldrawUiButtonIcon icon="download" small />
            <TldrawUiButtonLabel>{count === 1 ? 'Export 1 video' : `Export ${count} videos`}</TldrawUiButtonLabel>
          </SolidButton>
        </div>
      </footer>
    </aside>
  )
}

/** What a notice under the logo says. The two about the canvas come with an action and are written where they are shown. */
const NOTICE_COPY: Record<Exclude<LogoNotice, 'light' | 'dark'>, string> = {
  tile: 'This image has a background. Upload a transparent PNG or an SVG to see the logo drawn exactly.',
  lowRes: 'This image is small and will look soft. Upload an SVG or a larger PNG.',
  liveText: 'This SVG has text that is not converted to outlines. Fonts may differ.',
  intricate: 'This logo has very many parts. The drawing will be a blur; a simpler version works better.',
  faint: 'The lines of this logo are very thin and may vanish in the video.',
}

function LogoSection({
  title,
  settings,
  update,
  logo,
  logoName,
  logoSample,
  logoError,
  onFile,
  onSample,
}: {
  title: string
  settings: Settings
  update: Update
  logo: PreparedLogo | null
  logoName: string | null
  logoSample: string | null
  logoError: string | null
  onFile: (file: File) => void
  onSample: (fileName: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const sample = logo ? SAMPLE_LOGOS.find((s) => s.fileName === logoSample) : undefined
  // The name the video shows while none is typed in: the logo's, or else the title.
  const automaticName = customerNameFor({ ...settings, customerName: '' }, title, customerOfLogo(logoName, logoSample))
  // True from the moment the field is emptied until it is left, so the automatic name does not
  // jump back in under the cursor.
  const [nameEmptied, setNameEmptied] = useState(false)

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) onFile(file)
  }

  // At most one notice. A file that was refused comes before anything about the logo in use; of
  // what the engine says about that logo, the adapter picks the most pressing. A video is light
  // and its theme never changes without the user. A light logo gets the question and the ways
  // out: in black, if it is of one color, or on the dark canvas. The rows "Logo color" and
  // "Theme" are there for the way back.
  const inkable = canInk(logo)
  const about = logoError ? null : logoNotice(logo, settings)
  const useDarkCanvas = { label: 'Use dark canvas', onClick: () => update('theme', 'dark') }
  let notice: ReactNode = null
  if (logoError) {
    notice = <Notice tone="danger">{logoError}</Notice>
  } else if (about === 'light' && inkable) {
    notice = (
      <Notice tone="warning" actions={[{ label: 'Draw it in black', onClick: () => update('logoInk', 'ink') }, useDarkCanvas]}>
        This logo is light. Draw it in black, or use the dark canvas?
      </Notice>
    )
  } else if (about === 'light') {
    notice = (
      <Notice tone="warning" actions={[useDarkCanvas]}>
        This logo is light. Use the dark canvas?
      </Notice>
    )
  } else if (about === 'dark') {
    notice = (
      <Notice tone="warning" actions={[{ label: 'Use light canvas', onClick: () => update('theme', 'light') }]}>
        This logo is dark. Use the light canvas?
      </Notice>
    )
  } else if (about) {
    notice = <Notice tone="warning">{NOTICE_COPY[about]}</Notice>
  }

  return (
    <Section title="Logo">
      <div
        className={dragOver ? 'ca-logo ca-logo--drop' : 'ca-logo'}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <input
          ref={input}
          type="file"
          accept={ACCEPTED_TYPES}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onFile(file)
            e.target.value = ''
          }}
        />
        {logo ? (
          <div className="ca-logo__file">
            <span
              className="ca-logo__thumb"
              style={{ background: canvasColor(settings.theme) }}
              // In ink the thumbnail is the logo in black, or in the dark canvas's white, as the video shows it.
              data-ink={isInked(logo, settings) ? settings.theme : undefined}
            >
              <LogoThumb logo={logo} />
            </span>
            <span className="ca-logo__name" title={logoName ?? undefined}>
              {logoName ?? 'Logo'}
            </span>
            <TldrawUiButton type="normal" onClick={() => input.current?.click()}>
              <TldrawUiButtonLabel>Replace</TldrawUiButtonLabel>
            </TldrawUiButton>
          </div>
        ) : (
          <button className="ca-dropzone" onClick={() => input.current?.click()}>
            <TldrawUiIcon icon="tool-media" label="" />
            <span className="ca-dropzone__title">Upload logo</span>
            <span className="ca-muted">or drop a file here</span>
          </button>
        )}
      </div>
      {/* Said before the upload and beside what was detected, not only once a file went wrong. */}
      <p className="ca-section__hint">A transparent SVG or PNG works best</p>

      {sceneUses(settings.sceneId, 'customerName') && (
        <Row label="Customer name">
          <TextField
            className="ca-field--row"
            ariaLabel="Customer name"
            // The field shows the name in use. Until one is typed in that is the logo's, and it
            // changes with the logo; an edit makes it the user's, and emptying the field hands
            // it back to the logo.
            placeholder={automaticName || 'Name'}
            value={nameEmptied ? '' : settings.customerName || automaticName}
            maxLength={MAX_CUSTOMER_NAME_LENGTH}
            onChange={(v) => {
              const name = cleanCustomerName(v).trimStart()
              setNameEmptied(!name)
              update('customerName', name)
            }}
            onBlur={() => setNameEmptied(false)}
          />
        </Row>
      )}
      {sceneUses(settings.sceneId, 'customerName') && <NameTagHint name={settings.customerName || automaticName} />}

      {logo && (
        <Row label="Brand colors">
          {logo.brandColors.length ? (
            <span className="ca-swatches">
              {logo.brandColors.map((color) => (
                <span key={color} className="ca-swatch" style={{ background: color }} title={color.toUpperCase()} />
              ))}
            </span>
          ) : (
            <span className="ca-muted ca-row__text">Black and white only</span>
          )}
        </Row>
      )}

      {/* Whenever the logo is of one color, not only while it is hard to see: a white mark can be switched at any time. */}
      {inkable && (
        <Row label="Logo color">
          <TextPicker title="Logo color" value={settings.logoInk} items={LOGO_INK_ITEMS} onChange={(v) => update('logoInk', v)} />
        </Row>
      )}

      {SAMPLE_LOGOS.length > 0 && (
        <TldrawUiDropdownMenuRoot id="sample-logos">
          <TldrawUiDropdownMenuTrigger>
            {/* The trigger says which sample is in use, like a select. After an upload it is an offer again. */}
            <TldrawUiButton type="menu" className={sample ? 'ca-menu-trigger ca-menu-trigger--set' : 'ca-menu-trigger'}>
              <TldrawUiButtonLabel>{sample ? `Sample: ${sample.name}` : 'Use a sample logo'}</TldrawUiButtonLabel>
              <TldrawUiButtonIcon icon="chevron-down" small />
            </TldrawUiButton>
          </TldrawUiDropdownMenuTrigger>
          <TldrawUiDropdownMenuContent
            className="ca-menu ca-menu--scroll ca-menu--fill"
            side="bottom"
            align="start"
            alignOffset={4}
            sideOffset={0}
          >
            <TldrawUiDropdownMenuGroup>
              {SAMPLE_LOGOS.map((item) => (
                <TldrawUiDropdownMenuItem key={item.fileName}>
                  <TldrawUiButton type="menu" onClick={() => onSample(item.fileName)}>
                    <TldrawUiButtonLabel>{item.name}</TldrawUiButtonLabel>
                    {item === sample && <TldrawUiButtonIcon icon="check" small />}
                  </TldrawUiButton>
                </TldrawUiDropdownMenuItem>
              ))}
            </TldrawUiDropdownMenuGroup>
          </TldrawUiDropdownMenuContent>
        </TldrawUiDropdownMenuRoot>
      )}

      {notice}
    </Section>
  )
}

function LogoThumb({ logo }: { logo: PreparedLogo }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const size = 64
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, size, size)
    const k = Math.min((size * 0.8) / logo.width, (size * 0.8) / logo.height)
    const w = logo.width * k
    const h = logo.height * k
    ctx.drawImage(logo.image, (size - w) / 2, (size - h) / 2, w, h)
  }, [logo])
  return <canvas ref={ref} />
}

/**
 * Three names, one field each, always there. A field left empty takes that person's name off the
 * canvas; the list itself cannot be emptied, so the section never stands there without its fields.
 */
function Collaborators({ names, onChange }: { names: string[]; onChange: (names: string[]) => void }) {
  const fields = Array.from({ length: MAX_COLLABORATORS }, (_, i) => names[i] ?? '')
  return (
    <div className="ca-people">
      {fields.map((name, i) => (
        <TextField
          key={i}
          ariaLabel={`Name ${i + 1}`}
          placeholder={`Name ${i + 1}`}
          value={name}
          maxLength={MAX_COLLABORATOR_NAME_LENGTH}
          onChange={(v) => onChange(fields.map((n, j) => (j === i ? v.trimStart() : n)))}
        />
      ))}
    </div>
  )
}

/** A one-line text field in tldraw's input style. Enter commits by leaving the field. */
export function TextField({
  ariaLabel,
  value,
  onChange,
  onBlur,
  placeholder,
  maxLength,
  autoFocus,
  trailing,
  className,
}: {
  ariaLabel: string
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  placeholder?: string
  maxLength?: number
  autoFocus?: boolean
  trailing?: ReactNode
  className?: string
}) {
  return (
    <div className={className ? `ca-field ${className}` : 'ca-field'}>
      <input
        className="tlui-input ca-field__input"
        type="text"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        autoFocus={autoFocus}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
        }}
      />
      {trailing}
    </div>
  )
}

/**
 * What the guest's name tag says. A tag is at most 120 px wide, and a wider name is cut after its
 * last whole word that fits; the field says so, and shows what the video will.
 */
function NameTagHint({ name }: { name: string }) {
  const trimmed = name.trim()
  const shown = trimmed ? fitNameTag(trimmed) : ''
  return (
    <p className="ca-section__hint" aria-live="polite">
      {shown && shown !== trimmed ? `The name tag shows “${shown}”. A tag holds about 18 characters.` : 'On the guest’s name tag: about 18 characters'}
    </p>
  )
}
