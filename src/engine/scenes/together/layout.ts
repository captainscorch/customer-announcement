import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { logoSize, offReserved, type Frame } from '../../frame'
import { clearSpace } from '../../motion'
import { restAir } from '../placing'
import { cursorReach, NAME_TAG } from '../../nametag'
import type { Pt } from '../../trace'
import { cutLogo, type Box } from './parts'

export interface Layout {
  frame: Frame
  logo: Box
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** Lower edge of logo and caption together. */
  bottom: number
  /** Where the three wait while the logo holds, in cast order: draws, moves, resizes. Outside the logo's clear space. */
  park: [Pt, Pt, Pt]
  /** How far each cursor reaches to the right of its tip, name tag included. */
  reach: [number, number, number]
  /** The side a part is fetched from, and so the side its carrier waits on: -1 left, 1 right. */
  fetchSide: -1 | 1
  /** Whether cursor `who` may rest with its tip at `p`: arrow and name tag in the picture and out of the logo's clear space. */
  allowed(p: Pt, who: number): boolean
}

/** How far a cursor with a name tag reaches below its tip. */
const TAG = { bottom: NAME_TAG.top + NAME_TAG.height }
/** Below, the frame's safe area keeps 16 px from tldraw's toolbar. A name tag may use most of that. */
const BORROW = 12

/**
 * Where things sit in a frame. The logo takes the same box as in the Sketch
 * scene (`logoSize`, centred in what tldraw's UI leaves free), so switching
 * the style does not move it.
 */
export function compose(frame: Frame, logo: PreparedLogo, settings: Settings, names: string[]): Layout {
  const { safe } = frame
  const text = settings.caption.trim()
  const captionSize = frame.width < 700 ? 's' : 'm'
  const captionHeight = text ? (captionSize === 's' ? 24 : 32) : 0
  const gap = text ? 20 : 0

  const { w, h } = logoSize(frame, logo, settings.logoScale, captionHeight + gap)

  const x = Math.round(frame.width / 2 - w / 2)
  const y = Math.round(safe.y + (safe.h - h - gap - captionHeight) / 2)
  const captionWidth = Math.min(frame.width - 48, 560)
  const box = { x, y, w, h }
  const bottom = y + h + gap + captionHeight
  const reach = names.map((name) => cursorReach(name).right) as [number, number, number]

  // Whoever fetches a part waits on the side it comes from, so the way out of the picture is short.
  const parts = cutLogo(logo.trace)
  const fetched = parts.length === 3 ? parts[0] : parts.length === 2 ? parts[1] : null
  const fetchSide: -1 | 1 = fetched && fetched.box.x + fetched.box.w / 2 > 0.5 ? 1 : -1

  // No resting cursor in the logo's clear space: a quarter of its height around logo and caption. At rest the team
  // stands further back, with the air every scene gives the logo (`restAir`), where everybody finds room with it.
  const clear = clearSpace(box)
  const park = parkingSpots(frame, box, bottom, reach, restAir(box), fetchSide) ?? parkingSpots(frame, box, bottom, reach, clear, fetchSide, true)!
  const allowed = (p: Pt, who: number) => {
    const right = p.x + reach[who]
    const below = p.y + TAG.bottom
    const inPicture = p.x >= safe.x && right <= safe.x + safe.w && p.y >= safe.y && below <= safe.y + safe.h + BORROW
    const offLogo = right < x - clear || p.x > x + w + clear || below < y - clear || p.y > bottom + clear
    // Nobody hops into another one's place.
    const alone = park.every((other, i) => i === who || Math.hypot(other.x - p.x, other.y - p.y) > 96)
    return inPicture && offLogo && alone && offReserved(frame, { x: p.x, y: p.y, w: reach[who], h: TAG.bottom })
  }

  return {
    frame,
    logo: box,
    caption: text ? { x: Math.round(frame.width / 2 - captionWidth / 2), y: Math.round(y + h + gap), w: captionWidth, size: captionSize } : null,
    bottom,
    park,
    reach,
    fetchSide,
    allowed,
  }
}

type Slot = 'above' | 'belowLeft' | 'belowRight' | 'rightUpper' | 'rightLower' | 'rightOuter' | 'leftUpper' | 'leftLower' | 'leftOuter'

/**
 * A resting place for every cursor, near the logo and outside its clear
 * space: the poster frame shows the finished logo with the three who built
 * it, and none of them stands in its air. A wide logo leaves room above and
 * below, a tall one at its sides; every cursor takes the first of its places
 * that has room for arrow and name tag. In a flat frame with a small logo, a
 * second cursor stands further out on a side.
 *
 * @param clear The air to keep round the logo in CSS pixels.
 * @param fetchSide The side whoever fetches a part waits on; whoever pulls a part to size takes the other.
 * @param anyway Where a cursor finds no place with room, take its first free place anyway; else null.
 */
function parkingSpots(frame: Frame, logo: Box, bottom: number, reach: number[], clear: number, fetchSide: -1 | 1, anyway = false): [Pt, Pt, Pt] | null {
  const { safe } = frame
  const right = logo.x + logo.w
  const room = {
    above: logo.y - safe.y,
    below: safe.y + safe.h - bottom,
    left: logo.x - safe.x,
    right: safe.x + safe.w - right,
  }
  // Two tags on one side need to clear each other, or one stands further out.
  const stacks = logo.h * 0.44 >= TAG.bottom + 6
  const outer = clear + 2 + Math.max(...reach) + 10

  const point: Record<Slot, (who: number) => Pt> = {
    above: () => ({ x: logo.x + logo.w * 0.56, y: logo.y - clear - TAG.bottom - 2 }),
    belowLeft: () => ({ x: logo.x + logo.w * 0.14, y: bottom + clear + 2 }),
    belowRight: () => ({ x: logo.x + logo.w * 0.6, y: bottom + clear + 8 }),
    rightUpper: () => ({ x: right + clear + 2, y: logo.y + logo.h * 0.16 }),
    rightLower: () => ({ x: right + clear + 2, y: logo.y + logo.h * (stacks ? 0.6 : 0.5) }),
    rightOuter: () => ({ x: right + outer, y: logo.y + logo.h * 0.3 - 6 }),
    leftUpper: (who) => ({ x: logo.x - clear - reach[who] - 2, y: logo.y + logo.h * 0.2 }),
    leftLower: (who) => ({ x: logo.x - clear - reach[who] - 2, y: logo.y + logo.h * (stacks ? 0.64 : 0.5) }),
    leftOuter: (who) => ({ x: logo.x - outer - reach[who], y: logo.y + logo.h * 0.3 - 6 }),
  }
  const fits: Record<Slot, (who: number) => boolean> = {
    above: () => room.above >= TAG.bottom + clear + 4,
    belowLeft: () => room.below + BORROW >= TAG.bottom + clear + 2,
    belowRight: () => room.below + BORROW >= TAG.bottom + clear + 8 && logo.w * 0.46 >= Math.max(...reach) + 16,
    rightUpper: (who) => room.right >= clear + 2 + reach[who],
    rightLower: (who) => room.right >= clear + 2 + reach[who],
    rightOuter: (who) => room.right >= outer + reach[who],
    leftUpper: (who) => room.left >= clear + reach[who] + 4,
    leftLower: (who) => room.left >= clear + reach[who] + 4,
    leftOuter: (who) => room.left >= outer + reach[who] + 4,
  }
  const pair: Partial<Record<Slot, Slot>> = { rightUpper: 'rightLower', rightLower: 'rightUpper', leftUpper: 'leftLower', leftLower: 'leftUpper' }

  // In cast order: who draws, who moves, who resizes. Assigned so the first choices spread around the logo:
  // one above, one at each lower end.
  const onLeft: Slot[] = ['leftLower', 'belowLeft', 'leftUpper', 'leftOuter']
  const onRight: Slot[] = ['rightLower', 'belowRight', 'rightUpper', 'rightOuter']
  const wishes: Slot[][] = [
    ['above', 'belowLeft', 'belowRight', 'leftUpper', 'rightUpper', 'leftOuter', 'rightOuter'],
    fetchSide < 0 ? [...onLeft, 'above', ...onRight] : [...onRight, 'above', ...onLeft],
    fetchSide < 0 ? [...onRight, 'above', ...onLeft] : [...onLeft, 'above', ...onRight],
  ]
  const taken = new Set<Slot>()
  const spots: Pt[] = []
  for (const who of [1, 2, 0]) {
    const free = (slot: Slot) => !taken.has(slot) && (stacks || !pair[slot] || !taken.has(pair[slot]))
    // Off the badge too: a resting cursor never stands on it, wherever its corner is.
    const onBadge = (slot: Slot) => !offReserved(frame, { ...point[slot](who), w: reach[who], h: TAG.bottom })
    const fitting = wishes[who].find((wish) => free(wish) && fits[wish](who) && !onBadge(wish))
    if (!fitting && !anyway) return null
    const slot = fitting ?? wishes[who].find(free) ?? wishes[who][0]
    taken.add(slot)
    const p = point[slot](who)
    spots[who] = {
      x: Math.round(Math.min(Math.max(p.x, safe.x), safe.x + safe.w - reach[who])),
      y: Math.round(Math.min(Math.max(p.y, safe.y), safe.y + safe.h + BORROW - TAG.bottom)),
    }
  }
  return [spots[0], spots[1], spots[2]]
}
