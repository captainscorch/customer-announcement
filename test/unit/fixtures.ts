import type { Frame } from '../../src/engine/frame'
import { stageLayout } from '../../src/engine/layout'
import type { Contour, LogoTrace, WordBreak } from '../../src/engine/trace'
import { getFormat } from '../../src/lib/types'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** A shape of a fake logo: a rectangle, optionally with one rectangular counter inside it (an "o"). */
export interface Shape extends Box {
  counter?: Box
}

/**
 * Rectangles are enough for the cutting rules: they read a contour's bounds, its area, its length and its nesting,
 * never the curve between its points.
 */
function contour(box: Box, depth: number, parent: number): Contour {
  const { x, y, w, h } = box
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
    color: 0,
    depth,
    parent,
    area: w * h,
    length: 2 * (w + h),
  }
}

/** A trace with contours in drawing order: each outline followed by its counter. */
export function makeTrace(shapes: Shape[], breaks?: WordBreak[]): LogoTrace {
  const contours: Contour[] = []
  for (const shape of shapes) {
    const parent = contours.length
    contours.push(contour(shape, 0, -1))
    if (shape.counter) contours.push(contour(shape.counter, 1, parent))
  }
  const width = Math.max(...shapes.map((s) => s.x + s.w))
  const height = Math.max(...shapes.map((s) => s.y + s.h))
  return { width, height, contours, colors: ['#000000'], breaks }
}

export const LETTER = { w: 20, h: 40 }

/**
 * A line of letters, `LETTER` sized, `gap` apart. `gaps` overrides single gaps by index: `{ 2: 18 }` widens the gap
 * after the third letter.
 */
export function letters(count: number, { gap = 6, gaps = {} as Record<number, number>, x = 0, y = 0 } = {}): Shape[] {
  const out: Shape[] = []
  let at = x
  for (let i = 0; i < count; i++) {
    out.push({ x: at, y, ...LETTER })
    at += LETTER.w + (gaps[i] ?? gap)
  }
  return out
}

/** The empty column between letter `i` and the next one. */
export function gapAfter(line: Shape[], i: number): { from: number; to: number } {
  return { from: line[i].x + line[i].w, to: line[i + 1].x }
}

/** A word break in the gap after letter `i`. */
export function breakAfter(line: Shape[], i: number, kind: WordBreak['kind']): WordBreak {
  const { from, to } = gapAfter(line, i)
  return { x: (from + to) / 2, from, to, kind }
}

/**
 * A frame as the stage composes in it, without tldraw's UI: the free part is the format's safe zone. The stage
 * narrows it further by the toolbar and the style panel, which only a browser can measure.
 */
export function frameFor(formatId: string): Frame {
  const { width, height, scale, safe } = stageLayout(getFormat(formatId))
  return {
    width,
    height,
    pixelRatio: scale,
    inset: safe,
    reserved: [],
    toolbar: null,
    safe: { x: safe.left, y: safe.top, w: width - safe.left - safe.right, h: height - safe.top - safe.bottom },
  }
}
