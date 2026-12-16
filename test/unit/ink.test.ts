import { describe, expect, test } from 'vitest'
import { showsLogoColor } from '../../src/app/engineAdapter'
import { inkChanges } from '../../src/engine/ink'
import type { RGB } from '../../src/lib/color'
import type { PreparedLogo } from '../../src/lib/logo'

/** A one-color logo: what `canInk` and `inkChanges` read of it. */
const logoIn = (color: RGB, hex: string) =>
	({
		isTile: false,
		hasBackdrop: false,
		samples: Array.from({ length: 50 }, () => color),
		trace: { width: 1, height: 1, contours: [], colors: [hex] },
	}) as unknown as PreparedLogo

const black = logoIn([0, 0, 0], '#000000')
const nearBlack = logoIn([40, 40, 40], '#282828')
const white = logoIn([255, 255, 255], '#ffffff')
const red = logoIn([220, 30, 40], '#dc1e28')

describe('inkChanges', () => {
	test('a black logo looks the same in tldraw’s black on the light canvas', () => {
		expect(inkChanges(black, 'light')).toBe(false)
		expect(inkChanges(nearBlack, 'light')).toBe(false)
	})

	test('a white or a colored logo changes', () => {
		expect(inkChanges(white, 'light')).toBe(true)
		expect(inkChanges(red, 'light')).toBe(true)
	})

	test('on the dark canvas tldraw’s black is light: a black logo changes, a white one does not', () => {
		expect(inkChanges(black, 'dark')).toBe(true)
		expect(inkChanges(white, 'dark')).toBe(false)
	})
})

describe('showsLogoColor', () => {
	test('hides the row where Black would change nothing', () => {
		expect(showsLogoColor(black, { theme: 'light', logoInk: 'original' })).toBe(false)
		expect(showsLogoColor(white, { theme: 'light', logoInk: 'original' })).toBe(true)
	})

	test('keeps the row while Black is set, so it can be switched back', () => {
		expect(showsLogoColor(black, { theme: 'light', logoInk: 'ink' })).toBe(true)
	})
})
