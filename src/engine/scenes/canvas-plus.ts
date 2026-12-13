import { createShapeId, type TLDefaultColorStyle, type TLShapeId, type TLShapePartial } from 'tldraw'
import { along, bowAround, clearSpace, entering, hand, leaving, moveTime, PEAK, resolveFade, span, SPEED, steady, TEMPO, travelTime, type Leg } from '../motion'
import { NAME_TAG } from '../nametag'
import { drawProps, orderKey } from '../store'
import { planStrokes } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { byShapes, canvasScene, type Grid, halves, LOGO_ID, penJob, STAGGER, RESOLVE, sketchBuild, strokeId, strokeShapes, type Act, type Build, type Half, type Job, type Site } from './canvas'
import { project, type Rect } from './canvas-plane'
import type { Box } from './together/parts'

/**
 * Canvas Plus (working title): Canvas with Together's build on the tile
 * ahead. The stage, the flight, the eraser and the caption are Canvas's
 * (`canvas.ts`); what differs is how the logo gets onto the next tile.
 *
 * A logo with a gap is made of two parts, cut at a natural boundary (a word
 * space, mark and wordmark; see `halves`). One of the team draws a part with
 * the draw tool. The other fetches the second part, a drawing as well, from
 * outside the picture, along the tiles, and sets it down beside the first.
 * Then they drag a selection over both drawings, and the real logo replaces
 * them both at once: one state for both parts until the merge.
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
const SCENERY_OPACITY = 0.6
/** The rows above and below the logo's, and the columns the picture can show while it is tilted. */
const SCENERY_ROWS = [-3, -2, -1, 1, 2, 3]
const SCENERY_COLUMNS = [-3, -2, -1, 0, 1, 2, 3, 4]

const sceneryCache = new Map<string, TLShapePartial[]>()

/**
 * Canvas Plus fills the neighbouring tiles with what other people are
 * working on, in tldraw's own shapes and colours: a cluster of sticky notes
 * with a doodle, a small diagram of boxes and arrows, a wireframe. No text,
 * no brands, no other logo; faded, so the customer's logo stays the one thing
 * to read. Canvas keeps its tiles blank, for the comparison.
 *
 * The camera travels one tile per loop, so every tile of a row carries the
 * same work, and the logo's row stays blank but for the logo.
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
  // tldraw's hand-drawn line wobbles by the shape's id, and every tile of a row has to show the same: a ruled line.
  const geo = (row: number, column: number, x: number, y: number, w: number, h: number, geo: string, color: TLDefaultColorStyle, fill: 'none' | 'semi' | 'solid', dash: 'solid' | 'dashed' = 'solid') =>
    shapes.push({ ...base(row, column, x - w / 2, y - h / 2), type: 'geo', props: { geo, w: w * u, h: h * u, color, fill, dash, size: 's' } } as TLShapePartial)
  const arrow = (row: number, column: number, a: Pt, b: Pt, bend = 0) =>
    shapes.push({ ...base(row, column, a.x, a.y), type: 'arrow', props: { start: { x: 0, y: 0 }, end: { x: (b.x - a.x) * u, y: (b.y - a.y) * u }, color: 'grey', size: 's', bend: bend * u } } as TLShapePartial)
  const line = (row: number, column: number, points: Pt[], color: TLDefaultColorStyle, closed = false) => {
    const at = points[0]
    shapes.push({
      ...base(row, column, at.x, at.y),
      type: 'draw',
      props: drawProps(points.map((p) => ({ x: (p.x - at.x) * u, y: (p.y - at.y) * u })), { color, fill: 'none', dash: 'draw', size: 's' }, closed),
    } as TLShapePartial)
  }
  /** A line of handwriting: a soft wave, `w` long. */
  const scribble = (x: number, y: number, w: number) => Array.from({ length: 17 }, (_, i) => ({ x: x + (w * i) / 16, y: y + Math.sin(i * 1.3) * 0.006 }))

  const stickies = (row: number, column: number) => {
    const size = 0.2
    const notes: [number, number, TLDefaultColorStyle][] = [
      [-0.27, -0.13, 'yellow'],
      [-0.03, -0.16, 'light-blue'],
      [0.21, -0.11, 'light-green'],
      [-0.14, 0.1, 'orange'],
    ]
    for (const [x, y, color] of notes) {
      shapes.push({ ...base(row, column, x - size / 2, y - size / 2), type: 'note', props: { color, size: 's', scale: (size * u) / 200 } } as TLShapePartial)
      line(row, column, scribble(x - size * 0.32, y - size * 0.12, size * 0.6), 'black')
      line(row, column, scribble(x - size * 0.32, y + size * 0.06, size * 0.42), 'black')
    }
    // A doodle beside them: a five-pointed star.
    const star = Array.from({ length: 10 }, (_, i) => {
      const r = i % 2 ? 0.035 : 0.08
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      return { x: 0.2 + r * Math.cos(a), y: 0.12 + r * Math.sin(a) }
    })
    line(row, column, star, 'red', true)
  }
  const diagram = (row: number, column: number) => {
    const w = 0.19
    const h = 0.12
    geo(row, column, -0.31, -0.04, w, h, 'rectangle', 'blue', 'semi')
    geo(row, column, 0, -0.04, w, h, 'ellipse', 'violet', 'semi')
    geo(row, column, 0.31, -0.04, w, h, 'diamond', 'green', 'semi')
    arrow(row, column, { x: -0.31 + w / 2 + 0.02, y: -0.04 }, { x: -w / 2 - 0.02, y: -0.04 })
    arrow(row, column, { x: w / 2 + 0.02, y: -0.04 }, { x: 0.31 - w / 2 - 0.02, y: -0.04 })
    arrow(row, column, { x: 0.31, y: -0.04 + h / 2 + 0.02 }, { x: -0.31, y: -0.04 + h / 2 + 0.02 }, -0.08)
  }
  const wireframe = (row: number, column: number) => {
    geo(row, column, 0, 0, 0.72, 0.46, 'rectangle', 'grey', 'none', 'dashed')
    geo(row, column, 0, -0.17, 0.64, 0.06, 'rectangle', 'grey', 'semi')
    geo(row, column, -0.17, 0.04, 0.26, 0.22, 'x-box', 'light-blue', 'none')
    for (const [y, w] of [
      [-0.04, 0.26],
      [0.01, 0.22],
      [0.06, 0.24],
    ])
      line(row, column, scribble(0.04, y, w), 'grey')
    geo(row, column, 0.13, 0.14, 0.14, 0.05, 'rectangle', 'blue', 'solid')
  }
  const kinds = {
    [-3]: [diagram, stickies],
    [-2]: [wireframe, diagram],
    [-1]: [stickies, wireframe],
    [1]: [diagram, stickies],
    [2]: [stickies, wireframe],
    [3]: [wireframe, diagram],
  } as Record<number, (typeof stickies)[]>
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
  // The fetched part is a drawing too, made before it was brought: both parts are in the same state until the merge.
  const fetched = planStrokes(fitted, settings, { from: 0, to: 0.5, indices: left.contours })
  const ids = (list: typeof strokes): TLShapeId[] => list.map((stroke) => strokeId(stroke.index))
  const partIds = [ids(fetched), ids(strokes)]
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
      if (s >= dragFrom) {
        const cursor = holder(s)
        const held = inHand(s) ? { ...carried, x: cursor.x - grab.x, y: cursor.y - grab.y } : s < nudgeFrom ? dropped : carried
        strokeShapes(shapes, fetched, s, sketch, { x: next.x + held.x - carried.x, y: next.y + held.y - carried.y }, count)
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
