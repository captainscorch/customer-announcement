import { createShapeId, toRichText, type Editor, type TLArrowBinding, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { captionClick, captionShapes, planTyping, typedBy, type CaptionBox, type Typing } from '../caption'
import { getFrame, logoSize, type Frame } from '../frame'
import { along, clearSpace, distance, entering, leaving, moveTime, PEAK, SPEED, steady, TEMPO, travelTime, type Leg } from '../motion'
import { cursorReach } from '../nametag'
import { LOGO_SHAPE_ID, logoImageShape, orderKey, setCamera, setCollaborators, setPointer, setScribbles, setShapes, setTool, UNNAMED, writeFrame, type Collaborator } from '../store'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { captionRoom, customerColor, logoAir, restingPlace, TEAM_COLORS, type Box } from './placing'

/**
 * Connect: an arrow from the customer's logo to a card that says "tldraw",
 * with "builds with" written on it. The announcement as a diagram, made the
 * way a diagram is made in tldraw, by four people at once.
 *
 * The card stands through the whole loop. After the hold one collaborator
 * drags a selection box over logo and arrow and deletes both; the customer's
 * cursor has left the canvas by then. It comes back with the logo in hand
 * and sets it down: the customer joins. A second collaborator draws the
 * arrow with the arrow tool, from the logo to the card. It is a bound arrow:
 * its start belongs to the logo from the first pixel, and its end lets go of
 * the cursor and snaps to the card's edge the moment the cursor is over the
 * card. The third selects the arrow and types its label.
 *
 * A caption stands under the logo, or under the diagram where the logo is
 * above the card. It goes when the logo goes, and the customer writes it
 * again after setting the logo down.
 */

/**
 * Seconds of the video, by speed setting. Second 0 is the poster frame: the
 * finished diagram. `reset` is the second the first cursor sets off,
 * `holdFrom` the second by which the label is written, so the diagram stands
 * for 2.6, 2.3 and 2.0 s across the loop's seam, as the logo does in Sketch.
 */
const BEATS: Record<Settings['speed'], { reset: number; holdFrom: number }> = {
  calm: { reset: 1.2, holdFrom: 6.6 },
  normal: { reset: 1, holdFrom: 6.7 },
  lively: { reset: 0.85, holdFrom: 6.85 },
}
/** The loop's last tenth of a second belongs to the seam: nothing moves in it. */
const SEAM = 0.1

const LABEL = 'builds with'
/** Keys per second on the arrow's label. */
const RATE = 11
/** The card: a rectangle of the geo tool with a label. */
const CARD = { w: 172, h: 78, label: 'tldraw' }
/** Room for the arrow between logo and card: side by side its label lies on it, one above the other it crosses it. */
const LANE = { across: 196, down: 124 }
/** tldraw keeps a bound arrow this far off the shape it points at. */
const OFFSET = 10

const CARD_ID = createShapeId('connect-card')
const ARROW_ID = createShapeId('connect-arrow')
const CAPTION_ID = createShapeId('caption')
const TEAM = ['connect-1', 'connect-2', 'connect-3']

export const connect: Scene = {
  id: 'connect',
  name: 'Connect',
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const frame = getFrame(editor)
    const caption = settings.caption.trim()
    const layout = layoutOf(frame, logo, settings)
    const names = TEAM.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
    const customer = settings.customerName.trim() || UNNAMED
    const plan = planOf(frame, layout, caption, [...names, customer], settings.speed)

    // ── Shapes ──
    const shapes: TLShapePartial[] = [cardShape(layout.card)]
    const logoAt = plan.logoAt(s)
    if (logoAt) shapes.push(logoImageShape(editor, logo, { ...layout.logo, ...logoAt }, 1, orderKey(2)))
    const arrow = plan.arrow(s)
    if (arrow) shapes.push(arrowShape(layout, arrow.tip, arrow.label))
    if (layout.caption && caption) {
      // The caption stands until it is deleted, and is written anew by the customer.
      if (s < plan.captionGone) shapes.push(...captionShapes(CAPTION_ID, caption, layout.caption, 'black', null, s, orderKey(4)))
      else if (plan.typing) shapes.push(...captionShapes(CAPTION_ID, caption, layout.caption, 'black', plan.typing, s, orderKey(4)))
    }

    // ── People ──
    const people: Collaborator[] = TEAM.map((id, who) => ({
      id,
      name: names[who],
      color: TEAM_COLORS[who],
      cursor: settings.showCursors ? plan.cursor(who, s) : null,
      selectedShapeIds: plan.selected(who, s),
      brush: who === 2 ? plan.brush(s) : null,
    }))
    const guest = plan.cursor(3, s)
    people.push({
      id: 'customer',
      name: customer,
      color: customerColor(logo, settings),
      // Off the canvas the customer has no cursor on it.
      cursor: settings.showCursors && guest.x > 0 ? guest : null,
      selectedShapeIds: plan.selected(3, s),
    })

    writeFrame(editor, () => {
      setCamera(editor, { x: 0, y: 0 })
      // A binding that goes takes its arrow's end along; so they go first, and the shapes are written over what that leaves.
      setBindings(editor, arrow ? arrow.bound : [], false)
      setShapes(editor, shapes)
      setBindings(editor, arrow ? arrow.bound : [], true)
      // The viewer watches: select tool, nothing selected, nothing in hand.
      setTool(editor, 'select')
      editor.setErasingShapes([])
      setScribbles(editor, [])
      setPointer(editor, { x: 0, y: 0 })
    })
    setCollaborators(editor, people)
  },
}

// ─────────────────────────── Layout ───────────────────────────

interface Layout {
  logo: Box
  card: Box
  caption: CaptionBox | null
  /** Logo above the card, not beside it. */
  upright: boolean
  /** The arrow as it is seen: from the logo's edge to the card's. */
  lane: { a: Pt; b: Pt }
  /** Lower edge of everything. */
  bottom: number
}

/**
 * Logo, arrow and card in one row, or one above the other: whichever leaves
 * the logo larger. The logo is as large as in the other scenes where the
 * frame has the room, and smaller where the card needs it.
 */
function layoutOf(frame: Frame, logo: PreparedLogo, settings: Settings): Layout {
  const { safe } = frame
  const room = captionRoom(frame, settings)
  const below = room.gap + room.height
  const wish = logoSize(frame, logo, settings.logoScale, below)
  const beside = Math.min(1, (safe.w - LANE.across - CARD.w) / wish.w, (safe.h - below) / wish.h)
  const above = Math.min(1, safe.w / wish.w, (safe.h - below - LANE.down - CARD.h) / wish.h)
  const upright = above > beside || (above === beside && frame.height > frame.width)
  const k = Math.max(0.1, upright ? above : beside)
  const w = Math.round(wish.w * k)
  const h = Math.round(wish.h * k)
  const middle = Math.round(frame.width / 2)
  const captionWidth = Math.min(frame.width - 48, 560)
  const captionAt = (y: number): CaptionBox | null => (room.height ? { x: Math.round(middle - captionWidth / 2), y: Math.round(y + room.gap), w: captionWidth, size: room.size } : null)

  if (upright) {
    const top = Math.round(safe.y + (safe.h - below - h - LANE.down - CARD.h) / 2)
    const card = { x: Math.round(middle - CARD.w / 2), y: top + h + LANE.down, w: CARD.w, h: CARD.h }
    return {
      logo: { x: Math.round(middle - w / 2), y: top, w, h },
      card,
      caption: captionAt(card.y + card.h),
      upright,
      lane: { a: { x: middle, y: top + h + OFFSET }, b: { x: middle, y: card.y - OFFSET } },
      bottom: card.y + card.h + below,
    }
  }
  const tall = Math.max(h, CARD.h)
  const centre = Math.round(safe.y + (safe.h - below - tall) / 2 + tall / 2)
  const left = Math.round(middle - (w + LANE.across + CARD.w) / 2)
  const besideWidth = Math.round(Math.min(captionWidth, 2 * (left + w / 2 - 24)))
  const card = { x: left + w + LANE.across, y: Math.round(centre - CARD.h / 2), w: CARD.w, h: CARD.h }
  return {
    logo: { x: left, y: Math.round(centre - h / 2), w, h },
    card,
    // Side by side the caption is the logo's, as in the other scenes: under it, and no wider than the frame lets it be there.
    caption: room.height ? { x: Math.round(left + w / 2 - besideWidth / 2), y: Math.round(centre + h / 2 + room.gap), w: besideWidth, size: room.size } : null,
    upright,
    lane: { a: { x: left + w + OFFSET, y: centre }, b: { x: card.x - OFFSET, y: centre } },
    bottom: Math.max(centre + tall / 2, centre + h / 2 + below),
  }
}

const middleOf = (box: Box): Pt => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
const inside = (box: Box, p: Pt, air = 0) => p.x >= box.x - air && p.x <= box.x + box.w + air && p.y >= box.y - air && p.y <= box.y + box.h + air
const meets = (a: Box, b: Box) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h
const between = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) })

// ─────────────────────────── Shapes ───────────────────────────

function cardShape(card: Box): TLShapePartial {
  return {
    id: CARD_ID,
    type: 'geo',
    x: card.x,
    y: card.y,
    index: orderKey(1),
    props: { geo: 'rectangle', w: card.w, h: card.h, color: 'black', labelColor: 'black', fill: 'semi', dash: 'draw', size: 'm', font: 'draw', align: 'middle', verticalAlign: 'middle', richText: toRichText(CARD.label), scale: 1 },
  } as TLShapePartial
}

/**
 * The arrow, from the middle of the logo to `tip`. Where its ends are bound,
 * tldraw draws it from edge to edge; the points here are what it falls back
 * on. Above logo and card, where tldraw puts an arrow that is bound to them.
 */
function arrowShape(layout: Layout, tip: Pt, label: string): TLShapePartial {
  const from = middleOf(layout.logo)
  return {
    id: ARROW_ID,
    type: 'arrow',
    x: Math.round(from.x),
    y: Math.round(from.y),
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
      end: { x: Math.round(tip.x - Math.round(from.x)), y: Math.round(tip.y - Math.round(from.y)) },
      bend: 0,
      richText: toRichText(label),
      labelPosition: 0.5,
      scale: 1,
      elbowMidPoint: 0.5,
    },
  } as TLShapePartial
}

type Bound = { terminal: 'start' | 'end'; to: TLShapeId }

/**
 * The arrow's bindings, as tldraw's arrow tool makes them: to the middle of
 * the shape, not to a point on it, so the arrow runs from edge to edge.
 * `create` false takes away those that are not wanted, true adds those that
 * are missing.
 */
function setBindings(editor: Editor, wanted: Bound[], create: boolean) {
  if (!editor.getShape(ARROW_ID)) return
  const have = editor.getBindingsFromShape(ARROW_ID, 'arrow') as TLArrowBinding[]
  if (!create) {
    for (const binding of have) if (!wanted.some((w) => w.terminal === binding.props.terminal && w.to === binding.toId)) editor.deleteBinding(binding)
    return
  }
  for (const w of wanted) {
    if (have.some((binding) => binding.props.terminal === w.terminal && binding.toId === w.to)) continue
    editor.createBinding({ type: 'arrow', fromId: ARROW_ID, toId: w.to, props: { terminal: w.terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' } })
  }
}

// ─────────────────────────── Who does what, when ───────────────────────────

interface Plan {
  /** The second the caption is deleted. */
  captionGone: number
  typing: Typing | null
  /** Where the logo's corner is, or null while it is off the canvas. */
  logoAt(s: number): Pt | null
  arrow(s: number): { tip: Pt; label: string; bound: Bound[] } | null
  /** 0 to 2 the team, 3 the customer. */
  cursor(who: number, s: number): Pt
  selected(who: number, s: number): TLShapeId[]
  brush(s: number): Box | null
}

const plans = new Map<string, Plan>()

function planOf(frame: Frame, layout: Layout, caption: string, names: string[], speed: Settings['speed']): Plan {
  const key = JSON.stringify([frame.width, frame.height, frame.safe, layout, caption, names, speed])
  const known = plans.get(key)
  if (known) return known
  if (plans.size > 40) plans.clear()
  // With the pauses at their shortest first; what is left before the hold is then spread over them.
  const tight = schedule(frame, layout, caption, names, speed, 0)
  const slack = BEATS[speed].holdFrom - 0.1 - tight.done
  const plan = slack > 0.04 ? schedule(frame, layout, caption, names, speed, Math.min(0.6, slack / 4)) : tight
  plans.set(key, plan)
  return plan
}

function schedule(frame: Frame, layout: Layout, caption: string, names: string[], speed: Settings['speed'], pause: number): Plan & { done: number } {
  const beats = BEATS[speed]
  const limit = SPEED.cursor * TEMPO[speed].haste
  const go = (a: Pt, b: Pt) => travelTime(a, b, 0.3, limit)
  const { logo, card, lane, upright } = layout
  const mid = { x: (lane.a.x + lane.b.x) / 2, y: (lane.a.y + lane.b.y) / 2 }
  const line = layout.caption && caption ? captionClick(layout.caption) : null

  // ── Where everybody waits: around the diagram, off the logo's clear space, the card, the arrow and the caption ──
  const keep = [logoAir(logo), { box: card, air: 14 }, { box: between(lane.a, lane.b), air: 22 }]
  if (layout.caption) keep.push({ box: { x: layout.caption.x, y: layout.caption.y, w: layout.caption.w, h: 34 }, air: 6 })
  const taken: { at: Pt; name: string }[] = []
  const rest = (name: string, wishes: Pt[]) => {
    const at = restingPlace(frame, name, wishes, keep, taken)
    taken.push({ at, name })
    return at
  }
  const reach = (name: string) => cursorReach(name)
  const under = layout.bottom + 14
  const air = clearSpace(logo)
  const rests = upright
    ? [
        // Draws the arrow: beside the card. Writes the label: right of the arrow. Clears: left of it. The customer: beside the logo.
        rest(names[0], [{ x: card.x + card.w + 26, y: card.y + 30 }, { x: card.x + card.w * 0.7, y: under }]),
        rest(names[1], [{ x: mid.x + 70, y: mid.y - 6 }, { x: card.x + card.w + 40, y: card.y - 40 }, { x: card.x + card.w + 150, y: card.y + 8 }, { x: card.x + card.w * 0.15, y: under }, { x: card.x + card.w + 30, y: card.y + card.h + 10 }]),
        rest(names[2], [{ x: mid.x - 80 - reach(names[2]).right, y: mid.y - 10 }, { x: card.x - 40 - reach(names[2]).right, y: card.y + 20 }, { x: card.x - 30 - reach(names[2]).right, y: card.y + 8 }, { x: card.x - 30 - reach(names[2]).right, y: card.y + card.h + 10 }, { x: card.x + card.w * 0.5, y: under + 40 }]),
        rest(names[3], [{ x: logo.x + logo.w * 0.78, y: logo.y + logo.h + air + 6 }, { x: logo.x + logo.w * 0.12, y: logo.y + logo.h + air + 6 }, { x: logo.x + logo.w + air + 6, y: logo.y + logo.h * 0.5 }, { x: logo.x - air - 6 - reach(names[3]).right, y: logo.y + logo.h * 0.5 }, { x: logo.x + logo.w * 0.6, y: logo.y - air - 6 - reach(names[3]).below }]),
      ]
    : [
        rest(names[0], [{ x: card.x + card.w * 0.55, y: card.y + card.h + 24 }, { x: card.x + card.w * 0.3, y: card.y - 70 }]),
        // A tall logo's clear space reaches into the lane: then they stand at the card's end of it, or by the card.
        rest(names[1], [{ x: Math.max(mid.x - 10, logo.x + logo.w + air + 3), y: mid.y + 44 }, { x: card.x + 10, y: card.y + card.h + 16 }, { x: mid.x - 10, y: under }]),
        rest(names[2], [{ x: Math.max(mid.x - 20, logo.x + logo.w + air + 3), y: mid.y - 84 }, { x: card.x + 20, y: card.y - 80 }]),
        rest(names[3], [{ x: logo.x + logo.w * 0.5, y: Math.max(logo.y + logo.h + air + 6, under) }, { x: logo.x + logo.w * 0.5, y: logo.y - air - 6 - reach(names[3]).below }, { x: logo.x - air - 6 - reach(names[3]).right, y: logo.y + logo.h * 0.5 }]),
      ]

  // ── Reset: a selection box over arrow and logo, and delete ──
  const b0 = upright ? { x: mid.x + 52, y: mid.y + 10 } : { x: mid.x + 12, y: mid.y - 48 }
  const b1 = upright ? { x: mid.x - 54, y: logo.y + logo.h - Math.min(46, logo.h * 0.3) } : { x: logo.x + logo.w - Math.min(54, logo.w * 0.3), y: mid.y + 50 }
  const brushFrom = beats.reset + go(rests[2], b0) + 0.08
  const brushTo = brushFrom + moveTime(distance(b0, b1), 0.4, limit, PEAK.steady)
  const clear = brushTo + 0.14 + pause * 0.5
  const captionGone = line ? clear - 0.1 : clear

  // ── The customer leaves, and comes back with the logo ──
  const grip = { x: logo.w * 0.62, y: logo.h * 0.6 }
  const outside = { x: -logo.w - 30, y: logo.y }
  const held = (corner: Pt) => ({ x: corner.x + grip.x, y: corner.y + grip.y })
  const exit = { x: -24, y: held(outside).y }
  const exitTo = beats.reset + travelTime(rests[3], exit, 0.4, limit)
  const logoFrom = Math.max(clear + 0.15 + pause, exitTo + 0.1)
  const logoTo = logoFrom + moveTime(logo.x - outside.x, 0.9, SPEED.cap * 0.88, PEAK.entering)
  // Written by the seam at the latest, with the way back to the resting place still to go.
  const typing = line ? planTyping(caption, logoTo + 0.2 + go(held(logo), line), LOOP_SECONDS - SEAM - 0.15 - go(line, rests[3])) : null

  // ── The arrow: from just inside the logo's edge to a point on the card ──
  const a = upright ? { x: lane.a.x + 4, y: lane.a.y - OFFSET - Math.min(16, logo.h * 0.12) } : { x: lane.a.x - OFFSET - Math.min(16, logo.w * 0.08), y: lane.a.y + 3 }
  const b = upright ? { x: lane.b.x + 8, y: card.y + card.h * 0.38 } : { x: card.x + card.w * 0.26, y: lane.b.y + 6 }
  const arrowFrom = logoTo + 0.2 + pause
  const arrowTo = arrowFrom + moveTime(distance(a, b), 0.7, limit, PEAK.steady)
  const tipAt = (s: number) => along([{ from: arrowFrom, to: arrowTo, a, b, pace: steady, bow: 0 }], s)

  // ── The label: a double click on the arrow, and the keys ──
  const labelClick = arrowTo + 0.25 + pause
  const labelFrom = labelClick + 0.15
  const labelTo = labelFrom + [...LABEL].length / RATE
  const labelDone = labelTo + 0.25

  // ── Ways ──
  const drawer: Leg[] = [
    { from: Math.max(clear, arrowFrom - 0.06 - go(rests[0], a)), to: arrowFrom - 0.06, a: rests[0], b: a },
    { from: arrowFrom, to: arrowTo, a, b, pace: steady, bow: 0 },
    { from: arrowTo + 0.3, to: arrowTo + 0.3 + go(b, rests[0]), a: b, b: rests[0] },
  ]
  // The one who writes the label takes the caption away before, when there is one.
  const onLabel = { x: mid.x + (upright ? 6 : 0), y: mid.y + (upright ? 0 : 5) }
  const writer: Leg[] = line
    ? [
        { from: captionGone - 0.3 - go(rests[1], line), to: captionGone - 0.3, a: rests[1], b: line },
        { from: labelClick - 0.05 - go(line, onLabel), to: labelClick - 0.05, a: line, b: onLabel },
        { from: labelDone + 0.05, to: labelDone + 0.05 + go(onLabel, rests[1]), a: onLabel, b: rests[1] },
      ]
    : [
        { from: labelClick - 0.05 - go(rests[1], onLabel), to: labelClick - 0.05, a: rests[1], b: onLabel },
        { from: labelDone + 0.05, to: labelDone + 0.05 + go(onLabel, rests[1]), a: onLabel, b: rests[1] },
      ]
  const clearer: Leg[] = [
    { from: beats.reset, to: brushFrom - 0.08, a: rests[2], b: b0 },
    { from: brushFrom, to: brushTo, a: b0, b: b1, pace: steady, bow: 0 },
    { from: clear + 0.2, to: clear + 0.2 + go(b1, rests[2]), a: b1, b: rests[2] },
  ]
  const drop = held(logo)
  const home = typing ? typedBy(typing) + 0.1 : logoTo + 0.25
  const guest: Leg[] = [
    { from: beats.reset, to: exitTo, a: rests[3], b: exit, pace: leaving },
    { from: logoFrom, to: logoTo, a: held(outside), b: drop, pace: entering, bow: 0 },
  ]
  if (typing && line) guest.push({ from: typing.click - go(drop, line), to: typing.click, a: drop, b: line })
  const last = typing && line ? line : drop
  guest.push({ from: home, to: home + go(last, rests[3]), a: last, b: rests[3] })
  const ways = [drawer, writer, clearer, guest]

  const brushAt = (s: number): Box | null => (s >= brushFrom && s < clear ? between(b0, along(clearer, s)) : null)
  const laneBox = between(lane.a, lane.b)

  return {
    done: labelTo,
    captionGone,
    typing,
    logoAt(s) {
      if (s < clear) return logo
      if (s < logoFrom) return null
      if (s >= logoTo) return logo
      const at = along(guest, s)
      return { x: Math.round(at.x - grip.x), y: Math.round(at.y - grip.y) }
    },
    arrow(s) {
      if (s < clear) return { tip: middleOf(card), label: LABEL, bound: [{ terminal: 'start', to: LOGO_SHAPE_ID }, { terminal: 'end', to: CARD_ID }] }
      if (s < arrowFrom) return null
      const tip = tipAt(s)
      // The arrow tool makes no arrow before the pointer is out of the shape it started in.
      if (s < arrowTo && inside(logo, tip, OFFSET + 6)) return null
      // Over the card the end lets go of the pointer: tldraw binds it, and draws the arrow to the card's edge.
      const onCard = s >= arrowTo || inside(card, tip)
      const label = s < labelFrom ? '' : [...LABEL].slice(0, Math.min([...LABEL].length, Math.floor((s - labelFrom) * RATE) + 1)).join('')
      return { tip: onCard ? middleOf(card) : tip, label, bound: onCard ? [{ terminal: 'start', to: LOGO_SHAPE_ID }, { terminal: 'end', to: CARD_ID }] : [{ terminal: 'start', to: LOGO_SHAPE_ID }] }
    },
    cursor(who, s) {
      return along(ways[who], s)
    },
    selected(who, s) {
      if (who === 0) return s >= arrowFrom && s < arrowTo + 0.2 && this.arrow(s) ? [ARROW_ID] : []
      if (who === 1) {
        if (line && s >= captionGone - 0.25 && s < captionGone) return [CAPTION_ID]
        return s >= labelClick && s < labelDone ? [ARROW_ID] : []
      }
      if (who === 2) {
        const brush = brushAt(s)
        if (!brush) return []
        const ids: TLShapeId[] = []
        if (meets(brush, logo)) ids.push(LOGO_SHAPE_ID)
        if (meets(brush, laneBox)) ids.push(ARROW_ID)
        return ids
      }
      return s >= logoFrom && s < logoTo + 0.15 ? [LOGO_SHAPE_ID] : []
    },
    brush: brushAt,
  }
}
