import { createShapeId, type Editor, type TLScribble, type TLShapeId, type TLShapePartial } from 'tldraw'
import { mix } from '../../lib/color'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import { captionClick, captionShapes, planTyping } from '../caption'
import { fitLogo, type FittedLogo } from '../fit'
import { getFrame, isTall, logoSize, type Frame } from '../frame'
import { arc, CLEAR_SHARE, clearSpace, easeSine, glide, hand, lerpPt, PEAK, pointOnPath, resolveFade, span, SPEED, TEMPO, travelTime } from '../motion'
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
import { PEN_LIMIT, planStrokes, STROKE_WIDTH, type Stroke } from '../strokes'
import { breakIn, type LogoTrace, type Pt, type WordBreak } from '../trace'
import type { Scene } from '../types'
import { project, releasePlane, setPlane, stageRect, viewMatrix, type Affine, type Rect, type TileLook } from './canvas-plane'
import type { Box } from './together/parts'

/**
 * Canvas: tldraw's website look. White canvas tiles float over a grey ground.
 * The loop rests flat on one tile with the finished logo, large and still,
 * and the team in the corners of the tile. No cursor carries the customer's
 * name: the logo says whose it is, and a cursor named after the company would
 * read as if the company had drawn it.
 *
 * Then the team makes the next one. The first of them takes the eraser to
 * the logo while the camera tilts into the isometric view; as the eraser
 * lifts, the camera travels exactly one tile on. All three draw the logo onto
 * the blank tile ahead, each a part of it, at the same time, the one who
 * erased as well: nobody stands by. The sketch resolves into the real logo as
 * the camera settles flat on it. A caption is typed by whoever is done first.
 *
 * What the scene is about is the flight and the pens. Nobody carries, places
 * or resizes anything here: that is Together, and Canvas Plus, which is this
 * scene with Together's build on the tile ahead (`canvas-plus.ts`).
 *
 * The camera's way is one move from rest to rest that sets off with the
 * tilt, on the hand curve: no jump in speed or acceleration anywhere, and
 * the tile holds still while the logo is drawn on it. The plane is tilted
 * for about five seconds, and the logo is drawn in three. The first stroke
 * waits until the camera is over the tile and its toolbar is there.
 *
 * While the logo stands, the team stands. The moves in that time are the
 * typist's, if there is a caption, and the way of the one who erases over to
 * the logo.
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
 *   the hand curve, as the way is. It begins a tenth of a second after the
 *   eraser came down, together with the way, so the logo is erased while the
 *   picture turns and sets off. The plane is flat again at `back`.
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
   * The way to the next tile: one move from rest to rest on the hand curve,
   * which starts and ends with no speed and no acceleration. It sets off with
   * the tilt, so the two begin as one, and takes as long as content on the
   * canvas needs to stay under 60 px per frame of a 1080p export (`Layout.move`).
   * Then the tile stands still under the pens until the plane comes back flat
   * at `to`.
   */
  travel: { from: number; to: number }
  drawFrom: number
  drawTo: number
  watchers: number
  /** How fast a cursor travels at this speed setting, in CSS pixels per second at its peak. */
  limit: number
}

const PLANS = Object.fromEntries(
  Object.entries(BEATS).map(([speed, beats]): [string, Plan] => {
    const erase = { from: beats.reset, to: beats.reset + beats.erase, sweeps: beats.sweeps }
    const from = erase.from + 0.1
    return [
      speed,
      {
        speed: speed as Settings['speed'],
        erase,
        tilt: { in: [erase.from + 0.1, erase.from + 0.1 + beats.tilt], out: [beats.back - beats.tilt, beats.back] },
        travel: { from, to: beats.back },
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
 * colour at 10 % opacity, and then the shape is gone. Kept on purpose:
 * without the dim the trail is a hairline and the logo disappears without a
 * visible cause.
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
export const STAGGER = 0.25
/** With a caption to write, the typist clicks this long before the plane is flat: the logo is there, and the line is written while the picture settles. */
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

/** Layers: the sketch, then the logo. */
const STROKE_LAYER = 1000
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
  /** Who does what, from whoever stands furthest left to whoever stands furthest right. One entry for one pair of hands. */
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
  hands: 1 | 2 | 3
  /** The page as the picture shows it at second `q`. */
  view(q: number): Affine
  /** The grid of tiles, for what lies on the neighbours. */
  grid: Grid
}

/** The grid of tiles in the editor's coordinates, for a scene that puts something on the neighbours. */
export interface Grid {
  /** The middle of the tile the loop starts on. */
  home: Pt
  period: Pt
  /** One tile, without the part that reaches past the toolbar. */
  tile: { w: number; h: number }
}

/** What a Canvas scene may add to the stage besides its build. */
export interface SceneOptions {
  /**
   * Shapes on the neighbouring tiles, the same in every frame. The camera travels one tile per loop, so a row's
   * tiles must all carry the same, and the row of the logo stays blank: that is what makes `t → 1` show `t = 0`.
   */
  scenery?: (grid: Grid, settings: Settings) => TLShapePartial[]
  /** In 9:16, how much of the picture's safe width the tilted logo takes, instead of the 30 % of every other format. */
  tallTilt?: number
}

/** A Canvas scene: the stage, the flight, the eraser and the caption, around a build. */
export function canvasScene(id: string, name: string, builder: (site: Site) => Build, options: SceneOptions = {}): Scene {
  return {
    id,
    name,
    // The scene's clock is the video's: it starts on the finished logo, and the eraser comes down at `BEATS.reset`.
    posterT: 0,

    apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
      const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
      const beats = PLANS[settings.speed]
      const frame = getFrame(editor)
      // Nobody on the tile ahead picks up a tool before its toolbar is there, whole and in the picture. A 9:16 view
      // zoomed in for a tall or compact logo can keep that toolbar out of the picture until the camera has landed, past
      // the time for drawing: the zoom is then taken back until the toolbar is there when the drawing is due.
      const { layout, bar } = tallComposition(editor, logo, settings, beats, frame, options.tallTilt)
      const plan = { ...beats, drawFrom: Math.max(beats.drawFrom, bar.appears + BAR_APPEAR.time + BAR_BEFORE) }
      const { erase, travel, limit } = plan
      const look = tileLook(editor, settings, layout)
      const view = (q: number) => viewAt(layout, plan, q).matrix
      const { tilt, matrix } = viewAt(layout, plan, s)

      const here = layout.logo
      const next = { ...here, x: here.x + layout.period.x }
      const { team } = layout
      const seen = settings.showCursors

      // ── The cast: the first erases, and everybody builds, the one who erased too ──
      const wiper = seen && team.length ? 0 : -1
      const workers = team.map((_, i) => i).sort((a, b) => team[a].home.x - team[b].home.x)
      // The first job may have to set out while the eraser is still down (Canvas Plus fetches from outside the picture):
      // whoever erases takes the next one.
      if (workers.length >= 3 && workers[0] === wiper) workers.splice(0, 2, workers[1], workers[0])
      const build = builder({
        editor,
        logo,
        settings,
        plan,
        frame,
        stage: stageRect(editor),
        next,
        fitted: fitLogo(logo, here.w, STROKE_WIDTH[settings.strokeSize] + 1),
        hands: workers.length >= 3 ? 3 : workers.length === 1 ? 1 : 2,
        view,
        grid: { home: layout.home, period: layout.period, tile: layout.tile },
      })
      const jobOf = (i: number) => build.jobs[workers.indexOf(i)] ?? null

      const shapes: TLShapePartial[] = [...(options.scenery?.({ home: layout.home, period: layout.period, tile: layout.tile }, settings) ?? []), ...build.shapes(s)]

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
      // The caption is written on the tile ahead once the logo is there, by whoever of the team is done first: a click
      // with the text tool where its line will stand, then back to their place while the keys go on. Done, caret and
      // all, before the loop's seam.
      const captionAhead = layout.caption && { ...layout.caption, x: layout.caption.x + layout.period.x }
      const typist = captionAhead && seen ? workers.filter((i) => jobOf(i)).sort((a, b) => jobOf(a)!.to - jobOf(b)!.to)[0] ?? -1 : -1
      const line = captionAhead ? captionClick(captionAhead) : null
      const typistJob = typist >= 0 ? jobOf(typist)! : null
      const reach = typistJob && line ? typistJob.to + travelTime(project(view(typistJob.to), typistJob.at(typistJob.to)), project(view(travel.to), line), 0.4, limit) + 0.05 : 0
      const typing = captionAhead ? planTyping(caption, Math.max(travel.to - WRITE, build.whole + 0.1, reach), LOOP_SECONDS - SEAM - 0.05) : null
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
          return arc(project(m, onward(lifted, travelAt(layout, plan, q) - travelAt(layout, plan, erase.to))), project(m, pageAt(i, q)), hand(span(q, erase.to, wipedBack)), 0.1)
        }
        return project(m, pageAt(i, q))
      }
      /** Where somebody with a job shows: over to the first point across the picture, at work on the page, back to the others. */
      const working = (i: number, job: Job, q: number): Pt => {
        // Off as the eraser lifts; sooner only where the way is too long for that.
        const lift = i === wiper ? erase.to : erase.to - 0.05
        const first = project(view(job.from), job.at(job.from))
        const need = (from: number) => travelTime(idle(i, from), first, undefined, limit)
        // Whoever sets out late has come along with the camera in the meantime: the way is the one from where they are by
        // then. The latest start from which the way takes no more than the time left, searched back frame by frame.
        const latest = () => {
          let q = job.from - 0.3
          while (q > lift && need(q) * 1.05 > job.from - q) q -= 1 / 30
          return q
        }
        // Not before the eraser is down, unless the way is too long even for that: then as much sooner as it takes.
        const soonest = i === wiper ? lift : Math.max(SEAM + 0.05, Math.min(erase.from, job.from - need(erase.from)))
        const setOut = Math.min(job.from - 0.3, Math.max(soonest, job.late ? Math.max(lift, latest()) : Math.min(lift, job.from - need(lift))))
        if (q < setOut) return idle(i, q)
        if (q < job.from) return arc(idle(i, setOut), first, (job.pace ?? hand)(span(q, setOut, job.from)), 0.1)
        if (q < job.to) return project(view(q), job.at(q))
        if (i === typist && typing && line) {
          // Over to where the caption's line will stand, a click, and home while the keys go on.
          const last = project(view(job.to), job.at(job.to))
          const target = project(view(typing.click), line)
          const setOff = Math.max(job.to, typing.click - travelTime(last, target, 0.4, limit) - 0.05)
          if (q < setOff) return last
          if (q < typing.click) return arc(last, target, hand(span(q, setOff, typing.click)), 0.1)
          const aside = typing.click + 0.1
          const home = onward(team[i].home, 1)
          const step = travelTime(line, home, 0.3, limit * ON_PLANE)
          return project(view(q), lerpPt(line, home, hand(span(q, aside, Math.min(aside + step, LOOP_SECONDS - SEAM)))))
        }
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

      writeFrame(editor, () => {
        // tldraw's camera never moves here: the scene's camera is the plane's matrix.
        setCamera(editor, { x: 0, y: 0 })
        setShapes(editor, shapes)
        // tldraw dims a shape that is being erased. The state is the viewer's own; tldraw has none for a collaborator's eraser.
        editor.setErasingShapes(erasing)
        // The viewer moves the canvas with the trackpad, which needs no tool and no drag: the select tool stays in hand.
        // The hand tool would claim a drag that no pointer in the picture makes.
        setTool(editor, 'select')
        setScribbles(editor, [])
        // tldraw's hand cursor would be painted at the local pointer; keep it out of the picture.
        setPointer(editor, { x: -4000, y: -4000 })
      })
      setCollaborators(editor, people)
      setPlane(editor, matrix, layout.tiles, look, tilt, layout.anchor, toolbarAt(layout, plan, s, bar))
    },

    // The plane is this scene's own; the next scene gets tldraw's flat canvas back.
    leave: releasePlane,
  }
}

/** The toolbar leaves this quickly as the eraser lifts and the camera sets off. */
const BAR_LEAVE = 0.15
/** It appears in this long, rising this far: 10 px of a 1080p export, in CSS pixels of the stage. */
const BAR_APPEAR = { time: 0.25, rise: 10 / 1.5 }
/** It is whole at least this long before anybody on the tile ahead sets to work. */
const BAR_BEFORE = 0.1
const easeOut = (v: number) => 1 - (1 - v) ** 3

/** Where a corner of tldraw's toolbar is in the picture when the toolbar lies on the tile whose middle is at `at`. */
function barCorners(bar: Rect, matrix: Affine, pivot: Pt, at: Pt, rise = 0): Pt[] {
  return [
    { x: bar.x, y: bar.y },
    { x: bar.x + bar.w, y: bar.y },
    { x: bar.x, y: bar.y + bar.h },
    { x: bar.x + bar.w, y: bar.y + bar.h },
  ].map((p) => {
    const x = p.x - pivot.x
    const y = p.y - pivot.y
    return { x: matrix.a * x + matrix.c * y + at.x, y: matrix.b * x + matrix.d * y + at.y + rise }
  })
}

/** The tilted share of the picture a 9:16 layout takes back to, step by step, until its toolbar is there in time. */
const TALL_TILT_STEP = 0.85
const tallTilts = new WeakMap<PreparedLogo, Map<string, number | undefined>>()

/**
 * The layout and the toolbar's times, with the largest `tallTilt` up to the scene's own at which the toolbar on the
 * tile ahead is whole in the picture by the plan's first stroke. Found once per logo, picture and settings, so every
 * frame of the loop has the same layout.
 */
function tallComposition(editor: Editor, logo: PreparedLogo, settings: Settings, beats: Plan, frame: Frame, tallTilt?: number) {
  const key = `${frame.width}x${frame.height}|${JSON.stringify(settings)}`
  let known = tallTilts.get(logo)
  if (!known) tallTilts.set(logo, (known = new Map()))
  const ready = (bar: { appears: number }) => bar.appears + BAR_APPEAR.time + BAR_BEFORE <= beats.drawFrom
  if (!known.has(key)) {
    let tilt = tallTilt
    for (let i = 0; tilt !== undefined && i < 12; i++) {
      if (ready(toolbarTimes(composition(editor, logo, settings, beats, tilt), beats, frame))) break
      tilt *= TALL_TILT_STEP
    }
    known.set(key, tilt)
  }
  const layout = composition(editor, logo, settings, beats, known.get(key))
  return { layout, bar: toolbarTimes(layout, beats, frame) }
}

/**
 * When the toolbar changes tiles. The one on the tile behind goes as the eraser lifts, or sooner, as soon as it
 * would otherwise reach the picture's edge. The one on the tile ahead may start to appear once the camera is over
 * that tile and the toolbar lying on it is whole in the picture from then on, risen or not; never before the one
 * behind is gone.
 */
function toolbarTimes(layout: Sight, plan: Plan, frame: Frame): { leaves: number; appears: number } {
  const bar = frame.toolbar
  const inside = (tile: Pt, q: number, rise = 0) => {
    if (!bar) return true
    const { matrix } = viewAt(layout, plan, q)
    return barCorners(bar, matrix, layout.anchor, project(matrix, tile), rise).every((p) => p.x >= 0 && p.x <= frame.width && p.y >= 0 && p.y <= frame.height)
  }
  let leaves = plan.erase.to
  for (let q = plan.travel.from; q < plan.erase.to + BAR_LEAVE; q += TICK) {
    if (!inside(layout.home, q)) {
      leaves = Math.min(leaves, q - BAR_LEAVE)
      break
    }
  }
  const soonest = leaves + BAR_LEAVE
  const ahead = { x: layout.home.x + layout.period.x, y: layout.home.y }
  // Back from the moment the plane is flat, which always shows it where tldraw puts it, to the last moment it was not.
  for (let q = plan.travel.to; q >= soonest; q -= TICK) if (!inside(ahead, q, BAR_APPEAR.rise)) return { leaves, appears: q + TICK }
  return { leaves, appears: soonest }
}

/**
 * The one toolbar of the picture: each tile is a screen of the app, and the toolbar lies on a tile, flat on it, at the
 * bottom middle, where tldraw puts it. It tilts with the tile behind and fades quickly as the eraser lifts. It does
 * not travel in with the tile ahead: once the camera is over that tile and the toolbar there is whole in the picture,
 * it fades in on it with a small rise, as interface does on a screen that has just opened, and is whole before
 * anybody there picks up a tool (the plan's first stroke waits for it). It then lies on that tile, tilted while the
 * view is, and at rest stands exactly where tldraw puts it. So there is only ever one, nobody edits without it, it is
 * never cut by the picture's edge, and the picture at the loop's seam is the resting one.
 */
function toolbarAt(layout: Sight, plan: Plan, s: number, { leaves, appears }: { leaves: number; appears: number }): { at: Pt; opacity: number } {
  const { travel } = plan
  const ahead = { x: layout.home.x + layout.period.x, y: layout.home.y }
  if (s >= appears) {
    const p = easeOut(span(s, appears, appears + BAR_APPEAR.time))
    const at = s >= travel.to ? layout.anchor : project(viewAt(layout, plan, s).matrix, ahead)
    return { at: { x: at.x, y: at.y + BAR_APPEAR.rise * (1 - p) }, opacity: p }
  }
  const at = project(viewAt(layout, plan, s).matrix, layout.home)
  return { at, opacity: 1 - easeSine(span(s, leaves, leaves + BAR_LEAVE)) }
}

// ─────────────────────────── The build of Canvas: two pens ───────────────────────────

/** The draw shapes of a plan of strokes at second `s`: one real draw shape per contour, grown by progress. */
export function strokeShapes(shapes: TLShapePartial[], strokes: Stroke[], s: number, opacity: number, origin: Pt, count: number) {
  // Below 1 % a shape is left out: Chrome composites a near-zero layer differently afterwards.
  if (opacity < 0.01) return
  for (const stroke of strokes) {
    if (s < stroke.drawFrom) continue
    const done = s >= stroke.drawTo
    const points = stroke.drawn(s)
    shapes.push({
      id: strokeId(stroke.index),
      type: 'draw',
      x: origin.x,
      y: origin.y,
      // Counters sit above every outline, islands above every counter.
      index: orderKey(STROKE_LAYER + stroke.contour.depth * count + stroke.index),
      opacity,
      props: drawProps(points, stroke.styleAt(s), done && stroke.closed, done),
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
    else if (s < stroke.drawTo) at = stroke.penAt(s)
    // A closed contour ends where it set on, a line at its other end.
    else at = stroke.end
  }
  return at
}

/**
 * How fast a pen may draw on the tile ahead, in CSS px of the page per second. The picture shows the page through the
 * view: zoomed in (a 9:16 picture zooms in on a tall or compact logo), the pen's speed in the picture is its speed on
 * the page times the zoom, and while the camera still glides the page's own motion adds to it. Both are taken from the
 * limit, so the pen stays under the cap in the picture. `seen` is where the picture shows a point of the drawing, the
 * logo on the tile ahead moved by `off`, for `planStrokes` to measure the pen in the picture.
 */
export function penBounds(site: Site, from: number, to: number, off: Pt = { x: 0, y: 0 }): { limit: number; seen: (s: number, p: Pt) => Pt } {
  let zoom = 1
  let glide = 0
  const step = 1 / 30
  let before = project(site.view(from), site.next)
  for (let q = from; q <= to; q += step) {
    const m = site.view(q)
    zoom = Math.max(zoom, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))
    const at = project(m, site.next)
    glide = Math.max(glide, Math.hypot(at.x - before.x, at.y - before.y) / step)
    before = at
  }
  const limit = Math.max(PEN_LIMIT * 0.5, Math.min(PEN_LIMIT, SPEED.cap * 0.97 - glide)) / zoom
  return { limit, seen: (s, p) => project(site.view(s), { x: site.next.x + off.x + p.x, y: site.next.y + off.y + p.y }) }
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
 * A pen for every pair of hands, each a part of the logo, at the same time:
 * two parts cut at a natural gap (`halves`), and for three hands the larger of
 * them divided once more by shapes. The one with most to draw has the whole
 * time; every other starts a moment later and is done a moment sooner, so
 * nobody stands by while the others draw. Then the sketch resolves into the
 * real logo.
 */
export function sketchBuild(site: Site): Build {
  const { fitted, settings, plan, next, logo } = site
  const count = fitted.contours.length
  const all = fitted.contours.map((_, index) => index)
  const lengthOf = (contours: number[]) => contours.reduce((sum, index) => sum + fitted.contours[index].length, 0)
  let groups: number[][] = site.hands >= 2 ? halves(logo.trace).map((half) => half.contours) : [all]
  if (site.hands === 3 && groups.length === 2) {
    const larger = lengthOf(groups[0]) >= lengthOf(groups[1]) ? 0 : 1
    const split = byShapes(logo.trace, groups[larger])
    if (split.length === 2) groups = [...groups.slice(0, larger), ...split, ...groups.slice(larger + 1)]
  }
  // Left to right, as the hands are given out.
  const leftOf = (contours: number[]) => Math.min(...contours.flatMap((index) => logo.trace.contours[index].points.map((p) => p.x)))
  groups.sort((a, b) => leftOf(a) - leftOf(b))
  const work = groups.map(lengthOf)
  const lead = work.indexOf(Math.max(...work))
  const rank = work.map((w) => work.filter((other) => other > w).length)
  const plans = groups.map((contours, k) => {
    const from = k === lead ? plan.drawFrom : plan.drawFrom + STAGGER * rank[k]
    const to = k === lead ? plan.drawTo : plan.drawTo - 0.12 * rank[k]
    return { from, to, strokes: planStrokes(fitted, settings, { from, to, indices: contours, seen: penBounds(site, from, to).seen }) }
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

/**
 * Contours of a logo in groups of whole shapes, left to right (two by default), each with about an equal share of the
 * line there is to draw, or with shares in proportion to `groups` where it gives them (the time each pen has); fewer
 * groups where the logo has fewer shapes. A shape is everything inside an outline by default; with `islands`, an
 * outline and its own counters only, so a shape inside another's counter (concentric rings) is one of its own.
 */
export function byShapes(trace: LogoTrace, contours: number[], groups: number | number[] = 2, islands = false): number[][] {
  const weights = typeof groups === 'number' ? Array.from({ length: groups }, () => 1) : groups.map((weight) => Math.max(weight, 1e-3))
  const count = weights.length
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const shapes = new Map<number, { contours: number[]; left: number; length: number }>()
  for (const index of contours) {
    let root = index
    if (islands) root = trace.contours[index].depth % 2 === 1 && trace.contours[index].parent >= 0 ? trace.contours[index].parent : index
    else while (trace.contours[root].parent >= 0) root = trace.contours[root].parent
    let shape = shapes.get(root)
    if (!shape) shapes.set(root, (shape = { contours: [], left: Math.min(...trace.contours[root].points.map((p) => p.x)), length: 0 }))
    shape.contours.push(index)
    shape.length += trace.contours[index].length
  }
  const ordered = [...shapes.values()].sort((a, b) => a.left - b.left)
  const line = ordered.reduce((sum, shape) => sum + shape.length, 0)
  // Each cut after the shape whose running sum comes closest to its share, and after the cut before it.
  const cuts: number[] = []
  for (let k = 1; k < Math.min(count, ordered.length); k++) {
    const want = (line * weights.slice(0, k).reduce((sum, weight) => sum + weight, 0)) / total
    const first = (cuts[cuts.length - 1] ?? 0) + 1
    const last = ordered.length - (Math.min(count, ordered.length) - k)
    let at = first
    let best = Infinity
    let sum = ordered.slice(0, first - 1).reduce((total, shape) => total + shape.length, 0)
    for (let i = first; i <= last; i++) {
      sum += ordered[i - 1].length
      if (Math.abs(sum - want) < best) {
        best = Math.abs(sum - want)
        at = i
      }
    }
    cuts.push(at)
  }
  const side = (from: number, to: number) => ordered.slice(from, to).flatMap((shape) => shape.contours).sort((a, b) => a - b)
  const bounds = [0, ...cuts, ordered.length]
  return bounds.slice(0, -1).map((from, i) => side(from, bounds[i + 1]))
}

/** A part of the logo for one pair of hands. `box` is its ink as fractions of the logo, if the logo has a gap around it. */
export interface Half {
  contours: number[]
  box: Box | null
}

const halved = new WeakMap<LogoTrace, Half[]>()

/** A gap at least this many times the logo's usual gap between letters is a natural boundary: a word space, or a mark beside its wordmark. */
const NATURAL_GAP = 1.6
/** Neither part has less than this share of the ink, where the logo allows it. */
const BALANCED = 0.2
/** A gap narrower than this (trace pixels, or this share of the long side) is kerning or a touch, never a cut. */
const MIN_CUT_GAP = 3
const MIN_CUT_GAP_SHARE = 0.003
/** A cut where text recognition read a word break may leave the smaller part this little of the ink: Linked · In. */
const WORD_BALANCED = 0.15
/** A gap this many times the usual letter gap is a mark beside its wordmark, whatever the reading says. */
const SYMBOL_GAP = 3
/** Traces whose cut in `halves` is clean (`hasCleanCut`). */
const cleanCuts = new WeakSet<LogoTrace>()

/**
 * Whether the logo comes apart cleanly in two: at a word break text recognition read, or between a mark and its
 * wordmark. A cut that would run inside a word ("ru · nway") is not clean: such a logo is drawn whole.
 */
export function hasCleanCut(trace: LogoTrace): boolean {
  return halves(trace).length === 2 && cleanCuts.has(trace)
}

/** The logo's usual gap between letters (median gap between neighbours along the line) and the narrowest gap that may be cut. */
const spacing = new WeakMap<LogoTrace, { usual: number; minGap: number }>()
function spacingOf(trace: LogoTrace): { usual: number; minGap: number } {
  const hit = spacing.get(trace)
  if (hit) return hit
  const roots = trace.contours
    .filter((contour) => contour.parent < 0)
    .map((contour) => {
      const xs = contour.points.map((p) => p.x)
      return [Math.min(...xs), Math.max(...xs)] as const
    })
    .sort((p, q) => p[0] - q[0])
  const gaps = roots.slice(1).map((root, i) => root[0] - roots[i][1]).filter((gap) => gap > 0).sort((p, q) => p - q)
  const out = { usual: gaps.length ? gaps[gaps.length >> 1] : 0, minGap: Math.max(MIN_CUT_GAP, Math.max(trace.width, trace.height) * MIN_CUT_GAP_SHARE) }
  spacing.set(trace, out)
  return out
}

/**
 * Whether a cut through the empty column from `from` to `to` (trace pixels) is clean: a word break text recognition
 * read there, or a gap at least `SYMBOL_GAP` times the logo's letter spacing (a mark beside its wordmark). The one rule
 * for every style that sets a part of the logo down finished (Canvas, Connect).
 */
export function isCleanColumn(trace: LogoTrace, from: number, to: number): boolean {
  const { usual, minGap } = spacingOf(trace)
  return breakIn(trace, from, to) !== null || to - from >= Math.max(minGap, usual * SYMBOL_GAP)
}
/** Antialiasing reaches about a pixel past the traced edge. */
const CUT_FRINGE = 1.5

/**
 * The logo in two parts of whole shapes, the left or upper one first; one
 * part for a logo that is a single shape. A logo is only cut where it has a
 * gap, and a natural one first: a word space, the gap between a mark and its
 * wordmark, a mark above its name (any empty row counts as that). Of those,
 * the cut that shares the ink most evenly. Only where the logo has no such
 * gap, it is cut at the most even of its gaps between letters, and never
 * where two glyphs touch. BlackRock is Black · Rock., Google Goo · gle,
 * Geniolearn mark · wordmark.
 *
 * A logo without any gap, a mark of several shapes that reach into each
 * other, is divided by shapes: the ones further left, up to half the line
 * there is to draw, and the rest. Nothing is cut through: every outline stays
 * with what it encloses.
 */
export function halves(trace: LogoTrace): Half[] {
  const hit = halved.get(trace)
  if (hit) return hit
  // Every outline with its counters and islands, its ink and its bounds.
  const byRoot = new Map<number, { contours: number[]; ink: number; length: number; b: [number, number, number, number] }>()
  trace.contours.forEach((contour, index) => {
    let root = index
    while (trace.contours[root].parent >= 0) root = trace.contours[root].parent
    let shape = byRoot.get(root)
    if (!shape) byRoot.set(root, (shape = { contours: [], ink: 0, length: 0, b: [Infinity, Infinity, -Infinity, -Infinity] }))
    shape.contours.push(index)
    shape.ink += contour.depth % 2 ? -contour.area : contour.area
    shape.length += contour.length
    if (index !== root) return
    for (const p of contour.points) {
      shape.b[0] = Math.min(shape.b[0], p.x)
      shape.b[1] = Math.min(shape.b[1], p.y)
      shape.b[2] = Math.max(shape.b[2], p.x)
      shape.b[3] = Math.max(shape.b[3], p.y)
    }
  })
  const shapes = [...byRoot.values()]
  const total = shapes.reduce((sum, shape) => sum + shape.ink, 0) || 1
  const { usual, minGap } = spacingOf(trace)

  // Every cut along an empty column or row, with its gap and how evenly it shares the ink.
  interface Cut {
    a: typeof shapes
    b: typeof shapes
    gap: number
    axis: 0 | 1
    least: number
    word: WordBreak | null
  }
  const cuts: Cut[] = []
  for (const axis of [0, 1] as const) {
    const sorted = [...shapes].sort((p, q) => p.b[axis] - q.b[axis])
    let reach = sorted[0]?.b[axis + 2] ?? 0
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].b[axis] - reach
      if (gap >= minGap) {
        const a = sorted.slice(0, i)
        const share = a.reduce((sum, shape) => sum + shape.ink, 0) / total
        cuts.push({ a, b: sorted.slice(i), gap, axis, least: Math.min(share, 1 - share), word: axis === 0 ? breakIn(trace, reach, sorted[i].b[0]) : null })
      }
      reach = Math.max(reach, sorted[i].b[axis + 2])
    }
  }
  // A mark beside its wordmark (an empty column far wider than the letter spacing): a row cut there would run through
  // the mark, as through Walter P Moore's triangles, so only column cuts count. A row cut is for a mark above its name.
  if (cuts.some((c) => c.axis === 0 && c.gap >= Math.max(minGap, usual * SYMBOL_GAP))) cuts.splice(0, cuts.length, ...cuts.filter((c) => c.axis === 0))
  const natural = (cut: Cut) => cut.axis === 1 || cut.gap >= Math.max(minGap, usual * NATURAL_GAP)
  // A row, or a gap wide enough for a mark beside its wordmark: clean without a reading (`isCleanColumn`).
  const apart = (cut: Cut) => cut.axis === 1 || cut.gap >= Math.max(minGap, usual * SYMBOL_GAP)
  const evenest = (list: Cut[]) => list.sort((p, q) => q.least - p.least)[0]
  // Text recognition, where it read the logo: a word space first, a natural gap next, then a change from lower to
  // upper case (Black · Rock). Where the reading found a case change, only a natural gap that is clean on its own (a
  // mark beside its wordmark or above its name) goes before it: one merely wider than the letter spacing may run inside
  // a word ("ru · nway"), and the logo would be drawn whole. Without a reading, the gaps alone decide.
  const read = (kind: WordBreak['kind']) => cuts.filter((c) => c.word?.kind === kind && c.least >= WORD_BALANCED)
  const naturals = cuts.filter((c) => natural(c) && c.least >= BALANCED)
  const cases = read('case')
  const cut =
    evenest(read('space')) ??
    evenest(cases.length ? naturals.filter(apart) : naturals) ??
    evenest(cases) ??
    evenest(cuts.filter((c) => c.least >= BALANCED)) ??
    evenest(cuts.filter((c) => c.least >= 0.12))

  const half = (group: typeof shapes): Half => {
    const x0 = Math.max(0, Math.min(...group.map((s) => s.b[0])) - CUT_FRINGE)
    const y0 = Math.max(0, Math.min(...group.map((s) => s.b[1])) - CUT_FRINGE)
    const x1 = Math.min(trace.width, Math.max(...group.map((s) => s.b[2])) + CUT_FRINGE)
    const y1 = Math.min(trace.height, Math.max(...group.map((s) => s.b[3])) + CUT_FRINGE)
    return {
      contours: group.flatMap((s) => s.contours).sort((p, q) => p - q),
      box: { x: x0 / trace.width, y: y0 / trace.height, w: (x1 - x0) / trace.width, h: (y1 - y0) / trace.height },
    }
  }
  let out: Half[]
  if (cut) out = [half(cut.a), half(cut.b)]
  // By shapes: every outline with what it encloses, left to right, the cut nearest to half the line.
  else out = byShapes(trace, trace.contours.map((_, index) => index)).map((contours) => ({ contours, box: null }))
  // A clean cut runs between words or between a mark and its wordmark, never inside a word: a word space or a case
  // change the reading found, a row between a mark and its name, or a gap far wider than the logo's letter spacing.
  if (cut && (cut.axis === 1 || isCleanColumn(trace, cut.b[0].b[0] - cut.gap, cut.b[0].b[0]))) cleanCuts.add(trace)
  halved.set(trace, out)
  return out
}


/** What the camera's way reads of a layout. */
type Sight = Pick<Layout, 'home' | 'anchor' | 'period' | 'tiltedZoom' | 'move' | 'turn'>

/**
 * How much of the way to the next tile the camera has done at second `s`,
 * 0 – 1: one move on the hand curve, from rest to rest, `layout.move` long.
 */
function travelAt(layout: Pick<Layout, 'move'>, plan: Plan, s: number): number {
  return hand(span(s, plan.travel.from, plan.travel.from + layout.move))
}

/** The camera at second `s`: flat on the tile behind until the move, flat on the tile ahead after it. */
function viewAt(layout: Sight, plan: Plan, s: number) {
  // The hand curve: no speed and no acceleration where the turn starts and ends, so it joins the move without a kink.
  const { travel } = plan
  const tilt = Math.min(hand(span(s, travel.from, travel.from + layout.turn.in)), 1 - hand(span(s, travel.to - layout.turn.out, travel.to)))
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
  tile: { w: number; h: number }
  logo: Rect
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** How long the camera takes to the next tile, in seconds: as long as keeps content under the speed limit. */
  move: number
  /** How long the plane takes to tilt, and to come back flat: at least the speed setting's beat, and as long as keeps the picture's corners under the speed limit. */
  turn: { in: number; out: number }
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

const tileRadius = (w: number, h: number) => Math.round(Math.min(w, h) * 0.07)

/**
 * The tile the flat view rests on, in the editor's screen pixels: the frame's
 * shape, large in every format, with a strip of each neighbour around it.
 */
export function restingTile(editor: Editor, frame: Pick<Frame, 'width' | 'height' | 'inset' | 'toolbar'>) {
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
  return { anchor, gap, w, h, deeper, box: { x: anchor.x - w / 2, y: anchor.y - h / 2, w, h: h + deeper }, radius: tileRadius(w, h) }
}

/**
 * Where things sit. The tile takes the frame's shape, so it is large in every
 * format; the logo is sized like in every scene (`logoSize`) and only made
 * smaller where the tile leaves less room than the frame.
 */
function composition(editor: Editor, logo: PreparedLogo, settings: Settings, plan: Plan, tallTilt?: number): Layout {
  const frame = getFrame(editor)
  const stage = stageRect(editor)
  const { anchor, gap, w, h, deeper } = restingTile(editor, frame)
  const { toolbar } = frame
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
  // In 9:16 a scene may ask for more: the tilted logo then takes that share of the safe zone's width, up to as large as
  // the tilted tile still fits the picture.
  const tall = tallTilt !== undefined && isTall(frame)
  const tiltedZoom = tall
    ? Math.min(1.6, Math.max(1, (tallTilt * safe.w) / tiltedWidth({ w: logoW, h: logoH })))
    : Math.min(1, Math.max(0.9, (0.3 * frame.width) / tiltedWidth({ w: logoW, h: logoH })))
  // The move peaks at the hand curve's 1.875 times its mean speed. Its way on the picture is the period as the tilted,
  // zoomed view shows it, and it takes no less than that at 90 % of the limit for content.
  const tiltedView = viewMatrix({ focus: home, anchor, tilt: 1, zoom: tiltedZoom })
  const way = period.x * Math.max(1, Math.hypot(tiltedView.a, tiltedView.b))
  let move = Math.max(1, (PEAK.hand * way) / (SPEED.cap * 0.9))
  // The turn moves what is far from the picture's middle fastest. Turn and way are stretched together until nothing in
  // the picture moves faster than content may: a grid over the whole picture, followed from frame to frame.
  const beat = plan.tilt.in[1] - plan.tilt.in[0]
  const turn = { in: beat, out: beat }
  const fastest = (sight: Sight, from: number, to: number) => {
    let peak = 0
    for (let q = from; q < to; q += 1 / 30) {
      const a = viewAt(sight, plan, q).matrix
      const b = viewAt(sight, plan, q + 1 / 30).matrix
      const det = a.a * a.d - a.b * a.c
      for (let gx = 0; gx <= 6; gx++)
        for (let gy = 0; gy <= 6; gy++) {
          const x = (gx / 6) * frame.width - a.e
          const y = (gy / 6) * frame.height - a.f
          const page = { x: (a.d * x - a.c * y) / det, y: (-a.b * x + a.a * y) / det }
          const seen = project(b, page)
          peak = Math.max(peak, Math.hypot(seen.x - (gx / 6) * frame.width, seen.y - (gy / 6) * frame.height) * 30)
        }
    }
    return peak
  }
  const allowed = SPEED.cap * 0.95
  for (let round = 0; round < 3; round++) {
    const sight: Sight = { home, anchor, period, tiltedZoom, move, turn }
    const over = fastest(sight, plan.travel.from, plan.travel.from + Math.max(move, turn.in)) / allowed
    if (over <= 1) break
    move *= over
    turn.in *= over
  }
  for (let round = 0; round < 3; round++) {
    const over = fastest({ home, anchor, period, tiltedZoom, move, turn }, plan.travel.to - turn.out, plan.travel.to) / allowed
    if (over <= 1) break
    turn.out *= over
  }
  // Whoever rests on the board is carried along when it turns, the faster the further from its middle they stand.
  const sight: Sight = { home, anchor, period, tiltedZoom, move, turn }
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
    radius: tileRadius(w, h),
    tiltedZoom,
    tile: { w, h },
    logo: logoBox,
    caption: text ? { x: Math.round(home.x - captionWidth / 2), y: Math.round(logoBox.y + logoH + captionGap), w: captionWidth, size: captionSize } : null,
    move,
    turn,
    team,
    wipe: { path, logoAt: firstTouch(logoBox), captionAt: text ? firstTouch(captionBox) : 1 },
  }
}

const looks = new WeakMap<Editor, Map<string, TileLook>>()

/**
 * The tiles as in tldraw's own hero illustration (the tilted plate with the
 * toolbar and the three cursors), measured on it flattened on white: a white
 * ground, a face a step darker, an edge only 1.2 % of the plate's width tall
 * (10 px under a plate 840 px across), light grey and darker towards its
 * foot, and a short soft shadow that fades into the ground within 3 % of
 * the plate's width. Thickness and shadow are taken as those shares of the
 * tile's width in the tilted picture, so they look the same in every format.
 * The light face is tldraw's canvas colour, as the dark one is: the flat
 * picture at rest is tldraw's own canvas, and the tile it settles into is
 * the same colour.
 *
 * Contrast (WCAG ratio), light: ground #ffffff, face #f9fafb 1.04 against it,
 * edge #e3e3e3 to #d6d6d6 1.30 to 1.46 against the ground and 1.25 to 1.40
 * against the face. With the shadow off, the edge alone sets a tile off, as
 * on the hero. Dark, the same order turned over: ground #070708 under the
 * face #101011 (1.07), and the edge a lit rim, #2c2c30 to #242427, 1.43 to
 * 1.32 against the ground and 1.34 to 1.24 against the face, so the slabs
 * stay apart on a near-black ground where no shadow can show.
 */
function tileLook(editor: Editor, settings: Settings, layout: Pick<Layout, 'radius' | 'tile' | 'tiltedZoom'>): TileLook {
  // The tile's width across the picture at full tilt, in CSS pixels.
  const m = viewMatrix({ focus: { x: 0, y: 0 }, anchor: { x: 0, y: 0 }, tilt: 1, zoom: layout.tiltedZoom })
  const across = Math.abs(m.a) * layout.tile.w + Math.abs(m.c) * layout.tile.h
  const key = `${settings.theme}|${settings.tileShadow}|${layout.radius}|${Math.round(across)}`
  let known = looks.get(editor)
  if (!known) looks.set(editor, (known = new Map()))
  const hit = known.get(key)
  if (hit) return hit

  const dark = settings.theme === 'dark'
  const token = (name: string, fallback: string) => toHex(getComputedStyle(editor.getContainer()).getPropertyValue(name).trim() || fallback)
  // The face is the canvas itself; dark, that is also what a counter cut out with tldraw's semi fill shows.
  const face = token('--tl-color-background', dark ? '#101011' : '#f9fafb')
  // At full tilt the shadow falls `offset` and fades over `blur` (CSS pixels); flat, half of that.
  const reach = 0.03 * across
  const look: TileLook = {
    ground: dark ? mix(face, '#000000', 0.55) : '#ffffff',
    face,
    side: dark ? '#2c2c30' : '#e3e3e3',
    sideLow: dark ? '#242427' : '#d6d6d6',
    radius: layout.radius,
    depth: 0.012 * across,
    shadow:
      settings.tileShadow === 'off'
        ? null
        : {
            color: dark ? 'rgba(0, 0, 0, 0.6)' : 'rgba(0, 0, 0, 0.09)',
            contact: dark ? 'rgba(0, 0, 0, 0.7)' : 'rgba(0, 0, 0, 0.07)',
            blur: (reach * 0.7) / 1.6,
            offset: reach * 0.15,
            lift: 2,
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
