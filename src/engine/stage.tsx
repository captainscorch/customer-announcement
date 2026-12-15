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
 * - `element`: Chrome's HTML-in-canvas `drawElementImage`, UI and cursors included, about 3 ms.
 * - `hybrid`: other browsers. Shapes from tldraw's SVG export, overlays from its overlay canvas, UI from a cached raster.
 */
export type CaptureMode = 'element' | 'hybrid'

export function supportsElementCapture(): boolean {
  return (
    typeof CanvasRenderingContext2D !== 'undefined' &&
    'drawElementImage' in CanvasRenderingContext2D.prototype &&
    'requestPaint' in HTMLCanvasElement.prototype
  )
}

interface StageOptions {
  format: Format
  scene: Scene
  logo: PreparedLogo | null
  settings: Settings
  /** Defaults to `element` where the browser supports it. */
  capture?: CaptureMode
  /** Picture width in pixels: the format's for an export, what it covers on screen for a preview. */
  pixelWidth?: number
}

export interface Stage {
  /** The frame: at export size, unless the stage was given another width. Also the element to show as a preview. */
  readonly canvas: HTMLCanvasElement
  readonly editor: Editor
  readonly mode: CaptureMode
  /** Swap the scene or the settings, the logo's ink included. The logo, the format and the theme need a new stage. */
  update(next: { scene?: Scene; settings?: Settings }): void
  /** Paint at another pixel width: same layout, so every size is as sharp as an export; never shown empty. */
  resize(pixelWidth: number): void
  /** Show loop position `t`. For playback: returns at once, the canvas follows with the next paint. */
  show(t: number): void
  /** For export: resolves once exactly frame `t` is on the canvas, false if tldraw did not render it in time. */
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
  /** The pixel size to paint at; the painter sizes the canvas to it. */
  size(): { width: number; height: number }
}

export interface Painter {
  /** Paint the stage as it is now. */
  paint(): Promise<void>
  dispose(): void
}

/** A number per prepared logo: two logos with equally long data URLs and the same colors are still two. */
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

/** Mount a tldraw editor for one format; resolves once mounted, fonts loaded and UI measured. */
export async function mountStage(host: HTMLElement, options: StageOptions): Promise<Stage> {
  const { format, logo } = options
  // A running editor cannot change its theme: later settings keep this one.
  const { theme } = options.settings
  let scene = options.scene
  let settings: Settings = { ...options.settings, theme }
  // Scenes get the logo in ink where that is set; the editor's setup reads the settings as they are.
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

  // Out of the host's layout: tldraw measures itself with getBoundingClientRect, so a scaled host would change its size.
  const backstage = document.createElement('div')
  backstage.className = 'engine-backstage'
  // `inert` keeps focus out, but a drawable canvas's content stays in the accessibility tree.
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

  // Loaded on demand: it brings a DOM rasterizer and inlined icons.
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
  // Before the badge: it stands where Canvas lays its resting tile round the toolbar, in every style alike.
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
      // The whole logo: the largest uncropped, opaque image shape of its asset, measured as drawn (a plane may tilt).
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
 * No culling: tldraw resolves an image's asset only once it is not culled, so a part dragged in from outside would
 * show as an empty box for frames. A video has a few dozen shapes; drawing those out of view costs next to nothing.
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

/** A fixed local user, so no frame depends on what tldraw rolls per load; in memory, so the visitor's prefs stay untouched. */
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
