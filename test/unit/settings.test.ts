import { describe, expect, test } from 'vitest'
import {
	clampLogoScale,
	cleanCaption,
	DEFAULT_SETTINGS,
	isDefaultSettings,
	logoScaleLabel,
	magneticLogoScale,
	nameFromLogoFile,
	normalizeSettings,
} from '../../src/lib/settings'

describe('normalizeSettings', () => {
	test('turns anything that is not an object of settings into the defaults', () => {
		for (const raw of [undefined, null, 'settings', 42, []])
			expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS)
	})

	test('keeps every valid value', () => {
		const valid = {
			...DEFAULT_SETTINGS,
			sceneId: 'connect',
			theme: 'dark',
			speed: 'lively',
			fill: 'none',
			showCursors: false,
			caption: 'Now on tldraw',
			formats: ['vertical', 'classic'],
		}
		expect(normalizeSettings(valid)).toEqual(valid)
	})

	test('replaces unknown choices with the defaults', () => {
		const settings = normalizeSettings({
			sceneId: 'zoom-out',
			theme: 'sepia',
			speed: 'ludicrous',
			dash: 42,
		})
		expect(settings).toMatchObject({
			sceneId: 'canvas',
			theme: 'light',
			speed: 'normal',
			dash: 'solid',
		})
	})

	test('replaces a switch that is not a boolean', () => {
		expect(normalizeSettings({ showToolbar: 'false', showTldrawMark: 1 })).toMatchObject({
			showToolbar: true,
			showTldrawMark: false,
		})
	})

	test('drops settings that no longer exist', () => {
		expect(normalizeSettings({ zoom: 2, autoplay: true })).not.toHaveProperty('zoom')
	})

	test('clamps the logo size to 60 – 140 % in steps of 1 %', () => {
		expect(normalizeSettings({ logoScale: 3 }).logoScale).toBe(1.4)
		expect(normalizeSettings({ logoScale: 0.1 }).logoScale).toBe(0.6)
		expect(normalizeSettings({ logoScale: 1.234 }).logoScale).toBe(1.23)
		expect(normalizeSettings({ logoScale: Number.NaN }).logoScale).toBe(1)
	})

	test('drops unknown and repeated formats, and keeps an empty list empty', () => {
		expect(normalizeSettings({ formats: ['square', 'og-image', 'square', 7] }).formats).toEqual([
			'square',
		])
		expect(normalizeSettings({ formats: [] }).formats).toEqual([])
		expect(normalizeSettings({ formats: 'square' }).formats).toEqual(DEFAULT_SETTINGS.formats)
	})

	test('keeps three collaborators by position, trimmed to 16 characters', () => {
		const { collaborators } = normalizeSettings({
			collaborators: ['  Ada ', '', 'Bartholomew-Maximilian', 'Dora'],
		})
		expect(collaborators).toEqual(['Ada', '', 'Bartholomew-Maxi'])
	})

	test('fills a short list of collaborators with empty places', () => {
		expect(normalizeSettings({ collaborators: ['Ada'] }).collaborators).toEqual(['Ada', '', ''])
	})

	test('reads a list without any name as never set', () => {
		expect(normalizeSettings({ collaborators: ['', ' ', 3] }).collaborators).toEqual(
			DEFAULT_SETTINGS.collaborators
		)
	})

	test('keeps a caption on one line and under 40 characters', () => {
		expect(normalizeSettings({ caption: 'Now\n  on tldraw' }).caption).toBe('Now on tldraw')
		expect(normalizeSettings({ caption: 'x'.repeat(50) }).caption).toHaveLength(40)
	})
})

describe('logo size setting', () => {
	test('clampLogoScale rounds to whole percent inside the range', () => {
		expect(clampLogoScale(0.996)).toBe(1)
		expect(clampLogoScale(0.5)).toBe(0.6)
		expect(clampLogoScale(1.5)).toBe(1.4)
	})

	test('magneticLogoScale pulls a position within 3 % onto a mark', () => {
		expect(magneticLogoScale(1.03)).toBe(1)
		expect(magneticLogoScale(0.78)).toBe(0.8)
		expect(magneticLogoScale(1.042)).toBe(1.04)
	})

	test('logoScaleLabel names a mark and gives the percent', () => {
		expect(logoScaleLabel(1, 'short')).toBe('M · 100%')
		expect(logoScaleLabel(1.2, 'long')).toBe('Large, 120%')
		expect(logoScaleLabel(0.93, 'short')).toBe('93%')
	})
})

describe('cleanCaption', () => {
	test('joins lines with one space', () => {
		expect(cleanCaption('one\r\ntwo \n\n three')).toBe('one two three')
	})
})

describe('nameFromLogoFile', () => {
	test('reads the customer’s name and drops what describes the file', () => {
		expect(nameFromLogoFile('blackrock.svg')).toBe('Blackrock')
		expect(nameFromLogoFile('luma-ai_logo.png')).toBe('Luma AI')
		expect(nameFromLogoFile('acme-logo_final-rgb.svg')).toBe('Acme')
		expect(nameFromLogoFile('OpenAI-wordmark-2x.png')).toBe('OpenAI')
		expect(nameFromLogoFile('roam research v3 512x512.png')).toBe('Roam Research')
	})

	test('reads a file name that names nobody as empty', () => {
		for (const file of ['image.png', 'Frame 12.png', 'Untitled-1.svg', 'logo-final.svg', '', null])
			expect(nameFromLogoFile(file)).toBe('')
	})

	test('cuts a long name after a whole word, at most 32 characters', () => {
		const name = nameFromLogoFile('international-business-machines-corporation-europe.svg')
		expect(name).toBe('International Business Machines')
		expect(name.length).toBeLessThanOrEqual(32)
	})
})

describe('isDefaultSettings', () => {
	test('is true for the defaults, also with the formats ticked in another order', () => {
		expect(isDefaultSettings(structuredClone(DEFAULT_SETTINGS))).toBe(true)
		const formats = [...DEFAULT_SETTINGS.formats].reverse()
		expect(isDefaultSettings({ ...DEFAULT_SETTINGS, formats })).toBe(true)
	})

	test('is false once any setting differs', () => {
		expect(isDefaultSettings({ ...DEFAULT_SETTINGS, fill: 'solid' })).toBe(false)
		expect(isDefaultSettings({ ...DEFAULT_SETTINGS, caption: 'New' })).toBe(false)
		expect(isDefaultSettings({ ...DEFAULT_SETTINGS, formats: ['landscape'] })).toBe(false)
		const collaborators = [...DEFAULT_SETTINGS.collaborators].reverse()
		expect(isDefaultSettings({ ...DEFAULT_SETTINGS, collaborators })).toBe(false)
	})
})
