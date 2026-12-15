import type { Editor } from 'tldraw'
import type { Margins } from './layout'
// tldraw's own "made with tldraw" badge, as the SDK ships it. The package does
// not export it, so the app ships a copy; where it comes from is written in the file.
import badgeUrl from './assets/made-with-tldraw.svg?url'

/**
 * The sender's mark: tldraw's badge, top right, in the size and tone the SDK
 * gives its own watermark, so the customer's logo stays the hero.
 */
const MARK = { width: 96, height: 32, opacity: 0.38 }
/** Clear space between the mark and whatever tldraw has in that corner. */
const CLEARANCE = 8
/**
 * How far the mark stays inside the safe zone: what tldraw's toolbar keeps
 * from the zone's bottom edge (`--tl-sab` plus its own 8 px, see engine.css).
 * The badge's outline runs to the very edge of its artwork, so on the safe
 * zone's corner it would sit on the line a platform crops or covers at.
 */
const INSET = 8

/** What may not be covered: the SDK's license notice above all, and tldraw's UI. */
const OBSTACLES = [
  '.tl-watermark_SEE-LICENSE',
  '.tlui-main-toolbar__tools',
  '.tlui-main-toolbar__extras .tlui-toolbar',
  '.tlui-style-panel__wrapper',
].join(',')

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The mark as an element of the stage. Hidden until `placeMark` has found its spot. */
export function createMark(): HTMLCanvasElement {
  const el = document.createElement('canvas')
  el.className = 'engine-mark'
  el.style.width = `${MARK.width}px`
  el.style.height = `${MARK.height}px`
  el.style.opacity = String(MARK.opacity)
  el.style.display = 'none'
  return el
}

/**
 * Draw the badge in the theme's text colour and put it into the top right
 * corner of the safe zone, in every format and every style: tldraw's toolbar
 * owns the bottom edge, the badge the top right, so a feed of announcements
 * shows it in one place and it never reads as one more button of the toolbar.
 *
 * Given a rounded surface (Canvas's resting tile), the badge stands in that
 * surface's corner, as far from its rounded edge as `CLEARANCE`: a badge half
 * in the gap between two tiles reads as lost, not placed. The stage gives
 * every style that surface, so the badge never moves between styles of one
 * format.
 *
 * The badge is an overlay of the stage. Only if something of tldraw's stands
 * in that corner (the license notice of an unlicensed build) does it move
 * down, clear of it; the SDK's license notice is not the engine's to move.
 * Resolves to where the mark stands, in CSS pixels of the stage. Resolves to
 * null, and leaves the mark hidden, if the license shows tldraw's own
 * watermark: then the badge is in the picture already.
 *
 * @param scale Bitmap pixels per CSS pixel.
 * @param safe The safe zone's margins in CSS pixels.
 * @param surface What the badge stands on.
 */
export async function placeMark(editor: Editor, el: HTMLCanvasElement, scale: number, safe: Margins, surface?: Box & { radius: number }): Promise<Box | null> {
  const container = editor.getContainer()
  if (container.querySelector('[data-testid="tl-watermark-licensed"]')) return null

  const box = container.getBoundingClientRect()
  const obstacles = [...container.querySelectorAll(OBSTACLES)]
    .map((obstacle) => obstacle.getBoundingClientRect())
    // tldraw's small layouts keep an empty sliver of the license notice at the edge.
    .filter((r) => r.width > 16 && r.height > 16)
    .map((r) => ({ left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top }))

  const snap = (v: number) => Math.floor(v * scale) / scale
  let right = snap(container.offsetWidth - safe.right - INSET)
  let topEdge = safe.top + INSET
  if (surface) {
    const corner = cornerMargin(surface.radius)
    right = Math.min(right, snap(surface.x + surface.w - corner))
    topEdge = Math.max(topEdge, surface.y + corner)
  }
  // In whole export pixels and in the badge's own 3:1.
  const heightPx = Math.floor(MARK.height * scale)
  const widthPx = (heightPx * MARK.width) / MARK.height
  const width = widthPx / scale
  const height = heightPx / scale

  const left = right - width
  let top = Math.ceil(topEdge * scale) / scale
  for (let step = 0; step <= obstacles.length; step++) {
    const hit = obstacles.find((o) => o.left < right + CLEARANCE && o.right > left - CLEARANCE && o.top < top + height + CLEARANCE && o.bottom > top - CLEARANCE)
    if (!hit) break
    top = hit.bottom + CLEARANCE
  }

  const image = new Image()
  image.src = badgeUrl
  await image.decode()
  el.style.width = `${width}px`
  el.style.height = `${height}px`
  el.width = widthPx
  el.height = heightPx
  const ctx = el.getContext('2d')!
  ctx.drawImage(image, 0, 0, el.width, el.height)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = getComputedStyle(container).getPropertyValue('--tl-color-text') || '#000'
  ctx.fillRect(0, 0, el.width, el.height)

  // On whole export pixels: the badge is drawn sharp, and where it is measured is where it is.
  const x = Math.round(left * scale) / scale
  const y = Math.round(top * scale) / scale
  el.style.transform = `translate(${x}px, ${y}px)`
  return { x, y, w: width, h: height }
}

/** How far in from both edges of a rounded corner a box's corner stands, `CLEARANCE` off the curve. */
function cornerMargin(radius: number): number {
  return Math.max(INSET, Math.ceil(radius - (radius - CLEARANCE) / Math.SQRT2))
}

