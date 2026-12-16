import { describe, expect, test } from 'vitest'
import { halves, hasCleanCut, isCleanColumn } from '../../src/engine/scenes/canvas'
import { breakIn } from '../../src/engine/trace'
import { breakAfter, gapAfter, letters, makeTrace, type Shape } from './fixtures'

// Fake wordmarks: eight 20 × 40 letters 6 px apart, contours numbered like the letters; an 18 px (3×) gap is a mark
// beside its wordmark.
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

describe('a wordmark without a reading', () => {
	test('is cut at its most even gap, but that cut is not clean', () => {
		const trace = makeTrace(letters(8))
		expect(halves(trace).map((h) => h.contours)).toEqual([range(0, 4), range(4, 8)])
		expect(hasCleanCut(trace)).toBe(false)
	})

	test('a gap 3× the letter spacing is a clean cut', () => {
		const trace = makeTrace(letters(8, { gaps: { 2: 18 } }))
		expect(halves(trace)[0].contours).toEqual(range(0, 3))
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('a wider gap under 3× the letter spacing is cut but not clean ("ru · nway")', () => {
		const trace = makeTrace(letters(8, { gaps: { 2: 12 } }))
		expect(halves(trace)[0].contours).toEqual(range(0, 3))
		expect(hasCleanCut(trace)).toBe(false)
	})

	test('a mark gap wins over a more even gap under 3× the letter spacing', () => {
		// A 3× gap after the second letter and a 2× gap after the seventh, which shares the ink more evenly.
		const trace = makeTrace(letters(10, { gaps: { 1: 18, 6: 12 } }))
		expect(halves(trace)[0].contours).toEqual(range(0, 2))
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('a single shape is one part and has no clean cut', () => {
		const trace = makeTrace([{ x: 0, y: 0, w: 100, h: 100 }])
		expect(halves(trace)).toHaveLength(1)
		expect(hasCleanCut(trace)).toBe(false)
	})

	test('a counter stays in the part of its outline', () => {
		const line: Shape[] = letters(8)
		line[3] = { ...line[3], counter: { x: line[3].x + 5, y: 10, w: 10, h: 20 } }
		const parts = halves(makeTrace(line))
		// Letter 3 is contour 3, its counter contour 4; the letters after it move up by one.
		expect(parts.map((h) => h.contours)).toEqual([range(0, 5), range(5, 9)])
	})
})

describe('a wordmark with word breaks read by text recognition', () => {
	test('is cut at a word space rather than at its most even gap', () => {
		const line = letters(8)
		const trace = makeTrace(line, [breakAfter(line, 2, 'space')])
		expect(halves(trace)[0].contours).toEqual(range(0, 3))
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('is cut cleanly at a change from lower to upper case (Black · Rock)', () => {
		const line = letters(8)
		const trace = makeTrace(line, [breakAfter(line, 4, 'case')])
		expect(halves(trace)[0].contours).toEqual(range(0, 5))
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('prefers a case change over a gap under 3× the letter spacing elsewhere', () => {
		// Nine letters, a 2× gap after the sixth and a case change after the fourth: the gap would cut inside a word.
		const line = letters(9, { gaps: { 5: 12 } })
		const trace = makeTrace(line, [breakAfter(line, 3, 'case')])
		expect(halves(trace)[0].contours).toEqual(range(0, 4))
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('still prefers a mark beside its wordmark over a case change', () => {
		const line = letters(9, { gaps: { 5: 18 } })
		const trace = makeTrace(line, [breakAfter(line, 3, 'case')])
		expect(halves(trace)[0].contours).toEqual(range(0, 6))
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('ignores a word break that leaves a part under 15 % of the ink', () => {
		const line = letters(8)
		const trace = makeTrace(line, [breakAfter(line, 0, 'space')])
		expect(halves(trace)[0].contours).toEqual(range(0, 4))
		expect(hasCleanCut(trace)).toBe(false)
	})

	test('takes a word break that leaves 15 to 20 % of the ink (Linked · In)', () => {
		// Six letters, the break after the fifth: the smaller part has 1/6 of the ink, under the 20 % a cut by gaps needs.
		const line = letters(6)
		const trace = makeTrace(line, [breakAfter(line, 4, 'space')])
		expect(halves(trace)[0].contours).toEqual(range(0, 5))
		expect(hasCleanCut(trace)).toBe(true)
	})
})

describe('a mark and its wordmark', () => {
	const wordmark = (x: number, y: number) => letters(4, { x, y })
	const mark = { w: 40, h: 40 }

	test('a mark above its name is cut along the empty row, the mark first', () => {
		const shapes = [{ x: 70, y: 0, w: 60, h: 60 }, ...letters(8, { y: 80 })]
		const parts = halves(makeTrace(shapes))
		expect(parts.map((h) => h.contours)).toEqual([[0], range(1, 9)])
		expect(parts[0].box!.y).toBe(0)
		expect(hasCleanCut(makeTrace(shapes))).toBe(true)
	})

	test('a mark beside a two-line wordmark is cut from it, not along the empty row through both', () => {
		// Two stacked shapes of a mark, 60 px left of two lines of text: an empty row runs through all of it at y 40 – 60.
		const shapes = [
			{ x: 0, y: 0, ...mark },
			{ x: 0, y: 60, ...mark },
			...wordmark(100, 0),
			...wordmark(100, 60),
		]
		const trace = makeTrace(shapes)
		expect(halves(trace).map((h) => h.contours)).toEqual([[0, 1], range(2, 10)])
		expect(hasCleanCut(trace)).toBe(true)
	})

	test('without a wide gap beside the mark, the empty row is cut (a stacked lockup)', () => {
		const shapes = [
			{ x: 0, y: 0, ...mark },
			{ x: 0, y: 60, ...mark },
			...wordmark(46, 0),
			...wordmark(46, 60),
		]
		const trace = makeTrace(shapes)
		expect(halves(trace).map((h) => h.contours)).toEqual([
			[0, 2, 3, 4, 5],
			[1, 6, 7, 8, 9],
		])
		expect(hasCleanCut(trace)).toBe(true)
	})
})

describe('isCleanColumn', () => {
	test('is clean where a word break was read, whatever the gap', () => {
		const line = letters(8)
		const trace = makeTrace(line, [breakAfter(line, 2, 'space')])
		const read = gapAfter(line, 2)
		const unread = gapAfter(line, 5)
		expect(isCleanColumn(trace, read.from, read.to)).toBe(true)
		expect(isCleanColumn(trace, unread.from, unread.to)).toBe(false)
	})

	test('matches a break a pixel or two beside the traced gap', () => {
		const line = letters(8)
		const { from, to } = gapAfter(line, 2)
		const off = { x: to + 2, from: to + 1, to: to + 3, kind: 'space' as const }
		expect(isCleanColumn(makeTrace(line, [off]), from, to)).toBe(true)
	})

	test('is clean at exactly 3× the letter spacing and not just under it', () => {
		const line = letters(8)
		const trace = makeTrace(line)
		expect(isCleanColumn(trace, 100, 118)).toBe(true)
		expect(isCleanColumn(trace, 100, 117.5)).toBe(false)
	})
})

describe('breakIn', () => {
	test('prefers a word space over a case change in the same gap', () => {
		const line = letters(8)
		const { from, to } = gapAfter(line, 2)
		const trace = makeTrace(line, [breakAfter(line, 2, 'case'), breakAfter(line, 2, 'space')])
		expect(breakIn(trace, from, to)?.kind).toBe('space')
	})

	test('finds nothing in a logo that was never read', () => {
		const line = letters(8)
		const { from, to } = gapAfter(line, 2)
		expect(breakIn(makeTrace(line), from, to)).toBeNull()
	})
})
