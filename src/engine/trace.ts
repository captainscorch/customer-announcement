/**
 * Logo → contours, traced from the alpha mask of the trimmed raster (marching squares).
 * Works on pixels only, so SVG and PNG take the same path. Deterministic: the same
 * image always gives the same contours in the same order.
 */

export interface Pt {
  x: number
  y: number
}

export interface Contour {
  /** Closed loop in trace pixels, roughly one point per pixel. */
  points: Pt[]
  /** Index into `LogoTrace.colors`: the ink next to this contour. */
  color: number
  /** Nesting depth: 0 = outline, 1 = counter (the inside of an "o"), 2 = island inside a counter, … */
  depth: number
  /** Index of the contour that encloses this one, -1 for outlines. */
  parent: number
  /** Enclosed area in trace pixels². */
  area: number
  /** Perimeter in trace pixels. */
  length: number
}

export interface LogoTrace {
  /** Size of the raster the contours were traced on. */
  width: number
  height: number
  /** Drawing order: outlines left to right, each followed by what it encloses. */
  contours: Contour[]
  /** The logo's exact ink colours, most used first. */
  colors: string[]
  /** Where words meet, as text recognition read the logo (`src/lib/ocr.ts`). Absent when nothing was read. */
  breaks?: WordBreak[]
}

/** A place between two words, or between a lower and an upper case letter, in trace pixels along x. */
export interface WordBreak {
  /** Middle of the space between the two letters. */
  x: number
  /** Right edge of the letter before, left edge of the letter after. */
  from: number
  to: number
  kind: 'space' | 'case'
}

/**
 * The strongest word break inside the empty columns from `from` to `to`, or null. A gap matches a break whose
 * space between the letters overlaps it: the recognizer's boxes are a pixel or two off the traced ink.
 */
export function breakIn(trace: LogoTrace, from: number, to: number): WordBreak | null {
  const slack = Math.max(2, trace.width * 0.004)
  let best: WordBreak | null = null
  for (const b of trace.breaks ?? []) {
    if (Math.min(b.to, to) + slack < Math.max(b.from, from) && !(b.x >= from - slack && b.x <= to + slack)) continue
    if (!best || (b.kind === 'space' && best.kind === 'case')) best = b
  }
  return best
}

/** Longest side of the mask. About one mask pixel per output pixel at the largest logo size. */
const TRACE_SIZE = 1000
const THRESHOLD = 128
/** Colours closer than this (RGB distance) share one palette entry. */
const COLOR_MERGE_DISTANCE = 40
/**
 * How many of a logo's colours the pen has. Four used to be all, one row of tldraw's colour grid, and a logo of ten
 * colours was drawn in the nearest of its four most used ones: an orange part in brown. The style panel is not in the
 * picture, so nothing shows how many there are.
 */
export const MAX_LOGO_COLORS = 12

export function traceLogo(image: HTMLCanvasElement): LogoTrace {
  const scale = Math.min(1, TRACE_SIZE / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, width, height)
  const { data } = ctx.getImageData(0, 0, width, height)

  const alpha = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(y * width + x) * 4 + 3])
  const hexAt = (x: number, y: number) => {
    const i = (y * width + x) * 4
    return '#' + [data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')
  }

  // Specks below this size are antialiasing noise, not shapes worth a stroke.
  const minArea = Math.max(12, width * height * 0.00002)
  const loops = marchingSquares(alpha, width, height)
    .map((points) => ({ points, area: Math.abs(signedArea(points)), box: boundsOf(points) }))
    .filter((loop) => loop.area >= minArea)

  // Nesting: a loop sits inside every loop that contains one of its points.
  const nested = loops.map((loop, i) => {
    let depth = 0
    let parent = -1
    let parentArea = Infinity
    for (let j = 0; j < loops.length; j++) {
      if (i === j) continue
      const other = loops[j]
      if (other.area <= loop.area || !boxContains(other.box, loop.points[0])) continue
      if (!pointInPolygon(loop.points[0], other.points)) continue
      depth++
      if (other.area < parentArea) {
        parentArea = other.area
        parent = j
      }
    }
    return { ...loop, depth, parent }
  })

  // The exact ink colour next to each loop, by majority of fully opaque pixels beside the path.
  const rawColors = nested.map((loop) => {
    const votes = new Map<string, number>()
    const step = Math.max(1, Math.floor(loop.points.length / 96))
    for (let i = 0; i < loop.points.length; i += step) {
      const a = loop.points[i]
      const b = loop.points[(i + 1) % loop.points.length]
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const nx = -(b.y - a.y) / len
      const ny = (b.x - a.x) / len
      for (const side of [2.5, -2.5]) {
        const px = Math.round(a.x + nx * side - 0.5)
        const py = Math.round(a.y + ny * side - 0.5)
        if (alpha(px, py) < 250) continue
        const hex = hexAt(px, py)
        votes.set(hex, (votes.get(hex) ?? 0) + 1)
      }
    }
    return [...votes.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? '#000000'
  })

  const lengths = nested.map((loop) => pathLength(loop.points))
  const colors = buildPalette(rawColors, lengths)

  // Drawing order: outlines left to right, each followed by its counters and islands.
  const order: number[] = []
  const byLeftEdge = (a: number, b: number) => nested[a].box.minX - nested[b].box.minX || nested[b].area - nested[a].area
  const visit = (index: number) => {
    order.push(index)
    nested
      .map((loop, i) => (loop.parent === index ? i : -1))
      .filter((i) => i >= 0)
      .sort(byLeftEdge)
      .forEach(visit)
  }
  nested
    .map((loop, i) => (loop.parent === -1 ? i : -1))
    .filter((i) => i >= 0)
    .sort(byLeftEdge)
    .forEach(visit)

  const position = new Map(order.map((index, i) => [index, i]))
  const contours: Contour[] = order.map((index) => {
    const loop = nested[index]
    return {
      points: startAtTopLeft(loop.points),
      color: nearestColor(colors, rawColors[index]),
      depth: loop.depth,
      parent: loop.parent === -1 ? -1 : position.get(loop.parent)!,
      area: loop.area,
      length: lengths[index],
    }
  })

  return { width, height, contours, colors }
}

/** Merge near-identical colours, keep the most used ones. */
function buildPalette(colors: string[], weights: number[]): string[] {
  const usage = new Map<string, number>()
  colors.forEach((hex, i) => usage.set(hex, (usage.get(hex) ?? 0) + weights[i]))
  const sorted = [...usage.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const palette: string[] = []
  for (const [hex] of sorted) {
    if (palette.some((kept) => colorDistance(kept, hex) < COLOR_MERGE_DISTANCE)) continue
    palette.push(hex)
    if (palette.length === MAX_LOGO_COLORS) break
  }
  return palette.length ? palette : ['#000000']
}

function nearestColor(palette: string[], hex: string): number {
  let best = 0
  for (let i = 1; i < palette.length; i++) {
    if (colorDistance(palette[i], hex) < colorDistance(palette[best], hex)) best = i
  }
  return best
}

function colorDistance(a: string, b: string): number {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16))
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16))
  return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2])
}

/** Closed iso-lines of the alpha mask at THRESHOLD, with sub-pixel edge positions. */
function marchingSquares(alpha: (x: number, y: number) => number, w: number, h: number): Pt[][] {
  // Edge ids: horizontal edge (i,j)→(i+1,j) is even, vertical edge (i,j)→(i,j+1) is odd.
  // Nodes sit on pixel centres, padded by one so every contour closes.
  const stride = w + 2
  const edgeId = (i: number, j: number, vertical: 0 | 1) => ((j + 1) * stride + (i + 1)) * 2 + vertical
  const points = new Map<number, Pt>()
  const segments: [number, number][] = []
  const segmentsAtEdge = new Map<number, number[]>()

  const addPoint = (id: number, ax: number, ay: number, bx: number, by: number) => {
    if (points.has(id)) return
    const va = alpha(ax, ay)
    const vb = alpha(bx, by)
    const f = va === vb ? 0.5 : (THRESHOLD - va) / (vb - va)
    points.set(id, { x: ax + (bx - ax) * f + 0.5, y: ay + (by - ay) * f + 0.5 })
  }

  for (let j = -1; j < h; j++) {
    for (let i = -1; i < w; i++) {
      const tl = alpha(i, j) >= THRESHOLD ? 8 : 0
      const tr = alpha(i + 1, j) >= THRESHOLD ? 4 : 0
      const br = alpha(i + 1, j + 1) >= THRESHOLD ? 2 : 0
      const bl = alpha(i, j + 1) >= THRESHOLD ? 1 : 0
      const cell = tl | tr | br | bl
      if (cell === 0 || cell === 15) continue

      const T = edgeId(i, j, 0)
      const B = edgeId(i, j + 1, 0)
      const L = edgeId(i, j, 1)
      const R = edgeId(i + 1, j, 1)
      // Saddles are split by the cell's average, so thin diagonals stay connected.
      const inside = (alpha(i, j) + alpha(i + 1, j) + alpha(i + 1, j + 1) + alpha(i, j + 1)) / 4 >= THRESHOLD
      let pairs: [number, number][]
      switch (cell) {
        case 1:
        case 14:
          pairs = [[L, B]]
          break
        case 2:
        case 13:
          pairs = [[B, R]]
          break
        case 3:
        case 12:
          pairs = [[L, R]]
          break
        case 4:
        case 11:
          pairs = [[T, R]]
          break
        case 6:
        case 9:
          pairs = [[T, B]]
          break
        case 7:
        case 8:
          pairs = [[T, L]]
          break
        case 5:
          pairs = inside
            ? [
                [T, L],
                [B, R],
              ]
            : [
                [T, R],
                [L, B],
              ]
          break
        default:
          pairs = inside
            ? [
                [T, R],
                [L, B],
              ]
            : [
                [T, L],
                [B, R],
              ]
      }

      for (const pair of pairs) {
        for (const id of pair) {
          if (id === T) addPoint(id, i, j, i + 1, j)
          else if (id === B) addPoint(id, i, j + 1, i + 1, j + 1)
          else if (id === L) addPoint(id, i, j, i, j + 1)
          else addPoint(id, i + 1, j, i + 1, j + 1)
          const list = segmentsAtEdge.get(id)
          if (list) list.push(segments.length)
          else segmentsAtEdge.set(id, [segments.length])
        }
        segments.push(pair)
      }
    }
  }

  const used = new Uint8Array(segments.length)
  const loops: Pt[][] = []
  for (let start = 0; start < segments.length; start++) {
    if (used[start]) continue
    const loop: Pt[] = []
    let current = start
    let from = segments[start][0]
    while (!used[current]) {
      used[current] = 1
      loop.push(points.get(from)!)
      const to = segments[current][0] === from ? segments[current][1] : segments[current][0]
      const next = segmentsAtEdge.get(to)!.find((n) => n !== current && !used[n])
      if (next === undefined) break
      current = next
      from = to
    }
    if (loop.length > 8) loops.push(loop)
  }
  return loops
}

function signedArea(loop: Pt[]): number {
  let area = 0
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i]
    const q = loop[(i + 1) % loop.length]
    area += p.x * q.y - q.x * p.y
  }
  return area / 2
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function boundsOf(points: Pt[]): Bounds {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const p of points) {
    if (p.x < box.minX) box.minX = p.x
    if (p.y < box.minY) box.minY = p.y
    if (p.x > box.maxX) box.maxX = p.x
    if (p.y > box.maxY) box.maxY = p.y
  }
  return box
}

function boxContains(box: Bounds, p: Pt): boolean {
  return p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY
}

function pointInPolygon(p: Pt, polygon: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** A hand starts a shape at its top left, so every loop does too. */
function startAtTopLeft(loop: Pt[]): Pt[] {
  let best = 0
  for (let i = 1; i < loop.length; i++) {
    if (loop[i].x + loop[i].y < loop[best].x + loop[best].y) best = i
  }
  return [...loop.slice(best), ...loop.slice(0, best)]
}

/** Perimeter of a closed loop. */
export function pathLength(points: Pt[]): number {
  let length = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    const q = points[(i + 1) % points.length]
    length += Math.hypot(q.x - p.x, q.y - p.y)
  }
  return length
}
