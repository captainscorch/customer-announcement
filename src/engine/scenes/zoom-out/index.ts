import { createShapeId, toRichText, type Editor, type TLParentId, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { LOOP_SECONDS } from '../../../lib/types'
import { captionShapes } from '../../caption'
import { getFrame, type Frame } from '../../frame'
import { along, distance, hand, lerpPt, moveTime, PEAK, resolveFade, span, SPEED, steady, TEMPO, travelTime, type Leg } from '../../motion'
import { drawProps, eraserScribble, logoImageShape, orderKey, setCollaborators, setPointer, setScribbles, setShapes, setTool, UNNAMED, writeFrame, type Collaborator } from '../../store'
import { fitLogo, type FittedLogo } from '../../fit'
import { PEN_LIMIT, planStrokes, STROKE_WIDTH, type Stroke } from '../../strokes'
import type { Pt } from '../../trace'
import type { Scene } from '../../types'
import { centred, TEAM_COLORS, type Box } from '../placing'
import { arrowProps, buildWorld, NOTE, noteProps, type World } from './world'

/**
 * Zoom Out: the logo stands on a canvas that is far larger than the picture.
 * The camera zooms out, and around the logo there is a whole board of other
 * people's work, with three of them at it: one connects two boxes of a flow
 * chart, one moves a sticky note and writes a new one, one ticks off a list.
 * Then the camera zooms back in to the logo.
 *
 * The camera is tldraw's own: the scene writes the camera record, the zoom
 * goes to 25 %, one of tldraw's zoom steps, about the middle of the logo.
 * So the logo never moves; the canvas around it grows. Cursors and name tags
 * keep their size on the screen at every zoom, as they do in tldraw, and that
 * is what makes the wide view read as people at work around the logo.
 *
 * The loop is the zoom: out and in by the same curve. At the far view the
 * third of the team comes over and erases the logo; while the camera zooms
 * back in they draw its outlines with the draw tool, and the real logo takes
 * the drawing's place as the camera arrives. The pen is timed on the screen,
 * not on the page (`drawingOf`): far out it covers a lot of page in a frame,
 * close in it slows down, so no frame of the export sees it go faster than a
 * cursor may. What the other two do while the camera is out is undone while
 * it is in: at 100 % none of their cells is in the picture (`world.ts`), and
 * the board is back as it was when the camera leaves again.
 *
 * The caption stands with the logo and is not erased: nobody writes it again.
 */

/** The widest view. 25 % is a step of tldraw's zoom. */
const ZOOM = 0.25

/**
 * Seconds of the video, by speed setting. Second 0 is the poster frame: the
 * logo at 100 %. `reset` is the second the camera sets off, `holdFrom` the
 * second it is back, so the logo stands at full size for 2.6, 2.3 and 2.0 s
 * across the loop's seam. `zoom` is how long the way out takes, and the way
 * in; between the two the camera stands at 25 %, longest in a lively video.
 * The ways are short enough that the pen has the time to draw every shape of
 * the logo in every format; at 2.3 s out and in, a calm video left letters of
 * a long wordmark undrawn.
 */
const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number; zoom: number }> = {
  calm: { reset: 1.2, holdFrom: 6.6, zoom: 1.8 },
  normal: { reset: 1, holdFrom: 6.7, zoom: 1.7 },
  lively: { reset: 0.85, holdFrom: 6.85, zoom: 1.6 },
}
/**
 * The collaborators work while the camera is far enough out: from 60 % of
 * its way out until it is 40 % of its way back in. Nearer than that the zoom
 * itself carries a cursor at the edge of the picture too fast to add a move
 * of its own.
 */
const WORK = 0.6
/**
 * On the page the three move faster than a cursor in the other scenes: the
 * view shows their way at half its length at most. On the screen they stay
 * under the limit.
 */
const PAGE_SPEED = 1.4

const TEAM = ['zoom-1', 'zoom-2', 'zoom-3']
const CAPTION_ID = createShapeId('caption')
const LINK_IDS = [createShapeId('world-link-1'), createShapeId('world-link-2')]
const NEW_NOTE_ID = createShapeId('world-new-note')
const NEW_NOTE_WORD = 'nice!'

export const zoomOut: Scene = {
  id: 'zoom-out',
  name: 'Zoom Out',
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const frame = getFrame(editor)
    const layout = centred(frame, logo, settings)
    const beats = BEATS[settings.speed]
    // The point of the page that stays where it is on the screen: the middle of the logo.
    const anchor = { x: Math.round(layout.logo.x + layout.logo.w / 2), y: Math.round(layout.logo.y + layout.logo.h / 2) }
    const page = editor.getCurrentPageId()
    const { world, work } = boardOf(editor, page, frame, anchor, settings.speed)
    const out = s >= beats.reset && s < beats.holdFrom
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const drawing = drawingOf(world, frame, layout.logo, anchor, fitted, settings)

    // ── The board, with what the three have done to it since the camera left ──
    const shapes: TLShapePartial[] = out ? world.shapes.map((shape) => (shape.id === world.jobs.notes.note ? { ...shape, ...work.noteAt(s) } : shape)) : [...world.shapes]
    if (out) shapes.push(...work.shapes(s, page, world.layers))
    // The logo until the eraser lifts, the drawing after, the real logo again as the camera arrives.
    const fade = resolveFade(span(s, drawing.resolveFrom, beats.holdFrom))
    const logoOpacity = s < drawing.cleared || s >= beats.holdFrom ? 1 : s >= drawing.resolveFrom ? fade.logo : 0
    if (s >= drawing.cleared && s < beats.holdFrom && fade.sketch >= 0.01) {
      const count = fitted.contours.length
      const u = drawing.tau(s)
      for (const item of drawing.strokes) {
        if (u < item.drawFrom) continue
        const done = u >= item.drawTo
        shapes.push({
          id: createShapeId(`zoom-stroke-${item.index}`),
          type: 'draw',
          x: layout.logo.x,
          y: layout.logo.y,
          parentId: page,
          index: orderKey(world.layers + 30 + item.contour.depth * count + item.index),
          opacity: s >= drawing.resolveFrom ? fade.sketch : 1,
          props: drawProps(item.drawn(u), item.style, done && item.closed, done),
        } as TLShapePartial)
      }
    }
    // Below 1 % it is left out: Chrome composites a near-zero layer differently afterwards.
    if (logoOpacity >= 0.01) shapes.push(logoImageShape(editor, logo, layout.logo, logoOpacity, orderKey(world.layers + 20)))
    if (layout.caption) shapes.push(...captionShapes(CAPTION_ID, settings.caption.trim(), layout.caption, 'black', null, s, orderKey(world.layers + 21)))

    // ── People: the three at their work. The logo says whose it is: no cursor carries the customer's name. ──
    const people: Collaborator[] = TEAM.map((id, who) => ({
      id,
      name: settings.collaborators[who]?.trim() || UNNAMED,
      color: TEAM_COLORS[who],
      cursor: settings.showCursors ? (who === ERASER ? drawing.cursor(s) : work.cursor(who, s)) : null,
      selectedShapeIds: out && who !== ERASER ? work.selected(who, s) : [],
      scribbles: who === ERASER ? drawing.scribbles(s) : [],
    }))

    writeFrame(editor, () => {
      setView(editor, anchor, zoomAt(s, beats))
      setShapes(editor, shapes)
      // The viewer only watches, and turns the wheel: select tool, nothing selected, nothing in hand.
      setTool(editor, 'select')
      editor.setErasingShapes([])
      setScribbles(editor, [])
      setPointer(editor, { x: 0, y: 0 })
    })
    setCollaborators(editor, people)
  },

  /** The next scene finds the camera at 100 %. */
  leave(editor: Editor) {
    editor.setCamera({ x: 0, y: 0, z: 1 }, { force: true, immediate: true })
  },
}

/** The zoom at second `s`: 100 %, out to 25 % on the hand's curve, there for a while, and back in the same way. */
function zoomAt(s: number, beats: { reset: number; holdFrom: number; zoom: number }): number {
  if (s < beats.reset || s >= beats.holdFrom) return 1
  // In equal steps of the zoom's logarithm: each moment takes the same share off the picture, which is what a steady zoom looks like.
  const k = Math.min(hand(span(s, beats.reset, beats.reset + beats.zoom)), 1 - hand(span(s, beats.holdFrom - beats.zoom, beats.holdFrom)))
  return Math.exp(Math.log(ZOOM) * k)
}

/**
 * Where the camera stands: at zoom `z`, so that `anchor` is at the same place
 * on the screen as at 100 %. The stage locks the camera against input; the
 * scene moves it the way a turn of the wheel does, through the camera record.
 */
function setView(editor: Editor, anchor: Pt, z: number) {
  const round = (v: number) => Math.round(v * 1000) / 1000
  const zoom = Math.round(z * 10000) / 10000
  const x = round((anchor.x * (1 - zoom)) / zoom)
  const y = round((anchor.y * (1 - zoom)) / zoom)
  const camera = editor.getCamera()
  if (camera.x === x && camera.y === y && camera.z === zoom) return
  editor.setCamera({ x, y, z: zoom }, { force: true, immediate: true })
}

// ─────────────────────────── The three at work ───────────────────────────

interface Work {
  cursor(who: number, s: number): Pt
  selected(who: number, s: number): TLShapeId[]
  /** Where the note that is moved lies at second `s`. */
  noteAt(s: number): Pt
  /** What has been added to the board by second `s`. */
  shapes(s: number, page: TLParentId, layers: number): TLShapePartial[]
}

const boards = new WeakMap<Editor, { key: string; world: World; work: Work }>()

/** The board and the work on it for a picture. Built once: it depends on the picture's size, the logo's place and the speed alone. */
function boardOf(editor: Editor, page: TLParentId, frame: Frame, anchor: Pt, speed: Settings['speed']) {
  const key = [page, frame.width, frame.height, anchor.x, anchor.y, speed].join()
  const known = boards.get(editor)
  if (known?.key === key) return known
  const world = buildWorld(page, frame.width, frame.height, anchor, ZOOM)
  const made = { key, world, work: workOf(world, speed) }
  boards.set(editor, made)
  return made
}

/** A place inside a cell, as near to `p` as the cell allows: where somebody waits. */
const within = (cell: Box, p: Pt): Pt => ({ x: Math.min(Math.max(p.x, cell.x + 20), cell.x + cell.w - 150), y: Math.min(Math.max(p.y, cell.y + 20), cell.y + cell.h - 50) })

/**
 * What two of the three do while the camera is out, each two things, one after the
 * other and spread over the time there is:
 *
 * 1. draws the two arrows the flow chart lacks, with the arrow tool;
 * 2. picks a sticky note up and sets it down at a free place on the wall,
 *    then puts a new one where it was and writes on it;
 *
 * The third erases the logo and draws it (`drawingOf`).
 *
 * Each of them waits in their own cell before and after, so nobody is in the
 * picture when the camera is at 100 %.
 */
function workOf(world: World, speed: Settings['speed']): Work {
  const beats = BEATS[speed]
  const limit = SPEED.cursor * TEMPO[speed].haste * PAGE_SPEED
  const go = (a: Pt, b: Pt) => travelTime(a, b, 0.3, limit)
  const pull = (a: Pt, b: Pt, min: number) => moveTime(Math.hypot(b.x - a.x, b.y - a.y), min, limit, PEAK.steady)
  const from = beats.reset + beats.zoom * WORK
  const to = beats.holdFrom - beats.zoom * WORK
  const length = to - from
  const { flow, notes } = world.jobs

  // ── 1: two arrows ──
  const [first, second] = flow.links
  const desk = within(flow.cell, { x: first.from.x - 30, y: first.from.y + 120 })
  const a1 = from + 0.1
  const a1End = a1 + pull(first.from, first.to, 0.5)
  const a2 = Math.max(from + length * 0.55, a1End + 0.2 + go(first.to, second.from))
  const a2End = a2 + pull(second.from, second.to, 0.5)
  const linker: Leg[] = [
    { from: a1 - go(desk, first.from), to: a1, a: desk, b: first.from },
    { from: a1, to: a1End, a: first.from, b: first.to, pace: steady, bow: 0 },
    { from: a2 - go(first.to, second.from), to: a2, a: first.to, b: second.from },
    { from: a2, to: a2End, a: second.from, b: second.to, pace: steady, bow: 0 },
    { from: a2End + 0.25, to: a2End + 0.25 + go(second.to, desk), a: second.to, b: desk },
  ]

  // ── 2: a note moved, a note written ──
  const grip = { x: NOTE * 0.55, y: NOTE * 0.6 }
  const held = (at: Pt) => ({ x: at.x + grip.x, y: at.y + grip.y })
  const wall = within(notes.cell, { x: notes.from.x + NOTE * 0.5, y: notes.from.y + NOTE + 70 })
  const n1 = from + 0.35
  const n1End = n1 + pull(notes.from, notes.to, 0.6)
  const spot = { x: notes.from.x + NOTE * 0.5, y: notes.from.y + NOTE * 0.5 }
  const n2 = Math.max(from + length * 0.6, n1End + 0.25 + go(held(notes.to), spot))
  const typed = n2 + 0.15 + NEW_NOTE_WORD.length / 10
  const mover: Leg[] = [
    { from: n1 - 0.1 - go(wall, held(notes.from)), to: n1 - 0.1, a: wall, b: held(notes.from) },
    { from: n1, to: n1End, a: held(notes.from), b: held(notes.to), pace: steady, bow: 0 },
    { from: n2 - go(held(notes.to), spot), to: n2, a: held(notes.to), b: spot },
    { from: typed + 0.3, to: typed + 0.3 + go(spot, wall), a: spot, b: wall },
  ]

  return {
    cursor(who, s) {
      if (who === 0) return along(linker, s)
      return along(mover, s)
    },
    selected(who, s) {
      if (who === 0) return s >= a1 && s < a1End + 0.15 ? [LINK_IDS[0]] : s >= a2 && s < a2End + 0.15 ? [LINK_IDS[1]] : []
      if (who === 1) return s >= n1 - 0.08 && s < n1End + 0.12 ? [notes.note] : s >= n2 && s < typed + 0.2 ? [NEW_NOTE_ID] : []
      return []
    },
    noteAt(s) {
      if (s < n1) return notes.from
      if (s >= n1End) return notes.to
      const at = along(mover, s)
      return { x: Math.round(at.x - grip.x), y: Math.round(at.y - grip.y) }
    },
    shapes(s, page, layers) {
      const added: TLShapePartial[] = []
      const link = (id: TLShapeId, job: { from: Pt; to: Pt }, start: number, end: number, layer: number) => {
        // The arrow tool makes its arrow once the pointer has moved a few pixels.
        const tip = s >= end ? job.to : along(linker, s)
        if (s < start || Math.hypot(tip.x - job.from.x, tip.y - job.from.y) < 8) return
        added.push({ id, type: 'arrow', x: Math.round(job.from.x), y: Math.round(job.from.y), parentId: page, index: orderKey(layers + layer), props: arrowProps(job.from, tip, 'black') } as TLShapePartial)
      }
      link(LINK_IDS[0], first, a1, a1End, 1)
      link(LINK_IDS[1], second, a2, a2End, 2)
      if (s >= n2) {
        // A new note is empty until the first key; then it holds what is typed so far.
        const count = Math.min(NEW_NOTE_WORD.length, Math.max(0, Math.floor((s - n2 - 0.15) * 10) + 1))
        const word = s < n2 + 0.15 ? '' : NEW_NOTE_WORD.slice(0, count)
        added.push({ id: NEW_NOTE_ID, type: 'note', x: Math.round(notes.from.x), y: Math.round(notes.from.y), parentId: page, index: orderKey(layers + 3), props: { ...noteProps('light-violet', ''), richText: toRichText(word) } } as TLShapePartial)
      }
      return added
    },
  }
}

// ─────────────────────────── The logo, erased and drawn ───────────────────────────

/** The third of the team erases the logo and draws it. */
const ERASER = 2
/** The fastest the pen and the eraser go on the screen, in CSS px a second: 52.5 px per frame of a 1080p export. */
const SCREEN_LIMIT = 1050
/** The eraser's way over the logo, in CSS px of the page a second at its peak; at the far view a quarter of that on the screen. */
const ERASE_SPEED = 2600
/** tldraw's scribble manager ticks 60 times a second; the eraser's trail keeps 8 ticks of positions. */
const TICK = 1 / 60
const TRAIL = 8

interface Drawing {
  /** The eraser lifts: the logo is gone. */
  cleared: number
  /** The drawing becomes the real logo, until the camera is in. */
  resolveFrom: number
  strokes: Stroke[]
  /** The pen's clock: strokes are planned in it, see `drawingOf`. */
  tau(s: number): number
  cursor(s: number): Pt
  scribbles(s: number): ReturnType<typeof eraserScribble>[]
}

const drawings = new WeakMap<FittedLogo, Map<string, Drawing>>()

/**
 * The logo erased at the far view and drawn while the camera comes back in.
 *
 * The camera moves the drawing on the screen as much as the pen does: a point
 * at distance r from the anchor moves r·dz/dt on the screen while the zoom
 * changes, and a pen that covers v px of page moves z·v on it. So the pen's
 * page speed may be (SCREEN_LIMIT − R·|dz/dt|)/z at most, R the logo's reach
 * from the anchor. The strokes are planned in a clock of their own, τ, that
 * runs at that limit over `PEN_LIMIT`: planned at `PEN_LIMIT` in τ, the pen
 * never passes the screen's limit in the video's time. Far out τ runs four
 * times as fast, close in slower than the video.
 */
function drawingOf(world: World, frame: Frame, logo: Box, anchor: Pt, fitted: FittedLogo, settings: Settings): Drawing {
  const key = JSON.stringify([frame.width, frame.height, logo, anchor, settings.speed, settings.strokeSize, settings.colorSource, settings.paletteColor, settings.dash, world.jobs.list.cell])
  let cached = drawings.get(fitted)
  if (!cached) drawings.set(fitted, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const beats = BEATS[settings.speed]
  const toPage = (p: Pt) => ({ x: logo.x + p.x, y: logo.y + p.y })
  const zoomOf = (s: number) => zoomAt(s, beats)
  const reach = Math.hypot(Math.max(anchor.x - logo.x, logo.x + logo.w - anchor.x), Math.max(anchor.y - logo.y, logo.y + logo.h - anchor.y))
  /** The fastest a hand may move over the page at second s, by the rule above. */
  const pageLimit = (s: number) => {
    const z = zoomOf(s)
    const dz = Math.abs(zoomOf(s + 1 / 240) - zoomOf(s - 1 / 240)) * 120
    return Math.max(80, (SCREEN_LIMIT - reach * dz) / z)
  }
  /** A way over the page at the screen's limit, from `from` on: the second it ends. */
  const wayFrom = (from: number, length: number, peak = PEAK.hand) => {
    let s = from
    let done = 0
    const step = 1 / 240
    while (done < length * peak && s < LOOP_SECONDS) {
      done += pageLimit(s) * step
      s += step
    }
    return Math.max(s, from + 0.3)
  }

  // ── Out to the logo while the camera zooms out, the eraser over it at the far view ──
  const chair = within(world.jobs.list.cell, { x: world.jobs.list.box.x + 230, y: world.jobs.list.box.y + 130 })
  const far = beats.reset + beats.zoom
  // A zig-zag over the logo, left to right, above the caption.
  const zig: Pt[] = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ x: logo.x - 10 + ((logo.w + 20) * i) / 6, y: i % 2 ? logo.y + logo.h + 6 : logo.y - 6 }))
  const zigLength = zig.slice(1).reduce((sum, p, i) => sum + distance(zig[i], p), 0)
  const eraseFrom = far + 0.1
  const eraseTo = eraseFrom + Math.max(0.45, (zigLength * PEAK.steady) / ERASE_SPEED)
  // The way out from the chair: along the zoom out, timed backwards so it arrives as the camera stands.
  const outFrom = Math.max(beats.reset + beats.zoom * WORK, eraseFrom - 0.1 - travelTime(chair, zig[0], 0.4, SPEED.cursor * PAGE_SPEED * 2))

  // ── The drawing: from the eraser's end until the real logo takes its place ──
  const resolveFrom = beats.holdFrom - RESOLVE
  const firstGuess = toPage(fitted.contours[0]?.points[0] ?? { x: 0, y: 0 })
  const drawFrom = wayFrom(eraseTo + 0.1, distance(zig[zig.length - 1], firstGuess))
  // τ by second, sampled at 240 a second.
  const STEP = 1 / 240
  const samples: number[] = [0]
  for (let s = drawFrom; s < resolveFrom; s += STEP) samples.push(samples[samples.length - 1] + (pageLimit(s) / PEN_LIMIT) * STEP)
  const tau = (s: number) => {
    if (s <= drawFrom) return (s - drawFrom) * (pageLimit(drawFrom) / PEN_LIMIT)
    const f = (s - drawFrom) / STEP
    const i = Math.min(samples.length - 2, Math.floor(f))
    return samples[i] + (samples[i + 1] - samples[i]) * Math.min(1, f - i)
  }
  const drawTau = samples[samples.length - 1] - 0.15
  // The outlines in tldraw's hand-drawn line, as in the other scenes; no fill, it is a drawing to be made real.
  const strokes = planStrokes(fitted, { ...settings, fill: 'none' }, { from: 0, to: drawTau, limit: PEN_LIMIT })
  const first = strokes.length ? toPage(strokes[0].contour.points[0]) : firstGuess
  const lastStroke = strokes[strokes.length - 1]
  const penEnd = lastStroke ? toPage(lastStroke.end) : first
  // The second the pen lifts, back in the video's time.
  let lifted = drawFrom
  while (lifted < resolveFrom && tau(lifted) < (lastStroke?.drawTo ?? 0)) lifted += STEP

  // ── Off once the logo stands: out of the picture the shortest way at a cursor's limit (at 100 % the page is the
  // screen). Out there the cursor is in no frame; the loop finds it in its chair again, off the picture as well ──
  const tagged = { left: -24, top: -44, right: frame.width + 150, bottom: frame.height + 24 }
  const exits: Pt[] = [
    { x: tagged.left, y: penEnd.y },
    { x: tagged.right, y: penEnd.y },
    { x: penEnd.x, y: tagged.top },
    { x: penEnd.x, y: tagged.bottom },
  ]
  // The nearest edge, on the chair's side where that is not much further.
  const toward = (p: Pt) => distance(penEnd, p) + 0.25 * distance(p, chair)
  const exit = exits.reduce((best, p) => (toward(p) < toward(best) ? p : best), exits[0])
  // A moment after the logo stands, or sooner where the way out would run into the seam.
  const outTime = travelTime(penEnd, exit, 0.4, SPEED.cursor)
  const homeFrom = Math.max(lifted + 0.05, Math.min(beats.holdFrom + 0.15, LOOP_SECONDS - 0.4 - outTime))
  const exitAt = homeFrom + outTime
  const legs: Leg[] = [
    { from: outFrom, to: eraseFrom, a: chair, b: zig[0] },
    { from: eraseTo + 0.1, to: drawFrom, a: zig[zig.length - 1], b: first },
    { from: homeFrom, to: exitAt, a: penEnd, b: exit, pace: (k) => 2 * hand(k / 2) },
  ]
  const eraserAt = (s: number) => {
    const k = steady(span(s, eraseFrom, eraseTo)) * (zig.length - 1)
    const i = Math.min(zig.length - 2, Math.floor(k))
    return lerpPt(zig[i], zig[i + 1], k - i)
  }

  const drawing: Drawing = {
    cleared: eraseTo,
    resolveFrom,
    strokes,
    tau,
    cursor(s) {
      if (s >= eraseFrom && s < eraseTo) return eraserAt(s)
      if (s >= eraseTo && s < eraseTo + 0.1) return zig[zig.length - 1]
      if (s >= drawFrom && s < lifted) {
        const u = tau(s)
        let at = first
        for (const item of strokes) {
          if (u < item.travelFrom) break
          const start = toPage(item.contour.points[0])
          if (u < item.drawFrom) at = item.from ? lerpPt(toPage(item.from), start, item.way(u)) : start
          else if (u < item.drawTo) at = toPage(item.penAt(u))
          else at = toPage(item.end)
        }
        return at
      }
      if (s >= lifted && s < homeFrom) return penEnd
      return along(legs, s)
    },
    scribbles(s) {
      if (s < eraseFrom || s >= eraseTo + TRAIL * TICK) return []
      const gone = s >= eraseTo ? Math.floor((s - eraseTo) / TICK) + 1 : 0
      const end = Math.min(s, eraseTo)
      const trail: Pt[] = []
      for (let j = TRAIL - gone; j >= 0; j--) if (end - j * TICK >= eraseFrom) trail.push(eraserAt(end - j * TICK))
      return trail.length > 1 ? [eraserScribble('zoom-eraser', trail)] : []
    },
  }
  if (cached.size >= 8) cached.delete(cached.keys().next().value!)
  cached.set(key, drawing)
  return drawing
}

/** The drawing becomes the real logo, as in every scene. */
const RESOLVE = 0.4
