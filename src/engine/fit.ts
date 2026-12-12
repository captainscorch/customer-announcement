import type { PreparedLogo } from '../lib/logo'
import { pathLength, type LogoTrace, type Pt } from './trace'

export interface FittedContour {
  /** Closed loop in CSS pixels, relative to the logo's top left corner. */
  points: Pt[]
  color: number
  depth: number
  parent: number
  length: number
  area: number
}

export interface FittedLogo {
  width: number
  height: number
  contours: FittedContour[]
}

const cache = new WeakMap<LogoTrace, Map<string, FittedLogo>>()

/**
 * The logo's contours at the size they are drawn at, resampled for tldraw's draw
 * shape. tldraw simulates pen pressure from the distance between points: a
 * full pen width apart is a fast, thin line, closer is slower and thicker. So
 * the points sit closer together in curves than on straights; the stroke
 * swells where a hand would slow down, and because a stroke grows point by
 * point, the pen also moves slower there.
 *
 * @param penSize The size tldraw passes to its freehand engine: stroke width + 1.
 */
export function fitLogo(logo: PreparedLogo, width: number, penSize: number): FittedLogo {
  const { trace } = logo
  const key = `${Math.round(width * 10)}:${penSize}`
  let entries = cache.get(trace)
  if (!entries) cache.set(trace, (entries = new Map()))
  const hit = entries.get(key)
  if (hit) return hit

  const k = width / trace.width
  const fitted: FittedLogo = {
    width,
    height: trace.height * k,
    contours: trace.contours.map((contour) => {
      const scaled = contour.points.map((p) => ({ x: p.x * k, y: p.y * k }))
      const points = resample(scaled, penSize)
      return {
        points,
        color: contour.color,
        depth: contour.depth,
        parent: contour.parent,
        length: pathLength(points),
        area: contour.area * k * k,
      }
    }),
  }

  // A preview and an export stage use two sizes at once; older sizes are not needed again.
  if (entries.size >= 4) entries.delete(entries.keys().next().value!)
  entries.set(key, fitted)
  return fitted
}

/** Point spacing as a share of the pen size. */
const SPACING_STRAIGHT = 1
const SPACING_CURVE = 0.7
/** Limits in CSS pixels, so a thick pen still follows small details. */
const MIN_SPACING = 1.2
const MAX_SPACING = 4.5

function resample(loop: Pt[], penSize: number): Pt[] {
  const dense = uniform(loop, 1)
  const n = dense.length
  if (n < 16) return dense.map(round)

  // Turning per pixel, measured over a short window and smoothed so the stroke width changes gradually.
  const reach = 4
  const turn = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = dense[(i - reach + n) % n]
    const b = dense[i]
    const c = dense[(i + reach) % n]
    let d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)
    if (d > Math.PI) d -= Math.PI * 2
    if (d < -Math.PI) d += Math.PI * 2
    turn[i] = Math.abs(d) / (reach * 2)
  }
  const smooth = new Float32Array(n)
  const blur = 6
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let j = -blur; j <= blur; j++) sum += turn[(i + j + n) % n]
    smooth[i] = sum / (blur * 2 + 1)
  }

  const out: Pt[] = []
  let position = 0
  while (position < n - MIN_SPACING / 2) {
    const i = Math.floor(position)
    const f = position - i
    const a = dense[i]
    const b = dense[(i + 1) % n]
    out.push(round({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }))
    // A turn of 0.1 rad per pixel (a 10 px radius) already counts as a tight curve.
    const tight = Math.min(1, smooth[i] / 0.1)
    const share = SPACING_STRAIGHT + (SPACING_CURVE - SPACING_STRAIGHT) * tight
    position += Math.min(MAX_SPACING, Math.max(MIN_SPACING, penSize * share))
  }
  return out
}

/** Arc-length resampling of a closed loop at a fixed spacing. */
function uniform(loop: Pt[], spacing: number): Pt[] {
  const total = pathLength(loop)
  const count = Math.max(8, Math.round(total / spacing))
  const step = total / count
  const out: Pt[] = []
  let segment = 0
  let segmentStart = 0
  let segmentLength = distance(loop[0], loop[1])
  for (let k = 0; k < count; k++) {
    const target = k * step
    while (segmentStart + segmentLength < target && segment < loop.length - 1) {
      segmentStart += segmentLength
      segment++
      segmentLength = distance(loop[segment], loop[(segment + 1) % loop.length])
    }
    const f = segmentLength === 0 ? 0 : (target - segmentStart) / segmentLength
    const a = loop[segment]
    const b = loop[(segment + 1) % loop.length]
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })
  }
  return out
}

const distance = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)
const round = (p: Pt): Pt => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 })
