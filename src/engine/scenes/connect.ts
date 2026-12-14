import { AssetRecordType, createShapeId, toRichText, type Editor, type SnapIndicator, type TLArrowBinding, type TLAssetId, type TLScribble, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import tldrawLogoSvg from '../assets/tldraw-logo.svg?raw'
import { captionClick, captionShapes, planTyping, typedBy, typingTime, type CaptionBox, type Typing } from '../caption'
import { getFrame, logoSize, type Frame } from '../frame'
import { along, distance, hand, moveTime, PEAK, SPEED, span, steady, TEMPO, travelTime, type Leg } from '../motion'
import { eraserScribble, logoImageShape, orderKey, setCamera, setCollaborators, setPointer, setScribbles, setShapes, setTool, UNNAMED, writeFrame, type Collaborator } from '../store'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { captionRoom, cornerShares, lockupRests, rushOf, TEAM_COLORS, type Box, type RestWish } from './placing'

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
 *    centre with the customer's logo, and tldraw's red snap line shows it
 *    until he lets go.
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
/** Room for the arrow between the logos: side by side its label lies on it, one above the other it crosses it. */
const LANE = { across: 250, down: 132 }
/**
 * Where tldraw ends a bound arrow: 10 px off the shape (`BOUND_ARROW_OFFSET`), plus half the arrow's stroke (size m,
 * 3.5 times 2 px). The arrow keeps the same gap to the customer's logo's outline at its start.
 */
const GAP = 10 + 3.5
/** How far Peter pulls tldraw's logo out of line, side by side (down) and one above the other (sideways). */
const NUDGE = { beside: { x: 14, y: 30 }, upright: { x: 48, y: 10 } }
/** tldraw snaps a dragged shape within this many screen px of a line (`SnapManager.getSnapThreshold`, 8 / zoom). */
export const SNAP = 8
/** A selection stands this long before Delete, so it is seen. */
const SELECT_HOLD = 0.3
/** The arrow tool makes an arrow once the pointer has moved this far from where it went down. */
export const MIN_DRAG = 12

export const MARK_ID = createShapeId('connect-mark')
export const ARROW_ID = createShapeId('connect-arrow')
export const CAPTION_ID = createShapeId('caption')
export const TEAM = ['connect-1', 'connect-2', 'connect-3']

/** tldraw's logo in ink, and in white for the dark canvas. */
const markSvg = tldrawLogoSvg.slice(tldrawLogoSvg.indexOf('<svg'))
const MARK_SRC = {
  light: `data:image/svg+xml;base64,${btoa(markSvg)}`,
  dark: `data:image/svg+xml;base64,${btoa(markSvg.replaceAll('fill="black"', 'fill="white"'))}`,
}
const MARK_ASSET = { light: 'asset:tldraw-logo' as TLAssetId, dark: 'asset:tldraw-logo-dark' as TLAssetId }

/** One tick of tldraw's scribble manager, and how many of them the eraser's trail keeps. */
const TICK = 1 / 60
const TRAIL = 8

export const connect: Scene = {
  id: 'connect',
  name: 'Connect',
  posterT: 0,
  showsTldraw: true,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const frame = getFrame(editor)
    const caption = settings.caption.trim()
    const layout = layoutOf(frame, logo, settings)
    const names = TEAM.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
    const plan = planOf(frame, layout, logo, names, settings.speed, caption)
    const theme = settings.theme === 'dark' ? 'dark' : 'light'

    // ── Shapes ──
    const shapes: TLShapePartial[] = [markShape(editor, plan.markAt(s), theme), logoImageShape(editor, logo, layout.logo, 1, orderKey(2))]
    const arrow = plan.arrow(s)
    if (arrow) shapes.push(arrowShape(plan.start, arrow.tip, arrow.label))
    // The caption stands until Lu deletes it, and is typed anew by Steve.
    if (layout.caption && caption) shapes.push(...captionShapes(CAPTION_ID, caption, layout.caption, 'black', plan.captionGone !== null && s >= plan.captionGone ? plan.typing : null, s, orderKey(4)))

    // ── People ──
    const people: Collaborator[] = TEAM.map((id, who) => ({
      id,
      name: names[who],
      color: TEAM_COLORS[who],
      cursor: settings.showCursors ? plan.cursor(who, s) : null,
      selectedShapeIds: plan.selected(who, s),
      scribbles: who === 0 ? plan.scribbles(s) : [],
    }))

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      // A binding that goes takes its arrow's end along; so they go first, and the shapes are written over what that leaves.
      setBindings(editor, arrow?.bound ?? false, false)
      setShapes(editor, shapes)
      setBindings(editor, arrow?.bound ?? false, true)
      // The viewer watches: select tool, nothing selected, nothing in hand. The arrow under the eraser is dimmed as tldraw
      // dims it for the one who erases (see the Canvas scene).
      setTool(editor, 'select')
      editor.setErasingShapes(plan.erasing(s) ? [ARROW_ID] : [])
      setScribbles(editor, [])
      setPointer(editor, { x: 0, y: 0 })
    })
    editor.snaps.setIndicators(plan.snapLine(s))
    setCollaborators(editor, people)
  },
}

// ─────────────────────────── Layout ───────────────────────────

export interface Layout {
  logo: Box
  /** tldraw's logo, in line with the customer's. */
  mark: Box
  caption: CaptionBox | null
  /** The customer's logo above tldraw's, not beside it. */
  upright: boolean
  /** Lower edge of everything. */
  bottom: number
}

/**
 * The two logos and the arrow in one row, or one above the other: whichever
 * leaves the customer's logo larger. It is as large as in the other scenes
 * where the frame has the room, and smaller where tldraw's logo needs it.
 */
export function layoutOf(frame: Frame, logo: PreparedLogo, settings: Settings): Layout {
  const { safe } = frame
  const room = captionRoom(frame, settings)
  const below = room.gap + room.height
  const wish = logoSize(frame, logo, settings.logoScale, below)
  // tldraw's logo is sized to the customer's as it would be shown at full size, so the two keep their balance.
  const markH = Math.round(Math.min(MARK_HEIGHT.max, Math.max(MARK_HEIGHT.min, Math.sqrt((MARK_HEIGHT.share * wish.w * wish.h) / MARK_RATIO))))
  const markW = Math.round(markH * MARK_RATIO)
  const beside = Math.min(1, (safe.w - LANE.across - markW) / wish.w, (safe.h - below) / wish.h)
  const above = Math.min(1, safe.w / wish.w, (safe.h - below - LANE.down - markH) / wish.h)
  const upright = above > beside || (above === beside && frame.height > frame.width)
  const k = Math.max(0.1, upright ? above : beside)
  const w = Math.round(wish.w * k)
  const h = Math.round(wish.h * k)
  const middle = Math.round(frame.width / 2)
  const captionWidth = Math.min(frame.width - 48, 560)

  if (upright) {
    const top = Math.round(safe.y + (safe.h - below - h - LANE.down - markH) / 2)
    const mark = { x: Math.round(middle - markW / 2), y: top + h + LANE.down, w: markW, h: markH }
    return {
      logo: { x: Math.round(middle - w / 2), y: top, w, h },
      mark,
      caption: room.height ? { x: Math.round(middle - captionWidth / 2), y: Math.round(mark.y + mark.h + room.gap), w: captionWidth, size: room.size } : null,
      upright,
      bottom: mark.y + mark.h + below,
    }
  }
  const tall = Math.max(h, markH)
  const centre = Math.round(safe.y + (safe.h - below - tall) / 2 + tall / 2)
  const left = Math.round(middle - (w + LANE.across + markW) / 2)
  return {
    logo: { x: left, y: Math.round(centre - h / 2), w, h },
    mark: { x: left + w + LANE.across, y: Math.round(centre - markH / 2), w: markW, h: markH },
    // Side by side the caption belongs to the whole lockup, logo, arrow and tldraw's logo: centred under
    // it, below the taller of the two logos, and no wider than the safe zone.
    caption: room.height ? { x: Math.round(middle - Math.min(captionWidth, safe.w) / 2), y: Math.round(centre + tall / 2 + room.gap), w: Math.min(captionWidth, safe.w), size: room.size } : null,
    upright,
    bottom: centre + tall / 2 + below,
  }
}

export const middleOf = (box: Box): Pt => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
/** Where the label "builds with" lies, about: on the arrow's middle, in tldraw's hand-drawn font at size m. */
export const labelBox = (mid: Pt): Box => ({ x: mid.x - 66, y: mid.y - 18, w: 132, h: 36 })
export const between = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })
export const toward = (a: Pt, b: Pt, d: number): Pt => {
  const l = distance(a, b) || 1
  return { x: a.x + ((b.x - a.x) * d) / l, y: a.y + ((b.y - a.y) * d) / l }
}
const shifted = (box: Box, by: Pt): Box => ({ ...box, x: box.x + by.x, y: box.y + by.y })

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
  const clear = (p: Pt) => points.every((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 >= GAP * GAP)
  // From outside the box inwards, a pixel at a time, to the last point that is still clear of the outline.
  let d = far
  while (d > 0 && clear(toward(from, target, d - 1))) d -= 1
  return toward(from, target, Math.min(d, distance(from, target) - 40))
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

// ─────────────────────────── Who does what, when ───────────────────────────

interface Plan {
  /** Where the arrow starts, on the canvas off the customer's logo. */
  start: Pt
  /** Where tldraw's logo is. */
  markAt(s: number): Box
  /** The second Lu deletes the caption, and how Steve types it again; null without a caption. */
  captionGone: number | null
  typing: Typing | null
  /** tldraw's snap line while tldraw's logo is held in line. */
  snapLine(s: number): SnapIndicator[]
  arrow(s: number): { tip: Pt; label: string; bound: boolean } | null
  /** The arrow is under the eraser. */
  erasing(s: number): boolean
  /** 0 Steve, 1 Lu, 2 Peter. */
  cursor(who: number, s: number): Pt
  selected(who: number, s: number): TLShapeId[]
  /** The eraser's trail, Steve's. */
  scribbles(s: number): TLScribble[]
}

const plans = new Map<string, Plan>()

function planOf(frame: Frame, layout: Layout, logo: PreparedLogo, names: string[], speed: Settings['speed'], caption: string): Plan {
  const key = JSON.stringify([frame.width, frame.height, frame.safe, layout, logo.src.length, logo.trace.width, logo.trace.contours.length, names, speed, caption])
  const known = plans.get(key)
  if (known) return known
  if (plans.size > 40) plans.clear()
  // With the pauses at their shortest first; what is left before the hold is then spread over them.
  const planFor = (wishes: RestWish[]) => {
    const tight = schedule(frame, layout, logo, names, speed, caption, 0, wishes)
    // Everybody is home before the loop starts again: the pauses never push the last way home past it.
    const slack = Math.min(BEATS[speed].holdFrom - 0.1 - tight.done, LOOP_SECONDS - 0.1 - tight.home)
    // Pauses come before the pull and the alignment and the label at half weight, before the arrow at full: 2.5 in all.
    const relaxed = slack > 0.04 ? schedule(frame, layout, logo, names, speed, caption, Math.min(1, slack / 2.5), wishes) : tight
    return relaxed.rush <= Math.max(1, tight.rush) ? relaxed : tight
  }
  // Where everybody rests: in their corners first, else the first way of sharing the corners out in which every way
  // keeps under the cursor's limit and everybody is home before the loop starts again, else on the edge of the
  // lockup's air nearest their work, else as close to it as the clear space allows. Where none is in time, the one
  // that rushes least.
  let plan = planFor(REST_CORNERS[0])
  for (const wishes of [...REST_CORNERS.slice(1), NEAR_WORK, CLOSE]) {
    if (plan.rush <= 1) break
    const other = planFor(wishes)
    if (other.rush < plan.rush) plan = other
  }
  plans.set(key, plan)
  return plan
}

/** Steve, who erases and aligns, top right; Lu, who deletes the caption and draws, top left; Peter, who nudges and labels, bottom right. */
const REST_CORNERS = cornerShares(['top-right', 'top-left', 'bottom-right'])
/** Rests on the edge of the lockup's air nearest each one's work (`nearWork`). */
const NEAR_WORK: RestWish[] = ['near-work', 'near-work', 'near-work']
/** The same, as close as the logo's clear space allows: for a loop with no time for the longer ways. */
const CLOSE: RestWish[] = ['close', 'close', 'close']

function schedule(frame: Frame, layout: Layout, logo: PreparedLogo, names: string[], speed: Settings['speed'], text: string, pause: number, wishes: RestWish[]): Plan & { done: number; rush: number; home: number } {
  const beats = BEATS[speed]
  const limit = SPEED.cursor * TEMPO[speed].haste
  const go = (a: Pt, b: Pt) => travelTime(a, b, 0.3, limit)
  const { mark, upright } = layout
  const home = middleOf(mark)
  const L = layout.logo
  const start = startOf(logo, L, home)
  const end = boundEnd(start, mark)
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  const nudge = upright ? NUDGE.upright : NUDGE.beside
  const away = shifted(mark, nudge)
  const line = layout.caption && text ? captionClick(layout.caption) : null

  // ── Where everybody waits: around the whole lockup, with air to all of it (`lockupRests`) ──
  const parts = [L, mark, away, between(start, end), labelBox(mid)]
  if (layout.caption) parts.push({ x: layout.caption.x, y: layout.caption.y, w: layout.caption.w, h: 34 })
  // Near the work: where each one's last job ends, so the way home is short. Steve types the caption last, or
  // aligns tldraw's logo; Lu ends the arrow at tldraw's logo; Peter types the label.
  const nearWork: Pt[] = [line ? { x: line.x + 16, y: line.y + 26 } : middleOf(mark), toward(end, home, 18), { x: mid.x, y: mid.y }]
  const rests = lockupRests(frame, names, wishes.map((wish, who) => (wish === 'near-work' || wish === 'close' ? nearWork[who] : wish)), parts, L, [], wishes.includes('close'))

  // ── 1. Steve erases the arrow: a scrub along it, from its start to its end ──
  const across = { x: -(end.y - start.y), y: end.x - start.x }
  const acrossLength = Math.hypot(across.x, across.y) || 1
  const wobble = (q: number) => Math.sin(q * Math.PI * 3) * 7
  const scrub = (q: number): Pt => {
    const p = { x: start.x + (end.x - start.x) * (0.08 + 0.86 * q), y: start.y + (end.y - start.y) * (0.08 + 0.86 * q) }
    return { x: p.x + (across.x / acrossLength) * wobble(q), y: p.y + (across.y / acrossLength) * wobble(q) }
  }
  const eraseFrom = beats.reset + go(rests[0], scrub(0)) + 0.05
  const eraseTo = eraseFrom + moveTime(distance(start, end) * 1.15, 0.6, limit * 0.8, PEAK.steady)
  const scrubAt = (s: number) => scrub(steady(span(s, eraseFrom, eraseTo)))

  // ── 2. Lu clicks the caption, as the eraser lifts, and deletes it ──
  const captionPick = line ? Math.max(beats.reset + 0.1 + go(rests[1], line), eraseTo - 0.15) : null
  const captionGone = captionPick !== null ? captionPick + SELECT_HOLD : null

  // ── 3. Peter pulls tldraw's logo out of line ──
  // He holds it a little below its middle: an image is hit anywhere in its bounds.
  const grip = { x: mark.w * 0.5, y: mark.h * 0.58 }
  const held = (box: Box): Pt => ({ x: box.x + grip.x, y: box.y + grip.y })
  const pullFrom = Math.max(eraseTo + 0.1 + pause * 0.5, (captionGone ?? 0) + 0.1, beats.reset + go(rests[2], held(mark)) + 0.15)
  const pullTo = pullFrom + moveTime(distance(held(mark), held(away)), 0.45, limit, PEAK.hand)

  // ── 4. Steve drags it back; near the line it snaps into it ──
  // Steve waits beside where Peter leaves it, off his hand, and takes it once Peter has let go.
  const besideAway = upright ? { x: held(away).x + 70, y: held(away).y + 30 } : { x: held(away).x + 40, y: held(away).y + 40 }
  const steveBeside = Math.max(eraseTo + 0.2 + go(scrub(1), besideAway), pullTo + 0.3)
  const alignFrom = Math.max(pullTo + 0.2 + pause * 0.5, steveBeside + 0.1 + go(besideAway, held(away)) + 0.08)
  const alignTo = alignFrom + moveTime(distance(held(away), held(mark)), 0.5, limit, PEAK.hand)
  const pull: Leg = { from: pullFrom, to: pullTo, a: held(mark), b: held(away), bow: 0 }
  const align: Leg = { from: alignFrom, to: alignTo, a: held(away), b: held(mark), bow: 0 }
  // Off the line by this much across it: down side by side, sideways one above the other.
  const offLine = (box: Box) => (upright ? box.x - mark.x : box.y - mark.y)
  const dragged = (leg: Leg, s: number, snaps: boolean): Box => {
    const at = along([leg], s)
    const box = { ...mark, x: Math.round(at.x - grip.x), y: Math.round(at.y - grip.y) }
    if (!snaps || Math.abs(offLine(box)) > SNAP) return box
    return upright ? { ...box, x: mark.x } : { ...box, y: mark.y }
  }
  const snappedAt = (s: number) => s >= alignFrom && s < alignTo + 0.05 && Math.abs(offLine(dragged(align, Math.min(s, alignTo), false))) <= SNAP

  // ── 5. Lu draws the arrow, straight, from off the logo to tldraw's ──
  // The hand slows to rest where tldraw will draw the bound end, binds it there, and goes on a little into tldraw's logo:
  // the end stays where it is.
  const into = toward(end, home, 18)
  const drawFrom = alignTo + 0.2 + pause
  const bindAt = drawFrom + moveTime(distance(start, end), 0.6, limit, PEAK.hand)
  const drawTo = bindAt + 0.12
  const pointerAt = (s: number): Pt => (s < bindAt ? toward(start, end, distance(start, end) * hand(span(s, drawFrom, bindAt))) : toward(end, into, 18 * span(s, bindAt, drawTo)))

  // ── 6. Peter double-clicks the arrow and types its label ──
  const onLabel = { x: mid.x + (upright ? 6 : 0), y: mid.y + (upright ? 0 : 5) }
  const labelClick = Math.max(drawTo + 0.2 + pause * 0.5, pullTo + go(held(away), onLabel) + 0.1)
  const labelFrom = labelClick + 0.15
  const labelTo = labelFrom + [...LABEL].length / RATE
  const labelDone = labelTo + 0.25

  // ── 7. Steve types the caption: once the arrow is drawn, or as much sooner as a long one needs ──
  const latest = beats.holdFrom - 0.1
  const free = alignTo + 0.25
  const typeClick = line ? Math.max(free + go(held(mark), line), Math.min(drawTo + 0.1, latest - typingTime(text))) : 0
  const typing = line ? planTyping(text, typeClick, latest) : null
  // Off the line, so the arrow and its name tag do not stand on what is being written.
  const off = line && { x: line.x + 16, y: line.y + 26 }

  // ── Ways. Between two jobs a hand drifts over to the next one rather than stand. ──
  const towards = (a: Pt, b: Pt, free: number, due: number): Leg => {
    const need = go(a, b)
    return { from: Math.max(free, due - Math.max(need, Math.min(1.2, due - free))), to: due, a, b }
  }
  // Peter waits for the label beside the arrow's middle.
  const besideLabel = upright ? { x: onLabel.x + 60, y: onLabel.y - 10 } : { x: onLabel.x - 10, y: onLabel.y + 42 }
  const steve: Leg[] = [
    towards(rests[0], scrub(0), beats.reset, eraseFrom - 0.05),
    { from: eraseFrom, to: eraseTo, a: scrub(0), b: scrub(1), pace: (q) => q, bow: 0 },
    towards(scrub(1), besideAway, eraseTo + 0.2, steveBeside),
    towards(besideAway, held(away), steveBeside + 0.1, alignFrom - 0.08),
    align,
  ]
  if (line && off && typing) {
    const leave = typedBy(typing) + 0.2
    steve.push(
      towards(held(mark), line, free, typing.click),
      { from: typing.click + 0.1, to: typing.click + 0.1 + go(line, off), a: line, b: off, bow: 0 },
      { from: leave, to: leave + go(off, rests[0]), a: off, b: rests[0] },
    )
  } else steve.push({ from: free, to: free + go(held(mark), rests[0]), a: held(mark), b: rests[0] })
  const lu: Leg[] = []
  if (line && captionPick !== null && captionGone !== null) {
    lu.push(towards(rests[1], line, beats.reset + 0.1, captionPick), towards(line, start, captionGone + 0.15, drawFrom - 0.08))
  } else lu.push(towards(rests[1], start, beats.reset + 0.3, drawFrom - 0.08))
  lu.push({ from: drawFrom, to: drawTo, a: start, b: into, bow: 0 }, { from: drawTo + 0.25, to: drawTo + 0.25 + go(into, rests[1]), a: into, b: rests[1] })
  const peter: Leg[] = [
    towards(rests[2], held(mark), beats.reset + 0.1, pullFrom - 0.08),
    pull,
    towards(held(away), besideLabel, pullTo + 0.2, pullTo + 0.2 + go(held(away), besideLabel)),
    towards(besideLabel, onLabel, pullTo + 0.3 + go(held(away), besideLabel), labelClick - 0.05),
    { from: labelDone + 0.05, to: labelDone + 0.05 + go(onLabel, rests[2]), a: onLabel, b: rests[2] },
  ]
  const ways = [steve, lu, peter]

  return {
    done: Math.max(labelTo, typing ? typedBy(typing) - 0.1 : 0),
    rush: rushOf(ways, limit),
    home: Math.max(...ways.map((legs) => legs[legs.length - 1].to)),
    start,
    markAt(s) {
      if (s >= pullFrom && s < alignFrom) return s < pullTo ? dragged(pull, s, false) : away
      if (s >= alignFrom && s < alignTo) return dragged(align, s, true)
      return mark
    },
    captionGone,
    typing,
    snapLine(s) {
      if (!snappedAt(s)) return []
      // tldraw draws the line through the two centres that line up, with a cross at each.
      const at = dragged(align, Math.min(s, alignTo - 1e-6), true)
      return [{ id: 'connect-snap', type: 'points', points: [middleOf(L), middleOf(at)] }]
    },
    arrow(s) {
      if (s < eraseTo) return { tip: end, label: LABEL, bound: true }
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
    erasing(s) {
      return s >= eraseFrom && s < eraseTo
    },
    // Lu's pointer follows the drag exactly, not an eased leg.
    cursor: (who, s) => (who === 1 && s >= drawFrom && s < drawTo ? pointerAt(s) : along(ways[who], s)),
    selected(who, s) {
      if (who === 0) return s >= alignFrom - 0.05 && s < alignTo + 0.2 ? [MARK_ID] : []
      // The caption from Lu's click to Delete; a new arrow once the pointer is up.
      if (who === 1) return captionPick !== null && captionGone !== null && s >= captionPick && s < captionGone ? [CAPTION_ID] : s >= drawTo && s < drawTo + 0.25 ? [ARROW_ID] : []
      if (s >= pullFrom - 0.05 && s < pullTo + 0.2) return [MARK_ID]
      return s >= labelClick && s < labelDone ? [ARROW_ID] : []
    },
    scribbles(s) {
      // The trail keeps the last ticks of the pointer, and runs out after pointer up.
      const gone = s >= eraseTo ? Math.floor((s - eraseTo) / TICK) + 1 : 0
      if (s < eraseFrom || gone >= TRAIL) return []
      const last = Math.min(s, eraseTo)
      const trail: Pt[] = []
      for (let j = TRAIL - gone; j >= 0; j--) if (last - j * TICK >= eraseFrom) trail.push(scrubAt(last - j * TICK))
      return trail.length > 1 ? [eraserScribble('connect-eraser', trail)] : []
    },
  }
}
