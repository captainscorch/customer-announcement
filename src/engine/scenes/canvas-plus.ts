import { createShapeId, toRichText, type TLDefaultColorStyle, type TLShapeId, type TLShapePartial } from 'tldraw'
import { along, bowAround, clearSpace, entering, hand, leaving, moveTime, PEAK, resolveFade, span, SPEED, steady, TEMPO, travelTime, type Leg } from '../motion'
import { NAME_TAG } from '../nametag'
import { drawProps, logoImageShape, orderKey } from '../store'
import { planStrokes } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { byShapes, canvasScene, type Grid, halves, LOGO_ID, penJob, STAGGER, RESOLVE, sketchBuild, strokeId, strokeShapes, type Act, type Build, type Half, type Job, type Site } from './canvas'
import { project, type Rect } from './canvas-plane'
import { cropShape } from './together'
import type { Box } from './together/parts'

/**
 * Canvas Plus (working title): Canvas with Together's build on the tile
 * ahead. The stage, the flight, the eraser and the caption are Canvas's
 * (`canvas.ts`); what differs is how the logo gets onto the next tile.
 *
 * A logo with a gap is made of two parts, cut at a natural boundary (a word
 * space, mark and wordmark; see `halves`). One of the team draws a part with
 * the draw tool. The other fetches the second part, finished, from outside
 * the picture, along the tiles, and sets it down beside the first: the real
 * logo's piece, a crop of its image, as in Together. Then they drag a
 * selection over both, and the drawing becomes the real logo.
 *
 * A single mark is not sliced. One draws it, a little off its place; the
 * other selects the drawing and moves it home, and it resolves into the
 * image.
 *
 * The speed setting adds what it adds in Together: a calm hand sets the part
 * down and waits where the selection will start, a normal one steps aside in
 * between, a lively one sets the part down a little off and pushes it home.
 *
 * Left to Together: the part that is pasted small and pulled to size. All
 * three of the team build here: whoever stands furthest left fetches, the
 * other two draw the other part together, the one who erased among them.
 * The tile is in flight for most of the build; a fourth action would be one
 * too many to read.
 *
 * Selection outline and brush are tldraw's own, painted through the plane's
 * matrix so that they lie on the tilted page (`chrome.ts`).
 *
 * With fewer than two free pairs of hands the build is Canvas's: one pen.
 */
export const canvasPlus: Scene = canvasScene(
  'canvas-plus',
  'Canvas Plus',
  (site) => {
    if (site.hands < 2) return sketchBuild(site)
    const parts = halves(site.logo.trace)
    if (parts.length !== 2 || !parts[0].box || !parts[1].box) return singleMark(site)
    // Every action alone first, if the flight has the time for that; a calm hand on a wide logo sets out with the pen.
    // Ways too long even so: the logo is drawn, as in Canvas, not left half built when the picture settles.
    return fromParts(site, parts[0] as Part, parts[1] as Part, ALONE) ?? fromParts(site, parts[0] as Part, parts[1] as Part, 0.1) ?? sketchBuild(site)
  },
  { scenery, tallTilt: 0.62 },
)

// ─────────────────────────── The neighbours: other work in progress ───────────────────────────

/** The neighbouring tiles' work stays behind the logo: calm and faded. */
const SCENERY_OPACITY = 0.62
/** The rows above and below the logo's, and the columns the picture can show while it is tilted. */
const SCENERY_ROWS = [-3, -2, -1, 1, 2, 3]
const SCENERY_COLUMNS = [-3, -2, -1, 0, 1, 2, 3, 4]

const sceneryCache = new Map<string, TLShapePartial[]>()

type Piece = (row: number, column: number) => void

/**
 * Canvas Plus fills the neighbouring tiles with what other people are
 * working on, as it looks in tldraw: strokes of the draw tool, shapes drawn
 * by hand with a light fill, a cluster of sticky notes with a word on each,
 * a short line of handwriting in tldraw's draw font, a doodle. No brands,
 * no other logo; faded, so the customer's logo stays the one thing to read.
 * Canvas keeps its tiles blank, for the comparison.
 *
 * The camera travels one tile per loop, so every tile of a row carries the
 * same work (the seam), and the logo's row stays blank but for the logo. The
 * rows differ, and a tall tile (9:16) holds two different pieces.
 *
 * Geo shapes and arrows are not used: their hand-drawn line wobbles by the
 * shape's id, which differs from tile to tile and broke the seam. A closed
 * draw stroke wobbles by its points only, so the shapes here are strokes of
 * the draw tool, drawn a little uneven by a seeded wave. Their fill is
 * tldraw's `solid`, the light tint of the colour (tldraw's `semi` is white).
 */
function scenery(grid: Grid): TLShapePartial[] {
  const key = [grid.home.x, grid.home.y, grid.period.x, grid.period.y, grid.tile.w, grid.tile.h].join()
  const hit = sceneryCache.get(key)
  if (hit) return hit
  const u = Math.min(grid.tile.w, grid.tile.h)
  const shapes: TLShapePartial[] = []
  let n = 0
  // A tall tile (9:16) holds two pieces of work, one above the other; any other tile one, in its middle.
  const slots = grid.tile.h > grid.tile.w * 1.3 ? [-grid.tile.h / 4, grid.tile.h / 4] : [0]
  let slot = 0
  const base = (row: number, column: number, x: number, y: number) => ({
    id: createShapeId(`scenery-${row}-${column}-${n}`),
    x: grid.home.x + column * grid.period.x + x * u,
    y: grid.home.y + row * grid.period.y + slots[slot] + y * u,
    opacity: SCENERY_OPACITY,
    index: orderKey(100 + n++),
  })
  /** One finished stroke of the draw tool, through points in tile units. */
  const pen = (row: number, column: number, points: Pt[], color: TLDefaultColorStyle, options: { closed?: boolean; fill?: 'none' | 'solid'; size?: 's' | 'm' | 'l' } = {}) => {
    const at = points[0]
    const props = drawProps(
      points.map((p) => ({ x: (p.x - at.x) * u, y: (p.y - at.y) * u })),
      { color, fill: options.fill ?? 'none', dash: 'draw', size: options.size ?? 'l' },
      !!options.closed,
    )
    // Finished, as a stroke the pen has lifted from: an open one too.
    shapes.push({ ...base(row, column, at.x, at.y), type: 'draw', props: { ...props, isComplete: true } } as TLShapePartial)
  }
  /** A sticky note with a word on it, `size` wide. */
  const note = (row: number, column: number, x: number, y: number, color: TLDefaultColorStyle, label: string, size = 0.18) =>
    shapes.push({
      ...base(row, column, x - size / 2, y - size / 2),
      type: 'note',
      props: { color, labelColor: 'black', size: 'xl', font: 'draw', align: 'middle', verticalAlign: 'middle', richText: toRichText(label), scale: (size * u) / 200 },
    } as TLShapePartial)
  /** A line of text in tldraw's draw font, its first letter at x. `height` is the line's in tile units. */
  const text = (row: number, column: number, x: number, y: number, label: string, color: TLDefaultColorStyle = 'black', height = 0.05) =>
    shapes.push({
      ...base(row, column, x, y - height / 2),
      type: 'text',
      props: { color, size: 'm', font: 'draw', textAlign: 'start', autoSize: true, scale: (height * u) / 32, richText: toRichText(label) },
    } as TLShapePartial)

  // ── Hand-drawn outlines: a little uneven, the same on every tile ──
  /** A wave that closes on itself: the hand's unevenness along an outline. */
  const wobble = (t: number, seed: number, amount: number) => amount * (Math.sin(t * Math.PI * 2 * 2 + seed) * 0.6 + Math.sin(t * Math.PI * 2 * 3 + seed * 1.7) * 0.4)
  const box = (cx: number, cy: number, w: number, h: number, seed: number): Pt[] => {
    const r = Math.min(w, h) * 0.12
    const corners: Pt[] = []
    const steps = 6
    const quarter = (ox: number, oy: number, from: number) => {
      for (let i = 0; i <= steps; i++) {
        const a = from + (i / steps) * (Math.PI / 2)
        corners.push({ x: ox + r * Math.cos(a), y: oy + r * Math.sin(a) })
      }
    }
    quarter(cx + w / 2 - r, cy - h / 2 + r, -Math.PI / 2)
    quarter(cx + w / 2 - r, cy + h / 2 - r, 0)
    quarter(cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2)
    quarter(cx - w / 2 + r, cy - h / 2 + r, Math.PI)
    return roughen(dense(corners, 0.012), cx, cy, seed, 0.006)
  }
  const oval = (cx: number, cy: number, w: number, h: number, seed: number): Pt[] =>
    roughen(
      Array.from({ length: 48 }, (_, i) => ({ x: cx + (w / 2) * Math.cos((i / 48) * Math.PI * 2), y: cy + (h / 2) * Math.sin((i / 48) * Math.PI * 2) })),
      cx,
      cy,
      seed,
      0.006,
    )
  const diamond = (cx: number, cy: number, w: number, h: number, seed: number): Pt[] =>
    roughen(dense([{ x: cx, y: cy - h / 2 }, { x: cx + w / 2, y: cy }, { x: cx, y: cy + h / 2 }, { x: cx - w / 2, y: cy }, { x: cx, y: cy - h / 2 }], 0.012).slice(0, -1), cx, cy, seed, 0.005)
  /** Pushes every point of a closed outline in or out from its middle by the wave. */
  function roughen(points: Pt[], cx: number, cy: number, seed: number, amount: number): Pt[] {
    return points.map((p, i) => {
      const d = Math.hypot(p.x - cx, p.y - cy) || 1
      const k = wobble(i / points.length, seed, amount) / d
      return { x: p.x + (p.x - cx) * k, y: p.y + (p.y - cy) * k }
    })
  }
  function dense(points: Pt[], step: number): Pt[] {
    const out: Pt[] = [points[0]]
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      const k = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step))
      for (let j = 1; j <= k; j++) out.push({ x: a.x + ((b.x - a.x) * j) / k, y: a.y + ((b.y - a.y) * j) / k })
    }
    return out
  }
  /** A hand-drawn arrow from a to b, bowed by `bow`: the shaft, then the head in one stroke. */
  const arrow = (row: number, column: number, a: Pt, b: Pt, color: TLDefaultColorStyle = 'grey', bow = 0.03) => {
    const nx = -(b.y - a.y)
    const ny = b.x - a.x
    const l = Math.hypot(nx, ny) || 1
    const shaft = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16
      const b4 = 4 * t * (1 - t) * bow
      return { x: a.x + (b.x - a.x) * t + (nx / l) * b4, y: a.y + (b.y - a.y) * t + (ny / l) * b4 }
    })
    pen(row, column, shaft, color, { size: 'm' })
    const end = shaft[16]
    const before = shaft[14]
    const angle = Math.atan2(end.y - before.y, end.x - before.x)
    const head = Math.min(0.026, Math.hypot(b.x - a.x, b.y - a.y) * 0.3)
    pen(
      row,
      column,
      [
        { x: end.x - head * Math.cos(angle - 0.45), y: end.y - head * Math.sin(angle - 0.45) },
        end,
        { x: end.x - head * Math.cos(angle + 0.45), y: end.y - head * Math.sin(angle + 0.45) },
      ],
      color,
      { size: 'm' },
    )
  }
  /** A line of quick handwriting nobody is meant to read: a soft wave, `w` long. */
  const scribble = (x: number, y: number, w: number, seed = 0): Pt[] => {
    const count = Math.max(9, Math.round(w / 0.012))
    return Array.from({ length: count }, (_, i) => ({ x: x + (w * i) / (count - 1), y: y + Math.sin(i * 1.3 + seed) * 0.006 }))
  }
  const star = (cx: number, cy: number, r: number): Pt[] =>
    dense(Array.from({ length: 10 }, (_, i) => {
      const radius = i % 2 ? r * 0.45 : r
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) }
    }), 0.01)
  const heart = (cx: number, cy: number, r: number): Pt[] =>
    Array.from({ length: 40 }, (_, i) => {
      const t = (i / 40) * Math.PI * 2
      return { x: cx + (r * 16 * Math.sin(t) ** 3) / 17, y: cy - (r * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))) / 17 }
    })

  // ── The pieces of work, each about 0.8 by 0.6 tile units around the slot's middle ──
  /** A cluster of sticky notes, mostly yellow, a word on each, with a star drawn beside them. */
  const stickies: Piece = (row, column) => {
    text(row, column, -0.36, -0.27, 'ideas', 'black', 0.055)
    pen(row, column, scribble(-0.36, -0.235, 0.14, 2), 'black', { size: 'm' })
    note(row, column, -0.24, -0.08, 'yellow', 'login')
    note(row, column, -0.04, -0.11, 'yellow', 'dark?')
    note(row, column, 0.17, -0.07, 'light-green', 'ship it!')
    note(row, column, -0.15, 0.13, 'yellow', 'v2')
    note(row, column, 0.06, 0.12, 'orange', 'ask Lu')
    pen(row, column, star(0.3, 0.14, 0.055), 'red', { closed: true, fill: 'solid' })
  }
  /** A flow drawn by hand: three shapes with a semi fill and arrows between them, and its title. */
  const flow: Piece = (row, column) => {
    text(row, column, -0.38, -0.22, 'signup flow', 'black', 0.05)
    pen(row, column, box(-0.27, 0, 0.18, 0.12, 1), 'blue', { closed: true, fill: 'solid' })
    pen(row, column, oval(0, 0, 0.18, 0.13, 2), 'violet', { closed: true, fill: 'solid' })
    pen(row, column, diamond(0.27, 0, 0.17, 0.15, 3), 'green', { closed: true, fill: 'solid' })
    arrow(row, column, { x: -0.17, y: -0.005 }, { x: -0.1, y: -0.005 })
    arrow(row, column, { x: 0.1, y: 0.004 }, { x: 0.17, y: 0.004 })
    arrow(row, column, { x: 0.27, y: 0.09 }, { x: -0.25, y: 0.08 }, 'grey', -0.08)
    text(row, column, -0.07, 0.2, 'retry', 'grey', 0.035)
  }
  /** A screen sketched by hand: its frame, a header, an image, lines of text, a button, and a note to it. */
  const wireframe: Piece = (row, column) => {
    pen(row, column, box(-0.08, 0, 0.42, 0.46, 4), 'grey', { closed: true, fill: 'solid' })
    pen(row, column, box(-0.08, -0.17, 0.36, 0.06, 5), 'light-blue', { closed: true, fill: 'solid' })
    const image = box(-0.18, 0.01, 0.15, 0.17, 6)
    pen(row, column, image, 'grey', { closed: true })
    pen(row, column, [{ x: -0.245, y: -0.065 }, { x: -0.115, y: 0.085 }], 'grey', { size: 'm' })
    pen(row, column, [{ x: -0.115, y: -0.065 }, { x: -0.245, y: 0.085 }], 'grey', { size: 'm' })
    pen(row, column, scribble(-0.07, -0.05, 0.16, 1), 'grey', { size: 'm' })
    pen(row, column, scribble(-0.07, -0.005, 0.13, 3), 'grey', { size: 'm' })
    pen(row, column, scribble(-0.07, 0.04, 0.15, 5), 'grey', { size: 'm' })
    pen(row, column, box(0.0, 0.16, 0.14, 0.05, 7), 'blue', { closed: true, fill: 'solid' })
    arrow(row, column, { x: 0.27, y: 0.13 }, { x: 0.1, y: 0.16 }, 'red', 0.03)
    text(row, column, 0.2, 0.08, 'bigger?', 'red', 0.045)
  }
  /** A board of doodles: a heart, a sun, a cloud, and a word with a line under it. */
  const doodles: Piece = (row, column) => {
    text(row, column, -0.34, -0.2, 'moodboard', 'black', 0.06)
    pen(row, column, scribble(-0.34, -0.16, 0.28, 4), 'orange', { size: 'm' })
    pen(row, column, heart(-0.22, 0.08, 0.08), 'red', { closed: true, fill: 'solid' })
    pen(row, column, oval(0.03, 0.06, 0.1, 0.1, 8), 'yellow', { closed: true, fill: 'solid' })
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      pen(row, column, [{ x: 0.03 + 0.07 * Math.cos(a), y: 0.06 + 0.07 * Math.sin(a) }, { x: 0.03 + 0.1 * Math.cos(a), y: 0.06 + 0.1 * Math.sin(a) }], 'yellow', { size: 'm' })
    }
    const cloud = [0, 1, 2, 3, 4].flatMap((k) => {
      const cx = 0.22 + [-0.06, -0.02, 0.03, 0.07, 0.01][k]
      const cy = 0.12 + [0.01, -0.03, -0.035, 0.005, 0.03][k]
      const r = [0.035, 0.04, 0.035, 0.03, 0.04][k]
      const from = [Math.PI * 0.6, Math.PI * 1.0, Math.PI * 1.2, Math.PI * 1.5, Math.PI * -0.1][k]
      return Array.from({ length: 9 }, (_, i) => ({ x: cx + r * Math.cos(from + (i / 8) * Math.PI), y: cy + r * Math.sin(from + (i / 8) * Math.PI) }))
    })
    pen(row, column, cloud, 'light-blue', { closed: true, fill: 'solid' })
  }
  /** A list being ticked off, with a yellow note beside it. */
  const checklist: Piece = (row, column) => {
    text(row, column, -0.32, -0.22, 'launch', 'black', 0.055)
    for (let i = 0; i < 3; i++) {
      const y = -0.1 + i * 0.09
      pen(row, column, box(-0.29, y, 0.045, 0.045, 10 + i), 'black', { closed: true, size: 'm' })
      pen(row, column, scribble(-0.24, y, [0.2, 0.15, 0.18][i], i), 'grey', { size: 'm' })
      if (i < 2) pen(row, column, [{ x: -0.31, y: y - 0.002 }, { x: -0.293, y: y + 0.018 }, { x: -0.26, y: y - 0.035 }], 'green')
    }
    note(row, column, 0.2, -0.05, 'yellow', 'Friday!', 0.16)
    pen(row, column, oval(0.2, -0.05, 0.22, 0.22, 9), 'red', { size: 'm' })
  }
  const kinds: Record<number, Piece[]> = {
    [-3]: [flow, doodles],
    [-2]: [checklist, stickies],
    [-1]: [stickies, wireframe],
    [1]: [flow, doodles],
    [2]: [wireframe, checklist],
    [3]: [doodles, stickies],
  }
  for (const row of SCENERY_ROWS)
    for (const column of SCENERY_COLUMNS)
      for (slot = 0; slot < slots.length; slot++) kinds[row][slot](row, column)
  sceneryCache.set(key, shapes)
  return shapes
}

type Part = Half & { box: Box }

/** Every action has this long alone before the next one starts. */
const ALONE = 0.4
/** After the merge whoever finished keeps the logo selected for a moment, then steps aside. */
const SETTLE = 0.3
/** A part set down off its place: this far, in CSS pixels, and the seconds it takes to push it home. */
const NUDGE = { x: 18, y: 12, time: 0.35 }
/** A hand on the plane keeps this share of its speed once the camera only glides: the glide is a few pixels a frame. */
const GLIDING = 0.9
/** The click on a drawing stands this long before it is moved, so the selection is seen. */
const SELECT_HOLD = 0.25

/** What a hand does at this speed setting besides the action itself. */
const MANNER = { calm: { aside: false, nudge: false }, normal: { aside: true, nudge: false }, lively: { aside: false, nudge: true } }

/** The fetched piece of the logo: above the strokes, below the real logo. */
const FETCHED_ID = createShapeId('canvas-plus-fetched')
const FETCHED_LAYER = 19000

/** Whoever fetched stands still at most this long before the selection; the fetch is later where it would be longer. */
const STAND = 0.8

/**
 * Two parts: the right one is drawn, by two pens where there are three pairs of hands, the left one is fetched and set
 * down, a selection over both makes them one.
 */
function fromParts(site: Site, left: Part, right: Part, alone: number, delay = 0): Build | null {
  const { settings, plan, next, fitted, stage, view } = site
  const manner = MANNER[settings.speed]
  // Hands on a plane that only glides on under them by now: they keep most of their speed.
  const limit = plan.limit * GLIDING
  const dragLimit = SPEED.cap * 0.97 * TEMPO[settings.speed].haste * GLIDING
  const go = (a: Pt, b: Pt, min?: number) => travelTime(a, b, min, limit)
  const boxOf = (part: Part): Rect => ({ x: next.x + part.box.x * next.w, y: next.y + part.box.y * next.h, w: part.box.w * next.w, h: part.box.h * next.h })
  const carried = boxOf(left)
  const drawn = boxOf(right)

  // ── The fetched part: from outside the picture, along the tiles, held by the cursor ──
  const dragFrom = plan.drawFrom + alone + delay
  const grab = { x: carried.w * 0.6, y: carried.h * 0.55 }
  // How far along the plane the part is out of the picture when it is picked up, and with it the cursor and its name tag.
  const seenAt = view(dragFrom)
  const tag = NAME_TAG.left + NAME_TAG.maxWidth
  const out = (by: Pt) => {
    const corners = [0, 1, 2, 3].map((i) => project(seenAt, { x: carried.x + by.x + (i % 2) * carried.w, y: carried.y + by.y + (i >> 1) * carried.h }))
    const cursor = project(seenAt, { x: carried.x + by.x + grab.x, y: carried.y + by.y + grab.y })
    const off = (xs: number[], ys: number[], right = 0) =>
      Math.max(...xs) + right < stage.x - 8 || Math.min(...xs) > stage.x + stage.w + 8 || Math.max(...ys) < stage.y - 8 || Math.min(...ys) > stage.y + stage.h + 8
    return off(corners.map((p) => p.x), corners.map((p) => p.y)) && off([cursor.x], [cursor.y, cursor.y + NAME_TAG.top + NAME_TAG.height], tag)
  }
  // Back along the row of tiles, or down or up a column: whichever way out of the picture is the shortest.
  const far = [
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ]
    .map((way) => {
      let away = 0
      while (away < 6000 && !out({ x: way.x * away, y: way.y * away })) away += 16
      return { x: way.x * away, y: way.y * away, away }
    })
    .sort((a, b) => a.away - b.away)[0]
  // Set down where it belongs, or a little short of it and too high, to be pushed home later.
  const short = { ...carried, x: carried.x - NUDGE.x, y: carried.y - NUDGE.y }
  const pickUp = { x: carried.x + far.x + grab.x, y: carried.y + far.y + grab.y }
  const home = { x: carried.x + grab.x, y: carried.y + grab.y }
  const dragTo = dragFrom + Math.max(0.75, moveTime(Math.hypot(project(seenAt, home).x - project(seenAt, pickUp).x, project(seenAt, home).y - project(seenAt, pickUp).y), 0, dragLimit, PEAK.entering))

  // ── The selection over both parts: from the bottom right corner up to the top left one ──
  // It ends on the side whoever drags it has their place on, so the way back there is short.
  const brushFrom = { x: next.x + next.w + 16, y: next.y + next.h + 14 }
  const brushTo = { x: next.x - 18, y: next.y - 18 }
  const brushTime = travelTime(brushFrom, brushTo, 0.4, dragLimit, PEAK.steady)
  // The logo is one image at the end of the drawing time, if the moves before allow.
  const planned = plan.drawTo + 0.15 - 0.03 - brushTime
  const centre = { x: next.x + next.w / 2, y: next.y + next.h / 2 }
  // Aside: below the logo's left end, clear of it.
  const aside = { x: next.x - 20, y: next.y + next.h + clearSpace(next) + 10 }

  // ── What whoever fetched does between setting the part down and the selection ──
  const between = (steps: { aside: boolean; nudge: boolean }) => {
    const setDown = steps.nudge ? { x: short.x + grab.x, y: short.y + grab.y } : home
    const legs: Leg[] = [{ from: dragFrom, to: dragTo, a: pickUp, b: setDown, pace: entering, bow: 0 }]
    let at = setDown
    let free = dragTo + 0.1
    let nudgeFrom = dragTo
    let nudgeTo = dragTo
    if (steps.aside) {
      legs.push({ from: free, to: free + go(at, aside), a: at, b: aside })
      free += go(at, aside) + 0.3
      at = aside
    }
    if (steps.nudge) {
      // A look at it, then the push.
      nudgeFrom = free + 0.35
      nudgeTo = nudgeFrom + NUDGE.time
      legs.push({ from: nudgeFrom, to: nudgeTo, a: setDown, b: home, bow: 0 })
      at = home
      free = nudgeTo + 0.15
    }
    return { legs, at, free, nudgeFrom, nudgeTo, toBrush: go(at, brushFrom), steps }
  }
  // The round with all of the speed setting's manners, or with as many of them as the flight has time for.
  const fits = (round: ReturnType<typeof between>) => round.free + round.toBrush + 0.05 <= Math.max(planned, plan.travel.to - 0.3 - brushTime)
  const round = [between(manner), between({ aside: false, nudge: manner.nudge }), between({ aside: false, nudge: false })].find(fits)
  if (!round) return null
  const { legs, nudgeFrom, nudgeTo } = round
  const dropped = round.steps.nudge ? short : carried
  const brushStart = Math.max(planned, round.free + round.toBrush + 0.05)
  // Nobody stands by for long: the fetch comes later, so the part is set down shortly before the selection.
  const standing = brushStart - round.free - round.toBrush
  if (delay === 0 && standing > STAND + 0.1) {
    const later = fromParts(site, left, right, alone, standing - STAND)
    if (later) return later
  }
  const brushEnd = brushStart + brushTime
  const merge = brushEnd + 0.03
  // Over to where the selection starts, around the logo: at once for a calm hand, which waits there; just in time for the others.
  const toCorner = settings.speed === 'calm' ? round.free : Math.max(round.free, brushStart - 0.15 - round.toBrush)
  legs.push(
    { from: toCorner, to: toCorner + round.toBrush, a: round.at, b: brushFrom, bow: bowAround(round.at, brushFrom, centre) },
    { from: brushStart, to: brushEnd, a: brushFrom, b: brushTo, pace: steady, bow: 0 },
  )
  const holder = (s: number) => along(legs, s)
  const inHand = (s: number) => (s >= dragFrom && s < dragTo) || (s >= nudgeFrom && s < nudgeTo && nudgeTo > dragTo)

  // ── The drawn part: strokes, done as the selection starts, so the pens are not left standing ──
  const penTo = brushStart - 0.05
  // With three pairs of hands, two pens share the drawn part, shape by shape; the second sets on a moment later.
  const pens = site.hands === 3 ? byShapes(site.logo.trace, right.contours) : [right.contours]
  const penPlans = pens.map((indices, k) => {
    const from = plan.drawFrom + k * STAGGER
    return { from, strokes: planStrokes(fitted, settings, { from, to: penTo - k * 0.12, indices }) }
  })
  const strokes = penPlans.flatMap((pen) => pen.strokes)
  // The fetched part is finished: the real logo's piece, a crop of its image, as Together's fetched parts are.
  const ids = (list: typeof strokes): TLShapeId[] => list.map((stroke) => strokeId(stroke.index))
  const partIds = [[FETCHED_ID], ids(strokes)]
  // The real logo replaces both drawings at once, from the merge on.
  const fadeAt = (s: number) => resolveFade(span(s, merge, merge + RESOLVE))

  const fetcher: Job = {
    from: dragFrom,
    to: merge + SETTLE,
    at: holder,
    late: true,
    pace: leaving,
    act(s): Act | null {
      if (s >= merge) return { selected: [LOGO_ID] }
      if (s >= brushStart) {
        const to = holder(s)
        const brush = { x: to.x, y: to.y, w: Math.max(1, brushFrom.x - to.x), h: Math.max(1, brushFrom.y - to.y) }
        // tldraw's brush takes every shape it touches.
        const touched = [carried, drawn].flatMap((box, index) => (box.x + box.w > brush.x && box.y + box.h > brush.y ? partIds[index] : []))
        return { selected: touched, brush }
      }
      return inHand(s) || (s >= nudgeFrom - 0.06 && s < nudgeTo && nudgeTo > dragTo) ? { selected: partIds[0] } : null
    },
  }

  return {
    shapes(s) {
      const shapes: TLShapePartial[] = []
      const sketch = s >= merge ? fadeAt(s).sketch : 1
      const count = fitted.contours.length
      strokeShapes(shapes, strokes, s, sketch, next, count)
      // Under the real logo, which covers it exactly once it is whole.
      if (s >= dragFrom && !(s >= merge && fadeAt(s).logo >= 0.99)) {
        const cursor = holder(s)
        const held = inHand(s) ? { ...carried, x: cursor.x - grab.x, y: cursor.y - grab.y } : s < nudgeFrom ? dropped : carried
        const image = logoImageShape(site.editor, site.logo, next, 1, orderKey(FETCHED_LAYER))
        shapes.push(cropShape(image, FETCHED_ID, held, left.box, 1, orderKey(FETCHED_LAYER)))
      }
      return shapes
    },
    logo: (s) => (s >= merge ? fadeAt(s).logo : 0),
    whole: merge + RESOLVE * 0.7,
    // Whoever stands furthest left fetches the left part; the others draw.
    jobs: [fetcher, ...penPlans.map((pen, k) => penJob(pen.strokes, () => next, pen.from, penTo - k * 0.12))],
  }
}

/** A single mark: one draws it a little off its place, the other selects the drawing and moves it home. */
function singleMark(site: Site): Build {
  const { settings, plan, next, fitted } = site
  const count = fitted.contours.length
  const within = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
  const off = { x: -within(next.w * 0.1, 24, 70), y: -within(next.h * 0.14, 16, 48) }
  const dragLimit = SPEED.cap * 0.97 * TEMPO[settings.speed].haste * GLIDING

  // The drawing is home when the drawing time ends, and resolves from then on, as in Canvas.
  const moveTo = plan.drawTo - 0.15
  const moveFrom = moveTo - Math.max(0.5, moveTime(Math.hypot(off.x, off.y), 0.5, dragLimit))
  const click = moveFrom - SELECT_HOLD
  const penTo = click - 0.35
  // With three pairs of hands, two pens share the mark, shape by shape, where it has more than one.
  const pens = site.hands === 3 ? byShapes(site.logo.trace, fitted.contours.map((_, index) => index)) : [fitted.contours.map((_, index) => index)]
  const penPlans = pens.map((indices, k) => {
    const from = plan.drawFrom + k * STAGGER
    return { from, strokes: planStrokes(fitted, settings, { from, to: penTo - k * 0.12, indices }) }
  })
  const strokes = penPlans.flatMap((pen) => pen.strokes)

  const origin = (s: number): Pt => {
    const left = 1 - hand(span(s, moveFrom, moveTo))
    return { x: next.x + off.x * left, y: next.y + off.y * left }
  }
  // Taken by its outline, where a click hits a shape whatever its fill is.
  const handle = fitted.contours[0]?.points[0] ?? { x: 0, y: 0 }
  const ids: TLShapeId[] = strokes.map((stroke) => strokeId(stroke.index))
  const fadeAt = (s: number) => resolveFade(span(s, plan.drawTo, plan.drawTo + RESOLVE))

  const mover: Job = {
    from: click,
    to: moveTo + 0.2,
    at(s) {
      const o = origin(s)
      return { x: o.x + handle.x, y: o.y + handle.y }
    },
    late: true,
    act: (s) => (s < moveTo + 0.12 ? { selected: ids } : null),
  }

  return {
    shapes(s) {
      const shapes: TLShapePartial[] = []
      strokeShapes(shapes, strokes, s, fadeAt(s).sketch, origin(s), count)
      return shapes
    },
    logo: (s) => (s >= plan.drawTo ? fadeAt(s).logo : 0),
    whole: plan.drawTo + RESOLVE * 0.7,
    jobs: [mover, ...penPlans.map((pen, k) => penJob(pen.strokes, origin, pen.from, penTo - k * 0.12))],
  }
}
