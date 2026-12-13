import { createShapeId, type Editor, type TLScribble, type TLShapeId, type TLShapePartial } from 'tldraw'
import { hexToRgb, luminance, mix } from '../../lib/color'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { fitLogo } from '../fit'
import { getFrame, isTall, logoSize } from '../frame'
import { arc, clearSpace, easeInOut, easeSine, glide, hand, lerpPt, partialLoop, pointOnLoop, pointOnPath, resolveFade, span, SPEED, TEMPO, travelTime } from '../motion'
import { cursorReach, NAME_TAG } from '../nametag'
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
import { project, releasePlane, setPlane, stageRect, viewMatrix, type Rect, type TileLook } from './canvas-plane'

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
 * eye has a tile that holds still while the logo is drawn on it. The move is
 * most of the loop: the plane is tilted for about four seconds, and the logo
 * is drawn in three, not in one and a half.
 *
 * While the logo stands, everybody stands: the customer below the logo, the
 * team in the corners of the tile. The one move in that time is the lead-in,
 * when the one who erases goes over to the logo.
 *
 * Only one logo reads at a time. Two logos side by side would be the
 * customer's mark twice, one of them half drawn. Without a team there is
 * nobody to erase, and the logo fades by itself.
 *
 * The tile the camera lands on is the one it started from, one period later,
 * and `t → 1` shows what `t = 0` shows.
 *
 * Everything on the tiles is tldraw: draw shapes, an image shape, a line of
 * text, and collaborators that arrive as presence records. The tilt is not
 * tldraw: its camera pans and zooms and cannot turn. It is one matrix on
 * tldraw's shapes layer, see `canvas-plane.ts`, and the one film camera in
 * the three styles.
 *
 * The tiles around the logo's are blank. A tile carries the customer's logo
 * or nothing: the one behind the camera had the logo that was erased, the
 * one ahead gets the new one. Notes and doodles on the neighbours were
 * decoration that no customer's post needs, and tilted they were what the
 * eye went to first.
 */

/**
 * The beats of the video, by speed setting, in seconds. Second 0 is the
 * poster frame: the finished logo, flat. The logo stands from `back` across
 * the loop's seam to `reset`: 2.6 s in a calm video, 2.3 s in a normal and
 * 2.0 s in a lively one. In the lead-in before `reset` one cursor moves: the
 * one who erases goes over to the logo.
 *
 * - `reset`: the eraser comes down, and is down for `erase` seconds. Pointer
 *   up removes what it touched, in one frame. A lively hand rubs twice,
 *   forth and back; the others take one stroke, a calm one a slower stroke.
 * - `tilt`: seconds the plane takes to tilt, and to come back flat, on
 *   tldraw's own camera curve. It begins a tenth of a second before the
 *   eraser lifts; that first tenth is 1 % of the turn, so the erase is flat
 *   to the eye. The plane is flat again at `back`.
 * - `draw`: the customer's first stroke and the end of the last. A calm
 *   hand has the longest time for the logo and is still drawing when the
 *   plane starts to come back; a lively one is done early and leaves the
 *   finished logo tilted for a moment, with the team around it.
 * - `watchers`: how many of the team come over to watch the pen instead of
 *   only coming along with the camera.
 */
interface Beats {
  reset: number
  erase: number
  sweeps: 1 | 2
  tilt: number
  draw: [number, number]
  back: number
  watchers: number
}
const BEATS: Record<Settings['speed'], Beats> = {
  calm: { reset: 1.1, erase: 0.5, sweeps: 1, tilt: 0.8, draw: [2.4, 5.9], back: 6.5, watchers: 0 },
  normal: { reset: 1, erase: 0.4, sweeps: 1, tilt: 0.7, draw: [2.4, 5.8], back: 6.7, watchers: 1 },
  lively: { reset: 0.9, erase: 0.6, sweeps: 2, tilt: 0.65, draw: [2.3, 5.4], back: 6.9, watchers: 2 },
}

/** A video's beats as the seconds everything in it is timed by. */
interface Plan {
  speed: Settings['speed']
  /** The eraser is down between these two. */
  erase: { from: number; to: number; sweeps: 1 | 2 }
  tilt: { in: [number, number]; out: [number, number] }
  /**
   * The way to the next tile, as the camera's speed over time: up to full
   * speed in 0.3 s, a dash, down to a glide a second after it set off, the
   * glide at constant speed while the logo is drawn, and to rest with the end
   * of the tilt. The dash is as fast as content on the canvas may move (60 px
   * per frame of a 1080p export) and covers up to 70 % of the way, so the
   * logo's tile is in the picture and all but still when the first stroke
   * starts.
   */
  travel: { from: number; full: number; slow: number; glide: number; land: number; to: number }
  drawFrom: number
  drawTo: number
  watchers: number
  /** How fast a cursor travels at this speed setting, in CSS pixels per second at its peak. */
  limit: number
}

const PLANS = Object.fromEntries(
  Object.entries(BEATS).map(([speed, beats]): [string, Plan] => {
    const erase = { from: beats.reset, to: beats.reset + beats.erase, sweeps: beats.sweeps }
    const from = erase.to - 0.05
    return [
      speed,
      {
        speed: speed as Settings['speed'],
        erase,
        tilt: { in: [erase.to - 0.1, erase.to - 0.1 + beats.tilt], out: [beats.back - beats.tilt, beats.back] },
        travel: { from, full: from + 0.3, slow: from + 0.65, glide: from + 1, land: beats.back - 0.6, to: beats.back },
        drawFrom: beats.draw[0],
        drawTo: beats.draw[1],
        watchers: beats.watchers,
        limit: SPEED.cursor * TEMPO[speed as Settings['speed']].haste,
      },
    ]
  }),
) as Record<Settings['speed'], Plan>

/** The sketch becomes the real logo. */
const RESOLVE = 0.4
/** Nothing moves this close to the loop's seam, so the last frame and the first are one picture. */
const SEAM = 0.1

/**
 * While the eraser is over the logo, the logo is dimmed the way tldraw dims
 * shapes under the eraser (32 %). That is tldraw's picture for the one who
 * erases: for a collaborator's eraser it shows only the trail, in their
 * colour at 10 % opacity, and then the shape is gone. Kept on purpose, see
 * `docs/decisions-motion.md`: without the dim the trail is a hairline and
 * the logo disappears without a visible cause.
 */
const ERASE_DIM = true

/** tldraw's own user colours, as on its website: red, teal, violet. */
const TEAM_COLORS = ['#F2555A', '#11B3A3', '#9D5BD2']

/** Every one of the team comes along with the camera this much after the one before. */
const FOLLOW = 0.05
/** Whoever comes over to watch sets off this long after the first stroke, and every next one this much later. */
const WATCH = { after: 0.5, every: 0.6 }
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

/** Layers: the sketch, then the logo. */
const STROKE_LAYER = 1000
const LOGO_LAYER = 20000

export const canvas: Scene = {
  id: 'canvas',
  name: 'Canvas',
  // The scene's clock is the video's: it starts on the finished logo, and the eraser comes down at `BEATS.reset`.
  posterT: 0,

  apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
    const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
    const plan = PLANS[settings.speed]
    const { erase, travel, drawFrom, drawTo, limit } = plan
    const layout = composition(editor, logo, settings, plan)
    const look = tileLook(editor, settings, layout.radius)
    const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
    const strokes = planStrokes(fitted, settings, { from: drawFrom, to: drawTo })
    const count = strokes.length

    const { tilt, matrix } = viewAt(layout, plan, s)

    const here = layout.logo
    const next = { ...here, x: here.x + layout.period.x }
    const onNext = (point: Pt) => ({ x: next.x + point.x, y: next.y + point.y })
    const shapes: TLShapePartial[] = []

    // ── The sketch on the next tile: one real draw shape per contour, grown by progress ──
    const fade = resolveFade(span(s, drawTo, drawTo + RESOLVE))
    /** Where the pen is on the page while it is at work. */
    let pen: Pt | null = null
    for (const stroke of strokes) {
      if (s >= stroke.travelFrom && s < stroke.drawTo) {
        if (s >= stroke.drawFrom) pen = onNext(pointOnLoop(stroke.contour.points, stroke.progress(s)))
        else if (stroke.from) pen = lerpPt(onNext(stroke.from), onNext(stroke.contour.points[0]), stroke.way(s))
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
        props: drawProps(points, stroke.styleAt(s), done),
      })
    }

    // ── The eraser on the tile behind: the last of the team, if there is one ──
    const wiper = settings.showCursors ? layout.team.length - 1 : -1
    // A sweep of the hand: soft at both ends.
    const sweptAt = (q: number) => easeSine(span(q, erase.from, erase.to))
    const wipeAt = (q: number) => pointOnPath(layout.wipe.path, sweptAt(q))
    const wiping = wiper >= 0 && s >= erase.from && s < erase.to
    // tldraw's eraser takes a shape the moment its trail touches it and removes all of them on pointer up.
    const erasing: TLShapeId[] = []
    if (ERASE_DIM && wiping && sweptAt(s) >= layout.wipe.logoAt) erasing.push(LOGO_ID)
    if (ERASE_DIM && wiping && layout.caption && sweptAt(s) >= layout.wipe.captionAt) erasing.push(CAPTION_ID)

    // ── The real logo: on the tile behind until it is erased, on the next one from the resolve on ──
    const caption = settings.caption.trim()
    const captionStyle = { color: 'black' as const, size: layout.caption?.size ?? 'm' }
    const ahead = s >= drawTo
    // Before the reset the logo stands on the tile the camera rests on. Nobody there to erase it: it fades in the eraser's time.
    const behind = s < erase.from ? 1 : wiper >= 0 ? (s < erase.to ? 1 : 0) : 1 - easeSine(span(s, erase.from, erase.to))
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
      // The customer: at rest below the logo, over to the first stroke as the camera sets off, the strokes, back to rest on the new tile.
      const first = onNext(strokes[0]?.contour.points[0] ?? { x: 0, y: 0 })
      const last = onNext(strokes[count - 1]?.contour.points[0] ?? { x: 0, y: 0 })
      const waiting = whenFlat(layout.rest)
      const firstSeen = project(viewAt(layout, plan, drawFrom).matrix, first)
      // Off as the eraser lifts; sooner only where the way is too long for that.
      const setOut = Math.max(erase.from, Math.min(erase.to - 0.05, drawFrom - travelTime(waiting, firstSeen, undefined, limit)))
      // Back to rest on the new tile. Both ends ride the plane, which is still settling, so the hand itself goes slower.
      const resting = onward(layout.rest, 1)
      const parked = drawTo + Math.min(1.1, travelTime(last, resting, 0.4, limit * ON_PLANE))
      let customer: Pt
      if (pen) customer = project(matrix, pen)
      else if (s < setOut) customer = waiting
      else if (s < drawFrom) customer = glide(waiting, firstSeen, span(s, setOut, drawFrom))
      // The strokes' times are summed up, so the last one may end a rounding error before `drawTo`.
      else if (s < drawTo) customer = project(matrix, s < (strokes[count - 1]?.drawFrom ?? drawTo) ? first : last)
      else if (s < parked) customer = arc(project(matrix, last), project(matrix, resting), hand(span(s, drawTo, parked)), 0.1)
      else customer = project(matrix, resting)
      add('customer', settings.customerName.trim(), customerColor(logo, settings), customer)

      let watcher = 0
      layout.team.forEach((member, i) => {
        // Everybody comes along with the camera, each a moment after the one before, so on the picture they hardly move.
        const riding = onward(member.home, travelAt(layout, plan, s - FOLLOW * (i + 1)))
        let page = riding
        // Whoever watches leaves the corner for a place beside the logo on the new tile, and is back in the corner when the logo stands.
        if (i !== wiper && watcher < plan.watchers) {
          const beside = onward(member.watch, 1)
          const comes = drawFrom + WATCH.after + watcher * WATCH.every
          // The way there is the way on the tile and what the camera still has to go: whoever rides along is not on the new tile yet.
          const lag = onward(member.home, travelAt(layout, plan, comes - FOLLOW * (i + 1)))
          const time = travelTime(lag, beside, 0.4, limit * ON_PLANE)
          const back = travelTime(member.home, member.watch, 0.4, limit * ON_PLANE)
          const goes = Math.min(drawTo + watcher * 0.15, travel.to - back)
          page = lerpPt(riding, beside, hand(span(s, comes, comes + time)) - hand(span(s, goes, goes + back)))
          watcher++
        }
        let at: Pt
        if (s < travel.from) at = whenFlat(member.home)
        else if (s < travel.to + FOLLOW * 4) at = project(matrix, page)
        else at = whenFlat(member.home)

        const scribbles: TLScribble[] = []
        if (i === wiper) {
          // Over to the logo in the lead-in: the one move while the logo stands, and it says what comes next.
          const setOff = Math.max(SEAM, erase.from - travelTime(member.home, layout.wipe.path[0], undefined, limit))
          const lifted = wipeAt(erase.to)
          const back = erase.to + travelTime(lifted, member.home, 0.4, limit * ON_PLANE)
          if (s >= setOff && s < erase.from) at = project(matrix, glide(member.home, layout.wipe.path[0], span(s, setOff, erase.from)))
          else if (wiping) at = project(matrix, wipeAt(s))
          // Back to the others: from where the eraser lifted to the corner that travels on with the camera.
          else if (s >= erase.to && s < back) at = arc(project(matrix, onward(lifted, travelAt(layout, plan, s))), project(matrix, riding), hand(span(s, erase.to, back)), 0.1)

          // tldraw's own trail, sampled the way its scribble manager ticks. After pointer up it loses a point per tick.
          const trail: Pt[] = []
          const gone = s >= erase.to ? Math.floor((s - erase.to) / TICK) + 1 : 0
          const end = Math.min(s, erase.to)
          if (s >= erase.from && gone < TRAIL) {
            for (let j = TRAIL - gone; j >= 0; j--) if (end - j * TICK >= erase.from) trail.push(wipeAt(end - j * TICK))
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
    setPlane(editor, matrix, layout.tiles, look, tilt)
  },

  // The plane is this scene's own; the next scene gets tldraw's flat canvas back.
  leave: releasePlane,
}

/** What the dash and its two ramps come to in seconds at full speed, and the same for the glide. */
const dashTime = ({ travel }: Plan) => (travel.full - travel.from + (travel.glide - travel.slow)) / 2 + (travel.slow - travel.full)
const glideTime = ({ travel }: Plan) => (travel.glide - travel.slow) / 2 + (travel.land - travel.glide) + (travel.to - travel.land) / 2

/** `∫ smoothstep` from 0 to k. */
const eased = (k: number) => k * k * k - (k * k * k * k) / 2

/**
 * How much of the way to the next tile the camera has done at second `s`,
 * 0 – 1: the integral of a speed that goes 0 → dash → glide → 0 with soft
 * changes (see `Plan.travel`). The dash is as fast as content may move in
 * this layout, the glide takes what is left of the way.
 */
function travelAt(layout: Layout, plan: Plan, s: number): number {
  const { travel } = plan
  const dash = layout.dash
  const glideSpeed = (1 - dashTime(plan) * dash) / glideTime(plan)
  const keys: [number, number][] = [
    [travel.from, 0],
    [travel.full, dash],
    [travel.slow, dash],
    [travel.glide, glideSpeed],
    [travel.land, glideSpeed],
    [travel.to, 0],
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
function viewAt(layout: Layout, plan: Plan, s: number) {
  const tilt = Math.min(easeInOut(span(s, plan.tilt.in[0], plan.tilt.in[1])), 1 - easeInOut(span(s, plan.tilt.out[0], plan.tilt.out[1])))
  const matrix = viewMatrix({
    focus: { x: layout.home.x + travelAt(layout, plan, s) * layout.period.x, y: layout.home.y },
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
  radius: number
  /** Size of the tilted view relative to the flat one. */
  tiltedZoom: number
  logo: Rect
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** The camera's fastest moment on its way to the next tile, in shares of the way per second. */
  dash: number
  /** Where the customer's cursor waits, on the tile the loop starts on. */
  rest: Pt
  /** The team: where each one stands while the logo holds, in a corner of the tile, and where they stand to watch the pen, beside the logo. */
  team: { name: string; home: Pt; watch: Pt }[]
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
function composition(editor: Editor, logo: PreparedLogo, settings: Settings, plan: Plan): Layout {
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
  const mostH = 2 * (roomY - band)
  // tldraw's toolbar is interface: it stands at the bottom of the safe zone and the canvas passes under it. Where the
  // tile would end behind the toolbar, half covered, it ends a little higher, so that the toolbar lies over the gap
  // between two tiles, as wide above it as below. A 9:16 picture's tile is far taller: there the toolbar stands on it.
  const { toolbar } = frame
  const docked = toolbar ? 2 * (toolbar.y + toolbar.h / 2 - anchor.y) - gap : 0
  const maxH = docked <= mostH && docked >= mostH * 0.85 ? docked : mostH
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
  // The logo only has to stay out of the strip the flat view shows of the neighbours.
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
    .map((name, i) => {
      const tag = cursorReach(name).right
      // To watch, half the way in from the corner, or as near as the logo's clear space lets a cursor come.
      return { name, home: shift(home, place(spots[i], tag)), watch: shift(home, place({ x: spots[i].x * 0.5, y: spots[i].y * 0.5 }, tag)) }
    })

  // The eraser's way: down through the logo and, if there is a caption, into it. tldraw's eraser takes what its trail
  // touches. One stroke, or two for a lively hand: forth and back. The way is no longer than the hand may go in the
  // time the eraser is down; a calm hand stays well under the limit.
  const captionBox = { x: home.x - captionWidth / 2, y: logoBox.y + logoH + captionGap, w: captionWidth, h: captionHeight }
  const longest = (Math.min(SPEED.cap * 0.95, plan.limit * 1.06) * (plan.erase.to - plan.erase.from)) / (Math.PI / 2)
  const leg = longest / plan.erase.sweeps
  const endY = text ? captionBox.y + captionHeight / 2 : logoBox.y + logoH * 0.82
  const startY = Math.max(logoBox.y + logoH * 0.18, endY - longest * 0.85)
  const drop = (endY - startY) / plan.erase.sweeps
  const sweep = Math.min(logoW * 0.44, Math.sqrt(leg * leg - drop * drop) / 2)
  const path: Pt[] =
    plan.erase.sweeps === 1
      ? [
          { x: home.x - sweep, y: startY },
          { x: home.x + sweep, y: endY },
        ]
      : [
          { x: home.x - sweep, y: startY },
          { x: home.x + sweep, y: startY + drop },
          { x: home.x - sweep * 0.8, y: endY },
        ]
  const within = (point: Pt, box: Rect) => point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
  const firstTouch = (box: Rect) => {
    for (let step = 0; step <= 60; step++) if (within(pointOnPath(path, step / 60), box)) return step / 60
    return 1
  }

  // Tilted, the logo still takes about 30 % of the picture's width; a small mark is never shown larger than flat.
  const tiltedZoom = Math.min(1, Math.max(0.9, (0.3 * frame.width) / tiltedWidth({ w: logoW, h: logoH })))
  // The dash covers 70 % of the way, unless that is faster than content may move.
  const dash = Math.min(0.7 / dashTime(plan), (SPEED.cap * 0.95) / period.x)

  return {
    anchor,
    home,
    period,
    tiles,
    radius: Math.round(Math.min(w, h) * 0.07),
    tiltedZoom,
    logo: logoBox,
    caption: text ? { x: Math.round(home.x - captionWidth / 2), y: Math.round(logoBox.y + logoH + captionGap), w: captionWidth, size: captionSize } : null,
    dash,
    rest,
    team,
    wipe: { path, logoAt: firstTouch(logoBox), captionAt: text ? firstTouch(captionBox) : 1 },
  }
}

/** The customer's cursor takes the brand's colour, unless its name tag would not read in it. */
function customerColor(logo: PreparedLogo, settings: Settings): string {
  const usable = (hex: string) => {
    const l = luminance(hexToRgb(hex))
    return l < 0.6 && (settings.theme === 'light' || l > 0.04)
  }
  return [...logo.trace.colors, ...logo.brandColors].find(usable) ?? (settings.theme === 'light' ? '#1d1d1d' : '#4465e9')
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
