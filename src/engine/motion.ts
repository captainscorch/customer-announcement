import type { Settings } from '../lib/settings'
import { FPS } from '../lib/types'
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
/**
 * A rest to rest pace whose speed is `k^p (1 − k)^q`: fastest at `p / (p + q)` of its time, so with `p < q` it sets
 * off quickly and lands long, as a hand does on its way to a target. Tabulated once; `peak` is its top speed over
 * its mean.
 */
function reaching(p: number, q: number): { pace: (k: number) => number; peak: number } {
  const steps = 1024
  const sum = new Float64Array(steps + 1)
  for (let i = 0; i < steps; i++) {
    let part = 0
    for (let j = 0; j < 8; j++) {
      const k = (i + (j + 0.5) / 8) / steps
      part += k ** p * (1 - k) ** q
    }
    sum[i + 1] = sum[i] + part / 8 / steps
  }
  const total = sum[steps]
  const mode = p / (p + q)
  return {
    pace(k) {
      if (k <= 0) return 0
      if (k >= 1) return 1
      const f = k * steps
      const i = Math.floor(f)
      return (sum[i] + (sum[i + 1] - sum[i]) * (f - i)) / total
    },
    peak: (mode ** p * (1 - mode) ** q) / total,
  }
}
const REACH = reaching(1.25, 2)
const LUNGE = reaching(0.9, 1.15)
/**
 * A hand on its way to a place: fastest 38 % into the move, then a long landing. It peaks at 1.78 times its mean,
 * under `hand`'s 1.875, so a move timed for `hand` (`moveTime`) keeps its limit on this pace, bow included.
 */
export const reach = REACH.pace
/** A marquee eases in and out for this long at either end: 3.5 frames. */
const SWEEP = 3.5 / FPS
/**
 * The pace of a marquee dragged for `seconds`: one speed across, eased in and out at its ends (`SWEEP`, a quarter of
 * its time at most). It peaks at `seconds / (seconds − SWEEP)` times its mean, 1.33 at most, under `steady`'s 1.35.
 */
export function sweep(seconds: number): (k: number) => number {
  const end = Math.min(SWEEP / seconds, 0.25)
  const top = 1 / (1 - end)
  // The way done `k` into an end: the speed rises on a sine from rest to `top`.
  const eased = (k: number) => top * (k / 2 - (end / (2 * Math.PI)) * Math.sin((Math.PI * k) / end))
  return (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k < end ? eased(k) : k > 1 - end ? 1 - eased(1 - k) : top * (k - end / 2))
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
export const PEAK = { hand: 1.875, steady: 1.35, entering: 0.5 + 0.5 * 1.875, reach: REACH.peak }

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

/** A number from 0 to 1 that only depends on `parts`: what a hand does differently from one move to the next, the same in every frame. */
export function chance(...parts: number[]): number {
  let hash = 2166136261
  for (const part of parts) {
    hash ^= Math.round(part * 8)
    hash = Math.imul(hash, 16777619)
    hash ^= hash >>> 13
  }
  hash = Math.imul(hash ^ (hash >>> 15), 2246822519)
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296
}

/** A picture's box, for ways that should stay inside it. */
interface Room {
  x: number
  y: number
  w: number
  h: number
}

/** How far a free way bows to the side, as a share of its length: no two ways the same, none a ruled line. */
const SWAY = { least: 0.04, most: 0.14 }

/**
 * The bow of a free way from `a` to `b`: 4 to 14 % of its length, to either side, picked by the way's own two ends,
 * so it is the same in every frame and different for every way. Where the bow's top would leave `room`, the other
 * side is taken, then the flattest bow.
 */
export function sway(a: Pt, b: Pt, room?: Room): number {
  const size = SWAY.least + (SWAY.most - SWAY.least) * chance(a.x, a.y, b.x, b.y, 1)
  const side = chance(a.x, a.y, b.x, b.y, 2) < 0.5 ? -1 : 1
  if (!room) return side * size
  const inside = (p: Pt) => p.x >= room.x && p.x <= room.x + room.w && p.y >= room.y && p.y <= room.y + room.h
  // A way whose middle is outside is on its way out or in: its bow is nobody's to keep inside.
  if (!inside(lerpPt(a, b, 0.5))) return side * size
  const fits = (bow: number) => [0.25, 0.5, 0.75].every((e) => inside(arc(a, b, e, bow)))
  return [side * size, -side * size, side * SWAY.least, -side * SWAY.least].find(fits) ?? 0
}

/**
 * A long way ends a little past its place and comes back: `past` px of a 1080p export beyond it, `settle` seconds to
 * come back (4 frames). Only a way of at least `length` CSS px with the time for it: the way before the settle must
 * not peak higher than `hand` would over the whole time, so no way is faster for it.
 */
const OVERSHOOT = { past: [3, 5], settle: 4 / 30, length: 300 }

/**
 * How far a way of `length` CSS px in `seconds` goes past its end, as a share of the way; 0 for a way too short or
 * too quick for it.
 *
 * @param pick 0 to 1: where between the least and the most this way's overshoot lies.
 */
export function overshoot(length: number, seconds: number, pick: number): number {
  if (length < OVERSHOOT.length || seconds <= OVERSHOOT.settle) return 0
  const past = lerp(OVERSHOOT.past[0], OVERSHOOT.past[1], pick) / 1.5 / length
  const landed = 1 - OVERSHOOT.settle / seconds
  // 2 % for what the bow adds to the speed at the pace's peak.
  return (LUNGE.peak * (1 + past) * 1.02) / landed <= PEAK.hand ? past : 0
}

/**
 * A free way of a cursor from `a` to `b` at share `k` of its `seconds`: on `reach`, in a bow of its own (`sway`), and
 * where the way is long a few pixels past `b` before it settles there (`overshoot`). At `k = 1` it is exactly at `b`.
 * `bow` and `past` default to what the two ends give; pass them where an end moves while the way is flown.
 */
export function hop(a: Pt, b: Pt, k: number, seconds: number, bow = sway(a, b), past = overshoot(distance(a, b), seconds, chance(a.x, a.y, b.x, b.y, 3))): Pt {
  const u = clamp01(k)
  if (!past) return arc(a, b, reach(u), bow)
  // Up to the far point and to rest there, then back to `b`.
  const landed = 1 - OVERSHOOT.settle / seconds
  const e = u < landed ? (1 + past) * LUNGE.pace(u / landed) : 1 + past * (1 - easeSine((u - landed) / (1 - landed)))
  return arc(a, b, e, bow)
}

/** One move of a cursor: from `a` to `b` between two seconds. */
export interface Leg {
  from: number
  to: number
  a: Pt
  b: Pt
  /** A free way bows by `sway`; a number sets the bow, and 0 is a ruled line: a drag, a pull, a push. */
  bow?: number
  /** Defaults to `hop` for a way with a bow, and to `hand` for a ruled line, whose shape moves by the same curve. */
  pace?: (k: number) => number
}

/**
 * The cursor on a path of moves: it waits where the last move ended, and at the first one's start before that.
 *
 * @param room The picture's box: free ways keep their bow inside it (`sway`).
 */
export function along(legs: Leg[], s: number, room?: Room): Pt {
  let at = legs[0].a
  for (const leg of legs) {
    if (s < leg.from) break
    const k = span(s, leg.from, leg.to)
    if (leg.pace || leg.bow === 0) at = arc(leg.a, leg.b, (leg.pace ?? hand)(k), leg.bow)
    else at = hop(leg.a, leg.b, k, leg.to - leg.from, leg.bow ?? sway(leg.a, leg.b, room))
  }
  return at
}

/**
 * A hand at rest is never dead still: `radius` px of a 1080p export around its place, a slow wander. It comes on
 * over `ease` frames after the cursor has stopped and is gone as long before it sets off. Toward the loop's seam it
 * fades out over `seam.fade` seconds and nothing drifts within `seam.still` seconds of it, on either side, so the
 * loop comes to a full stop around its first frame and wakes from it as slowly.
 */
const IDLE = { radius: [1, 2], ease: 12, seam: { still: 0.4, fade: 0.6 } }

/** How much of its drift a resting hand shows at second `s` of the loop: none around the seam, all of it away from it. */
export const awake = (s: number, loop: number) => hand(span(Math.min(s, loop - s), IDLE.seam.still, IDLE.seam.still + IDLE.seam.fade))

/**
 * Cursor `who` at second `s`, with a resting hand's drift where it rests (`IDLE`). Still a function of `s` alone:
 * whether the cursor rests is read from where `at` puts it in the frames around `s`.
 *
 * @param at Where the cursor is at a second of the loop, 0 to `loop`.
 */
export function idling(at: (q: number) => Pt, s: number, who: number, loop: number): Pt {
  const here = at(s)
  const seam = awake(s, loop)
  if (seam <= 0) return here
  const there = (q: number) => at(((q % loop) + loop) % loop)
  const rests = (q: number) => {
    const p = there(q)
    return Math.abs(p.x - here.x) + Math.abs(p.y - here.y) < 0.02
  }
  // How many frames the cursor has stood here, and will: the fewer of the two.
  let still = 0
  while (still < IDLE.ease && rests(s - (still + 1) / FPS) && rests(s + (still + 1) / FPS)) still++
  if (!still) return here
  const size = (hand(Math.min(1, still / IDLE.ease)) * seam * lerp(IDLE.radius[0], IDLE.radius[1], chance(who, 1))) / 1.5
  // Whole turns per loop, so the drift closes with it; two rates, so it is no circle.
  const turn = (rate: number, salt: number) => Math.sin(2 * Math.PI * ((rate * s) / loop + chance(who, salt)))
  return { x: here.x + size * turn(3 + Math.floor(chance(who, 2) * 3), 3), y: here.y + size * 0.8 * turn(2 + Math.floor(chance(who, 4) * 3), 5) }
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
