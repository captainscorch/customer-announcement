import type { Editor, TLShapeId } from 'tldraw'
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
 * The tiles under the shapes are the set, not content: white slabs with an
 * edge and a long soft shadow, as on tldraw's website, painted through the
 * same matrix into a canvas that lies under the editor. Everything on them is
 * tldraw.
 *
 * tldraw's interface tilts with the plane: its layout layer takes the tilt
 * without the travel, so the toolbar lies on the board while the camera is up
 * and sits exactly where tldraw puts it while the picture is flat.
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
  /** The edge of a tile, seen once the plane tilts. */
  side: string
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
  /** The tilt of tldraw's interface, or null while it is flat. */
  ui: Affine | null
  /** What the tile canvas shows, so a resting camera costs no repaint. */
  painted: string
  release: () => void
}

const planes = new WeakMap<Editor, Plane>()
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
 * - the interface takes the plane's tilt while there is one
 */
const CSS = `
.tl-container[data-canvas-plane] { overflow: visible !important; background: none !important; }
.tl-container[data-canvas-plane] .tl-canvas { overflow: visible !important; contain: layout style size !important; content-visibility: visible !important; }
.tl-container[data-canvas-plane] .tl-background { background: none !important; }
.tl-container[data-canvas-plane] .tl-shapes { transform: var(--canvas-plane) !important; transform-origin: 0 0 !important; }
.tl-container[data-canvas-plane] .tl-shape { display: block !important; }
.tl-container[data-canvas-plane] .tlui-layout { transform: var(--canvas-plane-ui, none) !important; transform-origin: 0 0 !important; }
.canvas-plane-tiles { position: absolute; display: block; pointer-events: none; }
`

/**
 * Put the plane up, or return the one that is. It comes down by itself when
 * `anchor`, a shape only this scene creates, leaves the store: that is the
 * moment another scene (or an empty stage) takes over the editor.
 */
function ensurePlane(editor: Editor, anchor: TLShapeId): Plane {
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

  const stop = editor.sideEffects.registerAfterDeleteHandler('shape', (shape) => {
    if (shape.id === anchor) planes.get(editor)?.release()
  })
  const plane: Plane = {
    container,
    style,
    tiles,
    stage: rect,
    matrix: null,
    ui: null,
    painted: '',
    release() {
      stop()
      style.remove()
      tiles.remove()
      container.removeAttribute('data-canvas-plane')
      container.style.removeProperty('--canvas-plane')
      container.style.removeProperty('--canvas-plane-ui')
      planes.delete(editor)
    },
  }
  planes.set(editor, plane)
  return plane
}

const n = (v: number) => Math.round(v * 1e4) / 1e4
const css = (m: Affine) => `matrix(${n(m.a)},${n(m.b)},${n(m.c)},${n(m.d)},${n(m.e)},${n(m.f)})`

/**
 * Show the page through `matrix` and paint `tiles` (page rectangles) under it.
 *
 * @param tilt 0 – 1, how much of a tile's thickness and of the shadow's drop shows.
 * @param ui The matrix for tldraw's interface, in the editor's coordinates. Null leaves it flat.
 */
export function setPlane(editor: Editor, anchor: TLShapeId, matrix: Affine, tiles: Tile[], look: TileLook, tilt: number, ui: Affine | null = null) {
  const plane = ensurePlane(editor, anchor)
  plane.matrix = matrix
  plane.ui = ui
  const value = css(matrix)
  if (plane.container.style.getPropertyValue('--canvas-plane') !== value) plane.container.style.setProperty('--canvas-plane', value)
  const uiValue = ui ? css(ui) : 'none'
  if (plane.container.style.getPropertyValue('--canvas-plane-ui') !== uiValue) plane.container.style.setProperty('--canvas-plane-ui', uiValue)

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

/**
 * For a painter that cannot capture the DOM (the hybrid fallback): the tiles
 * as a canvas over the whole stage, the matrix to draw tldraw's export of the
 * shapes through, and the part of the page that shows through it.
 */
export function capturePlane(editor: Editor): { tiles: HTMLCanvasElement; stage: Rect; matrix: Affine; ui: Affine | null; page: Rect } | null {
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
  return { tiles: plane.tiles, stage: plane.stage, matrix: m, ui: plane.ui, page: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } }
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
      ctx.shadowBlur = 3 * k
      ctx.shadowOffsetY = 1 * k
      ctx.fill()
    }
    ctx.shadowColor = 'transparent'
  }

  // The edge: the outline stacked down to the tile's thickness.
  if (depth > 0.25) {
    for (const tile of visible) {
      ctx.fillStyle = tile.side ?? look.side
      for (let drop = depth; drop > 0; drop -= 0.5) {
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
