import type { Editor } from 'tldraw'
import type { Margins } from './layout'
// tldraw's "made with tldraw" badge: the package does not export it, so the app ships a copy (source noted in the file).
import badgeUrl from './assets/made-with-tldraw.svg?url'

/** tldraw's badge in the size and tone of the SDK's watermark, so the customer's logo stays the hero. */
const MARK = { width: 96, height: 32, opacity: 0.38 }
/** Clear space between the mark and whatever tldraw has in that corner. */
const CLEARANCE = 8
/** Inset inside the safe zone, as the toolbar's 8 px: the badge's artwork runs to its edge and would sit on the crop line. */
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
 * Draw the badge in the theme's text color in the safe zone's top right corner, in every format and style, so a feed
 * shows it in one place and it never reads as a toolbar button. On a rounded surface (Canvas's resting tile) it
 * keeps `CLEARANCE` from the curve; half in a gap between tiles it would look lost. It moves down only past tldraw's
 * own UI, which is not the engine's to move. Resolves to its box in stage CSS px, or null (hidden) where the license
 * shows tldraw's watermark, which is the badge already.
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

  // On whole export pixels: sharp, and measured where it is drawn.
  const x = Math.round(left * scale) / scale
  const y = Math.round(top * scale) / scale
  el.style.transform = `translate(${x}px, ${y}px)`
  return { x, y, w: width, h: height }
}

/** How far in from both edges of a rounded corner a box's corner stands, `CLEARANCE` off the curve. */
function cornerMargin(radius: number): number {
  return Math.max(INSET, Math.ceil(radius - (radius - CLEARANCE) / Math.SQRT2))
}

