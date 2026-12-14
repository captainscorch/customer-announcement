import type { PreparedLogo } from '../../lib/logo'
import type { Settings } from '../../lib/settings'
import type { CaptionBox } from '../caption'
import { logoSize, type Frame } from '../frame'
import { clearSpace } from '../motion'
import { cursorReach, NAME_TAG } from '../nametag'
import type { Pt } from '../trace'

/**
 * Where the logo and its caption stand in a frame, for the scenes that keep
 * the logo in the middle: the same box Sketch and Together give it, so that
 * a change of style does not move the logo.
 */

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export interface Centred {
  logo: Box
  caption: CaptionBox | null
  /** Lower edge of logo and caption together. */
  bottom: number
}

/** Height of a caption's line and its distance from the logo, by tldraw's text size. */
export function captionRoom(frame: Frame, settings: Settings): { size: 's' | 'm'; height: number; gap: number } {
  const size = frame.width < 700 ? 's' : 'm'
  return settings.caption.trim() ? { size, height: size === 's' ? 24 : 32, gap: 20 } : { size, height: 0, gap: 0 }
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
    caption: room.height ? { x: Math.round(frame.width / 2 - captionWidth / 2), y: Math.round(y + h + room.gap), w: captionWidth, size: room.size } : null,
    bottom: y + h + room.gap + room.height,
  }
}

/** How far a cursor with a name tag reaches below its tip. */
const TAG_BELOW = NAME_TAG.top + NAME_TAG.height
/** Below, the frame's safe area keeps 16 px from tldraw's toolbar. A name tag may use most of that. */
const BORROW = 12

/**
 * A resting place for a cursor with a name tag: the first of `wishes` at
 * which arrow and tag are inside the picture's free part, outside every box
 * of `keep` (each with its own air around it) and not on top of somebody who
 * rests already. Where no wish fits, the first one is pushed into the picture.
 */
export function restingPlace(frame: Frame, name: string, wishes: Pt[], keep: { box: Box; air: number }[], taken: { at: Pt; name: string }[]): Pt {
  const { safe } = frame
  const reach = cursorReach(name)
  const fits = (p: Pt) => {
    const right = p.x + reach.right
    const below = p.y + reach.below
    if (p.x < safe.x || right > safe.x + safe.w || p.y < safe.y || below > safe.y + safe.h + BORROW) return false
    for (const { box, air } of keep) {
      if (right > box.x - air && p.x < box.x + box.w + air && below > box.y - air && p.y < box.y + box.h + air) return false
    }
    for (const other of taken) {
      const theirs = cursorReach(other.name)
      if (p.x < other.at.x + theirs.right + 8 && right + 8 > other.at.x && p.y < other.at.y + theirs.below + 6 && below + 6 > other.at.y) return false
    }
    return true
  }
  const pushed = {
    x: Math.min(Math.max(wishes[0].x, safe.x), safe.x + safe.w - reach.right),
    y: Math.min(Math.max(wishes[0].y, safe.y), safe.y + safe.h + BORROW - TAG_BELOW),
  }
  const found = wishes.find(fits) ?? (fits(pushed) ? pushed : nearestFit(frame, pushed, fits)) ?? pushed
  return { x: Math.round(found.x), y: Math.round(found.y) }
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

/** The air a logo keeps around itself, as `restingPlace` takes it. */
export const logoAir = (logo: Box) => ({ box: logo, air: clearSpace(logo) })

/** The team, in the order of `settings.collaborators`. Colours from tldraw's own user colours, the same people as in the other scenes. */
export const TEAM_COLORS = ['#F2555A', '#11B3A3', '#9D5BD2']
