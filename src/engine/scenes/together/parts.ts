import { breakIn, type LogoTrace } from '../../trace'
import { isCleanColumn } from '../canvas'

export interface Box {
	x: number
	y: number
	w: number
	h: number
}

/** One piece of the logo that a collaborator brings to the canvas. */
interface LogoPart {
	/** Indices into `trace.contours`: outlines together with everything they enclose. */
	contours: number[]
	/** The part's ink with its antialiased fringe, as fractions of the logo's width and height. */
	box: Box
	/** Share of the logo's ink, 0 – 1. */
	share: number
}

/** A gap narrower than this (trace pixels, or this share of the long side) is kerning, not a place to cut. */
const MIN_GAP = 3
const MIN_GAP_SHARE = 0.003
/** A part smaller than this share of the ink is a dot or a trademark sign, nothing to hand to a person. */
const MIN_SHARE = 0.12
/** Antialiasing reaches about a pixel past the traced edge. Half the smallest gap, so parts never overlap. */
const FRINGE = 1.5
/** A gap this many times the logo's usual gap between letters is a word space or a mark beside its wordmark. */
const WIDE_GAP = 1.6

interface Component {
	contours: number[]
	ink: number
	/** minX, minY, maxX, maxY in trace pixels. */
	bounds: [number, number, number, number]
}

const cache = new WeakMap<LogoTrace, LogoPart[]>()

/**
 * Cut a logo into up to three parts, only at its own gaps (an empty column or row), the cuts that share the ink
 * most evenly. A second cut may run the other way, so a mark above a wordmark comes apart too. Never inside a word:
 * a logo with a clean place to cut (a read word break, a row, a mark beside its wordmark: `isCleanColumn`) is cut
 * only at such places, else fewer parts. Only a logo without one, a single word, comes apart at letter gaps
 * (Google → Go · og · le). A logo without any gap is one part.
 */
export function cutLogo(trace: LogoTrace): LogoPart[] {
	const hit = cache.get(trace)
	if (hit) return hit

	const components = inkComponents(trace)
	const total = inkOf(components) || 1
	const minGap = Math.max(MIN_GAP, Math.max(trace.width, trace.height) * MIN_GAP_SHARE)

	let best: Component[][] = [components]
	let bestScore = Infinity
	let bestWords = 0
	const consider = (groups: Component[][], words: number) => {
		const shares = groups.map((group) => inkOf(group) / total)
		if (Math.min(...shares) < MIN_SHARE) return
		// More parts win; then more cuts at read word breaks over cuts beside a mark; then the evener split.
		const score = shares.reduce((sum, share) => sum + (share - 1 / groups.length) ** 2, 0)
		const better =
			groups.length !== best.length
				? groups.length > best.length
				: words !== bestWords
					? words > bestWords
					: score < bestScore
		if (better) {
			best = groups
			bestScore = score
			bestWords = words
		}
	}
	// With a reading, a wide gap (a mark beside its wordmark, a row between a mark and its name) counts as a word
	// break too, so a case break never wins over it: DuckDuckGo stays mark · wordmark. Without one, nothing counts.
	const row = [...components].sort((a, b) => a.bounds[0] - b.bounds[0])
	const gaps = row
		.slice(1)
		.map((c, i) => c.bounds[0] - row[i].bounds[2])
		.filter((gap) => gap > 0)
		.sort((a, b) => a - b)
	const wide = Math.max(minGap, (gaps[gaps.length >> 1] ?? 0) * WIDE_GAP)
	const word = (axis: 0 | 1, from: number, to: number) =>
		trace.breaks?.length ? (axis === 1 || to - from >= wide || breakIn(trace, from, to) ? 1 : 0) : 0
	const top = splits(components, minGap, word)
	// Words are known: a column cut must fall between them or beside the mark (Walter P Moore, not "wa · lter").
	const clean = (axis: 0 | 1, from: number, to: number) =>
		axis === 1 || isCleanColumn(trace, from, to)
	const lettered = !trace.breaks?.length && !top.some(([, , , cut]) => clean(...cut))
	const allowed = (list: Split[]) => (lettered ? list : list.filter(([, , , cut]) => clean(...cut)))
	for (const [before, after, w0] of allowed(top)) {
		consider([before, after], w0)
		for (const [a, b, w] of allowed(splits(before, minGap, word))) consider([a, b, after], w0 + w)
		for (const [a, b, w] of allowed(splits(after, minGap, word))) consider([before, a, b], w0 + w)
	}

	// Nothing traced (a logo of specks): one part, the whole image.
	const whole = { contours: [], box: { x: 0, y: 0, w: 1, h: 1 }, share: 1 }
	const parts = best.map((group): LogoPart => {
		if (!group.length) return whole
		const minX = Math.max(0, Math.min(...group.map((c) => c.bounds[0])) - FRINGE)
		const minY = Math.max(0, Math.min(...group.map((c) => c.bounds[1])) - FRINGE)
		const maxX = Math.min(trace.width, Math.max(...group.map((c) => c.bounds[2])) + FRINGE)
		const maxY = Math.min(trace.height, Math.max(...group.map((c) => c.bounds[3])) + FRINGE)
		return {
			contours: group.flatMap((c) => c.contours).sort((a, b) => a - b),
			box: {
				x: minX / trace.width,
				y: minY / trace.height,
				w: (maxX - minX) / trace.width,
				h: (maxY - minY) / trace.height,
			},
			share: inkOf(group) / total,
		}
	})
	cache.set(trace, parts)
	return parts
}

const inkOf = (components: Component[]) => components.reduce((sum, c) => sum + c.ink, 0)

/** Connected pieces of ink: every outline with its counters and islands. */
function inkComponents(trace: LogoTrace): Component[] {
	const byOutline = new Map<number, Component>()
	trace.contours.forEach((contour, index) => {
		let root = index
		while (trace.contours[root].parent >= 0) root = trace.contours[root].parent
		let component = byOutline.get(root)
		if (!component)
			byOutline.set(
				root,
				(component = { contours: [], ink: 0, bounds: [Infinity, Infinity, -Infinity, -Infinity] })
			)
		component.contours.push(index)
		// Counters take ink away, islands inside them add it back.
		component.ink += contour.depth % 2 ? -contour.area : contour.area
		if (index !== root) return
		for (const p of contour.points) {
			if (p.x < component.bounds[0]) component.bounds[0] = p.x
			if (p.y < component.bounds[1]) component.bounds[1] = p.y
			if (p.x > component.bounds[2]) component.bounds[2] = p.x
			if (p.y > component.bounds[3]) component.bounds[3] = p.y
		}
	})
	return [...byOutline.values()]
}

/** Two sides of a cut, `word` 1 where its gap is a read word break, and the empty band it runs through. */
type Split = [Component[], Component[], number, [axis: 0 | 1, from: number, to: number]]

/** Every split of the components along an empty column or row. */
function splits(
	components: Component[],
	minGap: number,
	word: (axis: 0 | 1, from: number, to: number) => number
): Split[] {
	const out: Split[] = []
	for (const axis of [0, 1] as const) {
		const sorted = [...components].sort((a, b) => a.bounds[axis] - b.bounds[axis])
		if (sorted.length < 2) continue
		let reach = sorted[0].bounds[axis + 2]
		for (let i = 1; i < sorted.length; i++) {
			if (sorted[i].bounds[axis] - reach >= minGap)
				out.push([
					sorted.slice(0, i),
					sorted.slice(i),
					word(axis, reach, sorted[i].bounds[axis]),
					[axis, reach, sorted[i].bounds[axis]],
				])
			reach = Math.max(reach, sorted[i].bounds[axis + 2])
		}
	}
	return out
}
