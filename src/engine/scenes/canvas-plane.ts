import { atom, type Atom, type Editor } from 'tldraw'
import { getFrame } from '../frame'
import type { Pt } from '../trace'

/**
 * The tilt of the Canvas scene.
 *
 * tldraw's camera knows pan and zoom, not rotation or perspective. So the
 * scene's camera is one affine matrix (rotate, squash, scale, move: an
 * orthographic look at a tilted plane), set as the CSS transform of tldraw's
 * own shapes layer. tldraw still renders every shape; the matrix only says
 * where its layer sits. tldraw's camera stays at 100 % and never moves, so the
 * flat frames are exactly what tldraw would show on its own.
 *
 * The tiles under the shapes are the set, not content: slabs with a thin
 * edge and a short soft shadow, as in tldraw's hero, painted through the
 * same matrix into a canvas that lies under the editor. Everything on them is
 * tldraw.
 *
 * Every tile is a screen of the app, and tldraw's interface belongs to one
 * of them: the toolbar lies on its tile, flat on it, and goes where the
 * camera takes the tile, with a shadow that falls straight down the picture
 * like the tiles'. There is one toolbar: the scene says which tile it is on
 * (`at`, where that tile's middle is in the picture) and how much of it shows.
 * At rest the tile fills the view, and the toolbar stands where tldraw puts it.
 *
 * Both capture paths show it: Chrome's HTML-in-canvas paints the transformed
 * layer as it is; the hybrid fallback draws tldraw's SVG export through the
 * same matrix (`capturePlane`).
 *
 * Decided against: one editor per tile (nine or more editors per frame, and
 * the engine's stage, settle check and scenes are built around one), and CSS
 * 3D (`perspective`, `rotateX`), which adds a vanishing point the website's
 * look does not have and is not needed for an orthographic tilt.
 */

/** Page → screen: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. The order of a CSS `matrix()`. */
export interface Affine {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

export interface View {
  /** The page point the camera looks at. */
  focus: Pt
  /** Where that point sits in the editor, in CSS pixels. */
  anchor: Pt
  /** 0 is flat, 1 the full isometric view. */
  tilt: number
  /** Size of the tilted view relative to the flat one. */
  zoom: number
}

/** The isometric view: the plane turned by `YAW`, then laid back by `PITCH`. */
const YAW = (-30 * Math.PI) / 180
const PITCH = (52 * Math.PI) / 180

export function viewMatrix(view: View): Affine {
  const yaw = YAW * view.tilt
  const squash = Math.cos(PITCH * view.tilt)
  const scale = 1 + (view.zoom - 1) * view.tilt
  const cos = Math.cos(yaw) * scale
  const sin = Math.sin(yaw) * scale
  const a = cos
  const b = sin * squash
  const c = -sin
  const d = cos * squash
  return { a, b, c, d, e: view.anchor.x - (a * view.focus.x + c * view.focus.y), f: view.anchor.y - (b * view.focus.x + d * view.focus.y) }
}

export function project(m: Affine, p: Pt): Pt {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** A tile on the page. `face` and `side` override the look's colours. */
export interface Tile extends Rect {
  face?: string
  side?: string
}

export interface TileLook {
  /** What lies between the tiles. */
  ground: string
  face: string
  /** The edge of a tile, seen once the plane tilts: its colour at the face and at its foot. */
  side: string
  sideLow: string
  radius: number
  /** Thickness of a tile in CSS pixels at full tilt. */
  depth: number
  /**
   * Null for no shadow. `blur` and `offset` are those of the flat picture;
   * `lift` is how many times longer the shadow falls at full tilt, when the
   * slabs are seen from the side and float visibly above the ground.
   */
  shadow: { color: string; blur: number; offset: number; lift: number; contact: string } | null
}

interface Plane {
  container: HTMLElement
  style: HTMLStyleElement
  tiles: HTMLCanvasElement
  /** The stage in the editor's coordinates: tldraw's UI may leave room above and below it. */
  stage: Rect
  matrix: Affine | null
  /** The interface layer: its turn, the point it turns about, its move, and how much of it shows; null while it is flat and in place. */
  ui: (Affine & Pt & { opacity: number }) | null
  /** What the tile canvas shows, so a resting camera costs no repaint. */
  painted: string
  release: () => void
}

const planes = new WeakMap<Editor, Plane>()
const matrices = new WeakMap<Editor, Atom<Affine | null>>()

/**
 * The matrix the page is shown through, or null while tldraw's canvas is flat.
 * For what tldraw paints on the page outside its shapes layer: a
 * collaborator's selection outline and brush lie on the plane like the
 * shapes they belong to (`chrome.ts`). A signal, so tldraw's overlay canvas
 * repaints when the plane moves.
 */
export function planeMatrix(editor: Editor): Affine | null {
  return matrixOf(editor).get()
}

function matrixOf(editor: Editor) {
  let known = matrices.get(editor)
  if (!known) matrices.set(editor, (known = atom<Affine | null>('canvas plane', null)))
  return known
}
const stages = new WeakMap<Editor, Rect>()

/** The whole picture in the editor's coordinates: the editor's own box, unless a stage gives the editor only a part of it. */
export function stageRect(editor: Editor): Rect {
  let rect = stages.get(editor)
  if (!rect) stages.set(editor, (rect = measureStage(editor.getContainer()).rect))
  return rect
}

function measureStage(container: HTMLElement) {
  const stage = container.closest<HTMLElement>('.engine-stage') ?? container
  const box = container.getBoundingClientRect()
  const outer = stage.getBoundingClientRect()
  // The stage may be painted at another size than it is laid out at.
  const k = box.width ? container.offsetWidth / box.width : 1
  const rect = { x: (outer.left - box.left) * k, y: (outer.top - box.top) * k, w: stage.offsetWidth, h: stage.offsetHeight }
  return { stage, rect }
}

/**
 * tldraw's own rules, switched off while the plane is up:
 * - the shapes layer takes the scene's matrix instead of tldraw's camera transform
 * - shapes outside tldraw's viewport stay displayed: a tilted view looks past its edges
 * - the canvas neither clips nor paints a background: the tiles lie under it
 */
const CSS = `
.tl-container[data-canvas-plane] { overflow: visible !important; background: none !important; }
.tl-container[data-canvas-plane] .tl-canvas { overflow: visible !important; contain: layout style size !important; content-visibility: visible !important; }
.tl-container[data-canvas-plane] .tl-background { background: none !important; }
.tl-container[data-canvas-plane] .tl-shapes { transform: var(--canvas-plane) !important; transform-origin: 0 0 !important; }
.tl-container[data-canvas-plane] .tl-shape { display: block !important; }
.tl-container[data-canvas-plane] .tlui-layout { transform: var(--canvas-ui, none) !important; transform-origin: var(--canvas-ui-origin, 0 0) !important; opacity: var(--canvas-ui-opacity, 1) !important; overflow: visible !important; contain: layout style !important; }
.tl-container[data-canvas-plane] .tlui-main-toolbar__tools { box-shadow: var(--tl-shadow-2), var(--canvas-ui-shadow, 0 0 0 transparent) !important; }
.canvas-plane-tiles { position: absolute; display: block; pointer-events: none; }
`

/** Put the plane up, or return the one that is. It stays until `releasePlane` takes it down. */
function ensurePlane(editor: Editor): Plane {
  const known = planes.get(editor)
  if (known) return known

  const container = editor.getContainer()
  const { stage, rect } = measureStage(container)

  const style = document.createElement('style')
  style.textContent = CSS
  const tiles = document.createElement('canvas')
  tiles.className = 'canvas-plane-tiles'
  if (stage === container) {
    tiles.style.cssText = `left:0;top:0;width:${rect.w}px;height:${rect.h}px;z-index:0`
    container.prepend(style, tiles)
  } else {
    tiles.style.cssText = `left:0;top:0;width:${rect.w}px;height:${rect.h}px`
    stage.prepend(style, tiles)
  }
  container.setAttribute('data-canvas-plane', '')
  // The tilted view shows the page far past tldraw's viewport; the stage culls nothing (`keepEveryShapeLive`), so an image
  // on a neighbouring tile loads like the logo does.

  const plane: Plane = {
    container,
    style,
    tiles,
    stage: rect,
    matrix: null,
    ui: null,
    painted: '',
    release() {
      style.remove()
      tiles.remove()
      container.removeAttribute('data-canvas-plane')
      container.style.removeProperty('--canvas-plane')
      for (const name of UI_PROPERTIES) container.style.removeProperty(name)
      matrixOf(editor).set(null)
      planes.delete(editor)
    },
  }
  planes.set(editor, plane)
  return plane
}

const n = (v: number) => Math.round(v * 1e4) / 1e4
const css = (m: Affine) => `matrix(${n(m.a)},${n(m.b)},${n(m.c)},${n(m.d)},${n(m.e)},${n(m.f)})`

const UI_PROPERTIES = ['--canvas-ui', '--canvas-ui-origin', '--canvas-ui-shadow', '--canvas-ui-opacity']

/** The toolbar's shadow at full tilt, in CSS pixels down the picture. Flat, it has tldraw's own and no more. */
const UI_SHADOW = { offset: 16, blur: 22 }

/**
 * Show the page through `matrix` and paint `tiles` (page rectangles) under it.
 *
 * @param tilt 0 – 1, how much of a tile's thickness and of the shadow's drop shows.
 * @param pivot The middle of the tile at rest, in the editor's coordinates: where the tile the interface is on stands flat.
 * @param bar Where the middle of the tile with the interface is now, and how much of the interface shows.
 */
export function setPlane(editor: Editor, matrix: Affine, tiles: Tile[], look: TileLook, tilt: number, pivot: Pt, bar: { at: Pt; opacity: number } = { at: pivot, opacity: 1 }) {
  const plane = ensurePlane(editor)
  plane.matrix = matrix

  // The interface layer: the matrix's turn about the pivot, moved to where its tile is, and a shadow that falls down
  // the picture, so in the layer's own turned coordinates it points where the turn puts "down".
  const e = bar.at.x - pivot.x
  const f = bar.at.y - pivot.y
  const flat = tilt < 1e-4 && Math.abs(e) < 1e-3 && Math.abs(f) < 1e-3 && bar.opacity >= 1
  plane.ui = flat ? null : { a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e, f, x: pivot.x, y: pivot.y, opacity: bar.opacity }
  const det = matrix.a * matrix.d - matrix.b * matrix.c
  const fall = UI_SHADOW.offset * tilt
  const ui = flat
    ? ['none', '0 0', '0 0 0 transparent', '1']
    : [
        `matrix(${n(matrix.a)},${n(matrix.b)},${n(matrix.c)},${n(matrix.d)},${n(e)},${n(f)})`,
        `${n(pivot.x)}px ${n(pivot.y)}px`,
        look.shadow && tilt > 1e-4 ? `${n((-matrix.c * fall) / det)}px ${n((matrix.a * fall) / det)}px ${n(UI_SHADOW.blur * tilt)}px ${look.shadow.color}` : '0 0 0 transparent',
        `${n(bar.opacity)}`,
      ]
  UI_PROPERTIES.forEach((name, i) => {
    if (plane.container.style.getPropertyValue(name) !== ui[i]) plane.container.style.setProperty(name, ui[i])
  })
  const value = css(matrix)
  if (plane.container.style.getPropertyValue('--canvas-plane') !== value) {
    plane.container.style.setProperty('--canvas-plane', value)
    matrixOf(editor).set(matrix)
  }

  // As sharp as the picture: the tiles are painted at its pixel size, which a preview may change.
  const { pixelRatio } = getFrame(editor)
  const width = Math.round(plane.stage.w * pixelRatio)
  const height = Math.round(plane.stage.h * pixelRatio)
  if (plane.tiles.width !== width || plane.tiles.height !== height) {
    plane.tiles.width = width
    plane.tiles.height = height
    plane.painted = ''
  }

  const painted = [value, tilt, tiles.length, tiles[0]?.x, tiles[0]?.y, tiles.find((tile) => tile.face)?.face, JSON.stringify(look)].join('|')
  if (plane.painted === painted) return
  plane.painted = painted
  paintTiles(plane, matrix, tiles, look, tilt)
}

/** Where tldraw's interface layer is while a plane is up and it is not in place, for a painter that draws the layer itself. */
export function capturePlaneUi(editor: Editor) {
  return planes.get(editor)?.ui ?? null
}

/** Take the plane down: tldraw's own canvas, flat and with its background, is back. Does nothing if no plane is up. */
export function releasePlane(editor: Editor) {
  planes.get(editor)?.release()
}

/**
 * For a painter that cannot capture the DOM (the hybrid fallback): the tiles
 * as a canvas over the whole stage, the matrix to draw tldraw's export of the
 * shapes through, and the part of the page that shows through it.
 */
export function capturePlane(editor: Editor): { tiles: HTMLCanvasElement; stage: Rect; matrix: Affine; page: Rect } | null {
  const plane = planes.get(editor)
  if (!plane?.matrix) return null
  const m = plane.matrix
  const det = m.a * m.d - m.b * m.c
  const { x, y, w, h } = plane.stage
  const corners = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ].map(([sx, sy]) => ({ x: (m.d * (sx - m.e) - m.c * (sy - m.f)) / det, y: (m.a * (sy - m.f) - m.b * (sx - m.e)) / det }))
  const minX = Math.floor(Math.min(...corners.map((p) => p.x)))
  const minY = Math.floor(Math.min(...corners.map((p) => p.y)))
  const maxX = Math.ceil(Math.max(...corners.map((p) => p.x)))
  const maxY = Math.ceil(Math.max(...corners.map((p) => p.y)))
  return { tiles: plane.tiles, stage: plane.stage, matrix: m, page: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } }
}

function paintTiles(plane: Plane, m: Affine, tiles: Tile[], look: TileLook, tilt: number) {
  const canvas = plane.tiles
  const ctx = canvas.getContext('2d')!
  const k = canvas.width / plane.stage.w
  // Editor coordinates → bitmap.
  const ox = -plane.stage.x * k
  const oy = -plane.stage.y * k

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.shadowColor = 'transparent'
  ctx.fillStyle = look.ground
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const depth = look.depth * tilt
  const visible = tiles.filter((tile) => {
    const corners = [project(m, tile), project(m, { x: tile.x + tile.w, y: tile.y }), project(m, { x: tile.x, y: tile.y + tile.h }), project(m, { x: tile.x + tile.w, y: tile.y + tile.h })]
    const xs = corners.map((p) => p.x)
    const ys = corners.map((p) => p.y)
    const reach = 80
    return (
      Math.max(...xs) > plane.stage.x - reach &&
      Math.min(...xs) < plane.stage.x + plane.stage.w + reach &&
      Math.max(...ys) > plane.stage.y - reach &&
      Math.min(...ys) < plane.stage.y + plane.stage.h + reach
    )
  })

  /** A tile's outline, `drop` CSS pixels below where it floats. */
  const outline = (tile: Rect, drop: number) => {
    ctx.setTransform(m.a * k, m.b * k, m.c * k, m.d * k, m.e * k + ox, (m.f + drop) * k + oy)
    ctx.beginPath()
    ctx.roundRect(tile.x, tile.y, tile.w, tile.h, look.radius)
  }

  // Shadows first, so no tile is shaded by its neighbour. A canvas shadow is
  // not transformed: it falls straight down the screen, whatever the tilt.
  if (look.shadow) {
    const { shadow } = look
    for (const tile of visible) {
      outline(tile, depth)
      ctx.fillStyle = tile.side ?? look.side
      ctx.shadowColor = shadow.color
      ctx.shadowBlur = shadow.blur * (1 + tilt * (shadow.lift - 1) * 0.6) * k
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = shadow.offset * (1 + tilt * (shadow.lift - 1)) * k
      ctx.fill()
      ctx.shadowColor = shadow.contact
      ctx.shadowBlur = shadow.offset * 2 * k
      ctx.shadowOffsetY = shadow.offset * 0.5 * k
      ctx.fill()
    }
    ctx.shadowColor = 'transparent'
  }

  // The edge: the outline stacked down to the tile's thickness, darker towards its foot.
  if (depth > 0.25) {
    for (const tile of visible) {
      for (let drop = depth; drop > 0; drop -= 0.5) {
        ctx.fillStyle = tile.side ?? blend(look.side, look.sideLow, drop / depth)
        outline(tile, drop)
        ctx.fill()
      }
    }
  }

  for (const tile of visible) {
    ctx.fillStyle = tile.face ?? look.face
    outline(tile, 0)
    ctx.fill()
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}

/** Two `#rrggbb` colours mixed, `t` of the way from `a` to `b`. */
function blend(a: string, b: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return '#' + [0, 1, 2].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t).toString(16).padStart(2, '0')).join('')
}
