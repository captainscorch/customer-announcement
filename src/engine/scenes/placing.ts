import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import { LOOP_SECONDS } from '../../lib/types'
import type { CaptionBox } from '../caption'
import { logoSize, type Frame } from '../frame'
import { clearSpace, distance, travelTime, type Leg } from '../motion'
import { cursorReach, NAME_TAG } from '../nametag'
import type { Pt } from '../trace'

/** Where logo and caption stand for the scenes that keep the logo in the middle: the box Sketch and Together give it, so a change of style does not move it. */

export interface Box {
	x: number
	y: number
	w: number
	h: number
}

interface Centred {
	logo: Box
	caption: CaptionBox | null
	/** Lower edge of logo and caption together. */
	bottom: number
}

/** Height of a caption's line and its distance from the logo, by tldraw's text size. */
export function captionRoom(
	frame: Frame,
	settings: Settings
): { size: 's' | 'm'; height: number; gap: number } {
	const size = frame.width < 700 ? 's' : 'm'
	return settings.caption.trim()
		? { size, height: size === 's' ? 24 : 32, gap: 20 }
		: { size, height: 0, gap: 0 }
}

/** Logo and caption in the middle of what tldraw's UI and the safe zone leave free. */
export function centred(frame: Frame, logo: PreparedLogo, settings: Settings): Centred {
	const { safe } = frame
	const room = captionRoom(frame, settings)
	const { w, h } = logoSize(frame, logo, settings.logoScale, room.height + room.gap)
	const x = Math.round(frame.width / 2 - w / 2)
	const y = Math.round(safe.y + (safe.h - h - room.gap - room.height) / 2)
	const captionWidth = Math.min(frame.width - 48, 560)
	return {
		logo: { x, y, w, h },
		caption: room.height
			? {
					x: Math.round(frame.width / 2 - captionWidth / 2),
					y: Math.round(y + h + room.gap),
					w: captionWidth,
					size: room.size,
				}
			: null,
		bottom: y + h + room.gap + room.height,
	}
}

/** How far a cursor with a name tag reaches below its tip. */
const TAG_BELOW = NAME_TAG.top + NAME_TAG.height
/** Below, the frame's safe area keeps 16 px from tldraw's toolbar. A name tag may use most of that. */
const BORROW = 12

/** The first wish pushed into the picture's safe area. */
function pushedIn(frame: Frame, name: string, wish: Pt): Pt {
	const { safe } = frame
	const reach = cursorReach(name)
	return {
		x: Math.min(Math.max(wish.x, safe.x), safe.x + safe.w - reach.right),
		y: Math.min(Math.max(wish.y, safe.y), safe.y + safe.h + BORROW - TAG_BELOW),
	}
}

/** A resting place for a cursor with a name tag: the first of `wishes` with arrow and tag in the safe area, outside every box of `keep` (each with its own air) and off anybody resting already; else the free place nearest the first, or null. */
function freePlace(
	frame: Frame,
	name: string,
	wishes: Pt[],
	keep: { box: Box; air: number }[],
	taken: { at: Pt; name: string }[]
): Pt | null {
	const { safe } = frame
	const reach = cursorReach(name)
	const fits = (p: Pt) => {
		const right = p.x + reach.right
		const below = p.y + reach.below
		if (p.x < safe.x || right > safe.x + safe.w || p.y < safe.y || below > safe.y + safe.h + BORROW)
			return false
		for (const { box, air } of keep) {
			if (
				right > box.x - air &&
				p.x < box.x + box.w + air &&
				below > box.y - air &&
				p.y < box.y + box.h + air
			)
				return false
		}
		for (const other of taken) {
			const theirs = cursorReach(other.name)
			if (
				p.x < other.at.x + theirs.right + 8 &&
				right + 8 > other.at.x &&
				p.y < other.at.y + theirs.below + 6 &&
				below + 6 > other.at.y
			)
				return false
		}
		return true
	}
	const pushed = pushedIn(frame, name, wishes[0])
	return wishes.find(fits) ?? (fits(pushed) ? pushed : nearestFit(frame, pushed, fits))
}

/** Where no wish fits (a tall logo whose clear space takes the middle of the picture): the free place nearest the first. */
function nearestFit(frame: Frame, near: Pt, fits: (p: Pt) => boolean): Pt | null {
	const { safe } = frame
	const STEP = 8
	let best: Pt | null = null
	let bestDistance = Infinity
	for (let y = safe.y; y <= safe.y + safe.h; y += STEP) {
		for (let x = safe.x; x <= safe.x + safe.w; x += STEP) {
			const d = (x - near.x) ** 2 + (y - near.y) ** 2
			if (d < bestDistance && fits({ x, y })) {
				best = { x, y }
				bestDistance = d
			}
		}
	}
	return best
}

/** A corner of a lockup, where a cursor rests at a distance. */
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/** The least room between a resting cursor and any part of a lockup, in CSS px of the stage. */
const LOCKUP_AIR_MIN = 32
/** And as a share of the customer's logo's height, where that is more. */
const LOCKUP_AIR_SHARE = 0.5

/** The room a resting cursor keeps from a logo and everything beside it: half the logo's height, 32 px at least. Twice the clear space, which only rules frame 0: at rest the team stands back. */
export const restAir = (logo: { h: number }) =>
	Math.max(LOCKUP_AIR_MIN, Math.round(logo.h * LOCKUP_AIR_SHARE))

/** The box around all parts of a lockup. */
function hullOf(boxes: Box[]): Box {
	const x = Math.min(...boxes.map((b) => b.x))
	const y = Math.min(...boxes.map((b) => b.y))
	return {
		x,
		y,
		w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
		h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
	}
}

/**
 * Resting places around a lockup (customer's logo, arrow, label, tldraw's logo, caption) with air: every cursor and
 * tag keeps `restAir` from the box around all of it, and nobody rests between its parts.
 *
 * A wish is a corner, where one rests beyond it at the first free side, or a point, taken straight out of the air
 * to the nearest side (for scenes whose ways from the corners are too long). Where none is free, the free place
 * nearest the first (`freePlace`), so everybody stays on their side; failing that, the same with the tight air,
 * which still keeps the clear space, then beside the lockup's other parts. `close` uses the tight air at once.
 * `others` rest already and are kept clear of.
 */
export function lockupRests(
	frame: Frame,
	names: string[],
	wishes: (Corner | Pt)[],
	parts: Box[],
	logo: Box,
	others: { at: Pt; name: string }[] = [],
	close = false
): Pt[] {
	const hull = hullOf(parts)
	const taken = [...others]
	// No room for the full air (a square picture with a tall lockup): the tight air, the clear space and a little more.
	const roomy = { air: restAir(logo), keep: [{ box: hull, air: restAir(logo) }] }
	const logoAir = { box: logo, air: clearSpace(logo) + TIGHT_AIR }
	const tight = { air: TIGHT_AIR, keep: [{ box: hull, air: TIGHT_AIR }, logoAir] }
	// No room even so (a square picture with a caption, a tall logo): beside the arrow or the caption, never in the
	// clear space or on any part of the lockup.
	const loose = [logoAir, ...parts.map((box) => ({ box, air: 4 }))]
	return names.map((name, who) => {
		const tightPlaces = placesFor(name, wishes[who], hull, tight.air)
		const found =
			(close
				? null
				: freePlace(
						frame,
						name,
						placesFor(name, wishes[who], hull, roomy.air),
						roomy.keep,
						taken
					)) ??
			freePlace(frame, name, tightPlaces, tight.keep, taken) ??
			freePlace(frame, name, tightPlaces, loose, taken) ??
			pushedIn(frame, name, tightPlaces[0])
		const at = { x: Math.round(found.x), y: Math.round(found.y) }
		taken.push({ at, name })
		return at
	})
}

/** How close a cursor may come to a lockup that has no room for its full air (`lockupRests`). */
const TIGHT_AIR = 16

/** The places a wish names around a lockup's box with `air` round it, best first. */
function placesFor(name: string, wish: Corner | Pt, hull: Box, air: number): Pt[] {
	const reach = cursorReach(name)
	const left = hull.x - air - reach.right
	const right = hull.x + hull.w + air
	const above = hull.y - air - reach.below
	const below = hull.y + hull.h + air
	if (typeof wish === 'string') {
		const west = wish.endsWith('left')
		const north = wish.startsWith('top')
		return [
			{ x: west ? left : right, y: north ? above : below },
			{ x: west ? left : right, y: north ? hull.y : hull.y + hull.h - reach.below },
			{ x: west ? hull.x : hull.x + hull.w - reach.right, y: north ? above : below },
		]
	}
	const along = {
		x: Math.min(Math.max(wish.x, left), right),
		y: Math.min(Math.max(wish.y, above), below),
	}
	return [
		{ x: along.x, y: above },
		{ x: along.x, y: below },
		{ x: left, y: along.y },
		{ x: right, y: along.y },
	].sort((p, q) => Math.hypot(p.x - wish.x, p.y - wish.y) - Math.hypot(q.x - wish.x, q.y - wish.y))
}

/** Where somebody wishes to rest: a corner, the edge of the air nearest their work, or (`close`, for a loop with no time for longer ways) as near as the clear space allows. */
export type RestWish = Corner | 'near-work' | 'close'

const CORNERS: Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

/** Every way of giving three people a corner each, `own` first. */
export function cornerShares(own: Corner[]): Corner[][] {
	const shares = CORNERS.flatMap((a) => CORNERS.flatMap((b) => CORNERS.map((c) => [a, b, c])))
	return [
		own,
		...shares.filter(
			([a, b, c]) =>
				a !== b && a !== c && b !== c && !(a === own[0] && b === own[1] && c === own[2])
		),
	]
}

/**
 * How much faster than `limit` the quickest way between two actions would have to go; 1 or less is in time. A way
 * that would jump (ends before it starts, overlaps the one before, or ends after the loop) is never in time. Drags
 * and brushes are timed by their scene and left out.
 */
export function rushOf(ways: Leg[][], limit: number): number {
	let rush = 0
	for (const legs of ways) {
		legs.forEach((leg, i) => {
			const before = legs[i - 1]
			if ((before && leg.from < before.to - 1e-6) || leg.to > LOOP_SECONDS - 0.05) rush = Infinity
			if (leg.pace || distance(leg.a, leg.b) <= 1) return
			rush = Math.max(
				rush,
				leg.to > leg.from ? travelTime(leg.a, leg.b, 0, limit) / (leg.to - leg.from) : Infinity
			)
		})
	}
	// A way timed to the limit exactly is in time: rounding must not make it rush.
	return Math.round(rush * 1e6) / 1e6
}

/** The team, in the order of `settings.collaborators`. Colours from tldraw's own user colours, the same people as in the other scenes. */
export const TEAM_COLORS = ['#F2555A', '#11B3A3', '#9D5BD2']
