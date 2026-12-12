import type { Pt } from './trace'

/** Small, pure helpers for scenes. Nothing here keeps state between frames. */

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Progress of `t` through the window [from, to], clamped to 0 – 1. */
export const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from))

export const easeInOut = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2)
export const easeOut = (v: number) => 1 - (1 - v) ** 3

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

export const round1 = (v: number) => Math.round(v * 10) / 10
