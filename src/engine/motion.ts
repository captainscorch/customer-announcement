import type { Pt } from './trace'

/** Small, pure helpers for scenes. Nothing here keeps state between frames. */

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Progress of `t` through the window [from, to], clamped to 0 – 1. */
export const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from))

/**
 * The camera's curve, and tldraw's own default for an animated camera (`EASINGS.easeInOutCubic`):
 * for the Canvas scene's tilt. Its peak is three times its mean speed, which is too much of a
 * spike for a cursor; those take `hand`.
 */
export const easeInOut = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2)
/** Sine in and out: the one fade of a video, the sketch that resolves into the logo. */
export const easeSine = (v: number) => (1 - Math.cos(Math.PI * v)) / 2

/**
 * How a hand moves a mouse from one place of rest to another: the minimum-jerk
 * curve, `10k³ − 15k⁴ + 6k⁵`, close to `cubic-bezier(0.47, 0, 0.53, 1)`. It
 * starts and stops softer than a cubic ease and peaks at 1.875 times its mean
 * speed instead of 3 times. Every cursor path, pen approach and drag takes it.
 */
export const hand = (v: number) => v * v * v * (10 + v * (6 * v - 15))
/** The first half of the hand curve: from rest up to full speed. For a cursor that leaves the picture and does not stop at its edge. */
export const leaving = (v: number) => 2 * hand(v / 2)
/** The second half: in at full speed and to rest. */
export const arriving = (v: number) => 2 * hand(0.5 + v / 2) - 1
/**
 * For what is dragged in from outside the picture: half the way at full
 * speed, then to rest as `arriving` does. It is in motion when it shows up,
 * as a hand that has been pulling it for a while, and takes three quarters of
 * the time a move from rest to rest takes at the same top speed.
 */
export const entering = (v: number) => (v < ENTER ? (v / ENTER) * 0.5 : 0.5 + 0.5 * arriving((v - ENTER) / (1 - ENTER)))
/** The share of its time `entering` goes at full speed: where that speed equals the one `arriving` starts with. */
const ENTER = 0.5 / (0.5 + 0.5 * 1.875)
/** A steady pull with a soft start and stop: the pen along a contour, a selection dragged over the logo. */
export const steady = (v: number) => v * 0.6 + hand(v) * 0.4
/** Peak speed of a pace over its mean. `leaving` and `arriving` peak like `hand`. */
export const PEAK = { hand: 1.875, steady: 1.35, entering: 0.5 + 0.5 * 1.875 }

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

/**
 * The first fraction `p` of a closed loop. The last point is interpolated, so a
 * stroke grows smoothly instead of point by point. At `p = 1` the loop is closed.
 */
export function partialLoop(points: Pt[], p: number): Pt[] {
  if (p >= 1) return [...points, points[0]]
  const f = clamp01(p) * points.length
  const whole = Math.floor(f)
  const out = points.slice(0, whole + 1)
  out.push(lerpPt(points[whole], points[(whole + 1) % points.length], f - whole))
  return out
}

/**
 * Speed limits, in CSS pixels of the stage per second. The stage's short side
 * is 720 CSS pixels, so a 1080p export has 1.5 pixels per CSS pixel and these
 * are the review's figures divided by 1.5.
 */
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
 * The seconds a move of `length` CSS pixels takes, so that its fastest moment
 * stays under `limit`. Scenes set a move's duration by this instead of by the
 * beat: a long way takes longer, never faster.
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

/**
 * The cross-fade from the sketch to the real logo, 0.4 s in every scene: the
 * logo comes up over the first 70 %, the strokes go over the last 60 %. tldraw
 * itself never fades; this is the one place a video does, as tldraw's own
 * announcement posts do.
 */
export function resolveFade(k: number): { sketch: number; logo: number } {
  return { sketch: 1 - easeSine(span(k, 0.4, 1)), logo: easeSine(span(k, 0, 0.7)) }
}

/** A hop of a resting cursor: 60 to 160 px of a 1080p export, in half a second. */
const HOP = { min: 60 / 1.5, max: 160 / 1.5, time: 0.5 }

/** Where a resting cursor stands and when it hops on. `times[i]` is the second the hop from `spots[i]` to `spots[i + 1]` starts. */
export interface Rest {
  spots: Pt[]
  times: number[]
}

/**
 * A waiting hand does not hover in place and does not sway: it rests, and now
 * and then it moves the mouse a little and rests again. From `base` the cursor
 * hops at each of `times` to a spot near by, 60 to 160 px away from where it
 * stands, that `allowed` accepts (outside the logo's clear space, inside the
 * picture). `who` gives every cursor a path of its own; nothing is random.
 */
export function planRest(base: Pt, who: number, times: number[], allowed: (p: Pt) => boolean): Rest {
  const spots = [base]
  const kept: number[] = []
  times.forEach((time, i) => {
    const here = spots[spots.length - 1]
    // Candidates around the base, so the cursor wanders about its place and never off.
    for (let attempt = 0; attempt < 16; attempt++) {
      const angle = (who * 2.1 + i * 2.4 + attempt * 0.9) % (Math.PI * 2)
      const radius = attempt % 4 === 3 ? 0 : 34 + ((who * 17 + i * 29 + attempt * 13) % 30)
      const spot = { x: Math.round(base.x + Math.cos(angle) * radius), y: Math.round(base.y + Math.sin(angle) * radius * 0.7) }
      const d = distance(here, spot)
      if (d < HOP.min || d > HOP.max || !allowed(spot)) continue
      spots.push(spot)
      kept.push(time)
      return
    }
    // No room for a hop from here: the cursor rests through this one.
  })
  return { spots, times: kept }
}

/** Where the resting cursor is at second `s`. */
export function restAt(rest: Rest, s: number): Pt {
  let at = rest.spots[0]
  for (let i = 0; i < rest.times.length && s > rest.times[i]; i++) {
    at = glide(rest.spots[i], rest.spots[i + 1], span(s, rest.times[i], rest.times[i] + HOP.time), 0.14)
  }
  return at
}

/** Where the resting cursor stands once all its hops are done. */
export const restEnd = (rest: Rest): Pt => rest.spots[rest.spots.length - 1]

/** The space a logo keeps free around itself: a quarter of its height. No resting cursor or name tag stands inside it. */
export const clearSpace = (logo: { h: number }) => Math.max(14, logo.h * 0.25)

export const round1 = (v: number) => Math.round(v * 10) / 10
