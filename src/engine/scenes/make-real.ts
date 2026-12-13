import { createShapeId, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { captionClick, captionShapes, planTyping, typedBy, typingTime, type Typing } from '../caption'
import { fitLogo, type FittedLogo } from '../fit'
import { getFrame, type Frame } from '../frame'
import { arc, clamp01, clearSpace, distance, glide, lerpPt, moveTime, partialLoop, PEAK, pointOnLoop, resolveFade, span, SPEED, steady, TEMPO, travelTime } from '../motion'
import { showLocalArrow } from '../cursor'
import { drawProps, logoImageShape, LOGO_SHAPE_ID, orderKey, setCamera, setCollaborators, setNextStyles, setPointer, setScribbles, setShapes, setTool, writeFrame } from '../store'
import { planStrokes, STROKE_WIDTH, type Stroke } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { centred, type Box, type Centred } from './placing'

/**
 * Make Real: somebody sketches the logo, roughly, selects the sketch and
 * presses a button that says "Make Real". The button is busy for a moment,
 * and the sketch is the real logo. It is tldraw's own demo of 2023, with the
 * customer's logo as the thing that is made real.
 *
 * It is one person's canvas, the viewer's, like Sketch: the pen is the draw
 * tool's cross, the selection is tldraw's own selection box with its handles,
 * and the toolbar shows the tool in hand. Select all and Delete, from the
 * keyboard, clear the canvas for the next round. Once the sketch is done the
 * hand takes the select tool from the toolbar, drags tldraw's brush over the
 * sketch, and goes on to the button: every step is the pointer's, in sight.
 *
 * The sketch is rough on purpose, where Sketch traces: tldraw's hand-drawn
 * line instead of the solid one, no fill, and every contour a little off its
 * place, the way a hand misses it. That is the point of the story. A sketch
 * that already is the logo has nothing to be made real.
 *
 * Two things are not the SDK's. The button is this scene's own element in
 * tldraw's interface layer, at the top right, where the Make Real starter
 * puts it, drawn with tldraw's colours and radius; it is dim while nothing
 * is selected. And the step from sketch to logo is the 0.4 s fade every
 * scene has. The button never says more than its name: nothing in the
 * picture claims that a model drew the logo.
 *
 * The arrow of the select tool is the operating system's and is in no
 * capture, so this scene shows tldraw's own arrow in its place
 * (`showLocalArrow`, the arrow of tldraw's collaborator cursors): the pointer
 * is in sight from the pen to the toolbar, over the sketch and to the button.
 */

/**
 * Seconds of the video, by speed setting. Second 0 is the poster frame, the
 * finished logo. `reset` is select all, Delete follows `SELECT_HOLD` later.
 * `holdFrom` is the second the logo stands finished again, so it stands for
 * 2.6, 2.3 and 2.0 s across the loop's seam, as in the other scenes. `busy`
 * is how long the button is busy.
 */
const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number; busy: number }> = {
  calm: { reset: 1.2, holdFrom: 6.6, busy: 0.45 },
  normal: { reset: 1, holdFrom: 6.7, busy: 0.55 },
  lively: { reset: 0.85, holdFrom: 6.85, busy: 0.5 },
}
/** The selection box stands this long before Delete, so it is seen. */
const SELECT_HOLD = 0.25
/** From Delete to the pen on the canvas: the key for the draw tool, and the hand coming down. */
const PEN_DOWN = 0.18
/** The pen lifts and the hand sets out for the toolbar's select tool; the click on it. */
const LIFT = 0.1
const TOOL_CLICK = 0.12
/** The brush starts this far outside the sketch, and the selection stands this long before the hand goes on. */
const BRUSH_AIR = 12
const SET_OUT = 0.08
/** On the button before the click, and the click itself. */
const HOVER = 0.15
const PRESS = 0.1
/** The sketch becomes the real logo. */
const RESOLVE = 0.4
/** Nothing moves this close to the loop's seam, so the last frame and the first are one picture. */
const SEAM = 0.1

/** The button: tldraw's buttons are 40 px high with 4 px of air around what is painted. */
const BUTTON = { w: 100, h: 34, edge: 8, label: 'Make Real' }

const CAPTION_ID = createShapeId('caption')
/** The export's pixels per pixel of the stage, its frames per second, and the fastest a lifted pen may go: under the limit of 60 px per frame, over the 56.7 `planStrokes` gives a way that has its time. */
const EXPORT_SCALE = 1.5
const FPS = 30
const WAY_LIMIT = 58
const strokeId = (index: number) => createShapeId(`makereal-stroke-${index}`)

export const makeReal: Scene = {
  id: 'make-real',
  name: 'Make Real',
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const frame = besideButton(getFrame(editor))
    const layout = centred(frame, logo, settings)
    const fitted = roughOf(fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1))
    const count = fitted.contours.length
    const caption = layout.caption ? settings.caption.trim() : ''
    const button = buttonBox(frame)
    const plan = planOf(frame, layout, fitted, settings, button, caption)
    const { strokes, typing } = plan
    const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })

    const stroke = (item: Stroke, points: Pt[], done: boolean, opacity: number): TLShapePartial => ({
      id: strokeId(item.index),
      type: 'draw',
      x: layout.logo.x,
      y: layout.logo.y,
      // Counters sit above every outline, islands above every counter.
      index: orderKey(item.contour.depth * count + item.index),
      opacity,
      props: drawProps(points, item.style, done),
    })
    const written = (q: number): TLShapePartial[] => (layout.caption && caption ? captionShapes(CAPTION_ID, caption, layout.caption, 'black', q === Infinity ? null : typing, q, orderKey(count * 4 + 1)) : [])

    // ── Shapes: the logo, nothing, the sketch as far as it is drawn, the sketch resolving into the logo ──
    const held = s < plan.clear || s >= plan.holdFrom
    const shapes: TLShapePartial[] = []
    const sketch: TLShapeId[] = []
    if (held) shapes.push(logoImageShape(editor, logo, layout.logo, 1, orderKey(count * 4)))
    else if (s >= plan.drawFrom) {
      const fade = resolveFade(span(s, plan.result, plan.holdFrom))
      for (const item of strokes) {
        // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
        if (s < item.drawFrom || fade.sketch < 0.01) continue
        const done = s >= item.drawTo
        shapes.push(stroke(item, done ? item.contour.points : partialLoop(item.contour.points, item.progress(s)), done, fade.sketch))
        sketch.push(strokeId(item.index))
      }
      if (s >= plan.result && fade.logo >= 0.01) shapes.push(logoImageShape(editor, logo, layout.logo, fade.logo, orderKey(count * 4)))
    }
    // The caption stands with the logo and goes with it; it is written anew once the button is pressed.
    shapes.push(...written(s < plan.clear ? Infinity : s))

    // ── Selection: everything before Delete; the strokes the brush touches while it is dragged; the sketch until it is made real ──
    let selected: TLShapeId[] = []
    const brush = plan.brushAt(s)
    if (s >= plan.reset && s < plan.clear) selected = caption ? [LOGO_SHAPE_ID, CAPTION_ID] : [LOGO_SHAPE_ID]
    else if (brush) selected = strokes.filter((item) => s >= item.drawFrom && touches(brush, item, layout.logo)).map((item) => strokeId(item.index))
    else if (s >= plan.select && s < plan.leaveSketch) selected = sketch

    // ── The hand: which tool it holds, where the pointer is and what it looks like ──
    const drawing = s >= plan.clear && s < plan.toolClick
    const writing = !!typing && s >= plan.textFrom && s < typedBy(typing)
    const onButton = s >= plan.arrive && s < plan.leaveButton
    let pen: Pt | null = null
    let active = strokes[strokes.length - 1]
    if (s >= plan.drawFrom && s < plan.penTo) {
      for (const item of strokes) {
        if (s >= item.travelFrom) active = item
        if (s >= item.travelFrom && s < item.drawTo) {
          pen = s >= item.drawFrom ? toPage(pointOnLoop(item.contour.points, item.progress(s))) : item.from ? lerpPt(toPage(item.from), toPage(item.contour.points[0]), item.way(s)) : plan.first
        }
      }
    }
    const pointer = pen ?? plan.pointer(s)

    // ── The button: dim without a selection, pressed at the click, busy until the logo is there ──
    const state: ButtonState = s >= plan.click + PRESS && s < plan.result ? 'busy' : s >= plan.click && s < plan.click + PRESS ? 'pressed' : !selected.length ? 'off' : onButton ? 'hover' : 'on'
    showButton(editor, button, state, s - plan.click - PRESS)

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      setShapes(editor, shapes)
      editor.setErasingShapes([])
      // The toolbar shows what the hand holds: the pen while it sketches, the text tool while the caption is written.
      setTool(editor, writing ? 'text' : drawing ? 'draw' : 'select')
      if (active) setNextStyles(editor, active.style)
      setSelection(editor, selected)
      setBrush(editor, brush)
      // The pen's cross and tldraw's hand over a button are tldraw's own images; for the select tool's arrow see `showLocalArrow`.
      // Once the pen has lifted the hand is on its way to the toolbar, which shows the arrow, as it does over the UI.
      setCursorType(editor, writing || (drawing && s < plan.penTo) ? 'cross' : onButton && state !== 'off' ? 'pointer' : 'default')
      setScribbles(editor, [])
      setPointer(editor, pointer)
    })
    // Make Real is one person's canvas.
    setCollaborators(editor, [])
    showLocalArrow(editor, true)
  },

  leave(editor: Editor) {
    showLocalArrow(editor, false)
    buttons.get(editor)?.el.remove()
    buttons.delete(editor)
    // The next scene may keep the logo's shape, and with it a selection or a cursor that are this scene's.
    writeFrame(editor, () => {
      setSelection(editor, [])
      setBrush(editor, null)
      setCursorType(editor, 'default')
    })
  },
}

function setSelection(editor: Editor, ids: TLShapeId[]) {
  const current = editor.getSelectedShapeIds()
  if (current.length === ids.length && ids.every((id) => current.includes(id))) return
  editor.setSelectedShapes(ids)
}

function setBrush(editor: Editor, brush: Box | null) {
  const current = editor.getInstanceState().brush
  if (!current && !brush) return
  if (current && brush && current.x === brush.x && current.y === brush.y && current.w === brush.w && current.h === brush.h) return
  editor.updateInstanceState({ brush })
}

/** Whether tldraw's brush touches a stroke: its box against the stroke's bounds (the default brush selects what it touches). */
function touches(brush: Box, item: Stroke, logo: Box): boolean {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of item.contour.points) {
    x0 = Math.min(x0, p.x)
    y0 = Math.min(y0, p.y)
    x1 = Math.max(x1, p.x)
    y1 = Math.max(y1, p.y)
  }
  return brush.x <= logo.x + x1 && brush.x + brush.w >= logo.x + x0 && brush.y <= logo.y + y1 && brush.y + brush.h >= logo.y + y0
}

function setCursorType(editor: Editor, type: 'default' | 'cross' | 'pointer') {
  if (editor.getInstanceState().cursor.type !== type) editor.setCursor({ type, rotation: 0 })
}

// ─────────────────────────── The round ───────────────────────────

interface Plan {
  reset: number
  /** Delete: the canvas is empty. */
  clear: number
  drawFrom: number
  penTo: number
  /** The click on the toolbar's select tool: from here the hand holds the select tool. */
  toolClick: number
  /** The brush is let go: the sketch is selected. */
  select: number
  /** tldraw's brush while it is dragged, in page coordinates. */
  brushAt(s: number): Box | null
  /** The pointer is on the button, clicks it, and the logo starts to come. */
  arrive: number
  click: number
  result: number
  holdFrom: number
  /** The sketch is no longer selected: it is made real, or the hand has gone on to write the caption. */
  leaveSketch: number
  leaveButton: number
  /** The hand takes the text tool. */
  textFrom: number
  typing: Typing | null
  strokes: Stroke[]
  first: Pt
  /** Where the pointer is when the pen is not on a stroke. */
  pointer(s: number): Pt
}

const plans = new WeakMap<FittedLogo, Map<string, Plan>>()

/**
 * The beats of a round, counted back from the second the logo stands: the
 * fade, the busy button, the click, the way to the button, select all. What
 * is left between Delete and that is the pen's.
 *
 * A caption is written after the click, while the button is busy and the
 * logo comes: the hand is free then, and the pen keeps its time. It may
 * still be written while the logo stands, and is done before the loop's seam.
 */
function planOf(frame: Frame, layout: Centred, fitted: FittedLogo, settings: Settings, button: Box, caption: string): Plan {
  const key = JSON.stringify([frame.width, frame.height, frame.safe, layout, button, caption, settings.speed, settings.strokeSize, settings.colorSource, settings.paletteColor])
  let cached = plans.get(fitted)
  if (!cached) plans.set(fitted, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const beats = BEATS[settings.speed]
  const limit = SPEED.cursor * TEMPO[settings.speed].haste
  const go = (a: Pt, b: Pt) => travelTime(a, b, undefined, limit)
  const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })

  // Right of the middle, so the hand does not cover the spinner.
  const target = { x: button.x + button.w * 0.8, y: button.y + button.h * 0.66 }
  const rest = restOf(frame, layout)

  const clear = beats.reset + SELECT_HOLD
  const drawFrom = clear + PEN_DOWN
  const result = beats.holdFrom - RESOLVE
  // With a caption the button is pressed up to 0.5 s sooner and works that much longer: the hand has a long way from the
  // button to the caption's line, and the line is to be typed at its own pace before the loop ends.
  const line = layout.caption && caption ? captionClick(layout.caption) : null
  const pressBy = result - beats.busy - PRESS
  const click = line ? Math.max(pressBy - 0.5, Math.min(pressBy, LOOP_SECONDS - SEAM - 0.05 - typingTime(caption) - go(target, line) - PRESS - 0.12)) : pressBy
  const arrive = click - HOVER

  // ── After the sketch, counted back from the button: the brush over the sketch, and before it the select tool ──
  const air = BRUSH_AIR + Math.min(4.5, Math.max(1.6, layout.logo.h * 0.02)) * 2
  const brushA = { x: layout.logo.x - air, y: layout.logo.y - air }
  const brushB = { x: layout.logo.x + layout.logo.w + air, y: layout.logo.y + layout.logo.h + air }
  // These ways are the hand's at full speed and at an even pace, whatever the setting: they are what the pen has to give its time to.
  const reach = (a: Pt, b: Pt) => travelTime(a, b, undefined, SPEED.cursor, PEAK.steady)
  const sweep = (a: Pt, b: Pt, k: number) => arc(a, b, steady(clamp01(k)), 0.06)
  const select = arrive - reach(brushB, target) - SET_OUT
  const brushFrom = select - moveTime(distance(brushA, brushB), 0.4, SPEED.cursor, PEAK.steady)
  // The select tool, first in tldraw's toolbar. Without a toolbar the hand takes it from the keyboard, where the brush starts.
  const tool = frame.toolbar ? { x: frame.toolbar.x + frame.toolbar.h / 2, y: frame.toolbar.y + frame.toolbar.h / 2 } : null
  const toolClick = tool ? brushFrom - TOOL_CLICK - reach(tool, brushA) : brushFrom - 0.15

  // Specks are left out: a dot of a few pixels is nothing a hand sketches.
  const speck = fitted.height * fitted.height * 0.003
  let all = fitted.contours.flatMap((contour, index) => (contour.area >= speck ? [index] : []))
  if (!all.length) all = fitted.contours.map((_, index) => index)
  const byArea = [...all].sort((x, y) => fitted.contours[y].area - fitted.contours[x].area)
  /** The sketch of the `count` largest contours: the pen's window ends where the way to the button begins. */
  const sketchOf = (count: number) => {
    const kept = new Set(byArea.slice(0, count))
    const indices = all.filter((index) => kept.has(index))
    const first = indices.length ? toPage(fitted.contours[indices[0]].points[0]) : { x: layout.logo.x, y: layout.logo.y }
    const last = indices.length ? toPage(fitted.contours[indices[indices.length - 1]].points[0]) : first
    const penTo = Math.max(drawFrom + 0.3, toolClick - TOOL_CLICK - (tool ? reach(last, tool) : reach(last, brushA)) - LIFT)
    // tldraw's hand-drawn line, no fill, whatever the settings say about Sketch's strokes.
    const strokes = planStrokes(fitted, { ...settings, fill: 'none', dash: 'draw' }, { from: drawFrom, to: penTo, indices })
    // Lifted off, the pen is a cursor: how fast its fastest way from one contour to the next is, in px per frame of the export.
    // `planStrokes` lifts the pen for a moment first and then moves it at the steady pace.
    const lift = strokes.length > 1 ? Math.min(TEMPO[settings.speed].lift, ((penTo - drawFrom) * 0.15) / (strokes.length - 1)) : 0
    const fastest = Math.max(0, ...strokes.map((stroke) => (stroke.from ? (distance(stroke.from, stroke.contour.points[0]) * PEAK.steady * EXPORT_SCALE) / Math.max(1e-3, stroke.drawFrom - stroke.travelFrom - lift) / FPS : 0)))
    return { first, last, penTo, strokes, fastest }
  }
  // A rough sketch needs no detail. Where the pen's window is too short for every contour's way at a cursor's speed,
  // the smallest contours are left out until it is not; they come with the logo.
  let sketch = sketchOf(all.length)
  if (sketch.fastest > WAY_LIMIT) {
    let enough = 1
    let tooMany = all.length
    while (tooMany - enough > 1) {
      const count = (enough + tooMany) >> 1
      if (sketchOf(count).fastest > WAY_LIMIT) tooMany = count
      else enough = count
    }
    sketch = sketchOf(enough)
  }
  const { penTo, strokes } = sketch
  // Where the pen leaves out contours, the first and last drawn are what the hand goes to and comes from.
  const first = strokes.length ? toPage(strokes[0].contour.points[0]) : sketch.first
  const last = strokes.length ? toPage(strokes[strokes.length - 1].contour.points[0]) : sketch.last
  const brushTo = (s: number) => lerpPt(brushA, brushB, steady(span(s, brushFrom, select)))

  // After the click: over to the caption's line with the text tool, or off the button once the logo stands.
  // Off the line, so the cross does not stand on what is being written.
  const off = line && { x: line.x + 14, y: Math.max(line.y + 30, layout.logo.y + layout.logo.h + clearSpace(layout.logo) + 6) }
  const home = off ?? rest
  const textFrom = click + PRESS + 0.12
  const lineAt = line ? textFrom + go(target, line) : 0
  const typing = line ? planTyping(caption, lineAt, LOOP_SECONDS - SEAM - 0.05) : null
  // Without a caption the hand stays on the button until the logo stands, or leaves earlier where the way to its resting place takes longer than is left.
  const leaveButton = line ? textFrom : Math.max(click + PRESS + 0.12, Math.min(beats.holdFrom + 0.15, LOOP_SECONDS - SEAM - 0.05 - go(target, rest)))
  const homeAt = Math.min(LOOP_SECONDS - SEAM, leaveButton + go(target, rest))
  // In the lead-in the pointer goes over to where the first stroke begins; nobody sees the select tool's arrow.
  // It is there when the pen goes down, not sooner: a wide logo's first stroke is a long way from where the hand rests.
  const landAt = drawFrom - 0.04
  const approach = Math.max(SEAM, landAt - go(home, first))

  const plan: Plan = {
    reset: beats.reset,
    clear,
    drawFrom,
    penTo,
    toolClick,
    select,
    brushAt: (s) => (s >= brushFrom && s < select ? boxOf(brushA, brushTo(s)) : null),
    arrive,
    click,
    result,
    holdFrom: beats.holdFrom,
    leaveSketch: line ? Math.min(result, lineAt) : result,
    leaveButton,
    textFrom,
    typing,
    strokes,
    first,
    pointer(s) {
      if (s < approach) return home
      if (s < drawFrom) return glide(home, first, span(s, approach, landAt))
      // The pen lifts, the hand goes to the select tool and clicks it, then to the corner where the brush starts.
      if (tool && s < toolClick + TOOL_CLICK) return sweep(last, tool, span(s, penTo + LIFT, toolClick))
      const from = tool ?? last
      if (s < brushFrom) return sweep(from, brushA, span(s, tool ? toolClick + TOOL_CLICK : penTo + LIFT, brushFrom))
      if (s < select) return brushTo(s)
      if (s < select + SET_OUT) return brushB
      if (s < leaveButton) return sweep(brushB, target, span(s, select + SET_OUT, arrive))
      if (line && off) return s < lineAt + 0.1 ? glide(target, line, span(s, textFrom, lineAt)) : glide(line, off, span(s, lineAt + 0.1, lineAt + 0.35), 0)
      return glide(target, rest, span(s, leaveButton, homeAt))
    },
  }
  if (cached.size >= 8) cached.delete(cached.keys().next().value!)
  cached.set(key, plan)
  return plan
}

const boxOf = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })

/** Where the pointer waits while the logo stands: below it, outside its clear space, as the pen of Sketch does. */
function restOf(frame: Frame, layout: Centred): Pt {
  const { safe } = frame
  const { logo, bottom } = layout
  const cross = 16
  const clear = clearSpace(logo) + cross
  const inPicture = (p: Pt) => p.x >= safe.x + cross && p.x <= safe.x + safe.w - cross && p.y >= safe.y + cross && p.y <= safe.y + safe.h - cross
  const places: Pt[] = [
    { x: frame.width / 2 + logo.w * 0.12, y: bottom + clear + 6 },
    { x: logo.x + logo.w + clear + 6, y: logo.y + logo.h * 0.7 },
    { x: logo.x - clear - 6, y: logo.y + logo.h * 0.7 },
    { x: frame.width / 2 + logo.w * 0.12, y: logo.y - clear - 6 },
  ]
  const rest = places.find(inPicture) ?? { x: Math.min(logo.x + logo.w + cross, safe.x + safe.w - cross), y: safe.y + safe.h - cross }
  return { x: Math.round(rest.x), y: Math.round(rest.y) }
}

// ─────────────────────────── The rough sketch ───────────────────────────

const roughs = new WeakMap<FittedLogo, FittedLogo>()

/** A number in 0 – 1 that depends on nothing but `i`. */
const noise = (i: number) => {
  const v = Math.sin((i + 1) * 12.9898) * 43758.5453
  return v - Math.floor(v)
}

/**
 * The logo's contours as a hand would get them at the first go: each one a
 * little off its place and swaying around its line, by about 2 % of the
 * logo's height. The sway is a sum of two waves that close with the loop,
 * with phases that depend on the contour's number alone, so the same logo
 * gives the same sketch in every frame and every loop.
 */
function roughOf(fitted: FittedLogo): FittedLogo {
  const known = roughs.get(fitted)
  if (known) return known
  const sway = Math.min(4.5, Math.max(1.6, fitted.height * 0.02))
  const rough: FittedLogo = {
    ...fitted,
    contours: fitted.contours.map((contour, i) => {
      const n = contour.points.length
      const slow = Math.max(2, Math.round(contour.length / 120))
      const quick = slow * 2 + 1
      const phase = [0, 1, 2, 3].map((j) => noise(i * 7 + j) * Math.PI * 2)
      const shift = { x: (noise(i * 7 + 4) - 0.5) * sway * 1.4, y: (noise(i * 7 + 5) - 0.5) * sway * 1.4 }
      const points = contour.points.map((p, k) => {
        const u = (k / n) * Math.PI * 2
        return {
          x: p.x + shift.x + sway * (0.7 * Math.sin(slow * u + phase[0]) + 0.3 * Math.sin(quick * u + phase[1])),
          y: p.y + shift.y + sway * (0.7 * Math.sin(slow * u + phase[2]) + 0.3 * Math.sin(quick * u + phase[3])),
        }
      })
      return { ...contour, points }
    }),
  }
  roughs.set(fitted, rough)
  return rough
}

// ─────────────────────────── The button ───────────────────────────

type ButtonState = 'off' | 'on' | 'hover' | 'pressed' | 'busy'

const buttons = new WeakMap<Editor, { el: HTMLElement; label: HTMLElement; spinner: SVGElement; shown: string }>()

/** Top right, inside the picture's safe zone, as far from its edges as tldraw's own panels are from the editor's. */
function buttonBox(frame: Frame): Box {
  // Centred just above tldraw's toolbar, where tldraw's own Make Real demo had its button; without a toolbar on the
  // safe zone's bottom edge.
  const bottom = frame.toolbar ? frame.toolbar.y - BUTTON.edge : frame.height - Math.max(frame.inset.bottom, 0) - BUTTON.edge
  return { x: Math.round(frame.width / 2 - BUTTON.w / 2), y: Math.round(bottom - BUTTON.h), w: BUTTON.w, h: BUTTON.h }
}

/** The frame the logo, the caption and the resting cursors are laid out in: the safe area above the button. */
function besideButton(frame: Frame): Frame {
  const button = buttonBox(frame)
  const bottom = Math.min(frame.safe.y + frame.safe.h, button.y - 16)
  return { ...frame, safe: { ...frame.safe, h: Math.max(1, bottom - frame.safe.y) } }
}

/**
 * The button as it looks in `state`. It lives in tldraw's interface layer,
 * so it is in the picture the same way the toolbar is (and in the fallback
 * capture, which rasters that layer); where the video shows no interface it
 * hangs in the editor's container. Its spinner is tldraw's `DefaultSpinner`,
 * turned by the video's clock instead of the wall clock.
 *
 * @param busyFor Seconds since the button became busy.
 */
function showButton(editor: Editor, box: Box, state: ButtonState, busyFor: number) {
  const container = editor.getContainer()
  const host = container.querySelector<HTMLElement>('.tlui-layout') ?? container
  let button = buttons.get(editor)
  if (!button || button.el.parentElement !== host) {
    button?.el.remove()
    const el = document.createElement('div')
    el.dataset.scene = 'make-real'
    el.style.cssText =
      'position:absolute;display:flex;align-items:center;justify-content:center;box-sizing:border-box;' +
      'border-radius:var(--tl-radius-3);font-size:13px;font-weight:600;letter-spacing:0;white-space:nowrap;z-index:300;'
    const label = document.createElement('span')
    label.textContent = BUTTON.label
    const spinner = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    spinner.setAttribute('width', '16')
    spinner.setAttribute('height', '16')
    spinner.setAttribute('viewBox', '0 0 16 16')
    spinner.style.cssText = 'position:absolute;left:50%;top:50%;margin:-8px 0 0 -8px;'
    spinner.innerHTML =
      '<g stroke-width="2" fill="none" fill-rule="evenodd"><circle stroke-opacity="0.25" cx="8" cy="8" r="7" stroke="currentColor"/><path stroke-linecap="round" d="M15 8c0-4.5-4.5-7-7-7" stroke="currentColor"/></g>'
    el.append(label, spinner)
    host.append(el)
    button = { el, label, spinner, shown: '' }
    buttons.set(editor, button)
  }
  // tldraw's spinner turns once a second.
  const turn = state === 'busy' ? Math.round((busyFor * 360) % 360) : 0
  const shown = [box.x, box.y, state, turn].join()
  if (button.shown === shown) return
  button.shown = shown
  const { el, label, spinner } = button
  el.style.left = `${box.x}px`
  el.style.top = `${box.y}px`
  el.style.width = `${box.w}px`
  el.style.height = `${box.h}px`
  const off = state === 'off'
  // Hovered and pressed as the app's own main buttons: tldraw's hover and press tints over its blue (`.ca-solid`).
  const tint = state === 'hover' ? 'var(--tl-color-muted-2)' : state === 'pressed' ? 'var(--tl-color-muted-1)' : 'transparent'
  el.style.background = off ? 'var(--tl-color-muted-2)' : `linear-gradient(${tint}, ${tint}), var(--tl-color-selected)`
  el.style.color = off ? 'var(--tl-color-text-3)' : 'var(--tl-color-selected-contrast)'
  label.style.opacity = state === 'busy' ? '0' : '1'
  spinner.style.display = state === 'busy' ? '' : 'none'
  spinner.style.transform = `rotate(${turn}deg)`
}
