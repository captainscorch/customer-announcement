import type { Settings } from '../lib/settings'
import type { Pt } from './trace'

/** Small, pure helpers for scenes. Nothing here keeps state between frames. */

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Progress of `t` through the window [from, to], clamped to 0 – 1. */
export const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from))

/** tldraw's default camera easing (`easeInOutCubic`), for Canvas's tilt; peaks at 3× its mean, too spiky for cursors. */
export const easeInOut = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2)
/** Sine in and out: the one fade of a video, the sketch that resolves into the logo. */
export const easeSine = (v: number) => (1 - Math.cos(Math.PI * v)) / 2

/** A hand from rest to rest: minimum jerk, `10k³ − 15k⁴ + 6k⁵`, peaking at 1.875× its mean (a cubic ease peaks at 3×). */
export const hand = (v: number) => v * v * v * (10 + v * (6 * v - 15))
/**
 * A rest to rest ease of any `order`, `hand` at 2: the smoothstep of that order, the regularized incomplete beta
 * I(v; n + 1, n + 1). Speed and acceleration are zero at both ends, so it joins a rest without a kink, and the
 * higher the order the slower it sets off and the faster its middle: the peak is (2n + 1)! / (n!² 4ⁿ) × its mean.
 */
export function restToRest(order: number): { ease: (v: number) => number; peak: number } {
  const n = 2 * order + 1
  const choose = (k: number) => {
    let c = 1
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i
    return c
  }
  const terms = Array.from({ length: order + 1 }, (_, i) => ({ k: order + 1 + i, c: choose(order + 1 + i) }))
  return {
    ease: (v: number) => terms.reduce((sum, { k, c }) => sum + c * v ** k * (1 - v) ** (n - k), 0),
    peak: (choose(order) * (order + 1)) / 2 ** (2 * order),
  }
}
/** The first half of the hand curve: from rest up to full speed. For a cursor that leaves the picture and does not stop at its edge. */
export const leaving = (v: number) => 2 * hand(v / 2)
/** The second half: in at full speed and to rest. */
export const arriving = (v: number) => 2 * hand(0.5 + v / 2) - 1
/** Dragged in from outside: half the way at full speed, then to rest; 3/4 the time of a rest-to-rest move at that peak. */
export const entering = (v: number) => (v < ENTER ? (v / ENTER) * 0.5 : 0.5 + 0.5 * arriving((v - ENTER) / (1 - ENTER)))
/** The share of its time `entering` goes at full speed: where that speed equals the one `arriving` starts with. */
const ENTER = 0.5 / (0.5 + 0.5 * 1.875)
/** A steady pull with a soft start and stop: a selection dragged over the logo, a part pulled to size. */
export const steady = (v: number) => v * 0.6 + hand(v) * 0.4
/** Peak speed of a pace over its mean. `leaving` and `arriving` peak like `hand`. */
export const PEAK = { hand: 1.875, steady: 1.35, entering: 0.5 + 0.5 * 1.875 }

/**
 * How the speed setting changes a hand; the loop stays 8 s.
 * - `haste`: share of the speed limit a cursor travels at (calm 70 %).
 * - `swing`: share of the hand curve in the pen's pace (calm peaks 13 % over its mean, lively 53 %).
 * - `lift`: seconds the pen rests after closing a contour (none when calm).
 */
export const TEMPO: Record<Settings['speed'], { haste: number; swing: number; lift: number }> = {
  calm: { haste: 0.7, swing: 0.15, lift: 0 },
  normal: { haste: 0.85, swing: 0.35, lift: 0.05 },
  lively: { haste: 1, swing: 0.6, lift: 0.11 },
}

export const lerp = (a: number, b: number, k: number) => a + (b - a) * k

export function lerpPt(a: Pt, b: Pt, k: number): Pt {
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) }
}

/** The point at fraction `p` of a closed loop, counted in points, not in distance. */
export function pointOnLoop(points: Pt[], p: number): Pt {
  const f = clamp01(p) * points.length
  const i = Math.floor(f)
  return lerpPt(points[i % points.length], points[(i + 1) % points.length], f - i)
}

/** The point at fraction `p` (by distance) of an open polyline. */
export function pointOnPath(points: Pt[], p: number): Pt {
  if (points.length === 1) return points[0]
  const lengths: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    lengths.push(d)
    total += d
  }
  let target = clamp01(p) * total
  for (let i = 0; i < lengths.length; i++) {
    if (target <= lengths[i] || i === lengths.length - 1) {
      return lerpPt(points[i], points[i + 1], lengths[i] ? Math.min(1, target / lengths[i]) : 0)
    }
    target -= lengths[i]
  }
  return points[points.length - 1]
}

/** The first fraction `p` of a closed loop, its last point interpolated so a stroke grows smoothly. */
export function partialLoop(points: Pt[], p: number): Pt[] {
  if (p >= 1) return [...points, points[0]]
  const f = clamp01(p) * points.length
  const whole = Math.floor(f)
  const out = points.slice(0, whole + 1)
  out.push(lerpPt(points[whole], points[(whole + 1) % points.length], f - whole))
  return out
}

/** Speed limits in stage CSS px per second: a 1080p export has 1.5 px per CSS px (short side 720). */
export const SPEED = {
  /** A cursor on its way somewhere peaks at 1700 px/s in a 1080p export: under 60 px per frame at 30 fps, with air for the arc of its path. */
  cursor: 1700 / 1.5,
  /** Nothing moves more than 60 px per frame of a 1080p export. */
  cap: 1800 / 1.5,
}
/** No move of a cursor is shorter than this, in seconds: below it a move reads as a jump. */
const MIN_MOVE = 0.3

export const distance = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)

/**
 * The seconds a move of `length` CSS px takes so its peak stays under `limit`: a long way takes longer, never faster.
 *
 * @param peak Peak speed of the move's pace over its mean, see `PEAK`.
 */
export function moveTime(length: number, min = MIN_MOVE, limit = SPEED.cursor, peak = PEAK.hand): number {
  return Math.max(min, (peak * length) / limit)
}

/** The seconds a hand takes from `a` to `b`, see `moveTime`. */
export function travelTime(a: Pt, b: Pt, min = MIN_MOVE, limit = SPEED.cursor, peak = PEAK.hand): number {
  return moveTime(distance(a, b), min, limit, peak)
}

/** From a to b at eased progress `e`, in a slight arc instead of a ruled line. `bow` is the arc's height as a share of the way. */
export function arc(a: Pt, b: Pt, e: number, bow = 0.1): Pt {
  const lift = Math.sin(Math.PI * e) * bow
  return { x: lerp(a.x, b.x, e) - (b.y - a.y) * lift, y: lerp(a.y, b.y, e) + (b.x - a.x) * lift }
}

/** From a to b the way a hand moves a mouse: on the hand curve, and in a slight arc. */
export function glide(a: Pt, b: Pt, k: number, bow = 0.1): Pt {
  return arc(a, b, hand(clamp01(k)), bow)
}

/** The bow of a way from `a` to `b` that bends away from `centre`: for a cursor that steps around the logo, not across it. */
export function bowAround(a: Pt, b: Pt, centre: Pt, bow = 0.16): number {
  // A positive bow lifts the way toward (-(b.y - a.y), b.x - a.x).
  const toward = (centre.x - (a.x + b.x) / 2) * -(b.y - a.y) + (centre.y - (a.y + b.y) / 2) * (b.x - a.x)
  return toward > 0 ? -bow : bow
}

/** One move of a cursor: from `a` to `b` between two seconds. */
export interface Leg {
  from: number
  to: number
  a: Pt
  b: Pt
  /** Defaults to a slight arc; 0 for a ruled line. */
  bow?: number
  /** Defaults to `hand`. */
  pace?: (k: number) => number
}

/** The cursor on a path of moves: it waits where the last move ended, and at the first one's start before that. */
export function along(legs: Leg[], s: number): Pt {
  let at = legs[0].a
  for (const leg of legs) {
    if (s < leg.from) break
    at = arc(leg.a, leg.b, (leg.pace ?? hand)(span(s, leg.from, leg.to)), leg.bow)
  }
  return at
}

/** The 0.4 s cross-fade from sketch to logo (logo up over the first 70 %, strokes out over the last 60 %); the only fade. */
export function resolveFade(k: number): { sketch: number; logo: number } {
  return { sketch: 1 - easeSine(span(k, 0.4, 1)), logo: easeSine(span(k, 0, 0.7)) }
}

/** A logo's clear space as a share of its height. */
export const CLEAR_SHARE = 0.25

/** The space a logo keeps free around itself: a quarter of its height. No resting cursor or name tag stands inside it. */
export const clearSpace = (logo: { h: number }) => Math.max(14, logo.h * CLEAR_SHARE)

export const round1 = (v: number) => Math.round(v * 10) / 10
