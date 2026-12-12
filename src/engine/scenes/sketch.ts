import { createShapeId, type Editor, type TLDefaultFillStyle, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { fitLogo, type FittedContour, type FittedLogo } from '../fit'
import { getFrame, type Frame } from '../frame'
import { clamp01, easeInOut, lerpPt, partialLoop, pointOnLoop, pointOnPath, span } from '../motion'
import { strokeColor } from '../palette'
import {
  captionShape,
  drawProps,
  eraserScribble,
  logoImageShape,
  LOGO_SHAPE_ID,
  orderKey,
  setCollaborators,
  setNextStyles,
  setPointer,
  setScribbles,
  setShapes,
  setTool,
  writeFrame,
  type StrokeStyle,
} from '../store'
import type { Pt } from '../trace'
import type { Scene } from '../types'

/**
 * Sketch: on an empty tldraw canvas the draw tool traces the logo contour by
 * contour in the logo's own colours, closed shapes take tldraw's pattern fill,
 * the sketch resolves into the real logo (an image shape), holds, and the
 * eraser clears the canvas for the next round.
 *
 * Everything on screen is tldraw: draw shapes, an image shape, the tool and
 * style state, the eraser's scribble and its "erasing" dimming. The scene only
 * decides what the store holds at loop position t.
 */

/** Beats as loop positions. The logo stands finished and still from `holdFrom` to `eraseFrom`. */
interface Beats {
  drawFrom: number
  drawTo: number
  holdFrom: number
  /** The toolbar switches to the eraser and the pointer leaves its resting place. */
  eraserFrom: number
  /** Pointer down on the logo: it dims, as shapes do under tldraw's eraser. */
  eraseFrom: number
  /** Pointer up: the logo is deleted. */
  eraseTo: number
  /** Back on the draw tool, ready for the next round. */
  drawToolFrom: number
}

const ERASE: Pick<Beats, 'eraserFrom' | 'eraseFrom' | 'eraseTo' | 'drawToolFrom'> = {
  eraserFrom: 0.9,
  eraseFrom: 0.94,
  eraseTo: 0.978,
  drawToolFrom: 0.992,
}

/** A slower hand leaves less time to look at the result; the hold never drops below 60 % of the loop. */
const BEATS: Record<Settings['speed'], Beats> = {
  calm: { drawFrom: 0.03, drawTo: 0.29, holdFrom: 0.34, ...ERASE },
  normal: { drawFrom: 0.03, drawTo: 0.25, holdFrom: 0.3, ...ERASE },
  lively: { drawFrom: 0.03, drawTo: 0.2, holdFrom: 0.245, ...ERASE },
}

/** tldraw's stroke widths in CSS pixels (theme stroke width 2 × size factor). */
const STROKE_WIDTH: Record<Settings['strokeSize'], number> = { s: 2, m: 3.5, l: 5, xl: 10 }

/** One tick of tldraw's scribble manager, as a share of the 8 second loop. */
const TICK = 1 / (8 * 60)
/** The eraser's trail keeps this many ticks of pointer positions. */
const TRAIL = 8

const CAPTION_ID = createShapeId('caption')

export const sketch: Scene = {
  id: 'sketch',
  name: 'Sketch',
  posterT: 0.8,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const t = ((tRaw % 1) + 1) % 1
    const beats = BEATS[settings.speed]
    const layout = composition(getFrame(editor), logo, settings)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const strokes = plan(fitted, settings, beats)
    const toPage = (p: Pt) => ({ x: layout.logo.x + p.x, y: layout.logo.y + p.y })

    const shapes: TLShapePartial[] = []
    const count = strokes.length

    // ── Sketch: one real draw shape per contour, grown by progress ──
    const resolve = span(t, beats.drawTo, beats.holdFrom)
    const sketchOpacity = 1 - easeInOut(span(resolve, 0.4, 1))
    let active = strokes[0]
    let pen: Pt | null = null
    for (const stroke of strokes) {
      if (t >= stroke.travelFrom) active = stroke
      if (t >= stroke.travelFrom && t < stroke.drawTo) {
        if (t < stroke.drawFrom) {
          const k = easeInOut(span(t, stroke.travelFrom, stroke.drawFrom))
          pen = lerpPt(stroke.from ? toPage(stroke.from) : layout.rest, toPage(stroke.contour.points[0]), k)
        } else {
          pen = toPage(pointOnLoop(stroke.contour.points, stroke.progress(t)))
        }
      }
      // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
      if (t < stroke.drawFrom || t >= beats.holdFrom || sketchOpacity < 0.01) continue
      const done = t >= stroke.drawTo
      const points = done ? stroke.contour.points : partialLoop(stroke.contour.points, stroke.progress(t))
      shapes.push({
        id: createShapeId(`sketch-${stroke.index}`),
        type: 'draw',
        x: layout.logo.x,
        y: layout.logo.y,
        // Counters sit above every outline, islands above every counter.
        index: orderKey(stroke.contour.depth * count + stroke.index),
        opacity: sketchOpacity,
        props: drawProps(points, stroke.style, done),
      })
    }

    // ── The real logo, from the resolve until the eraser lets go ──
    const logoOpacity = t < beats.eraseTo ? easeInOut(span(resolve, 0, 0.7)) : 0
    if (logoOpacity >= 0.01) {
      shapes.push(logoImageShape(editor, logo, layout.logo, logoOpacity, orderKey(count * 4)))
      if (layout.caption) {
        shapes.push(
          captionShape(CAPTION_ID, settings.caption.trim(), layout.caption, { color: 'black', size: layout.caption.size }, logoOpacity, orderKey(count * 4 + 1)),
        )
      }
    }

    // ── Pointer: rest → strokes → rest → eraser → rest ──
    const eraserAt = (time: number) => pointOnPath(layout.erasePath, easeInOut(span(time, beats.eraseFrom, beats.eraseTo)))
    let pointer = layout.rest
    if (pen) pointer = pen
    else if (t >= beats.drawTo && t < beats.eraserFrom) {
      const last = strokes[count - 1]
      pointer = lerpPt(toPage(last.contour.points[0]), layout.rest, easeInOut(span(t, beats.drawTo, beats.drawTo + 0.05)))
    } else if (t >= beats.eraserFrom && t < beats.eraseFrom) {
      pointer = lerpPt(layout.rest, layout.erasePath[0], easeInOut(span(t, beats.eraserFrom, beats.eraseFrom)))
    } else if (t >= beats.eraseFrom && t < beats.eraseTo) {
      pointer = eraserAt(t)
    } else if (t >= beats.eraseTo) {
      pointer = lerpPt(layout.erasePath[layout.erasePath.length - 1], layout.rest, easeInOut(span(t, beats.eraseTo, 0.998)))
    }

    // ── Eraser: tldraw's own trail, sampled the way its scribble manager ticks ──
    const erasing = t >= beats.eraseFrom && t < beats.eraseTo
    const trail: Pt[] = []
    if (erasing) {
      for (let j = TRAIL; j >= 0; j--) {
        const time = t - j * TICK
        if (time >= beats.eraseFrom) trail.push(eraserAt(time))
      }
    } else if (t >= beats.eraseTo) {
      // After pointer up the trail loses one point per tick.
      const gone = Math.floor((t - beats.eraseTo) / TICK) + 1
      for (let j = TRAIL - gone; j >= 0; j--) trail.push(eraserAt(beats.eraseTo - j * TICK))
    }

    const usesEraser = t >= beats.eraserFrom && t < beats.drawToolFrom
    // The style panel follows the stroke in progress; after the round it is back on the first one.
    const styleOf = t >= beats.drawToolFrom ? strokes[0] : active

    writeFrame(editor, () => {
      setShapes(editor, shapes)
      editor.setErasingShapes(erasing ? shapes.filter((s) => s.id === LOGO_SHAPE_ID || s.id === CAPTION_ID).map((s) => s.id) : [])
      setTool(editor, usesEraser ? 'eraser' : 'draw')
      if (!usesEraser) setNextStyles(editor, styleOf.style)
      setScribbles(editor, trail.length > 1 ? [eraserScribble('eraser', trail)] : [])
      setPointer(editor, pointer)
    })
    // Sketch is one person's canvas.
    setCollaborators(editor, [])
  },
}

interface Composition {
  logo: { x: number; y: number; w: number; h: number }
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** Where the pointer waits while nothing is drawn. */
  rest: Pt
  /** The eraser's zigzag over the logo. */
  erasePath: Pt[]
}

/** Where things sit in a frame. Sized by area, fitted into what tldraw's UI leaves free, never cropped. */
function composition(frame: Frame, logo: PreparedLogo, settings: Settings): Composition {
  const { safe } = frame
  const text = settings.caption.trim()
  const captionSize = frame.width < 700 ? 's' : 'm'
  const captionHeight = text ? (captionSize === 's' ? 24 : 32) : 0
  const gap = text ? 20 : 0

  // By area, so a wordmark and a square mark carry similar weight.
  const aspect = logo.width / logo.height
  const side = 0.42 * Math.min(frame.width, frame.height) * settings.logoScale
  let h = Math.sqrt((side * side) / aspect)
  let w = h * aspect
  const fit = Math.min(1, (safe.w * 0.9) / w, (safe.h * 0.62 - captionHeight - gap) / h)
  w *= fit
  h *= fit

  const x = Math.round(frame.width / 2 - w / 2)
  const y = Math.round(safe.y + (safe.h - h - gap - captionHeight) / 2)
  const captionWidth = Math.min(frame.width - 48, 560)

  const bottom = y + h + gap + captionHeight
  const rest = {
    x: Math.min(frame.width / 2 + w / 2 + 28, safe.x + safe.w - 8),
    y: Math.min(bottom + 36, safe.y + safe.h - 8),
  }

  // A short rub across the middle: one touch is enough for tldraw's eraser to take a shape.
  const cx = frame.width / 2
  const cy = y + h / 2
  const reach = Math.min(w * 0.36, 110)
  const rise = Math.min(h * 0.34, 40)
  const erasePath = [
    { x: cx - reach, y: cy - rise },
    { x: cx + reach * 0.9, y: cy - rise * 0.35 },
    { x: cx - reach * 0.8, y: cy + rise * 0.35 },
    { x: cx + reach, y: cy + rise },
  ]

  return {
    logo: { x, y, w, h },
    caption: text ? { x: Math.round(cx - captionWidth / 2), y: Math.round(y + h + gap), w: captionWidth, size: captionSize } : null,
    rest,
    erasePath,
  }
}

interface Stroke {
  index: number
  contour: FittedContour
  style: StrokeStyle
  /** Where the pen comes from: the start of the stroke before, or null for the resting place. */
  from: Pt | null
  travelFrom: number
  drawFrom: number
  drawTo: number
  /** How much of the contour is drawn at loop position t, 0 – 1. */
  progress(t: number): number
}

const plans = new WeakMap<FittedLogo, Map<string, Stroke[]>>()

/** Give every contour a style and a time slot. Cached: it only depends on the fitted logo and a few settings. */
function plan(fitted: FittedLogo, settings: Settings, beats: Beats): Stroke[] {
  const key = [settings.speed, settings.strokeSize, settings.fill, settings.dash, settings.colorSource, settings.paletteColor].join()
  let cached = plans.get(fitted)
  if (!cached) plans.set(fitted, (cached = new Map()))
  const hit = cached.get(key)
  if (hit) return hit

  const { contours } = fitted
  const fills = contourFills(contours, settings)
  // Time follows the number of points (curves take longer), with a floor so a dot is not a single frame.
  const weights = contours.map((contour) => Math.max(contour.points.length, 48))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const window = beats.drawTo - beats.drawFrom

  let cursor = beats.drawFrom
  const strokes = contours.map((contour, index): Stroke => {
    const duration = (weights[index] / total) * window
    const travelFrom = cursor
    const drawFrom = cursor + duration * 0.2
    const drawTo = cursor + duration
    cursor = drawTo
    return {
      index,
      contour,
      style: { color: strokeColor(settings, contour.color), fill: fills[index], dash: settings.dash, size: settings.strokeSize },
      from: index ? contours[index - 1].points[0] : null,
      travelFrom,
      drawFrom,
      drawTo,
      // Mostly even, with a soft start and stop.
      progress: (t) => {
        const p = clamp01((t - drawFrom) / (drawTo - drawFrom))
        return p * 0.6 + easeInOut(p) * 0.4
      },
    }
  })

  cached.set(key, strokes)
  return strokes
}

/**
 * The fill for every contour. Ink (outlines, islands) takes the chosen fill;
 * a pattern needs room, so thin letterforms stay outlines. A counter inside a
 * filled shape takes tldraw's `semi` fill, which paints the canvas colour and
 * so cuts the hole back out, the way one would do it by hand.
 */
function contourFills(contours: FittedContour[], settings: Settings): TLDefaultFillStyle[] {
  const strokeWidth = STROKE_WIDTH[settings.strokeSize]
  const fills: TLDefaultFillStyle[] = contours.map(() => 'none')
  contours.forEach((contour, i) => {
    if (contour.depth % 2 === 1) return
    if (settings.fill !== 'pattern') {
      fills[i] = settings.fill
      return
    }
    const holes = contours.filter((other) => other.parent === i)
    const ink = contour.area - holes.reduce((sum, hole) => sum + hole.area, 0)
    const edge = contour.length + holes.reduce((sum, hole) => sum + hole.length, 0)
    // Mean thickness of the ink; the stroke itself covers half its width on each edge.
    const thickness = (2 * ink) / edge
    fills[i] = thickness - strokeWidth >= 6 ? 'pattern' : 'none'
  })
  contours.forEach((contour, i) => {
    if (contour.depth % 2 === 1 && contour.parent >= 0 && fills[contour.parent] !== 'none') fills[i] = 'semi'
  })
  return fills
}
