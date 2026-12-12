import type { LogoTrace } from '../../trace'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** One piece of the logo that a collaborator brings to the canvas. */
export interface LogoPart {
  /** Indices into `trace.contours`: outlines together with everything they enclose. */
  contours: number[]
  /** The part's ink with its antialiased fringe, as fractions of the logo's width and height. */
  box: Box
  /** Share of the logo's ink, 0 – 1. */
  share: number
}

/** A gap narrower than this (trace pixels, or this share of the long side) is kerning, not a place to cut. */
const MIN_GAP = 3
const MIN_GAP_SHARE = 0.003
/** A part smaller than this share of the ink is a dot or a trademark sign, nothing to hand to a person. */
const MIN_SHARE = 0.12
/** Antialiasing reaches about a pixel past the traced edge. Half the smallest gap, so parts never overlap. */
const FRINGE = 1.5

interface Component {
  contours: number[]
  ink: number
  /** minX, minY, maxX, maxY in trace pixels. */
  bounds: [number, number, number, number]
}

const cache = new WeakMap<LogoTrace, LogoPart[]>()

/**
 * Cut a logo into up to three parts, only where the logo itself has a gap:
 * an empty column or row between letters or shapes. The cuts are the ones
 * that share the ink most evenly (Google → Go · og · le). A second cut may
 * run the other way, so a mark above a wordmark comes apart as well.
 *
 * A logo without such a gap, a single mark, is never sliced: it comes back
 * as one part.
 */
export function cutLogo(trace: LogoTrace): LogoPart[] {
  const hit = cache.get(trace)
  if (hit) return hit

  const components = inkComponents(trace)
  const total = inkOf(components) || 1
  const minGap = Math.max(MIN_GAP, Math.max(trace.width, trace.height) * MIN_GAP_SHARE)

  let best: Component[][] = [components]
  let bestScore = Infinity
  const consider = (groups: Component[][]) => {
    const shares = groups.map((group) => inkOf(group) / total)
    if (Math.min(...shares) < MIN_SHARE) return
    // More parts win; between equals, the more even split.
    const score = shares.reduce((sum, share) => sum + (share - 1 / groups.length) ** 2, 0)
    if (groups.length > best.length || (groups.length === best.length && score < bestScore)) {
      best = groups
      bestScore = score
    }
  }
  for (const [before, after] of splits(components, minGap)) {
    consider([before, after])
    for (const [a, b] of splits(before, minGap)) consider([a, b, after])
    for (const [a, b] of splits(after, minGap)) consider([before, a, b])
  }

  // Nothing traced (a logo of specks): one part, the whole image.
  const whole = { contours: [], box: { x: 0, y: 0, w: 1, h: 1 }, share: 1 }
  const parts = best.map((group): LogoPart => {
    if (!group.length) return whole
    const minX = Math.max(0, Math.min(...group.map((c) => c.bounds[0])) - FRINGE)
    const minY = Math.max(0, Math.min(...group.map((c) => c.bounds[1])) - FRINGE)
    const maxX = Math.min(trace.width, Math.max(...group.map((c) => c.bounds[2])) + FRINGE)
    const maxY = Math.min(trace.height, Math.max(...group.map((c) => c.bounds[3])) + FRINGE)
    return {
      contours: group.flatMap((c) => c.contours).sort((a, b) => a - b),
      box: { x: minX / trace.width, y: minY / trace.height, w: (maxX - minX) / trace.width, h: (maxY - minY) / trace.height },
      share: inkOf(group) / total,
    }
  })
  cache.set(trace, parts)
  return parts
}

const inkOf = (components: Component[]) => components.reduce((sum, c) => sum + c.ink, 0)

/** Connected pieces of ink: every outline with its counters and islands. */
function inkComponents(trace: LogoTrace): Component[] {
  const byOutline = new Map<number, Component>()
  trace.contours.forEach((contour, index) => {
    let root = index
    while (trace.contours[root].parent >= 0) root = trace.contours[root].parent
    let component = byOutline.get(root)
    if (!component) byOutline.set(root, (component = { contours: [], ink: 0, bounds: [Infinity, Infinity, -Infinity, -Infinity] }))
    component.contours.push(index)
    // Counters take ink away, islands inside them add it back.
    component.ink += contour.depth % 2 ? -contour.area : contour.area
    if (index !== root) return
    for (const p of contour.points) {
      if (p.x < component.bounds[0]) component.bounds[0] = p.x
      if (p.y < component.bounds[1]) component.bounds[1] = p.y
      if (p.x > component.bounds[2]) component.bounds[2] = p.x
      if (p.y > component.bounds[3]) component.bounds[3] = p.y
    }
  })
  return [...byOutline.values()]
}

/** Every way to divide the components in two along an empty column (left | right) or row (top | bottom). */
function splits(components: Component[], minGap: number): [Component[], Component[]][] {
  const out: [Component[], Component[]][] = []
  for (const axis of [0, 1] as const) {
    const sorted = [...components].sort((a, b) => a.bounds[axis] - b.bounds[axis])
    if (sorted.length < 2) continue
    let reach = sorted[0].bounds[axis + 2]
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].bounds[axis] - reach >= minGap) out.push([sorted.slice(0, i), sorted.slice(i)])
      reach = Math.max(reach, sorted[i].bounds[axis + 2])
    }
  }
  return out
}
