import { UNNAMED } from './store'

/**
 * tldraw hangs a collaborator's name below right of the arrow's tip
 * (editor.css, `.tl-nametag`): 12 px text with 6 px of padding, at most 120 px
 * wide. A scene that wants a cursor and its tag inside the picture has to
 * know how far the two reach.
 */
export const NAME_TAG = { left: 13, top: 16, height: 22, maxWidth: 120 }

const widths = new Map<string, number>()
let ruler: CanvasRenderingContext2D | null = null

/** Width of the name tag in CSS pixels; 0 for a cursor without a name. */
export function nameTagWidth(name: string): number {
  if (!name || name === UNNAMED) return 0
  let width = widths.get(name)
  if (width === undefined) {
    ruler ??= document.createElement('canvas').getContext('2d')!
    // The stage's font. Measured a weight up, so the tag is never wider than this.
    ruler.font = "500 12px 'Inter', sans-serif"
    width = Math.min(NAME_TAG.maxWidth, Math.ceil(ruler.measureText(name).width) + 12)
    widths.set(name, width)
  }
  return width
}

/** How far a cursor with this name reaches to the right of its tip and below it. */
export function cursorReach(name: string): { right: number; below: number } {
  const width = nameTagWidth(name)
  // The arrow alone is about 12 × 16 px.
  return width ? { right: NAME_TAG.left + width, below: NAME_TAG.top + NAME_TAG.height } : { right: 12, below: 16 }
}
