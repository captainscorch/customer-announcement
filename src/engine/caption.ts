import { createShapeId, type IndexKey, type TLDefaultColorStyle, type TLShapeId, type TLShapePartial } from 'tldraw'
import { captionShape } from './store'
import type { Pt } from './trace'

/**
 * The caption is written, not shown: somebody takes tldraw's text tool,
 * clicks below the logo and types it, a character at a time. Every scene has
 * somebody for that: the pen in Sketch, whoever of the three is free first in
 * Together, the guest in the Canvas scenes.
 *
 * It is the caption's own text shape from the first character on, the same
 * shape with the same style that stands there in the hold, holding as much of
 * the text as is typed: what a collaborator sees of somebody typing. The
 * line is centred, so it grows to both sides, as a centred line does in
 * tldraw.
 *
 * The caret is not tldraw's. The text caret belongs to the browser: it is in
 * no capture, it blinks by the wall clock, and tldraw does not send it to
 * collaborators at all. What stands in for it is a line shape of tldraw's, as
 * thin as tldraw draws one, at the end of the typed text; it is there from
 * the click until the text is left, and steady, as a caret is while one types.
 */

/** Characters a second: a practised typist, about 120 words a minute. A long caption in a short time is typed faster, never slower. */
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

/**
 * Typing that starts with a click at `click` and has to be done by `latest`,
 * caret included. At a typist's rate where there is time for that.
 */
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

/**
 * How many characters stand at second `s`. No two keys are the same time
 * apart: a hand is quicker within a word than after a space.
 */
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

/**
 * How much smaller the caption is set so that it stays on one line in its
 * box: 1 where it fits, less in a narrow format. A 40-character caption in
 * 9:16 wrapped its last letter onto a second line. The same scale holds from
 * the first character typed to the hold, so the text never jumps.
 */
export function captionScale(text: string, box: CaptionBox): number {
  const width = lineWidth(text, box.size)
  return width > 0 ? Math.min(1, (box.w - WRAP_MARGIN) / width) : 1
}

/**
 * The caption at second `s`: nothing before the click, the caret and what is
 * typed so far, and the whole line once it is written. Without `typing` it is
 * the whole line.
 */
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
