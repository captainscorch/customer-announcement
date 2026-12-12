import { createShapeId, type Editor, type TLDefaultColorStyle, type TLScribble, type TLShapeId, type TLShapePartial } from 'tldraw'
import { contrastRatio, hexToRgb, luminance, mix, saturation } from '../../lib/color'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { fitLogo } from '../fit'
import { getFrame, isTall, logoSize } from '../frame'
import {
  arc,
  clearSpace,
  distance,
  easeInOut,
  easeSine,
  glide,
  hand,
  lerpPt,
  partialLoop,
  planRest,
  pointOnLoop,
  pointOnPath,
  resolveFade,
  restAt,
  restEnd,
  span,
  SPEED,
  travelTime,
  type Rest,
} from '../motion'
import { cursorReach, NAME_TAG } from '../nametag'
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
 * One of the team takes the eraser to it; then the camera tilts into the
 * isometric view and travels exactly one tile on, while the customer's cursor
 * draws the logo onto the blank tile ahead in its own colours. The sketch
 * resolves into the real logo as the camera settles flat on it.
 *
 * One thing after the other: erase, then tilt, then draw. The eraser is done
 * before the picture moves, so the erase reads flat and whole; the camera
 * does most of its way before the first stroke and then only glides, so the
 * eye has a tile that holds still while the logo is drawn on it. The plane
 * is fully tilted for a second and a half, not for half of one.
 *
 * Only one logo reads at a time. Two logos side by side would be the
 * customer's mark twice, one of them half drawn. Without a team there is
 * nobody to erase, and the logo fades by itself.
 *
 * The tile the camera lands on is the one it started from, one period later,
 * and `t → 1` shows what `t = 0` shows.
 *
 * Everything on the tiles is tldraw: draw shapes, image shapes, notes, geo
 * shapes, arrows, text, and collaborators that arrive as presence records.
 * The tilt is not tldraw: its camera pans and zooms and cannot turn. It is
 * one matrix on tldraw's shapes layer, see `canvas-plane.ts`, and the one
 * film camera in the three styles.
 *
 * How the world stays varied and still loops: one loop moves the camera one
 * tile to the right, so what the flat view shows of the neighbours (the outer
 * strip of each) must be the same on every tile. That strip stays clear, and
 * all content sits further in, where only the tilted view reaches. Behind the
 * camera the tiles are dressed anew while it rests; the alternative, a world
 * that repeats tile by tile, shows the same doodle three times in one frame.
 */

/**
 * Seconds of the video. Second 0 is the poster frame: the finished logo, flat,
 * 1.5 s before the eraser touches it. In that second and a half only cursors
 * move: one hops, then the one who erases glides over to the logo.
 */
const RESET = 1.5
/** The eraser is down between these two. Pointer up removes what it touched, in one frame. */
const ERASE = { from: RESET, to: RESET + 0.4 }
/**
 * The tilt: 0.7 s in, 1.5 s fully tilted, 0.7 s out, on tldraw's own camera
 * curve. It begins a tenth of a second before the eraser lifts; that first
 * tenth is 1 % of the turn, so the erase is flat to the eye, and the logo is
 * back flat at 4.7 s and stands for 60 % of the loop.
 */
const TILT = { in: [1.8, 2.5], out: [4, 4.7] }
/**
 * The way to the next tile, as the camera's speed over time: up to full speed
 * in 0.3 s, a dash, down to a glide by 2.85 s, the glide at constant speed
 * while the logo is drawn, and to rest with the end of the tilt. The dash is
 * as fast as content on the canvas may move (60 px per frame of a 1080p
 * export) and covers 70 % of the way; a third of the way is done when the
 * first stroke starts and all of the logo's tile is in the picture half a
 * second later.
 */
const TRAVEL = { from: 1.85, full: 2.15, slow: 2.5, glide: 2.85, land: 4.1, to: 4.7 }
/** The customer's first stroke starts here. */
const DRAW_FROM = 2.3
/**
 * When the last stroke is done. The camera's move is the same at every speed
 * (its length is set by the tilt and by the 60 % the logo stands for); a
 * lively hand is done early and leaves the finished logo tilted for a moment.
 */
const DRAW_TO: Record<Settings['speed'], number> = { calm: 4.1, normal: 4, lively: 3.6 }
/** The sketch becomes the real logo. */
const RESOLVE = 0.4

/**
 * While the eraser is over the logo, the logo is dimmed the way tldraw dims
 * shapes under the eraser (32 %). That is tldraw's picture for the one who
 * erases: for a collaborator's eraser it shows only the trail, in their
 * colour at 10 % opacity, and then the shape is gone. Kept on purpose, see
 * `docs/decisions-motion.md`: without the dim the trail is a hairline and
 * the logo disappears without a visible cause.
 */
const ERASE_DIM = true

/**
 * While the logo holds, one cursor at a time hops a little, about every 1.4 s:
 * first one of the team, then another, then the customer. The customer's hop
 * is in the lead-in, a third of a second into the video (8.3 counts on from
 * the loop before), and is over before the one who erases sets off.
 */
const HOPS = [5.6, 7, LOOP_SECONDS + 0.3]

/** tldraw's own user colours, as on its website: red, teal, violet. */
const TEAM_COLORS = ['#F2555A', '#11B3A3', '#9D5BD2']

/** Every one of the team comes along with the camera this much after the one before. */
const FOLLOW = 0.05
/** A hand that moves over the plane while the plane itself moves keeps this share of a cursor's speed, so the two together stay under the limit. */
const ON_PLANE = 0.7

/** One tick of tldraw's scribble manager, in seconds. */
const TICK = 1 / 60
/** The eraser's trail keeps this many ticks of pointer positions. */
const TRAIL = 8

/**
 * The one logo of the scene: on the tile behind until it is erased, on the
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
  // The scene's clock is the video's: it starts on the finished logo, and the eraser comes down at `RESET`.
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const layout = composition(editor, logo, settings)
    const look = tileLook(editor, settings, layout.radius)
    // A logo that does not read on the tiles (black on dark, white on light) gets its row in the other tone.
    const contrast = reads(logo, look.face) ? null : contrastTone(settings)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const drawTo = DRAW_TO[settings.speed]
    const strokes = planStrokes(fitted, contrast ? { ...settings, fill: 'none' } : settings, { from: DRAW_FROM, to: drawTo })
    const count = strokes.length

    const { tilt, matrix } = viewAt(layout, s)

    const here = layout.logo
    const next = { ...here, x: here.x + layout.period.x }
    const onNext = (point: Pt) => ({ x: next.x + point.x, y: next.y + point.y })
    const content = tileContent(editor, layout, logo, settings)
    const shapes: TLShapePartial[] = [...content]

    // ── The sketch on the next tile: one real draw shape per contour, grown by progress ──
    const fade = resolveFade(span(s, drawTo, drawTo + RESOLVE))
    /** Where the pen is on the page while it is at work. */
    let pen: Pt | null = null
    for (const stroke of strokes) {
      if (s >= stroke.travelFrom && s < stroke.drawTo) {
        if (s >= stroke.drawFrom) pen = onNext(pointOnLoop(stroke.contour.points, stroke.progress(s)))
        else if (stroke.from) pen = lerpPt(onNext(stroke.from), onNext(stroke.contour.points[0]), hand(span(s, stroke.travelFrom, stroke.drawFrom)))
      }
      // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
      if (s < stroke.drawFrom || fade.sketch < 0.01) continue
      const done = s >= stroke.drawTo
      const points = done ? stroke.contour.points : partialLoop(stroke.contour.points, stroke.progress(s))
      shapes.push({
        id: createShapeId(`canvas-stroke-${stroke.index}`),
        type: 'draw',
        x: next.x,
        y: next.y,
        // Counters sit above every outline, islands above every counter.
        index: orderKey(STROKE_LAYER + stroke.contour.depth * count + stroke.index),
        opacity: fade.sketch,
        props: drawProps(points, stroke.style, done),
      })
    }

    // ── The eraser on the tile behind: the last of the team, if there is one ──
    const wiper = settings.showCursors ? layout.team.length - 1 : -1
    // A sweep of the hand: soft at both ends.
    const sweptAt = (q: number) => easeSine(span(q, ERASE.from, ERASE.to))
    const wipeAt = (q: number) => pointOnPath(layout.wipe.path, sweptAt(q))
    const wiping = wiper >= 0 && s >= ERASE.from && s < ERASE.to
    // tldraw's eraser takes a shape the moment its trail touches it and removes all of them on pointer up.
    const erasing: TLShapeId[] = []
    if (ERASE_DIM && wiping && sweptAt(s) >= layout.wipe.logoAt) erasing.push(LOGO_ID)
    if (ERASE_DIM && wiping && layout.caption && sweptAt(s) >= layout.wipe.captionAt) erasing.push(CAPTION_ID)

    // ── The real logo: on the tile behind until it is erased, on the next one from the resolve on ──
    const caption = settings.caption.trim()
    const captionStyle = { color: contrast ? logoColorKey(0) : ('black' as const), size: layout.caption?.size ?? 'm' }
    const ahead = s >= drawTo
    // Before the reset the logo stands on the tile the camera rests on. Nobody there to erase it: it fades in the eraser's time.
    const behind = s < ERASE.from ? 1 : wiper >= 0 ? (s < ERASE.to ? 1 : 0) : 1 - easeSine(span(s, ERASE.from, ERASE.to))
    const logoOpacity = ahead ? fade.logo : behind
    // Below 1 % it is left out, like the strokes.
    if (logoOpacity >= 0.01) {
      shapes.push({ ...logoImageShape(editor, logo, ahead ? next : here, logoOpacity, orderKey(LOGO_LAYER)), id: LOGO_ID })
      if (layout.caption) {
        const box = ahead ? { ...layout.caption, x: layout.caption.x + layout.period.x } : layout.caption
        shapes.push(captionShape(CAPTION_ID, caption, box, captionStyle, logoOpacity, orderKey(LOGO_LAYER + 1)))
      }
    }

    // ── Cursors: the customer draws, the team comes along, and the last of them erases before the camera moves ──
    const people: Collaborator[] = []
    const frame = getFrame(editor)
    const onward = (page: Pt, share: number) => ({ x: page.x + share * layout.period.x, y: page.y })
    // Flat, the camera shows the tile it rests on at the same place before and after the move.
    const whenFlat = (page: Pt) => ({ x: page.x + layout.anchor.x - layout.home.x, y: page.y + layout.anchor.y - layout.home.y })
    /** `at` is where the cursor shows in the picture. It rides on the plane but stays upright. */
    const add = (id: string, name: string, color: string, at: Pt, scribbles: TLScribble[] = []) => {
      // Outside the editor, or half across its edge, a cursor is left out.
      const shown = settings.showCursors && !(at.x < 2 || at.y < 2 || at.x > frame.width - 14 || at.y > frame.height - 18)
      if (shown || scribbles.length) people.push({ id, name, color, cursor: shown ? at : null, scribbles })
    }

    if (settings.showCursors) {
      const { rests } = layout
      const moving = hand(span(s, TRAVEL.from, TRAVEL.to))

      // The customer: at rest below the logo, over to the first stroke as the camera sets off, the strokes, back to rest on the new tile.
      const first = onNext(strokes[0]?.contour.points[0] ?? { x: 0, y: 0 })
      const last = onNext(strokes[count - 1]?.contour.points[0] ?? { x: 0, y: 0 })
      const waiting = whenFlat(restEnd(rests.customer))
      const firstSeen = project(viewAt(layout, DRAW_FROM).matrix, first)
      // Off as the eraser lifts; sooner only where the way is too long for that.
      const setOut = Math.max(ERASE.from, Math.min(ERASE.to - 0.05, DRAW_FROM - travelTime(waiting, firstSeen)))
      // Back to rest on the new tile. Both ends ride the plane, which is still settling, so the hand itself goes slower.
      const resting = onward(layout.rest, 1)
      const parked = drawTo + Math.min(1.1, travelTime(last, resting, 0.4, SPEED.cursor * ON_PLANE))
      let customer: Pt
      if (pen) customer = project(matrix, pen)
      else if (s < setOut) customer = whenFlat(restAt(rests.customer, s + LOOP_SECONDS))
      else if (s < DRAW_FROM) customer = glide(waiting, firstSeen, span(s, setOut, DRAW_FROM))
      // The strokes' times are summed up, so the last one may end a rounding error before `drawTo`.
      else if (s < drawTo) customer = project(matrix, s < (strokes[count - 1]?.drawFrom ?? drawTo) ? first : last)
      else if (s < parked) customer = arc(project(matrix, last), project(matrix, resting), hand(span(s, drawTo, parked)), 0.1)
      else customer = project(matrix, onward(restAt(rests.customer, s), 1))
      add('customer', settings.customerName.trim(), customerColor(logo, settings), customer)

      layout.team.forEach((member, i) => {
        const rest = rests.team[i]
        // Everybody comes along with the camera, each a moment after the one before, so on the picture they hardly move.
        // On the way a cursor goes back from where its last hop left it to its own corner, of the next tile.
        const riding = onward(lerpPt(restEnd(rest), member.home, moving), travelAt(layout, s - FOLLOW * (i + 1)))
        let at: Pt
        if (s < TRAVEL.from) at = project(matrix, restAt(rest, s + LOOP_SECONDS))
        else if (s < TRAVEL.to + FOLLOW * 4) at = project(matrix, riding)
        else at = whenFlat(restAt(rest, s))

        const scribbles: TLScribble[] = []
        if (i === wiper) {
          const from = restEnd(rest)
          const setOff = ERASE.from - travelTime(from, layout.wipe.path[0])
          const lifted = wipeAt(ERASE.to)
          const back = ERASE.to + travelTime(lifted, member.home, 0.4, SPEED.cursor * ON_PLANE)
          if (s >= setOff && s < ERASE.from) at = project(matrix, glide(from, layout.wipe.path[0], span(s, setOff, ERASE.from)))
          else if (wiping) at = project(matrix, wipeAt(s))
          // Back to the others: from where the eraser lifted to the corner that travels on with the camera.
          else if (s >= ERASE.to && s < back) at = arc(project(matrix, onward(lifted, travelAt(layout, s))), project(matrix, riding), hand(span(s, ERASE.to, back)), 0.1)

          // tldraw's own trail, sampled the way its scribble manager ticks. After pointer up it loses a point per tick.
          const trail: Pt[] = []
          const gone = s >= ERASE.to ? Math.floor((s - ERASE.to) / TICK) + 1 : 0
          const end = Math.min(s, ERASE.to)
          if (s >= ERASE.from && gone < TRAIL) {
            for (let j = TRAIL - gone; j >= 0; j--) if (end - j * TICK >= ERASE.from) trail.push(wipeAt(end - j * TICK))
          }
          // The overlay is drawn in the editor's own coordinates, so the trail is placed where the plane shows it.
          if (trail.length > 1) scribbles.push(eraserScribble('canvas-eraser', trail.map((point) => project(matrix, point))))
        }
        add(`team-${i}`, member.name, TEAM_COLORS[i % TEAM_COLORS.length], at, scribbles)
      })
    }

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

/** What the dash and its two ramps come to in seconds at full speed (0.675), and the same for the glide (1.725). */
const DASH_TIME = (TRAVEL.full - TRAVEL.from + (TRAVEL.glide - TRAVEL.slow)) / 2 + (TRAVEL.slow - TRAVEL.full)
const GLIDE_TIME = (TRAVEL.glide - TRAVEL.slow) / 2 + (TRAVEL.land - TRAVEL.glide) + (TRAVEL.to - TRAVEL.land) / 2

/** `∫ smoothstep` from 0 to k. */
const eased = (k: number) => k * k * k - (k * k * k * k) / 2

/**
 * How much of the way to the next tile the camera has done at second `s`,
 * 0 – 1: the integral of a speed that goes 0 → dash → glide → 0 with soft
 * changes (see `TRAVEL`). The dash is as fast as content may move in this
 * layout, the glide takes what is left of the way.
 */
function travelAt(layout: Layout, s: number): number {
  const dash = layout.dash
  const glideSpeed = (1 - DASH_TIME * dash) / GLIDE_TIME
  const keys: [number, number][] = [
    [TRAVEL.from, 0],
    [TRAVEL.full, dash],
    [TRAVEL.slow, dash],
    [TRAVEL.glide, glideSpeed],
    [TRAVEL.land, glideSpeed],
    [TRAVEL.to, 0],
  ]
  let done = 0
  for (let i = 1; i < keys.length; i++) {
    const [from, v0] = keys[i - 1]
    const [to, v1] = keys[i]
    if (s <= from) break
    const k = Math.min(1, (s - from) / (to - from))
    done += (to - from) * (v0 * k + (v1 - v0) * eased(k))
  }
  return Math.min(1, done)
}

/** The camera at second `s`: flat on the tile behind until the move, flat on the tile ahead after it. */
function viewAt(layout: Layout, s: number) {
  const tilt = Math.min(easeInOut(span(s, TILT.in[0], TILT.in[1])), 1 - easeInOut(span(s, TILT.out[0], TILT.out[1])))
  const matrix = viewMatrix({
    focus: { x: layout.home.x + travelAt(layout, s) * layout.period.x, y: layout.home.y },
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
  /** The camera's fastest moment on its way to the next tile, in shares of the way per second. */
  dash: number
  /** Where the customer's cursor waits, on the tile the loop starts on. */
  rest: Pt
  team: { name: string; home: Pt }[]
  /** Where everybody stands while the logo holds, with their hops, on the tile the loop starts on. */
  rests: { customer: Rest; team: Rest[] }
  /**
   * The eraser's way over the logo on the tile the loop starts on, and how far
   * along it (0 – 1) the trail first touches the logo and the caption.
   */
  wipe: { path: Pt[]; logoAt: number; captionAt: number }
}

/** The plane's width for a rectangle at full tilt and zoom 1: the isometric view turns it by 30°. */
const tiltedWidth = (box: { w: number; h: number }) => box.w * Math.cos(Math.PI / 6) + box.h * Math.sin(Math.PI / 6)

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

  // The cursors wait on the tile, outside the logo's clear space and clear of tldraw's UI.
  const reachX = Math.min(w / 2 - 44, safe.x + safe.w - anchor.x - 70)
  const reachY = Math.min(h / 2 - 30, freeH / 2 - 8)
  const clear = clearSpace({ h: logoH })
  const TAG_BELOW = NAME_TAG.top + NAME_TAG.height
  /** Whether a cursor at `spot` (from the tile's centre) and its name tag, `tag` wide, keep out of the logo's clear space. */
  const offLogo = (spot: Pt, tag: number) => spot.x + tag < -logoW / 2 - clear || spot.x > logoW / 2 + clear || spot.y + TAG_BELOW < -block / 2 - clear || spot.y > block / 2 + clear
  /** Whether cursor and tag are on the tile, in the picture and off the badge and the license notice. */
  const onTile = (spot: Pt, tag: number) => {
    const at = { x: anchor.x + spot.x, y: anchor.y + spot.y }
    const inside = Math.abs(spot.x) <= w / 2 - 14 && spot.x + tag <= w / 2 - 8 && spot.y >= -h / 2 + 10 && spot.y + TAG_BELOW <= h / 2 - 8
    const seen = at.x >= safe.x && at.x + tag <= safe.x + safe.w && at.y >= safe.y && at.y + TAG_BELOW <= safe.y + safe.h + 12
    const free = frame.reserved.every((box) => at.x + tag < box.x - 6 || at.x > box.x + box.w + 6 || at.y + TAG_BELOW < box.y - 6 || at.y > box.y + box.h + 6)
    return inside && seen && free
  }
  /** The nearest place to `wish` that keeps out of the clear space: up or down first, then to a side. */
  const place = (wish: Pt, tag: number): Pt => {
    if (offLogo(wish, tag)) return wish
    const above = { x: wish.x, y: -block / 2 - clear - TAG_BELOW - 2 }
    const below = { x: wish.x, y: block / 2 + clear + 2 }
    const left = { x: -logoW / 2 - clear - tag - 2, y: wish.y }
    const right = { x: logoW / 2 + clear + 2, y: wish.y }
    const ways = [wish.y < 0 ? above : below, wish.x < 0 ? left : right, wish.y < 0 ? below : above, wish.x < 0 ? right : left]
    return ways.find((spot) => onTile(spot, tag)) ?? ways[0]
  }

  // The customer's cursor waits below the logo's right end, its name tag inside the tile and above the tldraw badge.
  const customerTag = cursorReach(settings.customerName.trim()).right
  const rest = shift(
    home,
    place({ x: Math.min(logoW / 2 + 14, w / 2 - 20 - customerTag), y: Math.min(block / 2 + clear + 6, reachY - 44) }, customerTag),
  )
  // The team waits in the corners. A name tag hangs below right of its cursor, so the top spots keep more distance.
  const spots: Pt[] = [
    { x: -reachX * 0.94, y: reachY * 0.7 },
    { x: reachX * 0.72, y: -reachY * 0.9 },
    { x: -reachX * 0.8, y: -reachY * 0.84 },
  ]
  const team = settings.collaborators
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, spots.length)
    .map((name, i) => ({ name, home: shift(home, place(spots[i], cursorReach(name).right)) }))

  // Who hops when: one of the team, then another, then the customer in the lead-in. Without a team the customer hops alone.
  const bases = [rest, ...team.map((member) => member.home)]
  const tags = [customerTag, ...team.map((member) => cursorReach(member.name).right)]
  const hopper = [team.length > 0 ? 1 : 0, team.length > 1 ? 2 : 0, 0]
  const restOf = (who: number) =>
    planRest(
      bases[who],
      who + 1,
      HOPS.filter((_, i) => hopper[i] === who),
      (p) => {
        const spot = { x: p.x - home.x, y: p.y - home.y }
        // Nobody hops into another one's place.
        const alone = bases.every((other, i) => i === who || distance(other, p) > 90)
        return offLogo(spot, tags[who]) && onTile(spot, tags[who]) && alone
      },
    )
  const rests = { customer: restOf(0), team: team.map((_, i) => restOf(i + 1)) }

  // One stroke of the eraser, down through the logo and, if there is a caption, into it: tldraw's eraser takes what its
  // trail touches. A sweep of 0.4 s is no longer than the speed limit allows.
  const captionBox = { x: home.x - captionWidth / 2, y: logoBox.y + logoH + captionGap, w: captionWidth, h: captionHeight }
  const longest = (SPEED.cap * 0.95 * (ERASE.to - ERASE.from)) / (Math.PI / 2)
  const endY = text ? captionBox.y + captionHeight / 2 : logoBox.y + logoH * 0.82
  const startY = Math.max(logoBox.y + logoH * 0.18, endY - longest * 0.85)
  const sweep = Math.min(logoW * 0.44, Math.sqrt(longest * longest - (endY - startY) * (endY - startY)) / 2)
  const path: Pt[] = [
    { x: home.x - sweep, y: startY },
    { x: home.x + sweep, y: endY },
  ]
  const within = (point: Pt, box: Rect) => point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
  const firstTouch = (box: Rect) => {
    for (let step = 0; step <= 60; step++) if (within(pointOnPath(path, step / 60), box)) return step / 60
    return 1
  }

  // Tilted, the logo still takes about 30 % of the picture's width; a small mark is never shown larger than flat.
  const tiltedZoom = Math.min(1, Math.max(0.9, (0.3 * frame.width) / tiltedWidth({ w: logoW, h: logoH })))
  // The dash covers 70 % of the way, unless that is faster than content may move.
  const dash = Math.min(0.7 / DASH_TIME, (SPEED.cap * 0.95) / period.x)

  return {
    anchor,
    home,
    period,
    tiles,
    rowY: home.y - h / 2,
    radius: Math.round(Math.min(w, h) * 0.07),
    tiltedZoom,
    contentScale: Math.min(1.15, inner.w / 330, inner.h / 230),
    logo: logoBox,
    caption: text ? { x: Math.round(home.x - captionWidth / 2), y: Math.round(logoBox.y + logoH + captionGap), w: captionWidth, size: captionSize } : null,
    dash,
    rest,
    team,
    rests,
    wipe: { path, logoAt: firstTouch(logoBox), captionAt: text ? firstTouch(captionBox) : 1 },
  }
}

const tileCache = new WeakMap<Editor, { key: string; shapes: TLShapePartial[] }>()

/** The shapes on the neighbour tiles. They only change with the layout and a few settings. */
function tileContent(editor: Editor, layout: Layout, logo: PreparedLogo, settings: Settings): TLShapePartial[] {
  const customer = settings.customerName.trim()
  const colors = doodleColors(logo, settings)
  const { reserved } = getFrame(editor)
  const key = [layout.home.x, layout.home.y, layout.period.x, layout.period.y, layout.contentScale, layout.tiltedZoom, layout.dash, customer, colors.join(), settings.theme, JSON.stringify(reserved)].join('|')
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
  const STEPS = 96
  for (let step = 0; step <= STEPS; step++) {
    const { matrix } = viewAt(layout, (step / STEPS) * LOOP_SECONDS)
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
