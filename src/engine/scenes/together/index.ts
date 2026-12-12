import { createShapeId, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { fitLogo } from '../../fit'
import { getFrame } from '../../frame'
import { driftBetween, easeInOut, easeOut, lerp, lerpPt, partialLoop, pointOnLoop, span } from '../../motion'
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
 * Together: three collaborators come onto an empty tldraw canvas and build the
 * logo, each with a different real action. One draws a part with the draw
 * tool, one drags a part in, one pastes a part and pulls it to size. A
 * selection over everything makes it one crisp image, which holds while the
 * three cursors beside it drift a little, until one of them selects it,
 * deletes it, and all three leave.
 *
 * Everything on screen is tldraw. The three are presence records, as a sync
 * client delivers them, so arrow, name tag, selection outline, brush and the
 * people menu are the SDK's. The parts are crops of one image asset, the
 * strokes are draw shapes, resizing writes what tldraw's resize writes. The
 * viewer is a fourth person who only watches.
 *
 * The three stay in the room for the whole loop. Between rounds their cursors
 * are outside the picture, so the people menu never changes and the loop has
 * no seam. tldraw's hint at the edge for them is switched off (`chrome.ts`).
 *
 * The logo is cut where it has gaps (see `cutLogo`). A single mark is not
 * sliced: one draws it small, one moves it into place, one pulls it to size.
 *
 * tldraw hangs a name tag to the right of its cursor. Where a logo leaves
 * less room than that beside it, which is every wide logo in 9:16 and 1:1,
 * nobody works at its right end: the part is pulled to size by its bottom left
 * corner instead and the selection stops short, so arrows and tags stay in
 * the picture. People still come in and leave across the edge, as they do in
 * a real viewport.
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

/** The logo is one crisp image from here. A slower hand leaves less time to look; the hold stays above 60 %. */
const MERGE: Record<Settings['speed'], number> = { calm: 0.335, normal: 0.3, lively: 0.25 }

/** After the merge: whoever finished keeps the logo selected for a moment, then steps aside. */
const SETTLE = { deselect: 0.018, parked: 0.05 }

/** The end of the round, as loop positions. Between `MERGE` and `clear` the logo stands finished and still. */
const EXIT = {
  /** The one who resizes leaves the resting place for the logo. */
  approach: 0.905,
  reach: 0.928,
  /** A click: the logo is selected. */
  select: 0.932,
  /** Delete: the canvas is empty. */
  clear: 0.95,
  /** Each cursor heads for the edge it will come back from, and is past it at `to`. */
  leave: [
    { from: 0.953, to: 0.976 },
    { from: 0.956, to: 0.982 },
    { from: 0.958, to: 0.988 },
  ],
}

/** How far outside the picture a cursor waits between rounds. */
const OFFSTAGE = 36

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
  posterT: 0.82,
  peopleMenu: true,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const t = ((tRaw % 1) + 1) % 1
    const names = CAST.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
    const layout = compose(getFrame(editor), logo, settings, names)
    const merge = MERGE[settings.speed]

    let shapes: TLShapePartial[] = []
    const people: Collaborator[] = []

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      // The whole logo as a real image shape; the parts are crops of the same asset.
      const image = logoImageShape(editor, logo, layout.logo, 1, orderKey(0))
      const build = buildOf(logo, layout, settings, merge)
      const layers = build.layers
      const caption = (opacity: number) =>
        layout.caption && opacity >= 0.01
          ? [captionShape(CAPTION_ID, settings.caption.trim(), layout.caption, { color: 'black', size: layout.caption.size }, opacity, orderKey(layers + 5))]
          : []

      // ── Shapes ──
      const before = t < merge ? build.at(t, image) : null
      if (before) {
        shapes = [...before.shapes, ...caption(before.captionOpacity)]
      } else if (t < EXIT.clear) {
        shapes = [{ ...image, index: orderKey(layers + 4) }, ...caption(1)]
      }

      // ── People: come in → build → rest beside the logo → clear → drift off ──
      const target = { x: layout.logo.x + layout.logo.w * 0.7, y: layout.logo.y + layout.logo.h * 0.58 }
      CAST.forEach((member, who) => {
        const exit = EXIT.leave[who]
        let cursor: Pt
        let selectedShapeIds: TLShapeId[] = []
        let brush: Box | null = null
        if (before) {
          const act = before.people[who]
          cursor = act.cursor
          selectedShapeIds = act.selected
          brush = act.brush ?? null
        } else {
          const rest = layout.park[who]
          const finisher = who === build.finisher
          // Step aside from where the build ended.
          cursor = finisher ? glide(build.ends[who], rest, span(t, merge + SETTLE.deselect, merge + SETTLE.parked)) : rest
          // While the logo holds, a waiting hand drifts a little. The logo itself does not move.
          const sway = driftBetween(t, who, merge + SETTLE.parked, who === RESIZES ? EXIT.approach : exit.from)
          cursor = { x: cursor.x + sway.x, y: cursor.y + sway.y }
          if (finisher && t < merge + SETTLE.deselect) selectedShapeIds = [LOGO_SHAPE_ID]
          if (who === RESIZES && t >= EXIT.approach) {
            cursor = glide(rest, target, span(t, EXIT.approach, EXIT.reach))
            if (t >= EXIT.select && t < EXIT.clear) selectedShapeIds = layout.caption ? [LOGO_SHAPE_ID, CAPTION_ID] : [LOGO_SHAPE_ID]
          }
          if (t >= exit.from) {
            // Off the way they will come in again, so the next round starts where this one ends.
            const start = build.starts[who]
            const edge = { x: start.x < 0 ? -OFFSTAGE : layout.frame.width + OFFSTAGE, y: start.y }
            cursor = t < exit.to ? glide(who === RESIZES ? target : rest, edge, span(t, exit.from, exit.to), 0.08) : lerpPt(edge, start, span(t, exit.to, 0.999))
          }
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

// ─────────────────────────── The build, before the merge ───────────────────────────

interface Act {
  cursor: Pt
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
  /** Where each cursor waits off stage before it comes in. */
  starts: [Pt, Pt, Pt]
  /** Who has the logo selected at the merge. */
  finisher: number
  /** Where each cursor is at the merge. */
  ends: [Pt, Pt, Pt]
  /** The frame at loop position t, for t before the merge. `image` is the whole logo as an image shape. */
  at(t: number, image: TLShapePartial): Moment
}

const builds = new WeakMap<PreparedLogo, Map<string, Build>>()

/** The build for a logo in a layout. Cached: it only depends on the logo, the frame and a few settings. */
function buildOf(logo: PreparedLogo, layout: Layout, settings: Settings, merge: number): Build {
  const { frame } = layout
  const key = JSON.stringify([
    frame,
    layout.park,
    merge,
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
  const build = parts.length > 1 ? buildFromParts(logo, layout, settings, merge) : buildSingleMark(logo, layout, settings, merge)
  // A preview and an export stage use two frames at once; older ones are not needed again.
  if (cached.size >= 6) cached.delete(cached.keys().next().value!)
  cached.set(key, build)
  return build
}

/**
 * A logo with gaps: two or three parts.
 * Three: one is dragged in, one is drawn, one is pasted small and pulled to size.
 * Two: one is drawn, the other is dragged in small by one and pulled to size by another.
 */
function buildFromParts(logo: PreparedLogo, layout: Layout, settings: Settings, merge: number): Build {
  const { frame } = layout
  const b = (share: number) => share * merge
  const parts = cutLogo(logo.trace).map((part) => ({
    ...part,
    page: { x: layout.logo.x + part.box.x * layout.logo.w, y: layout.logo.y + part.box.y * layout.logo.h, w: part.box.w * layout.logo.w, h: part.box.h * layout.logo.h },
  }))
  const three = parts.length === 3
  const drawn = three ? 1 : 0
  const carried = three ? 0 : 1
  const pasted = three ? 2 : -1
  const resized = three ? pasted : carried

  // Beats, as shares of the time until the merge.
  const DRAG = [0.033, 0.35]
  const DROP = 0.42
  const READY = 0.62
  const BRUSH = [0.875, 0.99]
  const DRAW = [0.115, 0.815]
  const RESOLVE = [0.815, 0.95]
  const PASTE = 0.283
  const CORNER = [0.315, 0.415]
  const RESIZE = [three ? 0.435 : 0.47, 0.715]
  const GRIP = three ? PASTE : 0.44
  const RELEASE = 0.765
  const STEP_BACK = [0.78, 0.93]

  // ── The drawn part: real draw shapes, as in the Sketch scene ──
  const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
  const strokes = planStrokes(fitted, settings, { from: b(DRAW[0]), to: b(DRAW[1]), indices: parts[drawn].contours })
  const layers = fitted.contours.length * 4
  const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })
  const firstPoint = toPage(strokes[0].contour.points[0])
  const lastPoint = toPage(strokes[strokes.length - 1].contour.points[0])

  // ── The part that is pulled to size by a bottom corner; the corner across from it stays ──
  const pull = parts[resized].page
  const smallScale = three ? PASTED_SCALE : CARRIED_SCALE
  // By the right corner, unless the name tag would leave the picture there.
  const pullLeft = frame.width - (pull.x + pull.w) < layout.reach[RESIZES] + EDGE
  const pulledBox = (scale: number): Box => ({ x: pullLeft ? pull.x + pull.w * (1 - scale) : pull.x, y: pull.y, w: pull.w * scale, h: pull.h * scale })
  const scaleAt = (t: number) => lerp(smallScale, 1, easeInOut(span(t, b(RESIZE[0]), b(RESIZE[1]))))
  const cornerAt = (t: number) => {
    const box = pulledBox(scaleAt(t))
    return { x: pullLeft ? box.x : box.x + box.w, y: box.y + box.h }
  }
  const smallCorner = cornerAt(0)
  // A paste lands centred on the cursor.
  const small = pulledBox(smallScale)
  const pastePoint = { x: small.x + small.w / 2, y: small.y + small.h / 2 }

  // ── The carried part: comes in from the nearer side, held by the cursor ──
  // With two parts it comes in small and is set down where pulling it to size will finish it.
  const carry = three ? parts[carried].page : small
  const carrySide: -1 | 1 = carry.x + carry.w / 2 < frame.width / 2 ? -1 : 1
  const carryFrom = {
    x: carrySide < 0 ? -carry.w - OFFSTAGE : frame.width + OFFSTAGE,
    y: Math.max(4, carry.y - Math.min(48, frame.height * 0.08)),
  }
  const grab = { x: carry.w * 0.6, y: carry.h * 0.55 }
  const carriedAt = (t: number) => lerpPt(carryFrom, carry, easeOut(span(t, b(DRAG[0]), b(DRAG[1]))))

  // ── The selection that makes one image of it: a brush from top left to bottom right ──
  // tldraw's brush takes what it touches, so in a narrow frame it may stop short of the edge to keep the name tag in the picture.
  const brushFrom = { x: Math.max(6, layout.logo.x - 18), y: Math.max(6, layout.logo.y - 18) }
  const brushTo = { x: Math.min(frame.width - layout.reach[MOVES] - EDGE, layout.logo.x + layout.logo.w + 16), y: layout.logo.y + layout.logo.h + 14 }

  // ── Cursor paths ──
  const drawerSide: -1 | 1 = firstPoint.x < frame.width / 2 ? -1 : 1
  const drawerIn: Key[] = [
    { t: b(0.033), p: offstage(layout, firstPoint, drawerSide, 40) },
    { t: b(DRAW[0]), p: firstPoint },
  ]
  const drawerOut: Key[] = [
    { t: b(DRAW[1]), p: lastPoint },
    { t: b(0.98), p: layout.park[DRAWS] },
  ]
  const moverAfter: Key[] = [
    { t: b(DROP), p: { x: carry.x + grab.x, y: carry.y + grab.y } },
    { t: b(READY), p: brushFrom },
    { t: b(BRUSH[0]), p: brushFrom },
    { t: b(BRUSH[1]), p: brushTo, bow: 0 },
  ]
  const resizerSide: -1 | 1 = pull.x + pull.w / 2 < frame.width / 2 ? -1 : 1
  const resizerIn: Key[] = three
    ? [
        { t: b(0.1), p: offstage(layout, pastePoint, resizerSide, -30) },
        { t: b(PASTE - 0.008), p: pastePoint },
        { t: b(CORNER[0]), p: pastePoint },
        { t: b(CORNER[1]), p: smallCorner },
      ]
    : [
        { t: b(0.16), p: offstage(layout, smallCorner, resizerSide, 30) },
        { t: b(GRIP - 0.02), p: smallCorner },
      ]
  const resizerOut: Key[] = [
    { t: b(STEP_BACK[0]), p: cornerAt(1) },
    { t: b(STEP_BACK[1]), p: layout.park[RESIZES] },
  ]

  return {
    layers,
    starts: [drawerIn[0].p, { x: carryFrom.x + grab.x, y: carryFrom.y + grab.y }, resizerIn[0].p],
    finisher: MOVES,
    ends: [layout.park[DRAWS], brushTo, layout.park[RESIZES]],

    at(t, image) {
      const shapes: TLShapePartial[] = []
      const crop = (index: number, box: Box, opacity: number) => cropShape(image, partId(index), box, parts[index].box, opacity, orderKey(layers + index))

      // Strokes, then the drawn part resolving into its crisp crop.
      const resolve = span(t, b(RESOLVE[0]), b(RESOLVE[1]))
      const pen = drawStrokes(shapes, strokes, t, 1 - easeInOut(span(resolve, 0.4, 1)), layout.logo, 1, fitted.contours.length)
      const crisp = easeInOut(span(resolve, 0, 0.7))
      if (crisp >= 0.01) shapes.push(crop(drawn, parts[drawn].page, crisp))

      // The carried part, from the moment it is picked up off stage. With two parts it is the one pulled to size later.
      if (t >= b(DRAG[0])) shapes.push(crop(carried, three || t < b(RESIZE[0]) ? { ...carriedAt(t), w: carry.w, h: carry.h } : pulledBox(scaleAt(t)), 1))

      // The pasted part appears small, then grows from the corner it is pulled by.
      if (three && t >= b(PASTE)) shapes.push(crop(pasted, pulledBox(scaleAt(t)), 1))

      // Who is where, and what they hold.
      const drawer: Act = {
        cursor: t < b(DRAW[0]) ? follow(drawerIn, t) : (pen ?? follow(drawerOut, t)),
        selected: [],
      }

      const mover: Act = { cursor: follow(moverAfter, t), selected: [] }
      if (t < b(DRAG[1])) {
        const at = carriedAt(t)
        mover.cursor = { x: at.x + grab.x, y: at.y + grab.y }
      }
      if (t >= b(DRAG[0]) && t < b(DROP)) mover.selected = [partId(carried)]
      if (t >= b(BRUSH[0])) {
        const box = { x: brushFrom.x, y: brushFrom.y, w: mover.cursor.x - brushFrom.x, h: mover.cursor.y - brushFrom.y }
        mover.brush = box
        // tldraw's brush takes every shape it touches.
        mover.selected = parts.filter((part) => part.page.x < box.x + box.w && part.page.y < box.y + box.h).map((_, index) => partId(index))
      }

      const resizer: Act = { cursor: follow(resizerIn, t), selected: [] }
      if (t >= b(RESIZE[0])) resizer.cursor = t < b(STEP_BACK[0]) ? cornerAt(t) : follow(resizerOut, t)
      if (t >= b(GRIP) && t < b(RELEASE)) resizer.selected = [partId(resized)]

      return { shapes, captionOpacity: crisp, people: [drawer, mover, resizer] }
    },
  }
}

/**
 * A logo without a gap is not sliced. One draws the whole mark, small and a
 * little off its place; one selects the drawing and moves it; one pulls it to
 * size by its corner. Then the strokes resolve into the image.
 */
function buildSingleMark(logo: PreparedLogo, layout: Layout, settings: Settings, merge: number): Build {
  const b = (share: number) => share * merge
  const box = layout.logo

  const DRAW = [0.085, 0.6]
  const GRIP = 0.635
  const MOVE = [0.655, 0.775]
  const HANDOVER = 0.805
  const RESIZE = [0.82, 0.915]

  // Drawn at the smaller size; pulling it up later scales the strokes, as tldraw's resize does.
  const fitted = fitLogo(logo, box.w * DRAFT_SCALE, STROKE_WIDTH[settings.strokeSize] + 1)
  const strokes = planStrokes(fitted, settings, { from: b(DRAW[0]), to: b(DRAW[1]) })
  const layers = fitted.contours.length * 4

  // Pulled to size by its bottom right corner, unless the name tag would leave the picture there.
  const pullLeft = layout.frame.width - (box.x + box.w) < layout.reach[RESIZES] + EDGE
  const slack = { x: box.w * (1 - DRAFT_SCALE), y: box.h * (1 - DRAFT_SCALE) }
  // The draft sits low in the logo's box, toward the side it will be pulled to, and is moved up into the corner across from it.
  const draft = { x: box.x + slack.x * (pullLeft ? 0.15 : 0.85), y: box.y + slack.y * 0.7 }
  const placed = { x: pullLeft ? box.x + slack.x : box.x, y: box.y }
  const growAt = (t: number) => lerp(1, 1 / DRAFT_SCALE, easeInOut(span(t, b(RESIZE[0]), b(RESIZE[1]))))
  const originAt = (t: number) => {
    const moved = lerpPt(draft, placed, easeInOut(span(t, b(MOVE[0]), b(MOVE[1]))))
    // Pulled by its left corner, the drawing grows to the left: its right edge stays.
    return pullLeft ? { x: moved.x - box.w * DRAFT_SCALE * (growAt(t) - 1), y: moved.y } : moved
  }
  const cornerAt = (t: number) => {
    const w = box.w * DRAFT_SCALE * growAt(t)
    return { x: pullLeft ? box.x + box.w - w : box.x + w, y: box.y + box.h * DRAFT_SCALE * growAt(t) }
  }

  // A logo of nothing but specks has no contours: then there is nothing to draw and the image simply resolves.
  const first = strokes[0]?.contour.points[0] ?? { x: 0, y: 0 }
  const last = strokes[strokes.length - 1]?.contour.points[0] ?? first
  const firstPoint = { x: draft.x + first.x, y: draft.y + first.y }
  const lastPoint = { x: draft.x + last.x, y: draft.y + last.y }
  const grab = { x: box.w * DRAFT_SCALE * 0.45, y: box.h * DRAFT_SCALE * 0.5 }
  const hover = { x: Math.max(8, draft.x - 30), y: draft.y + box.h * DRAFT_SCALE * 0.8 }

  const drawerIn: Key[] = [
    { t: b(0.013), p: offstage(layout, firstPoint, -1, 40) },
    { t: b(DRAW[0]), p: firstPoint },
  ]
  const drawerOut: Key[] = [
    { t: b(DRAW[1]), p: lastPoint },
    { t: b(0.72), p: layout.park[DRAWS] },
  ]
  const moverIn: Key[] = [
    { t: b(0.3), p: offstage(layout, hover, -1, -30) },
    { t: b(0.54), p: hover },
    { t: b(DRAW[1]), p: hover },
    { t: b(GRIP - 0.005), p: { x: draft.x + grab.x, y: draft.y + grab.y } },
  ]
  const moverOut: Key[] = [
    { t: b(HANDOVER), p: { x: placed.x + grab.x, y: placed.y + grab.y } },
    { t: b(0.93), p: layout.park[MOVES] },
  ]
  const resizerIn: Key[] = [
    { t: b(0.45), p: offstage(layout, cornerAt(0), pullLeft ? -1 : 1, 30) },
    { t: b(0.78), p: cornerAt(0) },
  ]

  return {
    layers,
    starts: [drawerIn[0].p, moverIn[0].p, resizerIn[0].p],
    finisher: RESIZES,
    ends: [layout.park[DRAWS], layout.park[MOVES], cornerAt(1)],

    at(t, image) {
      const shapes: TLShapePartial[] = []
      const resolve = span(t, b(RESIZE[1]), merge)
      const pen = drawStrokes(shapes, strokes, t, 1 - easeInOut(span(resolve, 0.4, 1)), originAt(t), growAt(t), fitted.contours.length)
      const drawing = shapes.map((shape) => shape.id)

      const crisp = easeInOut(span(resolve, 0, 0.7))
      if (crisp >= 0.01) shapes.push({ ...image, opacity: crisp, index: orderKey(layers + 4) })

      const drawer: Act = { cursor: t < b(DRAW[0]) ? follow(drawerIn, t) : (pen ?? follow(drawerOut, t)), selected: [] }

      const mover: Act = { cursor: follow(moverIn, t), selected: [] }
      if (t >= b(GRIP)) {
        const origin = originAt(t)
        mover.cursor = t < b(HANDOVER) ? { x: origin.x + grab.x, y: origin.y + grab.y } : follow(moverOut, t)
        if (t < b(HANDOVER)) mover.selected = drawing
      }

      const resizer: Act = { cursor: t < b(RESIZE[0]) ? follow(resizerIn, t) : cornerAt(t), selected: t >= b(HANDOVER) ? drawing : [] }

      return { shapes, captionOpacity: crisp, people: [drawer, mover, resizer] }
    },
  }
}

// ─────────────────────────── Vocabulary ───────────────────────────

/**
 * Add the strokes as they stand at t and return where the pen is, or null
 * when it is not drawing. `origin` and `scale` place the drawing: resizing a
 * draw shape in tldraw scales its points and keeps its stroke width.
 */
function drawStrokes(shapes: TLShapePartial[], strokes: Stroke[], t: number, opacity: number, origin: Pt, scale: number, count: number): Pt | null {
  const toPage = (p: Pt) => ({ x: origin.x + p.x * scale, y: origin.y + p.y * scale })
  let pen: Pt | null = null
  for (const stroke of strokes) {
    if (t >= stroke.travelFrom && t < stroke.drawTo) {
      pen =
        t < stroke.drawFrom && stroke.from
          ? lerpPt(toPage(stroke.from), toPage(stroke.contour.points[0]), easeInOut(span(t, stroke.travelFrom, stroke.drawFrom)))
          : toPage(pointOnLoop(stroke.contour.points, stroke.progress(t)))
    }
    // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
    if (t < stroke.drawFrom || opacity < 0.01) continue
    const done = t >= stroke.drawTo
    const points = done ? stroke.contour.points : partialLoop(stroke.contour.points, stroke.progress(t))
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
  return pen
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

/** A point outside the picture, level with `near`. In 9:16 the editor ends above and below, so people come and go sideways. */
function offstage(layout: Layout, near: Pt, side: -1 | 1, drift: number): Pt {
  const { frame } = layout
  return {
    x: side < 0 ? -OFFSTAGE : frame.width + OFFSTAGE,
    y: Math.min(Math.max(near.y + drift, 24), frame.height - 24),
  }
}

interface Key {
  t: number
  p: Pt
  /** How far the path bows to the side, as a share of its length. */
  bow?: number
}

/** The cursor on a path of keyframes: it rests on the first before it starts and on the last when it is done. */
function follow(keys: Key[], t: number): Pt {
  if (t <= keys[0].t) return keys[0].p
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i].t) return glide(keys[i - 1].p, keys[i].p, span(t, keys[i - 1].t, keys[i].t), keys[i].bow)
  }
  return keys[keys.length - 1].p
}

/** From a to b the way a hand moves a mouse: eased, and in a slight arc rather than a ruled line. */
function glide(a: Pt, b: Pt, k: number, bow = 0.1): Pt {
  const e = easeInOut(k)
  const arc = Math.sin(Math.PI * e) * bow
  return { x: lerp(a.x, b.x, e) - (b.y - a.y) * arc, y: lerp(a.y, b.y, e) + (b.x - a.x) * arc }
}
