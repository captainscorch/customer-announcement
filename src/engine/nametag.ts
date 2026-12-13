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

/** Width a tag would need for the whole name, padding included, in CSS pixels. */
function fullWidth(name: string): number {
  let width = widths.get(name)
  if (width === undefined) {
    ruler ??= document.createElement('canvas').getContext('2d')!
    // The stage's font. Measured a weight up, so the tag is never wider than this.
    ruler.font = "500 12px 'Inter', sans-serif"
    width = Math.ceil(ruler.measureText(name).width) + 12
    widths.set(name, width)
  }
  return width
}

/**
 * The name as its tag can show it. tldraw cuts a name that is wider than the
 * tag with an ellipsis, in the middle of a word ("Coloured Backgr…"). Here
 * whole words are taken off the end until the rest fits: "Coloured". Only a
 * first word that is wider than the tag on its own is left to tldraw.
 */
export function fitNameTag(name: string): string {
  const words = name.trim().split(/\s+/)
  while (words.length > 1 && fullWidth(words.join(' ')) > NAME_TAG.maxWidth) words.pop()
  return words.join(' ')
}

/** Width of the name tag in CSS pixels; 0 for a cursor without a name. */
export function nameTagWidth(name: string): number {
  if (!name || name === UNNAMED) return 0
  return Math.min(NAME_TAG.maxWidth, fullWidth(fitNameTag(name)))
}

/** How far a cursor with this name reaches to the right of its tip and below it. */
export function cursorReach(name: string): { right: number; below: number } {
  const width = nameTagWidth(name)
  // The arrow alone is about 12 × 16 px.
  return width ? { right: NAME_TAG.left + width, below: NAME_TAG.top + NAME_TAG.height } : { right: 12, below: 16 }
}
