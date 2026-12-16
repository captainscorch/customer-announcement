import { describe, expect, test } from 'vitest'
import {
  along,
  arc,
  arriving,
  bowAround,
  clearSpace,
  easeInOut,
  easeSine,
  entering,
  hand,
  leaving,
  moveTime,
  partialLoop,
  PEAK,
  pointOnLoop,
  pointOnPath,
  resolveFade,
  restToRest,
  span,
  SPEED,
  steady,
  TEMPO,
} from '../../src/engine/motion'
import { FPS } from '../../src/lib/types'

/** The highest slope of a pace over 0 – 1, by finite differences: its peak speed over its mean. */
function peakOf(pace: (k: number) => number, steps = 10_000) {
  let peak = 0
  for (let i = 1; i <= steps; i++) peak = Math.max(peak, (pace(i / steps) - pace((i - 1) / steps)) * steps)
  return peak
}

/** CSS pixels per second of the stage → pixels per frame of a 1080p export, whose stage is painted at 1.5×. */
const perFrame = (cssPerSecond: number) => (cssPerSecond * 1.5) / FPS

describe('paces', () => {
  test('every pace runs from 0 to 1', () => {
    for (const pace of [hand, leaving, arriving, entering, steady, easeInOut, easeSine]) {
      expect(pace(0), pace.name).toBeCloseTo(0)
      expect(pace(1), pace.name).toBeCloseTo(1)
    }
  })

  test.each([
    ['hand', hand, PEAK.hand],
    ['steady', steady, PEAK.steady],
    ['entering', entering, PEAK.entering],
  ])('%s peaks at the speed PEAK gives for it', (_, pace, peak) => {
    expect(peakOf(pace)).toBeCloseTo(peak, 2)
  })

  test('hand is softer than the cubic ease: 1.875 times its mean speed against 3', () => {
    expect(peakOf(hand)).toBeLessThan(peakOf(easeInOut))
    expect(peakOf(easeInOut)).toBeCloseTo(3, 2)
  })

  test('restToRest is hand at order 2 and peaks where it says, slower off and faster through the middle as the order grows', () => {
    const { ease: two } = restToRest(2)
    for (let k = 0; k <= 1; k += 0.05) expect(two(k)).toBeCloseTo(hand(k), 12)
    let before = restToRest(2)
    for (const order of [3, 4, 5, 6]) {
      const curve = restToRest(order)
      expect(curve.ease(0)).toBeCloseTo(0)
      expect(curve.ease(1)).toBeCloseTo(1)
      expect(curve.ease(0.5)).toBeCloseTo(0.5)
      expect(peakOf(curve.ease)).toBeCloseTo(curve.peak, 2)
      expect(curve.peak).toBeGreaterThan(before.peak)
      expect(curve.ease(0.2)).toBeLessThan(before.ease(0.2))
      // At rest at both ends: no speed and no acceleration, so it joins a rest without a kink.
      const d = 1e-3
      expect((curve.ease(d) - curve.ease(0)) / d).toBeLessThan(1e-4)
      expect((curve.ease(1) - curve.ease(1 - d)) / d).toBeLessThan(1e-4)
      before = curve
    }
    expect(restToRest(5).peak).toBeCloseTo(2.707, 3)
  })

  test('leaving ends at the speed arriving starts with', () => {
    const d = 1e-6
    expect((leaving(1) - leaving(1 - d)) / d).toBeCloseTo((arriving(d) - arriving(0)) / d, 3)
  })
})

describe('speed limits', () => {
  test('a cursor peaks under 60 px per frame of a 1080p export, and nothing goes over 60', () => {
    expect(perFrame(SPEED.cursor)).toBeLessThan(60)
    expect(perFrame(SPEED.cap)).toBeCloseTo(60)
  })

  test('moveTime gives a move enough time that its peak stays under the cursor limit', () => {
    for (const length of [100, 500, 1500]) {
      for (const [pace, peak] of [
        [hand, PEAK.hand],
        [steady, PEAK.steady],
      ] as const) {
        const seconds = moveTime(length, 0, SPEED.cursor, peak)
        expect((peakOf(pace) * length) / seconds).toBeLessThanOrEqual(SPEED.cursor * 1.001)
      }
    }
  })

  test('no move is shorter than 0.3 s, however short the way', () => {
    expect(moveTime(1)).toBe(0.3)
  })

  test('the tempo settings move faster and more in strokes from calm to lively', () => {
    const { calm, normal, lively } = TEMPO
    for (const key of ['haste', 'swing', 'lift'] as const) {
      expect(calm[key]).toBeLessThan(normal[key])
      expect(normal[key]).toBeLessThan(lively[key])
    }
    expect(lively.haste).toBe(1)
  })
})

describe('paths', () => {
  const a = { x: 0, y: 0 }
  const b = { x: 100, y: 0 }

  test('span clamps progress to its window', () => {
    expect(span(0.1, 0.2, 0.6)).toBe(0)
    expect(span(0.4, 0.2, 0.6)).toBeCloseTo(0.5)
    expect(span(0.9, 0.2, 0.6)).toBe(1)
  })

  test('arc starts and ends on its points and bows sideways in between', () => {
    expect(arc(a, b, 0)).toEqual(a)
    expect(arc(a, b, 1).x).toBeCloseTo(100)
    expect(arc(a, b, 1).y).toBeCloseTo(0)
    expect(arc(a, b, 0.5, 0.1)).toEqual({ x: 50, y: 10 })
    expect(arc(a, b, 0.5, 0)).toEqual({ x: 50, y: 0 })
  })

  test('bowAround bends the way away from the logo', () => {
    const below = { x: 50, y: 100 }
    const bow = bowAround(a, b, below)
    expect(arc(a, b, 0.5, bow).y).toBeLessThan(0)
    expect(arc(a, b, 0.5, bowAround(a, b, { x: 50, y: -100 })).y).toBeGreaterThan(0)
  })

  test('along waits at the start, follows each leg and rests at the end', () => {
    const c = { x: 100, y: 100 }
    const legs = [
      { from: 1, to: 2, a, b, bow: 0 },
      { from: 3, to: 4, a: b, b: c, bow: 0 },
    ]
    expect(along(legs, 0)).toEqual(a)
    expect(along(legs, 1.5)).toEqual({ x: 50, y: 0 })
    expect(along(legs, 2.5)).toEqual(b)
    expect(along(legs, 9)).toEqual(c)
  })

  test('pointOnPath goes by distance, not by points', () => {
    const path = [a, { x: 10, y: 0 }, { x: 100, y: 0 }]
    expect(pointOnPath(path, 0.5)).toEqual({ x: 50, y: 0 })
    expect(pointOnPath([a], 0.5)).toEqual(a)
  })

  test('pointOnLoop counts points and wraps back to the start', () => {
    const square = [a, b, { x: 100, y: 100 }, { x: 0, y: 100 }]
    expect(pointOnLoop(square, 0.25)).toEqual(b)
    expect(pointOnLoop(square, 0.875)).toEqual({ x: 0, y: 50 })
  })

  test('partialLoop grows smoothly and closes at 1', () => {
    const square = [a, b, { x: 100, y: 100 }, { x: 0, y: 100 }]
    expect(partialLoop(square, 0.125)).toEqual([a, { x: 50, y: 0 }])
    expect(partialLoop(square, 1)).toEqual([...square, a])
  })
})

describe('the logo', () => {
  test('resolveFade brings the logo up before the sketch goes', () => {
    expect(resolveFade(0)).toEqual({ sketch: 1, logo: 0 })
    expect(resolveFade(0.4).sketch).toBe(1)
    expect(resolveFade(0.7).logo).toBeCloseTo(1)
    expect(resolveFade(1)).toEqual({ sketch: 0, logo: 1 })
  })

  test('clear space is a quarter of the logo’s height, never under 14 px', () => {
    expect(clearSpace({ h: 200 })).toBe(50)
    expect(clearSpace({ h: 20 })).toBe(14)
  })
})
