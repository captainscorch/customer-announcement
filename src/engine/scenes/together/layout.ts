import type { PreparedLogo } from '../../../lib/logo'
import type { Settings } from '../../../lib/settings'
import { logoSize, type Frame } from '../../frame'
import { UNNAMED } from '../../store'
import type { Pt } from '../../trace'
import type { Box } from './parts'

export interface Layout {
  frame: Frame
  logo: Box
  caption: { x: number; y: number; w: number; size: 's' | 'm' } | null
  /** Lower edge of logo and caption together. */
  bottom: number
  /** Where the three wait while the logo holds, in cast order: draws, moves, resizes. */
  park: [Pt, Pt, Pt]
}

/** tldraw hangs the name tag below right of the arrow's tip (editor.css, `.tl-nametag`). */
const TAG = { left: 13, bottom: 38 }
/** Clear space between a parked cursor and the logo. */
const CLEAR = 14
/** The frame's safe area keeps 16 px from tldraw's UI. A name tag may use most of that. */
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

  return {
    frame,
    logo: box,
    caption: text ? { x: Math.round(frame.width / 2 - captionWidth / 2), y: Math.round(y + h + gap), w: captionWidth, size: captionSize } : null,
    bottom,
    park: parkingSpots(frame, box, bottom, names),
  }
}

/** Width of tldraw's name tag: 12 px Inter with 6 px padding, capped by its CSS. */
function tagWidth(name: string): number {
  return name === UNNAMED ? 0 : Math.min(120, 12 + name.length * 6.8)
}

type Slot = 'above' | 'belowLeft' | 'belowRight' | 'rightUpper' | 'rightLower' | 'rightOuter' | 'leftUpper' | 'leftLower' | 'leftOuter'

/**
 * A resting place for every cursor, close to the logo and never on it: the
 * poster frame shows the finished logo with the three who built it. A wide
 * logo leaves room above and below, a tall one at its sides; every cursor
 * takes the first of its places that has room for arrow and name tag. In a
 * flat frame with a small logo, a second cursor stands further out on a side.
 */
function parkingSpots(frame: Frame, logo: Box, bottom: number, names: string[]): [Pt, Pt, Pt] {
  const { safe } = frame
  const right = logo.x + logo.w
  // How far a cursor reaches to the right of its tip.
  const reach = names.map((name) => TAG.left + tagWidth(name))
  const room = {
    above: logo.y - safe.y,
    below: safe.y + safe.h - bottom,
    left: logo.x - safe.x,
    right: safe.x + safe.w - right,
  }
  // Two tags on one side need to clear each other, or one stands further out.
  const stacks = logo.h * 0.44 >= TAG.bottom + 6
  const outer = CLEAR + 2 + Math.max(...reach) + 10

  const point: Record<Slot, (who: number) => Pt> = {
    above: () => ({ x: logo.x + logo.w * 0.62, y: logo.y - CLEAR - TAG.bottom }),
    belowLeft: () => ({ x: logo.x + logo.w * 0.14, y: bottom + CLEAR }),
    belowRight: () => ({ x: logo.x + logo.w * 0.6, y: bottom + CLEAR + 8 }),
    rightUpper: () => ({ x: right + CLEAR + 2, y: logo.y + logo.h * 0.16 }),
    rightLower: () => ({ x: right + CLEAR + 2, y: logo.y + logo.h * (stacks ? 0.6 : 0.5) }),
    rightOuter: () => ({ x: right + outer, y: logo.y + logo.h * 0.3 - 6 }),
    leftUpper: (who) => ({ x: logo.x - CLEAR - reach[who], y: logo.y + logo.h * 0.2 }),
    leftLower: (who) => ({ x: logo.x - CLEAR - reach[who], y: logo.y + logo.h * (stacks ? 0.64 : 0.5) }),
    leftOuter: (who) => ({ x: logo.x - outer - reach[who], y: logo.y + logo.h * 0.3 - 6 }),
  }
  const fits: Record<Slot, (who: number) => boolean> = {
    above: () => room.above + BORROW >= TAG.bottom + CLEAR + 4,
    belowLeft: () => room.below + BORROW >= TAG.bottom + CLEAR,
    belowRight: () => room.below + BORROW >= TAG.bottom + CLEAR + 8 && logo.w * 0.46 >= reach[0] + 16,
    rightUpper: (who) => room.right >= CLEAR + 2 + reach[who],
    rightLower: (who) => room.right >= CLEAR + 2 + reach[who],
    rightOuter: (who) => room.right >= outer + reach[who],
    leftUpper: (who) => room.left >= CLEAR + reach[who] + 4,
    leftLower: (who) => room.left >= CLEAR + reach[who] + 4,
    leftOuter: (who) => room.left >= outer + reach[who] + 4,
  }
  const pair: Partial<Record<Slot, Slot>> = { rightUpper: 'rightLower', rightLower: 'rightUpper', leftUpper: 'leftLower', leftLower: 'leftUpper' }

  // In cast order: who draws, who moves, who resizes. Assigned so the first choices spread around the logo.
  const wishes: Slot[][] = [
    ['belowLeft', 'leftLower', 'leftUpper', 'rightLower', 'rightUpper', 'leftOuter', 'rightOuter'],
    ['above', 'rightUpper', 'leftUpper', 'belowRight', 'rightOuter', 'leftOuter'],
    ['rightLower', 'belowRight', 'leftLower', 'rightUpper', 'rightOuter', 'leftOuter'],
  ]
  const taken = new Set<Slot>()
  const spots: Pt[] = []
  for (const who of [1, 2, 0]) {
    const free = (slot: Slot) => !taken.has(slot) && (stacks || !pair[slot] || !taken.has(pair[slot]))
    const slot = wishes[who].find((wish) => free(wish) && fits[wish](who)) ?? wishes[who].find(free) ?? wishes[who][0]
    taken.add(slot)
    const p = point[slot](who)
    spots[who] = {
      x: Math.min(Math.max(p.x, safe.x), safe.x + safe.w - reach[who]),
      y: Math.min(Math.max(p.y, safe.y - BORROW), safe.y + safe.h + BORROW - TAG.bottom),
    }
  }
  return [spots[0], spots[1], spots[2]]
}
