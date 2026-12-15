import { createShapeId, type IndexKey, type TLDefaultColorStyle, type TLShapeId, type TLShapePartial } from 'tldraw'
import { captionShape } from './store'
import type { Pt } from './trace'

/**
 * The caption is typed with tldraw's text tool, a character at a time, into the same centered text shape that
 * stands in the hold. The browser's caret is in no capture, blinks by the wall clock and is not synced to
 * collaborators, so a thin tldraw line shape stands in for it, steady, from the click until the text is left.
 */

/** Characters a second: about 120 words a minute. A long caption in a short time is typed faster, never slower. */
const RATE = 10
/** From the click to the first character, and from the last one until the text is left and the caret goes. */
const BEFORE = 0.15
const AFTER = 0.3

/** tldraw's text sizes in CSS pixels, and its line height. */
const FONT_SIZE = { s: 18, m: 24 }
const LINE_HEIGHT = 1.35

/** When a caption is typed: the click that sets the caret, the first character and the last. */
export interface Typing {
  click: number
  from: number
  to: number
}

/** The caption's box: its left edge, top and width, and tldraw's size style. */
export interface CaptionBox {
  x: number
  y: number
  w: number
  size: 's' | 'm'
}

/** Typing from a click at `click`, done by `latest` caret included; at a typist's rate where time allows. */
export function planTyping(text: string, click: number, latest: number): Typing {
  const from = click + BEFORE
  return { click, from, to: Math.max(from + 0.2, Math.min(latest - AFTER, from + [...text].length / RATE)) }
}

/** How long typing `text` takes from the click until the caret is gone, with all the time it wants. */
export const typingTime = (text: string) => BEFORE + [...text].length / RATE + AFTER

/** The second the caret goes: the text is left, and stands as it will in the hold. */
export const typedBy = (typing: Typing) => typing.to + AFTER

/** Where to click for the caption: the middle of its line. */
export function captionClick(box: CaptionBox): Pt {
  return { x: box.x + box.w / 2, y: box.y + (FONT_SIZE[box.size] * LINE_HEIGHT) / 2 }
}

/** A number in 0 – 1 that depends on nothing but `i`. */
const noise = (i: number) => {
  const v = Math.sin((i + 1) * 12.9898) * 43758.5453
  return v - Math.floor(v)
}

/** How many characters stand at second `s`; quicker within a word than after a space. */
function typedCount(characters: string[], typing: Typing, s: number): number {
  if (s >= typing.to) return characters.length
  if (s < typing.from) return 0
  const gaps = characters.map((_, i) => (i ? 0.7 + 0.6 * noise(i) + (characters[i - 1] === ' ' ? 0.35 : 0) : 0))
  const total = gaps.reduce((sum, gap) => sum + gap, 0) + 1
  const reached = ((s - typing.from) / (typing.to - typing.from)) * total
  let at = 0
  let count = 0
  for (const gap of gaps) {
    at += gap
    if (at > reached) break
    count++
  }
  return count
}

let ruler: CanvasRenderingContext2D | null = null
const widths = new Map<string, number>()

/** The width of a line in tldraw's hand-drawn font, in CSS pixels. */
function lineWidth(text: string, size: 's' | 'm'): number {
  const font = `${FONT_SIZE[size]}px tldraw_draw`
  // Before the font is there a width would be another font's; such a width is not kept.
  const loaded = document.fonts.check(font)
  const key = `${font}|${text}`
  const known = widths.get(key)
  if (known !== undefined) return known
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${font}, sans-serif`
  const width = ruler.measureText(text).width
  if (loaded) widths.set(key, width)
  return width
}

const CARET_ID = createShapeId('caption-caret')

/** Room tldraw's text keeps on either side of a line before it wraps it, and a little more for the hand-drawn font. */
const WRAP_MARGIN = 12

/** The scale that keeps the caption on one line (a 40-character one wraps in 9:16), fixed from first key to hold so it never jumps. */
function captionScale(text: string, box: CaptionBox): number {
  const width = lineWidth(text, box.size)
  return width > 0 ? Math.min(1, (box.w - WRAP_MARGIN) / width) : 1
}

/** The caption at second `s`: nothing, then caret and typed text, then the whole line (always, without `typing`). */
export function captionShapes(
  id: TLShapeId,
  text: string,
  box: CaptionBox,
  color: TLDefaultColorStyle,
  typing: Typing | null,
  s: number,
  index: IndexKey,
  opacity = 1,
): TLShapePartial[] {
  const style = { color, size: box.size }
  const scale = captionScale(text, box)
  if (!typing || s >= typedBy(typing)) return [captionShape(id, text, box, style, opacity, index, scale)]
  if (s < typing.click) return []
  const characters = [...text]
  const typed = characters.slice(0, typedCount(characters, typing, s)).join('')
  const line = FONT_SIZE[box.size] * LINE_HEIGHT * scale
  const x = box.x + box.w / 2 + (lineWidth(typed, box.size) * scale) / 2 + 1.5
  const caret: TLShapePartial = {
    id: CARET_ID,
    type: 'line',
    x,
    y: box.y + line * 0.14,
    index,
    opacity,
    props: {
      color,
      dash: 'solid',
      size: 's',
      spline: 'line',
      scale: 0.75,
      points: { a1: { id: 'a1', index: 'a1' as IndexKey, x: 0, y: 0 }, a2: { id: 'a2', index: 'a2' as IndexKey, x: 0, y: (line * 0.72) / 0.75 } },
    },
  }
  // A text shape without text is nothing tldraw keeps; until the first key there is only the caret.
  return typed ? [captionShape(id, typed, box, style, opacity, index, scale), caret] : [caret]
}
