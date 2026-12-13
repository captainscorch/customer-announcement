import { createShapeId, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { captionShapes } from '../caption'
import { fitLogo, type FittedLogo } from '../fit'
import { getFrame, type Frame } from '../frame'
import { along, distance, entering, hand, lerpPt, moveTime, partialLoop, PEAK, pointOnLoop, resolveFade, span, SPEED, steady, travelTime, type Leg } from '../motion'
import { NAME_TAG } from '../nametag'
import { drawProps, logoImageShape, orderKey, setCamera, setCollaborators, setPointer, setScribbles, setShapes, setTool, UNNAMED, writeFrame, type Collaborator } from '../store'
import { planStrokes, STROKE_WIDTH, type Stroke } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { halves } from './canvas'
import { ARROW_ID, arrowShape, BEATS, between, boundEnd, CAPTION_ID, LABEL, layoutOf, markShape, middleOf, MIN_DRAG, RATE, setBindings, startOf, TEAM, toward, type Layout } from './connect'
import { logoAir, restingPlace, TEAM_COLORS, type Box } from './placing'
import { cropShape } from './together'

/**
 * Connect Plus: Connect, with the customer's logo built the way Together
 * builds it before the arrow is drawn. tldraw's logo stays where it is
 * through the whole loop, and so does the caption; the customer's logo, the
 * arrow and its label are made anew:
 *
 * 1. Steve drags a selection over the customer's logo and the arrow, short of
 *    tldraw's logo, and deletes them (Delete, a key: no pointer needed).
 * 2. Lu draws the right part of the logo with the draw tool. Peter fetches
 *    the left part, finished, from outside the picture (a crop of the logo's
 *    image, as Together's fetched parts are) and sets it down beside it. The
 *    cut is at a natural gap, as in Together and Canvas Plus (`halves`).
 * 3. Steve drags a selection over both parts: the drawing becomes the real
 *    logo.
 * 4. Lu draws the arrow with the arrow tool, from just off the logo to
 *    tldraw's; its end binds to tldraw's logo where it is drawn (`boundEnd`).
 * 5. Peter double-clicks the arrow and types "builds with".
 *
 * A logo with no gap is drawn whole by Lu; Peter only writes the label then.
 * Five actions leave no room for a slow hand: every cursor goes at the speed
 * limit, and the speed setting keeps the pen's character and the holds.
 */

/** The selection stands this long before Delete, so it is seen. */
const SELECT_HOLD = 0.25
/** The drawing becomes the real logo. */
const RESOLVE = 0.4
/** Every action has this long alone before the next one starts. */
const ALONE = 0.3
/** How far right of a part's left edge, and how far down, the hand holds it. */
const GRAB = { x: 0.6, y: 0.55 }

const FETCHED_ID = createShapeId('connect-plus-fetched')
const LOGO_ID = createShapeId('connect-plus-logo')
const strokeId = (index: number) => createShapeId(`connect-plus-stroke-${index}`)

/** Layers: tldraw's logo, the strokes, the fetched part, the logo, the arrow, the caption. */
const LAYER = { strokes: 100, fetched: 5000, logo: 6000, arrow: 7000, caption: 7001 }

export const connectPlus: Scene = {
  id: 'connect-plus',
  name: 'Connect Plus',
  posterT: 0,
  showsTldraw: true,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const frame = getFrame(editor)
    const caption = settings.caption.trim()
    const layout = layoutOf(frame, logo, settings)
    const names = TEAM.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const plan = planOf(frame, layout, logo, fitted, names, settings)
    const theme = settings.theme === 'dark' ? 'dark' : 'light'
    const count = fitted.contours.length

    // ── Shapes: tldraw's logo always; the customer's whole, or in parts while it is built ──
    const shapes: TLShapePartial[] = [markShape(editor, layout.mark, theme)]
    const image = logoImageShape(editor, logo, layout.logo, 1, orderKey(LAYER.logo))
    const fade = resolveFade(span(s, plan.merge, plan.merge + RESOLVE))
    if (s < plan.clear || s >= plan.merge) {
      // Below 1 % it is left out: Chrome composites a near-zero layer differently afterwards.
      const opacity = s < plan.clear ? 1 : fade.logo
      if (opacity >= 0.01) shapes.push({ ...image, id: LOGO_ID, opacity })
    }
    if (s >= plan.clear && !(s >= plan.merge && fade.logo >= 0.99)) {
      const sketch = s >= plan.merge ? fade.sketch : 1
      for (const item of plan.strokes) {
        if (s < item.drawFrom || sketch < 0.01) continue
        const done = s >= item.drawTo
        const points = done ? item.contour.points : partialLoop(item.contour.points, item.progress(s))
        shapes.push({
          id: strokeId(item.index),
          type: 'draw',
          x: layout.logo.x,
          y: layout.logo.y,
          index: orderKey(LAYER.strokes + item.contour.depth * count + item.index),
          opacity: sketch,
          props: drawProps(points, item.styleAt(s), done),
        })
      }
      const held = plan.fetchedAt(s)
      if (held && plan.fetched) shapes.push(cropShape(image, FETCHED_ID, held, plan.fetched, 1, orderKey(LAYER.fetched)))
    }
    const arrow = plan.arrow(s)
    if (arrow) shapes.push({ ...arrowShape(plan.start, arrow.tip, arrow.label), index: orderKey(LAYER.arrow) })
    if (layout.caption && caption) shapes.push(...captionShapes(CAPTION_ID, caption, layout.caption, 'black', null, s, orderKey(LAYER.caption)))

    // ── People ──
    const inPicture = (p: Pt) => p.x >= 2 && p.y >= 2 && p.x <= frame.width - 14 && p.y <= frame.height - 18
    const people: Collaborator[] = TEAM.map((id, who) => {
      const at = plan.cursor(who, s)
      return {
        id,
        name: names[who],
        color: TEAM_COLORS[who],
        cursor: settings.showCursors && inPicture(at) ? at : null,
        selectedShapeIds: plan.selected(who, s),
        brush: plan.brush(who, s),
        scribbles: [],
      }
    })

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      setBindings(editor, arrow?.bound ?? false, false)
      setShapes(editor, shapes)
      setBindings(editor, arrow?.bound ?? false, true)
      // The viewer watches: select tool, nothing selected, nothing in hand.
      setTool(editor, 'select')
      editor.setErasingShapes([])
      setScribbles(editor, [])
      setPointer(editor, { x: 0, y: 0 })
    })
    setCollaborators(editor, people)
  },
}

// ─────────────────────────── Who does what, when ───────────────────────────

interface Plan {
  /** Delete: the customer's logo and the arrow are gone. */
  clear: number
  /** The drawing becomes the real logo. */
  merge: number
  strokes: Stroke[]
  /** The fetched part as a crop of the logo's image, in fractions of it; null for a logo with no gap. */
  fetched: Box | null
  /** Where the fetched part is on the page, if it is there. */
  fetchedAt(s: number): Box | null
  start: Pt
  arrow(s: number): { tip: Pt; label: string; bound: boolean } | null
  /** 0 Steve, 1 Lu, 2 Peter. */
  cursor(who: number, s: number): Pt
  selected(who: number, s: number): TLShapeId[]
  brush(who: number, s: number): Box | null
}

const plans = new Map<string, Plan>()

function planOf(frame: Frame, layout: Layout, logo: PreparedLogo, fitted: FittedLogo, names: string[], settings: Settings): Plan {
  const key = JSON.stringify([frame.width, frame.height, frame.safe, layout, logo.src.length, logo.trace.width, logo.trace.contours.length, names, settings.speed, settings.strokeSize, settings.fill, settings.dash, settings.colorSource, settings.paletteColor])
  const known = plans.get(key)
  if (known) return known
  if (plans.size > 40) plans.clear()
  // With no pauses first; where the pen has more than enough time, some of it goes to pauses between the actions.
  const tight = schedule(frame, layout, logo, fitted, names, settings, 0)
  const pause = Math.min(0.3, Math.max(0, (tight.penWindow - 1.6) / 4))
  const plan = pause > 0.02 ? schedule(frame, layout, logo, fitted, names, settings, pause) : tight
  plans.set(key, plan)
  return plan
}

function schedule(frame: Frame, layout: Layout, logo: PreparedLogo, fitted: FittedLogo, names: string[], settings: Settings, pause: number): Plan & { penWindow: number } {
  const beats = BEATS[settings.speed]
  // Five actions in one loop leave no room for a slow hand: every way is at the cursor's speed limit, whatever the setting.
  // The setting keeps the pen's character, and the holds.
  const limit = SPEED.cursor
  const go = (a: Pt, b: Pt) => travelTime(a, b, 0.3, limit)
  const brushTime = (a: Pt, b: Pt) => moveTime(distance(a, b), 0.4, limit, PEAK.steady)
  const { mark, upright } = layout
  const L = layout.logo
  const start = startOf(logo, L, middleOf(mark))
  const end = boundEnd(start, mark)
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  const onLabel = { x: mid.x + (upright ? 6 : 0), y: mid.y + (upright ? 0 : 5) }

  // ── The parts: the left one is fetched, finished; the right one is drawn ──
  const parts = halves(logo.trace)
  const split = parts.length === 2 && parts[0].box && parts[1].box
  const fetched = split ? parts[0].box! : null
  const drawnContours = split ? parts[1].contours : fitted.contours.map((_, index) => index)
  const partBox = (box: Box): Box => ({ x: L.x + box.x * L.w, y: L.y + box.y * L.h, w: box.w * L.w, h: box.h * L.h })
  const carried = fetched && partBox(fetched)
  const drawnBox = split ? partBox(parts[1].box!) : L

  // The first selection: over the arrow's middle and the logo, short of tldraw's logo and of the caption.
  const clearA = { x: L.x - 14, y: L.y - 14 }
  const clearB = { x: Math.max(L.x + L.w, mid.x) + 8, y: Math.max(L.y + L.h, mid.y) + 8 }

  // ── Where everybody waits: around the diagram, off the logo's clear space, tldraw's logo, the arrow and the caption ──
  const keep = [logoAir(L), { box: mark, air: 14 }, { box: between(start, end), air: 22 }]
  if (layout.caption) keep.push({ box: { x: layout.caption.x, y: layout.caption.y, w: layout.caption.w, h: 34 }, air: 6 })
  const taken: { at: Pt; name: string }[] = []
  const rest = (name: string, wishes: Pt[]) => {
    const at = restingPlace(frame, name, wishes, keep, taken)
    taken.push({ at, name })
    return at
  }
  const under = layout.bottom + 14
  const rests = upright
    ? [
        rest(names[0], [{ x: clearB.x + 14, y: clearB.y + 10 }, { x: clearB.x + 30, y: clearB.y - 30 }, { x: clearB.x - 40, y: clearB.y + 24 }, { x: clearB.x + 40, y: clearB.y + 40 }, { x: L.x + L.w + 60, y: L.y + L.h * 0.5 }, { x: mid.x + 70, y: mid.y + 10 }, { x: mid.x + 40, y: mid.y - 30 }, { x: mark.x + mark.w + 26, y: mark.y + 20 }, { x: mark.x + mark.w * 0.55, y: mark.y + mark.h + 30 }]),
        rest(names[1], [{ x: mid.x - 150, y: mid.y - 10 }, { x: mark.x - 120, y: mark.y - 30 }, { x: mark.x - 120, y: mark.y + mark.h + 10 }, { x: mark.x + mark.w * 0.2, y: under + 40 }]),
        rest(names[2], [{ x: mark.x + mark.w * 0.2, y: mark.y + mark.h + 18 }, { x: mid.x + 80, y: mid.y + 20 }, { x: mark.x + mark.w + 40, y: mark.y - 60 }, { x: mark.x + mark.w * 0.4, y: under }]),
      ]
    : [
        rest(names[0], [{ x: clearB.x + 14, y: clearB.y + 10 }, { x: clearB.x + 30, y: clearB.y - 30 }, { x: clearB.x - 40, y: clearB.y + 24 }, { x: clearB.x + 40, y: clearB.y + 40 }, { x: L.x + L.w + 60, y: L.y + L.h * 0.5 }, { x: mid.x + 70, y: mid.y + 10 }, { x: mid.x + 40, y: mid.y - 30 }, { x: mark.x + mark.w + 26, y: mark.y + 20 }, { x: mark.x + mark.w * 0.55, y: mark.y + mark.h + 30 }]),
        rest(names[1], [{ x: mid.x - 20, y: mid.y - 84 }, { x: L.x + L.w * 0.7, y: L.y - 60 }, { x: mid.x - 10, y: under }]),
        rest(names[2], [{ x: L.x + L.w * 0.2, y: under }, { x: mid.x - 10, y: mid.y + 48 }, { x: L.x - 40, y: L.y - 50 }]),
      ]

  // ── 1. Steve selects the logo and the arrow, from below the arrow's middle up to the logo's top left, and deletes them ──
  const clearFrom = beats.reset + go(rests[0], clearB)
  const clearTo = clearFrom + brushTime(clearB, clearA)
  const clear = clearTo + SELECT_HOLD

  // ── 2. Lu draws the right part; Peter fetches the left one ──
  const penFrom = clear + 0.15
  // Peter sets out for the edge while the canvas is cleared, and is back with the part a moment after the pen starts.
  const grab = carried && { x: carried.w * GRAB.x, y: carried.h * GRAB.y }
  const home = carried && grab ? { x: carried.x + grab.x, y: carried.y + grab.y } : null
  const reach = NAME_TAG.left + NAME_TAG.maxWidth
  const pickUp = carried && grab ? { x: -8 - Math.max(reach, carried.w - grab.x), y: home!.y } : null
  const dragTime = home && pickUp ? Math.max(0.7, moveTime(distance(pickUp, home), 0, limit, PEAK.entering)) : 0

  // ── 3. Steve drags a selection over both parts, from the top left corner: the fetched part is in it first, the drawing last ──
  const mergeA = { x: L.x - 14, y: L.y - 14 }
  const mergeB = { x: L.x + L.w + 14, y: L.y + L.h + 14 }
  const mergeBrush = brushTime(mergeA, mergeB)

  // ── 4. Peter draws the arrow; 5. Lu writes its label ──
  const arrowDraw = moveTime(distance(start, end), 0.6, limit, PEAK.hand)
  const labelTime = [...LABEL].length / RATE
  // Counted back from the hold: label, arrow, merge; what is left before them is the pen's.
  const labelTo = beats.holdFrom - 0.1
  const labelFrom = labelTo - labelTime
  const labelClick = labelFrom - 0.15
  const drawTo = labelClick - 0.1 - pause
  const bindAt = drawTo - 0.12
  const drawFrom = bindAt - arrowDraw
  const merge = drawFrom - 0.1 - pause
  const mergeFrom = merge - 0.03 - mergeBrush
  // The pen is done before the brush reaches the drawing.
  const touchDrawn = mergeFrom + mergeBrush * Math.max(0, Math.min(1, (drawnBox.x - mergeA.x) / (mergeB.x - mergeA.x)))
  let penTo = Math.max(penFrom + 0.4, touchDrawn - 0.1 - pause)
  // The part comes in a moment after the pen sets on, or sooner, where Peter needs the time to get to the arrow.
  const outBy = beats.reset + 0.1 + (home && pickUp ? go(rests[2], pickUp) : 0) + 0.05
  const dragFrom = Math.max(clear + 0.05, outBy, Math.min(penFrom + ALONE, labelClick - 0.05 - (home ? go(home, onLabel) : 0) - 0.2 - dragTime))
  const dragTo = dragFrom + dragTime
  const toPage = (p: Pt) => ({ x: L.x + p.x, y: L.y + p.y })
  const penPlan = () => planStrokes(fitted, settings, { from: penFrom, to: penTo, indices: drawnContours, approach: Math.max(clear - 0.3, beats.reset + 0.2) })
  let strokes = penPlan()
  // From the drawing's last stroke Lu goes on to the arrow's start: the pen ends early enough for that way.
  for (let tries = 0; tries < 3 && strokes.length; tries++) {
    const latest = drawFrom - 0.08 - go(toPage(strokes[strokes.length - 1].contour.points[0]), start) - 0.1
    if (penTo <= latest + 1e-3 || latest < penFrom + 0.4) break
    penTo = latest
    strokes = penPlan()
  }

  // ── The pen ──
  const firstPoint = strokes.length ? toPage(strokes[0].contour.points[0]) : middleOf(drawnBox)
  const lastPoint = strokes.length ? toPage(strokes[strokes.length - 1].contour.points[0]) : firstPoint
  const penAt = (s: number): Pt | null => {
    for (const item of strokes) {
      if (s < item.travelFrom || s >= item.drawTo) continue
      if (s >= item.drawFrom) return toPage(pointOnLoop(item.contour.points, item.progress(s)))
      return item.from ? lerpPt(toPage(item.from), toPage(item.contour.points[0]), item.way(s)) : null
    }
    return null
  }
  const penSetOut = Math.max(beats.reset + 0.2, penFrom - go(rests[1], firstPoint))
  const into = toward(end, middleOf(mark), 18)
  const pointerAt = (s: number): Pt => (s < bindAt ? toward(start, end, distance(start, end) * hand(span(s, drawFrom, bindAt))) : toward(end, into, 18 * span(s, bindAt, drawTo)))

  // ── Ways: between two jobs a hand drifts over to the next one rather than stand ──
  const towards = (a: Pt, b: Pt, free: number, due: number): Leg => {
    const need = go(a, b)
    return { from: Math.max(free, due - Math.max(need, Math.min(1.2, due - free))), to: due, a, b }
  }
  const steve: Leg[] = [
    towards(rests[0], clearB, beats.reset, clearFrom),
    { from: clearFrom, to: clearTo, a: clearB, b: clearA, pace: steady, bow: 0 },
    towards(clearA, mergeA, clear + 0.1, mergeFrom),
    { from: mergeFrom, to: mergeFrom + mergeBrush, a: mergeA, b: mergeB, pace: steady, bow: 0 },
    { from: merge + 0.3, to: merge + 0.3 + go(mergeB, rests[0]), a: mergeB, b: rests[0] },
  ]
  // Lu draws, and goes on from the drawing's end to the arrow's start, which is near it.
  const lu: Leg[] = [
    { from: penSetOut, to: penFrom, a: rests[1], b: firstPoint },
    towards(lastPoint, start, penTo + 0.1, drawFrom - 0.08),
    { from: drawFrom, to: drawTo, a: start, b: into, bow: 0 },
    { from: drawTo + 0.25, to: drawTo + 0.25 + go(into, rests[1]), a: into, b: rests[1] },
  ]
  const peterLegs: Leg[] = []
  if (pickUp && home) {
    // Out of the picture on the side the part comes from, and straight back with it.
    const outFrom = Math.max(beats.reset + 0.1, dragFrom - 0.05 - go(rests[2], pickUp))
    peterLegs.push({ from: outFrom, to: dragFrom - 0.05, a: rests[2], b: pickUp }, { from: dragFrom, to: dragTo, a: pickUp, b: home, pace: entering, bow: 0 })
    peterLegs.push(towards(home, onLabel, dragTo + 0.2, labelClick - 0.05))
  } else peterLegs.push(towards(rests[2], onLabel, beats.reset + 0.3, labelClick - 0.05))
  peterLegs.push({ from: labelTo + 0.3, to: labelTo + 0.3 + go(onLabel, rests[2]), a: onLabel, b: rests[2] })
  const ways = [steve, lu, peterLegs]

  const boxOf = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })
  const brushes = (s: number): Box | null => {
    if (s >= clearFrom && s < clearTo) return boxOf(clearB, along([steve[1]], s))
    if (s >= mergeFrom && s < mergeFrom + mergeBrush) return boxOf(mergeA, along([steve[3]], s))
    return null
  }
  const strokeIds = strokes.map((item) => strokeId(item.index))

  return {
    penWindow: penTo - penFrom,
    clear,
    merge,
    strokes,
    fetched,
    fetchedAt(s) {
      if (!carried || !grab || !pickUp || !home || s < dragFrom) return null
      if (s >= dragTo) return carried
      const at = along([peterLegs[1]], s)
      return { ...carried, x: at.x - grab.x, y: at.y - grab.y }
    },
    start,
    arrow(s) {
      if (s < clear) return { tip: end, label: LABEL, bound: true }
      if (s < drawFrom) return null
      if (s < bindAt) {
        const tip = pointerAt(s)
        // The arrow tool makes no arrow before the pointer has moved a little.
        if (distance(start, tip) < MIN_DRAG) return null
        return { tip, label: '', bound: false }
      }
      const typed = s < labelFrom ? 0 : Math.min([...LABEL].length, Math.floor((s - labelFrom) * RATE) + 1)
      return { tip: end, label: [...LABEL].slice(0, typed).join(''), bound: true }
    },
    cursor(who, s) {
      if (who === 1 && s >= penFrom && s < penTo) return penAt(s) ?? lastPoint
      if (who === 1 && s >= penTo && s < lu[1].from) return lastPoint
      // Lu's pointer follows the arrow's drag exactly, not an eased leg.
      if (who === 1 && s >= drawFrom && s < drawTo) return pointerAt(s)
      return along(ways[who], s)
    },
    selected(who, s) {
      if (who === 0) {
        const brush = brushes(s)
        // tldraw's brush takes every shape it touches.
        // The arrow is in the brush from the start, the logo once the brush reaches it.
        if (brush && s < clearTo) return brush.x < L.x + L.w && brush.y < L.y + L.h ? [ARROW_ID, LOGO_ID] : [ARROW_ID]
        if (brush) return [...(carried && brush.x + brush.w > carried.x ? [FETCHED_ID] : []), ...(brush.x + brush.w > drawnBox.x && brush.y + brush.h > drawnBox.y ? strokeIds : [])]
        if (s >= clearTo && s < clear) return [LOGO_ID, ARROW_ID]
        return s >= merge && s < merge + 0.3 ? [LOGO_ID] : []
      }
      // A new arrow is selected once the pointer is up; a part in hand is, and the arrow whose label is written.
      if (who === 1) return s >= drawTo && s < drawTo + 0.25 ? [ARROW_ID] : []
      if (s >= dragFrom && s < dragTo + 0.15 && carried) return [FETCHED_ID]
      return s >= labelClick && s < labelTo + 0.25 ? [ARROW_ID] : []
    },
    brush: (who, s) => (who === 0 ? brushes(s) : null),
  }
}
