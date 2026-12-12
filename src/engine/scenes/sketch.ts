import { createShapeId, type Editor, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { fitLogo } from '../fit'
import { getFrame, logoSize, type Frame } from '../frame'
import { driftBetween, easeInOut, lerpPt, partialLoop, pointOnLoop, span } from '../motion'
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
  writeFrame,
} from '../store'
import { planStrokes, STROKE_WIDTH } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'

/**
 * Sketch: on an empty tldraw canvas the draw tool traces the logo contour by
 * contour in the logo's own colours, closed shapes take tldraw's pattern fill,
 * the sketch resolves into the real logo (an image shape) and holds. Then the
 * hand tool takes the canvas and flicks it on to an empty stretch, where the
 * next round begins.
 *
 * The logo is never destroyed: it stays where it was drawn and leaves the
 * picture with the canvas. The loop closes on the empty canvas, which looks
 * the same before and after the pan.
 *
 * Everything on screen is tldraw: draw shapes, an image shape, the tool and
 * style state, the hand's cursor and the camera it moves. The scene only
 * decides what the store holds at loop position t.
 */

/** Beats as loop positions. The logo stands finished and still from `holdFrom` to `grabFrom`; only the resting pointer drifts. */
interface Beats {
  drawFrom: number
  drawTo: number
  holdFrom: number
  /** The toolbar switches to the hand and the pointer leaves its resting place. */
  handFrom: number
  /** Pointer down: the hand closes and the canvas starts to move with it. */
  grabFrom: number
  /** Pointer up at full speed. The canvas glides on by itself, as tldraw's does after a flick. */
  releaseAt: number
  /** The canvas has come to rest on an empty stretch. */
  panTo: number
  /** Back on the draw tool, ready for the next round. */
  drawToolFrom: number
}

const PAN: Pick<Beats, 'handFrom' | 'grabFrom' | 'releaseAt' | 'panTo' | 'drawToolFrom'> = {
  handFrom: 0.9,
  grabFrom: 0.915,
  // Half way through an eased move is where it is fastest.
  releaseAt: 0.95,
  panTo: 0.985,
  drawToolFrom: 0.992,
}

/** A slower hand leaves less time to look at the result. */
const BEATS: Record<Settings['speed'], Beats> = {
  calm: { drawFrom: 0.03, drawTo: 0.29, holdFrom: 0.34, ...PAN },
  normal: { drawFrom: 0.03, drawTo: 0.25, holdFrom: 0.3, ...PAN },
  lively: { drawFrom: 0.03, drawTo: 0.2, holdFrom: 0.245, ...PAN },
}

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
    // The pen comes from its resting place inside the first stroke's own time.
    const strokes = planStrokes(fitted, settings, { from: beats.drawFrom, to: beats.drawTo, approach: 'slot' })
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

    // ── The real logo, from the resolve until the pan has carried it out of the picture ──
    const logoOpacity = t < beats.panTo ? easeInOut(span(resolve, 0, 0.7)) : 0
    if (logoOpacity >= 0.01) {
      shapes.push(logoImageShape(editor, logo, layout.logo, logoOpacity, orderKey(count * 4)))
      if (layout.caption) {
        shapes.push(
          captionShape(CAPTION_ID, settings.caption.trim(), layout.caption, { color: 'black', size: layout.caption.size }, logoOpacity, orderKey(count * 4 + 1)),
        )
      }
    }

    // ── The pan: the canvas moves one stretch to the left; at the loop's seam the empty canvas is back at the start ──
    const travel = t < beats.grabFrom ? 0 : layout.pan * easeInOut(span(t, beats.grabFrom, beats.panTo))
    const grabbing = t >= beats.grabFrom && t < beats.releaseAt
    // While it holds the canvas, the hand moves exactly as far as the canvas does.
    const released = layout.pan * easeInOut(span(beats.releaseAt, beats.grabFrom, beats.panTo))
    const handAt = (moved: number) => ({ x: layout.grab.x - moved, y: layout.grab.y })

    // ── Pointer, on screen: rest → strokes → rest → grab → flick → rest ──
    let pointer = layout.rest
    if (pen) pointer = pen
    else if (t >= beats.drawTo && t < beats.handFrom) {
      const last = strokes[count - 1]
      pointer = lerpPt(toPage(last.contour.points[0]), layout.rest, easeInOut(span(t, beats.drawTo, beats.drawTo + 0.05)))
      // While the logo holds, the resting hand drifts a little. The logo itself does not move.
      const sway = driftBetween(t, 0, Math.max(beats.holdFrom, beats.drawTo + 0.05), beats.handFrom)
      pointer = { x: pointer.x + sway.x, y: pointer.y + sway.y }
    } else if (t >= beats.handFrom && t < beats.grabFrom) {
      pointer = lerpPt(layout.rest, layout.grab, easeInOut(span(t, beats.handFrom, beats.grabFrom)))
    } else if (grabbing) {
      pointer = handAt(travel)
    } else if (t >= beats.releaseAt) {
      pointer = lerpPt(handAt(released), layout.rest, easeInOut(span(t, beats.releaseAt, beats.panTo)))
    }

    const usesHand = t >= beats.handFrom && t < beats.drawToolFrom
    // The style panel follows the stroke in progress; after the round it is back on the first one.
    const styleOf = t >= beats.drawToolFrom ? strokes[0] : active

    writeFrame(editor, () => {
      setCamera(editor, { x: travel, y: 0 })
      setShapes(editor, shapes)
      editor.setErasingShapes([])
      setTool(editor, usesHand ? 'hand' : 'draw')
      setCursor(editor, grabbing ? 'grabbing' : usesHand ? 'grab' : 'cross')
      if (!usesHand) setNextStyles(editor, styleOf.style)
      setScribbles(editor, [])
      // The pointer record is in page coordinates, which the camera has moved under the screen.
      setPointer(editor, { x: pointer.x + travel, y: pointer.y })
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
  /** Where the hand takes hold of the canvas. */
  grab: Pt
  /** How far the canvas moves to the left: until logo and caption have left the picture. */
  pan: number
}

/** Where things sit in a frame. Sized by area, fitted into what tldraw's UI leaves free, never cropped. */
function composition(frame: Frame, logo: PreparedLogo, settings: Settings): Composition {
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
  const rest = {
    x: Math.min(frame.width / 2 + w / 2 + 28, safe.x + safe.w - 8),
    y: Math.min(bottom + 36, safe.y + safe.h - 8),
  }

  // Whole pixels, so the canvas rests as crisp after the pan as before it.
  const content = text ? Math.max(w, captionWidth) : w
  const pan = Math.round(frame.width / 2 + content / 2 + 48)
  // The hand takes hold beside its resting place and lets go half a pan further left, still in the picture.
  const grab = { x: Math.min(rest.x + 36, safe.x + safe.w - 8), y: rest.y - 18 }

  return {
    logo: { x, y, w, h },
    caption: text ? { x: Math.round(frame.width / 2 - captionWidth / 2), y: Math.round(y + h + gap), w: captionWidth, size: captionSize } : null,
    rest,
    grab,
    pan,
  }
}
