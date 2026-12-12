import { createShapeId, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { LOOP_SECONDS } from '../../../lib/types'
import { fitLogo } from '../../fit'
import { getFrame } from '../../frame'
import {
  along,
  bowAround,
  distance,
  entering,
  hand,
  leaving,
  lerp,
  lerpPt,
  moveTime,
  partialLoop,
  PEAK,
  planRest,
  pointOnLoop,
  resolveFade,
  restAt,
  restEnd,
  span,
  SPEED,
  steady,
  travelTime,
  type Leg,
  type Rest,
} from '../../motion'
import { strokeColor } from '../../palette'
import {
  captionShape,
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
import { compose, type Layout } from './layout'
import { cutLogo, type Box } from './parts'

/**
 * Together: three collaborators build the logo on a tldraw canvas, each with
 * a different real action. One drags a part in, one draws a part with the
 * draw tool, one pastes a part and pulls it to size. A selection over
 * everything groups it into one crisp image, which holds while the three
 * rest beside it. Then one of them selects it and deletes it, and the next
 * round begins.
 *
 * Everything on screen is tldraw. The three are presence records, as a sync
 * client delivers them, so arrow, name tag, selection outline and brush are
 * the SDK's. The parts are crops of one image asset, the strokes are draw
 * shapes, resizing writes what tldraw's resize writes. The viewer is a fourth
 * person who only watches.
 *
 * Nobody leaves the room, and the canvas is never without a cursor: after the
 * logo is cleared, two of the three go straight to where they will work.
 * Only the one who fetches a part crosses the edge of the picture, on the
 * side the part comes from, and is back with it at once. tldraw's hint at the
 * edge for a collaborator outside the picture is switched off (`chrome.ts`).
 *
 * Every action starts at least 0.4 s after the one before, so each is seen
 * alone first. No cursor is faster than 60 px per frame of a 1080p export: a
 * move takes the time its length needs (`travelTime`), and the round is as
 * long as the longest chain of moves in it.
 *
 * The logo is cut where it has gaps (see `cutLogo`). A single mark is not
 * sliced: one draws it small, one moves it into place, one pulls it to size.
 *
 * The step that makes one image of the parts stands for tldraw's Group
 * (Cmd+G): tldraw has no flatten, and a group of the three crops is the same
 * picture with the same selection box.
 *
 * tldraw hangs a name tag to the right of its cursor. Where a logo leaves
 * less room than that beside it, which is every wide logo in 9:16 and 1:1,
 * nobody works at its right end: the part is pulled to size by its bottom left
 * corner instead and the selection stops short, so arrows and tags stay in
 * the picture.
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
 * Seconds of the video. Second 0 is the poster frame: the finished logo with
 * the three beside it, 1.5 s before one of them clicks it. In that second and
 * a half only cursors move: one hops, then the one who will clear the logo
 * glides over to it.
 */
const RESET = 1.5
/** The selection box stands this long before Delete, so the click is seen. */
const SELECT_HOLD = 0.35
/** Delete: the canvas is empty and the round begins. */
const CLEAR = RESET + SELECT_HOLD

/**
 * The logo is one crisp image from here. A slower hand leaves less time to
 * look; the logo still stands for 60 % of the loop (4.8 s, with Delete at 1.85 s). A round is
 * never shorter than its moves need at the speed limit, so in a wide picture
 * a lively round is no quicker than a normal one.
 */
const MERGE: Record<Settings['speed'], number> = { calm: 4.7, normal: 4.45, lively: 4.05 }
/** A single mark is drawn whole, moved and pulled to size one after the other; that takes the time there is. */
const MERGE_SINGLE: Record<Settings['speed'], number> = { calm: 4.7, normal: 4.7, lively: 4.45 }
/** A wide logo's parts have a long way in. Its round may take until here; the logo then stands for 4.85 s. */
const LATEST_MERGE = 5

/** After the merge whoever finished keeps the logo selected for a moment, then all step aside. */
const SETTLE = 0.3
/** The sketch becomes the real logo. */
const RESOLVE = 0.4
/** Every action has this long alone before the next one starts. */
const ALONE = 0.4

/**
 * While the logo holds, one cursor at a time hops a little, about every 1.4 s.
 * The last hop is in the lead-in, half a second into the video (8.5 counts
 * on from the loop before).
 */
const HOPS = [
  { who: MOVES, at: 5.7 },
  { who: RESIZES, at: 7.1 },
  { who: DRAWS, at: LOOP_SECONDS + 0.5 },
]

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
  // The scene's clock is the video's: it starts on the finished logo, and the logo is cleared from `RESET` on.
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const names = CAST.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
    const layout = compose(getFrame(editor), logo, settings, names)

    let shapes: TLShapePartial[] = []
    const people: Collaborator[] = []

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      // The whole logo as a real image shape; the parts are crops of the same asset.
      const image = logoImageShape(editor, logo, layout.logo, 1, orderKey(0))
      const build = buildOf(logo, layout, settings)
      const layers = build.layers
      const caption = (opacity: number) =>
        layout.caption && opacity >= 0.01
          ? [captionShape(CAPTION_ID, settings.caption.trim(), layout.caption, { color: 'black', size: layout.caption.size }, opacity, orderKey(layers + 5))]
          : []

      // ── Shapes: the finished logo, except while it is being built ──
      const moment = s >= CLEAR && s < build.merge ? build.at(s, image) : null
      shapes = moment ? [...moment.shapes, ...caption(moment.captionOpacity)] : [{ ...image, index: orderKey(layers + 4) }, ...caption(1)]

      // ── People: rest beside the logo → clear it → build → step aside ──
      CAST.forEach((member, who) => {
        // Everybody's round begins when they leave their resting place; before that they rest on from the loop before.
        const cursor = build.cursor(who, s < build.leave[who] ? s + LOOP_SECONDS : s)
        let selectedShapeIds: TLShapeId[] = moment?.people[who].selected ?? []
        const brush = moment?.people[who].brush ?? null
        if (!moment) {
          // A click selects the logo; Delete follows.
          if (who === RESIZES && s >= RESET && s < CLEAR) selectedShapeIds = layout.caption ? [LOGO_SHAPE_ID, CAPTION_ID] : [LOGO_SHAPE_ID]
          if (who === build.finisher && s >= build.merge && s < build.merge + SETTLE) selectedShapeIds = [LOGO_SHAPE_ID]
        }
        people.push({ ...member, name: names[who], cursor: settings.showCursors ? cursor : null, selectedShapeIds, brush })
      })

      setShapes(editor, shapes)
      // The viewer only watches: select tool, nothing selected, nothing in hand.
      setTool(editor, 'select')
      setNextStyles(editor, { color: strokeColor(settings, 0), fill: settings.fill, dash: settings.dash, size: settings.strokeSize })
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
  captionOpacity: number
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
    settings.colorSource,
    settings.paletteColor,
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

/** Where each one rests from second `parked[who]` on, with the hops of the hold. */
function restsOf(layout: Layout, parked: number[]): Rest[] {
  return layout.park.map((spot, who) =>
    planRest(
      spot,
      who + 1,
      HOPS.filter((hop) => hop.who === who && hop.at >= parked[who] + 0.4).map((hop) => hop.at),
      (p) => layout.allowed(p, who),
    ),
  )
}

/** The cursors of a build: each on its path of moves until it is back at its resting place, then at rest. */
function cursorsOf(legs: Leg[][], parked: number[], rests: Rest[], pen: (u: number) => Pt | null) {
  return (who: number, u: number): Pt => {
    if (u >= parked[who]) return restAt(rests[who], u)
    return (who === DRAWS ? pen(u) : null) ?? along(legs[who], u)
  }
}

/** The one who clears the logo: over to it by `RESET`, a click, Delete. Returns the point on the logo and the move there. */
function clearing(layout: Layout, from: Pt): { target: Pt; leg: Leg } {
  const target = { x: layout.logo.x + layout.logo.w * 0.7, y: layout.logo.y + layout.logo.h * 0.58 }
  return { target, leg: { from: RESET - travelTime(from, target), to: RESET, a: from, b: target } }
}

/**
 * A logo with gaps: two or three parts.
 * Three: one is dragged in, one is drawn, one is pasted small and pulled to size.
 * Two: one is drawn, the other is dragged in small by one and pulled to size by another.
 */
function buildFromParts(logo: PreparedLogo, layout: Layout, settings: Settings): Build {
  const { frame, park } = layout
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
  const firstPoint = toPage(fitted.contours[contours[0]].points[0])
  const lastPoint = toPage(fitted.contours[contours[contours.length - 1]].points[0])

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

  // ── The carried part: fetched from the nearer side, held by the cursor ──
  // With two parts it comes in small and is set down where pulling it to size will finish it.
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
  const setDown = { x: carry.x + grab.x, y: carry.y + grab.y }
  // Where the cursor crosses the edge on its way to fetch: just far enough that its tag is gone.
  const outPoint = { x: side < 0 ? -(layout.reach[MOVES] + 8) : frame.width + 8, y: lerp(park[MOVES].y, pickUp.y, 0.6) }

  // ── The selection that groups the parts: a brush from top left to bottom right ──
  // tldraw's brush takes what it touches, so in a narrow frame it may stop short of the edge to keep the name tag in the picture.
  const brushFrom = { x: Math.max(6, layout.logo.x - 18), y: Math.max(6, layout.logo.y - 18) }
  const brushTo = { x: Math.min(frame.width - layout.reach[MOVES] - EDGE, layout.logo.x + layout.logo.w + 16), y: layout.logo.y + layout.logo.h + 14 }

  // ── The round's length: the longest chain of moves is the fetcher's (out, in with the part, over to the brush, the brush) ──
  // What is dragged over the canvas may go a little faster than a cursor alone, up to the limit for everything.
  const dragLimit = SPEED.cap * 0.97
  // A resting cursor may have hopped up to 64 px from its place.
  const outTime = moveTime(distance(park[MOVES], outPoint) + 64)
  const dragTime = Math.max(0.75, travelTime(pickUp, setDown, 0, dragLimit, PEAK.entering))
  const toBrush = travelTime(setDown, brushFrom)
  const brushTime = travelTime(brushFrom, brushTo, 0.4, dragLimit, PEAK.steady)
  const chain = CLEAR + Math.max(0.45, outTime) + dragTime + 0.05 + toBrush + brushTime + 0.03
  const merge = Math.min(LATEST_MERGE, Math.max(MERGE[settings.speed], chain))

  // ── Rests: everybody steps aside after the merge and hops now and then while the logo holds ──
  const centre = { x: layout.logo.x + layout.logo.w / 2, y: layout.logo.y + layout.logo.h / 2 }
  const stepOut = merge + SETTLE
  const ends = [lastPoint, brushTo, fullCorner]
  const parked = ends.map((end, who) => stepOut + travelTime(end, park[who]))
  const rests = restsOf(layout, parked)
  const from = rests.map(restEnd)

  // ── The fetcher: out across the edge, in with the part, over to the brush ──
  const out: Leg = { from: CLEAR, to: CLEAR + travelTime(from[MOVES], outPoint), a: from[MOVES], b: outPoint, pace: leaving }
  const dragFrom = Math.max(CLEAR + 0.45, out.to)
  const dragTo = dragFrom + dragTime
  const brushEnd = merge - 0.03
  const atBrush = dragTo + 0.05 + toBrush
  const brushStart = Math.min(Math.max(atBrush, brushEnd - brushTime), brushEnd - 0.2)
  const mover: Leg[] = [
    out,
    // Out of the picture the cursor takes hold of the part; nobody sees the step from one spot to the other.
    { from: dragFrom, to: dragTo, a: pickUp, b: setDown, pace: entering, bow: 0 },
    { from: dragTo + 0.05, to: Math.min(atBrush, brushStart), a: setDown, b: brushFrom },
    { from: brushStart, to: brushEnd, a: brushFrom, b: brushTo, pace: steady, bow: 0 },
    // Whoever grouped the logo ends at its far corner and walks back around it, not across it.
    { from: stepOut, to: parked[MOVES], a: brushTo, b: park[MOVES], bow: bowAround(brushTo, park[MOVES], centre) },
  ]

  // ── Who draws: over to the first point, the strokes, aside ──
  const drawFrom = Math.max(CLEAR + 0.85, dragFrom + ALONE)
  const drawTo = Math.max(drawFrom + 0.6, merge - RESOLVE - 0.05)
  const strokes = planStrokes(fitted, settings, { from: drawFrom, to: drawTo, indices: contours })
  const toFirst = Math.min(CLEAR + 0.1, drawFrom - travelTime(from[DRAWS], firstPoint))
  const drawer: Leg[] = [
    { from: toFirst, to: toFirst + travelTime(from[DRAWS], firstPoint), a: from[DRAWS], b: firstPoint },
    // The pen itself does the drawing (`penOn`); this only says where it stands afterwards.
    { from: drawTo - 0.01, to: drawTo, a: firstPoint, b: lastPoint },
    { from: stepOut, to: parked[DRAWS], a: lastPoint, b: park[DRAWS] },
  ]

  // ── Who clears the logo and then pulls a part to size ──
  // tldraw pastes a shape where it was copied from, not at the cursor, so the cursor can wait where the part's corner will be.
  const { target, leg: approach } = clearing(layout, from[RESIZES])
  const paste = Math.max(drawFrom + ALONE, dragTo + 0.08)
  const pullFrom = paste + 0.12
  const pullTo = Math.max(pullFrom + travelTime(smallCorner, fullCorner, 0.4), Math.min(drawTo, brushEnd - 0.15))
  const resizer: Leg[] = [
    approach,
    { from: CLEAR + 0.2, to: CLEAR + 0.2 + travelTime(target, smallCorner), a: target, b: smallCorner },
    { from: pullFrom, to: pullTo, a: smallCorner, b: fullCorner, bow: 0 },
    { from: stepOut, to: parked[RESIZES], a: fullCorner, b: park[RESIZES], bow: bowAround(fullCorner, park[RESIZES], centre) },
  ]
  const scaleAt = (s: number) => lerp(smallScale, 1, hand(span(s, pullFrom, pullTo)))

  const cursor = cursorsOf([drawer, mover, resizer], parked, rests, (u) => (u >= drawFrom && u < drawTo ? penOn(strokes, u, layout.logo, 1) : null))

  return {
    layers,
    merge,
    finisher: MOVES,
    leave: [drawer[0].from, CLEAR, approach.from],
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
        const held = s < dragTo ? { x: holder.x - grab.x, y: holder.y - grab.y, w: carry.w, h: carry.h } : carry
        shapes.push(crop(carried, three || s < pullFrom ? held : pulledBox(scaleAt(s)), 1))
      }

      // The pasted part appears small, then grows from the corner it is pulled by.
      if (three && s >= paste) shapes.push(crop(pasted, pulledBox(scaleAt(s)), 1))

      // Who holds what.
      const mover: Act = { selected: s >= dragFrom && s < dragTo ? [partId(carried)] : [] }
      if (s >= brushStart) {
        const box = { x: brushFrom.x, y: brushFrom.y, w: holder.x - brushFrom.x, h: holder.y - brushFrom.y }
        mover.brush = box
        // tldraw's brush takes every shape it touches.
        mover.selected = parts.filter((part) => part.page.x < box.x + box.w && part.page.y < box.y + box.h).map((_, index) => partId(index))
      }
      const resizer: Act = { selected: s >= paste && s < pullTo + 0.08 ? [partId(resized)] : [] }

      return { shapes, captionOpacity: fade.logo, people: [{ selected: [] }, mover, resizer] }
    },
  }
}

/**
 * A logo without a gap is not sliced, and nobody has to fetch anything, so
 * all three stay in the picture. One draws the whole mark, small and a
 * little off its place; one selects the drawing and moves it; one pulls it to
 * size by its corner. Then the strokes resolve into the image.
 */
function buildSingleMark(logo: PreparedLogo, layout: Layout, settings: Settings): Build {
  const { park } = layout
  const box = layout.logo
  const merge = MERGE_SINGLE[settings.speed]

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
  const first = fitted.contours[0]?.points[0] ?? { x: 0, y: 0 }
  const last = fitted.contours[count - 1]?.points[0] ?? first
  const firstPoint = { x: draft.x + first.x, y: draft.y + first.y }
  const lastPoint = { x: draft.x + last.x, y: draft.y + last.y }
  const grab = { x: box.w * DRAFT_SCALE * 0.45, y: box.h * DRAFT_SCALE * 0.5 }
  const gripPoint = { x: draft.x + grab.x, y: draft.y + grab.y }
  const dropPoint = { x: placed.x + grab.x, y: placed.y + grab.y }
  const hover = { x: Math.max(layout.frame.safe.x, draft.x - 30), y: draft.y + box.h * DRAFT_SCALE * 0.8 }

  // ── Beats, counted back from the merge: resolve, pull to size, hand over, move, grip, draw ──
  const resizeTo = merge - RESOLVE - 0.03
  const resizeFrom = resizeTo - travelTime(smallCorner, fullCorner, 0.35)
  const handover = resizeFrom - 0.08
  const moveTo = handover - 0.05
  const moveFrom = moveTo - travelTime(gripPoint, dropPoint, 0.35)
  const grip = moveFrom - 0.08
  const drawTo = grip - 0.1

  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  const stepOut = merge + SETTLE
  const parked = [drawTo + 0.05 + travelTime(lastPoint, park[DRAWS]), handover + 0.05 + travelTime(dropPoint, park[MOVES]), stepOut + travelTime(fullCorner, park[RESIZES])]
  const rests = restsOf(layout, parked)
  const from = rests.map(restEnd)

  const drawFrom = CLEAR + 0.1 + travelTime(from[DRAWS], firstPoint)
  const strokes = planStrokes(fitted, settings, { from: drawFrom, to: drawTo })
  const drawer: Leg[] = [
    { from: CLEAR + 0.1, to: drawFrom, a: from[DRAWS], b: firstPoint },
    // The pen itself does the drawing (`penOn`); this only says where it stands afterwards.
    { from: drawTo - 0.01, to: drawTo, a: firstPoint, b: lastPoint },
    { from: drawTo + 0.05, to: parked[DRAWS], a: lastPoint, b: park[DRAWS] },
  ]
  const toHover = travelTime(from[MOVES], hover)
  const toGrip = travelTime(hover, gripPoint)
  const mover: Leg[] = [
    { from: CLEAR + 0.3, to: CLEAR + 0.3 + toHover, a: from[MOVES], b: hover },
    { from: grip - toGrip, to: grip, a: hover, b: gripPoint },
    { from: moveFrom, to: moveTo, a: gripPoint, b: dropPoint, bow: 0 },
    { from: handover + 0.05, to: parked[MOVES], a: dropPoint, b: park[MOVES] },
  ]
  const { target, leg: approach } = clearing(layout, from[RESIZES])
  const resizer: Leg[] = [
    approach,
    { from: CLEAR + 0.2, to: CLEAR + 0.2 + travelTime(target, smallCorner), a: target, b: smallCorner },
    { from: resizeFrom, to: resizeTo, a: smallCorner, b: fullCorner, bow: 0 },
    { from: stepOut, to: parked[RESIZES], a: fullCorner, b: park[RESIZES], bow: bowAround(fullCorner, park[RESIZES], centre) },
  ]

  const growAt = (s: number) => lerp(1, 1 / DRAFT_SCALE, hand(span(s, resizeFrom, resizeTo)))
  const originAt = (s: number) => {
    const moved = lerpPt(draft, placed, hand(span(s, moveFrom, moveTo)))
    // Pulled by its left corner, the drawing grows to the left: its right edge stays.
    return pullLeft ? { x: moved.x - box.w * DRAFT_SCALE * (growAt(s) - 1), y: moved.y } : moved
  }

  return {
    layers,
    merge,
    finisher: RESIZES,
    leave: [CLEAR + 0.1, CLEAR + 0.3, approach.from],
    cursor: cursorsOf([drawer, mover, resizer], parked, rests, (u) => (u >= drawFrom && u < drawTo ? penOn(strokes, u, draft, 1) : null)),

    at(s, image) {
      const shapes: TLShapePartial[] = []
      const fade = resolveFade(span(s, merge - RESOLVE, merge))
      strokeShapes(shapes, strokes, s, fade.sketch, originAt(s), growAt(s), count)
      const drawing = shapes.map((shape) => shape.id)
      if (fade.logo >= 0.01) shapes.push({ ...image, opacity: fade.logo, index: orderKey(layers + 4) })

      const mover: Act = { selected: s >= grip && s < handover ? drawing : [] }
      const resizer: Act = { selected: s >= handover ? drawing : [] }
      return { shapes, captionOpacity: fade.logo, people: [{ selected: [] }, mover, resizer] }
    },
  }
}

// ─────────────────────────── Vocabulary ───────────────────────────

/**
 * Add the strokes as they stand at second `s`. `origin` and `scale` place the
 * drawing: resizing a draw shape in tldraw scales its points and keeps its
 * stroke width.
 */
function strokeShapes(shapes: TLShapePartial[], strokes: Stroke[], s: number, opacity: number, origin: Pt, scale: number, count: number) {
  // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
  if (opacity < 0.01) return
  for (const stroke of strokes) {
    if (s < stroke.drawFrom) continue
    const done = s >= stroke.drawTo
    const points = done ? stroke.contour.points : partialLoop(stroke.contour.points, stroke.progress(s))
    shapes.push({
      id: strokeId(stroke.index),
      type: 'draw',
      x: origin.x,
      y: origin.y,
      // Counters sit above every outline, islands above every counter.
      index: orderKey(stroke.contour.depth * count + stroke.index),
      opacity,
      props: { ...drawProps(points, stroke.style, done), scaleX: scale, scaleY: scale },
    })
  }
}

/** Where the pen is at second `s`: on a stroke, or on its way to the next one. Null when it is not at work. */
function penOn(strokes: Stroke[], s: number, origin: Pt, scale: number): Pt | null {
  const toPage = (p: Pt) => ({ x: origin.x + p.x * scale, y: origin.y + p.y * scale })
  for (const stroke of strokes) {
    if (s < stroke.travelFrom || s >= stroke.drawTo) continue
    if (s >= stroke.drawFrom) return toPage(pointOnLoop(stroke.contour.points, stroke.progress(s)))
    return stroke.from ? lerpPt(toPage(stroke.from), toPage(stroke.contour.points[0]), hand(span(s, stroke.travelFrom, stroke.drawFrom))) : toPage(stroke.contour.points[0])
  }
  return null
}

/** A part of the logo: the image shape, cropped as tldraw's crop tool would. `crop` is in fractions of the image. */
function cropShape(image: TLShapePartial, id: TLShapeId, box: Box, crop: Box, opacity: number, index: ReturnType<typeof orderKey>): TLShapePartial {
  const props = {
    ...(image.props as object),
    w: box.w,
    h: box.h,
    crop: { topLeft: { x: crop.x, y: crop.y }, bottomRight: { x: crop.x + crop.w, y: crop.y + crop.h } },
  }
  return { ...image, id, x: box.x, y: box.y, index, opacity, props } as TLShapePartial
}
