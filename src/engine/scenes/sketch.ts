import { createShapeId, type Editor, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { FPS, LOOP_SECONDS } from '../../lib/types'
import { captionClick, captionShapes, planTyping, typedBy, typingTime } from '../caption'
import { fitLogo } from '../fit'
import { getFrame, logoSize, offReserved, type Frame } from '../frame'
import { clearSpace, glide, lerpPt, resolveFade, span, SPEED, TEMPO, travelTime } from '../motion'
import {
  drawProps,
  logoImageShape,
  orderKey,
  setCamera,
  setCollaborators,
  setCursor,
  setNextStyles,
  setPointer,
  setScribbles,
  setShapes,
  setTool,
  showUndone,
  writeFrame,
} from '../store'
import { countRoundSteps, drawsWhole, PEN_LIMIT, planStrokes, roundSteps, STROKE_WIDTH, type Stroke } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'

/**
 * Sketch: on an empty tldraw canvas the draw tool traces the logo contour by
 * contour in the logo's own colours, closed shapes take tldraw's pattern fill,
 * the sketch resolves into the real logo (an image shape) and holds. Then the
 * round is undone: the image gives way to the sketch again, and the strokes
 * come off one by one, last drawn first, the way they do under a held Cmd+Z.
 * On the empty canvas the next round begins.
 *
 * The loop is the scene's own idea run backwards: draw forward, undo back. It
 * is tldraw's history that takes the round back, see `showUndone`. Nothing
 * moves fast and nothing is cut by the edge of the picture; the changes are
 * whole strokes, which read on a phone.
 *
 * Everything on screen is tldraw: draw shapes, an image shape, the tool and
 * style state, the draw tool's cursor and the history. The one thing tldraw
 * would not do by itself is the 0.4 s in which the sketch resolves into the
 * image. The scene only decides what the store holds at loop position t.
 */

/**
 * Seconds of the video, by speed setting. Second 0 is the poster frame: the
 * finished logo. `reset` is the first undo, `holdFrom` the second the logo
 * stands finished again; between the two the round is taken back and drawn
 * anew, which is most of the loop. The logo so stands for 2.0 to 2.6 s in
 * one run across the loop's seam, the lead-in before the reset included:
 * long enough to read it, short enough that a feed does not show a still.
 *
 * A calm video gives the logo the longest look and a lively one the
 * shortest. The pen has about the same time for the strokes in all three,
 * and what tells them apart is how it uses it, see `TEMPO`.
 */
const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number }> = {
  calm: { reset: 1.2, holdFrom: 6.6 },
  normal: { reset: 1, holdFrom: 6.7 },
  lively: { reset: 0.85, holdFrom: 6.85 },
}

/**
 * The rewind, in frames of the video. The first undo brings the sketch back
 * and stands for as long as a held key waits before it repeats. Then the key
 * repeats: a stroke every second frame, every frame for a logo of more than
 * nine contours, and several per frame once that would take longer than
 * `window`.
 */
const REWIND = { wait: 5, window: 18 }
/** The rewind of a logo with more to draw than the pen has time for: a shorter wait, and the strokes off within 8 frames. */
const RUSHED = { wait: 3, window: 8 }

/** The first stroke starts 0.18 s after the canvas is empty, and half a second to a second after the first undo. */
const DRAW_FROM = { gap: 0.18, earliest: 0.5, latest: 0.95, rushedGap: 0.1, rushed: 0.35 }
/**
 * The pen sets out for the first stroke while the strokes come off: 0.4 s
 * after the first undo, or earlier where the way is long, in the lead-in if
 * it has to. Around the loop's seam it rests.
 */
const APPROACH = { latest: 0.4 }
/** The shortest the finished logo stands, across the loop's seam: long enough to read it, as in every scene. */
const SHORTEST_HOLD = 2
/** The sketch becomes the real logo. */
const RESOLVE = 0.4
/** Nothing moves this close to the loop's seam, so the last frame and the first are one picture. */
const SEAM = 0.1

const CAPTION_ID = createShapeId('caption')
const strokeId = (index: number) => createShapeId(`sketch-${index}`)

export const sketch: Scene = {
  id: 'sketch',
  name: 'Sketch',
  // The scene's clock is the video's: it starts on the finished logo, and the round is taken back from `BEATS.reset` on.
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const layout = composition(getFrame(editor), logo, settings)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const count = fitted.contours.length
    // What the rewind takes back, one undo each: the strokes and the fills of the shapes with counters.
    const caption = layout.caption ? settings.caption.trim() : ''
    // The caption is one more step of the round: the text, typed in one go, is one undo.
    const steps = countRoundSteps(fitted) + (caption ? 1 : 0)
    let beats = beatsOf(steps, settings.speed, caption)
    const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })
    // How fast this hand moves the pen when it is not drawing.
    const limit = SPEED.cursor * TEMPO[settings.speed].haste

    // ── The pen's way: rest → first point → strokes → rest. While the logo stands, the pen stands beside it. ──
    // The way in is timed for the first contour, then for the one the plan starts with, where that is further: a plan
    // may leave the first contour out or start with a counter.
    const first = count ? toPage(fitted.contours[0].points[0]) : layout.rest
    const waiting = layout.rest
    const setsOut = (to: Pt) => Math.max(SEAM, Math.min(beats.reset + APPROACH.latest, beats.drawFrom - travelTime(waiting, to, undefined, limit)))
    const plan = (pen = PEN_LIMIT) => {
      const draw = (approach: number) => ({ approach, strokes: planStrokes(fitted, settings, { from: beats.drawFrom, to: beats.penTo, approach, limit: pen }) })
      const guess = draw(setsOut(first))
      const start = guess.strokes[0] ? toPage(guess.strokes[0].contour.points[0]) : first
      const approach = setsOut(start)
      return approach < guess.approach ? draw(approach) : guess
    }
    // Every shape is drawn whole, counters included. Where the pen has no time for that, the time is taken first from
    // the pauses (the key repeats faster, the pen sets on sooner), then from the hold, down to its shortest, and only
    // then does the pen go faster, by as little as it takes.
    let { approach: approachFrom, strokes } = plan()
    for (const tighter of [{ rushed: true, shortHold: false }, { rushed: true, shortHold: true }]) {
      if (drawsWhole(strokes)) break
      beats = beatsOf(steps, settings.speed, caption, tighter.rushed, tighter.shortHold)
      ;({ approach: approachFrom, strokes } = plan())
    }
    if (!drawsWhole(strokes)) ({ approach: approachFrom, strokes } = plan(fastestPen(fitted, [beats.drawFrom, beats.penTo, settings.speed, settings.strokeSize, settings.fill], (pen) => drawsWhole(plan(pen).strokes))))
    const last = strokes.length ? toPage(strokes[strokes.length - 1].end) : layout.rest
    // With a caption the pen is done sooner and writes it: the text tool, a click where the line will stand, the keys.
    // It may still be writing while the sketch resolves, and is done, caret and all, before the loop's seam.
    const line = layout.caption && caption ? captionClick(layout.caption) : null
    const click = beats.penTo + (line ? travelTime(last, line, undefined, limit) : 0)
    const typing = line ? planTyping(caption, click, LOOP_SECONDS - SEAM - 0.05 - travelTime(line, layout.rest, undefined, limit)) : null
    // Off the logo as soon as the work is done, and at rest before the loop's seam.
    const free = typing ? typedBy(typing) : beats.penTo
    const from = line ?? last
    const parked = Math.min(LOOP_SECONDS - SEAM, free + travelTime(from, layout.rest, undefined, limit))

    const stroke = (item: Stroke, points: Pt[], done: boolean, opacity: number, style = item.style): TLShapePartial => ({
      id: strokeId(item.index),
      type: 'draw',
      x: layout.logo.x,
      y: layout.logo.y,
      // Counters sit above every outline, islands above every counter.
      index: orderKey(item.contour.depth * count + item.index),
      opacity,
      props: drawProps(points, style, done && item.closed, done),
    })
    const finished = (opacity: number): TLShapePartial[] => [logoImageShape(editor, logo, layout.logo, opacity, orderKey(count * 4))]
    /** The caption as it stands at second `q`; written out for `Infinity`. */
    const written = (q: number): TLShapePartial[] => (layout.caption && caption ? captionShapes(CAPTION_ID, caption, layout.caption, 'black', q === Infinity ? null : typing, q, orderKey(count * 4 + 1)) : [])

    const rewinding = s >= beats.reset && s < beats.drawFrom
    const shapes: TLShapePartial[] = []
    // The style panel follows the stroke in progress and keeps the last one's style until the pen sets out again.
    let active = strokes[strokes.length - 1]
    let pen: Pt | null = null

    if (s >= approachFrom && s < beats.penTo) {
      for (const item of strokes) {
        if (s >= item.travelFrom) active = item
        if (s >= item.travelFrom && s < item.drawTo) {
          if (s >= item.drawFrom) pen = toPage(item.penAt(s))
          else if (item.from) pen = lerpPt(toPage(item.from), toPage(item.contour.points[0]), item.way(s))
          else pen = glide(waiting, toPage(item.contour.points[0]), span(s, item.travelFrom, item.drawFrom))
        }
      }
    }

    if (!rewinding) {
      // ── Sketch: one real draw shape per contour, grown by progress, until it has resolved into the logo ──
      const fade = resolveFade(span(s, beats.drawTo, beats.holdFrom))
      const held = s < beats.reset || s >= beats.holdFrom
      if (!held && s >= beats.drawFrom) {
        for (const item of strokes) {
          // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
          if (s < item.drawFrom || fade.sketch < 0.01) continue
          const done = s >= item.drawTo
          shapes.push(stroke(item, item.drawn(s), done, fade.sketch, item.styleAt(s)))
        }
      }
      // ── The real logo, from the resolve until the round is undone ──
      const logoOpacity = held ? 1 : fade.logo
      if ((held || s >= beats.drawTo) && logoOpacity >= 0.01) shapes.push(...finished(logoOpacity))
      // ── The caption: standing while the logo stands, written anew once the pen is done ──
      shapes.push(...written(s < beats.reset ? Infinity : s))
    }

    // ── Pointer: at rest beside the logo, to the first point, along the strokes, back to rest ──
    // The strokes' times are summed up, so the last one may end a rounding error before `drawTo`.
    const penUp = strokes.length ? Math.min(beats.penTo, strokes[strokes.length - 1].drawTo) : beats.penTo
    const writing = !!typing && s >= beats.penTo && s < free
    let pointer: Pt
    if (pen) pointer = pen
    else if (line && s >= penUp && s < free) pointer = glide(last, line, span(s, beats.penTo, click))
    else if (s >= penUp && s < parked) pointer = glide(from, layout.rest, span(s, free, parked))
    // The rest runs across the loop's seam: the lead-in is the end of it.
    else pointer = layout.rest

    if (rewinding) {
      // The asset is not part of the round: it was on the page before the first stroke.
      writeFrame(editor, () => void finished(1))
      // What tldraw's history holds after the round: a stopping point and a shape for every stroke, with its fill,
      // then the step that made the sketch the logo.
      const entries = roundSteps(strokes).map((step) => () => {
        editor.createShapes(step.strokes.map((item) => stroke(item, item.contour.points, true, 1)))
      })
      // The caption is written before the sketch resolves: one step, as tldraw keeps a text that was typed in one go.
      if (caption) entries.push(() => editor.createShapes(written(Infinity)))
      entries.push(() => {
        editor.deleteShapes(strokes.map((item) => strokeId(item.index)))
        editor.createShapes(finished(1))
      })
      showUndone(editor, [strokes, layout, settings.caption], entries, undosAt(s, steps, beats.reset, beats.rewind))
    }

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      if (!rewinding) setShapes(editor, shapes)
      editor.setErasingShapes([])
      // The toolbar shows what the hand holds: the text tool while the caption is written, the pen otherwise.
      setTool(editor, writing ? 'text' : 'draw')
      setCursor(editor, 'cross')
      if (active) setNextStyles(editor, active.style)
      setScribbles(editor, [])
      setPointer(editor, pointer)
    })
    // Sketch is one person's canvas.
    setCollaborators(editor, [])
  },
}

const pens = new WeakMap<object, Map<string, number>>()
/** The fastest a pen may draw: under the 60 px per frame of a 1080p export that nothing may pass, with air for the hand's peak. */
const PEN_MOST = SPEED.cap * 0.97

/**
 * The slowest pen, at or above `PEN_LIMIT`, at which `whole` holds: found once
 * per logo and window, in steps of 5 CSS px a second, so the plan is the same
 * from one frame to the next. Never faster than `PEN_MOST`: a logo of very many
 * parts that is not whole even then is drawn as the planner reduces it, with
 * its smallest shapes left to the real logo, and the pen stays under the cap.
 */
function fastestPen(fitted: object, key: unknown[], whole: (limit: number) => boolean): number {
  let known = pens.get(fitted)
  if (!known) pens.set(fitted, (known = new Map()))
  const id = JSON.stringify(key)
  const hit = known.get(id)
  if (hit) return hit
  let lo = PEN_LIMIT
  let hi = PEN_MOST
  if (!whole(hi)) {
    known.set(id, PEN_MOST)
    return PEN_MOST
  }
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2
    if (whole(mid)) hi = mid
    else lo = mid
  }
  const limit = Math.min(PEN_MOST, Math.ceil(hi / 5) * 5)
  known.set(id, limit)
  return limit
}

/** The frame of the video second `s` falls into. */
const frameOf = (s: number) => Math.floor(s * FPS + 1e-6)

/** How the key repeats for `count` strokes: a stroke every `every` frames, `each` of them at a time. */
function repeatOf(count: number, rewind = REWIND) {
  return { every: count <= rewind.window / 2 ? 2 : 1, each: Math.max(1, Math.ceil(count / rewind.window)) }
}

/** How many steps of the round are undone at second `s` of the rewind: the resolve first, then the strokes, last drawn first. */
function undosAt(s: number, count: number, reset: number, rewind = REWIND): number {
  const sinceRepeat = frameOf(s) - (frameOf(reset) + rewind.wait)
  if (sinceRepeat < 0) return 1
  const { every, each } = repeatOf(count, rewind)
  return 1 + Math.min(count, (Math.floor(sinceRepeat / every) + 1) * each)
}

interface Beats {
  /** The first undo. */
  reset: number
  drawFrom: number
  /** The last stroke is done. Without a caption that is when the sketch starts to resolve. */
  penTo: number
  /** The sketch starts to resolve into the logo. */
  drawTo: number
  /** The logo stands finished and still from here until `reset`, across the loop's seam. */
  holdFrom: number
  /** How the held key takes the round back. */
  rewind: typeof REWIND
}

/** With a caption the pen gives up to this much of its time to writing it; what the caption needs beyond that, it gets while the sketch resolves and after. */
const WRITING = 0.9

function beatsOf(count: number, speed: Settings['speed'], caption = '', rushed = false, shortHold = false): Beats {
  const { reset } = BEATS[speed]
  // The hold runs across the loop's seam, from `holdFrom` to `reset`. Short of time it is cut to its shortest.
  const holdFrom = shortHold ? Math.max(BEATS[speed].holdFrom, LOOP_SECONDS - (SHORTEST_HOLD - reset)) : BEATS[speed].holdFrom
  const rewind = rushed ? RUSHED : REWIND
  const { every, each } = repeatOf(count, rewind)
  // The frame the last stroke comes off in.
  const emptyAt = (frameOf(reset) + rewind.wait + (Math.ceil(count / each) - 1) * every) / FPS
  // A logo of few contours is undone sooner, and the time that saves goes to the pen, not to the hold.
  const earliest = rushed ? DRAW_FROM.rushed : DRAW_FROM.earliest
  const drawFrom = Math.min(reset + DRAW_FROM.latest, Math.max(reset + earliest, emptyAt + (rushed ? DRAW_FROM.rushedGap : DRAW_FROM.gap)))
  const drawTo = holdFrom - RESOLVE
  return { reset, drawFrom, penTo: caption ? drawTo - Math.min(WRITING, typingTime(caption)) : drawTo, drawTo, holdFrom, rewind }
}

interface Composition {
  logo: { x: number; y: number; w: number; h: number }
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** Where the pointer waits while nothing is drawn: outside the logo's clear space. */
  rest: Pt
  /** Whether the resting pointer may stand at `p`. */
  allowed: (p: Pt) => boolean
}

const compositions = new WeakMap<Frame, Map<string, Composition>>()

/** Where things sit in a frame. Sized by area, fitted into what tldraw's UI leaves free, never cropped. */
function composition(frame: Frame, logo: PreparedLogo, settings: Settings): Composition {
  // One object per frame, logo and setting: the recorded round is told apart by it.
  const key = [logo.src.length, logo.width, logo.height, settings.logoScale, settings.caption].join('|')
  let known = compositions.get(frame)
  if (!known) compositions.set(frame, (known = new Map()))
  const hit = known.get(key)
  if (hit) return hit

  const { safe } = frame
  const text = settings.caption.trim()
  const captionSize = frame.width < 700 ? 's' : 'm'
  const captionHeight = text ? (captionSize === 's' ? 24 : 32) : 0
  const gap = text ? 20 : 0

  const { w, h } = logoSize(frame, logo, settings.logoScale, captionHeight + gap)

  const x = Math.round(frame.width / 2 - w / 2)
  const y = Math.round(safe.y + (safe.h - h - gap - captionHeight) / 2)
  const captionWidth = Math.min(frame.width - 48, 560)
  const bottom = y + h + gap + captionHeight

  // The draw tool's cross reaches 16 px from its centre. It rests clear of the logo by the logo's clear space.
  const cross = 16
  const clear = clearSpace({ h }) + cross
  const inPicture = (p: Pt) => p.x >= safe.x + cross && p.x <= safe.x + safe.w - cross && p.y >= safe.y + cross && p.y <= safe.y + safe.h - cross
  const offLogo = (p: Pt) => p.x < x - clear || p.x > x + w + clear || p.y < y - clear || p.y > bottom + clear
  const allowed = (p: Pt) => inPicture(p) && offLogo(p) && offReserved(frame, { x: p.x - cross, y: p.y - cross, w: 2 * cross, h: 2 * cross })
  // Below the middle of the logo first: half way between where a round ends and where the next begins.
  const middle = y + (bottom - y) / 2
  const places: Pt[] = [
    { x: frame.width / 2 + w * 0.12, y: bottom + clear + 6 },
    { x: x + w + clear + 6, y: middle + h * 0.2 },
    { x: x - clear - 6, y: middle + h * 0.2 },
    { x: frame.width / 2 + w * 0.12, y: y - clear - 6 },
  ]
  const rest =
    places.find(allowed) ??
    // No free place at this size: as far below the logo as the picture goes.
    { x: Math.min(x + w + cross, safe.x + safe.w - cross), y: safe.y + safe.h - cross }

  const made: Composition = {
    logo: { x, y, w, h },
    caption: text ? { x: Math.round(frame.width / 2 - captionWidth / 2), y: Math.round(y + h + gap), w: captionWidth, size: captionSize } : null,
    rest: { x: Math.round(rest.x), y: Math.round(rest.y) },
    allowed,
  }
  if (known.size >= 8) known.delete(known.keys().next().value!)
  known.set(key, made)
  return made
}
