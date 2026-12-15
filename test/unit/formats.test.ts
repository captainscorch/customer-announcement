import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/lib/settings'
import { COVER_FORMAT, FORMATS, FPS, FRAME_COUNT, getFormat, LOOP_SECONDS, needsCover } from '../../src/lib/types'

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

describe('FORMATS', () => {
  test('the loop is 8 seconds of 240 frames', () => {
    expect(LOOP_SECONDS * FPS).toBe(240)
    expect(FRAME_COUNT).toBe(240)
  })

  test('ids are unique', () => {
    expect(new Set(FORMATS.map((f) => f.id)).size).toBe(FORMATS.length)
  })

  test('every format and the cover have the ratio their label names', () => {
    for (const format of [...FORMATS, COVER_FORMAT]) {
      const d = gcd(format.width, format.height)
      expect(`${format.width / d}:${format.height / d}`).toBe(format.ratio)
    }
  })

  test('every format is 1080 pixels on its short side, the size the motion limits are set for', () => {
    expect(FORMATS.map((f) => Math.min(f.width, f.height))).toEqual(FORMATS.map(() => 1080))
  })

  test('a new video has the first three formats ticked: the feeds tldraw posts to', () => {
    expect(DEFAULT_SETTINGS.formats).toEqual(FORMATS.slice(0, 3).map((f) => f.id))
  })

  test('getFormat falls back to the first format for an unknown id', () => {
    expect(getFormat('classic').ratio).toBe('4:3')
    expect(getFormat('og-image')).toBe(FORMATS[0])
  })
})

describe('needsCover', () => {
  test('is true when 4:5 or 9:16 is ticked', () => {
    expect(needsCover(['landscape', 'portrait'])).toBe(true)
    expect(needsCover(['vertical'])).toBe(true)
  })

  test('is false for the wide and square formats alone', () => {
    expect(needsCover(['landscape', 'square', 'classic'])).toBe(false)
  })
})
