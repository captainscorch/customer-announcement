import { createShapeId, type Editor, type TLDefaultColorStyle, type TLScribble, type TLShapeId, type TLShapePartial } from 'tldraw'
import { contrastRatio, hexToRgb, luminance, mix, saturation } from '../../lib/color'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { fitLogo } from '../fit'
import { getFrame, isTall, logoSize } from '../frame'
import { drift, easeInOut, lerpPt, partialLoop, pointOnLoop, pointOnPath, span } from '../motion'
import { cursorReach } from '../nametag'
import { logoColorKey, strokeColor } from '../palette'
import {
  captionShape,
  drawProps,
  eraserScribble,
  logoImageShape,
  orderKey,
  setCamera,
  setCollaborators,
  setPointer,
  setScribbles,
  setShapes,
  setTool,
  writeFrame,
  type Collaborator,
} from '../store'
import { planStrokes, STROKE_WIDTH } from '../strokes'
import type { Pt } from '../trace'
import type { Scene } from '../types'
import { project, setPlane, stageRect, viewMatrix, type Rect, type Tile, type TileLook } from './canvas-plane'
import { tileShapes } from './canvas-tiles'

/**
 * Canvas: tldraw's website look. White canvas tiles float over a grey ground.
 * The loop rests flat on one tile with the finished logo, large and still.
 * Then the camera tilts into the isometric view and glides exactly one tile
 * on, while the customer's cursor draws the logo onto the blank tile ahead in
 * its own colours; the sketch resolves into the real logo as the camera
 * settles flat on it.
 *
 * Only one logo reads at a time. As the camera lifts off, one of the team
 * takes the eraser to the finished logo on the tile behind: the cursor sweeps
 * over it with the eraser's trail, the logo dims the way shapes do under
 * tldraw's eraser, and it is gone when the sweep ends, as the first stroke
 * lands on the tile ahead. Two logos side by side would be the customer's
 * mark twice, one of them half drawn. The tile behind is then as blank as
 * every tile of that row. Without a team the logo fades by itself.
 *
 * The tile the camera lands on is the one it started from, one period later,
 * and `t → 1` shows what `t = 0` shows.
 *
 * Everything on the tiles is tldraw: draw shapes, image shapes, notes, geo
 * shapes, arrows, text, and collaborators that arrive as presence records.
 * The tilt is one matrix on tldraw's shapes layer, see `canvas-plane.ts`.
 *
 * How the world stays varied and still loops: one loop moves the camera one
 * tile to the right, so what the flat view shows of the neighbours (the outer
 * strip of each) must be the same on every tile. That strip stays clear, and
 * all content sits further in, where only the tilted view reaches. Behind the
 * camera the tiles are dressed anew while it rests; the alternative, a world
 * that repeats tile by tile, shows the same doodle three times in one frame.
 */

/** The camera moves between `from` and `to`; for the rest of the loop it rests flat on the finished logo. */
interface Beats {
  from: number
  to: number
}

/**
 * At normal speed the move takes half of the loop and the flat rest the other
 * half. The move is this scene's content: the tilt, the way to the next tile
 * and a logo drawn on the way need the time, and the finished logo on the
 * tile behind is in the picture for most of it. A slower hand takes longer, a
 * lively one leaves more of the loop to the rest.
 */
const BEATS: Record<Settings['speed'], Beats> = {
  calm: { from: 0.015, to: 0.585 },
  normal: { from: 0.015, to: 0.515 },
  lively: { from: 0.015, to: 0.435 },
}

/** Beats inside the move, as a share of it. */
const MOVE = {
  /** The plane is fully tilted between these two. */
  tilted: [0.42, 0.56],
  travel: [0.03, 0.9],
  /** Without a team: the logo on the tile behind fades out, and is gone when the first stroke starts. */
  fade: [0.04, 0.17],
  /** With one: the eraser is down on the tile behind between these two. Pointer up removes what it touched. */
  erase: [0.03, 0.22],
  /** The one who erased is back with the others, on the way to the next tile. */
  rejoin: 0.38,
  draw: [0.17, 0.7],
  /** The sketch becomes the real logo. */
  resolve: [0.7, 0.87],
}

/** tldraw's own user colours, as on its website: red, teal, violet. */
const TEAM_COLORS = ['#F2555A', '#11B3A3', '#9D5BD2']

/** The one who erases leaves their corner this much of the loop before the camera does. */
const ERASE_LEAD = 0.04
/** One tick of tldraw's scribble manager, as a share of the 8 second loop. */
const TICK = 1 / (8 * 60)
/** The eraser's trail keeps this many ticks of pointer positions. */
const TRAIL = 8

/**
 * The one logo of the scene: on the tile behind until it has faded, on the
 * tile ahead from the resolve on. One shape for both, so the picture at the
 * loop's seam is the same element in the same place and tldraw has nothing to
 * load there.
 */
const LOGO_ID = createShapeId('canvas-logo')
const CAPTION_ID = createShapeId('canvas-caption')

/** Layers: tile content, then the sketch, then the logos. */
const STROKE_LAYER = 1000
const LOGO_LAYER = 20000

export const canvas: Scene = {
  id: 'canvas',
  name: 'Canvas',
  posterT: 0.9,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const t = ((tRaw % 1) + 1) % 1
    const beats = BEATS[settings.speed]
    const layout = composition(editor, logo, settings)
    const look = tileLook(editor, settings, layout.radius)
    // A logo that does not read on the tiles (black on dark, white on light) gets its row in the other tone.
    const contrast = reads(logo, look.face) ? null : contrastTone(settings)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    // Times as shares of the camera's move. The way to the first stroke is the way to the next tile: the cursor leaves as the camera does.
    const strokes = planStrokes(fitted, contrast ? { ...settings, fill: 'none' } : settings, { from: MOVE.draw[0], to: MOVE.draw[1], approach: 0 })
    const count = strokes.length

    /** Progress of the move; below 0 and above 1 the camera rests. */
    const p = (t - beats.from) / (beats.to - beats.from)
    const { tilt, matrix } = viewAt(layout, p)

    const here = layout.logo
    const next = { ...here, x: here.x + layout.period.x }
    const onNext = (point: Pt) => ({ x: next.x + point.x, y: next.y + point.y })
    const content = tileContent(editor, layout, logo, settings)
    const shapes: TLShapePartial[] = [...content]

    // ── The sketch on the next tile: one real draw shape per contour, grown by progress ──
    const resolve = span(p, MOVE.resolve[0], MOVE.resolve[1])
    const sketchOpacity = 1 - easeInOut(span(resolve, 0.4, 1))
    let pen: Pt | null = null
    for (const stroke of strokes) {
      if (p >= stroke.travelFrom && p < stroke.drawTo) {
        if (p < stroke.drawFrom) {
          const k = easeInOut(span(p, stroke.travelFrom, stroke.drawFrom))
          pen = lerpPt(stroke.from ? onNext(stroke.from) : layout.rest, onNext(stroke.contour.points[0]), k)
        } else {
          pen = onNext(pointOnLoop(stroke.contour.points, stroke.progress(p)))
        }
      }
      // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
      if (p < stroke.drawFrom || resolve >= 1 || sketchOpacity < 0.01) continue
      const done = p >= stroke.drawTo
      const points = done ? stroke.contour.points : partialLoop(stroke.contour.points, stroke.progress(p))
      shapes.push({
        id: createShapeId(`canvas-stroke-${stroke.index}`),
        type: 'draw',
        x: next.x,
        y: next.y,
        // Counters sit above every outline, islands above every counter.
        index: orderKey(STROKE_LAYER + stroke.contour.depth * count + stroke.index),
        opacity: sketchOpacity,
        props: drawProps(points, stroke.style, done),
      })
    }

    // ── The real logo: on the tile behind until it has faded, on the next one from the resolve on ──
    const caption = settings.caption.trim()
    const captionStyle = { color: contrast ? logoColorKey(0) : ('black' as const), size: layout.caption?.size ?? 'm' }
    const ahead = p >= MOVE.resolve[0]
    // ── The eraser on the tile behind: the last of the team, if there is one ──
    const wiper = layout.team.length - 1
    // A sweep of the hand: soft at both ends, never a dash in the middle.
    const sweptAt = (q: number) => easeSine(span(q, MOVE.erase[0], MOVE.erase[1]))
    const wipeAt = (q: number) => pointOnPath(layout.wipe.path, sweptAt(q))
    const wiping = wiper >= 0 && p >= MOVE.erase[0] && p < MOVE.erase[1]
    // tldraw's eraser takes a shape the moment its trail touches it and removes all of them on pointer up.
    const swept = sweptAt(p)
    const erasing: TLShapeId[] = []
    if (wiping && swept >= layout.wipe.logoAt) erasing.push(LOGO_ID)
    if (wiping && layout.caption && swept >= layout.wipe.captionAt) erasing.push(CAPTION_ID)
    const behind = wiper >= 0 ? (p < MOVE.erase[1] ? 1 : 0) : 1 - easeInOut(span(p, MOVE.fade[0], MOVE.fade[1]))
    const logoOpacity = p >= 1 ? 1 : ahead ? easeInOut(span(resolve, 0, 0.7)) : behind
    // Below 1 % it is left out, like the strokes.
    if (logoOpacity >= 0.01) {
      shapes.push({ ...logoImageShape(editor, logo, ahead ? next : here, logoOpacity, orderKey(LOGO_LAYER)), id: LOGO_ID })
      if (layout.caption) {
        const box = ahead ? { ...layout.caption, x: layout.caption.x + layout.period.x } : layout.caption
        shapes.push(captionShape(CAPTION_ID, caption, box, captionStyle, logoOpacity, orderKey(LOGO_LAYER + 1)))
      }
    }

    // ── Cursors: the customer draws, the team comes along, and the last of them erases on the way ──
    const people: Collaborator[] = []
    const onward = { x: layout.period.x, y: 0 }
    const frame = getFrame(editor)
    const add = (id: string, name: string, color: string, page: Pt, scribbles: TLScribble[] = []) => {
      // A cursor rides on the plane but stays upright: it is placed where its page point shows.
      const at = project(matrix, page)
      // Outside the editor, or half across its edge, a cursor is left out.
      const shown = settings.showCursors && !(at.x < 2 || at.y < 2 || at.x > frame.width - 14 || at.y > frame.height - 18)
      if (shown || scribbles.length) people.push({ id, name, color, cursor: shown ? at : null, scribbles })
    }

    if (settings.showCursors) {
      let customer = pen
      if (!customer) {
        const last = strokes[count - 1]
        const leaving = lerpPt(onNext(last.contour.points[0]), shift(layout.rest, onward), easeInOut(span(p, last.drawTo, last.drawTo + 0.2)))
        customer = shift(p <= 0 ? layout.rest : leaving, drift(t, 0))
      }
      add('customer', settings.customerName.trim(), customerColor(logo, settings), customer)
    }

    // One tick of the scribble manager, as a share of the move.
    const tick = TICK / (beats.to - beats.from)
    layout.team.forEach((member, i) => {
      // Each follows in its own time, and all have arrived when the camera settles.
      const follow = p <= 0 ? 0 : easeInOut(span(p, 0.08 + i * 0.09, 0.74 + i * 0.09))
      let page = shift(shift(member.home, drift(t, i + 1)), { x: follow * onward.x, y: 0 })
      const scribbles: TLScribble[] = []
      if (i === wiper) {
        // Out of the corner a moment before the camera lifts off, at the loop's end or at its start: the same picture, one tile apart.
        const leaveAt = beats.from - ERASE_LEAD
        const since = (((t - leaveAt) % 1) + 1) % 1
        const reach = ERASE_LEAD + MOVE.erase[0] * (beats.to - beats.from)
        if (since < reach) page = lerpPt(page, shift(layout.wipe.path[0], p >= 1 ? onward : { x: 0, y: 0 }), easeInOut(since / reach))
        else if (wiping) page = wipeAt(p)
        else if (p >= MOVE.erase[1] && p < MOVE.rejoin) page = lerpPt(wipeAt(1), page, easeInOut(span(p, MOVE.erase[1], MOVE.rejoin)))

        // tldraw's own trail, sampled the way its scribble manager ticks. After pointer up it loses a point per tick.
        const trail: Pt[] = []
        const gone = p >= MOVE.erase[1] ? Math.floor((p - MOVE.erase[1]) / tick) + 1 : 0
        const end = Math.min(p, MOVE.erase[1])
        if (p >= MOVE.erase[0] && gone < TRAIL) {
          for (let j = TRAIL - gone; j >= 0; j--) if (end - j * tick >= MOVE.erase[0]) trail.push(wipeAt(end - j * tick))
        }
        // The overlay is drawn in the editor's own coordinates, so the trail is placed where the plane shows it.
        if (trail.length > 1) scribbles.push(eraserScribble('canvas-eraser', trail.map((point) => project(matrix, point))))
      }
      add(`team-${i}`, member.name, TEAM_COLORS[i % TEAM_COLORS.length], page, scribbles)
    })

    writeFrame(editor, () => {
      // tldraw's camera never moves here: the scene's camera is the plane's matrix.
      setCamera(editor, { x: 0, y: 0 })
      setShapes(editor, shapes)
      // tldraw dims a shape that is being erased. The state is the viewer's own; tldraw has none for a collaborator's eraser.
      editor.setErasingShapes(erasing)
      // The hand: this canvas is being looked at and moved, the drawing is the customer's.
      setTool(editor, 'hand')
      setScribbles(editor, [])
      // tldraw's hand cursor would be painted at the local pointer; keep it out of the picture.
      setPointer(editor, { x: -4000, y: -4000 })
    })
    setCollaborators(editor, people)
    const tiles: Tile[] = contrast ? layout.tiles.map((tile) => (tile.y === layout.rowY ? { ...tile, ...contrast } : tile)) : layout.tiles
    // The plane comes down when a shape only this scene creates leaves the store: what lies on the tiles.
    setPlane(editor, content[0]?.id ?? LOGO_ID, matrix, tiles, look, tilt)
  },
}

const easeSine = (v: number) => (1 - Math.cos(Math.PI * v)) / 2

/** The camera at progress `p` of the move: flat on the tile behind at 0, flat on the tile ahead at 1. */
function viewAt(layout: Layout, p: number) {
  const tilt = p > 0 && p < 1 ? Math.min(easeInOut(span(p, 0, MOVE.tilted[0])), 1 - easeInOut(span(p, MOVE.tilted[1], 1))) : 0
  const travel = p <= 0 ? 0 : easeSine(span(p, MOVE.travel[0], MOVE.travel[1]))
  const matrix = viewMatrix({
    focus: { x: layout.home.x + travel * layout.period.x, y: layout.home.y },
    anchor: layout.anchor,
    tilt,
    zoom: layout.tiltedZoom,
  })
  return { tilt, matrix }
}
const even = (v: number) => Math.round(v / 2) * 2
const shift = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y })

interface Layout {
  /** Where the camera's focus sits in the editor: the centre of the tile it rests on. */
  anchor: Pt
  /**
   * Centre of the tile the loop starts on, on the page. Half a tile left of
   * the editor's centre, the tile the loop ends on half a tile right of it:
   * tldraw only loads an image that touches its own viewport, and this way both
   * logos always do.
   */
  home: Pt
  /** Distance from one tile to the next. */
  period: Pt
  tiles: Rect[]
  /** Top of the tiles in the logo's row. */
  rowY: number
  radius: number
  /** Size of the tilted view relative to the flat one. */
  tiltedZoom: number
  /** tldraw's `scale` for what lies on the neighbour tiles. */
  contentScale: number
  logo: Rect
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** Where the customer's cursor waits, on the tile the loop starts on. */
  rest: Pt
  team: { name: string; home: Pt }[]
  /**
   * The eraser's way over the logo on the tile the loop starts on, and how far
   * along it (0 – 1) the trail first touches the logo and the caption.
   */
  wipe: { path: Pt[]; logoAt: number; captionAt: number }
}

/**
 * Where things sit. The tile takes the frame's shape, so it is large in every
 * format; the logo is sized like in every scene (`logoSize`) and only made
 * smaller where the tile leaves less room than the frame.
 */
function composition(editor: Editor, logo: PreparedLogo, settings: Settings): Layout {
  const frame = getFrame(editor)
  const stage = stageRect(editor)
  // The middle of what a platform leaves free: of the picture, or of a 9:16 clip's safe zone.
  const anchor = { x: Math.round(frame.width / 2), y: Math.round((frame.inset.top + frame.height - frame.inset.bottom) / 2) }

  // Around the tile: a gap, then a strip of each neighbour. A 9:16 picture is
  // narrow for a tile with a logo on it, so there the strips are half as wide.
  const unit = Math.min(stage.w, stage.h)
  const gap = Math.round(unit * 0.055)
  const band = gap + unit * (isTall(frame) ? 0.03 : 0.06)
  const roomX = Math.min(anchor.x - stage.x, stage.x + stage.w - anchor.x)
  const roomY = Math.min(anchor.y - stage.y, stage.y + stage.h - anchor.y)
  const maxH = 2 * (roomY - band)
  // Even numbers, so half a period is a whole pixel and the flat frames stay crisp.
  const w = even(Math.min(2 * (roomX - band), maxH * 1.7))
  const h = even(Math.min(maxH, w / 0.62))
  const period = { x: w + even(gap), y: h + even(gap) }
  const home = { x: anchor.x - period.x / 2, y: anchor.y }

  const tiles: Rect[] = []
  for (let row = -4; row <= 4; row++) {
    for (let column = -4; column <= 6; column++) {
      tiles.push({ x: home.x + column * period.x - w / 2, y: home.y + row * period.y - h / 2, w, h })
    }
  }

  // What the flat view shows of a neighbour, as a share of the tile. Content keeps clear of it.
  const stripX = Math.max(0, stage.w / 2 - w / 2 - gap) / w
  const stripY = Math.max(0, Math.max(anchor.y - stage.y, stage.y + stage.h - anchor.y) - h / 2 - gap) / h
  const inner = { w: w * (1 - 2 * (stripX + 0.03)), h: h * (1 - 2 * (stripY + 0.03)) }

  const text = settings.caption.trim()
  const captionSize = w < 440 ? 's' : 'm'
  const captionHeight = text ? (captionSize === 's' ? 24 : 32) : 0
  const captionGap = text ? 18 : 0

  // The size every scene gives the logo, then fitted into the tile where the tile is the smaller room.
  const base = logoSize(frame, logo, settings.logoScale, captionHeight + captionGap)
  const { safe } = frame
  const freeH = 2 * Math.min(anchor.y - safe.y, safe.y + safe.h - anchor.y)
  // The logo may come closer to the edge than the doodles: it only has to stay out of the strip itself.
  const clearW = w * (1 - 2 * stripX) - 16
  const fit = Math.min(1, clearW / base.w, (Math.min(inner.h, freeH) - captionHeight - captionGap) / base.h)
  const logoW = base.w * fit
  const logoH = base.h * fit
  const block = logoH + captionGap + captionHeight
  const logoBox = { x: Math.round(home.x - logoW / 2), y: Math.round(home.y - block / 2), w: logoW, h: logoH }
  const captionWidth = Math.min(inner.w, 560)

  // The cursors wait on the tile, clear of the logo and of tldraw's UI.
  const reachX = Math.min(w / 2 - 44, safe.x + safe.w - anchor.x - 70)
  const reachY = Math.min(h / 2 - 30, freeH / 2 - 8)
  // The customer's cursor waits below the logo's right end, its name tag inside the tile and above the tldraw badge.
  const tag = cursorReach(settings.customerName.trim()).right
  const rest = {
    x: Math.min(home.x + logoW / 2 + 14, home.x + w / 2 - 20 - tag),
    y: Math.min(home.y + block / 2 + 20, home.y + reachY - 44),
  }
  // The team waits in the corners. A name tag hangs below right of its cursor, so the top spots keep more distance.
  const clear = (spot: Pt): Pt => {
    const inLogo = Math.abs(spot.x) < logoW / 2 + 48 && spot.y > -block / 2 - 44 && spot.y < block / 2 + 12
    return inLogo ? { x: spot.x, y: spot.y < 0 ? -block / 2 - 44 : block / 2 + 12 } : spot
  }
  const spots: Pt[] = [
    { x: -reachX * 0.94, y: reachY * 0.7 },
    { x: reachX * 0.72, y: -reachY * 0.9 },
    { x: -reachX * 0.8, y: -reachY * 0.84 },
  ]
  const team = settings.collaborators
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, spots.length)
    .map((name, i) => ({ name, home: shift(home, clear(spots[i])) }))

  // Two strokes across the logo and, if there is a caption, a third through it: tldraw's eraser takes what its trail touches.
  const sweep = Math.min(logoW * 0.36, 150)
  const rise = Math.min(logoH * 0.3, 44)
  const middle = logoBox.y + logoH / 2
  const path: Pt[] = [
    { x: home.x - sweep, y: middle - rise },
    { x: home.x + sweep, y: middle - rise * 0.2 },
    { x: home.x - sweep * 0.85, y: middle + rise },
  ]
  if (text) path.push({ x: home.x + sweep * 0.5, y: logoBox.y + logoH + captionGap + captionHeight / 2 })
  const within = (point: Pt, box: Rect) => point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
  const firstTouch = (box: Rect) => {
    for (let step = 0; step <= 60; step++) if (within(pointOnPath(path, step / 60), box)) return step / 60
    return 1
  }
  const captionBox = { x: home.x - captionWidth / 2, y: logoBox.y + logoH + captionGap, w: captionWidth, h: captionHeight }

  return {
    anchor,
    home,
    period,
    tiles,
    rowY: home.y - h / 2,
    radius: Math.round(Math.min(w, h) * 0.07),
    tiltedZoom: 0.62,
    contentScale: Math.min(1.15, inner.w / 330, inner.h / 230),
    logo: logoBox,
    caption: text ? { x: Math.round(home.x - captionWidth / 2), y: Math.round(logoBox.y + logoH + captionGap), w: captionWidth, size: captionSize } : null,
    rest,
    team,
    wipe: { path, logoAt: firstTouch(logoBox), captionAt: text ? firstTouch(captionBox) : 1 },
  }
}

const tileCache = new WeakMap<Editor, { key: string; shapes: TLShapePartial[] }>()

/** The shapes on the neighbour tiles. They only change with the layout and a few settings. */
function tileContent(editor: Editor, layout: Layout, logo: PreparedLogo, settings: Settings): TLShapePartial[] {
  const customer = settings.customerName.trim()
  const colors = doodleColors(logo, settings)
  const { reserved } = getFrame(editor)
  const key = [layout.home.x, layout.home.y, layout.period.x, layout.period.y, layout.contentScale, customer, colors.join(), settings.theme, JSON.stringify(reserved)].join('|')
  const cached = tileCache.get(editor)
  if (cached?.key === key) return cached.shapes
  const scale = Math.round(layout.contentScale * 100) / 100
  const center = (column: number, row: number) => ({ x: layout.home.x + column * layout.period.x, y: layout.home.y + row * layout.period.y })
  const shapes = tileShapes({
    center,
    scale,
    colors,
    customer,
    fill: settings.theme === 'dark' ? 'none' : 'semi',
    skip: (column, row) => passesUnder(layout, center(column, row), scale, reserved),
  })
  tileCache.set(editor, { key, shapes })
  return shapes
}

/** Half of what a tile's content takes at scale 1, with some air: the vignettes are drawn on a 320 × 220 sketch. */
const CONTENT_REACH = { x: 172, y: 122 }
/** Clear space around the badge and the license notice. */
const RESERVED_MARGIN = 10

/**
 * Whether a tile's content would pass under the badge or the license notice at
 * any moment of the move. Such a tile stays blank: both lie over the canvas,
 * and a doodle running through them makes neither readable.
 */
function passesUnder(layout: Layout, center: Pt, scale: number, reserved: Rect[]): boolean {
  if (!reserved.length) return false
  const rx = CONTENT_REACH.x * scale
  const ry = CONTENT_REACH.y * scale
  const corners = [
    { x: center.x - rx, y: center.y - ry },
    { x: center.x + rx, y: center.y - ry },
    { x: center.x - rx, y: center.y + ry },
    { x: center.x + rx, y: center.y + ry },
  ]
  const STEPS = 48
  for (let step = 0; step <= STEPS; step++) {
    const { matrix } = viewAt(layout, step / STEPS)
    const points = corners.map((corner) => project(matrix, corner))
    const left = Math.min(...points.map((q) => q.x))
    const right = Math.max(...points.map((q) => q.x))
    const top = Math.min(...points.map((q) => q.y))
    const bottom = Math.max(...points.map((q) => q.y))
    for (const box of reserved) {
      if (left < box.x + box.w + RESERVED_MARGIN && right > box.x - RESERVED_MARGIN && top < box.y + box.h + RESERVED_MARGIN && bottom > box.y - RESERVED_MARGIN) return true
    }
  }
  return false
}

/** Four colours for the doodles: the logo's own where it has colour, tldraw's where it does not. */
function doodleColors(logo: PreparedLogo, settings: Settings): TLDefaultColorStyle[] {
  const fallback: TLDefaultColorStyle[] = ['blue', 'yellow', 'light-red', 'green']
  if (settings.colorSource === 'palette') {
    const chosen = strokeColor(settings, 0)
    return [chosen, ...fallback.filter((color) => color !== chosen)].slice(0, 4)
  }
  const own = logo.trace.colors.map((hex, i) => ({ hex, key: logoColorKey(i) }))
  const vivid = own.filter(({ hex }) => saturation(hexToRgb(hex)) > 0.3 && luminance(hexToRgb(hex)) > 0.03)
  const first = vivid.length ? vivid.map(({ key }) => key) : own.slice(0, 1).map(({ key }) => key)
  return [...first, ...fallback].slice(0, 4)
}

/** The customer's cursor takes the brand's colour, unless its name tag would not read in it. */
function customerColor(logo: PreparedLogo, settings: Settings): string {
  const usable = (hex: string) => {
    const l = luminance(hexToRgb(hex))
    return l < 0.6 && (settings.theme === 'light' || l > 0.04)
  }
  return [...logo.trace.colors, ...logo.brandColors].find(usable) ?? (settings.theme === 'light' ? '#1d1d1d' : '#4465e9')
}

const readable = new WeakMap<PreparedLogo, Map<string, boolean>>()

/** Whether most of the logo's ink stands out against `face`. */
function reads(logo: PreparedLogo, face: string): boolean {
  let known = readable.get(logo)
  if (!known) readable.set(logo, (known = new Map()))
  let result = known.get(face)
  if (result === undefined) {
    const ground = hexToRgb(face)
    const clear = logo.samples.filter((sample) => contrastRatio(sample, ground) >= 1.6).length
    result = !logo.samples.length || clear >= logo.samples.length / 2
    known.set(face, result)
  }
  return result
}

/** tldraw's panel colour of the other theme, for the row of a logo that needs it. */
function contrastTone(settings: Settings): { face: string; side: string } {
  return settings.theme === 'dark' ? { face: '#fcfcfc', side: '#d9dbde' } : { face: '#202125', side: '#131416' }
}

const looks = new WeakMap<Editor, Map<string, TileLook>>()

/**
 * The tiles as on tldraw's website: white slabs that float over a quieter
 * ground, with an edge that shows once the plane tilts and a long, soft
 * shadow. The tones are tldraw's own (its panel white, its muted greys); the
 * ground is a step darker than tldraw's `low` grey, because on that grey a
 * white tile is 6 % lighter than what it lies on and the picture reads as one
 * pale surface. Flat, the shadow is short, so the logo's tile stays calm.
 */
function tileLook(editor: Editor, settings: Settings, radius: number): TileLook {
  const key = `${settings.theme}|${settings.tileShadow}|${radius}`
  let known = looks.get(editor)
  if (!known) looks.set(editor, (known = new Map()))
  const hit = known.get(key)
  if (hit) return hit

  const dark = settings.theme === 'dark'
  const token = (name: string, fallback: string) => toHex(getComputedStyle(editor.getContainer()).getPropertyValue(name).trim() || fallback)
  const face = token('--tl-color-panel', dark ? '#202124' : '#fcfcfc')
  const ground = dark ? mix(token('--tl-color-background', '#101011'), '#000000', 0.25) : mix(token('--tl-color-low', '#eef0f2'), '#1e293b', 0.07)
  const ink = dark ? '0, 0, 0' : '30, 41, 59'
  const strength = settings.tileShadow === 'strong' ? 1.6 : 1
  const look: TileLook = {
    ground,
    face,
    side: dark ? mix(face, '#000000', 0.35) : mix(ground, '#1e293b', 0.2),
    radius,
    depth: 12,
    shadow:
      settings.tileShadow === 'off'
        ? null
        : {
            color: `rgba(${ink}, ${(dark ? 0.55 : 0.16) * strength})`,
            contact: `rgba(${ink}, ${(dark ? 0.4 : 0.1) * strength})`,
            blur: 30 * (settings.tileShadow === 'strong' ? 1.25 : 1),
            offset: 10 * (settings.tileShadow === 'strong' ? 1.4 : 1),
            lift: 3.6,
          },
  }
  known.set(key, look)
  return look
}

/** Any CSS colour as `#rrggbb`. */
function toHex(color: string): string {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
}
