import type { TLDefaultFillStyle } from 'tldraw'
import type { Settings } from '../lib/settings'
import type { FittedContour, FittedLogo } from './fit'
import { clamp01, distance, steady } from './motion'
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
  style: StrokeStyle
  /** Where the pen comes from: the start of the stroke before, or null for the first one. */
  from: Pt | null
  /** The pen sets out for the stroke, starts it and lifts off. In the unit of the window they were planned for. */
  travelFrom: number
  drawFrom: number
  drawTo: number
  /** How much of the contour is drawn at `t`, 0 – 1. */
  progress(t: number): number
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
}

/**
 * Lifted off, the pen crosses to the next contour a little slower than it
 * draws: its way there is a move from rest to rest, which peaks higher than
 * the steady pace of a stroke. At 1.4 times the time the two peaks meet.
 */
const PEN_UP = 1.4

const plans = new WeakMap<FittedLogo, Map<string, Stroke[]>>()

/**
 * Give contours a style and a time slot. A stroke's time follows its number
 * of points, so curves take longer, with a floor so a dot is not a single
 * frame. The way to a stroke takes time by its length: the pen does not jump
 * across the logo in the frame it would have for a hop to the next counter.
 * Cached: a plan only depends on the fitted logo, the window and a few
 * settings.
 */
export function planStrokes(fitted: FittedLogo, settings: Settings, window: StrokeWindow): Stroke[] {
  const { from, to, approach } = window
  const indices = window.indices ?? fitted.contours.map((_, index) => index)
  const key = [from, to, approach, indices.join('.'), settings.strokeSize, settings.fill, settings.dash, settings.colorSource, settings.paletteColor].join()
  let cached = plans.get(fitted)
  if (!cached) plans.set(fitted, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const fills = contourFills(fitted.contours, settings)
  const contours = indices.map((index) => fitted.contours[index])
  const draws = contours.map((contour) => Math.max(contour.points.length, 48))
  // The pen's mean step from point to point, so a way across is weighed like a stroke of its length.
  const step = contours.reduce((sum, contour) => sum + contour.length, 0) / Math.max(1, contours.reduce((sum, contour) => sum + contour.points.length, 0)) || 1
  const ways = contours.map((contour, i) => (i ? (PEN_UP * distance(contours[i - 1].points[0], contour.points[0])) / step : 0))
  const total = draws.reduce((sum, weight) => sum + weight, 0) + ways.reduce((sum, weight) => sum + weight, 0)
  const unit = (to - from) / (total || 1)

  let cursor = from
  const strokes = indices.map((index, i): Stroke => {
    const contour = contours[i]
    const travelFrom = i === 0 ? (approach ?? cursor) : cursor
    const drawFrom = cursor + ways[i] * unit
    const drawTo = drawFrom + draws[i] * unit
    cursor = drawTo
    return {
      index,
      contour,
      style: { color: strokeColor(settings, contour.color), fill: fills[index], dash: settings.dash, size: settings.strokeSize },
      from: i ? contours[i - 1].points[0] : null,
      travelFrom,
      drawFrom,
      drawTo,
      // Mostly even, with a soft start and stop.
      progress: (t) => {
        return steady(clamp01((t - drawFrom) / (drawTo - drawFrom)))
      },
    }
  })

  // A preview and an export stage plan for two sizes at once; older plans are not needed again.
  if (cached.size >= 12) cached.delete(cached.keys().next().value!)
  cached.set(key, strokes)
  return strokes
}
