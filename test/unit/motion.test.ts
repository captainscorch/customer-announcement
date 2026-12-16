import { describe, expect, test } from 'vitest'
import {
  along,
  arc,
  arriving,
  awake,
  bowAround,
  chance,
  clearSpace,
  easeInOut,
  easeSine,
  entering,
  hand,
  hop,
  idling,
  leaving,
  moveTime,
  overshoot,
  partialLoop,
  PEAK,
  pointOnLoop,
  pointOnPath,
  reach,
  resolveFade,
  restToRest,
  span,
  SPEED,
  steady,
  sway,
  sweep,
  TEMPO,
} from '../../src/engine/motion'
import { FPS, LOOP_SECONDS } from '../../src/lib/types'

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
    for (const pace of [hand, reach, leaving, arriving, entering, steady, easeInOut, easeSine]) {
      expect(pace(0), pace.name).toBeCloseTo(0)
      expect(pace(1), pace.name).toBeCloseTo(1)
    }
  })

  test.each([
    ['hand', hand, PEAK.hand],
    ['steady', steady, PEAK.steady],
    ['entering', entering, PEAK.entering],
    ['reach', reach, PEAK.reach],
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

describe('a free way of a cursor', () => {
  const a = { x: 100, y: 300 }
  const far = { x: 700, y: 360 }
  const near = { x: 260, y: 340 }
  const dist = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(q.x - p.x, q.y - p.y)

  test('reach is fastest 35 to 40 % into the move and lands long, under hand’s peak', () => {
    let peak = 0
    let at = 0
    for (let i = 1; i <= 1000; i++) {
      const speed = (reach(i / 1000) - reach((i - 1) / 1000)) * 1000
      expect(speed).toBeGreaterThanOrEqual(0)
      if (speed > peak) [peak, at] = [speed, (i - 0.5) / 1000]
    }
    expect(at).toBeGreaterThan(0.35)
    expect(at).toBeLessThan(0.4)
    expect(PEAK.reach).toBeLessThan(PEAK.hand)
    // Past the middle of its time it has more of the way behind it than hand has.
    expect(reach(0.5)).toBeGreaterThan(hand(0.5))
  })

  test('chance is the same for the same numbers and spread over 0 to 1', () => {
    expect(chance(1, 2, 3)).toBe(chance(1, 2, 3))
    const picks = Array.from({ length: 400 }, (_, i) => chance(i * 7.5, 13, i))
    for (const pick of picks) expect(pick >= 0 && pick < 1).toBe(true)
    expect(picks.filter((pick) => pick < 0.5).length).toBeGreaterThan(140)
    expect(picks.filter((pick) => pick >= 0.5).length).toBeGreaterThan(140)
  })

  test('sway bows a way by 4 to 14 %, to either side, the same every time', () => {
    const bows = Array.from({ length: 200 }, (_, i) => sway({ x: i * 9, y: 40 + i }, { x: 900 - i * 3, y: 500 - i * 2 }))
    for (const bow of bows) {
      expect(Math.abs(bow)).toBeGreaterThanOrEqual(0.04)
      expect(Math.abs(bow)).toBeLessThanOrEqual(0.14)
    }
    expect(bows.some((bow) => bow < 0)).toBe(true)
    expect(bows.some((bow) => bow > 0)).toBe(true)
    expect(new Set(bows.map((bow) => bow.toFixed(3))).size).toBeGreaterThan(50)
    expect(sway(a, far)).toBe(sway(a, far))
  })

  test('sway keeps a way along the picture’s edge inside it', () => {
    const room = { x: 0, y: 0, w: 1000, h: 600 }
    for (let i = 0; i < 100; i++) {
      const from = { x: 20 + i * 3, y: 4 }
      const to = { x: 700 + i * 2, y: 6 }
      const bow = sway(from, to, room)
      for (const e of [0.25, 0.5, 0.75]) expect(arc(from, to, e, bow).y).toBeGreaterThanOrEqual(0)
      expect(Math.abs(bow)).toBeGreaterThanOrEqual(0.04)
    }
  })

  test('a long way goes 3 to 5 px of a 1080p export past its end and is back in four frames; a short or quick one does not', () => {
    const seconds = moveTime(dist(a, far))
    const length = dist(a, far)
    const past = overshoot(length, 1, 0.5)
    expect(past * length * 1.5).toBeCloseTo(4, 6)
    expect(overshoot(length, 1, 0) * length * 1.5).toBeCloseTo(3, 6)
    expect(overshoot(length, 1, 1) * length * 1.5).toBeCloseTo(5, 6)
    expect(overshoot(200, 1, 0.5)).toBe(0)
    expect(overshoot(length, 0.3, 0.5)).toBe(0)
    expect(overshoot(length, 0.01, 0.5)).toBe(0)

    const frames = Math.round(seconds * FPS)
    const along = (frame: number) => hop(a, far, frame / frames, frames / FPS, 0)
    let furthest = 0
    for (let frame = 0; frame <= frames; frame++) furthest = Math.max(furthest, dist(a, along(frame)) - length)
    expect(furthest * 1.5).toBeGreaterThan(2.5)
    expect(furthest * 1.5).toBeLessThanOrEqual(5)
    // Four frames before the end it is at its furthest, at the end exactly on its place.
    expect(dist(a, along(frames - 4)) - length).toBeCloseTo(furthest, 1)
    expect(along(frames)).toEqual(far)
    expect(hop(a, near, 1, 0.4)).toEqual(near)
  })

  test('no way is faster for its pace, bow and overshoot than hand would be in the same time', () => {
    for (const to of [far, near, { x: 900, y: 40 }, { x: 120, y: 900 }]) {
      for (const haste of [0.7, 0.85, 1]) {
        const length = dist(a, to)
        const seconds = moveTime(length, 0.3, SPEED.cursor * haste)
        let peak = 0
        const steps = Math.round(seconds * FPS * 20)
        for (let i = 1; i <= steps; i++) peak = Math.max(peak, dist(hop(a, to, (i - 1) / steps, seconds), hop(a, to, i / steps, seconds)) * steps)
        expect((peak / seconds) * 1.001).toBeLessThanOrEqual((PEAK.hand * length) / seconds)
        expect(perFrame(peak / seconds)).toBeLessThan(60)
      }
    }
  })

  test('along takes a free leg as a hop, and a ruled one on hand', () => {
    const legs = [
      { from: 1, to: 2, a, b: far },
      { from: 3, to: 4, a: far, b: a, bow: 0 },
    ]
    expect(along(legs, 1.5)).toEqual(hop(a, far, 0.5, 1))
    expect(along(legs, 2)).toEqual(far)
    expect(along(legs, 3.5)).toEqual(arc(far, a, hand(0.5), 0))
    expect(along(legs, 5)).toEqual(a)
  })

  describe('at rest', () => {
    const home = { x: 400, y: 300 }
    const away = { x: 700, y: 300 }
    // At home, over to `away` from second 3 to 4, there until 6, back by 7.
    const at = (q: number) => (q < 3 ? home : q < 4 ? lerpTo(home, away, q - 3) : q < 6 ? away : q < 7 ? lerpTo(away, home, q - 6) : home)
    const lerpTo = (p: typeof home, q: typeof home, k: number) => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k })
    const drift = (s: number, who = 0) => dist(idling(at, s, who, LOOP_SECONDS), at(s))

    test('a resting hand drifts by 1 to 2 px of a 1080p export at most, slowly', () => {
      let most = 0
      for (let frame = 0; frame <= LOOP_SECONDS * FPS; frame++) {
        most = Math.max(most, drift(frame / FPS) * 1.5)
        const step = dist(idling(at, frame / FPS, 1, LOOP_SECONDS), idling(at, (frame + 1) / FPS, 1, LOOP_SECONDS)) - dist(at(frame / FPS), at((frame + 1) / FPS))
        expect(step * 1.5).toBeLessThan(0.5)
      }
      expect(most).toBeGreaterThan(0.5)
      expect(most).toBeLessThanOrEqual(2 * Math.SQRT2)
    })

    test('nothing drifts at the seam, in frame 0, or while the cursor moves', () => {
      for (const s of [0, 0.1, 0.2, LOOP_SECONDS - 0.2, LOOP_SECONDS - 1 / FPS, 3, 3.5, 4, 6.5]) expect(drift(s), `second ${s}`).toBe(0)
      expect(drift(1.5)).toBeGreaterThan(0)
      expect(drift(5)).toBeGreaterThan(0)
    })

    test('a hand parked across the seam stands still for 0.4 s on either side of it', () => {
      const parked = (s: number, who: number) => dist(idling(() => home, s, who, LOOP_SECONDS), home)
      for (const who of [0, 1, 2]) {
        for (let frame = 0; frame <= 12; frame++) {
          expect(parked(frame / FPS, who), `frame ${frame}`).toBe(0)
          expect(parked(LOOP_SECONDS - frame / FPS, who), `frame -${frame}`).toBe(0)
        }
        expect(parked(0.8, who)).toBeGreaterThan(0)
        expect(parked(LOOP_SECONDS - 0.8, who)).toBeGreaterThan(0)
      }
    })

    test('the drift fades to the seam over 0.6 s in a smooth ease, the same on both sides', () => {
      expect(awake(0, LOOP_SECONDS)).toBe(0)
      expect(awake(0.4, LOOP_SECONDS)).toBe(0)
      expect(awake(1, LOOP_SECONDS)).toBe(1)
      expect(awake(4, LOOP_SECONDS)).toBe(1)
      let last = 0
      for (let frame = 12; frame <= 30; frame++) {
        const now = awake(frame / FPS, LOOP_SECONDS)
        expect(now).toBeCloseTo(awake(LOOP_SECONDS - frame / FPS, LOOP_SECONDS), 9)
        expect(now).toBeGreaterThanOrEqual(last)
        // No step: a ninth of the way in a frame at most, and next to nothing in the first and the last.
        expect(now - last).toBeLessThan(0.11)
        last = now
      }
      expect(awake(13 / FPS, LOOP_SECONDS)).toBeLessThan(0.01)
      expect(awake(29 / FPS, LOOP_SECONDS)).toBeGreaterThan(0.99)
    })

    test('the drift is a function of the second alone, and each hand has its own', () => {
      expect(idling(at, 1.5, 0, LOOP_SECONDS)).toEqual(idling(at, 1.5, 0, LOOP_SECONDS))
      expect(idling(at, 1.5, 0, LOOP_SECONDS)).not.toEqual(idling(at, 1.5, 1, LOOP_SECONDS))
    })
  })
})

describe('a marquee', () => {
  const seconds = 0.9
  const pace = sweep(seconds)
  const step = 1 / (seconds * FPS)
  const speeds = Array.from({ length: Math.round(seconds * FPS) }, (_, frame) => pace((frame + 1) * step) - pace(frame * step))

  test('goes the whole way, never back', () => {
    expect(pace(0)).toBe(0)
    expect(pace(1)).toBe(1)
    for (const speed of speeds) expect(speed).toBeGreaterThanOrEqual(0)
  })

  test('runs at one speed across and eases in and out over 3 to 4 frames', () => {
    const top = Math.max(...speeds)
    const even = speeds.filter((speed) => speed > top * 0.99)
    expect(even.length).toBeGreaterThanOrEqual(speeds.length - 8)
    expect(speeds[0]).toBeLessThan(top * 0.3)
    expect(speeds[speeds.length - 1]).toBeLessThan(top * 0.3)
    expect(speeds[4]).toBeGreaterThan(top * 0.99)
  })

  test('peaks lower than a steady drag of the same time', () => {
    expect(Math.max(...speeds) / step).toBeLessThan(PEAK.steady)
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
