import { createShapeId, toRichText, type TLDefaultColorStyle, type TLDefaultFillStyle, type TLDefaultSizeStyle, type TLParentId, type TLShapeId, type TLShapePartial } from 'tldraw'
import { drawProps, orderKey } from '../../store'
import type { Pt } from '../../trace'
import type { Box } from '../placing'

/**
 * The board around the logo: what other people have made on the same canvas.
 * Sticky notes, flow charts, lists, a wireframe, doodles, all in tldraw's own
 * shapes and styles, with words that name nobody. No other brand is on it.
 *
 * The board is laid out in cells around a hole. The hole is the picture at
 * 100 % with some air, so at 100 % nothing of the board is in the picture,
 * and the logo's first frame is the logo alone. Outward from the hole the
 * cells go on past what the widest view shows, so the board is cut by the
 * picture's edge and does not end inside it.
 *
 * Every cell gets one kind of content, laid out for the cell's size, from a
 * seeded deck: the same board in every frame, every loop and every video of
 * a format. Three cells next to the hole are set: a flow chart, a wall of
 * notes and a list, where the three collaborators work (`Jobs`).
 */

export interface World {
  /** Every shape of the board, at rest. */
  shapes: TLShapePartial[]
  /** Layers the board uses; what a scene adds goes above. */
  layers: number
  jobs: Jobs
}

/** What the collaborators work on, in page coordinates. */
export interface Jobs {
  /** Two boxes of the flow chart that are not connected yet, each from one box to another. */
  flow: { cell: Box; links: [{ from: Pt; to: Pt }, { from: Pt; to: Pt }] }
  /** A note that is moved to a free place on the wall, and the place it leaves, where a new one is written. */
  notes: { cell: Box; note: TLShapeId; from: Pt; to: Pt; color: TLDefaultColorStyle }
  /** A box of the list that gets its tick, and the title that gets a ring around it. */
  list: { cell: Box; box: Box; title: Box }
}

/** tldraw's notes are 200 px squares. */
export const NOTE = 200

/** How far the hole reaches past the picture, and how much air a cell keeps inside its edges. Together they keep a resting cursor and its name tag out of the picture at 100 %. */
const HOLE = 90
const PAD = 56
/** The size a cell should have, about. */
const PITCH = { x: 1040, y: 790 }

const NOTE_COLORS: TLDefaultColorStyle[] = ['yellow', 'light-blue', 'light-green', 'light-violet', 'orange', 'light-red', 'yellow', 'light-blue']
const INKS: TLDefaultColorStyle[] = ['black', 'blue', 'red', 'violet', 'green', 'orange', 'light-blue', 'light-violet']
const NOTE_WORDS = ['ship it', 'why?', 'v2', 'ask users', 'yes!', 'later', 'love this', 'todo', '+1', 'hmm', 'draft', 'idea!', 'try it', 'so close', 'maybe', 'nice', 'fix', 'demo day', 'ok!', 'again']
const WALL_TITLES = ['ideas', 'retro', 'wishlist', 'questions', 'brainstorm', 'notes']
const FLOW_WORDS = ['start', 'sketch', 'build', 'test', 'ship', 'learn', 'share']
const MIND_WORDS = ['who?', 'what?', 'why?', 'how?', 'when?', 'where?']
const LIST_TITLES = ['next up', 'this week', 'launch list']
const LIST_WORDS = ['write docs', 'fix bugs', 'call users', 'new icons', 'dark mode', 'celebrate', 'say thanks']
const TIME_WORDS = ['kickoff', 'alpha', 'beta', 'launch', 'party']

/** A seeded random number generator (mulberry32): the board must not change from frame to frame. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Collects the board's shapes. Every shape names its parent, so tldraw never looks for a frame to put it in. */
class Kit {
  shapes: TLShapePartial[] = []
  private parent: TLParentId
  private origin: Pt = { x: 0, y: 0 }
  r: () => number = Math.random

  constructor(private page: TLParentId) {
    this.parent = page
  }

  add(type: string, x: number, y: number, props: object): TLShapeId {
    const n = this.shapes.length
    const id = createShapeId(`world-${n}`)
    this.shapes.push({ id, type, x: Math.round(x - this.origin.x), y: Math.round(y - this.origin.y), parentId: this.parent, index: orderKey(n), props } as TLShapePartial)
    return id
  }

  /** A frame, and what `fill` adds while it is open as its children. */
  frame(box: Box, name: string, fill: () => void) {
    const id = this.add('frame', box.x, box.y, { w: box.w, h: box.h, name, color: 'black' })
    this.parent = id
    this.origin = { x: box.x, y: box.y }
    fill()
    this.parent = this.page
    this.origin = { x: 0, y: 0 }
  }

  pick<T>(list: T[]): T {
    return list[Math.floor(this.r() * list.length) % list.length]
  }
  between(a: number, b: number) {
    return a + (b - a) * this.r()
  }

  geo(geo: string, box: Box, color: TLDefaultColorStyle, fill: TLDefaultFillStyle, label = '', size: TLDefaultSizeStyle = 'm') {
    return this.add('geo', box.x, box.y, { geo, w: box.w, h: box.h, color, fill, dash: 'draw', size, font: 'draw', align: 'middle', verticalAlign: 'middle', labelColor: 'black', richText: toRichText(label), scale: 1 })
  }
  note(at: Pt, color: TLDefaultColorStyle, label: string) {
    return this.add('note', at.x, at.y, noteProps(color, label))
  }
  text(at: Pt, label: string, size: TLDefaultSizeStyle, color: TLDefaultColorStyle = 'black', scale = 1) {
    return this.add('text', at.x, at.y, { color, size, font: 'draw', textAlign: 'start', autoSize: true, scale, richText: toRichText(label) })
  }
  arrow(a: Pt, b: Pt, color: TLDefaultColorStyle = 'black', bend = 0) {
    return this.add('arrow', a.x, a.y, arrowProps(a, b, color, bend))
  }
  /** A stroke of the draw tool, finished. `points` are relative to `at`. */
  pen(at: Pt, points: Pt[], color: TLDefaultColorStyle, size: TLDefaultSizeStyle, closed = false) {
    return this.add('draw', at.x, at.y, strokeProps(points, color, size, closed, true))
  }
}

export function noteProps(color: TLDefaultColorStyle, label: string) {
  return { color, labelColor: 'black', size: 'm', font: 'draw', align: 'middle', verticalAlign: 'middle', richText: toRichText(label), scale: 1 }
}

export function arrowProps(a: Pt, b: Pt, color: TLDefaultColorStyle, bend = 0) {
  return {
    kind: 'arc',
    color,
    labelColor: 'black',
    fill: 'none',
    dash: 'draw',
    size: 'm',
    arrowheadStart: 'none',
    arrowheadEnd: 'arrow',
    font: 'draw',
    start: { x: 0, y: 0 },
    end: { x: Math.round(b.x - a.x), y: Math.round(b.y - a.y) },
    bend,
    richText: toRichText(''),
    labelPosition: 0.5,
    scale: 1,
    elbowMidPoint: 0.5,
  }
}

/** Props of a stroke of the draw tool: closed or open, and finished or still under the pen. */
export function strokeProps(points: Pt[], color: TLDefaultColorStyle, size: TLDefaultSizeStyle, closed: boolean, complete: boolean) {
  const style = { color, fill: 'none' as const, dash: 'draw' as const, size }
  return closed ? drawProps(points, style, true) : { ...drawProps(points, style, false), isComplete: complete }
}

// ─────────────────────────── Lines a hand draws ───────────────────────────

/** A polyline with a point about every `step` pixels, as the draw tool gets them from a mouse. */
export function dense(points: Pt[], step = 6): Pt[] {
  const out: Pt[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step))
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  return out
}

/** A ring drawn in one go around a box: a little uneven, and past its own start before the pen lifts. */
export function ring(box: Box, wobble = 0.05, phase = 0.4): Pt[] {
  const rx = box.w / 2
  const ry = box.h / 2
  const n = Math.max(40, Math.round((Math.PI * (rx + ry)) / 6))
  const points: Pt[] = []
  for (let i = 0; i <= n * 1.07; i++) {
    const a = -Math.PI * 0.6 + (i / n) * Math.PI * 2
    const k = 1 + wobble * Math.sin(a * 2 + phase) + wobble * 0.5 * Math.sin(a * 3 + phase * 2) + (i / n) * 0.04
    points.push({ x: box.x + rx + Math.cos(a) * rx * k, y: box.y + ry + Math.sin(a) * ry * k })
  }
  return points
}

/** A tick, in a box. */
export function tick(box: Box): Pt[] {
  return dense(
    [
      { x: box.x + box.w * 0.12, y: box.y + box.h * 0.52 },
      { x: box.x + box.w * 0.4, y: box.y + box.h * 0.84 },
      { x: box.x + box.w * 1.02, y: box.y + box.h * 0.02 },
    ],
    5,
  )
}

function star(d: number): Pt[] {
  const corners: Pt[] = []
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const r = (i % 2 ? 0.42 : 1) * (d / 2)
    corners.push({ x: d / 2 + Math.cos(a) * r, y: d / 2 + Math.sin(a) * r })
  }
  return dense([...corners, corners[0]]).slice(0, -1)
}

function spiral(d: number): Pt[] {
  const points: Pt[] = []
  for (let i = 0; i <= 150; i++) {
    const a = (i / 150) * Math.PI * 5.5
    const r = (d / 2) * (0.08 + 0.92 * (i / 150))
    points.push({ x: d / 2 + Math.cos(a) * r, y: d / 2 + Math.sin(a) * r })
  }
  return points
}

function squiggle(w: number, h: number, waves: number): Pt[] {
  const points: Pt[] = []
  const n = Math.round(w / 5)
  for (let i = 0; i <= n; i++) points.push({ x: (i / n) * w, y: h / 2 + Math.sin((i / n) * Math.PI * 2 * waves) * (h / 2) })
  return points
}

function heart(d: number): Pt[] {
  const points: Pt[] = []
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2
    points.push({ x: d / 2 + (d / 34) * 16 * Math.sin(a) ** 3, y: d * 0.45 - (d / 34) * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) })
  }
  return points
}

function bolt(d: number): Pt[] {
  const corners = [
    { x: 0.58, y: 0 },
    { x: 0.16, y: 0.56 },
    { x: 0.46, y: 0.56 },
    { x: 0.34, y: 1 },
    { x: 0.84, y: 0.4 },
    { x: 0.54, y: 0.4 },
  ].map((p) => ({ x: p.x * d, y: p.y * d }))
  return dense([...corners, corners[0]]).slice(0, -1)
}

// ─────────────────────────── What a cell can hold ───────────────────────────

/** A wall of sticky notes under a title. Returns the places of the wall and which of them are taken. */
function wall(k: Kit, b: Box, plain = false) {
  const pitch = NOTE + 26
  const head = 96
  const cols = Math.max(2, Math.min(5, Math.floor(b.w / pitch)))
  const rows = Math.max(1, Math.min(3, Math.floor((b.h - head) / pitch)))
  const x0 = b.x + (b.w - (cols * pitch - 26)) / 2
  const y0 = b.y + (b.h - head - (rows * pitch - 26)) / 2 + head
  k.text({ x: x0, y: y0 - head }, k.pick(WALL_TITLES), 'xl', 'black', 1.5)
  const places: { at: Pt; id: TLShapeId | null; color: TLDefaultColorStyle }[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const at = { x: Math.round(x0 + col * pitch + (plain ? 0 : k.between(-9, 9))), y: Math.round(y0 + row * pitch + (plain ? 0 : k.between(-9, 9))) }
      const color = k.pick(NOTE_COLORS)
      // The last place stays free, and about one in six of the others.
      const free = (row === rows - 1 && col === cols - 1) || (!plain && k.r() < 0.16)
      places.push({ at, id: free ? null : k.note(at, color, k.pick(NOTE_WORDS)), color })
    }
  }
  return places
}

/** A flow chart: a row of steps, and two more below it. Returns its boxes. */
function flow(k: Kit, b: Box, links = true) {
  const n = Math.max(3, Math.min(4, Math.floor(b.w / 300)))
  const w = 190
  const h = 104
  const gap = (b.w - n * w) / (n - 1)
  const top = b.y + b.h * 0.2
  const low = b.y + b.h * 0.68
  const colors: TLDefaultColorStyle[] = ['blue', 'violet', 'green', 'orange']
  const words = [...FLOW_WORDS]
  const steps: Box[] = []
  for (let i = 0; i < n; i++) {
    const box = { x: b.x + i * (w + gap), y: top + (i % 2 ? 18 : 0), w, h }
    k.geo(i === 0 ? 'ellipse' : i === n - 1 ? 'diamond' : 'rectangle', i === n - 1 ? { ...box, y: box.y - 16, h: h + 32 } : box, colors[i % colors.length], 'semi', words[i])
    steps.push(box)
    if (i) k.arrow({ x: steps[i - 1].x + w + 12, y: steps[i - 1].y + h / 2 }, { x: box.x - 14, y: box.y + h / 2 })
  }
  const below: Box[] = [
    { x: steps[0].x + (w + gap) * 0.5, y: low, w, h },
    { x: steps[n - 1].x - 10, y: low + 20, w, h },
  ]
  k.geo('rectangle', below[0], 'light-red', 'semi', words[n])
  k.geo('oval', below[1], 'light-green', 'semi', words[n + 1])
  k.arrow({ x: steps[0].x + w * 0.6, y: steps[0].y + h + 12 }, { x: below[0].x + w * 0.4, y: low - 14 })
  // The two that are missing are drawn while the camera is out, see `Jobs`.
  const missing: [{ from: Pt; to: Pt }, { from: Pt; to: Pt }] = [
    { from: { x: below[0].x + w + 12, y: low + h / 2 }, to: { x: below[1].x - 14, y: below[1].y + h / 2 } },
    { from: { x: steps[n - 1].x + w * 0.5, y: steps[n - 1].y + h + 30 }, to: { x: below[1].x + w * 0.52, y: below[1].y - 14 } },
  ]
  if (links) for (const link of missing) k.arrow(link.from, link.to)
  return missing
}

/** A list under a title: boxes with a tick, boxes without. Returns the first box without and the title. */
function list(k: Kit, b: Box, open = false) {
  const rows = Math.max(3, Math.min(5, Math.floor((b.h - 150) / 86)))
  const w = Math.min(b.w, 520)
  const x = b.x + (b.w - w) / 2
  const y = b.y + (b.h - (150 + rows * 86)) / 2
  const title = k.pick(LIST_TITLES)
  k.text({ x, y }, title, 'xl', 'black', 1.5)
  const done = open ? 2 : Math.max(1, Math.floor(k.r() * rows))
  let box: Box = { x, y: y + 150, w: 58, h: 58 }
  const words = [...LIST_WORDS].sort(() => k.r() - 0.5)
  for (let i = 0; i < rows; i++) {
    const at = { x, y: y + 150 + i * 86, w: 58, h: 58 }
    k.geo(i < done ? 'check-box' : 'rectangle', at, i < done ? 'green' : 'black', 'none')
    k.text({ x: x + 84, y: at.y - 2 }, words[i % words.length], 'l')
    if (i === done) box = at
  }
  // The title is set in 66 px: about half of that a letter.
  return { box, title: { x: x - 28, y: y - 12, w: title.length * 34 + 64, h: 116 } }
}

/** A handful of doodles: what a pen leaves on a board between two thoughts. */
function doodles(k: Kit, b: Box) {
  const cols = b.w > 760 ? 3 : 2
  const rows = b.h > 620 ? 2 : 1
  const kinds = ['star', 'spiral', 'heart', 'bolt', 'smile', 'squiggle'].sort(() => k.r() - 0.5)
  let n = 0
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const d = k.between(150, 220)
      const at = { x: b.x + ((col + 0.5) * b.w) / cols - d / 2 + k.between(-40, 40), y: b.y + ((row + 0.5) * b.h) / rows - d / 2 + k.between(-30, 30) }
      const color = k.pick(INKS)
      const kind = kinds[n++ % kinds.length]
      if (kind === 'star') k.pen(at, star(d), color, 'l', true)
      else if (kind === 'spiral') k.pen(at, spiral(d), color, 'l')
      else if (kind === 'heart') k.pen(at, heart(d), 'red', 'l', true)
      else if (kind === 'bolt') k.pen(at, bolt(d), 'orange', 'l', true)
      else if (kind === 'squiggle') k.pen(at, squiggle(d * 1.5, d * 0.3, 3.5), color, 'xl')
      else {
        k.pen(at, ring({ x: 0, y: 0, w: d, h: d }, 0.03), color, 'l')
        k.pen(at, ring({ x: d * 0.28, y: d * 0.3, w: d * 0.1, h: d * 0.12 }, 0), color, 'l')
        k.pen(at, ring({ x: d * 0.62, y: d * 0.3, w: d * 0.1, h: d * 0.12 }, 0), color, 'l')
        k.pen(at, squiggle(d * 0.44, d * 0.16, 0.5).map((p) => ({ x: p.x + d * 0.28, y: p.y + d * 0.56 })), color, 'l')
      }
    }
  }
}

/** A wireframe in a frame: a header, a picture, three cards and a button. */
function wireframe(k: Kit, b: Box) {
  const w = Math.min(b.w, 780)
  const h = Math.min(b.h - 40, 560)
  const f = { x: b.x + (b.w - w) / 2, y: b.y + 40 + (b.h - 40 - h) / 2, w, h }
  k.frame(f, k.pick(['Homepage', 'Sign up', 'Settings', 'Pricing']), () => {
    const m = 28
    k.geo('rectangle', { x: f.x + m, y: f.y + m, w: w - m * 2, h: 56 }, 'grey', 'semi')
    k.geo('ellipse', { x: f.x + m + 14, y: f.y + m + 10, w: 36, h: 36 }, 'black', 'solid')
    k.geo('rectangle', { x: f.x + w - m - 120, y: f.y + m + 10, w: 104, h: 36 }, 'blue', 'solid')
    const hero = { x: f.x + m, y: f.y + m + 76, w: (w - m * 2) * 0.56, h: h * 0.38 }
    k.geo('x-box', hero, 'grey', 'none')
    k.pen({ x: hero.x + hero.w + 26, y: hero.y + 20 }, squiggle((w - m * 2) * 0.36, 16, 4), 'black', 'xl')
    k.pen({ x: hero.x + hero.w + 26, y: hero.y + 70 }, squiggle((w - m * 2) * 0.3, 12, 5), 'grey', 'l')
    k.pen({ x: hero.x + hero.w + 26, y: hero.y + 104 }, squiggle((w - m * 2) * 0.34, 12, 5), 'grey', 'l')
    const cardY = hero.y + hero.h + 24
    const cardW = (w - m * 2 - 40) / 3
    for (let i = 0; i < 3; i++) k.geo('rectangle', { x: f.x + m + i * (cardW + 20), y: cardY, w: cardW, h: Math.max(40, f.y + h - m - cardY) }, 'grey', i === 1 ? 'pattern' : 'semi')
  })
}

/** A mind map: one thought in the middle, a question on every arm. */
function mind(k: Kit, b: Box) {
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  const arms = b.w > 800 ? 6 : 5
  const color = k.pick<TLDefaultColorStyle>(['violet', 'blue', 'orange', 'green'])
  k.geo('ellipse', { x: c.x - 125, y: c.y - 68, w: 250, h: 136 }, color, 'semi', k.pick(['idea', 'plan', 'us', 'goal']), 'l')
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + 0.35
    const reach = { x: Math.cos(a) * (b.w / 2 - 120), y: Math.sin(a) * (b.h / 2 - 60) }
    k.arrow({ x: c.x + Math.cos(a) * 140, y: c.y + Math.sin(a) * 84 }, { x: c.x + reach.x * 0.74, y: c.y + reach.y * 0.74 }, 'black', i % 2 ? 26 : -26)
    k.text({ x: c.x + reach.x - 60, y: c.y + reach.y - 28 }, MIND_WORDS[i % MIND_WORDS.length], 'l', color)
  }
}

/** A bar chart with a line that goes up. */
function chart(k: Kit, b: Box) {
  const w = Math.min(b.w, 760)
  const h = Math.min(b.h, 520)
  const o = { x: b.x + (b.w - w) / 2 + 30, y: b.y + (b.h - h) / 2 + h - 20 }
  k.arrow({ x: o.x, y: o.y }, { x: o.x, y: o.y - h + 30 })
  k.arrow({ x: o.x, y: o.y }, { x: o.x + w - 40, y: o.y })
  const bars = Math.max(4, Math.min(7, Math.floor((w - 100) / 96)))
  const color = k.pick<TLDefaultColorStyle>(['light-blue', 'light-green', 'light-violet', 'orange'])
  const tops: Pt[] = []
  for (let i = 0; i < bars; i++) {
    const tall = (h - 110) * (0.25 + 0.65 * ((i + 0.6 + k.r() * 0.8) / bars))
    k.geo('rectangle', { x: o.x + 36 + i * 96, y: o.y - tall - 6, w: 62, h: tall }, color, i === bars - 1 ? 'solid' : 'semi')
    tops.push({ x: 36 + i * 96 + 31, y: -tall - 44 })
  }
  k.pen(o, dense(tops, 6), 'red', 'l')
}

/** A few of tldraw's shapes, filled and scattered, as somebody trying them out leaves them. */
function shapes(k: Kit, b: Box) {
  const kinds = ['cloud', 'star', 'heart', 'hexagon', 'triangle', 'rhombus'].sort(() => k.r() - 0.5)
  const fills: TLDefaultFillStyle[] = ['pattern', 'solid', 'semi', 'pattern']
  const cols = b.w > 760 ? 3 : 2
  const rows = b.h > 600 ? 2 : 1
  let n = 0
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (n > 0 && k.r() < 0.2) continue
      const d = k.between(170, 250)
      k.geo(kinds[n % kinds.length], { x: b.x + ((col + 0.5) * b.w) / cols - d / 2 + k.between(-36, 36), y: b.y + ((row + 0.5) * b.h) / rows - d / 2 + k.between(-24, 24), w: d, h: d * k.between(0.8, 1) }, k.pick(INKS), fills[n % fills.length], '', 'l')
      n++
    }
  }
}

/** A line of dates: what comes first, what comes last. */
function timeline(k: Kit, b: Box) {
  const y = b.y + b.h / 2
  k.arrow({ x: b.x + 10, y }, { x: b.x + b.w - 10, y })
  const stops = Math.max(3, Math.min(5, Math.floor(b.w / 210)))
  for (let i = 0; i < stops; i++) {
    const x = b.x + 70 + (i * (b.w - 200)) / (stops - 1)
    k.geo('ellipse', { x: x - 24, y: y - 24, w: 48, h: 48 }, i < 2 ? 'green' : 'black', i < 2 ? 'solid' : 'semi')
    k.text({ x: x - 40, y: i % 2 ? y + 44 : y - 96 }, TIME_WORDS[i % TIME_WORDS.length], 'l')
  }
  k.note({ x: b.x + b.w * 0.62, y: y + 110 }, 'yellow', 'on track')
}

const DECK = [wall, doodles, wireframe, mind, chart, shapes, timeline, flow, list]

// ─────────────────────────── The board ───────────────────────────

/** The edges of the cells along one axis, and which of the cells lie in the hole's span. */
function cuts(lo: number, hi: number, holeLo: number, holeHi: number, pitch: number): { edges: number[]; hole: [number, number] } {
  const edges = [holeLo]
  // Outward until a cell begins outside the widest view: the last one is cut by the picture's edge.
  while (edges[0] > lo) edges.unshift(edges[0] - pitch)
  const first = edges.length - 1
  const inside = Math.max(1, Math.round((holeHi - holeLo) / pitch))
  for (let i = 1; i <= inside; i++) edges.push(holeLo + ((holeHi - holeLo) * i) / inside)
  const last = edges.length - 1
  while (edges[edges.length - 1] < hi) edges.push(edges[edges.length - 1] + pitch)
  return { edges, hole: [first, last] }
}

/**
 * The board for a picture of `width` × `height` that is seen from `zoom`
 * (the widest view) to 100 %, about `anchor`, the point of the page that
 * stays where it is on the screen.
 */
export function buildWorld(page: TLParentId, width: number, height: number, anchor: Pt, zoom: number): World {
  const view = { x0: anchor.x - anchor.x / zoom, x1: anchor.x + (width - anchor.x) / zoom, y0: anchor.y - anchor.y / zoom, y1: anchor.y + (height - anchor.y) / zoom }
  const xs = cuts(view.x0, view.x1, -HOLE, width + HOLE, PITCH.x)
  const ys = cuts(view.y0, view.y1, -HOLE, height + HOLE, PITCH.y)

  const cells: { box: Box; near: number; row: number; col: number }[] = []
  for (let row = 0; row < ys.edges.length - 1; row++) {
    for (let col = 0; col < xs.edges.length - 1; col++) {
      if (col >= xs.hole[0] && col < xs.hole[1] && row >= ys.hole[0] && row < ys.hole[1]) continue
      const box = { x: xs.edges[col] + PAD, y: ys.edges[row] + PAD, w: xs.edges[col + 1] - xs.edges[col] - PAD * 2, h: ys.edges[row + 1] - ys.edges[row] - PAD * 2 }
      cells.push({ box, near: Math.hypot(box.x + box.w / 2 - anchor.x, box.y + box.h / 2 - anchor.y), row, col })
    }
  }
  // The three cells nearest to the logo are where the collaborators work: the widest of them holds the flow chart.
  const nearest = [...cells].sort((a, b) => a.near - b.near).slice(0, 3)
  const widest = [...nearest].sort((a, b) => b.box.w - a.box.w)
  const flowCell = widest[0]
  const [notesCell, listCell] = nearest.filter((cell) => cell !== flowCell)

  // What each cell holds: never what a neighbour holds, and of everything in the deck about as much.
  const held = new Map<string, number>()
  const used = DECK.map(() => 0)
  const hold = (cell: { row: number; col: number }, kind: number) => {
    held.set(`${cell.row},${cell.col}`, kind)
    used[kind]++
  }
  hold(flowCell, DECK.indexOf(flow))
  hold(notesCell, DECK.indexOf(wall))
  hold(listCell, DECK.indexOf(list))
  const deal = (cell: { row: number; col: number }, turn: number): number => {
    const around = new Set<number | undefined>()
    for (let row = -1; row <= 1; row++) for (let col = -1; col <= 1; col++) around.add(held.get(`${cell.row + row},${cell.col + col}`))
    const order = DECK.map((_, n) => (n + turn * 4) % DECK.length)
    const free = order.filter((kind) => !around.has(kind))
    const kind = (free.length ? free : order).sort((a, b) => used[a] - used[b])[0]
    hold(cell, kind)
    return kind
  }

  const k = new Kit(page)
  let jobs: Partial<Jobs> = {}
  cells.forEach((cell, i) => {
    k.r = seeded(7919 * (i + 1) + Math.round(cell.box.w))
    if (cell === flowCell) jobs = { ...jobs, flow: { cell: cell.box, links: flow(k, cell.box, false) } }
    else if (cell === notesCell) {
      const places = wall(k, cell.box, true)
      const moved = places.find((place) => place.id)!
      const free = places[places.length - 1]
      jobs = { ...jobs, notes: { cell: cell.box, note: moved.id!, from: moved.at, to: free.at, color: free.color } }
    } else if (cell === listCell) jobs = { ...jobs, list: { cell: cell.box, ...list(k, cell.box, true) } }
    else DECK[deal(cell, i)](k, cell.box)
  })
  return { shapes: k.shapes, layers: k.shapes.length, jobs: jobs as Jobs }
}
