import { describe, expect, test } from 'vitest'
import { isTall, logoSize, offReserved } from '../../src/engine/frame'
import { safeZone, stageLayout } from '../../src/engine/layout'
import { CLEAR_SHARE } from '../../src/engine/motion'
import { NAME_TAG } from '../../src/engine/nametag'
import { LOGO_SCALE_MAX, LOGO_SCALE_MIN } from '../../src/lib/settings'
import { FORMATS, getFormat } from '../../src/lib/types'
import { frameFor } from './fixtures'

const FEED = FORMATS.filter((f) => f.id !== 'vertical')

describe('safeZone', () => {
  test('feed formats keep the same number of pixels free on every side: 6 % of the short side', () => {
    for (const format of FEED) {
      const zone = safeZone(format)
      const edge = 0.06 * Math.min(format.width, format.height)
      expect([zone.top * format.height, zone.bottom * format.height, zone.left * format.width, zone.right * format.width].map(Math.round), format.id).toEqual([edge, edge, edge, edge].map(Math.round))
    }
  })

  test('9:16 keeps the top 14 % and the bottom 35 % free for a story’s interface', () => {
    const vertical = getFormat('vertical')
    expect(safeZone(vertical)).toEqual({ top: 0.14, bottom: 0.35, left: 0.06, right: 0.06 })
  })

  test('only formats narrower than 3:5 count as stories', () => {
    expect(safeZone({ width: 1080, height: 1800 }).bottom).toBeCloseTo(0.036)
    expect(safeZone({ width: 1080, height: 1801 }).bottom).toBe(0.35)
  })
})

describe('stageLayout', () => {
  test('every format is laid out at a short side of 720 CSS pixels and painted at 1.5×', () => {
    for (const format of FORMATS) {
      const { width, height, scale } = stageLayout(format)
      expect([width * scale, height * scale, Math.min(width, height), scale], format.id).toEqual([format.width, format.height, 720, 1.5])
    }
  })

  test('gives the safe zone in whole CSS pixels', () => {
    expect(stageLayout(getFormat('landscape')).safe).toEqual({ top: 43, right: 43, bottom: 43, left: 43 })
    expect(stageLayout(getFormat('vertical')).safe).toEqual({ top: 179, right: 43, bottom: 448, left: 43 })
  })
})

describe('isTall', () => {
  test('is true for 9:16 only', () => {
    expect(FORMATS.filter((f) => isTall(f)).map((f) => f.id)).toEqual(['vertical'])
  })
})

describe('logoSize', () => {
  const square = { width: 100, height: 100 }
  const landscape = frameFor('landscape')
  /** The free space a resting cursor needs above and below a logo, or beside it (`REST` in frame.ts). */
  const rest = { below: NAME_TAG.top + NAME_TAG.height + 8, beside: NAME_TAG.left + NAME_TAG.maxWidth + 4 }

  test('a square mark at the default size is 45 % of a 16:9 frame’s height', () => {
    const { w, h } = logoSize(landscape, square, 1)
    expect(h).toBeCloseTo(0.45 * 720)
    expect(w).toBeCloseTo(h)
  })

  test('sizes by area, so a wordmark carries the weight of a square mark', () => {
    const mark = logoSize(landscape, square, 1)
    const wordmark = logoSize(landscape, { width: 400, height: 100 }, 1)
    expect(wordmark.w / wordmark.h).toBeCloseTo(4)
    expect(wordmark.w * wordmark.h).toBeCloseTo(mark.w * mark.h)
  })

  test('a 3:1 to 4:1 wordmark spans 44 to 50 % of a 16:9 frame', () => {
    const share = (aspect: number) => logoSize(landscape, { width: aspect * 100, height: 100 }, 1).w / landscape.width
    expect(share(3)).toBeCloseTo(0.44, 2)
    expect(share(4)).toBeCloseTo(0.5, 1)
  })

  test('scales with the size setting while it fits', () => {
    expect(logoSize(landscape, square, 0.8).h).toBeCloseTo(0.8 * logoSize(landscape, square, 1).h)
  })

  test('a very wide wordmark takes at most 90 % of the free width, 85 % in 9:16', () => {
    const banner = { width: 1600, height: 100 }
    expect(logoSize(landscape, banner, 1.4).w).toBeCloseTo(0.9 * landscape.safe.w)
    const vertical = frameFor('vertical')
    expect(logoSize(vertical, banner, 1.4).w).toBeCloseTo(0.85 * vertical.safe.w)
  })

  test('a tall mark takes at most 70 % of the free height, less what a caption reserves', () => {
    const tall = { width: 100, height: 750 }
    expect(logoSize(landscape, tall, 1).h).toBeCloseTo(0.7 * landscape.safe.h)
    expect(logoSize(landscape, tall, 1, 40).h).toBeCloseTo(0.7 * landscape.safe.h - 40)
  })

  test('a square mark is larger in 9:16 than in 1:1, as the picture is', () => {
    expect(logoSize(frameFor('vertical'), square, 0.8).h).toBeGreaterThan(logoSize(frameFor('square'), square, 0.8).h)
  })

  // Every format, a mark, a wordmark and a tall mark, the whole range of the size setting, with and without a caption.
  const cases = FORMATS.flatMap((format) =>
    [square, { width: 400, height: 100 }, { width: 1600, height: 100 }, { width: 100, height: 750 }].flatMap((logo) =>
      [LOGO_SCALE_MIN, 1, LOGO_SCALE_MAX].flatMap((scale) => [0, 40].map((reserve) => ({ format: format.id, logo, scale, reserve }))),
    ),
  )

  test('never leaves the free part of the frame', () => {
    for (const { format, logo, scale, reserve } of cases) {
      const frame = frameFor(format)
      const max = isTall(frame) ? 0.85 : 0.9
      const { w, h } = logoSize(frame, logo, scale, reserve)
      expect(w, `${format} ${logo.width}×${logo.height} at ${scale}`).toBeLessThanOrEqual(frame.safe.w * max + 1e-6)
      expect(h, `${format} ${logo.width}×${logo.height} at ${scale}`).toBeLessThanOrEqual(frame.safe.h * 0.7 - reserve + 1e-6)
    }
  })

  test('always leaves room for its clear space and a resting cursor above and below it, or beside it', () => {
    for (const { format, logo, scale, reserve } of cases) {
      const frame = frameFor(format)
      const { w, h } = logoSize(frame, logo, scale, reserve)
      const stacked = h * (1 + 2 * CLEAR_SHARE) + 2 * rest.below <= frame.safe.h - reserve + 1e-6
      const flanked = w / 2 + h * CLEAR_SHARE + rest.beside <= frame.safe.w / 2 + 1e-6
      expect(stacked || flanked, `${format} ${logo.width}×${logo.height} at ${scale}`).toBe(true)
    }
  })
})

describe('offReserved', () => {
  const badge = { reserved: [{ x: 1000, y: 600, w: 200, h: 60 }] }

  test('is true for a box well away from the badge', () => {
    expect(offReserved(badge, { x: 100, y: 100, w: 200, h: 100 })).toBe(true)
  })

  test('is false for a box that overlaps the badge', () => {
    expect(offReserved(badge, { x: 950, y: 580, w: 100, h: 40 })).toBe(false)
  })

  test('keeps 6 px of air by default', () => {
    expect(offReserved(badge, { x: 900, y: 600, w: 95, h: 20 })).toBe(false)
    expect(offReserved(badge, { x: 900, y: 600, w: 93, h: 20 })).toBe(true)
    expect(offReserved(badge, { x: 900, y: 600, w: 95, h: 20 }, 0)).toBe(true)
  })

  test('is true when nothing is reserved', () => {
    expect(offReserved({ reserved: [] }, { x: 0, y: 0, w: 10_000, h: 10_000 })).toBe(true)
  })
})
