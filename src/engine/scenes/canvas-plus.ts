import type { TLShapeId, TLShapePartial } from 'tldraw'
import { createShapeId } from 'tldraw'
import { along, bowAround, clearSpace, entering, hand, leaving, moveTime, PEAK, resolveFade, span, SPEED, steady, TEMPO, travelTime, type Leg } from '../motion'
import { NAME_TAG } from '../nametag'
import { logoImageShape, orderKey } from '../store'
import { planStrokes } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { canvasScene, halves, LOGO_ID, PART_LAYER, penJob, RESOLVE, sketchBuild, strokeId, strokeShapes, type Act, type Build, type Half, type Job, type Site } from './canvas'
import { project, type Rect } from './canvas-plane'
import { cropShape } from './together'
import type { Box } from './together/parts'

/**
 * Canvas Plus (working title): Canvas with Together's build on the tile
 * ahead. The stage, the flight, the eraser and the guest are Canvas's
 * (`canvas.ts`); what differs is how the logo gets onto the next tile.
 *
 * A logo with a gap is made of two parts, as in Together. One of the team
 * draws a part with the draw tool, and it resolves into its crisp crop. The
 * other fetches the second part from outside the picture, along the tiles,
 * and sets it down beside the first. Then they drag a selection over
 * both, which makes one image of them: tldraw's Group, as in Together.
 *
 * A single mark is not sliced. One draws it, a little off its place; the
 * other selects the drawing and moves it home, and it resolves into the
 * image.
 *
 * The speed setting adds what it adds in Together: a calm hand sets the part
 * down and waits where the selection will start, a normal one steps aside in
 * between, a lively one sets the part down a little off and pushes it home.
 *
 * Left to Together: the part that is pasted small and pulled to size. Two of
 * the team build here, the third has erased, and the tile is in flight for
 * most of the build; a third action would be one too many to read.
 *
 * Selection outline and brush are tldraw's own, painted through the plane's
 * matrix so that they lie on the tilted page (`chrome.ts`).
 *
 * With fewer than two free pairs of hands the build is Canvas's: one pen.
 */
export const canvasPlus: Scene = canvasScene('canvas-plus', 'Canvas Plus', (site) => {
  if (site.hands < 2) return sketchBuild(site)
  const parts = halves(site.logo.trace)
  if (parts.length !== 2 || !parts[0].box || !parts[1].box) return singleMark(site)
  // Every action alone first, if the flight has the time for that; a calm hand on a wide logo sets out with the pen. Ways
  // too long even so: the logo is drawn, as in Canvas, not left half built when the picture settles.
  return fromParts(site, parts[0] as Part, parts[1] as Part, ALONE) ?? fromParts(site, parts[0] as Part, parts[1] as Part, 0.1) ?? sketchBuild(site)
})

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

const partId = (index: number) => createShapeId(`canvas-part-${index}`)

/** What a hand does at this speed setting besides the action itself. */
const MANNER = { calm: { aside: false, nudge: false }, normal: { aside: true, nudge: false }, lively: { aside: false, nudge: true } }

/** Two parts: the right one is drawn, the left one is fetched and set down, a selection over both makes them one. */
function fromParts(site: Site, left: Part, right: Part, alone: number): Build | null {
  const { editor, logo, settings, plan, next, fitted, stage, view } = site
  const manner = MANNER[settings.speed]
  // Hands on a plane that only glides on under them by now: they keep most of their speed.
  const limit = plan.limit * GLIDING
  const dragLimit = SPEED.cap * 0.97 * TEMPO[settings.speed].haste * GLIDING
  const go = (a: Pt, b: Pt, min?: number) => travelTime(a, b, min, limit)
  const boxOf = (part: Part): Rect => ({ x: next.x + part.box.x * next.w, y: next.y + part.box.y * next.h, w: part.box.w * next.w, h: part.box.h * next.h })
  const carried = boxOf(left)
  const drawn = boxOf(right)

  // ── The fetched part: from outside the picture, along the tiles, held by the cursor ──
  const dragFrom = plan.drawFrom + alone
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

  // ── The drawn part: strokes, resolved into its crisp crop before the selection starts ──
  const penTo = brushStart - RESOLVE - 0.1
  const strokes = planStrokes(fitted, settings, { from: plan.drawFrom, to: penTo, indices: right.contours })

  const image = logoImageShape(editor, logo, next, 1, orderKey(PART_LAYER))
  const crop = (index: number, box: Rect, part: Part, opacity: number) => cropShape(image, partId(index), box, part.box, opacity, orderKey(PART_LAYER + index))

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
        const touched = [carried, drawn].flatMap((box, index) => (box.x + box.w > brush.x && box.y + box.h > brush.y ? [partId(index)] : []))
        return { selected: touched, brush }
      }
      return inHand(s) || (s >= nudgeFrom - 0.06 && s < nudgeTo && nudgeTo > dragTo) ? { selected: [partId(0)] } : null
    },
  }

  return {
    shapes(s) {
      const shapes: TLShapePartial[] = []
      if (s >= merge) return shapes
      const fade = resolveFade(span(s, penTo, penTo + RESOLVE))
      strokeShapes(shapes, strokes, s, fade.sketch, next, fitted.contours.length)
      if (fade.logo >= 0.01) shapes.push(crop(1, drawn, right, fade.logo))
      if (s >= dragFrom) {
        const cursor = holder(s)
        const held = inHand(s) ? { ...carried, x: cursor.x - grab.x, y: cursor.y - grab.y } : s < nudgeFrom ? dropped : carried
        shapes.push(crop(0, held, left, 1))
      }
      return shapes
    },
    logo: (s) => (s >= merge ? 1 : 0),
    whole: merge,
    // Whoever stands further left fetches the left part; the other draws.
    jobs: [fetcher, penJob(strokes, () => next, plan.drawFrom, penTo)],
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
  const strokes = planStrokes(fitted, settings, { from: plan.drawFrom, to: penTo })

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
    jobs: [mover, penJob(strokes, origin, plan.drawFrom, penTo)],
  }
}
