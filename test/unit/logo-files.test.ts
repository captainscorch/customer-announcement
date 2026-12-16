import { describe, expect, test } from 'vitest'
import { ACCEPTED_TYPES, isAcceptedFile } from '../../src/lib/logo'

const file = (name: string, type = '') => new File([], name, { type })

describe('isAcceptedFile', () => {
	test.each(['logo.svg', 'logo.png', 'logo.jpg', 'logo.jpeg', 'LOGO.JPG'])('takes %s', (name) => {
		expect(isAcceptedFile(file(name))).toBe(true)
	})

	test.each(['image/svg+xml', 'image/png', 'image/jpeg'])('takes a file of type %s', (type) => {
		expect(isAcceptedFile(file('logo', type))).toBe(true)
	})

	test.each(['logo.gif', 'logo.webp', 'logo.pdf'])('turns down %s', (name) => {
		expect(isAcceptedFile(file(name))).toBe(false)
	})

	test('the file picker offers JPG too', () => {
		expect(ACCEPTED_TYPES.split(',')).toEqual(
			expect.arrayContaining(['image/jpeg', '.jpg', '.jpeg'])
		)
	})
})
