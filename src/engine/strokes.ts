import type { TLDefaultFillStyle } from 'tldraw'
import type { Settings } from '../lib/settings'
import type { FittedContour, FittedLogo } from './fit'
import { clamp01, distance, hand, lerpPt, partialLoop, PEAK, pointOnLoop, span, SPEED, steady, TEMPO } from './motion'
import { strokeColor } from './palette'
import type { StrokeStyle } from './store'
import { pathLength, type Pt } from './trace'

/**
 * How a logo is drawn by hand, for every scene that draws one: which fill a
 * contour takes and when the draw tool gets to it.
 */

/** tldraw's stroke widths in CSS pixels (theme stroke width 2 × size factor). */
export const STROKE_WIDTH: Record<Settings['strokeSize'], number> = { s: 2, m: 3.5, l: 5, xl: 10 }

/**
 * The fill for every contour. Ink (outlines, islands) takes the chosen fill,
 * the same for every shape; a pattern needs room, so a thin logo stays
 * outlines throughout. A counter inside a
 * filled shape takes tldraw's `semi` fill, which paints the canvas colour and
 * so cuts the hole back out, the way one would do it by hand.
 *
 * A stroke is one line that closes on its start. It carries the fill that is
 * set from its first point, as the draw tool gives it, and tldraw paints the
 * fill only once the line closes (`isClosed`), so a letter fills in the frame
 * its stroke closes. The outline of an "o" so is a hatched disc until its counter, drawn
 * right after it, closes on top and cuts the hole out.
 */
export function contourFills(contours: FittedContour[], settings: Pick<Settings, 'fill' | 'strokeSize'>): TLDefaultFillStyle[] {
  const strokeWidth = STROKE_WIDTH[settings.strokeSize]
  const ink = contours.flatMap((contour, i) => (contour.depth % 2 === 1 ? [] : [i]))
  // One fill for every shape of the logo, as one fill style is set for the whole drawing. A pattern needs room: it is
  // taken where the ink, weighted by its area, is thick enough for it, otherwise every shape stays an outline.
  let fill: TLDefaultFillStyle = settings.fill
  if (fill === 'pattern') {
    let area = 0
    let weighted = 0
    for (const i of ink) {
      const holes = contours.filter((other) => other.parent === i)
      const inkArea = contours[i].area - holes.reduce((sum, hole) => sum + hole.area, 0)
      const edge = contours[i].length + holes.reduce((sum, hole) => sum + hole.length, 0)
      // Mean thickness of the ink; the stroke itself covers half its width on each edge.
      const thickness = (2 * inkArea) / edge
      area += inkArea
      weighted += inkArea * thickness
    }
    fill = area > 0 && weighted / area - strokeWidth >= 6 ? 'pattern' : 'none'
  }
  const fills: TLDefaultFillStyle[] = contours.map(() => 'none')
  for (const i of ink) fills[i] = fill
  contours.forEach((contour, i) => {
    if (contour.depth % 2 === 1 && contour.parent >= 0 && fills[contour.parent] !== 'none') fills[i] = 'semi'
  })
  return fills
}

/** One contour, drawn with the draw tool in its own time slot. */
export interface Stroke {
  /** Index of the contour in the fitted logo; also the stroke's layer. */
  index: number
  contour: FittedContour
  /** The stroke's style, fill included, from its first point on. */
  style: StrokeStyle
  /** The style at `t`: the same all along, since the draw tool sets the fill when the shape is created. */
  styleAt(t: number): StrokeStyle
  /**
   * Whether the stroke closes on its start. A thin shape (a hairline, a rule) is drawn as one open line
   * along it instead of around both its edges: it takes half the time and looks the same at a pen's width.
   */
  closed: boolean
  /** Where the pen lifts off: the start again for a closed stroke, the other end for an open one. */
  end: Pt
  /** Where the pen comes from: the end of the stroke before, or null for the first one. */
  from: Pt | null
  /** The pen sets out for the stroke, starts it and lifts off. In the unit of the window they were planned for. */
  travelFrom: number
  drawFrom: number
  drawTo: number
  /** How much of the contour is drawn at `t`, 0 – 1. */
  progress(t: number): number
  /** The points drawn by `t`: the whole contour once it is done (`drawProps` closes it where `closed`). */
  drawn(t: number): Pt[]
  /** Where the pen is on the stroke at `t`, while it draws. */
  penAt(t: number): Pt
  /** How much of the pen's way from the stroke before is done at `t`, 0 – 1. It may wait a beat before it sets out. */
  way(t: number): number
}

export interface StrokeWindow {
  /** The strokes share the time between these two. */
  from: number
  to: number
  /** Draw only these contours, in this order. Defaults to all of them. */
  indices?: number[]
  /**
   * When the pen sets out for the first stroke; it starts to draw when the
   * window opens. Without it the pen is at the first point by then, and how it
   * got there is the scene's business.
   */
  approach?: number
  /**
   * The pen's top speed along a stroke, in CSS px of the drawing per second.
   * Defaults to `PEN_LIMIT`. A scene whose drawing is shown larger or on a
   * moving plane gives less.
   */
  limit?: number
}

/**
 * The pen never draws faster than a cursor may travel: 1100 CSS px a second
 * at its peak, 55 px per frame of a 1080p export.
 */
export const PEN_LIMIT = 1100

/**
 * Lifted off, the pen crosses to the next contour a little slower than it
 * draws: its way there is a move from rest to rest, which peaks higher than
 * the steady pace of a stroke. At 1.4 times the time the two peaks meet.
 */
const PEN_UP = 1.4
/**
 * The longest, in seconds, a filled shape may cover one of its counters before the pen starts to cut it out. Above
 * it the counters are drawn before the outline (see `planStrokes`).
 */
const COVER_MOST = 1
/** A plan drawn in that order keeps the pen at least this much under its limit (the share of time its strokes get). */
const REORDER_STRETCH = 1.05
/** No way between two contours is shorter than a frame of the video. */
const SHORTEST_WAY = 1 / 30
/**
 * The most of its window the pen spends lifted off or waiting. A logo of forty
 * parts needs half its window for the ways alone if none of them is to be
 * faster than a cursor may go; above that the strokes would have no time left.
 */
const MOST_UP = { ways: 0.55, lifts: 0.15 }

const plans = new WeakMap<FittedLogo, Map<string, Stroke[]>>()
/** The plans that gave up a counter or a shape for the time: drawn as outlines, or with shapes left to the real logo. */
const reduced = new WeakSet<Stroke[]>()

/**
 * Whether a plan draws the logo whole: every shape with its counters, none of
 * them left out for the time. A thin shape drawn as one line along it counts
 * as whole; at a pen's width the line is the shape.
 */
export const drawsWhole = (strokes: Stroke[]) => !reduced.has(strokes)

/**
 * Give contours a style and a time slot. A stroke's time follows its number
 * of points, so curves take longer, with a floor so a dot is not a single
 * frame. The way to a stroke takes time by its length, and at least what a
 * cursor needs for it under the speed limit: lifted off, the pen is a cursor
 * like any other and does not jump across the logo.
 *
 * The speed setting gives the hand its character, see `TEMPO`: how evenly it
 * draws and whether it rests between two contours. It does not set how long
 * the round takes; that is the window the scene gives.
 *
 * Cached: a plan only depends on the fitted logo, the window and a few
 * settings.
 */
export function planStrokes(fitted: FittedLogo, settings: Settings, window: StrokeWindow): Stroke[] {
  const { from, to, approach } = window
  const limit = window.limit ?? PEN_LIMIT
  const wanted = window.indices ?? fitted.contours.map((_, index) => index)
  const key = [from, to, approach, limit, wanted.join('.'), settings.strokeSize, settings.fill, settings.dash, settings.colorSource, settings.paletteColor, settings.speed].join()
  let cached = plans.get(fitted)
  if (!cached) plans.set(fitted, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const tempo = TEMPO[settings.speed]
  const length = to - from
  /** The least time a stroke takes, so a dot is not a single frame. */
  const shortest = 0.1

  // ── What there is time for: the pen at its limit along every stroke and on every way between two ──
  // Every shape of the logo is drawn. Where the window is short, the hand first draws more evenly and rests less
  // between two contours, then draws thin shapes as one line along them, then leaves out the counters, drawing the
  // whole logo as outlines so that no shape is filled over its hole. Only where even that does not fit are the smallest
  // shapes left to the real logo, an outline always with its counters. The largest outline is always drawn.
  const strokeWidth = STROKE_WIDTH[settings.strokeSize]
  const shapeOf = (index: number) => (fitted.contours[index].depth % 2 === 1 && fitted.contours[index].parent >= 0 ? fitted.contours[index].parent : index)
  const holesOf = (index: number) => fitted.contours.flatMap((other, i) => (other.parent === index && other.depth % 2 === 1 ? [i] : []))
  /** A shape no thicker than the pen: its outline would draw the same line twice. */
  const thin = (index: number) => {
    const contour = fitted.contours[index]
    if (shapeOf(index) !== index) return false
    const holes = holesOf(index)
    const inkArea = contour.area - holes.reduce((sum, hole) => sum + fitted.contours[hole].area, 0)
    const edge = contour.length + holes.reduce((sum, hole) => sum + fitted.contours[hole].length, 0)
    return (2 * inkArea) / edge <= strokeWidth + 1
  }

  interface Option {
    /** Thin shapes as one line along them, their counters left out. */
    lines: boolean
    /** Every contour drawn a little looser, its corners rounded the way a quick hand rounds them. */
    loose: boolean
    /** Every shape an outline, and these counters left out. */
    outlines: boolean
    without: Set<number>
    swing: number
    lift: number
  }
  /** The contours to draw and how: each as a path with its start where the pen comes from. */
  const shape = (list: number[], option: Option) => {
    const kept = list.filter((index) => {
      if (shapeOf(index) === index) return true
      if (option.without.has(index)) return false
      return !(option.lines && thin(shapeOf(index)))
    })
    let at: Pt | null = null
    return kept.map((index) => {
      const contour = fitted.contours[index]
      const open = option.lines && thin(index) && holesOf(index).length === 0
      const own = option.loose ? loosened(contour.points) : contour.points
      const points = open ? alongLine(own, at) : startNear(own, at)
      at = open ? points[points.length - 1] : points[0]
      return { index, open, contour: { ...contour, points, length: open ? openLength(points) : option.loose ? pathLength(points) : contour.length } }
    })
  }
  const peakOf = (swing: number) => 1 - swing + swing * PEAK.hand
  const drawTime = (length: number, swing: number) => Math.max(shortest, (length * peakOf(swing)) / limit)
  const wayTime = (a: Pt, b: Pt) => Math.max((PEAK.steady * distance(a, b)) / SPEED.cursor, SHORTEST_WAY)
  type Drawn = ReturnType<typeof shape>
  const endOf = (item: Drawn[number]) => (item.open ? item.contour.points[item.contour.points.length - 1] : item.contour.points[0])
  const liftOf = (count: number, lift: number) => (count > 1 ? Math.min(lift, (length * MOST_UP.lifts) / (count - 1)) : 0)
  const need = (list: Drawn, option: Option) =>
    list.reduce((sum, item, i) => sum + drawTime(item.contour.length, option.swing) + (i ? wayTime(endOf(list[i - 1]), item.contour.points[0]) + liftOf(list.length, option.lift) : 0), 0)

  let option: Option = { lines: false, loose: false, outlines: false, without: new Set(), swing: tempo.swing, lift: tempo.lift }
  let drawnList = shape(wanted, option)
  const fits = () => need(drawnList, option) <= length
  if (!fits()) {
    // An even hand that does not rest: as little of the hand's character given up as the window asks for.
    const at = (k: number): Option => ({ ...option, swing: tempo.swing * (1 - k), lift: tempo.lift * (1 - k) })
    if (need(drawnList, at(1)) <= length) {
      let lo = 0
      let hi = 1
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2
        if (need(drawnList, at(mid)) <= length) hi = mid
        else lo = mid
      }
      option = at(hi)
    } else {
      option = at(1)
      for (const step of [{ lines: true }, { loose: true }]) {
        if (fits()) break
        option = { ...option, ...step }
        drawnList = shape(wanted, option)
      }
      // Counters go, smallest first and only as many as the window asks for; the whole logo is drawn as outlines then.
      const counters = drawnList.filter((item) => shapeOf(item.index) !== item.index).sort((a, b) => a.contour.area - b.contour.area)
      for (const counter of counters) {
        if (fits()) break
        option = { ...option, outlines: true, without: new Set([...option.without, counter.index]) }
        drawnList = shape(wanted, option)
      }
    }
  }
  let indices = drawnList.map((item) => item.index)
  if (!fits()) {
    const shapes = [...new Set(indices.map(shapeOf))]
    const size = (index: number) => fitted.contours[index].area
    const largest = shapes.reduce((a, b) => (size(b) > size(a) ? b : a), shapes[0])
    const byArea = shapes.filter((index) => index !== largest).sort((a, b) => size(a) - size(b))
    for (const left of byArea) {
      if (fits()) break
      indices = indices.filter((index) => shapeOf(index) !== left)
      drawnList = shape(indices, option)
    }
  }

  const fills = contourFills(fitted.contours, settings)
  // Every shape an outline once a counter is left out: one fill for the whole drawing, and none over a hole.
  if (option.outlines) for (let i = 0; i < fills.length; i++) fills[i] = 'none'
  // A thin shape drawn as a line has no fill; a thin ring drawn without its counter neither.
  for (const item of drawnList) if (item.open || (option.lines && thin(item.index) && holesOf(item.index).length)) fills[item.index] = 'none'
  // Mostly even, with a soft start and stop; how soft is the hand's character, and how much of it the window leaves.
  const pace = (k: number) => k * (1 - option.swing) + hand(k) * option.swing

  // ── Times: a stroke takes time by its length, a way at least what a cursor needs for it ──
  const timing = (list: Drawn) => {
    const contours = list.map((item) => item.contour)
    const gaps = Math.max(0, contours.length - 1)
    const lift = liftOf(contours.length, option.lift)
    const draws = contours.map((contour) => drawTime(contour.length, option.swing))
    const across = list.map((item, i) => (i ? distance(endOf(list[i - 1]), item.contour.points[0]) : 0))
    const least = list.map((item, i) => (i ? wayTime(endOf(list[i - 1]), item.contour.points[0]) : 0))
    const drawn = draws.reduce((sum, d) => sum + d, 0)
    // First as if a way were a stroke of its length; then no way shorter than a cursor needs, and the strokes keep their share.
    const meanSpeed = contours.reduce((sum, contour) => sum + contour.length, 0) / (drawn || 1)
    const spare = Math.max(0, length - lift * gaps - drawn - least.reduce((sum, w) => sum + w, 0))
    const even = across.map((way, i) => (i ? Math.max(least[i], (PEN_UP * way) / meanSpeed) : 0))
    const extra = even.reduce((sum, w, i) => sum + w - least[i], 0)
    // The ways get what is spare, up to their even share; the strokes the rest.
    const k = extra > 0 ? Math.min(1, (spare * MOST_UP.ways) / extra) : 0
    const ways = even.map((w, i) => least[i] + (w - least[i]) * k)
    // At least 1 wherever the window holds the largest outline at the limit; the strokes always end with the window.
    const stretch = Math.max(0.05, (length - lift * gaps - ways.reduce((sum, w) => sum + w, 0)) / (drawn || 1))
    let cursor = from
    const slots = list.map((_, i) => {
      const travelFrom = i === 0 ? (approach ?? cursor) : cursor
      const setOut = cursor + (i ? lift : 0)
      const drawFrom = setOut + ways[i]
      const drawTo = drawFrom + draws[i] * stretch
      cursor = drawTo
      return { travelFrom, setOut, drawFrom, drawTo }
    })
    return { slots, stretch }
  }
  const planned = timing(drawnList)
  let slots = planned.slots
  const stretch = planned.stretch

  // A filled shape takes its fill as it closes and covers its counters until the pen cuts them out, one after the
  // other. Where the last of them would wait longer than a hand plausibly needs to get there (a disc with three long
  // bars, drawn slowly), the counters are drawn first and the outline closes around them: each stroke is its own
  // layer and a counter's lies above its outline's, so the fill goes in under the holes and never over them.
  const late = new Set<number>()
  drawnList.forEach((item, i) => {
    if (shapeOf(item.index) !== item.index || fills[item.index] === 'none') return
    const waits = drawnList.flatMap((other, j) => (shapeOf(other.index) === item.index && j > i ? [slots[j].drawFrom - slots[i].drawTo] : []))
    if (waits.length && Math.max(...waits) > COVER_MOST) late.add(item.index)
  })
  if (late.size) {
    const order = indices.filter((index) => !(shapeOf(index) !== index && late.has(shapeOf(index))))
    for (const outline of late) order.splice(order.indexOf(outline), 0, ...indices.filter((index) => index !== outline && shapeOf(index) === outline))
    // Only where the pen stays at least 5 % under its limit, or no faster than it was: the ways from one contour to the
    // next differ in the new order, and a scene may move the drawing under the pen, which adds to its speed.
    const reordered = shape(order, option)
    const timed = timing(reordered)
    if (timed.stretch >= Math.min(REORDER_STRETCH, stretch)) {
      drawnList = reordered
      slots = timed.slots
    }
  }
  indices = drawnList.map((item) => item.index)

  const strokes = drawnList.map((item, i): Stroke => {
    const { index, contour, open } = item
    const { travelFrom, setOut, drawFrom, drawTo } = slots[i]
    const style: StrokeStyle = { color: strokeColor(settings, contour.color), fill: fills[index], dash: settings.dash, size: settings.strokeSize }
    // The pen goes along the contour by distance, not by point: its points lie closer in curves.
    const byLength = open ? arcToPath(contour.points) : arcToPoints(contour.points)
    const progress = (t: number) => byLength(pace(clamp01((t - drawFrom) / (drawTo - drawFrom))))
    return {
      index,
      contour,
      style,
      styleAt: () => style,
      closed: !open,
      end: endOf(item),
      from: i ? endOf(drawnList[i - 1]) : null,
      travelFrom,
      drawFrom,
      drawTo,
      progress,
      drawn: (t) => (t >= drawTo ? contour.points : open ? partialPath(contour.points, progress(t)) : partialLoop(contour.points, progress(t))),
      penAt: (t) => (open ? pointOnPathByPoints(contour.points, progress(t)) : pointOnLoop(contour.points, progress(t))),
      // A hop, not a move from rest to rest: the pen comes out of a stroke and goes into the next, so it peaks lower.
      way: (t) => steady(span(t, setOut, drawFrom)),
    }
  })

  if (option.outlines || drawnList.length < shape(wanted, option).length) reduced.add(strokes)
  // A preview and an export stage plan for two sizes at once; older plans are not needed again.
  if (cached.size >= 12) cached.delete(cached.keys().next().value!)
  cached.set(key, strokes)
  return strokes
}

const loose = new WeakMap<Pt[], Pt[]>()
/**
 * A closed loop a little looser: every point the mean of itself and its two neighbours on either side, a few pixels
 * each. Corners round off and small notches flatten, as in a quick sketch; the outline is some 5 % shorter. The real
 * logo takes its place at the resolve.
 */
function loosened(points: Pt[]): Pt[] {
  let hit = loose.get(points)
  if (hit) return hit
  const n = points.length
  const reach = n < 24 ? 1 : 2
  hit = points.map((_, i) => {
    let x = 0
    let y = 0
    for (let j = -reach; j <= reach; j++) {
      x += points[(i + j + n) % n].x
      y += points[(i + j + n) % n].y
    }
    return { x: Math.round((x / (reach * 2 + 1)) * 100) / 100, y: Math.round((y / (reach * 2 + 1)) * 100) / 100 }
  })
  loose.set(points, hit)
  return hit
}

/** A closed loop turned so that it starts at its point nearest to `near`, the way a hand starts a shape where it is. */
function startNear(points: Pt[], near: Pt | null): Pt[] {
  if (!near) return points
  let best = 0
  let bestD = Infinity
  points.forEach((p, i) => {
    const d = (p.x - near.x) ** 2 + (p.y - near.y) ** 2
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best === 0 ? points : [...points.slice(best), ...points.slice(0, best)]
}

/**
 * A thin shape as the line it is: one of the two sides of its outline, from one end to the other, starting at the end
 * nearer to `near`. Its ends are the two points of the outline farthest apart.
 */
function alongLine(points: Pt[], near: Pt | null): Pt[] {
  const farthestFrom = (q: Pt) => points.reduce((best, p, i) => ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 > (points[best].x - q.x) ** 2 + (points[best].y - q.y) ** 2 ? i : best), 0)
  const a = farthestFrom(points[0])
  const b = farthestFrom(points[a])
  const [i, j] = a < b ? [a, b] : [b, a]
  // The shorter side is the one that keeps to the shape's middle least far from both edges; either reads as the line.
  const one = points.slice(i, j + 1)
  const other = [...points.slice(j), ...points.slice(0, i + 1)]
  const side = openLength(one) <= openLength(other) ? one : other
  if (!near) return side
  const first = side[0]
  const last = side[side.length - 1]
  return (first.x - near.x) ** 2 + (first.y - near.y) ** 2 <= (last.x - near.x) ** 2 + (last.y - near.y) ** 2 ? side : [...side].reverse()
}

function openLength(points: Pt[]): number {
  let length = 0
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i])
  return length
}

/** An open line drawn up to share `p` of its points (as `arcToPath` gives it). */
function partialPath(points: Pt[], p: number): Pt[] {
  if (p >= 1) return points
  const f = clamp01(p) * (points.length - 1)
  const whole = Math.floor(f)
  const out = points.slice(0, whole + 1)
  if (whole + 1 < points.length) out.push(lerpPt(points[whole], points[whole + 1], f - whole))
  return out
}

/** The point at share `p` of an open line's points. */
function pointOnPathByPoints(points: Pt[], p: number): Pt {
  const f = clamp01(p) * (points.length - 1)
  const whole = Math.min(points.length - 2, Math.floor(f))
  if (whole < 0) return points[0]
  return lerpPt(points[whole], points[whole + 1], f - whole)
}

/** For an open line, the share of its points (as `partialPath` reads it) at a share of its length. */
function arcToPath(points: Pt[]): (share: number) => number {
  const n = points.length
  const at = new Float64Array(n)
  for (let i = 1; i < n; i++) at[i] = at[i - 1] + distance(points[i - 1], points[i])
  const total = at[n - 1] || 1
  return (share) => {
    if (share <= 0) return 0
    if (share >= 1) return 1
    const goal = share * total
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (at[mid] <= goal) lo = mid
      else hi = mid
    }
    const segment = at[lo + 1] - at[lo] || 1
    return (lo + (goal - at[lo]) / segment) / (n - 1)
  }
}

/**
 * For a closed loop, the share of its points (as `partialLoop` and
 * `pointOnLoop` read it) at a share of its length.
 */
function arcToPoints(points: Pt[]): (share: number) => number {
  const n = points.length
  const at = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) at[i + 1] = at[i] + distance(points[i], points[(i + 1) % n])
  const total = at[n] || 1
  return (share) => {
    if (share <= 0) return 0
    if (share >= 1) return 1
    const goal = share * total
    let lo = 0
    let hi = n
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (at[mid] <= goal) lo = mid
      else hi = mid
    }
    const segment = at[lo + 1] - at[lo] || 1
    return (lo + (goal - at[lo]) / segment) / n
  }
}

/** Whether a plan draws every shape of the logo: each outline of `indices` (all contours by default) has a stroke. */
export function drawsEveryShape(fitted: FittedLogo, strokes: Stroke[], indices?: number[]): boolean {
  const drawn = new Set(strokes.map((stroke) => stroke.index))
  const wanted = indices ?? fitted.contours.map((_, index) => index)
  return wanted.every((index) => fitted.contours[index].depth % 2 === 1 || drawn.has(index))
}

/** One step of a round of drawing, as tldraw's history holds it: the draw tool closes a contour. */
export interface RoundStep {
  strokes: Stroke[]
}

/**
 * A round of strokes as the steps a hand would have made it in: one per
 * contour, each with its fill. Undone, a counter comes off before its
 * outline, last drawn first.
 */
export function roundSteps(strokes: Stroke[]): RoundStep[] {
  return strokes.map((stroke) => ({ strokes: [stroke] }))
}

/** How many steps `roundSteps` gives for a logo, known before its strokes have their times. */
export function countRoundSteps(fitted: FittedLogo): number {
  return fitted.contours.length
}
