import { AssetRecordType, toRichText, createShapeId, type Editor, type TLArrowBinding, type TLAssetId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import tldrawLogoSvg from '../assets/tldraw-logo.svg?raw'
import { type CaptionBox } from '../caption'
import { logoSize, type Frame } from '../frame'
import { distance } from '../motion'
import { orderKey } from '../store'
import type { Pt } from '../trace'
import { captionRoom, type Box } from './placing'

/**
 * Connect: an arrow from the customer's logo to tldraw's logo, with "builds
 * with" written on it. The announcement as a diagram, made the way a diagram
 * is made in tldraw, by three people at once.
 *
 * The customer's logo stands still through the whole loop: it is what the
 * rest is put in line with. Everything else is taken apart and made again:
 *
 * 1. Steve takes the eraser to the arrow. tldraw dims it while the trail is
 *    on it and removes it on pointer up; its label goes with it.
 * 2. Lu clicks the caption and deletes it (Delete, a key).
 * 3. Peter drags tldraw's logo a little out of line.
 * 4. Steve drags it back. Close to the line it snaps into it, centre to
 *    centre with the customer's logo (no snap line: tldraw shows those only
 *    for your own drag, not a collaborator's).
 * 5. Lu draws the arrow with the arrow tool, from just off the customer's
 *    logo to tldraw's, straight, as the logos are in line. Its end binds to
 *    tldraw's logo.
 * 6. Peter double-clicks the arrow and types its label. Steve takes the text
 *    tool (T, a key), clicks where the caption stood and types it again; he
 *    starts once the arrow is drawn, or sooner where a long caption needs the
 *    time to be done before the hold.
 *
 * The arrow's start is not bound: it is drawn from the canvas just off the
 * logo, as the arrow tool does when the drag starts outside a shape. So the
 * gap between the arrow and the logo is measured to the logo's outline, not
 * to its bounding box, and is the same for every logo. The end is bound, and
 * the pointer binds it at the very point at which tldraw then draws it, so the
 * arrow's end never jumps. tldraw's logo moves only while the arrow is gone,
 * so no bound arrow ever bends.
 */

/**
 * Seconds of the video, by speed setting. Second 0 is the poster frame: the
 * finished diagram. `reset` is the second the first cursor sets off,
 * `holdFrom` the second by which the label is written, so the diagram stands
 * for 2.6, 2.3 and 2.0 s across the loop's seam.
 */
export const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number }> = {
  calm: { reset: 1.2, holdFrom: 6.6 },
  normal: { reset: 1, holdFrom: 6.7 },
  lively: { reset: 0.85, holdFrom: 6.85 },
}
export const LABEL = 'builds with'
/** Keys per second on the arrow's label. */
export const RATE = 11
/** tldraw's logo is this many times as wide as it is high (6530 by 1601). */
const MARK_RATIO = 6530 / 1601
/** Its height, in CSS px of the stage: about a third of the customer's logo's area, within these bounds. */
const MARK_HEIGHT = { share: 0.3, min: 30, max: 44 }
/**
 * The lane between the two logos, top to bottom: the gap off the customer's logo (`GAP`), a short arrow, "builds
 * with" set as text below its tip, and tldraw's logo. The spaces around the label are even to the eye: the hand-drawn
 * font's box has a little air above its letters, so the gap above it is the smaller one.
 */
const DOWN = { arrow: 56, toLabel: 8, label: 34, toMark: 14 }
/** The label's width: wide enough for "builds with" in tldraw's hand-drawn font at size m, centred in it. */
const LABEL_W = 200
/**
 * Where tldraw ends a bound arrow: 10 px off the shape (`BOUND_ARROW_OFFSET`), plus half the arrow's stroke (size m,
 * 3.5 times 2 px). The arrow keeps the same gap to the customer's logo's outline at its start.
 */
const GAP = 10 + 3.5
const LANE = { down: GAP + DOWN.arrow + DOWN.toLabel + DOWN.label + DOWN.toMark }
/** tldraw snaps a dragged shape within this many screen px of a line (`SnapManager.getSnapThreshold`, 8 / zoom). */
export const SNAP = 8
/** The arrow tool makes an arrow once the pointer has moved this far from where it went down. */
export const MIN_DRAG = 12

export const MARK_ID = createShapeId('connect-mark')
export const ARROW_ID = createShapeId('connect-arrow')
export const LABEL_ID = createShapeId('connect-label')
export const CAPTION_ID = createShapeId('caption')
export const TEAM = ['connect-1', 'connect-2', 'connect-3']

/** tldraw's logo in ink, and in white for the dark canvas. */
const markSvg = tldrawLogoSvg.slice(tldrawLogoSvg.indexOf('<svg'))
const MARK_SRC = {
  light: `data:image/svg+xml;base64,${btoa(markSvg)}`,
  dark: `data:image/svg+xml;base64,${btoa(markSvg.replaceAll('fill="black"', 'fill="white"'))}`,
}
const MARK_ASSET = { light: 'asset:tldraw-logo' as TLAssetId, dark: 'asset:tldraw-logo-dark' as TLAssetId }

// ─────────────────────────── Layout ───────────────────────────

export interface Layout {
  logo: Box
  /** tldraw's logo, centred below the customer's. */
  mark: Box
  /** "builds with", centred between the arrow's tip and tldraw's logo. */
  label: Box
  /** Where the arrow ends: above the label, on the lockup's middle. */
  arrowEnd: Pt
  caption: CaptionBox | null
  /** Always true: tldraw's logo sits below the customer's, for every logo and format. */
  upright: boolean
  /** Lower edge of everything. */
  bottom: number
}

/**
 * The customer's logo on top, a short arrow down from it, "builds with" set
 * below the arrow's tip, tldraw's logo below that: one stack, centred in the
 * safe zone, for every logo and format. The customer's logo is as large as in
 * the other scenes where the frame has the room, and smaller where the stack
 * needs it.
 */
export function layoutOf(frame: Frame, logo: PreparedLogo, settings: Settings): Layout {
  const { safe } = frame
  const room = captionRoom(frame, settings)
  const below = room.gap + room.height
  const wish = logoSize(frame, logo, settings.logoScale, below)
  // tldraw's logo is sized to the customer's as it would be shown at full size, so the two keep their balance.
  const markH = Math.round(Math.min(MARK_HEIGHT.max, Math.max(MARK_HEIGHT.min, Math.sqrt((MARK_HEIGHT.share * wish.w * wish.h) / MARK_RATIO))))
  const markW = Math.round(markH * MARK_RATIO)
  const k = Math.max(0.1, Math.min(1, safe.w / wish.w, (safe.h - below - LANE.down - markH) / wish.h))
  const w = Math.round(wish.w * k)
  const h = Math.round(wish.h * k)
  const middle = Math.round(frame.width / 2)
  const captionWidth = Math.min(frame.width - 48, 560)

  const top = Math.round(safe.y + (safe.h - below - h - LANE.down - markH) / 2)
  const labelY = Math.round(top + h + GAP + DOWN.arrow + DOWN.toLabel)
  const mark = { x: Math.round(middle - markW / 2), y: top + h + Math.round(LANE.down), w: markW, h: markH }
  return {
    logo: { x: Math.round(middle - w / 2), y: top, w, h },
    mark,
    label: { x: Math.round(middle - LABEL_W / 2), y: labelY, w: LABEL_W, h: DOWN.label },
    arrowEnd: { x: middle, y: labelY - DOWN.toLabel },
    caption: room.height ? { x: Math.round(middle - captionWidth / 2), y: Math.round(mark.y + mark.h + room.gap), w: captionWidth, size: room.size } : null,
    upright: true,
    bottom: mark.y + mark.h + below,
  }
}

/** "builds with" as text, as tldraw's text tool writes it: hand-drawn font, size m, centred in its box. */
export function labelShape(box: Box, text: string): TLShapePartial {
  return {
    id: LABEL_ID,
    type: 'text',
    x: box.x,
    y: box.y,
    index: orderKey(3),
    props: { color: 'black', size: 'm', font: 'draw', textAlign: 'middle', w: box.w, richText: toRichText(text), scale: 1, autoSize: false },
  } as TLShapePartial
}

export const middleOf = (box: Box): Pt => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
/** Where the label "builds with" lies, about: on the arrow's middle, in tldraw's hand-drawn font at size m. */
export const labelBox = (mid: Pt): Box => ({ x: mid.x - 66, y: mid.y - 18, w: 132, h: 36 })
export const between = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })
export const toward = (a: Pt, b: Pt, d: number): Pt => {
  const l = distance(a, b) || 1
  return { x: a.x + ((b.x - a.x) * d) / l, y: a.y + ((b.y - a.y) * d) / l }
}

/**
 * Where the arrow starts: on the way from the middle of the customer's logo
 * to tldraw's, `GAP` off the logo's outline. The outline is the traced one,
 * so a mark with empty corners or a wordmark that ends low has the arrow as
 * close as a word that fills its box.
 */
export function startOf(logo: PreparedLogo, box: Box, target: Pt): Pt {
  const { trace } = logo
  const k = box.w / trace.width
  const points: Pt[] = []
  for (const contour of trace.contours) {
    if (contour.depth !== 0) continue
    const step = Math.max(1, Math.floor(contour.points.length / 400))
    for (let i = 0; i < contour.points.length; i += step) points.push({ x: box.x + contour.points[i].x * k, y: box.y + contour.points[i].y * k })
  }
  const from = middleOf(box)
  const far = Math.hypot(box.w, box.h) / 2 + GAP + 2
  // Only the outline near the way can be too close to a point on it; a logo of thousands of shapes has a lot elsewhere.
  const end = toward(from, target, far)
  const near = points.filter((q) => segmentDistance(q, from, end) < GAP + 1)
  const clear = (p: Pt) => near.every((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 >= GAP * GAP)
  // From outside the box inwards, a pixel at a time, to the last point that is still clear of the outline.
  let d = far
  while (d > 0 && clear(toward(from, target, d - 1))) d -= 1
  return toward(from, target, Math.min(d, distance(from, target) - 40))
}

function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const k = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0
  return Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k)
}

/**
 * Where tldraw draws the end of an arrow bound to `box`: where the line from
 * `start` to the box's middle meets the box, `GAP` short of it (tldraw's
 * `getStraightArrowInfo` for an image, which has no stroke of its own).
 */
export function boundEnd(start: Pt, box: Box): Pt {
  const c = middleOf(box)
  const dx = c.x - start.x
  const dy = c.y - start.y
  // The line enters the box where the later of its two slab entries is.
  const tx = dx ? (dx > 0 ? box.x - start.x : box.x + box.w - start.x) / dx : -Infinity
  const ty = dy ? (dy > 0 ? box.y - start.y : box.y + box.h - start.y) / dy : -Infinity
  const t = Math.max(tx, ty)
  const edge = { x: start.x + dx * t, y: start.y + dy * t }
  return toward(edge, start, GAP)
}

// ─────────────────────────── Shapes ───────────────────────────

export function markShape(editor: Editor, box: Box, theme: 'light' | 'dark'): TLShapePartial {
  const id = MARK_ASSET[theme]
  if (!editor.getAsset(id)) {
    editor.createAssets([AssetRecordType.create({ id, type: 'image', props: { name: 'tldraw', src: MARK_SRC[theme], w: 6530, h: 1601, mimeType: 'image/svg+xml', isAnimated: false } })])
  }
  return {
    id: MARK_ID,
    type: 'image',
    x: box.x,
    y: box.y,
    index: orderKey(1),
    opacity: 1,
    props: { w: box.w, h: box.h, assetId: id, playing: true, url: '', crop: null, flipX: false, flipY: false, altText: 'tldraw' },
  } as TLShapePartial
}

/**
 * The arrow, from `start` to `tip`. Where its end is bound, tldraw draws it
 * to tldraw's logo itself; `tip` is then the point it draws it to anyway.
 * Above both logos, where tldraw puts an arrow that is bound to them.
 */
export function arrowShape(start: Pt, tip: Pt, label: string): TLShapePartial {
  const x = Math.round(start.x * 10) / 10
  const y = Math.round(start.y * 10) / 10
  return {
    id: ARROW_ID,
    type: 'arrow',
    x,
    y,
    index: orderKey(3),
    props: {
      kind: 'arc',
      color: 'black',
      labelColor: 'black',
      fill: 'none',
      dash: 'draw',
      size: 'm',
      arrowheadStart: 'none',
      arrowheadEnd: 'arrow',
      font: 'draw',
      start: { x: 0, y: 0 },
      end: { x: Math.round((tip.x - x) * 10) / 10, y: Math.round((tip.y - y) * 10) / 10 },
      bend: 0,
      richText: toRichText(label),
      labelPosition: 0.5,
      scale: 1,
      elbowMidPoint: 0.5,
    },
  } as TLShapePartial
}

/**
 * The arrow's end binding, as tldraw's arrow tool makes it: to the middle of
 * tldraw's logo, not to a point on it, so the arrow ends at its edge. `create`
 * false takes it away where it is not wanted, true adds it where it is.
 */
export function setBindings(editor: Editor, bound: boolean, create: boolean) {
  if (!editor.getShape(ARROW_ID)) return
  const have = editor.getBindingsFromShape(ARROW_ID, 'arrow') as TLArrowBinding[]
  if (!create) {
    for (const binding of have) if (!bound || binding.props.terminal !== 'end' || binding.toId !== MARK_ID) editor.deleteBinding(binding)
    return
  }
  if (bound && !have.some((binding) => binding.props.terminal === 'end' && binding.toId === MARK_ID)) {
    editor.createBinding({ type: 'arrow', fromId: ARROW_ID, toId: MARK_ID, props: { terminal: 'end', normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } })
  }
}
