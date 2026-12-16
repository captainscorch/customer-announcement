import { createShapeId, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { LOOP_SECONDS } from '../../../lib/types'
import { captionClick, captionShapes, planTyping, typedBy, typingTime, type Typing } from '../../caption'
import { fitLogo } from '../../fit'
import { getFrame } from '../../frame'
import { along, bowAround, entering, hand, idling, leaving, lerp, lerpPt, PEAK, resolveFade, span, SPEED, sweep, TEMPO, travelTime, type Leg } from '../../motion'
import { strokeColor } from '../../palette'
import {
  drawProps,
  logoImageShape,
  LOGO_SHAPE_ID,
  orderKey,
  setCamera,
  setCollaborators,
  setNextStyles,
  setPointer,
  setScribbles,
  setShapes,
  setTool,
  UNNAMED,
  writeFrame,
  type Collaborator,
} from '../../store'
import { planStrokes, STROKE_WIDTH, type Stroke } from '../../strokes'
import type { Pt } from '../../trace'
import type { Scene } from '../../types'
import { NAME_TAG } from '../../nametag'
import { compose, type Layout } from './layout'
import { cutLogo, type Box } from './parts'

/**
 * Together: three collaborators build the logo, each with a different real action: one drags a part in, one draws
 * a part, one pastes a part and pulls it to size. A selection over everything groups it into one crisp image, which
 * holds while the three stand beside it; then one of them selects it and deletes it, and the next round begins.
 *
 * Everything is tldraw: the three are presence records as a sync client delivers them, parts are crops of one
 * image asset, strokes are draw shapes, resizing writes what tldraw's resize writes. The viewer only watches.
 * Grouping stands for tldraw's Group (Cmd+G): tldraw has no flatten, and a group of the crops is the same picture.
 *
 * The canvas is never without a cursor: only the one who fetches a part crosses the picture's edge, on the side the
 * part comes from (tldraw's off-screen hint is off, `chrome.ts`). Every action starts at least 0.4 s after the one
 * before, so each is seen alone first; no cursor goes faster than 60 px per frame of a 1080p export (`travelTime`),
 * and the round is as long as its longest chain of moves. Whoever is done steps back to their place.
 *
 * The logo is cut where it has gaps (`cutLogo`); a single mark is drawn small, moved and pulled to size instead.
 * tldraw hangs a name tag right of its cursor, so where a logo leaves less room than that (every wide logo in 9:16
 * and 1:1), nobody works at its right end: the part is pulled by its bottom left corner and the selection stops short.
 */

/** The cast, in the order of `settings.collaborators`. Colours from tldraw's own user colours. */
const CAST = [
  { id: 'together-1', color: '#F2555A' },
  { id: 'together-2', color: '#11B3A3' },
  { id: 'together-3', color: '#9D5BD2' },
]
/** Who does what: an index into the cast. */
const DRAWS = 0
const MOVES = 1
const RESIZES = 2

/**
 * The beats by speed setting, in seconds. Second 0 is the poster frame, the finished logo with the three beside
 * it.
 *
 * - `reset`: one of the three clicks the logo; Delete follows `SELECT_HOLD` later.
 * - `merge`: the logo is one image again by then; a round of long ways may merge later. A round of parts is planned
 *   to it and merges sooner (`HEAD_START`, `OVERLAP`), so the logo stands without a selection on it for about
 *   2.3 s calm, 2.0 s normal and 1.7 s lively.
 * - `draw`: the share of the time the pen takes. A calm hand draws to the end; a lively one is done early.
 * - `pull`: the least seconds a pull to size takes; `pulls`: in one go, or two with a look in between.
 * - `over`: a pull in one go ends this share of its way too far, and is taken back after a look.
 * - `aside`: whoever brought a part steps back until the parts are grouped.
 * - `nudge`: the part is set down a little off and pushed home later.
 *
 * So a calm round has the fewest moves and a lively one the most: the same three actions, with the stepping back,
 * second look and correction people at work make.
 */
interface Beats {
  reset: number
  merge: number
  draw: number
  pull: number
  pulls: 1 | 2
  over: number
  aside: boolean
  nudge: boolean
}
const BEATS: Record<Settings['speed'], Beats> = {
  calm: { reset: 0.95, merge: 6.7, draw: 1, pull: 1.2, pulls: 1, over: 0, aside: false, nudge: false },
  normal: { reset: 0.85, merge: 6.9, draw: 0.9, pull: 0.9, pulls: 1, over: 0.1, aside: true, nudge: false },
  lively: { reset: 0.75, merge: 7.1, draw: 0.72, pull: 0.8, pulls: 2, over: 0, aside: true, nudge: true },
}
/** The selection box stands this long before Delete, so the click is seen. */
const SELECT_HOLD = 0.35
/** After the merge whoever finished keeps the logo selected for a moment, then steps aside: 8 frames. */
const SETTLE = 8 / 30
/** The sketch becomes the real logo. */
const RESOLVE = 0.4
/** Every action has this long alone before the next one starts. */
const ALONE = 0.4
/**
 * Whoever fetches a part sets out while the logo is still selected, so the part comes in `ALONE` after Delete and
 * the pen sets on `ALONE` after that: the round is this much sooner on its way, and done as much sooner.
 */
const HEAD_START = 0.13
/** The marquee that groups the parts may start this long before the pen lifts, and this much sooner than it did. */
const OVERLAP = 0.2
/** Nothing moves this close to the loop's seam, so the last frame and the first are one picture. */
const SEAM = 0.1
/** A part set down off its place: this far, in CSS pixels, and the seconds it takes to push it home. */
const NUDGE = { x: 18, y: 12, time: 0.35 }
/** Pulled to size in two goes, the first one does this much of the way. */
const FIRST_PULL = 0.8

/** A pull that went too far is looked at for `look` seconds and taken back in `back`. */
const TAKE_BACK = { look: 0.2, back: 0.3 }

/**
 * The two goes of a pull, or the one: when each starts and ends, and how far the pull is at second `s`, 0 – 1.
 *
 * @param over A pull in one go ends this share of its way too far (`at` is above 1 then) and is taken back in a second go.
 */
function pullOf(from: number, time: number, pulls: 1 | 2, over = 0) {
  if (pulls === 1 && over > 0) {
    const firstTo = from + time
    const secondFrom = firstTo + TAKE_BACK.look
    const to = secondFrom + TAKE_BACK.back
    return { from, to, firstTo, secondFrom, at: (s: number) => (1 + over) * hand(span(s, from, firstTo)) - over * hand(span(s, secondFrom, to)) }
  }
  if (pulls === 1) return { from, to: from + time, firstTo: from + time, secondFrom: from + time, at: (s: number) => hand(span(s, from, from + time)) }
  const firstTo = from + time * FIRST_PULL
  const secondFrom = firstTo + 0.25
  const to = secondFrom + Math.max(0.3, time * 0.35)
  return { from, to, firstTo, secondFrom, at: (s: number) => FIRST_PULL * hand(span(s, from, firstTo)) + (1 - FIRST_PULL) * hand(span(s, secondFrom, to)) }
}
/** How long `pullOf` takes. */
const pullLength = (time: number, pulls: 1 | 2, over = 0) => (pulls === 1 ? time + (over > 0 ? TAKE_BACK.look + TAKE_BACK.back : 0) : time * FIRST_PULL + 0.25 + Math.max(0.3, time * 0.35))

/** A part arrives smaller than it should be, so that pulling it to size is worth a gesture. */
const PASTED_SCALE = 0.5
const CARRIED_SCALE = 0.62
const DRAFT_SCALE = 0.7

/** Clear space between a name tag and the edge of the picture. */
const EDGE = 6

const CAPTION_ID = createShapeId('caption')
const partId = (index: number) => createShapeId(`together-part-${index}`)
const strokeId = (index: number) => createShapeId(`together-stroke-${index}`)

export const together: Scene = {
  id: 'together',
  name: 'Together',
  // The scene's clock is the video's: it starts on the finished logo, and the logo is cleared from `reset` on.
  posterT: 0,
  // The fetched and pasted parts are crops of the real logo: the drawn part takes the logo's colors to match them.

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const names = CAST.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
    const layout = compose(getFrame(editor), logo, settings, names)
    const { reset } = BEATS[settings.speed]
    const clear = reset + SELECT_HOLD

    let shapes: TLShapePartial[] = []
    const people: Collaborator[] = []

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      // The whole logo as a real image shape; the parts are crops of the same asset.
      const image = logoImageShape(editor, logo, layout.logo, 1, orderKey(0))
      const build = buildOf(logo, layout, settings)
      const layers = build.layers
      // The caption stands until the logo is cleared, and is written anew in the round, by whoever is free first.
      const caption = layout.caption ? captionShapes(CAPTION_ID, settings.caption.trim(), layout.caption, 'black', s < clear ? null : build.typing, s, orderKey(layers + 5)) : []

      // ── Shapes: the finished logo, except while it is being built ──
      const moment = s >= clear && s < build.merge ? build.at(s, image) : null
      shapes = moment ? [...moment.shapes, ...caption] : [{ ...image, index: orderKey(layers + 4) }, ...caption]

      // ── People: rest beside the logo → clear it → build → step aside ──
      CAST.forEach((member, who) => {
        // Everybody's round begins when they leave their resting place; before that they rest on from the loop before.
        const cursor = idling((q) => build.cursor(who, q < build.leave[who] ? q + LOOP_SECONDS : q), s, who, LOOP_SECONDS)
        let selectedShapeIds: TLShapeId[] = moment?.people[who].selected ?? []
        const brush = moment?.people[who].brush ?? null
        if (!moment) {
          // A click selects the logo; Delete follows.
          if (who === RESIZES && s >= reset && s < clear) selectedShapeIds = layout.caption ? [LOGO_SHAPE_ID, CAPTION_ID] : [LOGO_SHAPE_ID]
          if (who === build.finisher && s >= build.merge && s < build.merge + SETTLE) selectedShapeIds = [LOGO_SHAPE_ID]
        }
        people.push({ ...member, name: names[who], cursor: settings.showCursors ? cursor : null, selectedShapeIds, brush })
      })

      setShapes(editor, shapes)
      // The viewer only watches: select tool, nothing selected, nothing in hand.
      setTool(editor, 'select')
      setNextStyles(editor, { color: strokeColor(0), fill: settings.fill, dash: settings.dash, size: settings.strokeSize })
      editor.setErasingShapes([])
      setScribbles(editor, [])
      setPointer(editor, { x: 0, y: 0 })
    })
    setCollaborators(editor, people)
  },
}

// ─────────────────────────── The build, between Delete and the merge ───────────────────────────

interface Act {
  selected: TLShapeId[]
  brush?: Box | null
}

interface Moment {
  shapes: TLShapePartial[]
  people: [Act, Act, Act]
}

interface Build {
  /** Layers the build uses below the finished logo. */
  layers: number
  /** The second the logo is one crisp image again. */
  merge: number
  /** Who has the logo selected at the merge. */
  finisher: number
  /** The second each one leaves their resting place. */
  leave: [number, number, number]
  /** When the caption is written, or null without one. */
  typing: Typing | null
  /** Where cursor `who` is at second `u`, counted from `leave[who]` through one whole loop. */
  cursor(who: number, u: number): Pt
  /** The shapes at second `s` between Delete and the merge, and who holds what. `image` is the whole logo as an image shape. */
  at(s: number, image: TLShapePartial): Moment
}

const builds = new WeakMap<PreparedLogo, Map<string, Build>>()

/** The build for a logo in a layout. Cached: it only depends on the logo, the frame and a few settings. */
function buildOf(logo: PreparedLogo, layout: Layout, settings: Settings): Build {
  const { frame } = layout
  const key = JSON.stringify([
    frame,
    layout.park,
    layout.reach,
    settings.speed,
    settings.logoScale,
    settings.caption,
    settings.strokeSize,
    settings.fill,
    settings.dash,
  ])
  let cached = builds.get(logo)
  if (!cached) builds.set(logo, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const parts = cutLogo(logo.trace)
  const build = parts.length > 1 ? buildFromParts(logo, layout, settings) : buildSingleMark(logo, layout, settings)
  // A preview and an export stage use two frames at once; older ones are not needed again.
  if (cached.size >= 6) cached.delete(cached.keys().next().value!)
  cached.set(key, build)
  return build
}

/** The cursors of a build: each on its path of moves until it is back at its place, then there. */
function cursorsOf(legs: Leg[][], parked: number[], park: Pt[], pen: (u: number) => Pt | null, layout: Layout) {
  const { frame, reach } = layout
  // A free way keeps its bow in the picture, name tag and all.
  const rooms = reach.map((right) => ({ x: 4, y: 4, w: frame.width - 8 - right, h: frame.height - 8 - NAME_TAG.top - NAME_TAG.height }))
  return (who: number, u: number): Pt => {
    if (u >= parked[who]) return park[who]
    return (who === DRAWS ? pen(u) : null) ?? along(legs[who], u, rooms[who])
  }
}

/**
 * The way home for whoever is free first, by way of the caption if there is one: a click where its line will
 * stand, a step off it, the keys, then back.
 *
 * @param from The second they are free, at `a`.
 * @param by The second the logo is whole: the caption stands by then, typed faster if it has to be.
 */
function writing(layout: Layout, settings: Settings, from: number, by: number, a: Pt, home: Pt, go: (a: Pt, b: Pt, min?: number) => number, bow?: number): { legs: Leg[]; parked: number; typing: Typing | null } {
  const text = settings.caption.trim()
  if (!layout.caption || !text) {
    const parked = from + go(a, home)
    return { legs: [{ from, to: parked, a, b: home, bow }], parked, typing: null }
  }
  const line = captionClick(layout.caption)
  // Off the line, so the arrow and its name tag do not stand on what is being written.
  const off = { x: line.x + 16, y: line.y + 26 }
  const click = from + go(a, line)
  // Written with all the time it wants, unless the logo is whole before that: the hold shows the caption too.
  const back = go(off, home)
  const typing = planTyping(text, click, Math.min(click + typingTime(text), by, LOOP_SECONDS - SEAM - 0.05 - back - 0.2))
  const leave = typedBy(typing) + 0.2
  return {
    legs: [
      { from, to: click, a, b: line },
      { from: click + 0.1, to: click + 0.1 + go(line, off, 0.2), a: line, b: off, bow: 0 },
      { from: leave, to: leave + back, a: off, b: home },
    ],
    parked: leave + back,
    typing,
  }
}

/** The one who clears the logo: over to it by `reset`, a click, Delete. Returns the point on the logo and the move there. */
function clearing(layout: Layout, from: Pt, reset: number, limit: number): { target: Pt; leg: Leg } {
  // Where the logo is nearest to them, well inside it: the way there has to fit into the lead-in.
  const { logo } = layout
  const target = {
    x: Math.min(Math.max(from.x, logo.x + logo.w * 0.2), logo.x + logo.w * 0.7),
    y: Math.min(Math.max(from.y, logo.y + logo.h * 0.3), logo.y + logo.h * 0.6),
  }
  return { target, leg: { from: Math.max(SEAM, reset - travelTime(from, target, undefined, limit)), to: reset, a: from, b: target } }
}

/** A logo with gaps. Three parts: dragged in, drawn, pasted small and pulled to size. Two: one drawn, the other dragged in small and pulled to size by someone else. */
function buildFromParts(logo: PreparedLogo, layout: Layout, settings: Settings): Build {
  const { frame, park } = layout
  // The speed's manners, as far as the round has time for them: see "The round's length" below.
  let beats = BEATS[settings.speed]
  const clear = beats.reset + SELECT_HOLD
  // How fast this hand moves, alone and with something in tow.
  const tempo = TEMPO[settings.speed]
  const limit = SPEED.cursor * tempo.haste
  const go = (a: Pt, b: Pt, min?: number) => travelTime(a, b, min, limit)
  const parts = cutLogo(logo.trace).map((part) => ({
    ...part,
    page: { x: layout.logo.x + part.box.x * layout.logo.w, y: layout.logo.y + part.box.y * layout.logo.h, w: part.box.w * layout.logo.w, h: part.box.h * layout.logo.h },
  }))
  const three = parts.length === 3
  const drawn = three ? 1 : 0
  const carried = three ? 0 : 1
  const pasted = three ? 2 : -1
  const resized = three ? pasted : carried

  // ── The drawn part: real draw shapes, as in the Sketch scene ──
  const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
  const layers = fitted.contours.length * 4
  const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })
  const contours = parts[drawn].contours

  // ── The part that is pulled to size by a bottom corner; the corner across from it stays ──
  const pull = parts[resized].page
  const smallScale = three ? PASTED_SCALE : CARRIED_SCALE
  // By the right corner, unless the name tag would leave the picture there.
  const pullLeft = frame.width - (pull.x + pull.w) < layout.reach[RESIZES] + EDGE
  const pulledBox = (scale: number): Box => ({ x: pullLeft ? pull.x + pull.w * (1 - scale) : pull.x, y: pull.y, w: pull.w * scale, h: pull.h * scale })
  const cornerOf = (box: Box) => ({ x: pullLeft ? box.x : box.x + box.w, y: box.y + box.h })
  const small = pulledBox(smallScale)
  const smallCorner = cornerOf(small)
  const fullCorner = cornerOf(pull)

  // ── The carried part: fetched from the nearer side; with two parts it comes in small, for the pull to finish ──
  const carry = three ? parts[carried].page : small
  const side = layout.fetchSide
  const grab = { x: carry.w * 0.6, y: carry.h * 0.55 }
  // Off stage the part is out of the picture, and so is the name tag of the cursor that holds it.
  const hidden = side < 0 ? Math.max(8, layout.reach[MOVES] + 8 - (carry.w - grab.x)) : 8
  const carryFrom = {
    x: side < 0 ? -carry.w - hidden : frame.width + hidden,
    y: Math.max(4, carry.y - Math.min(48, frame.height * 0.08)),
  }
  const pickUp = { x: carryFrom.x + grab.x, y: carryFrom.y + grab.y }
  // Set down where it belongs, or a little short of it and too high, to be pushed home later.
  const droppedAt = (nudge: boolean): Box => (nudge ? { x: carry.x + side * NUDGE.x, y: carry.y - NUDGE.y, w: carry.w, h: carry.h } : carry)
  const setDownAt = (nudge: boolean) => ({ x: droppedAt(nudge).x + grab.x, y: droppedAt(nudge).y + grab.y })
  let setDown = setDownAt(beats.nudge)
  const home = { x: carry.x + grab.x, y: carry.y + grab.y }
  // Where the cursor crosses the edge on its way to fetch: just far enough that its tag is gone.
  const outPoint = { x: side < 0 ? -(layout.reach[MOVES] + 8) : frame.width + 8, y: lerp(park[MOVES].y, pickUp.y, 0.6) }

  // ── The selection that groups the parts: a brush from a top corner to the bottom corner across ──
  // It ends on its owner's side, so the way home is short; in a narrow frame it may stop short of the edge to keep
  // the name tag in the picture (tldraw's brush takes what it touches).
  const brushLeft = Math.max(6, layout.logo.x - 18)
  const brushRight = Math.min(frame.width - layout.reach[MOVES] - EDGE, layout.logo.x + layout.logo.w + 16)
  const brushFrom = { x: side < 0 ? brushRight : brushLeft, y: Math.max(6, layout.logo.y - 18) }
  const brushTo = { x: side < 0 ? brushLeft : brushRight, y: layout.logo.y + layout.logo.h + 14 }

  // ── The fetcher: out across the edge, in with the part (a little faster than a bare cursor), aside, push, brush ──
  const dragLimit = SPEED.cap * 0.97 * tempo.haste
  const centre = { x: layout.logo.x + layout.logo.w / 2, y: layout.logo.y + layout.logo.h / 2 }
  // Off as the click on the logo is seen, so the part is on its way in `ALONE` after Delete.
  const outFrom = Math.max(beats.reset + 0.1, clear + ALONE - 0.05 - go(park[MOVES], outPoint))
  const out: Leg = { from: outFrom, to: outFrom + go(park[MOVES], outPoint), a: park[MOVES], b: outPoint, pace: leaving }
  const dragFrom = Math.max(clear + ALONE, out.to)
  const dragTime = (to: Pt) => Math.max(0.75, travelTime(pickUp, to, 0, dragLimit, PEAK.entering))
  let dragTo = dragFrom + dragTime(setDown)
  // The marquee: an unhurried drag at one speed, eased in and out at its ends (`sweep`).
  const brushTime = travelTime(brushFrom, brushTo, 0.4, dragLimit, PEAK.steady)
  // What whoever fetched does between setting the part down and the brush. `wait` is how long they stand aside.
  const between = (wait: number) => {
    const legs: Leg[] = []
    let at = setDown
    let free = dragTo + 0.05
    let nudgeFrom = dragTo
    let nudgeTo = dragTo
    if (beats.aside) {
      const back = free + 0.1 + go(at, park[MOVES])
      legs.push({ from: free + 0.1, to: back, a: at, b: park[MOVES] })
      at = park[MOVES]
      free = back + wait
    }
    if (beats.nudge) {
      const there = free + go(at, setDown)
      legs.push({ from: free, to: there, a: at, b: setDown })
      nudgeFrom = there + 0.1
      nudgeTo = nudgeFrom + NUDGE.time
      legs.push({ from: nudgeFrom, to: nudgeTo, a: setDown, b: home, bow: 0 })
      // And back to their place again: nobody stands on the logo while the others work on it.
      const aside = nudgeTo + 0.1 + go(home, park[MOVES])
      legs.push({ from: nudgeTo + 0.1, to: aside, a: home, b: park[MOVES] })
      at = park[MOVES]
      free = aside + 0.2
    }
    return { legs, at, free, nudgeFrom, nudgeTo, toBrush: go(at, brushFrom) }
  }

  // ── The round's length: the fetcher's chain is the longest; the last one is home before the seam ──
  // Where a wide part's long ways leave no time, the push home goes first, then the step aside: the hold keeps its
  // length and such a round is no busier than a normal one.
  const latest = Math.min(BEATS[settings.speed].merge - HEAD_START, LOOP_SECONDS - SEAM - SETTLE - go(brushTo, park[MOVES]))
  const chainOf = () => {
    const soonest = between(0.3)
    return { soonest, chain: soonest.free + soonest.toBrush + 0.05 + brushTime + 0.03 }
  }
  let { soonest, chain } = chainOf()
  for (const plainer of [{ nudge: false }, { nudge: false, aside: false }]) {
    if (chain <= latest) break
    beats = { ...beats, ...plainer }
    setDown = setDownAt(beats.nudge)
    dragTo = dragFrom + dragTime(setDown)
    ;({ soonest, chain } = chainOf())
  }
  // The pen has the time it had when the round ended at `due`.
  const due = Math.max(chain, latest)
  const drawFrom = Math.max(clear + 2 * ALONE, dragFrom + ALONE)
  const drawTo = Math.max(drawFrom + 0.6, lerp(drawFrom, due - RESOLVE - 0.05, beats.draw))
  // The logo is whole once the drawn part has resolved and the marquee has closed. The marquee starts up to
  // `OVERLAP` sooner than a round ending at `due` would have it, while the pen draws its last: the hold gets that.
  const dueStart = due - 0.03 - brushTime
  const soonestStart = Math.min(dueStart, Math.max(dueStart, drawTo) - OVERLAP)
  const merge = Math.max(chain, drawTo + RESOLVE + 0.05, soonestStart + brushTime + 0.03)
  const brushEnd = merge - 0.03
  const brushStart = brushEnd - brushTime
  // With time to spare, a part is pushed home in the middle of the round, not right after it came in.
  const plan = between(0.3 + Math.max(0, brushStart - 0.15 - soonest.toBrush - soonest.free) * 0.55)
  const { nudgeFrom, nudgeTo } = plan
  const dropped = droppedAt(beats.nudge)
  // Over to where the brush starts: at once for a calm hand, which waits there; just in time for the others.
  const toCorner = beats.aside ? Math.max(plan.free, brushStart - 0.15 - plan.toBrush) : plan.free
  const stepOut = merge + SETTLE
  const parked = [0, stepOut + go(brushTo, park[MOVES]), 0]
  const mover: Leg[] = [
    out,
    // Out of the picture the cursor takes hold of the part; nobody sees the step from one spot to the other.
    { from: dragFrom, to: dragTo, a: pickUp, b: setDown, pace: entering, bow: 0 },
    ...plan.legs,
    { from: toCorner, to: toCorner + plan.toBrush, a: plan.at, b: brushFrom },
    { from: brushStart, to: brushEnd, a: brushFrom, b: brushTo, pace: sweep(brushTime), bow: 0 },
    // Whoever grouped the logo ends at its far corner and walks back around it, not across it.
    { from: stepOut, to: parked[MOVES], a: brushTo, b: park[MOVES], bow: bowAround(brushTo, park[MOVES], centre) },
  ]

  // ── Who draws: over to the first point, the strokes, aside ──
  const strokes = planStrokes(fitted, settings, { from: drawFrom, to: drawTo, indices: contours })
  // Where the pen starts and lifts off, as the plan has it: its first stroke may be a counter, its last an open line.
  const firstPoint = toPage(strokes[0]?.contour.points[0] ?? fitted.contours[contours[0]].points[0])
  const lastPoint = strokes.length ? toPage(strokes[strokes.length - 1].end) : firstPoint
  const toFirst = Math.min(clear + 0.1, drawFrom - go(park[DRAWS], firstPoint))
  parked[DRAWS] = drawTo + 0.1 + go(lastPoint, park[DRAWS])
  const drawer: Leg[] = [
    { from: toFirst, to: toFirst + go(park[DRAWS], firstPoint), a: park[DRAWS], b: firstPoint },
    // The pen itself does the drawing (`penOn`); this only says where it stands afterwards.
    { from: drawTo - 0.01, to: drawTo, a: firstPoint, b: lastPoint },
    { from: drawTo + 0.1, to: parked[DRAWS], a: lastPoint, b: park[DRAWS] },
  ]

  // ── Who clears the logo and then pulls a part to size ──
  // tldraw pastes a shape where it was copied from, not at the cursor, so the cursor can wait where the part's corner will be.
  const { target, leg: approach } = clearing(layout, park[RESIZES], beats.reset, limit)
  // A third of the way into the drawing, so the three actions are spread over the round.
  const paste = Math.max(drawFrom + ALONE, dragTo + 0.08, lerp(drawFrom, drawTo, 0.3))
  const pullTime = Math.max(go(smallCorner, fullCorner, 0.4), beats.pull)
  // With two parts the one that is pulled is the one that was carried in: it is pushed home first.
  const soonestPull = Math.max(paste + 0.12, three ? 0 : nudgeTo + 0.15)
  // Too far and back again, where the round has the time for it and the name tag stays in the picture.
  const farCorner = lerpPt(smallCorner, fullCorner, 1 + beats.over)
  const over = beats.pulls === 1 && soonestPull + pullLength(pullTime, 1, beats.over) <= brushEnd - 0.15 && farCorner.x + layout.reach[RESIZES] <= frame.width - 2 ? beats.over : 0
  const pullFrom = Math.min(soonestPull, Math.max(paste + 0.12, brushEnd - 0.15 - pullLength(pullTime, beats.pulls, over)))
  const pulling = pullOf(pullFrom, pullTime, beats.pulls, over)
  const pullTo = pulling.to
  const midCorner = over ? farCorner : lerpPt(smallCorner, fullCorner, FIRST_PULL)
  // Whoever pulled a part writes the caption; where the pull comes late, whoever drew is free sooner and writes it.
  const afterPull = writing(layout, settings, pullTo + 0.2, merge, fullCorner, park[RESIZES], go, bowAround(fullCorner, park[RESIZES], centre))
  const afterDraw = writing(layout, settings, drawTo + 0.1, merge, lastPoint, park[DRAWS], go)
  const unhurried = (typing: Typing | null) => !typing || typing.to - typing.from >= [...settings.caption.trim()].length / 12
  const penWrites = !unhurried(afterPull.typing) && afterDraw.typing !== null && afterDraw.typing.click < afterPull.typing!.click
  const written = penWrites ? afterDraw : afterPull
  if (penWrites) {
    parked[DRAWS] = written.parked
    drawer.splice(-1, 1, ...written.legs)
    parked[RESIZES] = pullTo + 0.2 + go(fullCorner, park[RESIZES])
  } else parked[RESIZES] = written.parked
  const resizer: Leg[] = [
    approach,
    { from: clear + 0.2, to: clear + 0.2 + go(target, smallCorner), a: target, b: smallCorner },
    ...(beats.pulls === 2 || over
      ? [
          { from: pulling.from, to: pulling.firstTo, a: smallCorner, b: midCorner, bow: 0 },
          { from: pulling.secondFrom, to: pulling.to, a: midCorner, b: fullCorner, bow: 0 },
        ]
      : [{ from: pulling.from, to: pulling.to, a: smallCorner, b: fullCorner, bow: 0 }]),
    ...(penWrites ? [{ from: pullTo + 0.2, to: parked[RESIZES], a: fullCorner, b: park[RESIZES], bow: bowAround(fullCorner, park[RESIZES], centre) }] : written.legs),
  ]
  const scaleAt = (s: number) => lerp(smallScale, 1, pulling.at(s))

  const cursor = cursorsOf([drawer, mover, resizer], parked, park, (u) => (u >= drawFrom && u < drawTo ? penOn(strokes, u, layout.logo, 1) : null), layout)

  return {
    layers,
    merge,
    finisher: MOVES,
    leave: [drawer[0].from, out.from, approach.from],
    typing: written.typing,
    cursor,

    at(s, image) {
      const shapes: TLShapePartial[] = []
      const crop = (index: number, box: Box, opacity: number) => cropShape(image, partId(index), box, parts[index].box, opacity, orderKey(layers + index))

      // Strokes, then the drawn part resolving into its crisp crop.
      const fade = resolveFade(span(s, drawTo, drawTo + RESOLVE))
      strokeShapes(shapes, strokes, s, fade.sketch, layout.logo, 1, fitted.contours.length)
      if (fade.logo >= 0.01) shapes.push(crop(drawn, parts[drawn].page, fade.logo))

      // The carried part, from the moment it is picked up off stage. With two parts it is the one pulled to size later.
      const holder = cursor(MOVES, s)
      if (s >= dragFrom) {
        const inHand = s < dragTo || (s >= nudgeFrom && s < nudgeTo)
        const held = inHand ? { x: holder.x - grab.x, y: holder.y - grab.y, w: carry.w, h: carry.h } : s < nudgeFrom ? dropped : carry
        shapes.push(crop(carried, three || s < pullFrom ? held : pulledBox(scaleAt(s)), 1))
      }

      // The pasted part appears small, then grows from the corner it is pulled by.
      if (three && s >= paste) shapes.push(crop(pasted, pulledBox(scaleAt(s)), 1))

      // Who holds what.
      const mover: Act = { selected: (s >= dragFrom && s < dragTo) || (s >= nudgeFrom - 0.06 && s < nudgeTo && nudgeTo > dragTo) ? [partId(carried)] : [] }
      if (s >= brushStart) {
        const box = { x: Math.min(brushFrom.x, holder.x), y: brushFrom.y, w: Math.abs(holder.x - brushFrom.x), h: holder.y - brushFrom.y }
        mover.brush = box
        // tldraw's brush takes every shape it touches.
        mover.selected = parts.flatMap((part, index) => (part.page.x < box.x + box.w && part.page.x + part.page.w > box.x && part.page.y < box.y + box.h ? [partId(index)] : []))
      }
      const resizer: Act = { selected: s >= paste && s < pullTo + 0.08 ? [partId(resized)] : [] }

      return { shapes, people: [{ selected: [] }, mover, resizer] }
    },
  }
}

/** A logo without a gap is not sliced and nobody fetches: one draws the whole mark small and a little off, one moves it, one pulls it to size; then the strokes resolve into the image. */
function buildSingleMark(logo: PreparedLogo, layout: Layout, settings: Settings): Build {
  const { park } = layout
  const box = layout.logo
  const beats = BEATS[settings.speed]
  const clear = beats.reset + SELECT_HOLD
  const limit = SPEED.cursor * TEMPO[settings.speed].haste
  const go = (a: Pt, b: Pt, min?: number) => travelTime(a, b, min, limit)

  // Drawn at the smaller size; pulling it up later scales the strokes, as tldraw's resize does.
  const fitted = fitLogo(logo, box.w * DRAFT_SCALE, STROKE_WIDTH[settings.strokeSize] + 1)
  const count = fitted.contours.length
  const layers = count * 4

  // Pulled to size by its bottom right corner, unless the name tag would leave the picture there.
  const pullLeft = layout.frame.width - (box.x + box.w) < layout.reach[RESIZES] + EDGE
  const slack = { x: box.w * (1 - DRAFT_SCALE), y: box.h * (1 - DRAFT_SCALE) }
  // The draft sits low in the logo's box, toward the side it will be pulled to, and is moved up into the corner across from it.
  const draft = { x: box.x + slack.x * (pullLeft ? 0.15 : 0.85), y: box.y + slack.y * 0.7 }
  const placed = { x: pullLeft ? box.x + slack.x : box.x, y: box.y }
  const cornerOf = (grow: number) => {
    const w = box.w * DRAFT_SCALE * grow
    return { x: pullLeft ? box.x + box.w - w : box.x + w, y: box.y + box.h * DRAFT_SCALE * grow }
  }
  const smallCorner = cornerOf(1)
  const fullCorner = cornerOf(1 / DRAFT_SCALE)

  // A logo of nothing but specks has no contours: then there is nothing to draw and the image simply resolves.
  const onDraft = (p: Pt) => ({ x: draft.x + p.x, y: draft.y + p.y })
  const firstGuess = onDraft(fitted.contours[0]?.points[0] ?? { x: 0, y: 0 })
  const grab = { x: box.w * DRAFT_SCALE * 0.45, y: box.h * DRAFT_SCALE * 0.5 }
  const gripPoint = { x: draft.x + grab.x, y: draft.y + grab.y }
  const dropPoint = { x: placed.x + grab.x, y: placed.y + grab.y }
  const hover = { x: Math.max(layout.frame.safe.x, draft.x - 30), y: draft.y + box.h * DRAFT_SCALE * 0.8 }

  // Moved into place in one go, or set down a little short of it first and pushed home before it is handed over.
  const short = beats.nudge ? lerpPt(placed, draft, 0.3) : placed
  const shortPoint = { x: short.x + grab.x, y: short.y + grab.y }

  // ── Beats, counted back from the merge: resolve, pull, hand over, move, grip, draw; the puller is home before the seam ──
  const merge = Math.min(beats.merge, LOOP_SECONDS - SEAM - SETTLE - go(fullCorner, park[RESIZES]))
  const pullTime = Math.max(go(smallCorner, fullCorner, 0.35), beats.pull)
  const pull = pullOf(merge - RESOLVE - 0.03 - pullLength(pullTime, beats.pulls), pullTime, beats.pulls)
  const midCorner = lerpPt(smallCorner, fullCorner, FIRST_PULL)
  const handover = pull.from - 0.08
  const moveTo = handover - 0.05
  const moveTime = Math.max(go(gripPoint, shortPoint, 0.35), beats.pull * 0.7)
  const pushFrom = beats.nudge ? moveTo - NUDGE.time : moveTo
  const latestMove = (beats.nudge ? pushFrom - 0.5 : moveTo) - moveTime
  // The pen has the time until the others must start; a lively hand is done early, and the drawing is moved at once.
  const windowFrom = (start: Pt) => {
    const from = clear + 0.1 + go(park[DRAWS], start)
    return { from, to: Math.max(from + 0.6, lerp(from, latestMove - 0.18, beats.draw)) }
  }
  // The plan may start with a counter (`planStrokes`): the way is timed for the farther of the two starts.
  const guessed = planStrokes(fitted, settings, windowFrom(firstGuess))
  const planStart = guessed[0] ? onDraft(guessed[0].contour.points[0]) : firstGuess
  const window = windowFrom(go(park[DRAWS], planStart) > go(park[DRAWS], firstGuess) ? planStart : firstGuess)
  const strokes = planStrokes(fitted, settings, window)
  const firstPoint = strokes[0] ? onDraft(strokes[0].contour.points[0]) : firstGuess
  const lastPoint = strokes.length ? onDraft(strokes[strokes.length - 1].end) : firstPoint
  const drawFrom = window.from
  const drawTo = window.to
  const grip = beats.nudge ? drawTo + 0.18 - 0.08 : latestMove - 0.08
  const moveFrom = grip + 0.08
  const moved = moveFrom + moveTime

  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  const stepOut = merge + SETTLE
  // Whoever drew is done first, and writes the caption while the drawing is moved and pulled to size.
  const written = writing(layout, settings, drawTo + 0.05, merge, lastPoint, park[DRAWS], go)
  const parked = [written.parked, handover + 0.05 + go(dropPoint, park[MOVES]), stepOut + go(fullCorner, park[RESIZES])]

  const drawer: Leg[] = [
    { from: clear + 0.1, to: drawFrom, a: park[DRAWS], b: firstPoint },
    // The pen itself does the drawing (`penOn`); this only says where it stands afterwards.
    { from: drawTo - 0.01, to: drawTo, a: firstPoint, b: lastPoint },
    ...written.legs,
  ]
  // A calm hand stays in its place until the drawing is done. The others come over and watch it from beside the drawing.
  const toGrip = go(beats.aside ? hover : park[MOVES], gripPoint)
  const mover: Leg[] = [
    ...(beats.aside ? [{ from: clear + 0.3, to: clear + 0.3 + go(park[MOVES], hover), a: park[MOVES], b: hover }] : []),
    { from: grip - toGrip, to: grip, a: beats.aside ? hover : park[MOVES], b: gripPoint },
    { from: moveFrom, to: moved, a: gripPoint, b: shortPoint, bow: 0 },
    ...(beats.nudge ? [{ from: pushFrom, to: moveTo, a: shortPoint, b: dropPoint, bow: 0 }] : []),
    { from: handover + 0.05, to: parked[MOVES], a: dropPoint, b: park[MOVES] },
  ]
  const { target, leg: approach } = clearing(layout, park[RESIZES], beats.reset, limit)
  const resizer: Leg[] = [
    approach,
    { from: clear + 0.2, to: clear + 0.2 + go(target, smallCorner), a: target, b: smallCorner },
    ...(beats.pulls === 2
      ? [
          { from: pull.from, to: pull.firstTo, a: smallCorner, b: midCorner, bow: 0 },
          { from: pull.secondFrom, to: pull.to, a: midCorner, b: fullCorner, bow: 0 },
        ]
      : [{ from: pull.from, to: pull.to, a: smallCorner, b: fullCorner, bow: 0 }]),
    { from: stepOut, to: parked[RESIZES], a: fullCorner, b: park[RESIZES], bow: bowAround(fullCorner, park[RESIZES], centre) },
  ]

  const growAt = (s: number) => lerp(1, 1 / DRAFT_SCALE, pull.at(s))
  const originAt = (s: number) => {
    const at = s < pushFrom ? lerpPt(draft, short, hand(span(s, moveFrom, moved))) : lerpPt(short, placed, hand(span(s, pushFrom, moveTo)))
    // Pulled by its left corner, the drawing grows to the left: its right edge stays.
    return pullLeft ? { x: at.x - box.w * DRAFT_SCALE * (growAt(s) - 1), y: at.y } : at
  }

  return {
    layers,
    merge,
    finisher: RESIZES,
    leave: [clear + 0.1, mover[0].from, approach.from],
    typing: written.typing,
    cursor: cursorsOf([drawer, mover, resizer], parked, park, (u) => (u >= drawFrom && u < drawTo ? penOn(strokes, u, draft, 1) : null), layout),

    at(s, image) {
      const shapes: TLShapePartial[] = []
      const fade = resolveFade(span(s, merge - RESOLVE, merge))
      strokeShapes(shapes, strokes, s, fade.sketch, originAt(s), growAt(s), count)
      const drawing = shapes.map((shape) => shape.id)
      if (fade.logo >= 0.01) shapes.push({ ...image, opacity: fade.logo, index: orderKey(layers + 4) })

      const mover: Act = { selected: s >= grip && s < handover ? drawing : [] }
      const resizer: Act = { selected: s >= handover ? drawing : [] }
      return { shapes, people: [{ selected: [] }, mover, resizer] }
    },
  }
}

// ─────────────────────────── Vocabulary ───────────────────────────

/** Adds the strokes as they stand at second `s`, placed by `origin` and `scale`: tldraw's resize of a draw shape scales its points and keeps its stroke width. */
function strokeShapes(shapes: TLShapePartial[], strokes: Stroke[], s: number, opacity: number, origin: Pt, scale: number, count: number) {
  // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
  if (opacity < 0.01) return
  for (const stroke of strokes) {
    if (s < stroke.drawFrom) continue
    const done = s >= stroke.drawTo
    const points = stroke.drawn(s)
    shapes.push({
      id: strokeId(stroke.index),
      type: 'draw',
      x: origin.x,
      y: origin.y,
      // Counters sit above every outline, islands above every counter.
      index: orderKey(stroke.contour.depth * count + stroke.index),
      opacity,
      props: { ...drawProps(points, stroke.styleAt(s), done && stroke.closed, done), scaleX: scale, scaleY: scale },
    })
  }
}

/** Where the pen is at second `s`: on a stroke, or on its way to the next one. Null when it is not at work. */
function penOn(strokes: Stroke[], s: number, origin: Pt, scale: number): Pt | null {
  const toPage = (p: Pt) => ({ x: origin.x + p.x * scale, y: origin.y + p.y * scale })
  for (const stroke of strokes) {
    if (s < stroke.travelFrom || s >= stroke.drawTo) continue
    if (s >= stroke.drawFrom) return toPage(stroke.penAt(s))
    return stroke.from ? lerpPt(toPage(stroke.from), toPage(stroke.contour.points[0]), stroke.way(s)) : toPage(stroke.contour.points[0])
  }
  return null
}

/** A part of the logo: the image shape, cropped as tldraw's crop tool would. `crop` is in fractions of the image. */
export function cropShape(image: TLShapePartial, id: TLShapeId, box: Box, crop: Box, opacity: number, index: ReturnType<typeof orderKey>): TLShapePartial {
  const props = {
    ...(image.props as object),
    w: box.w,
    h: box.h,
    crop: { topLeft: { x: crop.x, y: crop.y }, bottomRight: { x: crop.x + crop.w, y: crop.y + crop.h } },
  }
  return { ...image, id, x: box.x, y: box.y, index, opacity, props } as TLShapePartial
}
