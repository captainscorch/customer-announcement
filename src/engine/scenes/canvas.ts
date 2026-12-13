import { createShapeId, type Editor, type TLScribble, type TLShapeId, type TLShapePartial } from 'tldraw'
import { hexToRgb, luminance, mix } from '../../lib/color'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { captionClick, captionShapes, planTyping } from '../caption'
import { fitLogo, type FittedLogo } from '../fit'
import { getFrame, isTall, logoSize, type Frame } from '../frame'
import { arc, arriving, CLEAR_SHARE, clearSpace, easeInOut, easeSine, glide, hand, leaving, lerpPt, partialLoop, pointOnLoop, pointOnPath, resolveFade, span, SPEED, TEMPO, travelTime } from '../motion'
import { cursorReach, NAME_TAG } from '../nametag'
import {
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
import { planStrokes, STROKE_WIDTH, type Stroke } from '../strokes'
import type { LogoTrace, Pt } from '../trace'
import type { Scene } from '../types'
import { project, releasePlane, setPlane, stageRect, viewMatrix, type Affine, type Rect, type TileLook } from './canvas-plane'
import { cutLogo, type Box } from './together/parts'

/**
 * Canvas: tldraw's website look. White canvas tiles float over a grey ground.
 * The loop rests flat on one tile with the finished logo, large and still,
 * the team in the corners of the tile and the customer's cursor beside the
 * logo: a guest on tldraw's canvas.
 *
 * Then the guest leaves, and the team makes the next one. The first of them
 * takes the eraser to the logo while the camera tilts into the isometric
 * view; as the eraser lifts, the camera travels exactly one tile on. The
 * other two draw the logo onto the blank tile ahead, each a part of it, at
 * the same time. The sketch resolves into the real logo as the camera
 * settles flat on it, and the guest comes in from the edge of the picture
 * and stops beside the finished logo.
 *
 * What the scene is about is the flight and the pens. Nobody carries, places
 * or resizes anything here: that is Together, and Canvas Plus, which is this
 * scene with Together's build on the tile ahead (`canvas-plus.ts`).
 *
 * The camera does most of its way before the first stroke and then only
 * glides, so the eye has a tile that holds still while the logo is drawn on
 * it. The move is most of the loop: the plane is tilted for about five
 * seconds, and the logo is drawn in three.
 *
 * While the logo stands, the team stands. The moves in that time are the
 * guest's, who arrives as the picture settles and leaves in the lead-in, and
 * the way of the one who erases over to the logo.
 *
 * Only one logo reads at a time. Two logos side by side would be the
 * customer's mark twice, one of them half drawn. Without a team there is
 * nobody to erase, and the logo fades by itself; with two, one erases and
 * one draws; one alone does both.
 *
 * The tile the camera lands on is the one it started from, one period later,
 * and `t → 1` shows what `t = 0` shows.
 *
 * Everything on the tiles is tldraw: draw shapes, an image shape, a line of
 * text, and collaborators that arrive as presence records. The tilt is not
 * tldraw: its camera pans and zooms and cannot turn. It is one matrix on
 * tldraw's shapes layer, see `canvas-plane.ts`, and the one film camera in
 * the styles.
 *
 * The tiles around the logo's are blank. A tile carries the customer's logo
 * or nothing: the one behind the camera had the logo that was erased, the
 * one ahead gets the new one.
 */

/**
 * The beats of the video, by speed setting, in seconds. Second 0 is the
 * poster frame: the finished logo, flat. The logo stands from `back` across
 * the loop's seam to `reset`: 2.6 s in a calm video, 2.3 s in a normal and
 * 2.0 s in a lively one.
 *
 * - `reset`: the eraser comes down, and is down for `erase` seconds. Pointer
 *   up removes what it touched, in one frame. A lively hand rubs twice,
 *   forth and back; the others take one stroke, a calm one a slower stroke.
 * - `tilt`: seconds the plane takes to tilt, and to come back flat, on
 *   tldraw's own camera curve. It begins a tenth of a second after the
 *   eraser came down, so the logo is erased while the picture turns: a third
 *   of the turn is done when a normal hand lifts the eraser, nearly all of it
 *   for a lively one. The plane is flat again at `back`.
 * - `draw`: the first stroke and the end of the last. A calm hand has the
 *   longest time for the logo and is still drawing when the plane starts to
 *   come back; a lively one is done early and leaves the finished logo
 *   tilted for a moment, with the team around it.
 * - `watchers`: how many of those who are not drawing come over to watch the
 *   pens instead of only coming along with the camera.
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
export interface Plan {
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
        tilt: { in: [erase.from + 0.1, erase.from + 0.1 + beats.tilt], out: [beats.back - beats.tilt, beats.back] },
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
export const RESOLVE = 0.4
/** Nothing of the team moves this close to the loop's seam, so the last frame and the first are one picture. */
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
export const ON_PLANE = 0.7
/** The eraser's hand keeps this share of its speed: the plane turns under it. */
const ERASING = 0.8
/** The second pen starts this long after the first, so the two are seen to set on one after the other. */
const STAGGER = 0.25
/** A pen with little to draw still takes this share of the time the other has: a part is not dashed off. */
const LEAST = 0.45
/** The guest comes into the picture this long before the plane is flat, and is at rest beside the logo soon after. */
const ARRIVE = 0.4

/** With a caption to write, the guest clicks this long before the plane is flat: the logo is there, and the line is written while the picture settles. */
const WRITE = 0.6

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
export const LOGO_ID = createShapeId('canvas-logo')
const CAPTION_ID = createShapeId('canvas-caption')

/** Layers: the sketch, parts of the logo, then the logo. */
const STROKE_LAYER = 1000
export const PART_LAYER = 15000
const LOGO_LAYER = 20000

/** What somebody holds in a frame, in the terms of tldraw's presence record. Boxes are on the page. */
export interface Act {
  selected: TLShapeId[]
  brush?: Rect | null
}

/** What one of the team does on the tile ahead. */
export interface Job {
  /** At work between these two: the cursor is where `at` says, on the page. */
  from: number
  to: number
  at(s: number): Pt
  /** Set out for the first point as late as the way allows, not as the eraser lifts: for a way that leads out of the picture. */
  late?: boolean
  /** The pace of the way to the first point. Defaults to `hand`. */
  pace?: (k: number) => number
  act?(s: number): Act | null
}

/** How the logo gets onto the tile ahead: the one thing Canvas and Canvas Plus differ in. */
export interface Build {
  /** The shapes on the tile ahead at second `s`, as long as the logo is not whole: sketch and parts. */
  shapes(s: number): TLShapePartial[]
  /** The real logo's opacity on the tile ahead, 0 – 1. */
  logo(s: number): number
  /** The second the logo is there to be read: the caption is written from then on. */
  whole: number
  /** Who does what: the first for whoever stands further left, the second for the other. One entry for one pair of hands. */
  jobs: (Job | null)[]
}

/** Where a build takes place. */
export interface Site {
  editor: Editor
  logo: PreparedLogo
  settings: Settings
  plan: Plan
  frame: Frame
  /** The whole picture in the editor's coordinates. */
  stage: Rect
  /** The logo's box on the tile ahead, on the page. */
  next: Rect
  fitted: FittedLogo
  /** How many of the team are free to build. */
  hands: 1 | 2
  /** The page as the picture shows it at second `q`. */
  view(q: number): Affine
}

/** A Canvas scene: the stage, the flight, the eraser and the guest, around a build. */
export function canvasScene(id: string, name: string, builder: (site: Site) => Build): Scene {
  return {
    id,
    name,
    // The scene's clock is the video's: it starts on the finished logo, and the eraser comes down at `BEATS.reset`.
    posterT: 0,

    apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
      const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
      const plan = PLANS[settings.speed]
      const { erase, travel, limit } = plan
      const layout = composition(editor, logo, settings, plan)
      const look = tileLook(editor, settings, layout.radius)
      const frame = getFrame(editor)
      const view = (q: number) => viewAt(layout, plan, q).matrix
      const { tilt, matrix } = viewAt(layout, plan, s)

      const here = layout.logo
      const next = { ...here, x: here.x + layout.period.x }
      const { team } = layout
      const seen = settings.showCursors

      // ── The cast: the first erases, the others build; one alone does both ──
      const wiper = seen && team.length ? 0 : -1
      const workers = team.length >= 3 ? [1, 2].sort((a, b) => team[a].home.x - team[b].home.x) : team.length === 2 ? [1] : team.length === 1 ? [0] : []
      const build = builder({
        editor,
        logo,
        settings,
        plan,
        frame,
        stage: stageRect(editor),
        next,
        fitted: fitLogo(logo, here.w, STROKE_WIDTH[settings.strokeSize] + 1),
        hands: workers.length === 1 ? 1 : 2,
        view,
      })
      const jobOf = (i: number) => build.jobs[workers.indexOf(i)] ?? null

      const shapes: TLShapePartial[] = build.shapes(s)

      // ── The eraser on the tile behind ──
      // A sweep of the hand: soft at both ends.
      const sweptAt = (q: number) => easeSine(span(q, erase.from, erase.to))
      const wipeAt = (q: number) => pointOnPath(layout.wipe.path, sweptAt(q))
      const wiping = wiper >= 0 && s >= erase.from && s < erase.to
      // tldraw's eraser takes a shape the moment its trail touches it and removes all of them on pointer up.
      const erasing: TLShapeId[] = []
      if (ERASE_DIM && wiping && sweptAt(s) >= layout.wipe.logoAt) erasing.push(LOGO_ID)
      if (ERASE_DIM && wiping && layout.caption && sweptAt(s) >= layout.wipe.captionAt) erasing.push(CAPTION_ID)

      // ── The real logo: on the tile behind until it is erased, on the next one once it is made ──
      const caption = settings.caption.trim()
      const ahead = s >= erase.to
      // The caption is written on the tile ahead once the logo is there, by the guest; done, caret and all, before the loop's seam.
      const captionAhead = layout.caption && { ...layout.caption, x: layout.caption.x + layout.period.x }
      const typing = captionAhead ? planTyping(caption, Math.max(travel.to - WRITE, build.whole + 0.1), LOOP_SECONDS - SEAM - 0.05) : null
      // Before the reset the logo stands on the tile the camera rests on. Nobody there to erase it: it fades in the eraser's time.
      const behind = s < erase.from ? 1 : wiper >= 0 ? 1 : 1 - easeSine(span(s, erase.from, erase.to))
      const logoOpacity = ahead ? build.logo(s) : behind
      // Below 1 % it is left out: Chrome composites a near-zero layer differently afterwards.
      if (logoOpacity >= 0.01) {
        shapes.push({ ...logoImageShape(editor, logo, ahead ? next : here, logoOpacity, orderKey(LOGO_LAYER)), id: LOGO_ID })
        if (layout.caption && !ahead) shapes.push(...captionShapes(CAPTION_ID, caption, layout.caption, 'black', null, s, orderKey(LOGO_LAYER + 1), logoOpacity))
      }
      if (captionAhead && ahead) shapes.push(...captionShapes(CAPTION_ID, caption, captionAhead, 'black', typing, s, orderKey(LOGO_LAYER + 1)))

      // ── Cursors ──
      const people: Collaborator[] = []
      const onward = (page: Pt, share: number) => ({ x: page.x + share * layout.period.x, y: page.y })
      /** `at` is where the cursor shows in the picture. It rides on the plane but stays upright. */
      const add = (id: string, name: string, color: string, at: Pt, scribbles: TLScribble[] = [], act: Act | null = null) => {
        // Outside the editor, or half across its edge, a cursor is left out.
        const shown = seen && !(at.x < 2 || at.y < 2 || at.x > frame.width - 14 || at.y > frame.height - 18)
        if (shown || scribbles.length || act) people.push({ id, name, color, cursor: shown ? at : null, scribbles, selectedShapeIds: act?.selected ?? [], brush: act?.brush ?? null })
      }

      // Everybody comes along with the camera, each a moment after the one before, so on the picture they hardly move.
      const ridingAt = (i: number, q: number) => onward(team[i].home, travelAt(layout, plan, q - FOLLOW * (i + 1)))
      // Whoever has nothing to build may come over to watch: the first `watchers` of them.
      const watching = new Map<number, number>()
      team.forEach((_, i) => {
        if (!jobOf(i) && watching.size < plan.watchers) watching.set(i, watching.size)
      })
      /** Where somebody without work is on the page: in their corner, which comes along with the camera, or beside the logo to watch. */
      const pageAt = (i: number, q: number): Pt => {
        const riding = ridingAt(i, q)
        const turn = watching.get(i)
        if (turn === undefined) return riding
        // A place beside the logo on the new tile, and back in the corner when the logo stands.
        const member = team[i]
        const beside = onward(member.watch, 1)
        const comes = plan.drawFrom + WATCH.after + turn * WATCH.every
        // The way there is the way on the tile and what the camera still has to go: whoever rides along is not on the new tile yet.
        const time = travelTime(ridingAt(i, comes), beside, 0.4, limit * ON_PLANE)
        const back = travelTime(member.home, member.watch, 0.4, limit * ON_PLANE)
        const goes = Math.min(plan.drawTo + turn * 0.15, travel.to - back)
        return lerpPt(riding, beside, hand(span(q, comes, comes + time)) - hand(span(q, goes, goes + back)))
      }

      // The one who erases: over to the logo in the lead-in, the eraser, back to the others.
      const wipeFrom = wiper >= 0 ? Math.max(SEAM, erase.from - travelTime(team[wiper].home, layout.wipe.path[0], undefined, limit)) : 0
      const lifted = wipeAt(erase.to)
      const wipedBack = wiper >= 0 ? erase.to + travelTime(lifted, team[wiper].home, 0.4, limit * ON_PLANE) : 0
      /** Where somebody shows in the picture who is not building. */
      const idle = (i: number, q: number): Pt => {
        const m = view(q)
        if (i === wiper && q >= wipeFrom && q < wipedBack) {
          if (q < erase.from) return project(m, glide(team[i].home, layout.wipe.path[0], span(q, wipeFrom, erase.from)))
          if (q < erase.to) return project(m, wipeAt(q))
          // From where the eraser lifted, which the camera leaves behind, to the corner that travels on with it.
          return arc(project(m, onward(lifted, travelAt(layout, plan, q))), project(m, pageAt(i, q)), hand(span(q, erase.to, wipedBack)), 0.1)
        }
        return project(m, pageAt(i, q))
      }
      /** Where somebody with a job shows: over to the first point across the picture, at work on the page, back to the others. */
      const working = (i: number, job: Job, q: number): Pt => {
        // Off as the eraser lifts; sooner only where the way is too long for that.
        const lift = i === wiper ? erase.to : erase.to - 0.05
        const first = project(view(job.from), job.at(job.from))
        const need = (from: number) => travelTime(idle(i, from), first, undefined, limit)
        // Whoever sets out late has come along with the camera in the meantime: the way is the one from where they are by then.
        const latest = () => job.from - need(Math.max(lift, job.from - need(lift) - 0.1)) - 0.1
        // Not before the eraser is down, unless the way is too long even for that: then as much sooner as it takes.
        const soonest = i === wiper ? lift : Math.max(SEAM + 0.05, Math.min(erase.from, job.from - need(erase.from)))
        const setOut = Math.min(job.from - 0.3, Math.max(soonest, job.late ? Math.max(lift, latest()) : Math.min(lift, job.from - need(lift))))
        if (q < setOut) return idle(i, q)
        if (q < job.from) return arc(idle(i, setOut), first, (job.pace ?? hand)(span(q, setOut, job.from)), 0.1)
        if (q < job.to) return project(view(q), job.at(q))
        // Back to the others, across the picture like the way there: from where the work ended to where their corner will be
        // by then. The plane is still settling, and a hand that rode on it would have its own speed and the plane's.
        const last = job.at(job.to)
        const parked = job.to + Math.min(1.1, travelTime(last, pageAt(i, job.to), 0.4, limit * ON_PLANE))
        if (q < parked) return arc(project(view(job.to), last), idle(i, parked), hand(span(q, job.to, parked)), 0.1)
        return idle(i, q)
      }

      team.forEach((member, i) => {
        const job = jobOf(i)
        const scribbles: TLScribble[] = []
        if (i === wiper) {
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
        const act = job && s >= job.from && s < job.to ? (job.act?.(s) ?? null) : null
        add(`team-${i}`, member.name, TEAM_COLORS[i % TEAM_COLORS.length], job ? working(i, job, s) : idle(i, s), scribbles, act)
      })

      // ── The guest: beside the logo while it stands, out of the picture while the team works ──
      if (seen) {
        // Flat, the camera shows the tile it rests on at the same place before and after the move.
        const rest = { x: layout.rest.x + layout.anchor.x - layout.home.x, y: layout.rest.y + layout.anchor.y - layout.home.y }
        const name = settings.customerName.trim()
        // Through the nearer side of the picture, a little above where they stood, and far enough that the name tag is gone.
        const right = rest.x >= frame.width / 2
        const door = { x: right ? frame.width + 10 : -(cursorReach(name).right + 10), y: rest.y - Math.min(70, frame.height * 0.08) }
        const way = travelTime(rest, door, 0.4, limit)
        const leaveFrom = SEAM + 0.05
        let at: Pt | null = rest
        if (s >= leaveFrom && s < leaveFrom + way) at = arc(rest, door, leaving(span(s, leaveFrom, leaveFrom + way)), 0.1)
        else if (s >= leaveFrom + way) {
          if (typing && captionAhead) {
            // With a caption to write: in to where its line will stand, a click with the text tool, a step aside to where
            // they will stand, and the keys. From the click on they are on the page, which is still settling.
            const line = captionClick(captionAhead)
            const seenLine = project(view(typing.click), line)
            const enterFrom = typing.click - travelTime(door, seenLine, 0.4, limit)
            const aside = typing.click + 0.1
            const step = travelTime(line, onward(layout.rest, 1), 0.3, limit * ON_PLANE)
            if (s < enterFrom) at = null
            else if (s < typing.click) at = arc(door, seenLine, arriving(span(s, enterFrom, typing.click)), -0.1)
            else at = project(matrix, lerpPt(line, onward(layout.rest, 1), hand(span(s, aside, aside + step))))
          } else {
            const enterFrom = Math.min(travel.to - ARRIVE, LOOP_SECONDS - SEAM - 0.05 - way)
            if (s < enterFrom) at = null
            else if (s < enterFrom + way) at = arc(door, rest, arriving(span(s, enterFrom, enterFrom + way)), -0.1)
          }
        }
        if (at) add('customer', name, customerColor(logo, settings), at)
      }

      writeFrame(editor, () => {
        // tldraw's camera never moves here: the scene's camera is the plane's matrix.
        setCamera(editor, { x: 0, y: 0 })
        setShapes(editor, shapes)
        // tldraw dims a shape that is being erased. The state is the viewer's own; tldraw has none for a collaborator's eraser.
        editor.setErasingShapes(erasing)
        // The hand: this canvas is being looked at and moved, the drawing is the team's.
        setTool(editor, 'hand')
        setScribbles(editor, [])
        // tldraw's hand cursor would be painted at the local pointer; keep it out of the picture.
        setPointer(editor, { x: -4000, y: -4000 })
      })
      setCollaborators(editor, people)
      setPlane(editor, matrix, layout.tiles, look, tilt, layout.anchor, toolbarAt(layout, plan, frame, stageRect(editor), s))
    },

    // The plane is this scene's own; the next scene gets tldraw's flat canvas back.
    leave: releasePlane,
  }
}

/** How long the toolbar of the tile behind takes to go, if it is still in the picture when the one ahead comes in. */
const BAR_FADE = 0.2

/**
 * The one toolbar of the picture: each tile is a screen of the app, and the toolbar lies on a tile, flat on it, at the
 * bottom middle, where tldraw puts it. It goes with the tile behind as the camera sets off and comes in from the right
 * with the tile ahead, where it stays. It changes tiles the moment the one ahead would first show at the picture's
 * edge; if the one behind is still in the picture then, it fades out just before. So two never show at once.
 */
function toolbarAt(layout: Sight, plan: Plan, frame: Frame, stage: Rect, s: number): { at: Pt; opacity: number } {
  const behind = layout.home
  const ahead = { x: layout.home.x + layout.period.x, y: layout.home.y }
  const at = (tile: Pt, q: number) => project(viewAt(layout, plan, q).matrix, tile)
  const bar = frame.toolbar
  if (!bar) return { at: at(s < plan.travel.from ? behind : ahead, s), opacity: 1 }
  const switchAt = toolbarSwitch(layout, plan, bar, stage)
  if (s >= switchAt) return { at: at(ahead, s), opacity: 1 }
  return { at: at(behind, s), opacity: 1 - easeSine(span(s, switchAt - BAR_FADE, switchAt)) }
}

/** The first moment the toolbar on the tile ahead would reach into the picture. A few hundred matrices: cheap enough per frame. */
function toolbarSwitch(layout: Sight, plan: Plan, bar: Rect, stage: Rect): number {
  const offsets = [
    { x: bar.x, y: bar.y },
    { x: bar.x + bar.w, y: bar.y },
    { x: bar.x, y: bar.y + bar.h },
    { x: bar.x + bar.w, y: bar.y + bar.h },
  ].map((p) => ({ x: p.x - layout.anchor.x + layout.period.x, y: p.y - layout.anchor.y }))
  let found = plan.travel.to
  for (let q = plan.travel.from; q < plan.travel.to; q += TICK) {
    const { matrix } = viewAt(layout, plan, q)
    const corners = offsets.map((o) => project(matrix, { x: layout.home.x + o.x, y: layout.home.y + o.y }))
    const left = Math.min(...corners.map((p) => p.x))
    const top = Math.min(...corners.map((p) => p.y))
    const bottom = Math.max(...corners.map((p) => p.y))
    if (left < stage.x + stage.w && bottom > stage.y && top < stage.y + stage.h) {
      found = q
      break
    }
  }
  return found
}

// ─────────────────────────── The build of Canvas: two pens ───────────────────────────

/** The draw shapes of a plan of strokes at second `s`: one real draw shape per contour, grown by progress. */
export function strokeShapes(shapes: TLShapePartial[], strokes: Stroke[], s: number, opacity: number, origin: Pt, count: number) {
  // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
  if (opacity < 0.01) return
  for (const stroke of strokes) {
    if (s < stroke.drawFrom) continue
    const done = s >= stroke.drawTo
    const points = done ? stroke.contour.points : partialLoop(stroke.contour.points, stroke.progress(s))
    shapes.push({
      id: strokeId(stroke.index),
      type: 'draw',
      x: origin.x,
      y: origin.y,
      // Counters sit above every outline, islands above every counter.
      index: orderKey(STROKE_LAYER + stroke.contour.depth * count + stroke.index),
      opacity,
      props: drawProps(points, stroke.styleAt(s), done),
    })
  }
}
export const strokeId = (index: number) => createShapeId(`canvas-stroke-${index}`)

/** Where the pen of a plan of strokes is at second `s`, relative to the logo: on a stroke, on its way to the next, or where it last lifted off. */
export function penAt(strokes: Stroke[], s: number): Pt {
  let at = strokes[0]?.contour.points[0] ?? { x: 0, y: 0 }
  for (const stroke of strokes) {
    if (s < stroke.travelFrom) break
    const start = stroke.contour.points[0]
    if (s < stroke.drawFrom) at = stroke.from ? lerpPt(stroke.from, start, stroke.way(s)) : start
    else if (s < stroke.drawTo) at = pointOnLoop(stroke.contour.points, stroke.progress(s))
    // A contour is a closed loop: the pen lifts off where it set on.
    else at = start
  }
  return at
}

/** A job for a pen: the strokes of a plan, on the logo at `origin`. */
export function penJob(strokes: Stroke[], origin: (s: number) => Pt, from: number, to: number): Job {
  return {
    from,
    to,
    at(s) {
      const o = origin(s)
      const p = penAt(strokes, s)
      return { x: o.x + p.x, y: o.y + p.y }
    },
  }
}

/**
 * Two pens, each a part of the logo, at the same time. The one with more to
 * draw has the whole time; the other starts a moment later and is done
 * sooner, by the share of the work, so both draw at about the same pace. Then
 * the sketch resolves into the real logo.
 */
export function sketchBuild(site: Site): Build {
  const { fitted, settings, plan, next, logo } = site
  const count = fitted.contours.length
  const groups = site.hands === 2 ? halves(logo.trace) : [{ contours: fitted.contours.map((_, index) => index), box: null }]
  const work = groups.map((group) => group.contours.reduce((sum, index) => sum + fitted.contours[index].length, 0))
  const lead = work.indexOf(Math.max(...work))
  const plans = groups.map((group, k) => {
    const from = k === lead ? plan.drawFrom : plan.drawFrom + STAGGER
    const to = k === lead ? plan.drawTo : from + Math.max(LEAST, work[k] / (work[lead] || 1)) * (plan.drawTo - from)
    return { from, to, strokes: planStrokes(fitted, settings, { from, to, indices: group.contours }) }
  })
  const fadeAt = (s: number) => resolveFade(span(s, plan.drawTo, plan.drawTo + RESOLVE))
  return {
    shapes(s) {
      const shapes: TLShapePartial[] = []
      for (const { strokes } of plans) strokeShapes(shapes, strokes, s, fadeAt(s).sketch, next, count)
      return shapes
    },
    logo: (s) => (s >= plan.drawTo ? fadeAt(s).logo : 0),
    whole: plan.drawTo + RESOLVE * 0.7,
    jobs: plans.map(({ strokes, from, to }) => (strokes.length ? penJob(strokes, () => next, from, to) : null)),
  }
}

/** A part of the logo for one pair of hands. `box` is its ink as fractions of the logo, if the logo has a gap around it. */
export interface Half {
  contours: number[]
  box: Box | null
}

const halved = new WeakMap<LogoTrace, Half[]>()

/**
 * The logo in two parts of whole shapes, the left or upper one first; one
 * part for a logo that is a single shape. Cut where the logo has a gap
 * (`cutLogo`, with two of its three parts taken together for the more even
 * split). A logo without a gap, a mark of several shapes that reach into each
 * other, is divided by shapes: the ones further left, up to half the line
 * there is to draw, and the rest. Nothing is cut through: every outline stays
 * with what it encloses.
 */
export function halves(trace: LogoTrace): Half[] {
  const hit = halved.get(trace)
  if (hit) return hit
  const centre = (box: Box) => box.x + box.w / 2 + (box.y + box.h / 2) * 0.01
  const parts = [...cutLogo(trace)].sort((a, b) => centre(a.box) - centre(b.box))
  const join = (a: Box, b: Box): Box => {
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
  }
  const apart = (a: Box, b: Box) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
  let out: Half[] = []
  if (parts.length === 2) out = parts.map(({ contours, box }) => ({ contours, box }))
  if (parts.length === 3) {
    // Two of the three together, where the two boxes as one keep clear of the third.
    const ways = [
      { alone: 0, pair: [1, 2] },
      { alone: 2, pair: [0, 1] },
      { alone: 1, pair: [0, 2] },
    ]
      .map(({ alone, pair }) => ({ alone, pair, box: join(parts[pair[0]].box, parts[pair[1]].box), uneven: Math.abs(parts[alone].share - 0.5) }))
      .filter((way) => apart(way.box, parts[way.alone].box))
      .sort((a, b) => a.uneven - b.uneven)
    const way = ways[0]
    if (way) {
      const pair: Half = { contours: way.pair.flatMap((index) => parts[index].contours).sort((a, b) => a - b), box: way.box }
      const alone: Half = { contours: parts[way.alone].contours, box: parts[way.alone].box }
      out = centre(alone.box!) < centre(pair.box!) ? [alone, pair] : [pair, alone]
    }
  }
  if (!out.length) {
    // By shapes: every outline with what it encloses, left to right.
    const shapes = new Map<number, { contours: number[]; left: number; length: number }>()
    trace.contours.forEach((contour, index) => {
      let root = index
      while (trace.contours[root].parent >= 0) root = trace.contours[root].parent
      let shape = shapes.get(root)
      if (!shape) shapes.set(root, (shape = { contours: [], left: Math.min(...trace.contours[root].points.map((p) => p.x)), length: 0 }))
      shape.contours.push(index)
      shape.length += contour.length
    })
    const ordered = [...shapes.values()].sort((a, b) => a.left - b.left)
    const total = ordered.reduce((sum, shape) => sum + shape.length, 0)
    // The cut after the shape that brings the left part nearest to half the line.
    let cut = 0
    let best = Infinity
    let sum = 0
    for (let i = 0; i < ordered.length - 1; i++) {
      sum += ordered[i].length
      if (Math.abs(sum - total / 2) < best) {
        best = Math.abs(sum - total / 2)
        cut = i + 1
      }
    }
    const side = (from: number, to: number): Half => ({ contours: ordered.slice(from, to).flatMap((shape) => shape.contours).sort((a, b) => a - b), box: null })
    out = cut ? [side(0, cut), side(cut, ordered.length)] : [{ contours: trace.contours.map((_, index) => index), box: null }]
  }
  halved.set(trace, out)
  return out
}

export const canvas: Scene = canvasScene('canvas', 'Canvas', sketchBuild)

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
/** What the camera's way reads of a layout. */
type Sight = Pick<Layout, 'home' | 'anchor' | 'period' | 'tiltedZoom' | 'dash'>

function travelAt(layout: Pick<Layout, 'dash'>, plan: Plan, s: number): number {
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
function viewAt(layout: Sight, plan: Plan, s: number) {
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
  /** Where the guest, the customer's cursor, stands while the logo holds, on the tile the loop starts on. */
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
  const maxH = 2 * (roomY - band)
  // Even numbers, so half a period is a whole pixel and the flat frames stay crisp.
  const w = even(Math.min(2 * (roomX - band), maxH * 1.7))
  const h = even(Math.min(maxH, w / 0.62))
  // tldraw's toolbar is interface: it stands at the bottom of the safe zone and the canvas passes under it. At rest it
  // stands on the logo's tile, not across the gap to the tile below: where the tile would end behind the toolbar or
  // above it, the tile reaches down past it. Its upper edge stays, so everything on it keeps its place. A 9:16
  // picture's tile is far taller: there the toolbar stands on it anyway.
  const { toolbar } = frame
  const reach = toolbar ? toolbar.y + toolbar.h + Math.max(10, gap * 0.35) : 0
  const deeper = even(Math.max(0, reach - (anchor.y + h / 2)))
  const period = { x: w + even(gap), y: h + deeper + even(gap) }
  const home = { x: anchor.x - period.x / 2, y: anchor.y }

  const tiles: Rect[] = []
  for (let row = -4; row <= 4; row++) {
    for (let column = -4; column <= 6; column++) {
      tiles.push({ x: home.x + column * period.x - w / 2, y: home.y + row * period.y - h / 2, w, h: h + deeper })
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
  // What the tile has for the logo, the caption and whoever rests above and below them: from its upper edge to the
  // toolbar, which stands on it. Somebody with a name tag fits above the logo's clear space and somebody below it.
  const room = { top: Math.max(anchor.y - h / 2 + 10, safe.y), bottom: Math.min(anchor.y + h / 2 + deeper - 8, toolbar ? toolbar.y - 8 : safe.y + safe.h) }
  const resting = NAME_TAG.top + NAME_TAG.height + 4
  const roomH = (room.bottom - room.top - 2 * resting - captionHeight - captionGap) / (1 + 2 * CLEAR_SHARE)
  const fit = Math.min(1, clearW / base.w, (Math.min(inner.h, freeH) - captionHeight - captionGap) / base.h, roomH / base.h)
  const logoW = base.w * fit
  const logoH = base.h * fit
  const block = logoH + captionGap + captionHeight
  // Logo and caption stand in the middle of that, as they stand in the middle of what is free in the other scenes: a
  // little above the tile's middle, as much as the toolbar takes of it.
  const lift = Math.round(Math.max(0, Math.min(40, anchor.y - (room.top + room.bottom) / 2)))
  const top = -block / 2 - lift
  const bottom = block / 2 - lift
  const logoBox = { x: Math.round(home.x - logoW / 2), y: Math.round(home.y + top), w: logoW, h: logoH }
  const captionWidth = Math.min(inner.w, 560)

  // The cursors wait on the tile, outside the logo's clear space and clear of tldraw's UI.
  const reachX = Math.min(w / 2 - 44, safe.x + safe.w - anchor.x - 70)
  const reachY = Math.min(h / 2 - 30, freeH / 2 - 8)
  const clear = clearSpace({ h: logoH })
  const TAG_BELOW = NAME_TAG.top + NAME_TAG.height
  /** Whether a cursor at `spot` (from the tile's centre) and its name tag, `tag` wide, keep out of the logo's clear space. */
  const offLogo = (spot: Pt, tag: number) => spot.x + tag < -logoW / 2 - clear || spot.x > logoW / 2 + clear || spot.y + TAG_BELOW < top - clear || spot.y > bottom + clear
  /** Whether cursor and tag are on the tile, in the picture and off the badge and the license notice. */
  const onTile = (spot: Pt, tag: number) => {
    const at = { x: anchor.x + spot.x, y: anchor.y + spot.y }
    const inside = Math.abs(spot.x) <= w / 2 - 14 && spot.x + tag <= w / 2 - 8 && spot.y >= -h / 2 + 10 && spot.y + TAG_BELOW <= h / 2 + deeper - 8
    // Above the toolbar, which lies over whatever stands where it is.
    const overBar = toolbar !== null && at.y + TAG_BELOW > toolbar.y - 6 && at.x + tag > toolbar.x - 8 && at.x < toolbar.x + toolbar.w + 8
    const seen = at.x >= safe.x && at.x + tag <= safe.x + safe.w && at.y >= safe.y && at.y + TAG_BELOW <= safe.y + safe.h + 12 && !overBar
    const free = frame.reserved.every((box) => at.x + tag < box.x - 6 || at.x > box.x + box.w + 6 || at.y + TAG_BELOW < box.y - 6 || at.y > box.y + box.h + 6)
    return inside && seen && free
  }
  // Tilted, the logo still takes about 30 % of the picture's width; a small mark is never shown larger than flat.
  const tiltedZoom = Math.min(1, Math.max(0.9, (0.3 * frame.width) / tiltedWidth({ w: logoW, h: logoH })))
  // The dash covers 70 % of the way, unless that is faster than content may move.
  const dash = Math.min(0.7 / dashTime(plan), (SPEED.cap * 0.95) / period.x)
  // Whoever rests on the board is carried along when it turns, the faster the further from its middle they stand.
  const sight: Sight = { home, anchor, period, tiltedZoom, dash }
  const carried = (spot: Pt, lag: number) => {
    let peak = 0
    let last: Pt | null = null
    for (let q = plan.erase.from; q <= plan.travel.to + 0.1; q += 1 / 30) {
      const at = project(viewAt(sight, plan, q).matrix, { x: home.x + spot.x + travelAt(sight, plan, q - lag) * period.x, y: home.y + spot.y })
      if (last) peak = Math.max(peak, Math.hypot(at.x - last.x, at.y - last.y) * 30)
      last = at
    }
    return peak
  }
  /** Where somebody rests already, cursor and name tag. */
  const taken: Rect[] = []
  const apart = (spot: Pt, tag: number) => taken.every((box) => spot.x + tag + 8 < box.x || spot.x > box.x + box.w + 8 || spot.y + TAG_BELOW + 6 < box.y || spot.y > box.y + box.h + 6)
  /**
   * The nearest place to `wish` that keeps out of the clear space: up or down first, then to a side, and along the
   * logo's edge where somebody stands there already or the turning board would carry a cursor faster than one may go.
   */
  const place = (wish: Pt, tag: number, rests = false, lag?: number): Pt => {
    const good = (spot: Pt) => offLogo(spot, tag) && onTile(spot, tag) && (!rests || apart(spot, tag)) && (lag === undefined || carried(spot, lag) <= SPEED.cap * 0.97)
    // In its corner, but above the toolbar where the toolbar takes the tile's width.
    const raised = { x: wish.x, y: toolbar ? Math.min(wish.y, toolbar.y - 8 - TAG_BELOW - anchor.y) : wish.y }
    const above = { x: wish.x, y: top - clear - TAG_BELOW - 2 }
    const below = { x: wish.x, y: bottom + clear + 2 }
    const left = { x: -logoW / 2 - clear - tag - 2, y: raised.y }
    const right = { x: logoW / 2 + clear + 2, y: raised.y }
    const ways = [wish, raised, wish.y < 0 ? above : below, wish.x < 0 ? left : right, wish.y < 0 ? below : above, wish.x < 0 ? right : left]
    const along = [above, below].flatMap((spot) => [0.2, 0.4, 0.6, 0.8, 1].flatMap((k) => [{ x: wish.x + (wish.x < 0 ? k : -k) * w * 0.5, y: spot.y }, { x: wish.x - (wish.x < 0 ? k : -k) * w * 0.5, y: spot.y }]))
    const spot = ways.find(good) ?? along.find(good) ?? (offLogo(raised, tag) ? raised : ways[2])
    if (rests) taken.push({ x: spot.x, y: spot.y, w: tag, h: TAG_BELOW })
    return spot
  }

  // The customer's cursor waits below the logo's right end, its name tag inside the tile and above the tldraw badge.
  const customerTag = cursorReach(settings.customerName.trim()).right
  const rest = shift(
    home,
    place({ x: Math.min(logoW / 2 + 14, w / 2 - 20 - customerTag), y: Math.min(bottom + clear + 6, reachY - 44) }, customerTag, true),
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
      return { name, home: shift(home, place(spots[i], tag, true, FOLLOW * (i + 1))), watch: shift(home, place({ x: spots[i].x * 0.5, y: spots[i].y * 0.5 }, tag)) }
    })

  // The eraser's way: down through the logo and, if there is a caption, into it. tldraw's eraser takes what its trail
  // touches. One stroke, or two for a lively hand: forth and back. The way is no longer than the hand may go in the
  // time the eraser is down, less what the turning plane adds to it; a calm hand stays well under the limit.
  const captionBox = { x: home.x - captionWidth / 2, y: logoBox.y + logoH + captionGap, w: captionWidth, h: captionHeight }
  const longest = (Math.min(SPEED.cap * 0.95, plan.limit * 1.06) * ERASING * (plan.erase.to - plan.erase.from)) / (Math.PI / 2)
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

/** The shadow of a tile in the flat picture, in CSS pixels: how far it is blurred and how far it falls. */
const LIGHT_SHADOW = { blur: 30, offset: 10 }
/**
 * On the dark ground a shadow is short and tight. The ground is nearly black
 * (11 of 255), so the whole shadow has six levels of grey to fade through.
 * Blurred as wide as the light one (30 px flat, 77 px tilted) every level was
 * a band ten to thirty pixels wide, with an edge one can see: lighter wedges
 * in the gaps between the tiles, which moved along a tile's edge whenever the
 * tilt changed the blur. At a fifth of the width a level is a pixel or two,
 * and the shadow is a soft edge again. The light ground has thirty levels for
 * the same fade and keeps the long shadow.
 */
const DARK_SHADOW = { blur: 6, offset: 4 }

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
            color: `rgba(${ink}, ${dark ? 0.55 : 0.16})`,
            contact: `rgba(${ink}, ${dark ? 0.4 : 0.1})`,
            ...(dark ? DARK_SHADOW : LIGHT_SHADOW),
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
