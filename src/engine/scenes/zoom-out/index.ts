import { createShapeId, toRichText, type Editor, type TLParentId, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { LOOP_SECONDS } from '../../../lib/types'
import { captionShapes } from '../../caption'
import { getFrame, type Frame } from '../../frame'
import { along, clearSpace, hand, lerpPt, moveTime, PEAK, span, SPEED, steady, TEMPO, travelTime, type Leg } from '../../motion'
import { cursorReach } from '../../nametag'
import { logoImageShape, orderKey, setCollaborators, setPointer, setScribbles, setShapes, setTool, UNNAMED, writeFrame, type Collaborator } from '../../store'
import type { Pt } from '../../trace'
import type { Scene } from '../../types'
import { centred, customerColor, logoAir, restingPlace, TEAM_COLORS, type Box, type Centred } from '../placing'
import { arrowProps, buildWorld, NOTE, noteProps, ring, strokeProps, tick, type World } from './world'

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
 * is what makes the wide view read as people: the customer's name stands
 * beside a logo that is a quarter of its size.
 *
 * The loop is the zoom: out and in by the same curve. Nothing is taken away
 * and nothing is built, so the logo is on screen for all eight seconds, at
 * full size for as long as it stands in the other scenes. What the three do
 * while the camera is out is undone while it is in: at 100 % none of their
 * cells is in the picture (`world.ts`), and the board is back as it was when
 * the camera leaves again.
 *
 * The caption stands with the logo. Nobody writes it: in this scene nothing
 * is written twice.
 */

/** The widest view. 25 % is a step of tldraw's zoom. */
const ZOOM = 0.25

/**
 * Seconds of the video, by speed setting. Second 0 is the poster frame: the
 * logo at 100 %. `reset` is the second the camera sets off, `holdFrom` the
 * second it is back, so the logo stands at full size for 2.6, 2.3 and 2.0 s
 * across the loop's seam. `zoom` is how long the way out takes, and the way
 * in; between the two the camera stands at 25 %, longest in a lively video.
 */
const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number; zoom: number }> = {
  calm: { reset: 1.2, holdFrom: 6.6, zoom: 2.3 },
  normal: { reset: 1, holdFrom: 6.7, zoom: 2.1 },
  lively: { reset: 0.85, holdFrom: 6.85, zoom: 1.9 },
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
const TICK_ID = createShapeId('world-pen-tick')
const RING_ID = createShapeId('world-pen-ring')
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

    // ── The board, with what the three have done to it since the camera left ──
    const shapes: TLShapePartial[] = out ? world.shapes.map((shape) => (shape.id === world.jobs.notes.note ? { ...shape, ...work.noteAt(s) } : shape)) : [...world.shapes]
    if (out) shapes.push(...work.shapes(s, page, world.layers))
    shapes.push(logoImageShape(editor, logo, layout.logo, 1, orderKey(world.layers + 20)))
    if (layout.caption) shapes.push(...captionShapes(CAPTION_ID, settings.caption.trim(), layout.caption, 'black', null, s, orderKey(world.layers + 21)))

    // ── People: the three at their work, the customer beside the logo ──
    const people: Collaborator[] = TEAM.map((id, who) => ({
      id,
      name: settings.collaborators[who]?.trim() || UNNAMED,
      color: TEAM_COLORS[who],
      cursor: settings.showCursors ? work.cursor(who, s) : null,
      selectedShapeIds: out ? work.selected(who, s) : [],
    }))
    const customer = settings.customerName.trim() || UNNAMED
    people.push({ id: 'customer', name: customer, color: customerColor(logo, settings), cursor: settings.showCursors ? guestPlace(frame, layout, customer) : null })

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

/** Where the customer's cursor stands: beside the logo, outside its clear space, through the whole loop. */
function guestPlace(frame: Frame, layout: Centred, name: string): Pt {
  const { logo, bottom } = layout
  const clear = clearSpace(logo)
  const reach = cursorReach(name)
  return restingPlace(
    frame,
    name,
    [
      { x: logo.x + logo.w * 0.56, y: bottom + clear + 4 },
      { x: logo.x + logo.w + clear + 4, y: logo.y + logo.h * 0.55 },
      { x: logo.x - clear - reach.right - 4, y: logo.y + logo.h * 0.55 },
      { x: logo.x + logo.w * 0.56, y: logo.y - clear - reach.below - 4 },
    ],
    [logoAir({ ...logo, h: bottom - logo.y })],
    [],
  )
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

/** The first share `p` of an open line, by its points; the last point is where the pen is. */
function partial(points: Pt[], p: number): Pt[] {
  const f = Math.min(1, Math.max(0, p)) * (points.length - 1)
  const whole = Math.floor(f)
  const drawn = points.slice(0, whole + 1)
  if (whole < points.length - 1) drawn.push(lerpPt(points[whole], points[whole + 1], f - whole))
  return drawn
}

const last = (points: Pt[]) => points[points.length - 1]

/** A place inside a cell, as near to `p` as the cell allows: where somebody waits. */
const within = (cell: Box, p: Pt): Pt => ({ x: Math.min(Math.max(p.x, cell.x + 20), cell.x + cell.w - 150), y: Math.min(Math.max(p.y, cell.y + 20), cell.y + cell.h - 50) })

/**
 * What the three do while the camera is out, each two things, one after the
 * other and spread over the time there is:
 *
 * 1. draws the two arrows the flow chart lacks, with the arrow tool;
 * 2. picks a sticky note up and sets it down at a free place on the wall,
 *    then puts a new one where it was and writes on it;
 * 3. ticks a box of the list with the pen, then draws a ring around its title.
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
  const { flow, notes, list } = world.jobs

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

  // ── 3: a tick, a ring ──
  const tickLine = tick({ x: 0, y: 0, w: list.box.w, h: list.box.h })
  const ringLine = ring({ x: 0, y: 0, w: list.title.w, h: list.title.h })
  const onTick = (p: Pt) => ({ x: list.box.x + p.x, y: list.box.y + p.y })
  const onRing = (p: Pt) => ({ x: list.title.x + p.x, y: list.title.y + p.y })
  const chair = within(list.cell, { x: list.box.x + 230, y: list.box.y + 130 })
  const p1 = from + 0.6
  const p1End = p1 + 0.4
  const p2 = Math.max(from + length * 0.5 + 0.2, p1End + 0.2 + go(onTick(tickLine[tickLine.length - 1]), onRing(ringLine[0])))
  const p2End = p2 + Math.max(0.8, (Math.PI * (list.title.w + list.title.h)) / 2 / (limit * 0.8))
  const penner: Leg[] = [
    { from: p1 - go(chair, onTick(tickLine[0])), to: p1, a: chair, b: onTick(tickLine[0]) },
    { from: p2 - go(onTick(tickLine[tickLine.length - 1]), onRing(ringLine[0])), to: p2, a: onTick(tickLine[tickLine.length - 1]), b: onRing(ringLine[0]) },
    { from: p2End + 0.25, to: p2End + 0.25 + go(onRing(ringLine[ringLine.length - 1]), chair), a: onRing(ringLine[ringLine.length - 1]), b: chair },
  ]
  /** The pen's lines as far as they are drawn at `s`. */
  const tickAt = (s: number) => partial(tickLine, steady(span(s, p1, p1End)))
  const ringAt = (s: number) => partial(ringLine, steady(span(s, p2, p2End)))

  return {
    cursor(who, s) {
      if (who === 0) return along(linker, s)
      if (who === 1) return along(mover, s)
      if (s >= p1 && s < p1End) return onTick(last(tickAt(s)))
      if (s >= p2 && s < p2End) return onRing(last(ringAt(s)))
      // Between two lines the pen is where the first one ended.
      if (s >= p1End && s < penner[1].from) return onTick(tickLine[tickLine.length - 1])
      if (s >= p2End && s < penner[2].from) return onRing(ringLine[ringLine.length - 1])
      return along(penner, s)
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
      if (s >= p1) added.push({ id: TICK_ID, type: 'draw', x: list.box.x, y: list.box.y, parentId: page, index: orderKey(layers + 4), props: strokeProps(s >= p1End ? tickLine : tickAt(s), 'green', 'xl', false, s >= p1End) } as TLShapePartial)
      if (s >= p2) added.push({ id: RING_ID, type: 'draw', x: list.title.x, y: list.title.y, parentId: page, index: orderKey(layers + 5), props: strokeProps(s >= p2End ? ringLine : ringAt(s), 'red', 'l', false, s >= p2End) } as TLShapePartial)
      return added
    },
  }
}
