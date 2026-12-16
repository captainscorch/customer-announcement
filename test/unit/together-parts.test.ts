import { describe, expect, test } from 'vitest'
import { cutLogo } from '../../src/engine/scenes/together/parts'
import { breakAfter, letters, makeTrace, type Shape } from './fixtures'

// Contours are numbered like the shapes: rectangles without counters.
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

/** Whether every part holds all of a word's contours or none of them. */
const keepsWhole = (parts: { contours: number[] }[], word: number[]) =>
	parts.every((part) => {
		const inside = word.filter((i) => part.contours.includes(i)).length
		return inside === 0 || inside === word.length
	})

describe('cutLogo', () => {
	test('a single word is cut at its letter gaps (Go · og · le)', () => {
		const trace = makeTrace(letters(6), [])
		expect(cutLogo(trace).map((p) => p.contours)).toEqual([
			[0, 1],
			[2, 3],
			[4, 5],
		])
	})

	test('never cuts inside a word where a word break was read (Black · Rock)', () => {
		const line = letters(9)
		const trace = makeTrace(line, [breakAfter(line, 4, 'case')])
		expect(cutLogo(trace).map((p) => p.contours)).toEqual([range(0, 5), range(5, 9)])
	})

	test('cuts a mark from its single word and keeps the word whole', () => {
		const shapes: Shape[] = [{ x: 0, y: 0, w: 60, h: 40 }, ...letters(6, { x: 90 })]
		const trace = makeTrace(shapes, [])
		expect(cutLogo(trace).map((p) => p.contours)).toEqual([[0], range(1, 7)])
	})

	test('never cuts a two-line wordmark beside its mark inside a word (Walter P Moore)', () => {
		// A mark of two stacked shapes; "walter" above "p moore", the word space under the gap between "wa" and "lter".
		const walter = letters(6, { x: 100 })
		const p = { x: 100, y: 60, w: 20, h: 40 }
		const moore = letters(5, { x: walter[2].x, y: 60 })
		const shapes: Shape[] = [
			{ x: 0, y: 0, w: 40, h: 40 },
			{ x: 0, y: 60, w: 40, h: 40 },
			...walter,
			p,
			...moore,
		]
		const parts = cutLogo(makeTrace(shapes, []))
		expect(parts.length).toBeGreaterThan(1)
		expect(keepsWhole(parts, range(2, 8))).toBe(true)
		expect(keepsWhole(parts, range(9, 14))).toBe(true)
	})
})
