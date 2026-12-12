import type { Editor } from 'tldraw'
import type { Margins } from './layout'
// tldraw's own "made with tldraw" badge, as the SDK ships it. The package does
// not export it, so it is read from the installed source.
import { watermarkDesktopSvg } from '../../node_modules/@tldraw/editor/src/lib/watermarks'

/**
 * The sender's mark: tldraw's badge, bottom right, in the size and tone the SDK
 * gives its own watermark, so the customer's logo stays the hero.
 */
const MARK = { width: 96, height: 32, opacity: 0.38 }
/** Clear space between the mark and whatever tldraw has in that corner. */
const CLEARANCE = 8
/**
 * How far the mark stays inside the safe zone, the same to the right and
 * below. The badge's outline runs to the very edge of its artwork, so on the
 * safe zone's corner it would sit on the line a platform crops or covers at.
 */
const INSET = 12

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
 * Draw the badge in the theme's text colour and put it into the bottom right
 * corner of the safe zone, `INSET` away from both of its edges and above
 * whatever tldraw has there. One rule for every
 * format: a feed that rounds or crops the corners, or a reel that covers the
 * bottom strip, leaves the sender's mark in the picture. The SDK's license
 * notice is not the engine's to move and stays in the corner of the editor.
 * Resolves to where the mark stands, in CSS pixels of the stage. Resolves to
 * null, and leaves the mark hidden, if the license shows tldraw's own
 * watermark: then the badge is in the picture already.
 *
 * @param scale Bitmap pixels per CSS pixel.
 * @param safe The safe zone's margins in CSS pixels.
 */
export async function placeMark(editor: Editor, el: HTMLCanvasElement, scale: number, safe: Margins): Promise<Box | null> {
  const container = editor.getContainer()
  if (container.querySelector('[data-testid="tl-watermark-licensed"]')) return null

  const image = new Image()
  image.src = `data:image/svg+xml;utf8,${encodeURIComponent(watermarkDesktopSvg)}`
  await image.decode()
  el.width = Math.round(MARK.width * scale)
  el.height = Math.round(MARK.height * scale)
  const ctx = el.getContext('2d')!
  ctx.drawImage(image, 0, 0, el.width, el.height)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = getComputedStyle(container).getPropertyValue('--tl-color-text') || '#000'
  ctx.fillRect(0, 0, el.width, el.height)

  const box = container.getBoundingClientRect()
  const obstacles = [...container.querySelectorAll(OBSTACLES)]
    .map((obstacle) => obstacle.getBoundingClientRect())
    // tldraw's small layouts keep an empty sliver of the license notice at the edge.
    .filter((r) => r.width > 16 && r.height > 16)
    .map((r) => ({ left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top }))

  const left = container.offsetWidth - safe.right - INSET - MARK.width
  const right = left + MARK.width
  let top = container.offsetHeight - safe.bottom - INSET - MARK.height
  // Move up until nothing is in the way; every step clears one obstacle for good.
  for (let step = 0; step <= obstacles.length; step++) {
    const hit = obstacles.find(
      (o) => o.left < right + CLEARANCE && o.right > left - CLEARANCE && o.top < top + MARK.height + CLEARANCE && o.bottom > top - CLEARANCE,
    )
    if (!hit) break
    top = hit.top - CLEARANCE - MARK.height
  }

  el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
  return { x: Math.round(left), y: Math.round(top), w: MARK.width, h: MARK.height }
}
