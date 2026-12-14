import { createShapeId, type TLShapeId, type TLShapePartial } from 'tldraw'
import { along, bowAround, clearSpace, entering, hand, leaving, moveTime, PEAK, resolveFade, span, SPEED, steady, TEMPO, travelTime, type Leg } from '../motion'
import { logoImageShape, orderKey } from '../store'
import { PEN_LIMIT, planStrokes } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { byShapes, canvasScene, halves, LOGO_ID, penJob, STAGGER, RESOLVE, sketchBuild, strokeId, strokeShapes, type Act, type Build, type Half, type Job, type Site } from './canvas'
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
 * the draw tool. The other fetches the second part, finished, from where it
 * lies ready on the tile above (the real logo's piece, a crop of its image,
 * as in Together), straight across the gap between the two tiles, over
 * nothing else, and sets it down beside the first. Then they drag a
 * selection over both, and the drawing becomes the real logo. The
 * neighbouring tiles hold nothing but the parts that lie ready.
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
  // The neighbouring tiles hold only the parts that lie ready to be fetched.
  (site) => buildOf(site),
  { tallTilt: 0.62 },
)

function buildOf(site: Site): Build & { fetchedFrom?: 1 | -1 } {
  if (site.hands < 2) return sketchBuild(site)
  const parts = halves(site.logo.trace)
  if (parts.length !== 2 || !parts[0].box || !parts[1].box) return singleMark(site)
  // Every action alone first, if the flight has the time for that; a calm hand on a wide logo sets out with the pen.
  // Ways too long even so: the logo is drawn, as in Canvas, not left half built when the picture settles.
  return fromParts(site, parts[0] as Part, parts[1] as Part, ALONE) ?? fromParts(site, parts[0] as Part, parts[1] as Part, 0.1) ?? sketchBuild(site)
}

/** The columns of tiles the picture can show while it is tilted, counted from the tile the loop starts on. */
const COLUMNS = [-3, -2, -1, 0, 1, 2, 3, 4]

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
function fromParts(site: Site, left: Part, right: Part, alone: number, delay = 0): (Build & { fetchedFrom: 1 | -1 }) | null {
  const { settings, plan, next, fitted, view } = site
  const manner = MANNER[settings.speed]
  // Hands on a plane that only glides on under them by now: they keep most of their speed.
  const limit = plan.limit * GLIDING
  const dragLimit = SPEED.cap * 0.97 * TEMPO[settings.speed].haste * GLIDING
  const go = (a: Pt, b: Pt, min?: number) => travelTime(a, b, min, limit)
  const boxOf = (part: Part): Rect => ({ x: next.x + part.box.x * next.w, y: next.y + part.box.y * next.h, w: part.box.w * next.w, h: part.box.h * next.h })
  const carried = boxOf(left)
  const drawn = boxOf(right)

  // ── The fetched part: it lies finished on the tile above or below the one ahead, in its own place there, and is
  // dragged straight across the gap between the two tiles, over nothing else ──
  const dragFrom = plan.drawFrom + alone + delay
  const grab = { x: carried.w * 0.6, y: carried.h * 0.55 }
  const seenAt = view(dragFrom)
  const home = { x: carried.x + grab.x, y: carried.y + grab.y }
  // From the tile above: every tile has its toolbar at the bottom, and a part carried up from below would pass over it.
  const side = -1 as const
  // Near the lower edge of the tile above, its own x: in sight while the camera travels, and a short way down to the logo.
  const { grid } = site
  const aboveBottom = grid.home.y + side * grid.period.y + grid.tile.h / 2
  const lying = { ...carried, y: aboveBottom - Math.min(grid.tile.w, grid.tile.h) * 0.1 - carried.h }
  // Set down where it belongs, or a little short of it and too high, to be pushed home later.
  const short = { ...carried, x: carried.x - NUDGE.x, y: carried.y - NUDGE.y }
  const pickUp = { x: lying.x + grab.x, y: lying.y + grab.y }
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
  const windows = pens.map((indices, k) => {
    const from = plan.drawFrom + k * STAGGER
    const to = penTo - k * 0.12
    return { indices, from, to, limit: penLimit(site, from, to) }
  })
  // A mark too long to be drawn by then, the pen at its limit all the way, is drawn in its place, as in Canvas: the
  // select and move would leave the pen too little time.
  const length = (indices: number[]) => indices.reduce((sum, index) => sum + fitted.contours[index].length, 0)
  if (windows.some((pen) => length(pen.indices) / pen.limit > pen.to - pen.from)) return null
  const penPlans = windows.map(({ indices, from, to, limit }) => ({ from, strokes: planStrokes(fitted, settings, { from, to, indices, limit }) }))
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
      // Under the real logo, which covers it exactly once it is whole. Before it is picked up it lies ready on its tile.
      if (!(s >= merge && fadeAt(s).logo >= 0.99)) {
        const cursor = holder(s)
        const held = s < dragFrom ? lying : inHand(s) ? { ...carried, x: cursor.x - grab.x, y: cursor.y - grab.y } : s < nudgeFrom ? dropped : carried
        const image = logoImageShape(site.editor, site.logo, next, 1, orderKey(FETCHED_LAYER))
        shapes.push(cropShape(image, FETCHED_ID, held, left.box, 1, orderKey(FETCHED_LAYER)))
      }
      return shapes
    },
    // The same part lies ready on every tile further along that row, for the loops to come: the camera travels one tile
    // per loop, so at the seam the tile after next shows what the next one showed at the start.
    neighbours: COLUMNS.filter((column) => column >= 2).map((column) => {
      const image = logoImageShape(site.editor, site.logo, next, 1, orderKey(FETCHED_LAYER))
      return cropShape(image, createShapeId(`canvas-plus-ready-${column}`), { ...lying, x: lying.x + (column - 1) * site.grid.period.x }, left.box, 1, orderKey(FETCHED_LAYER))
    }),
    fetchedFrom: side,
    logo: (s) => (s >= merge ? fadeAt(s).logo : 0),
    whole: merge + RESOLVE * 0.7,
    // Whoever stands furthest left fetches the left part; the others draw.
    jobs: [fetcher, ...penPlans.map((pen, k) => penJob(pen.strokes, () => next, pen.from, penTo - k * 0.12))],
  }
}

/**
 * The pen's limit on the page while it draws on the tile ahead. The picture shows the page through the view: zoomed in
 * (a 9:16 picture zooms in on a tall or compact logo), the pen's speed in the picture is its speed on the page times
 * the zoom, and while the camera still glides the page's own motion adds to it. Both are taken from the limit, so the
 * pen stays under the cap in the picture.
 */
function penLimit(site: Site, from: number, to: number): number {
  let zoom = 1
  let glide = 0
  const step = 1 / 30
  let before = project(site.view(from), site.next)
  for (let q = from; q <= to; q += step) {
    const m = site.view(q)
    zoom = Math.max(zoom, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))
    const at = project(m, site.next)
    glide = Math.max(glide, Math.hypot(at.x - before.x, at.y - before.y) / step)
    before = at
  }
  return Math.max(PEN_LIMIT * 0.5, Math.min(PEN_LIMIT, SPEED.cap * 0.97 - glide)) / zoom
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
  const windows = pens.map((indices, k) => {
    const from = plan.drawFrom + k * STAGGER
    const to = penTo - k * 0.12
    return { indices, from, to, limit: penLimit(site, from, to) }
  })
  // A mark too long to be drawn by then, the pen at its limit all the way, is drawn in its place, as in Canvas: the
  // select and move would leave the pen too little time.
  const length = (indices: number[]) => indices.reduce((sum, index) => sum + fitted.contours[index].length, 0)
  if (windows.some((pen) => length(pen.indices) / pen.limit > pen.to - pen.from)) return sketchBuild(site)
  const penPlans = windows.map(({ indices, from, to, limit }) => ({ from, strokes: planStrokes(fitted, settings, { from, to, indices, limit }) }))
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
