import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import { getAssetUrlsByImport } from '@tldraw/assets/imports.vite'
import { createRoot } from 'react-dom/client'
import { atom, DefaultFontFaces, Tldraw, useTldrawCurrentUser, type Atom, type Editor, type TLImageShape, type TLShapeId, type TLUiAssetUrlOverrides, type TLUserPreferences } from 'tldraw'
import 'tldraw/tldraw.css'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'
import type { Format } from '../lib/types'
import { VIDEO_OPTIONS, videoChrome, videoOverlays } from './chrome'
import { syncLocalCursor } from './cursor'
import './engine.css'
import { getFrame, logoScaleLimit, measureFrame, setFrame } from './frame'
import { stageLayout, type StageLayout } from './layout'
import { dressed } from './ink'
import { watchLicense } from './license'
import { createMark, placeMark } from './mark'
import { restingTile } from './scenes/canvas'
import { canvasColor, logoThemes } from './palette'
import { nextFrame, settle } from './settle'
import { clearScene, LOGO_ASSET_ID, setTool } from './store'
import type { Scene } from './types'

/**
 * How a frame gets from the editor's DOM into a canvas.
 * - `element`: Chrome's HTML-in-canvas. The editor is a child of the canvas and
 *   `drawElementImage` paints it, UI and cursors included, in about 3 ms.
 * - `hybrid`: every other browser. Shapes come from tldraw's own SVG export,
 *   overlays from its overlay canvas, the UI from a cached DOM raster.
 */
export type CaptureMode = 'element' | 'hybrid'

export function supportsElementCapture(): boolean {
  return (
    typeof CanvasRenderingContext2D !== 'undefined' &&
    'drawElementImage' in CanvasRenderingContext2D.prototype &&
    'requestPaint' in HTMLCanvasElement.prototype
  )
}

export interface StageOptions {
  format: Format
  scene: Scene
  logo: PreparedLogo | null
  settings: Settings
  /** Defaults to `element` where the browser supports it. */
  capture?: CaptureMode
  /**
   * Width of the picture in pixels. Defaults to the format's, which is what an
   * export and a poster take. A preview passes what it covers on screen.
   */
  pixelWidth?: number
}

export interface Stage {
  /** The frame: at export size, unless the stage was given another width. Also the element to show as a preview. */
  readonly canvas: HTMLCanvasElement
  readonly editor: Editor
  readonly mode: CaptureMode
  /** Swap the scene or the settings, the logo's ink included. The logo, the format and the theme need a new stage. */
  update(next: { scene?: Scene; settings?: Settings }): void
  /**
   * Paint the picture at another width, in pixels. The stage is laid out as
   * before and only painted larger or smaller, so every size is as sharp as
   * an export. The canvas changes size with the next paint, never empty.
   */
  resize(pixelWidth: number): void
  /** Show loop position `t`. For playback: returns at once, the canvas follows with the next paint. */
  show(t: number): void
  /**
   * Show loop position `t` and resolve when exactly that frame is on the canvas.
   * For export. Resolves to false if tldraw did not finish rendering in time.
   */
  render(t: number): Promise<boolean>
  /** Where the whole logo stands in the frame on show, as shares of the picture (0 – 1), or null where it is not whole there. */
  logoBox(): { x: number; y: number; w: number; h: number } | null
  /** The largest size setting that still makes the logo larger in this format; null before the logo is laid out. */
  logoScaleLimit(): number | null
  dispose(): void
}

/** What a painter needs to compose a frame. */
export interface StageParts {
  editor: Editor
  canvas: HTMLCanvasElement
  stage: HTMLElement
  cursor: HTMLImageElement
  /** The tldraw badge; a canvas, shown or hidden through its `display`. */
  mark: HTMLCanvasElement
  layout: StageLayout
  background: string
  /** The size the picture is to be painted at, in pixels. The painter gives the canvas that size. */
  size(): { width: number; height: number }
}

export interface Painter {
  /** Paint the stage as it is now. */
  paint(): Promise<void>
  dispose(): void
}

/**
 * Every prepared logo by a number of its own. Two logos whose data URLs are as long and whose
 * colors are the same are still two logos; read by length and colors, the second showed the first.
 */
const logoIds = new WeakMap<PreparedLogo, number>()
let nextLogoId = 1
function logoId(logo: PreparedLogo | null): number {
  if (!logo) return 0
  let id = logoIds.get(logo)
  if (id === undefined) logoIds.set(logo, (id = nextLogoId++))
  return id
}

/** Settings a running editor cannot change; a stage is built for one combination. */
export function stageKey(format: Format, logo: PreparedLogo | null, settings: Settings): string {
  return [format.id, logoId(logo), settings.theme, settings.showToolbar].join('|')
}

/**
 * Mount a real tldraw editor for one format and resolve once it is ready to
 * render frames: mounted, fonts loaded, UI measured.
 */
export async function mountStage(host: HTMLElement, options: StageOptions): Promise<Stage> {
  const { format, logo } = options
  // The theme is the one that is set. A running editor cannot change it, so later settings keep this one.
  const { theme } = options.settings
  let scene = options.scene
  let settings: Settings = { ...options.settings, theme }
  // What a scene gets: the logo in ink where that is set, see `dressed`.
  // The editor's own setup reads the settings as they are.
  const dress = () => dressed(logo, settings)
  let shown = dress()
  const mode: CaptureMode = options.capture ?? (supportsElementCapture() ? 'element' : 'hybrid')
  const layout = stageLayout(format)
  const background = canvasColor(theme)

  // One layout, any number of pixels: the stage is laid out at `layout` and painted at `size`.
  const sizeFor = (pixelWidth: number) => {
    const width = Math.max(1, Math.round(pixelWidth))
    return { width, height: Math.max(1, Math.round((width * format.height) / format.width)) }
  }
  let size = sizeFor(options.pixelWidth ?? format.width)

  const canvas = document.createElement('canvas')
  canvas.className = 'engine-canvas'
  canvas.width = size.width
  canvas.height = size.height

  const stage = document.createElement('div')
  stage.className = 'engine-stage'
  stage.inert = true
  stage.style.width = `${layout.width}px`
  stage.style.height = `${layout.height}px`
  stage.style.background = background

  const editorHost = document.createElement('div')
  editorHost.className = 'engine-editor'
  // Read by engine.css: the toolbar moves up by the safe zone's bottom margin.
  editorHost.style.setProperty('--engine-inset-bottom', `${layout.safe.bottom}px`)

  const cursor = document.createElement('img')
  cursor.className = 'engine-cursor'
  cursor.alt = ''
  cursor.style.display = 'none'
  const mark = createMark()
  stage.append(editorHost, mark, cursor)

  // The editor works backstage, out of sight and out of the host's layout: tldraw
  // measures itself with getBoundingClientRect, so a host that scales its
  // content (a preview, a dialog) would change the editor's idea of its size.
  const backstage = document.createElement('div')
  backstage.className = 'engine-backstage'
  // `inert` keeps focus out, but the stage is the content of a drawable canvas and stays in the
  // accessibility tree: screen readers would read tldraw's toolbar and name tags once per stage.
  backstage.setAttribute('aria-hidden', 'true')
  let source: HTMLCanvasElement | null = null
  if (mode === 'element') {
    // The canvas has the stage's layout size and a bitmap at the picture's size.
    source = document.createElement('canvas')
    source.width = canvas.width
    source.height = canvas.height
    source.style.width = `${layout.width}px`
    source.style.height = `${layout.height}px`
    source.setAttribute('content', 'drawable')
    stage.setAttribute('drawable', '')
    source.append(stage)
    backstage.append(source)
  } else {
    backstage.append(stage)
  }
  document.body.append(backstage)
  host.append(canvas)

  // The fallback is loaded on demand; it brings a DOM rasteriser and inlined icons.
  const hybrid = mode === 'hybrid' ? await import('./capture-hybrid') : null
  const assetUrls: TLUiAssetUrlOverrides = hybrid ? { ...baseAssetUrls, icons: hybrid.inlineIconUrls } : baseAssetUrls

  const viewer = atom('viewer', viewerPreferences(settings))
  const root = createRoot(editorHost)
  const editor = await new Promise<Editor>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('tldraw did not start.')), 20_000)
    root.render(
      <StageEditor
        logo={logo}
        settings={settings}
        viewer={viewer}
        mode={mode}
        assetUrls={assetUrls}
        onMount={(mounted) => {
          clearTimeout(timeout)
          watchLicense(mounted)
          keepEveryShapeLive(mounted)
          resolve(mounted)
        }}
      />,
    )
  })

  await Promise.all([
    ...['400', '500', '600'].map((weight) => document.fonts.load(`${weight} 12px Inter`)),
    editor.fonts.ensureFontIsLoaded(DefaultFontFaces.tldraw_draw.normal.normal),
  ])

  // tldraw renders its pattern fill from images it generates after mount; until then a pattern is a flat fill.
  await waitFor(() => !stage.querySelector('.tl-svg-context') || !!stage.querySelector('[data-testid="ready-pattern-fill-defs"]'), 5000)

  // Measure with the draw tool active, so a docked style panel is on screen.
  setTool(editor, 'draw')
  await nextFrame()
  await nextFrame()
  // Measured before the badge is placed: the badge stands on Canvas's resting tile, which is laid out round the toolbar.
  // Every style puts it there, so a feed of announcements shows the badge in one place whatever the style.
  const bare = measureFrame(editor, size.width / layout.width, layout.safe)
  const withMark = (box: { x: number; y: number; w: number; h: number } | null) => ({ ...bare, reserved: box ? [box, ...bare.reserved] : bare.reserved })
  const tile = restingTile(editor, bare)
  const surface = { ...tile.box, radius: tile.radius }
  const markBox = await placeMark(editor, mark, size.width / layout.width, layout.safe, surface)
  const hasMark = !!markBox
  let frame = withMark(markBox)
  setFrame(editor, frame)
  /** Draw the badge anew at `ratio`, and keep scenes clear of where it stands. */
  const replaceMark = async (ratio: number) => {
    const box = await placeMark(editor, mark, ratio, layout.safe, surface)
    if (disposed) return
    frame = { ...withMark(box), pixelRatio: ratio }
    setFrame(editor, frame)
    paintSoon()
  }

  const parts: StageParts = { editor, canvas, stage, cursor, mark, layout, background, size: () => size }
  const painter: Painter = hybrid ? hybrid.createHybridPainter(parts) : createElementPainter(parts, source!)

  let disposed = false
  let painting = false
  let repaint = false

  const apply = (t: number) => {
    if (shown.logo) scene.apply(editor, t, shown.logo, shown.settings)
    else {
      scene.leave?.(editor)
      clearScene(editor)
    }
    syncLocalCursor(editor, cursor, settings.showCursors)
    mark.style.display = hasMark && settings.showTldrawMark && !scene.showsTldraw ? '' : 'none'
  }

  // Playback never queues paints: while one runs, the newest frame waits.
  const paintSoon = () => {
    if (painting) {
      repaint = true
      return
    }
    painting = true
    void painter.paint().finally(() => {
      painting = false
      if (repaint && !disposed) {
        repaint = false
        paintSoon()
      }
    })
  }

  return {
    canvas,
    editor,
    mode,
    update(next) {
      if (next.scene && next.scene !== scene) {
        scene.leave?.(editor)
        scene = next.scene
      }
      if (next.settings) settings = { ...next.settings, theme }
      if (next.scene || next.settings) shown = dress()
    },
    resize(pixelWidth) {
      const next = sizeFor(pixelWidth)
      if (disposed || (next.width === size.width && next.height === size.height)) return
      size = next
      const ratio = size.width / layout.width
      // A scene that paints a bitmap of its own (the Canvas scene's tiles) reads the ratio from the frame.
      frame = { ...frame, pixelRatio: ratio }
      setFrame(editor, frame)
      if (source) {
        source.width = size.width
        source.height = size.height
      }
      // The badge is a bitmap too. Until it is drawn anew, the old one is painted scaled.
      void replaceMark(ratio)
      paintSoon()
    },
    show(t) {
      if (disposed) return
      apply(t)
      paintSoon()
    },
    async render(t) {
      if (disposed) return false
      apply(t)
      const settled = await settle(editor, stage)
      await painter.paint()
      return settled
    },
    logoScaleLimit() {
      if (disposed || !shown.logo) return null
      return logoScaleLimit(getFrame(editor)) ?? null
    },
    logoBox() {
      if (disposed || !shown.logo) return null
      // The whole logo is an image shape of the logo's asset, uncropped and at full opacity; the largest, if
      // several are. Measured on the stage as it is drawn, where a scene's plane may be tilted or moved.
      const frame = stage.getBoundingClientRect()
      if (!frame.width || !frame.height) return null
      const boxes = editor
        .getCurrentPageShapes()
        .filter((shape): shape is TLImageShape => shape.type === 'image' && (shape as TLImageShape).props.assetId === LOGO_ASSET_ID && !(shape as TLImageShape).props.crop && shape.opacity >= 0.99)
        .map((shape) => stage.querySelector(`[data-shape-id="${shape.id}"]`)?.getBoundingClientRect())
        .filter((rect): rect is DOMRect => !!rect && rect.width > 0 && rect.right > frame.left && rect.left < frame.right && rect.bottom > frame.top && rect.top < frame.bottom)
        .map((rect) => ({ x: (rect.left - frame.left) / frame.width, y: (rect.top - frame.top) / frame.height, w: rect.width / frame.width, h: rect.height / frame.height }))
        .sort((a, b) => b.w * b.h - a.w * a.h)
      return boxes[0] ?? null
    },
    dispose() {
      if (disposed) return
      disposed = true
      painter.dispose()
      canvas.remove()
      backstage.remove()
      // React refuses to unmount a root from inside another root's commit.
      setTimeout(() => root.unmount())
    },
  }
}

/**
 * tldraw culls what lies outside its viewport, and an image shape resolves its
 * asset only once it is not culled: a part dragged in from outside the picture,
 * or lying on a neighbouring tile of the Canvas plane, would show as an empty
 * box until its image arrives, frames after it came into view. The stage culls
 * nothing, so every image shape loads its asset when it is created, wherever it
 * is, and the frame it first shows in already has the picture. A video holds a
 * few dozen shapes; rendering the ones out of view costs nothing to speak of.
 */
function keepEveryShapeLive(editor: Editor) {
  const none = new Set<TLShapeId>()
  editor.getCulledShapes = () => none
}

const baseAssetUrls = getAssetUrlsByImport()

async function waitFor(condition: () => boolean, timeoutMs: number) {
  const deadline = performance.now() + timeoutMs
  while (!condition() && performance.now() < deadline) await nextFrame()
}

/**
 * The local user: whoever watches the canvas. Their name and colour are in no
 * picture, since the video has no people menu; both are fixed all the same, so
 * a frame never depends on what tldraw would roll per page load. Preferences
 * live in memory, so the stage neither reads nor writes the visitor's tldraw
 * settings.
 */
function viewerPreferences(settings: Settings): TLUserPreferences {
  return {
    id: 'local',
    name: 'You',
    color: '#FF802B',
    locale: 'en',
    animationSpeed: 0,
    colorScheme: settings.theme,
  }
}

function StageEditor({
  logo,
  settings,
  viewer,
  mode,
  assetUrls,
  onMount,
}: {
  logo: PreparedLogo | null
  settings: Settings
  viewer: Atom<TLUserPreferences>
  mode: CaptureMode
  assetUrls: TLUiAssetUrlOverrides
  onMount: (editor: Editor) => void
}) {
  const user = useTldrawCurrentUser({ userPreferences: viewer, setUserPreferences: () => {} })
  return (
    <Tldraw
      // Without a key the SDK shows its "Get a license for production" button; with one it does not.
      licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY}
      user={user}
      assetUrls={assetUrls}
      // The logo's exact colours become real palette entries.
      themes={logoThemes(logo)}
      colorScheme={settings.theme}
      cameraOptions={{ isLocked: true }}
      hideUi={!settings.showToolbar}
      autoFocus={false}
      components={videoChrome(mode)}
      overlayUtils={videoOverlays(mode)}
      options={VIDEO_OPTIONS}
      onMount={onMount}
    />
  )
}

/** HTML-in-canvas is newer than TypeScript's DOM typings. */
interface DrawableCanvas extends HTMLCanvasElement {
  onpaint: (() => void) | null
  requestPaint(): void
}
interface DrawableContext extends CanvasRenderingContext2D {
  drawElementImage(element: Element, x: number, y: number, width?: number, height?: number): DOMMatrix
}

/** Chrome paints the live editor into the canvas it is a child of; the result is copied to the output. */
function createElementPainter({ canvas, stage }: StageParts, source: HTMLCanvasElement): Painter {
  const host = source as DrawableCanvas
  const ctx = host.getContext('2d') as DrawableContext
  const output = canvas.getContext('2d')!
  let waiting: (() => void)[] = []

  host.onpaint = () => {
    ctx.reset()
    // The bitmap has another size than the stage's layout box, and Chrome paints the stage for it: sharp at any size.
    ctx.drawElementImage(stage, 0, 0, host.width, host.height)
    // A new size reaches the visible canvas together with its first picture.
    if (canvas.width !== host.width || canvas.height !== host.height) {
      canvas.width = host.width
      canvas.height = host.height
    }
    output.drawImage(host, 0, 0)
    const done = waiting
    waiting = []
    done.forEach((resolve) => resolve())
  }
  host.requestPaint()

  return {
    paint: () =>
      new Promise<void>((resolve) => {
        waiting.push(resolve)
        host.requestPaint()
      }),
    dispose() {
      host.onpaint = null
      waiting.forEach((resolve) => resolve())
      waiting = []
    },
  }
}
