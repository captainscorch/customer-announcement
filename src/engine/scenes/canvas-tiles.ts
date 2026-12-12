import { b64Vecs, createShapeId, toRichText, type TLDefaultColorStyle, type TLShapePartial } from 'tldraw'
import { orderKey } from '../store'
import type { Pt } from '../trace'

/**
 * What lies on the tiles around the logo: the kind of thing a team leaves on a
 * tldraw canvas. Every item is a real tldraw shape (note, geo, arrow, text,
 * draw); the scene only places them. No tile repeats another.
 */

export interface TileContext {
  /** Centre of a tile on the page; `column` counts from the tile the loop starts on. */
  center(column: number, row: number): Pt
  /** tldraw's own `scale` prop: the content is sized to the tile, strokes included. */
  scale: number
  /** Colours for the doodles: the logo's own first, filled up from tldraw's palette. */
  colors: TLDefaultColorStyle[]
  /** The customer's name, or empty. */
  customer: string
  /** Fill of the diagram shapes. tldraw's tint is made for its own canvas colour, so a dark tile goes without. */
  fill: 'semi' | 'none'
  /** Tiles that stay blank, by `column, row`. */
  skip?(column: number, row: number): boolean
}

type Vignette = (at: Placer, context: TileContext) => Item[]
/** Set per call of `tileShapes`; the vignettes are built in one go. */
let fill: TileContext['fill'] = 'semi'

type Item = Omit<TLShapePartial, 'id' | 'index'>

/** Places a shape relative to the tile's centre, in units of a 320 × 220 sketch. */
interface Placer {
  scale: number
  /** Top left corner of a box of `w × h` centred on `(cx, cy)` and turned by `rotation`. */
  box(cx: number, cy: number, w: number, h: number, rotation?: number): { x: number; y: number; rotation: number }
  point(x: number, y: number): Pt
}

const text = (value: string) => toRichText(value)

const sticky =
  (line: (customer: string) => string, color: TLDefaultColorStyle, rotation: number): Vignette =>
  (at, { customer }) => [
    {
      type: 'note',
      ...at.box(0, 0, 200, 200, rotation),
      props: { color, size: 'm', font: 'draw', align: 'middle', verticalAlign: 'middle', richText: text(line(customer)), scale: at.scale },
    },
  ]

const geo = (
  at: Placer,
  kind: string,
  cx: number,
  cy: number,
  w: number,
  h: number,
  color: TLDefaultColorStyle,
  more: Record<string, unknown> = {},
  rotation = 0,
): Item => ({
  type: 'geo',
  ...at.box(cx, cy, w, h, rotation),
  props: { geo: kind, w: w * at.scale, h: h * at.scale, color, fill, dash: 'draw', size: 'm', font: 'draw', scale: at.scale, ...more },
})

const arrow = (at: Placer, from: Pt, to: Pt, bend: number, color: TLDefaultColorStyle = 'black'): Item => {
  const start = at.point(from.x, from.y)
  const end = at.point(to.x, to.y)
  return {
    type: 'arrow',
    x: start.x,
    y: start.y,
    props: { start: { x: 0, y: 0 }, end: { x: end.x - start.x, y: end.y - start.y }, bend: bend * at.scale, color, size: 'm', arrowheadEnd: 'arrow', scale: at.scale },
  }
}

const label = (at: Placer, value: string, x: number, y: number, size: 's' | 'm' | 'l', color: TLDefaultColorStyle = 'black'): Item => ({
  type: 'text',
  ...at.point(x, y),
  props: { richText: text(value), font: 'draw', size, color, textAlign: 'start', autoSize: true, scale: at.scale },
})

/** A freehand stroke through `points`, as the draw tool stores it. */
const stroke = (at: Placer, points: Pt[], color: TLDefaultColorStyle, size: 'm' | 'l' | 'xl'): Item => {
  const origin = at.point(0, 0)
  const local = points.map((p) => {
    const q = at.point(p.x, p.y)
    return { x: Math.round((q.x - origin.x) * 10) / 10, y: Math.round((q.y - origin.y) * 10) / 10 }
  })
  return {
    type: 'draw',
    ...origin,
    props: {
      color,
      fill: 'none',
      dash: 'draw',
      size,
      segments: [{ type: 'free', path: b64Vecs.encodePoints(local, 2), dim: 2 }],
      isComplete: true,
      isClosed: false,
      isPen: false,
      scale: at.scale,
      scaleX: 1,
      scaleY: 1,
    },
  }
}

/** Box, arrow, ellipse: the smallest diagram there is. */
const flow: Vignette = (at, { colors }) => [
  geo(at, 'rectangle', -78, -48, 116, 68, colors[0], { richText: text('sketch') }),
  geo(at, 'ellipse', 82, 52, 112, 72, colors[1], { richText: text('ship') }),
  arrow(at, { x: -70, y: -6 }, { x: 22, y: 50 }, 26),
]

/** One dab per colour, the way one tries out a palette. */
const dabs: Vignette = (at, { colors }) =>
  colors.slice(0, 4).map((color, i, all) => {
    const y = (i - (all.length - 1) / 2) * 44
    return stroke(
      at,
      [0, 1, 2, 3, 4, 5, 6].map((step) => ({ x: -18 + step * 6, y: y + 9 - step * 3 })),
      color,
      'xl',
    )
  })

const checklist: Vignette = (at, { colors }) =>
  ['logo', 'video', 'post'].flatMap((item, i) => {
    const y = (i - 1) * 52
    return [
      geo(at, i < 2 ? 'check-box' : 'rectangle', -62, y, 34, 34, i < 2 ? colors[2 % colors.length] : 'grey', { fill: 'none', size: 's' }),
      label(at, item, -30, y - 17, 'm'),
    ]
  })

const stars: Vignette = (at, { colors }) => [
  geo(at, 'star', -34, 6, 104, 100, colors[2 % colors.length], {}, -0.12),
  geo(at, 'heart', 62, -30, 58, 52, colors[1 % colors.length], { fill: 'solid', size: 's' }, 0.16),
]

const cloud: Vignette = (at, { colors }) => [
  geo(at, 'cloud', -40, -30, 170, 104, colors[0], { richText: text('ideas') }),
  geo(at, 'diamond', 88, 58, 74, 62, colors[3 % colors.length], { size: 's' }),
  arrow(at, { x: 20, y: 28 }, { x: 52, y: 56 }, -10),
]

/** A page layout in three boxes. */
const wireframe: Vignette = (at, { colors }) => [
  geo(at, 'rectangle', 0, 0, 236, 156, 'grey', { fill: 'none', size: 's' }),
  geo(at, 'x-box', -58, -6, 84, 96, colors[0], { size: 's' }),
  geo(at, 'rectangle', 48, -32, 96, 30, colors[1 % colors.length], { size: 's' }),
  geo(at, 'rectangle', 48, 16, 96, 30, 'grey', { size: 's', fill: 'none' }),
]

const squiggle: Vignette = (at, { colors }) => {
  const points: Pt[] = []
  for (let i = 0; i <= 120; i++) {
    const a = (i / 120) * Math.PI * 7
    points.push({ x: -96 + i * 1.6 - Math.sin(a) * 16, y: -Math.cos(a) * 22 + 22 })
  }
  return [stroke(at, points, colors[1 % colors.length], 'l')]
}

const welcome: Vignette = (at, { colors }) => [
  label(at, 'welcome!', -92, -34, 'l'),
  stroke(
    at,
    Array.from({ length: 24 }, (_, i) => ({ x: -94 + i * 8, y: 30 + Math.sin(i * 0.55) * 3 })),
    colors[0],
    'l',
  ),
]

/**
 * Which tile carries what, as `column,row` from the tile the loop starts on.
 * The logo's own row stays clear: behind the camera lies the last logo, ahead
 * the blank tiles for the next ones.
 */
const PLACES: Record<string, Vignette> = {
  '-1,-1': dabs,
  '0,-1': flow,
  '1,-1': sticky((customer) => (customer ? `hello, ${customer}!` : 'hello!'), 'yellow', -0.07),
  '2,-1': stars,
  '3,-1': wireframe,
  '-1,1': checklist,
  '0,1': welcome,
  '1,1': cloud,
  '2,1': squiggle,
  '3,1': dabs,
  '-1,-2': squiggle,
  '0,-2': wireframe,
  '1,-2': sticky(() => 'ship it', 'light-blue', 0.06),
  '2,-2': checklist,
  '-1,2': stars,
  '0,2': welcome,
  '1,2': flow,
  '2,2': sticky(() => 'nice!', 'light-green', 0.05),
}

/** The shapes on every tile around the logo. Static: the same input gives the same shapes. */
export function tileShapes(context: TileContext): TLShapePartial[] {
  const shapes: TLShapePartial[] = []
  fill = context.fill
  for (const [place, vignette] of Object.entries(PLACES)) {
    const [column, row] = place.split(',').map(Number)
    if (context.skip?.(column, row)) continue
    const center = context.center(column, row)
    const k = context.scale
    const at: Placer = {
      scale: k,
      point: (x, y) => ({ x: Math.round(center.x + x * k), y: Math.round(center.y + y * k) }),
      box(cx, cy, w, h, rotation = 0) {
        // A shape turns around its top left corner; keep its centre where it was asked for.
        const cos = Math.cos(rotation)
        const sin = Math.sin(rotation)
        const hw = (w * k) / 2
        const hh = (h * k) / 2
        return {
          x: Math.round((center.x + cx * k - (hw * cos - hh * sin)) * 10) / 10,
          y: Math.round((center.y + cy * k - (hw * sin + hh * cos)) * 10) / 10,
          rotation,
        }
      },
    }
    vignette(at, context).forEach((item, i) => {
      shapes.push({ ...item, id: createShapeId(`tile-${place}-${i}`), index: orderKey(shapes.length) } as TLShapePartial)
    })
  }
  return shapes
}
