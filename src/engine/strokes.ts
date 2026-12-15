import type { TLDefaultFillStyle } from 'tldraw'
import type { Settings } from '../lib/settings'
import type { FittedContour, FittedLogo } from './fit'
import { clamp01, distance, hand, lerpPt, partialLoop, PEAK, pointOnLoop, span, SPEED, steady, TEMPO } from './motion'
import { strokeColor } from './palette'
import type { StrokeStyle } from './store'
import { pathLength, type Pt } from './trace'

/** How a logo is drawn by hand: which fill a contour takes and when the draw tool gets to it. */

/** tldraw's stroke widths in CSS pixels (theme stroke width 2 × size factor). */
export const STROKE_WIDTH: Record<Settings['strokeSize'], number> = { s: 2, m: 3.5, l: 5, xl: 10 }

/**
 * The fill for every contour. Ink takes the chosen fill; a counter inside a filled shape takes tldraw's `semi`,
 * which paints the canvas color and so cuts the hole back out, as by hand. tldraw paints a draw shape's fill only
 * once it closes (`isClosed`): an "o" is a filled disc until its counter closes on top.
 */
function contourFills(contours: FittedContour[], settings: Pick<Settings, 'fill' | 'strokeSize'>): TLDefaultFillStyle[] {
  const strokeWidth = STROKE_WIDTH[settings.strokeSize]
  const ink = contours.flatMap((contour, i) => (contour.depth % 2 === 1 ? [] : [i]))
  // One fill style for the whole drawing. A pattern only where the ink, weighted by area, is thick enough for it.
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
  /** False for a thin shape drawn as one line along it: half the time, and the same look at a pen's width. */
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

interface StrokeWindow {
  /** The strokes share the time between these two. */
  from: number
  to: number
  /** Draw only these contours, in this order. Defaults to all of them. */
  indices?: number[]
  /** When the pen sets out for the first stroke. Without it, getting there is the scene's business. */
  approach?: number
  /** The pen's top speed, CSS px of the drawing per second. Lower where the drawing is shown larger or moves. */
  limit?: number
  /** Where the picture shows a drawing point at a second: a reordered plan's pen speed is checked there against the cursor cap. */
  seen?: (s: number, p: Pt) => Pt
}

/** The pen's peak speed, as for any cursor: 1100 CSS px/s, 55 px per frame of a 1080p export. */
export const PEN_LIMIT = 1100

/** A way between contours peaks higher than a stroke's steady pace; at 1.4 times the time the peaks meet. */
const PEN_UP = 1.4
/** Seconds a fill may cover a counter before the pen cuts it out; above it counters go first. */
const COVER_MOST = 1
/** Counters first may speed the pen up to the cursor cap (`SPEED.cap`), less 3 % for the per-frame measure. */
const PEN_CAP = SPEED.cap * 0.97
const FRAME = 1 / 30
/** No way between two contours is shorter than a frame of the video. */
const SHORTEST_WAY = 1 / 30
/** The most of its window the pen spends lifted off or waiting: forty parts need half of it for ways alone. */
const MOST_UP = { ways: 0.55, lifts: 0.15 }

const plans = new WeakMap<FittedLogo, Map<string, Stroke[]>>()
/** The plans that gave up a counter or a shape for the time: drawn as outlines, or with shapes left to the real logo. */
const reduced = new WeakSet<Stroke[]>()

/** Whether a plan draws every shape with its counters. A thin shape drawn as a line counts as whole. */
export const drawsWhole = (strokes: Stroke[]) => !reduced.has(strokes)
/** The plans whose window is too short for the pen at its limit: they draw faster than `limit`. */
const rushed = new WeakSet<Stroke[]>()

/** Whether a plan keeps the pen at or under the limit it was given. */
export const drawsInTime = (strokes: Stroke[]) => !rushed.has(strokes)

/**
 * Give contours a style and a time slot. A stroke's time follows its length, with a floor so a dot is not one
 * frame; a way between strokes takes at least what a cursor needs under the speed limit, so the pen never jumps.
 * The speed setting sets the hand's character (`TEMPO`), not the round's length, which is the scene's window. Cached.
 */
export function planStrokes(fitted: FittedLogo, settings: Settings, window: StrokeWindow): Stroke[] {
  const { from, to, approach } = window
  const limit = window.limit ?? PEN_LIMIT
  const seen = window.seen ?? ((_: number, p: Pt) => ({ x: (p.x * PEN_LIMIT) / limit, y: (p.y * PEN_LIMIT) / limit }))
  const wanted = window.indices ?? fitted.contours.map((_, index) => index)
  const key = [from, to, approach, limit, wanted.join('.'), settings.strokeSize, settings.fill, settings.dash, settings.speed].join()
  let cached = plans.get(fitted)
  if (!cached) plans.set(fitted, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const tempo = TEMPO[settings.speed]
  const length = to - from
  const shortest = 0.1

  // ── What there is time for ──
  // A short window first makes the hand more even and restful, then draws thin shapes as lines, then drops counters
  // (all outlines then, so no fill covers a hole), and only then leaves the smallest shapes to the real logo. The
  // largest outline is always drawn.
  const strokeWidth = STROKE_WIDTH[settings.strokeSize]
  const shapeOf = (index: number) => (fitted.contours[index].depth % 2 === 1 && fitted.contours[index].parent >= 0 ? fitted.contours[index].parent : index)
  // Indexed once: looked up on every try below, and a logo may have thousands of contours.
  const holes = new Map<number, number[]>()
  fitted.contours.forEach((other, i) => {
    if (other.depth % 2 === 1) holes.set(other.parent, [...(holes.get(other.parent) ?? []), i])
  })
  const holesOf = (index: number) => holes.get(index) ?? []
  const thinness = new Map<number, boolean>()
  /** A shape no thicker than the pen: its outline would draw the same line twice. */
  const thin = (index: number) => {
    const contour = fitted.contours[index]
    if (shapeOf(index) !== index) return false
    let known = thinness.get(index)
    if (known === undefined) {
      const inkArea = contour.area - holesOf(index).reduce((sum, hole) => sum + fitted.contours[hole].area, 0)
      const edge = contour.length + holesOf(index).reduce((sum, hole) => sum + fitted.contours[hole].length, 0)
      thinness.set(index, (known = (2 * inkArea) / edge <= strokeWidth + 1))
    }
    return known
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
  /** Each contour as a path starting where the pen comes from. */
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
      return { index, open, contour: { ...contour, points, length: open ? lineLength(points) : option.loose ? pathLength(points) : contour.length } }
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
  /**
   * Give up the fewest of `count` things for the plan to fit (`giveUp(k)` drops the first `k`): one at a time up to
   * eight, then doubling and bisecting back, since every try replans the logo and one-by-one over thousands takes minutes.
   */
  const fewest = (count: number, giveUp: (k: number) => void) => {
    let fails = 0
    let k = 0
    while (!fits() && k < count) {
      fails = k
      k = Math.min(count, k < 8 ? k + 1 : k * 2)
      giveUp(k)
    }
    if (k - fails <= 1 || !fits()) return
    let enough = k
    while (enough - fails > 1) {
      const mid = (fails + enough) >> 1
      giveUp(mid)
      if (fits()) enough = mid
      else fails = mid
    }
    giveUp(enough)
  }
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
      // Counters go, smallest first, only as many as needed; everything is drawn as outlines then.
      const counters = drawnList.filter((item) => shapeOf(item.index) !== item.index).sort((a, b) => a.contour.area - b.contour.area)
      const kept = option
      fewest(counters.length, (k) => {
        option = { ...kept, outlines: true, without: new Set([...kept.without, ...counters.slice(0, k).map((counter) => counter.index)]) }
        drawnList = shape(wanted, option)
      })
    }
  }
  let indices = drawnList.map((item) => item.index)
  if (!fits()) {
    const shapes = [...new Set(indices.map(shapeOf))]
    const size = (index: number) => fitted.contours[index].area
    const largest = shapes.reduce((a, b) => (size(b) > size(a) ? b : a), shapes[0])
    const byArea = shapes.filter((index) => index !== largest).sort((a, b) => size(a) - size(b))
    const all = indices
    fewest(byArea.length, (k) => {
      const left = new Set(byArea.slice(0, k))
      indices = all.filter((index) => !left.has(shapeOf(index)))
      drawnList = shape(indices, option)
    })
  }

  const fills = contourFills(fitted.contours, settings)
  // With a counter left out, no fill at all: a fill would cover the hole.
  if (option.outlines) for (let i = 0; i < fills.length; i++) fills[i] = 'none'
  for (const item of drawnList) if (item.open || (option.lines && thin(item.index) && holesOf(item.index).length)) fills[item.index] = 'none'
  // Mostly even with a soft start and stop; the softness is the hand's character.
  const paceOf = (swing: number) => (k: number) => k * (1 - swing) + hand(k) * swing

  // ── Times ──
  const timing = (list: Drawn, swing = option.swing) => {
    const contours = list.map((item) => item.contour)
    const gaps = Math.max(0, contours.length - 1)
    const lift = liftOf(contours.length, option.lift)
    const draws = contours.map((contour) => drawTime(contour.length, swing))
    const across = list.map((item, i) => (i ? distance(endOf(list[i - 1]), item.contour.points[0]) : 0))
    const least = list.map((item, i) => (i ? wayTime(endOf(list[i - 1]), item.contour.points[0]) : 0))
    const drawn = draws.reduce((sum, d) => sum + d, 0)
    // Ways first as strokes of their length, never shorter than a cursor needs; they get what is spare, up to that share.
    const meanSpeed = contours.reduce((sum, contour) => sum + contour.length, 0) / (drawn || 1)
    const spare = Math.max(0, length - lift * gaps - drawn - least.reduce((sum, w) => sum + w, 0))
    const even = across.map((way, i) => (i ? Math.max(least[i], (PEN_UP * way) / meanSpeed) : 0))
    const extra = even.reduce((sum, w, i) => sum + w - least[i], 0)
    const k = extra > 0 ? Math.min(1, (spare * MOST_UP.ways) / extra) : 0
    const ways = even.map((w, i) => least[i] + (w - least[i]) * k)
    // Below 1 the pen goes over its limit; the strokes always end with the window.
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
  let finalStretch = stretch
  let chosenSwing = option.swing

  const build = (list: Drawn, times: typeof slots, swing = option.swing) => list.map((item, i): Stroke => {
    const pace = paceOf(swing)
    const { index, contour, open } = item
    const { travelFrom, setOut, drawFrom, drawTo } = times[i]
    const style: StrokeStyle = { color: strokeColor(contour.color), fill: fills[index], dash: settings.dash, size: settings.strokeSize }
    // By distance, not by point: points lie closer in curves.
    const byLength = open ? arcToPath(contour.points) : arcToPoints(contour.points)
    const progress = (t: number) => byLength(pace(clamp01((t - drawFrom) / (drawTo - drawFrom))))
    return {
      index,
      contour,
      style,
      styleAt: () => style,
      closed: !open,
      end: endOf(item),
      from: i ? endOf(list[i - 1]) : null,
      travelFrom,
      drawFrom,
      drawTo,
      progress,
      drawn: (t) => (t >= drawTo ? contour.points : open ? partialPath(contour.points, progress(t)) : partialLoop(contour.points, progress(t))),
      penAt: (t) => (open ? pointOnPathByPoints(contour.points, progress(t)) : pointOnLoop(contour.points, progress(t))),
      // A hop from stroke to stroke, not rest to rest, so it peaks lower.
      way: (t) => steady(span(t, setOut, drawFrom)),
    }
  })

  /** The pen's top speed in the picture while it draws, in CSS px a second, sampled a frame apart. */
  const fastest = (plan: Stroke[]) => {
    let top = 0
    for (const stroke of plan) {
      let before = seen(stroke.drawFrom, stroke.penAt(stroke.drawFrom))
      for (let t = stroke.drawFrom + FRAME; t <= stroke.drawTo + 1e-9; t += FRAME) {
        const at = seen(t, stroke.penAt(t))
        top = Math.max(top, distance(before, at) / FRAME)
        before = at
      }
    }
    return top
  }

  // A fill covers its counters until the pen cuts them out. Where one would wait longer than `COVER_MOST`, counters
  // are drawn first: a counter's layer is above its outline's, so the fill goes in under the holes.
  /** The longest a counter waits under its outline's fill, and the outlines that make it wait too long. */
  const coverOf = (list: Drawn, times: typeof slots) => {
    let longest = 0
    const late = new Set<number>()
    list.forEach((item, i) => {
      if (shapeOf(item.index) !== item.index || fills[item.index] === 'none') return
      for (let j = i + 1; j < list.length; j++) {
        if (shapeOf(list[j].index) !== item.index) continue
        const wait = times[j].drawFrom - times[i].drawTo
        longest = Math.max(longest, wait)
        if (wait > COVER_MOST) late.add(item.index)
      }
    })
    return { longest, late }
  }
  const before = coverOf(drawnList, slots)
  if (before.late.size) {
    // The last `k` counters of each such outline go before it; the order with the shortest wait wins, if its pen
    // stays under the cap in the picture (`seen`) or is no faster than before.
    const countersOf = (outline: number) => indices.filter((index) => index !== outline && shapeOf(index) === outline)
    const most = Math.max(...[...before.late].map((outline) => countersOf(outline).length))
    let best: { list: Drawn; timed: ReturnType<typeof timing>; longest: number; swing: number } | null = null
    const allowed = Math.max(PEN_CAP, fastest(build(drawnList, slots)))
    for (let k = 1; k <= most; k++) {
      const first = new Set([...before.late].flatMap((outline) => countersOf(outline).slice(-k)))
      const order = indices.filter((index) => !first.has(index))
      for (const outline of before.late) order.splice(order.indexOf(outline), 0, ...countersOf(outline).slice(-k))
      const list = shape(order, option)
      // Too fast in the picture: a more even hand, whose peak comes down to its mean.
      for (const even of [0, 0.5, 1]) {
        const swing = option.swing * (1 - even)
        const timed = timing(list, swing)
        if (fastest(build(list, timed.slots, swing)) > allowed) continue
        const { longest } = coverOf(list, timed.slots)
        if (longest < (best?.longest ?? before.longest)) best = { list, timed, longest, swing }
        break
      }
    }
    if (best) {
      drawnList = best.list
      slots = best.timed.slots
      chosenSwing = best.swing
      finalStretch = best.timed.stretch
    }
  }
  indices = drawnList.map((item) => item.index)

  const strokes = build(drawnList, slots, chosenSwing)
  if (option.outlines || drawnList.length < shape(wanted, option).length) reduced.add(strokes)
  if (finalStretch < 1) rushed.add(strokes)
  // A preview and an export stage plan for two sizes at once; older plans are not needed again.
  if (cached.size >= 12) cached.delete(cached.keys().next().value!)
  cached.set(key, strokes)
  return strokes
}

const loose = new WeakMap<Pt[], Pt[]>()
/** A loop smoothed over two neighbors each side, as a quick sketch rounds corners: some 5 % shorter. */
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

/** A thin shape as a line: one side of its outline between its two farthest points, from the end nearer `near`. */
function alongLine(points: Pt[], near: Pt | null): Pt[] {
  let side = sides.get(points)
  if (!side) sides.set(points, (side = lineOf(points)))
  if (!near) return side.forward
  const first = side.forward[0]
  const last = side.forward[side.forward.length - 1]
  return (first.x - near.x) ** 2 + (first.y - near.y) ** 2 <= (last.x - near.x) ** 2 + (last.y - near.y) ** 2 ? side.forward : side.backward
}

/** Cached: a plan is tried many times over. */
const sides = new WeakMap<Pt[], { forward: Pt[]; backward: Pt[] }>()

function lineOf(points: Pt[]): { forward: Pt[]; backward: Pt[] } {
  const farthestFrom = (q: Pt) => points.reduce((best, p, i) => ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 > (points[best].x - q.x) ** 2 + (points[best].y - q.y) ** 2 ? i : best), 0)
  const a = farthestFrom(points[0])
  const b = farthestFrom(points[a])
  const [i, j] = a < b ? [a, b] : [b, a]
  // The shorter side; either reads as the line.
  const one = points.slice(i, j + 1)
  const other = [...points.slice(j), ...points.slice(0, i + 1)]
  const side = openLength(one) <= openLength(other) ? one : other
  return { forward: side, backward: [...side].reverse() }
}

const lineLengths = new WeakMap<Pt[], number>()
/** `openLength` of a line `alongLine` gave, which hands out the same arrays again. */
function lineLength(points: Pt[]): number {
  let length = lineLengths.get(points)
  if (length === undefined) lineLengths.set(points, (length = openLength(points)))
  return length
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

/** For a closed loop, the share of its points (as `partialLoop` reads it) at a share of its length. */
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
interface RoundStep {
  strokes: Stroke[]
}

/** One history step per contour, so undo takes a counter off before its outline, last drawn first. */
export function roundSteps(strokes: Stroke[]): RoundStep[] {
  return strokes.map((stroke) => ({ strokes: [stroke] }))
}

/** How many steps `roundSteps` gives for a logo, known before its strokes have their times. */
export function countRoundSteps(fitted: FittedLogo): number {
  return fitted.contours.length
}
