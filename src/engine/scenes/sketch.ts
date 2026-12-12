import { createShapeId, type Editor, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { FPS, LOOP_SECONDS } from '../../lib/types'
import { fitLogo } from '../fit'
import { getFrame, logoSize, type Frame } from '../frame'
import { clearSpace, glide, hand, lerpPt, partialLoop, planRest, pointOnLoop, resolveFade, restAt, restEnd, span, travelTime, type Rest } from '../motion'
import {
  captionShape,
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
import { planStrokes, STROKE_WIDTH, type Stroke } from '../strokes'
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

/** Seconds of the video. Second 0 is the poster frame: the finished logo, 1.5 s before the round is taken back. */
const RESET = 1.5

/**
 * The rewind, in frames of the video. The first undo brings the sketch back
 * and stands for as long as a held key waits before it repeats. Then the key
 * repeats: a stroke every second frame, every frame for a logo of more than
 * nine contours, and several per frame once that would take longer than
 * `window`.
 */
const REWIND = { wait: 5, window: 18 }

/** The first stroke starts 0.18 s after the canvas is empty, within these bounds. */
const DRAW_FROM = { gap: 0.18, earliest: 2, latest: 2.45 }
/** The pen sets out for the first stroke at 1.9 s, or earlier where the way is long. Never before its hop in the lead-in is over. */
const APPROACH = { latest: 1.9, earliest: 1.1 }

/**
 * When the last stroke is done. A slower hand leaves less time to look at
 * the result; calm is as slow as the rule allows that the logo stands for
 * 60 % of the loop. A logo of few contours is undone sooner, and the time
 * that saves goes to the pen, which then draws slower, not to the hold.
 */
const DRAW_TO: Record<Settings['speed'], number> = { calm: 4.3, normal: 4.2, lively: 3.85 }
/** The sketch becomes the real logo. */
const RESOLVE = 0.4

/** While the logo holds, the resting pen hops every 1.4 s. The last hop is the one of the lead-in, half a second into the video. */
const HOP = { every: 1.4, last: 0.5, after: 0.9 }

const CAPTION_ID = createShapeId('caption')
const strokeId = (index: number) => createShapeId(`sketch-${index}`)

export const sketch: Scene = {
  id: 'sketch',
  name: 'Sketch',
  // The scene's clock is the video's: it starts on the finished logo, and the round is taken back from `RESET` on.
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const layout = composition(getFrame(editor), logo, settings)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const count = fitted.contours.length
    const beats = beatsOf(count, settings.speed)
    const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })

    // ── The pen's way: rest → first point → strokes → rest, with a hop now and then while the logo holds ──
    const first = count ? toPage(fitted.contours[0].points[0]) : layout.rest
    const last = count ? toPage(fitted.contours[count - 1].points[0]) : layout.rest
    const parked = beats.drawTo + travelTime(last, layout.rest)
    const rest = restOf(layout, parked)
    const waiting = restEnd(rest)
    const approachFrom = Math.max(APPROACH.earliest, Math.min(APPROACH.latest, beats.drawFrom - travelTime(waiting, first)))
    const strokes = planStrokes(fitted, settings, { from: beats.drawFrom, to: beats.drawTo, approach: approachFrom })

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
    const finished = (opacity: number): TLShapePartial[] => {
      const shapes = [logoImageShape(editor, logo, layout.logo, opacity, orderKey(count * 4))]
      if (layout.caption) {
        shapes.push(captionShape(CAPTION_ID, settings.caption.trim(), layout.caption, { color: 'black', size: layout.caption.size }, opacity, orderKey(count * 4 + 1)))
      }
      return shapes
    }

    const rewinding = s >= RESET && s < beats.drawFrom
    const shapes: TLShapePartial[] = []
    // The style panel follows the stroke in progress and keeps the last one's style until the pen sets out again.
    let active = strokes[count - 1]
    let pen: Pt | null = null

    if (s >= approachFrom && s < beats.drawTo) {
      for (const item of strokes) {
        if (s >= item.travelFrom) active = item
        if (s >= item.travelFrom && s < item.drawTo) {
          if (s >= item.drawFrom) pen = toPage(pointOnLoop(item.contour.points, item.progress(s)))
          else if (item.from) pen = lerpPt(toPage(item.from), toPage(item.contour.points[0]), hand(span(s, item.travelFrom, item.drawFrom)))
          else pen = glide(waiting, first, span(s, item.travelFrom, item.drawFrom))
        }
      }
    }

    if (!rewinding) {
      // ── Sketch: one real draw shape per contour, grown by progress, until it has resolved into the logo ──
      const fade = resolveFade(span(s, beats.drawTo, beats.holdFrom))
      const held = s < RESET || s >= beats.holdFrom
      if (!held && s >= beats.drawFrom) {
        for (const item of strokes) {
          // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
          if (s < item.drawFrom || fade.sketch < 0.01) continue
          const done = s >= item.drawTo
          shapes.push(stroke(item, done ? item.contour.points : partialLoop(item.contour.points, item.progress(s)), done, fade.sketch))
        }
      }
      // ── The real logo, from the resolve until the round is undone ──
      const logoOpacity = held ? 1 : fade.logo
      if ((held || s >= beats.drawTo) && logoOpacity >= 0.01) shapes.push(...finished(logoOpacity))
    }

    // ── Pointer: at rest with a hop now and then, to the first point, along the strokes, back to rest ──
    // The strokes' times are summed up, so the last one may end a rounding error before `drawTo`.
    const penUp = count ? Math.min(beats.drawTo, strokes[count - 1].drawTo) : beats.drawTo
    let pointer: Pt
    if (pen) pointer = pen
    else if (s >= penUp && s < parked) pointer = glide(last, layout.rest, span(s, beats.drawTo, parked))
    // The rest runs across the loop's seam: the lead-in is its last second and a half.
    else pointer = restAt(rest, s < penUp ? s + LOOP_SECONDS : s)

    if (rewinding) {
      // The asset is not part of the round: it was on the page before the first stroke.
      writeFrame(editor, () => void finished(1))
      // What tldraw's history holds after the round: a stopping point and a shape for every stroke, then the step that made the sketch the logo.
      const entries = strokes.map((item) => () => void editor.createShapes([stroke(item, item.contour.points, true, 1)]))
      entries.push(() => {
        editor.deleteShapes(strokes.map((item) => strokeId(item.index)))
        editor.createShapes(finished(1))
      })
      showUndone(editor, [strokes, layout, settings.caption], entries, undosAt(s, count))
    }

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      if (!rewinding) setShapes(editor, shapes)
      editor.setErasingShapes([])
      setTool(editor, 'draw')
      setCursor(editor, 'cross')
      if (active) setNextStyles(editor, active.style)
      setScribbles(editor, [])
      setPointer(editor, pointer)
    })
    // Sketch is one person's canvas.
    setCollaborators(editor, [])
  },
}

/** The frame of the video second `s` falls into. */
const frameOf = (s: number) => Math.floor(s * FPS + 1e-6)

/** How the key repeats for `count` strokes: a stroke every `every` frames, `each` of them at a time. */
function repeatOf(count: number) {
  return { every: count <= REWIND.window / 2 ? 2 : 1, each: Math.max(1, Math.ceil(count / REWIND.window)) }
}

/** How many steps of the round are undone at second `s` of the rewind: the resolve first, then the strokes, last drawn first. */
function undosAt(s: number, count: number): number {
  const sinceRepeat = frameOf(s) - (frameOf(RESET) + REWIND.wait)
  if (sinceRepeat < 0) return 1
  const { every, each } = repeatOf(count)
  return 1 + Math.min(count, (Math.floor(sinceRepeat / every) + 1) * each)
}

interface Beats {
  drawFrom: number
  drawTo: number
  /** The logo stands finished and still from here until `RESET`, across the loop's seam. */
  holdFrom: number
}

function beatsOf(count: number, speed: Settings['speed']): Beats {
  const { every, each } = repeatOf(count)
  // The frame the last stroke comes off in.
  const emptyAt = (frameOf(RESET) + REWIND.wait + (Math.ceil(count / each) - 1) * every) / FPS
  const drawFrom = Math.min(DRAW_FROM.latest, Math.max(DRAW_FROM.earliest, emptyAt + DRAW_FROM.gap))
  const drawTo = DRAW_TO[speed]
  return { drawFrom, drawTo, holdFrom: drawTo + RESOLVE }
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
  const allowed = (p: Pt) => inPicture(p) && offLogo(p)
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

const rests = new WeakMap<Composition, Map<number, Rest>>()

/** The pen's rest from second `parked` on, with its hops: every 1.4 s, the last one in the lead-in. */
function restOf(layout: Composition, parked: number): Rest {
  let known = rests.get(layout)
  if (!known) rests.set(layout, (known = new Map()))
  let rest = known.get(parked)
  if (!rest) {
    const times: number[] = []
    for (let at = LOOP_SECONDS + HOP.last; at >= parked + HOP.after; at -= HOP.every) times.unshift(at)
    rest = planRest(layout.rest, 0, times, layout.allowed)
    if (known.size >= 6) known.delete(known.keys().next().value!)
    known.set(parked, rest)
  }
  return rest
}
