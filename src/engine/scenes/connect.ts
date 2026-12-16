import { createShapeId, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import {
	captionClick,
	captionShapes,
	planTyping,
	typedBy,
	typingTime,
	type Typing,
} from '../caption'
import { fitLogo, type FittedLogo } from '../fit'
import { getFrame, type Frame } from '../frame'
import {
	along,
	distance,
	entering,
	hand,
	idling,
	lerpPt,
	moveTime,
	PEAK,
	resolveFade,
	span,
	SPEED,
	sweep,
	travelTime,
	type Leg,
} from '../motion'
import { cursorReach, NAME_TAG } from '../nametag'
import {
	drawProps,
	logoImageShape,
	orderKey,
	setCamera,
	setCollaborators,
	setPointer,
	setScribbles,
	setShapes,
	setTool,
	UNNAMED,
	writeFrame,
	type Collaborator,
} from '../store'
import {
	drawsEveryShape,
	drawsInTime,
	drawsWhole,
	PEN_LIMIT,
	planStrokes,
	STROKE_WIDTH,
	type Stroke,
} from '../strokes'
import { breakIn, type LogoTrace, type Pt } from '../trace'
import type { Scene } from '../types'
import { byShapes, halves, hasCleanCut, isCleanColumn, type Half } from './canvas'
import {
	ARROW_ID,
	arrowShape,
	BEATS,
	between,
	CAPTION_ID,
	LABEL,
	LABEL_ID,
	labelShape,
	layoutOf,
	MARK_ID,
	markShape,
	middleOf,
	MIN_DRAG,
	RATE,
	setBindings,
	SNAP,
	startOf,
	TEAM,
	toward,
	type Layout,
} from './connect-layout'
import {
	cornerShares,
	lockupRests,
	rushOf,
	TEAM_COLORS,
	type Box,
	type Corner,
	type RestWish,
} from './placing'
import { cropShape } from './together'

/**
 * Connect: the customer's logo, built as Together builds it, joined to tldraw's by a short arrow. The lockup is a
 * stack: the logo, the arrow down, "builds with" below its tip, tldraw's logo centred below (`layoutOf`). Each loop
 * makes it anew:
 *
 * 1. Steve brushes over all of it from below and deletes it (Delete is a key: no pointer needed).
 * 2. Lu draws the right part of the logo; Peter fetches the left part, finished, from outside the picture (a crop
 *    of the logo's image). The cut is at a natural gap (`halves`).
 * 3. A selection over both parts: the drawing becomes the real logo.
 * 4. tldraw's logo is dragged in from the right and snaps into line, centre to centre. No snap line: tldraw shows
 *    snap indicators only for your own drag, never a collaborator's.
 * 5. Lu draws the arrow down from just off the logo; it ends free, above the label's line.
 * 6. Whoever brought tldraw's logo types "builds with"; whoever merged types the caption.
 *
 * Where the fetched part comes in two pieces, Steve brings the second piece and tldraw's logo and Peter merges;
 * otherwise Steve merges and Peter brings tldraw's logo. A logo with no clean cut (`hasCleanCut`), or with "Draw the
 * whole logo" on, is drawn whole. Every cursor goes at the speed limit; the setting keeps the pen's character and
 * the holds.
 */

/** The selection stands this long before Delete, so it is seen: 10 to 11 frames from the marquee's end, as in Together. */
const SELECT_HOLD = 0.38
/** The drawing becomes the real logo. */
const RESOLVE = 0.4
/** Every action has this long alone before the next one starts. */
const ALONE = 0.3
/** The caption is done this long before the label, so its writer is home before the seam where the hold is short. */
const CAPTION_LEAD = 0.25
/** Lu's part holds at least this share of the logo's ink: a part of it, not a letter. */
const MIN_DRAWN = 0.3
/** The fringe `cutsFromRight` adds around a part's box, in trace pixels. */
const CUT_FRINGE = 1.5
/** The last resort, in steps of this many seconds the team sets out before the reset: see `planOf`. */
const EARLY_STEP = 0.1
/** The team sets out no sooner than this after frame 0, so the poster frame shows everybody at rest. */
const EARLIEST_SETOUT = 0.3
/** How often the three pens of the whole build share the shapes out anew, where one of them runs out of time. */
const ROUNDS = 8
/** The finished lockup stands still at least this long, whatever the pen needs. */
const MIN_HOLD = 3
/** The pen's pace where Lu's half needs it: 59 px per frame of a 1080p export at its peak, under the 60 px cap. */
const FAST_PEN = 1180
/**
 * Where several pens draw the logo, they are no copies of one hand: each sets on `apart` seconds after the one
 * before (6 frames), and each has a top speed of its own, as a share of the pen's limit. Lu leads at the limit, Peter
 * follows a little slower, Steve comes last and takes his time. Only where that leaves every shape drawn by as many
 * pens, and costs the hold no more than `costs` seconds (`planOf`); else the pens draw in unison.
 */
const PENS = { apart: 0.2, lu: 1, peter: 0.9, steve: 0.8, costs: 0.2 }
const UNISON = { apart: 0, lu: 1, peter: 1, steve: 1 }

/** The share of the logo's ink in these contours: outlines count, counters take away. */
function inkShare(trace: LogoTrace, contours: number[]): number {
	const ink = (index: number) =>
		trace.contours[index].depth % 2 ? -trace.contours[index].area : trace.contours[index].area
	const total = trace.contours.reduce((sum, _, index) => sum + ink(index), 0) || 1
	return contours.reduce((sum, index) => sum + ink(index), 0) / total
}

/** How far right of a part's left edge, and how far down, the hand holds it. */
const GRAB = { x: 0.6, y: 0.55 }

const FETCHED_ID = createShapeId('connect-fetched')
const FETCHED_2_ID = createShapeId('connect-fetched-2')
const LOGO_ID = createShapeId('connect-logo')
const strokeId = (index: number) => createShapeId(`connect-stroke-${index}`)

/** Layers: tldraw's logo, the strokes, the fetched part, the logo, the arrow, the caption. */
const LAYER = { strokes: 100, fetched: 5000, logo: 6000, arrow: 7000, label: 7001, caption: 7002 }

export const connect: Scene = {
	id: 'connect',
	name: 'Connect',
	posterT: 0,
	showsTldraw: true,
	// Peter's part is a crop of the real logo: Lu's drawn part takes the logo's colors to match it.

	apply(editor: Editor, tRaw: number, logo: PreparedLogo, settings: Settings) {
		const s = (((tRaw % 1) + 1) % 1) * LOOP_SECONDS
		const frame = getFrame(editor)
		const caption = settings.caption.trim()
		const layout = layoutOf(frame, logo, settings)
		const names = TEAM.map((_, i) => settings.collaborators[i]?.trim() || UNNAMED)
		const fitted = fitLogo(logo, layout.logo.w, STROKE_WIDTH[settings.strokeSize] + 1)
		const plan = planOf(frame, layout, logo, fitted, names, settings)
		const theme = settings.theme === 'dark' ? 'dark' : 'light'
		const count = fitted.contours.length

		// ── Shapes: tldraw's logo always; the customer's whole, or in parts while it is built ──
		const shapes: TLShapePartial[] = []
		const markAt = plan.markAt(s)
		if (markAt) shapes.push(markShape(editor, markAt, theme))
		const image = logoImageShape(editor, logo, layout.logo, 1, orderKey(LAYER.logo))
		const fade = resolveFade(span(s, plan.merge, plan.merge + RESOLVE))
		if (s < plan.clear || s >= plan.merge) {
			// Below 1 % it is left out: Chrome composites a near-zero layer differently afterwards.
			const opacity = s < plan.clear ? 1 : fade.logo
			if (opacity >= 0.01) shapes.push({ ...image, id: LOGO_ID, opacity })
		}
		if (s >= plan.clear && !(s >= plan.merge && fade.logo >= 0.99)) {
			const sketch = s >= plan.merge ? fade.sketch : 1
			for (const item of plan.strokes) {
				if (s < item.drawFrom || sketch < 0.01) continue
				const done = s >= item.drawTo
				const points = item.drawn(s)
				shapes.push({
					id: strokeId(item.index),
					type: 'draw',
					x: layout.logo.x,
					y: layout.logo.y,
					index: orderKey(LAYER.strokes + item.contour.depth * count + item.index),
					opacity: sketch,
					props: drawProps(points, item.styleAt(s), done && item.closed, done),
				})
			}
			const held = plan.fetchedAt(s)
			if (held && plan.fetched)
				shapes.push(cropShape(image, FETCHED_ID, held, plan.fetched, 1, orderKey(LAYER.fetched)))
			const second = plan.secondAt(s)
			if (second && plan.second)
				shapes.push(
					cropShape(image, FETCHED_2_ID, second, plan.second, 1, orderKey(LAYER.fetched + 1))
				)
		}
		const arrow = plan.arrow(s)
		if (arrow)
			shapes.push({ ...arrowShape(plan.start, arrow.tip, ''), index: orderKey(LAYER.arrow) })
		if (arrow?.label)
			shapes.push({ ...labelShape(layout.label, arrow.label), index: orderKey(LAYER.label) })
		if (layout.caption && caption)
			shapes.push(
				...captionShapes(
					CAPTION_ID,
					caption,
					layout.caption,
					'black',
					s < plan.clear ? null : plan.typing,
					s,
					orderKey(LAYER.caption)
				)
			)

		// ── People ──
		const inPicture = (p: Pt) =>
			p.x >= 2 && p.y >= 2 && p.x <= frame.width - 14 && p.y <= frame.height - 18
		const people: Collaborator[] = TEAM.map((id, who) => {
			const at = idling((q) => plan.cursor(who, q), s, who, LOOP_SECONDS)
			return {
				id,
				name: names[who],
				color: TEAM_COLORS[who],
				cursor: settings.showCursors && inPicture(at) ? at : null,
				selectedShapeIds: plan.selected(who, s),
				brush: plan.brush(who, s),
				scribbles: [],
			}
		})

		writeFrame(editor, () => {
			setCamera(editor, { x: 0, y: 0 })
			// tldraw's logo goes with the arrow and comes back before it: a binding is only kept while both are there.
			setBindings(editor, (arrow?.bound ?? false) && !!markAt, false)
			setShapes(editor, shapes)
			setBindings(editor, (arrow?.bound ?? false) && !!markAt, true)
			// The viewer watches: select tool, nothing selected, nothing in hand.
			setTool(editor, 'select')
			editor.setErasingShapes([])
			setScribbles(editor, [])
			setPointer(editor, { x: 0, y: 0 })
		})
		setCollaborators(editor, people)
	},
}

// ─────────────────────────── Who does what, when ───────────────────────────

interface Plan {
	/** Delete: the customer's logo and the arrow are gone. */
	clear: number
	/** The drawing becomes the real logo. */
	merge: number
	strokes: Stroke[]
	/** The fetched part as a crop of the logo's image, in fractions of it; null for a logo with no gap. */
	fetched: Box | null
	/** Where the fetched part is on the page, if it is there. */
	fetchedAt(s: number): Box | null
	/** The other piece of the fetched part, which Steve brings, where the part has a gap of its own; null otherwise. */
	second: Box | null
	secondAt(s: number): Box | null
	/** Where tldraw's logo is; null while it is gone. */
	markAt(s: number): Box | null
	/** How the caption is typed again after Delete; null without a caption. */
	typing: Typing | null
	start: Pt
	arrow(s: number): { tip: Pt; label: string; bound: boolean } | null
	/** 0 Steve, 1 Lu, 2 Peter. */
	cursor(who: number, s: number): Pt
	selected(who: number, s: number): TLShapeId[]
	brush(who: number, s: number): Box | null
}

const plans = new Map<string, Plan>()

function planOf(
	frame: Frame,
	layout: Layout,
	logo: PreparedLogo,
	fitted: FittedLogo,
	names: string[],
	settings: Settings
): Plan {
	const key = JSON.stringify([
		frame.width,
		frame.height,
		frame.safe,
		layout,
		logo.src.length,
		logo.trace.width,
		logo.trace.contours.length,
		logo.trace.breaks,
		names,
		settings.speed,
		settings.strokeSize,
		settings.fill,
		settings.dash,
		settings.drawWholeLogo,
		settings.caption.trim(),
	])
	const known = plans.get(key)
	if (known) return known
	if (plans.size > 40) plans.clear()
	// Lu's part is a real share of the logo, at least `MIN_DRAWN` of its ink. Where the pen lacks time for her half, it
	// may first go a little faster (`FAST_PEN`, still under 60 px per frame); only then does the cut move left to the next
	// gap between shapes. Without a clean cut (never inside a word: Goo · gle), or where the setting asks, all three draw
	// it, each a group of whole shapes (`byShapes`), left to right: Peter, Lu, Steve. Two pens run out of time on a long
	// logo (Google's "o"s would come only with the real logo).
	const whole: Half[] = byShapes(
		logo.trace,
		logo.trace.contours.map((_, index) => index),
		3,
		true
	).map((contours) => ({ contours, box: null }))
	const halved = settings.drawWholeLogo || !hasCleanCut(logo.trace) ? whole : halves(logo.trace)
	const drawnShare = (candidate: Half[]) =>
		candidate.length === 2 ? inkShare(logo.trace, candidate[1].contours) : 1
	// Of the smaller cuts, those where text recognition read a word break come first (Google · Play before Go · ogle Play).
	const atWord = (candidate: Half[]) => {
		const [a, b] = candidate.map((part) => part.box!)
		return breakIn(logo.trace, (a.x + a.w) * logo.trace.width, b.x * logo.trace.width) ? 0 : 1
	}
	const clean = (candidate: Half[]) => {
		const [a, b] = candidate.map((part) => part.box!)
		return isCleanColumn(
			logo.trace,
			(a.x + a.w) * logo.trace.width - CUT_FRINGE,
			b.x * logo.trace.width + CUT_FRINGE
		)
	}
	const smaller =
		halved !== whole && halved.length === 2
			? cutsFromRight(logo.trace)
					.filter(
						(candidate) =>
							clean(candidate) &&
							drawnShare(candidate) < drawnShare(halved) &&
							drawnShare(candidate) >= MIN_DRAWN
					)
					.sort((p, q) => atWord(p) - atWord(q))
			: []
	const ways = [
		{ pen: PEN_LIMIT, extra: 0 },
		{ pen: FAST_PEN, extra: 0 },
		{ pen: FAST_PEN, extra: 0.2 },
		{ pen: FAST_PEN, extra: 0.4 },
		{ pen: FAST_PEN, extra: 0.6 },
	]
	const cuts = [halved, ...smaller]
	// The order: the faster pen, then time from the hold after the label (`extra`, as far as everybody still gets home
	// before the seam), then a smaller cut. Only where nothing is in time does the team set out sooner, taking time from
	// the hold before the reset (`EARLY_STEP`) down to `EARLIEST_SETOUT` and `MIN_HOLD`: a logo drawn whole or of one
	// long outline has no smaller cut. Calm, where even that is short, draws at the normal pace before any shape is left
	// to the real logo.
	const earlies = (pace: Settings['speed']) =>
		Array.from(
			{
				length: Math.max(0, Math.floor((BEATS[pace].reset - EARLIEST_SETOUT) / EARLY_STEP + 1e-6)),
			},
			(_, i) => +((i + 1) * EARLY_STEP).toFixed(2)
		)
	const paces: Settings['speed'][] =
		settings.speed === 'calm' ? ['calm', 'normal'] : [settings.speed]
	const tries = paces.flatMap((pace) => [
		...cuts.flatMap((candidate) => ways.map((way) => ({ candidate, ...way, early: 0, pace }))),
		...cuts.flatMap((candidate) =>
			earlies(pace).map((early) => ({ candidate, ...ways[ways.length - 1], early, pace }))
		),
	])
	const at = (
		{ candidate, pen, extra, early, pace }: (typeof tries)[number],
		corners: RestWish[],
		phased = false
	) =>
		schedule(
			frame,
			layout,
			logo,
			fitted,
			names,
			settings,
			0,
			false,
			candidate,
			pen,
			extra,
			corners,
			early,
			pace,
			phased
		)
	// A try counts only where the finished lockup still stands still long enough.
	const holds = (t: (typeof tries)[number]) => t.early === 0 || at(t, CLOSE).hold >= MIN_HOLD
	// The first cut and pen that draw everything in time; else the one under the pen's limit leaving the fewest shapes.
	const leastMissing = () => {
		const inTime = tries.filter((t) => holds(t) && at(t, CLOSE).penInTime)
		return inTime.length
			? inTime.reduce((best, t) => (at(t, CLOSE).missing < at(best, CLOSE).missing ? t : best))
			: null
	}
	// A logo drawn whole is drawn by all three where any try has time for it: a try in which two pens are done sooner
	// would leave Steve standing by, so it comes second.
	const byAll = (t: (typeof tries)[number]) =>
		holds(t) &&
		[REST_CORNERS[0], CLOSE].some((corners) => at(t, corners).complete && at(t, corners).pens === 3)
	const all = halved === whole ? tries.find(byAll) : undefined
	const pens = all ? 3 : 0
	const found =
		all ??
		tries.find(
			(t) => holds(t) && [REST_CORNERS[0], CLOSE].some((corners) => at(t, corners).complete)
		) ??
		leastMissing() ??
		tries[0]
	const parts = found.candidate
	// The pens of a logo drawn whole set on one after the other, each at its own pace (`PENS`), where that draws as much
	// with as many pens: in the time the unison plan has, or with up to `PENS.costs` more of the hold.
	const drawing = Math.max(
		...[REST_CORNERS[0], CLOSE].map((corners) =>
			at(found, corners).complete ? at(found, corners).pens : 0
		)
	)
	const phasedTry =
		parts === whole && found.early === 0 && drawing >= 2
			? [0, 0.1, 0.2]
					.filter(
						(more) =>
							more <= PENS.costs + 1e-6 && found.extra + more <= ways[ways.length - 1].extra + 1e-6
					)
					.map((more) => ({ ...found, extra: +(found.extra + more).toFixed(2) }))
					.find((t) =>
						[REST_CORNERS[0], CLOSE].some(
							(corners) => at(t, corners, true).complete && at(t, corners, true).pens >= drawing
						)
					)
			: undefined
	const phased = !!phasedTry
	const { pen, extra, early, pace } = phasedTry ?? found
	// No pauses first; a pen with time to spare gives some to pauses. Two trips for the part where there is time.
	const planFor = (corners: RestWish[]) => {
		let tight = schedule(
			frame,
			layout,
			logo,
			fitted,
			names,
			settings,
			0,
			true,
			parts,
			pen,
			extra,
			corners,
			early,
			pace,
			phased
		)
		const staggered = tight.staggered && tight.complete && tight.pens >= pens
		if (!staggered)
			tight = schedule(
				frame,
				layout,
				logo,
				fitted,
				names,
				settings,
				0,
				false,
				parts,
				pen,
				extra,
				corners,
				early,
				pace,
				phased
			)
		const pause = Math.min(0.3, Math.max(0, (tight.penWindow - 1.6) / 4))
		let plan = tight
		if (pause > 0.02) {
			const relaxed = schedule(
				frame,
				layout,
				logo,
				fitted,
				names,
				settings,
				pause,
				staggered,
				parts,
				pen,
				extra,
				corners,
				early,
				pace,
				phased
			)
			if (
				relaxed.staggered === staggered &&
				relaxed.complete >= tight.complete &&
				relaxed.penInTime >= tight.penInTime &&
				relaxed.pens >= tight.pens &&
				relaxed.rush <= Math.max(1, tight.rush)
			)
				plan = relaxed
		}
		return plan
	}
	// Where everybody rests: in their corners, else the first sharing of the corners in which the pen draws everything
	// and every way keeps under the limit, else on the edge of the lockup's air nearest their work (`NEAR_WORK`), else as
	// close as the clear space allows (`CLOSE`); rests far out leave the pen less time. Where none is in time, prefer in
	// order: under both limits, everything drawn, the least rush, the most pen time.
	type Planned = ReturnType<typeof planFor>
	const rank = (a: Planned) =>
		a.complete && a.rush <= 1
			? a.pens >= pens
				? 4
				: 3
			: a.penInTime && a.rush <= 1
				? 2
				: a.complete
					? 1
					: 0
	const better = (a: Planned, b: Planned) =>
		rank(a) !== rank(b)
			? rank(a) > rank(b)
			: a.rush !== b.rush
				? a.rush < b.rush
				: a.penWindow > b.penWindow + 1e-3
	let plan = planFor(REST_CORNERS[0])
	for (const wishes of [...REST_CORNERS.slice(1), NEAR_WORK, CLOSE]) {
		if (rank(plan) === 4) break
		const other = planFor(wishes)
		if (better(other, plan)) plan = other
	}
	plans.set(key, plan)
	return plan
}

/** Steve, who starts the selection below the lockup, bottom right; Lu, who draws the right part, top right; Peter, who fetches the left part, bottom left. */
const OWN_CORNERS: Corner[] = ['bottom-right', 'top-right', 'bottom-left']
const REST_CORNERS = cornerShares(OWN_CORNERS)
/** Rests on the edge of the lockup's air nearest each one's first work: the selection's start, the drawing, the fetch. */
const NEAR_WORK: RestWish[] = ['near-work', 'near-work', 'near-work']
/** The same, as close as the logo's clear space allows: for a loop with no time for the longer ways. */
const CLOSE: RestWish[] = ['close', 'close', 'close']

/** Every clean cut between shapes, left to right, as [fetched, drawn]: through an empty column, so neither crop shows a piece of the other. The first leaves the most to draw. */
function cutsFromRight(trace: LogoTrace): Half[][] {
	const roots = trace.contours
		.map((contour, index) => ({ contour, index }))
		.filter(({ contour }) => contour.parent < 0)
		.map(({ contour, index }) => {
			const xs = contour.points.map((p) => p.x)
			const ys = contour.points.map((p) => p.y)
			return {
				index,
				x0: Math.min(...xs),
				x1: Math.max(...xs),
				y0: Math.min(...ys),
				y1: Math.max(...ys),
			}
		})
		.sort((a, b) => a.x0 - b.x0)
	const rootOf = (index: number) => {
		let at = index
		while (trace.contours[at].parent >= 0) at = trace.contours[at].parent
		return at
	}
	const half = (group: typeof roots): Half => {
		const members = new Set(group.map((root) => root.index))
		const fringe = 1.5
		const x0 = Math.max(0, Math.min(...group.map((r) => r.x0)) - fringe)
		const y0 = Math.max(0, Math.min(...group.map((r) => r.y0)) - fringe)
		const x1 = Math.min(trace.width, Math.max(...group.map((r) => r.x1)) + fringe)
		const y1 = Math.min(trace.height, Math.max(...group.map((r) => r.y1)) + fringe)
		return {
			contours: trace.contours
				.map((_, index) => index)
				.filter((index) => members.has(rootOf(index))),
			box: {
				x: x0 / trace.width,
				y: y0 / trace.height,
				w: (x1 - x0) / trace.width,
				h: (y1 - y0) / trace.height,
			},
		}
	}
	const cuts: Half[][] = []
	let reach = roots[0]?.x1 ?? 0
	for (let i = 1; i < roots.length; i++) {
		if (roots[i].x0 - reach >= 2 * 1.5 + 1)
			cuts.push([half(roots.slice(0, i)), half(roots.slice(i))])
		reach = Math.max(reach, roots[i].x1)
	}
	return cuts
}

/** The fetched part in two pieces at its widest inner gap, as fractions of the logo: [left, right]. Null for one shape or shapes that reach into each other. */
function piecesOf(logo: PreparedLogo, contours: number[]): [Box, Box] | null {
	const { trace } = logo
	const roots = contours
		.filter((index) => trace.contours[index].parent < 0)
		.map((index) => {
			const xs = trace.contours[index].points.map((p) => p.x)
			const ys = trace.contours[index].points.map((p) => p.y)
			return {
				x0: Math.min(...xs),
				x1: Math.max(...xs),
				y0: Math.min(...ys),
				y1: Math.max(...ys),
				ink: trace.contours[index].area,
			}
		})
		.sort((a, b) => a.x0 - b.x0)
	if (roots.length < 2) return null
	const total = roots.reduce((sum, root) => sum + root.ink, 0) || 1
	let best = -1
	let bestShare = 0.15
	let reach = roots[0].x1
	let ink = roots[0].ink
	for (let i = 1; i < roots.length; i++) {
		const share = Math.min(ink, total - ink) / total
		if (roots[i].x0 - reach >= 2 && share > bestShare) {
			best = i
			bestShare = share
		}
		reach = Math.max(reach, roots[i].x1)
		ink += roots[i].ink
	}
	if (best < 0) return null
	const fringe = 1.5
	const box = (group: typeof roots): Box => {
		const x0 = Math.max(0, Math.min(...group.map((r) => r.x0)) - fringe)
		const y0 = Math.max(0, Math.min(...group.map((r) => r.y0)) - fringe)
		const x1 = Math.min(trace.width, Math.max(...group.map((r) => r.x1)) + fringe)
		const y1 = Math.min(trace.height, Math.max(...group.map((r) => r.y1)) + fringe)
		return {
			x: x0 / trace.width,
			y: y0 / trace.height,
			w: (x1 - x0) / trace.width,
			h: (y1 - y0) / trace.height,
		}
	}
	return [box(roots.slice(0, best)), box(roots.slice(best))]
}

function schedule(
	frame: Frame,
	layout: Layout,
	logo: PreparedLogo,
	fitted: FittedLogo,
	names: string[],
	settings: Settings,
	pause: number,
	stagger: boolean,
	parts: Half[],
	penLimit: number,
	extra: number,
	corners: RestWish[],
	early = 0,
	pace: Settings['speed'] = settings.speed,
	phased = false
): Plan & {
	hold: number
	missing: number
	penWindow: number
	pens: number
	staggered: boolean
	complete: boolean
	penInTime: boolean
	rush: number
} {
	// The pens one after the other, each at its own pace, or in unison.
	const phase = phased ? PENS : UNISON
	// Calm may draw at the normal pace where its own does not fit (see `planOf`): the pen's character and the beats.
	const beats = BEATS[pace]
	const penSettings = pace === settings.speed ? settings : { ...settings, speed: pace }
	// `early` is time taken from the hold before the reset: the team sets out sooner. A last resort, see `planOf`.
	const reset = beats.reset - early
	// Five actions in one loop leave no room for a slow hand: every way is at the cursor's limit, whatever the setting.
	const limit = SPEED.cursor
	const go = (a: Pt, b: Pt) => travelTime(a, b, 0.3, limit)
	const brushTime = (a: Pt, b: Pt) => moveTime(distance(a, b), 0.4, limit, PEAK.steady)
	const { mark, upright } = layout
	const L = layout.logo
	const start = startOf(logo, L, middleOf(mark))
	const end = layout.arrowEnd
	// The text tool's click: where the label's first letters go, in the middle of its line.
	const onLabel = {
		x: layout.label.x + layout.label.w / 2 - 40,
		y: layout.label.y + layout.label.h / 2,
	}
	// While "builds with" is typed, the typist waits right of label and wordmark, arrow and name tag clear of both.
	const labelOff = {
		x: Math.min(
			Math.max(layout.label.x + layout.label.w, mark.x + mark.w) + 12,
			frame.safe.x + frame.safe.w - cursorReach(names[0]).right
		),
		y: onLabel.y,
	}
	// Lu, who drew the arrow, lifts off up and to the right until her name tag clears the label.
	const lifted = {
		x: layout.arrowEnd.x + 24,
		y: layout.label.y - NAME_TAG.top - NAME_TAG.height - 6,
	}

	// ── The parts: the left one is fetched, finished; the right one is drawn ──
	const split = parts.length === 2 && !!parts[0].box && !!parts[1].box
	// A fetched part with a gap of its own comes in two trips, the piece next to the drawing first, so they never cross.
	const pieces = split && stagger ? piecesOf(logo, parts[0].contours) : null
	const fetched = split ? (pieces ? pieces[1] : parts[0].box!) : null
	const second = pieces ? pieces[0] : null
	// Without a finished part, Peter, Lu and Steve each draw a group of shapes, left to right (fewer pens for fewer shapes).
	const threePens = !split && parts.length === 3
	let peterContours = !split && parts.length >= 2 ? parts[0].contours : null
	let steveContours: number[] | null = null
	let drawnContours =
		split || peterContours ? parts[1].contours : fitted.contours.map((_, index) => index)
	const partBox = (box: Box): Box => ({
		x: L.x + box.x * L.w,
		y: L.y + box.y * L.h,
		w: box.w * L.w,
		h: box.h * L.h,
	})
	const carried = fetched && partBox(fetched)
	const carriedS = second && partBox(second)
	const drawnBox = split ? partBox(parts[1].box!) : L

	const text = settings.caption.trim()
	const captionBox =
		layout.caption && text
			? {
					x: layout.caption.x,
					y: layout.caption.y,
					w: layout.caption.w,
					h: layout.caption.size === 's' ? 24 : 32,
				}
			: null
	const line = layout.caption && text ? captionClick(layout.caption) : null
	// The lowest a cursor at work goes: its arrow inside the safe zone, which ends above tldraw's toolbar.
	const floor = frame.safe.y + frame.safe.h - cursorReach('').below
	// Where the room below the caption is gone: beside its right end, on the empty canvas, at most at the floor.
	const besideCaption = (p: Pt, who: number): Pt =>
		p.y <= floor || !captionBox
			? p
			: {
					x: Math.min(
						Math.max(p.x, captionBox.x + captionBox.w + 12),
						frame.safe.x + frame.safe.w - cursorReach(names[who]).right
					),
					y: Math.min(floor, captionBox.y + captionBox.h / 2),
				}

	// The first selection: from the empty canvas below up across the arrow to beside tldraw's logo, so it touches all
	// four pieces (tldraw's brush takes what it touches). It ends on the side tldraw's logo comes back from.
	const top = Math.min(L.y, mark.y) - 14
	const below =
		Math.max(L.y + L.h, mark.y + mark.h, captionBox ? captionBox.y + captionBox.h : 0) + 12
	// Off the caption's line, so the arrow and its name tag do not stand on what is being written.
	const captionOff = line && besideCaption({ x: line.x + 16, y: line.y + 26 }, 2)
	const clearA = besideCaption(
		upright ? { x: start.x - 12, y: below } : { x: L.x + L.w - Math.min(24, L.w * 0.15), y: below },
		0
	)
	const clearB = upright
		? { x: Math.max(L.x + L.w, mark.x + mark.w) + 14, y: L.y + L.h - Math.min(24, L.h * 0.25) }
		: { x: mark.x + Math.min(24, mark.w * 0.2), y: top }
	const everything: [TLShapeId, Box][] = [
		[ARROW_ID, between(start, end)],
		[LABEL_ID, layout.label],
		[MARK_ID, mark],
		[LOGO_ID, L],
	]
	if (captionBox) everything.push([CAPTION_ID, captionBox])

	// tldraw's logo: held at its lower edge, so the name tag hangs below it and never covers the wordmark; brought in
	// from the right a little off the line, so it snaps in.
	const markGrip = { x: mark.w * 0.5, y: mark.h - 3 }
	const markHome = { x: mark.x + markGrip.x, y: mark.y + markGrip.y }
	const markPickUp = { x: frame.width + 8 + markGrip.x, y: markHome.y + (upright ? 10 : 16) }
	const markDrag = Math.max(0.6, moveTime(distance(markPickUp, markHome), 0, limit, PEAK.entering))

	// ── Where everybody waits: in the corners around the whole lockup, with air to all of it (`lockupRests`) ──
	const lockup = [L, mark, between(start, end), layout.label]
	if (layout.caption)
		lockup.push({ x: layout.caption.x, y: layout.caption.y, w: layout.caption.w, h: 34 })
	// Near the work: Steve where the selection starts, Lu at the drawing's first stroke, Peter on the side the part comes from.
	const nearWork: Pt[] = [
		clearA,
		{ x: drawnBox.x + drawnBox.w / 2, y: drawnBox.y },
		{ x: L.x, y: L.y + L.h },
	]
	const rests = lockupRests(
		frame,
		names,
		corners.map((wish, who) => (wish === 'near-work' || wish === 'close' ? nearWork[who] : wish)),
		lockup,
		L,
		[],
		corners.includes('close')
	)

	// Steve rests where he typed the label, a little further right, so his last way is short and stays beside it.
	const steveRest = {
		x: Math.min(labelOff.x + 24, frame.safe.x + frame.safe.w - cursorReach(names[0]).right),
		y: labelOff.y,
	}
	const restClear = rests.every(
		(at, who) => who === 0 || distance(at, steveRest) > NAME_TAG.height + 40
	)
	if (restClear) rests[0] = steveRest

	// ── 1. Steve drags the selection over everything and deletes it ──
	const clearFrom = reset + (distance(rests[0], clearA) < 1 ? 0.05 : go(rests[0], clearA))
	const clearTo = clearFrom + brushTime(clearA, clearB)
	const clear = clearTo + SELECT_HOLD

	// ── 2. Lu draws the right part from the reset on; Peter fetches the left one ──
	const penFrom = Math.max(
		clear + 0.15,
		reset + 0.1 + go(rests[1], { x: drawnBox.x, y: drawnBox.y + drawnBox.h / 2 })
	)
	// With more pens than Lu's, Peter's sets on after hers and Steve's after his (`PENS`).
	const peterFrom = penFrom + (split ? 0 : phase.apart)
	const grab = carried && { x: carried.w * GRAB.x, y: carried.h * GRAB.y }
	const home = carried && grab ? { x: carried.x + grab.x, y: carried.y + grab.y } : null
	const reach = NAME_TAG.left + NAME_TAG.maxWidth
	const pickUp =
		carried && grab ? { x: -8 - Math.max(reach, carried.w - grab.x), y: home!.y } : null
	// A piece of the part is smaller and quicker to bring than the whole part.
	const dragTime =
		home && pickUp
			? Math.max(stagger ? 0.5 : 0.7, moveTime(distance(pickUp, home), 0, limit, PEAK.entering))
			: 0

	// ── 3. Peter drags a selection over both parts, from the top left corner: the fetched part is in it first, the drawing last ──
	const mergeA = { x: L.x - 14, y: L.y - 14 }
	const mergeB = { x: L.x + L.w + 14, y: L.y + L.h + 14 }
	const mergeBrush = brushTime(mergeA, mergeB)

	// ── 5. Lu draws the arrow; 6. Peter writes its label ──
	const arrowDraw = moveTime(distance(start, end), 0.6, limit, PEAK.hand)
	const labelTime = [...LABEL].length / RATE
	// The part comes in as the pen sets on: Peter sets out for the edge while the canvas is cleared.
	const outBy = reset + 0.1 + (home && pickUp ? go(rests[2], pickUp) : 0) + 0.05
	const dragFrom = Math.max(clear + 0.05, outBy)
	const dragTo = dragFrom + dragTime
	// The outer piece: out again from the inner one, and in with it.
	const grabS = carriedS && { x: carriedS.w * GRAB.x, y: carriedS.h * GRAB.y }
	const homeS = carriedS && grabS ? { x: carriedS.x + grabS.x, y: carriedS.y + grabS.y } : null
	const pickUpS =
		carriedS && grabS && homeS
			? { x: -8 - Math.max(reach, carriedS.w - grabS.x), y: homeS.y }
			: null
	const dragTimeS =
		homeS && pickUpS
			? Math.max(0.5, moveTime(distance(pickUpS, homeS), 0, limit, PEAK.entering))
			: 0
	const dragFromS = pickUpS && home ? dragTo + 0.15 + go(home, pickUpS) + 0.05 : 0
	const dragToS = dragFromS + dragTimeS
	const lastDown = pieces ? dragToS : home ? dragTo : penFrom
	const peterFree = pieces && homeS ? dragToS + 0.15 : dragTo + 0.15
	const peterAt = pieces && homeS ? homeS : (home ?? rests[2])
	// ── 4. tldraw's logo: Steve brings it in from the right while the pen draws, on the other side of the picture ──
	// Counted back from the hold: label, arrow, merge; the rest is the pen's. Where Steve is late for the arrow,
	// everything after the pen moves that much later, out of the hold.
	const steveReady = clear + 0.1 + go(clearB, markPickUp) + 0.05
	// The label's first letter waits until Lu has lifted off the arrow's end, her name tag clear of the label.
	const liftTime = go(end, lifted)
	const landed = Math.max(pause, 0.15 + liftTime)
	const nominalDrawFrom = beats.holdFrom - 0.1 - labelTime - landed - arrowDraw
	const nominalMergeFrom = nominalDrawFrom - pause - 0.03 - mergeBrush
	// Lu's way home from above the label runs past it where she rests lower: she waits there until it is typed.
	const luWaits = rests[1].y + NAME_TAG.top + NAME_TAG.height > layout.label.y
	// `extra` is hold time given to the pen; Peter is at the merge's corner in time, everybody home before the seam.
	const room =
		LOOP_SECONDS -
		0.05 -
		(beats.holdFrom - 0.1) -
		Math.max(
			0.15 + go(labelOff, rests[0]),
			luWaits ? 0.15 + go(lifted, rests[1]) : 0,
			captionOff ? 0.2 + go(captionOff, rests[2]) - CAPTION_LEAD : 0
		)
	const late = Math.min(
		Math.max(0, room),
		Math.max(
			0,
			steveReady + markDrag + 0.2 - nominalDrawFrom,
			peterFree + go(peterAt, mergeA) + 0.05 - nominalMergeFrom
		) + extra
	)
	const labelTo = beats.holdFrom - 0.1 + late
	const labelFrom = labelTo - labelTime
	// Steve clicks into the label and steps off before its first letter.
	const stepOff = go(onLabel, labelOff)
	const labelClick = labelFrom - 0.07 - stepOff
	// The arrow lands on tldraw's logo, the pointer goes up a moment later, and Lu lifts off before the label is typed.
	const bindAt = labelFrom - landed
	const drawTo = bindAt + 0.12
	const drawFrom = bindAt - arrowDraw
	// The arrow sets off as the drawing resolves into the logo, not after it.
	const merge = drawFrom - pause
	const mergeFrom = merge - 0.03 - mergeBrush
	// The pen is done before the brush reaches the drawing.
	const touchDrawn =
		mergeFrom +
		mergeBrush * Math.max(0, Math.min(1, (drawnBox.x - mergeA.x) / (mergeB.x - mergeA.x)))
	let penTo = Math.max(penFrom + 0.4, touchDrawn - 0.1 - pause)
	// A moment after the last part is down, before the merge where time allows; as late as the arrow allows where Steve draws.
	const markFrom = threePens
		? Math.max(steveReady, drawFrom - 0.25 - markDrag)
		: Math.max(steveReady, Math.min(lastDown + ALONE, mergeFrom - 0.1 - markDrag))
	const markTo = markFrom + markDrag
	// Both pieces are down before the merge, and Peter gets from the outer one to the selection's corner.
	const staggered = !!pieces && !!carriedS && !!homeS && peterFree + go(homeS, mergeA) <= mergeFrom
	const merger = 2
	const toPage = (p: Pt) => ({ x: L.x + p.x, y: L.y + p.y })
	// The pens share the logo by the time each has (Steve's is shortest). A pen short of time hands shapes on, up to
	// `ROUNDS` times; with next to no time Steve draws nothing. Shapes are outlines with their counters.
	// A pen's share counts as drawn only with its counters too: a plan that drops one draws every shape as a bare
	// outline (no fill could cover the hole), and Connect would look unlike the other styles with the same fill.
	const drawsAll = (pen: Stroke[], group: number[]) =>
		drawsEveryShape(fitted, pen, group) && drawsWhole(pen)
	const topRight = { x: L.x + L.w, y: L.y }
	const steveWindow =
		Math.min(
			mergeFrom + (mergeBrush * 2) / 3 - 0.1 - pause,
			markFrom - 0.2 - go(topRight, markPickUp)
		) - Math.max(peterFrom + phase.apart, clear + 0.1 + go(clearB, topRight))
	// By what each pen can draw: its time at its own pace.
	const weights = [
		(mergeFrom - 0.6 - peterFrom) * phase.peter,
		(penTo - penFrom) * phase.lu,
		steveWindow * phase.steve,
	].map((window) => Math.max(0, window))
	if (weights[2] < 0.35) weights.pop()
	const luFrom = penTo
	const steveStart = (contours: number[]) => {
		const points = contours.flatMap((index) => fitted.contours[index].points)
		return toPage({
			x: Math.max(...points.map((p) => p.x)),
			y: Math.min(...points.map((p) => p.y)),
		})
	}
	let strokes: Stroke[] = []
	let peterTo = 0
	let peterStrokes: Stroke[] = []
	let steveFrom = 0
	let steveTo = 0
	let steveStrokes: Stroke[] = []
	// The shares of the round that left the fewest shapes undrawn: a later round can be worse, and then that one is run again.
	let best = { missing: Infinity, weights: [...weights] }
	let replay = false
	for (let round = 0; round < ROUNDS + 1; round++) {
		if (threePens) {
			const groups = byShapes(
				logo.trace,
				logo.trace.contours.map((_, index) => index),
				weights,
				true
			)
			peterContours = groups.length >= 2 ? groups[0] : null
			drawnContours = groups.length >= 2 ? groups[1] : groups[0]
			steveContours = groups.length === 3 ? groups[2] : null
		}
		penTo = luFrom
		const penPlan = () =>
			planStrokes(fitted, penSettings, {
				from: penFrom,
				to: penTo,
				indices: drawnContours,
				approach: Math.max(clear - 0.3, reset + 0.2),
				limit: penLimit * phase.lu,
			})
		strokes = penPlan()
		// From the drawing's last stroke Lu goes on to the arrow's start: the pen ends early enough for that way.
		for (let tries = 0; tries < 3 && strokes.length; tries++) {
			const latest = drawFrom - 0.08 - go(toPage(strokes[strokes.length - 1].end), start) - 0.1
			if (penTo <= latest + 1e-3 || latest < penFrom + 0.4) break
			penTo = latest
			strokes = penPlan()
		}

		// Peter's pen: from the clear canvas until he has to set out for the merge's corner.
		peterTo = mergeFrom - 0.3
		const peterGroup = peterContours
		const peterPlan = () =>
			peterGroup
				? planStrokes(fitted, penSettings, {
						from: peterFrom,
						to: peterTo,
						indices: peterGroup,
						approach: Math.max(clear - 0.3, reset + 0.2),
						limit: penLimit * phase.peter,
					})
				: []
		peterStrokes = peterPlan()
		for (let tries = 0; tries < 3 && peterStrokes.length; tries++) {
			const latest =
				mergeFrom - 0.15 - go(toPage(peterStrokes[peterStrokes.length - 1].end), mergeA)
			if (peterTo <= latest + 1e-3 || latest < peterFrom + 0.4) break
			peterTo = latest
			peterStrokes = peterPlan()
		}
		// Steve's pen: from his selection's end until he leaves for tldraw's logo, done before the brush reaches his shapes.
		const steveGroup = steveContours
		steveFrom = steveGroup
			? Math.max(peterFrom + phase.apart, clear + 0.1 + go(clearB, steveStart(steveGroup)))
			: 0
		const steveLeft = steveGroup
			? Math.min(
					...steveGroup.flatMap((index) => fitted.contours[index].points.map((p) => L.x + p.x))
				)
			: 0
		const touchSteve =
			mergeFrom +
			mergeBrush * Math.max(0, Math.min(1, (steveLeft - mergeA.x) / (mergeB.x - mergeA.x)))
		steveTo = Math.min(touchSteve - 0.1 - pause, markFrom - 0.2 - go(topRight, markPickUp))
		const stevePlan = () =>
			steveGroup
				? planStrokes(fitted, penSettings, {
						from: steveFrom,
						to: Math.max(steveTo, steveFrom + 0.05),
						indices: steveGroup,
						approach: clear + 0.05,
						limit: penLimit * phase.steve,
					})
				: []
		steveStrokes = stevePlan()
		if (steveStrokes.length) {
			const first = clear + 0.1 + go(clearB, toPage(steveStrokes[0].contour.points[0]))
			if (first > steveFrom + 1e-3) {
				steveFrom = first
				steveStrokes = stevePlan()
			}
		}
		for (let tries = 0; tries < 3 && steveStrokes.length; tries++) {
			const latest = Math.min(
				touchSteve - 0.1 - pause,
				markFrom - 0.2 - go(toPage(steveStrokes[steveStrokes.length - 1].end), markPickUp)
			)
			if (steveTo <= latest + 1e-3) break
			steveTo = latest
			steveStrokes = stevePlan()
		}
		if (!threePens) break
		const done = [
			drawsAll(peterStrokes, peterContours ?? []) && drawsInTime(peterStrokes),
			drawsAll(strokes, drawnContours) && drawsInTime(strokes),
			drawsAll(steveStrokes, steveContours ?? []) && drawsInTime(steveStrokes),
		].slice(0, weights.length)
		if (replay || done.every(Boolean)) break
		const drawnNow = new Set(
			[...strokes, ...peterStrokes, ...steveStrokes].map((item) => item.index)
		)
		const missing = [...drawnContours, ...(peterContours ?? []), ...(steveContours ?? [])].filter(
			(index) => fitted.contours[index].depth % 2 === 0 && !drawnNow.has(index)
		).length
		if (missing < best.missing) best = { missing, weights: [...weights] }
		if (done.every((ok) => !ok) || round >= ROUNDS - 1) {
			if (missing <= best.missing) break
			weights.splice(0, weights.length, ...best.weights)
			replay = true
			continue
		}
		done.forEach((ok, who) => {
			if (!ok) weights[who] *= 0.65
		})
		// Steve's last shapes go to the others before he goes without any.
		if (weights.length === 3 && weights[2] < 0.2) weights.pop()
	}
	const steveFirst = steveStrokes.length ? toPage(steveStrokes[0].contour.points[0]) : clearB
	const steveLast = steveStrokes.length ? toPage(steveStrokes[steveStrokes.length - 1].end) : clearB
	const stevePenAt = (s: number): Pt | null => {
		for (const item of steveStrokes) {
			if (s < item.travelFrom || s >= item.drawTo) continue
			if (s >= item.drawFrom) return toPage(item.penAt(s))
			return item.from
				? lerpPt(toPage(item.from), toPage(item.contour.points[0]), item.way(s))
				: null
		}
		return null
	}
	const allStrokes = [...strokes, ...peterStrokes, ...steveStrokes]
	const peterFirst = peterStrokes.length ? toPage(peterStrokes[0].contour.points[0]) : rests[2]
	const peterLast = peterStrokes.length
		? toPage(peterStrokes[peterStrokes.length - 1].end)
		: rests[2]
	const peterPenAt = (s: number): Pt | null => {
		for (const item of peterStrokes) {
			if (s < item.travelFrom || s >= item.drawTo) continue
			if (s >= item.drawFrom) return toPage(item.penAt(s))
			return item.from
				? lerpPt(toPage(item.from), toPage(item.contour.points[0]), item.way(s))
				: null
		}
		return null
	}
	const peterSetOut = Math.max(reset, peterFrom - go(rests[2], peterFirst))

	// ── The pen ──
	const firstPoint = strokes.length ? toPage(strokes[0].contour.points[0]) : middleOf(drawnBox)
	const lastPoint = strokes.length ? toPage(strokes[strokes.length - 1].end) : firstPoint
	const penAt = (s: number): Pt | null => {
		for (const item of strokes) {
			if (s < item.travelFrom || s >= item.drawTo) continue
			if (s >= item.drawFrom) return toPage(item.penAt(s))
			return item.from
				? lerpPt(toPage(item.from), toPage(item.contour.points[0]), item.way(s))
				: null
		}
		return null
	}
	const penSetOut = Math.max(reset, penFrom - go(rests[1], firstPoint))
	const pointerAt = (s: number): Pt =>
		s < bindAt ? toward(start, end, distance(start, end) * hand(span(s, drawFrom, bindAt))) : end

	// ── Ways: between two jobs a hand drifts over to the next one rather than stand ──
	const towards = (a: Pt, b: Pt, free: number, due: number): Leg => {
		const need = go(a, b)
		return { from: Math.max(free, due - Math.max(need, Math.min(1.2, due - free))), to: due, a, b }
	}
	const clearLeg: Leg = {
		from: clearFrom,
		to: clearTo,
		a: clearA,
		b: clearB,
		pace: sweep(clearTo - clearFrom),
		bow: 0,
	}
	const mergeLeg: Leg = {
		from: mergeFrom,
		to: mergeFrom + mergeBrush,
		a: mergeA,
		b: mergeB,
		pace: sweep(mergeBrush),
		bow: 0,
	}
	const markLeg: Leg = {
		from: markFrom,
		to: markTo,
		a: markPickUp,
		b: markHome,
		pace: entering,
		bow: 0,
	}
	// Peter, who merges, types the caption: once the arrow is drawn, or as much sooner as a long one needs.
	const latest = labelTo - CAPTION_LEAD
	const typeClick = line
		? Math.max(merge + 0.3 + go(mergeB, line), Math.min(drawTo + 0.1, latest - typingTime(text)))
		: 0
	const typing = line ? planTyping(text, typeClick, latest) : null
	const afterMerge: Leg[] =
		!line || !captionOff || !typing
			? [{ from: merge + 0.3, to: merge + 0.3 + go(mergeB, rests[2]), a: mergeB, b: rests[2] }]
			: [
					towards(mergeB, line, merge + 0.3, typing.click),
					{
						from: typing.click + 0.1,
						to: typing.click + 0.1 + go(line, captionOff),
						a: line,
						b: captionOff,
						bow: 0,
					},
					{
						from: typedBy(typing) + 0.2,
						to: typedBy(typing) + 0.2 + go(captionOff, rests[2]),
						a: captionOff,
						b: rests[2],
					},
				]
	// Steve: the selection, out beyond the right edge, in with tldraw's logo, over to the arrow for its label.
	const steve: Leg[] = [
		towards(rests[0], clearA, reset, clearFrom),
		clearLeg,
		...(steveStrokes.length
			? [
					{ from: clear + 0.05, to: steveFrom, a: clearB, b: steveFirst },
					towards(steveLast, markPickUp, steveTo + 0.1, markFrom - 0.05),
				]
			: [towards(clearB, markPickUp, clear + 0.1, markFrom - 0.05)]),
		markLeg,
		towards(markHome, onLabel, markTo + 0.15, labelClick - 0.05),
		{ from: labelClick + 0.05, to: labelClick + 0.05 + stepOff, a: onLabel, b: labelOff, bow: 0 },
		{
			from: labelTo + 0.15,
			to: labelTo + 0.15 + go(labelOff, rests[0]),
			a: labelOff,
			b: rests[0],
		},
	]
	const luHome = luWaits ? labelTo + 0.15 : drawTo + 0.13 + liftTime
	// Lu draws, and goes on from the drawing's end to the arrow's start, which is near it.
	const lu: Leg[] = [
		{ from: penSetOut, to: penFrom, a: rests[1], b: firstPoint },
		towards(lastPoint, start, penTo + 0.1, drawFrom - 0.08),
		{ from: drawFrom, to: drawTo, a: start, b: end, bow: 0 },
		{ from: drawTo + 0.03, to: drawTo + 0.03 + liftTime, a: end, b: lifted, bow: 0 },
		{
			from: luHome,
			to: luHome + go(lifted, rests[1]),
			a: lifted,
			b: rests[1],
		},
	]
	// Peter: out of the picture on the side the part comes from and straight back with it, once or twice; then the merge.
	const peterLegs: Leg[] = []
	const pieceLeg: Leg | null =
		pickUp && home
			? { from: dragFrom, to: dragTo, a: pickUp, b: home, pace: entering, bow: 0 }
			: null
	const secondLeg: Leg | null =
		pickUpS && homeS && home
			? { from: dragFromS, to: dragToS, a: pickUpS, b: homeS, pace: entering, bow: 0 }
			: null
	if (pickUp && home && pieceLeg) {
		const outFrom = Math.max(reset + 0.1, dragFrom - 0.05 - go(rests[2], pickUp))
		peterLegs.push({ from: outFrom, to: dragFrom - 0.05, a: rests[2], b: pickUp }, pieceLeg)
		if (secondLeg && pickUpS)
			peterLegs.push({ from: dragTo + 0.15, to: dragFromS - 0.05, a: home, b: pickUpS }, secondLeg)
	}
	if (peterStrokes.length)
		peterLegs.push(
			{ from: peterSetOut, to: peterFrom, a: rests[2], b: peterFirst },
			towards(peterLast, mergeA, peterTo + 0.1, mergeFrom)
		)
	else peterLegs.push(towards(peterAt, mergeA, peterFree, mergeFrom))
	peterLegs.push(mergeLeg, ...afterMerge)
	const ways = [steve, lu, peterLegs]
	// A free way keeps its bow where the cursor shows, above the floor: outside the picture it is left out (`inPicture`).
	const picture = { x: 2, y: 2, w: frame.width - 16, h: Math.min(frame.height - 20, floor) - 2 }

	const boxOf = (a: Pt, b: Pt): Box => ({
		x: Math.min(a.x, b.x),
		y: Math.min(a.y, b.y),
		w: Math.abs(b.x - a.x),
		h: Math.abs(b.y - a.y),
	})
	// Off the line by this much across it: down side by side, sideways one above the other.
	const markBox = (s: number, snaps: boolean): Box => {
		const at = along([markLeg], s)
		const box = { ...mark, x: Math.round(at.x - markGrip.x), y: Math.round(at.y - markGrip.y) }
		const offLine = upright ? box.x - mark.x : box.y - mark.y
		if (!snaps || Math.abs(offLine) > SNAP) return box
		return upright ? { ...box, x: mark.x } : { ...box, y: mark.y }
	}
	const touching = (brush: Box) =>
		everything
			.filter(
				([, box]) =>
					brush.x < box.x + box.w &&
					brush.x + brush.w > box.x &&
					brush.y < box.y + box.h &&
					brush.y + brush.h > box.y
			)
			.map(([id]) => id)
	const carrier = 0
	const labeller = 0
	const brushes = (s: number): Box | null => {
		if (s >= clearFrom && s < clearTo) return boxOf(clearA, along([clearLeg], s))
		if (s >= mergeFrom && s < mergeFrom + mergeBrush) return boxOf(mergeA, along([mergeLeg], s))
		return null
	}
	const strokeIds = allStrokes.map((item) => strokeId(item.index))

	return {
		// Shapes no pen draws, left to the real logo (counters are cut out by their outline's fill and do not count).
		missing: (() => {
			const drawn = new Set(allStrokes.map((item) => item.index))
			return [...drawnContours, ...(peterContours ?? []), ...(steveContours ?? [])].filter(
				(index) => fitted.contours[index].depth % 2 === 0 && !drawn.has(index)
			).length
		})(),
		penWindow: penTo - penFrom,
		// How many of the three draw.
		pens: [strokes, peterStrokes, steveStrokes].filter((pen) => pen.length).length,
		// The finished logo stands still from the end of the merge's fade, across the seam, until Delete.
		hold: LOOP_SECONDS - (merge + RESOLVE) + clear,
		staggered,
		complete:
			drawsAll(strokes, drawnContours) &&
			drawsAll(peterStrokes, peterContours ?? []) &&
			drawsAll(steveStrokes, steveContours ?? []) &&
			[strokes, peterStrokes, steveStrokes].every(drawsInTime),
		penInTime: [strokes, peterStrokes, steveStrokes].every(drawsInTime),
		// How much faster than the cursor's limit the quickest way between two actions would have to go: 1 or less is in time.
		rush: rushOf(ways, limit),
		clear,
		merge,
		strokes: allStrokes,
		fetched,
		fetchedAt(s) {
			if (!carried || !grab || !pickUp || !home || s < dragFrom) return null
			if (s >= dragTo) return carried
			const at = along([pieceLeg!], s)
			return { ...carried, x: at.x - grab.x, y: at.y - grab.y }
		},
		second,
		secondAt(s) {
			if (!carriedS || !grabS || !homeS || !secondLeg || s < dragFromS) return null
			if (s >= dragToS) return carriedS
			const at = along([secondLeg], s)
			return { ...carriedS, x: at.x - grabS.x, y: at.y - grabS.y }
		},
		markAt(s) {
			if (s < clear || s >= markTo) return mark
			if (s < markFrom) return null
			return markBox(s, true)
		},
		typing,
		start,
		arrow(s) {
			if (s < clear) return { tip: end, label: LABEL, bound: false }
			if (s < drawFrom) return null
			if (s < bindAt) {
				const tip = pointerAt(s)
				// The arrow tool makes no arrow before the pointer has moved a little.
				if (distance(start, tip) < MIN_DRAG) return null
				return { tip, label: '', bound: false }
			}
			const typed =
				s < labelFrom ? 0 : Math.min([...LABEL].length, Math.floor((s - labelFrom) * RATE) + 1)
			return { tip: end, label: [...LABEL].slice(0, typed).join(''), bound: false }
		},
		cursor(who, s) {
			if (who === 1 && s >= penFrom && s < penTo) return penAt(s) ?? lastPoint
			if (who === 1 && s >= penTo && s < lu[1].from) return lastPoint
			if (who === 2 && peterStrokes.length && s >= peterFrom && s < peterTo)
				return peterPenAt(s) ?? peterLast
			if (who === 2 && peterStrokes.length && s >= peterTo && s < peterLegs[1].from)
				return peterLast
			if (who === 0 && steveStrokes.length && s >= steveFrom && s < steveTo)
				return stevePenAt(s) ?? steveLast
			if (who === 0 && steveStrokes.length && s >= steveTo && s < steve[3].from) return steveLast
			// Lu's pointer follows the arrow's drag exactly, not an eased leg.
			if (who === 1 && s >= drawFrom && s < drawTo) return pointerAt(s)
			return along(ways[who], s, picture)
		},
		selected(who, s) {
			const brush = brushes(s)
			// tldraw's brush takes every shape it touches.
			if (who === 0 && brush && s < clearTo) return touching(brush)
			if (who === 0 && s >= clearTo && s < clear) return everything.map(([id]) => id)
			if (who === merger && brush && s >= mergeFrom) {
				// The brush grows to the right: the fetched pieces first, the drawing as it reaches it.
				const reached = (box: Box | null) => !!box && brush.x + brush.w > box.x
				return [
					...(reached(carriedS) ? [FETCHED_2_ID] : []),
					...(reached(carried) ? [FETCHED_ID] : []),
					...(reached(drawnBox) && brush.y + brush.h > drawnBox.y ? strokeIds : []),
				]
			}
			if (who === merger && s >= merge && s < merge + 0.3) return [LOGO_ID]
			// A part in hand is selected; a new arrow once the pointer is up, and the arrow whose label is written.
			if (who === 1) return s >= drawTo && s < drawTo + 0.25 ? [ARROW_ID] : []
			if (who === 2 && carriedS && s >= dragFromS && s < dragToS + 0.15) return [FETCHED_2_ID]
			if (who === 2 && carried && s >= dragFrom && s < dragTo + 0.15) return [FETCHED_ID]
			if (who === carrier && s >= markFrom && s < markTo + 0.15) return [MARK_ID]
			return who === labeller && s >= labelFrom && s < labelTo + 0.15 ? [LABEL_ID] : []
		},
		brush: (who, s) =>
			who === 0 && s < clear ? brushes(s) : who === merger && s >= mergeFrom ? brushes(s) : null,
	}
}
