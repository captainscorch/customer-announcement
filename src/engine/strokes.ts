import type { TLDefaultFillStyle } from 'tldraw'
import type { Settings } from '../lib/settings'
import type { FittedContour, FittedLogo } from './fit'
import { clamp01, distance, hand, PEAK, span, SPEED, steady, TEMPO } from './motion'
import { strokeColor } from './palette'
import type { StrokeStyle } from './store'
import type { Pt } from './trace'

/**
 * How a logo is drawn by hand, for every scene that draws one: which fill a
 * contour takes and when the draw tool gets to it.
 */

/** tldraw's stroke widths in CSS pixels (theme stroke width 2 × size factor). */
export const STROKE_WIDTH: Record<Settings['strokeSize'], number> = { s: 2, m: 3.5, l: 5, xl: 10 }

/**
 * The fill for every contour. Ink (outlines, islands) takes the chosen fill;
 * a pattern needs room, so thin letterforms stay outlines. A counter inside a
 * filled shape takes tldraw's `semi` fill, which paints the canvas colour and
 * so cuts the hole back out, the way one would do it by hand.
 *
 * These are the fills of the finished sketch. A shape with counters does not
 * carry them while it is drawn, see `Stroke.fillFrom`.
 */
export function contourFills(contours: FittedContour[], settings: Pick<Settings, 'fill' | 'strokeSize'>): TLDefaultFillStyle[] {
  const strokeWidth = STROKE_WIDTH[settings.strokeSize]
  const fills: TLDefaultFillStyle[] = contours.map(() => 'none')
  contours.forEach((contour, i) => {
    if (contour.depth % 2 === 1) return
    if (settings.fill !== 'pattern') {
      fills[i] = settings.fill
      return
    }
    const holes = contours.filter((other) => other.parent === i)
    const ink = contour.area - holes.reduce((sum, hole) => sum + hole.area, 0)
    const edge = contour.length + holes.reduce((sum, hole) => sum + hole.length, 0)
    // Mean thickness of the ink; the stroke itself covers half its width on each edge.
    const thickness = (2 * ink) / edge
    fills[i] = thickness - strokeWidth >= 6 ? 'pattern' : 'none'
  })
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
  /** The style of the finished stroke, fill included. */
  style: StrokeStyle
  /**
   * From here on the contour carries its fill. A draw shape fills what its
   * own line encloses and knows nothing of the counters inside it: filled the
   * moment it closes, the outline of an "o" is a hatched disc until its
   * counter is drawn on top. So a shape with counters stays an outline until
   * the last of its counters is closed, and then all of them take their fill
   * in the same frame: the outline its hatch, the counters the canvas colour
   * that cuts them out. A shape without counters fills as it closes.
   */
  fillFrom: number
  /** The style at `t`: without the fill before `fillFrom`. */
  styleAt(t: number): StrokeStyle
  /** Where the pen comes from: the start of the stroke before, or null for the first one. */
  from: Pt | null
  /** The pen sets out for the stroke, starts it and lifts off. In the unit of the window they were planned for. */
  travelFrom: number
  drawFrom: number
  drawTo: number
  /** How much of the contour is drawn at `t`, 0 – 1. */
  progress(t: number): number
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
/** No way between two contours is shorter than a frame of the video. */
const SHORTEST_WAY = 1 / 30
/**
 * The most of its window the pen spends lifted off or waiting. A logo of forty
 * parts needs half its window for the ways alone if none of them is to be
 * faster than a cursor may go; above that the strokes would have no time left.
 */
const MOST_UP = { ways: 0.55, lifts: 0.15 }

const plans = new WeakMap<FittedLogo, Map<string, Stroke[]>>()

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
  // Mostly even, with a soft start and stop; how soft is the hand's character. Its top speed over its mean:
  const pace = (k: number) => k * (1 - tempo.swing) + hand(k) * tempo.swing
  const peak = 1 - tempo.swing + tempo.swing * PEAK.hand
  const length = to - from
  /** The least time a stroke takes, so a dot is not a single frame. */
  const shortest = 0.1

  // ── What there is time for: the pen at its limit along every stroke and on every way between two ──
  // Where the window is too short for all of it, the smallest shapes are left out until it fits, an outline with its
  // counters: the real logo brings them at the resolve. The largest outline is always drawn.
  const shapeOf = (index: number) => (fitted.contours[index].depth % 2 === 1 && fitted.contours[index].parent >= 0 ? fitted.contours[index].parent : index)
  const drawTime = (index: number) => Math.max(shortest, (fitted.contours[index].length * peak) / limit)
  const wayTime = (a: number, b: number) => Math.max((PEAK.steady * distance(fitted.contours[a].points[0], fitted.contours[b].points[0])) / SPEED.cursor, SHORTEST_WAY)
  const need = (list: number[]) => {
    const gaps = Math.max(0, list.length - 1)
    const lift = gaps ? Math.min(tempo.lift, (length * MOST_UP.lifts) / gaps) : 0
    return list.reduce((sum, index, i) => sum + drawTime(index) + (i ? wayTime(list[i - 1], index) + lift : 0), 0)
  }
  let indices = wanted
  if (need(indices) > length) {
    const shapes = [...new Set(wanted.map(shapeOf))]
    const size = (shape: number) => fitted.contours[shape].area
    const largest = shapes.reduce((a, b) => (size(b) > size(a) ? b : a), shapes[0])
    // Counters first, smallest first, then whole shapes, smallest first.
    const counters = wanted.filter((index) => shapeOf(index) !== index).sort((a, b) => fitted.contours[a].area - fitted.contours[b].area)
    for (const counter of counters) {
      if (need(indices) <= length) break
      indices = indices.filter((index) => index !== counter)
    }
    const byArea = shapes.filter((shape) => shape !== largest).sort((a, b) => size(a) - size(b))
    for (const shape of byArea) {
      if (need(indices) <= length) break
      indices = indices.filter((index) => shapeOf(index) !== shape)
    }
  }

  const fills = contourFills(fitted.contours, settings)
  // A shape that lost a counter is drawn as an outline: its fill would cover the hole.
  for (const index of indices) if (shapeOf(index) === index && fitted.contours.some((other, i) => other.parent === index && other.depth % 2 === 1 && !indices.includes(i))) fills[index] = 'none'
  const contours = indices.map((index) => fitted.contours[index])
  const gaps = Math.max(0, contours.length - 1)
  const lift = gaps ? Math.min(tempo.lift, (length * MOST_UP.lifts) / gaps) : 0

  // ── Times: a stroke takes time by its length, a way at least what a cursor needs for it ──
  const draws = indices.map(drawTime)
  const across = contours.map((contour, i) => (i ? distance(contours[i - 1].points[0], contour.points[0]) : 0))
  const least = indices.map((index, i) => (i ? wayTime(indices[i - 1], index) : 0))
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
  const slots = indices.map((_, i) => {
    const travelFrom = i === 0 ? (approach ?? cursor) : cursor
    const setOut = cursor + (i ? lift : 0)
    const drawFrom = setOut + ways[i]
    const drawTo = drawFrom + draws[i] * stretch
    cursor = drawTo
    return { travelFrom, setOut, drawFrom, drawTo }
  })
  const shapes = shapesOf(fitted.contours, indices)
  const strokes = indices.map((index, i): Stroke => {
    const contour = contours[i]
    const { travelFrom, setOut, drawFrom, drawTo } = slots[i]
    const style: StrokeStyle = { color: strokeColor(settings, contour.color), fill: fills[index], dash: settings.dash, size: settings.strokeSize }
    const outline: StrokeStyle = { ...style, fill: 'none' }
    // The moment the last contour of the stroke's shape is closed.
    const fillFrom = Math.max(...shapes[i].map((member) => slots[member].drawTo))
    // The pen goes along the contour by distance, not by point: its points lie closer in curves.
    const byLength = arcToPoints(contour.points)
    return {
      index,
      contour,
      style,
      fillFrom,
      styleAt: (t) => (t >= fillFrom ? style : outline),
      from: i ? contours[i - 1].points[0] : null,
      travelFrom,
      drawFrom,
      drawTo,
      progress: (t) => byLength(pace(clamp01((t - drawFrom) / (drawTo - drawFrom)))),
      // A hop, not a move from rest to rest: the pen comes out of a stroke and goes into the next, so it peaks lower.
      way: (t) => steady(span(t, setOut, drawFrom)),
    }
  })

  // A preview and an export stage plan for two sizes at once; older plans are not needed again.
  if (cached.size >= 12) cached.delete(cached.keys().next().value!)
  cached.set(key, strokes)
  return strokes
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

/**
 * For every drawn contour the contours of its shape, as positions in
 * `indices`: an outline together with its counters. An island inside a
 * counter is a shape of its own.
 */
function shapesOf(contours: FittedContour[], indices: number[]): number[][] {
  const outlineOf = (index: number) => (contours[index].depth % 2 === 1 && contours[index].parent >= 0 ? contours[index].parent : index)
  return indices.map((index) => indices.flatMap((other, position) => (outlineOf(other) === outlineOf(index) ? [position] : [])))
}

/** One step of a round of drawing, as tldraw's history holds it. */
export interface RoundStep {
  /** `stroke`: the draw tool closes a contour. `fill`: the contours of a shape with counters take their fill, as one change of style. */
  kind: 'stroke' | 'fill'
  strokes: Stroke[]
  /** Whether the step leaves its strokes with their fill. A contour of a shape with counters is drawn without. */
  filled: boolean
}

/**
 * A round of strokes as the steps a hand would have made it in: a stroke per
 * contour, and after the last contour of every shape with counters the step
 * that fills it. Undone, a shape so loses its fill before it loses a counter,
 * and the fill never covers a hole on the way back either.
 */
export function roundSteps(strokes: Stroke[]): RoundStep[] {
  const steps: RoundStep[] = []
  for (const stroke of strokes) {
    // The contours that take their fill together with this one.
    const shape = strokes.filter((other) => other.fillFrom === stroke.fillFrom && other.style.fill !== 'none')
    const late = shape.length > 1
    steps.push({ kind: 'stroke', strokes: [stroke], filled: !late })
    if (late && stroke.fillFrom === stroke.drawTo) steps.push({ kind: 'fill', strokes: shape, filled: true })
  }
  return steps
}

/** How many steps `roundSteps` gives for a logo, known before its strokes have their times. */
export function countRoundSteps(fitted: FittedLogo, settings: Pick<Settings, 'fill' | 'strokeSize'>): number {
  const fills = contourFills(fitted.contours, settings)
  const filledLate = fitted.contours.filter((contour, i) => contour.depth % 2 === 0 && fills[i] !== 'none' && fitted.contours.some((other) => other.parent === i && other.depth % 2 === 1))
  return fitted.contours.length + filledLate.length
}
