import type { Editor } from 'tldraw'
import type { Margins } from './layout'
// tldraw's own "made with tldraw" badge, as the SDK ships it. The package does
// not export it, so the app ships a copy; where it comes from is written in the file.
import badgeUrl from './assets/made-with-tldraw.svg?url'

/**
 * The sender's mark: tldraw's badge, bottom right, in the size and tone the SDK
 * gives its own watermark, so the customer's logo stays the hero.
 */
const MARK = { width: 96, height: 32, opacity: 0.38 }
/** Clear space between the mark and whatever tldraw has in that corner. */
const CLEARANCE = 8
/**
 * How far the mark stays inside the safe zone, the same to the right and
 * below: what tldraw's toolbar keeps from the zone's bottom edge (`--tl-sab`
 * plus its own 8 px, see engine.css). Badge and toolbar so stand on one line.
 * The badge's outline runs to the very edge of its artwork, so on the safe
 * zone's corner it would sit on the line a platform crops or covers at.
 */
const INSET = 8
/**
 * The air a badge needs beside the toolbar to read as its own thing, not as
 * one more button of it: the badge's height. A square or upright picture has
 * less room beside the centred toolbar than that, so there the badge stands in
 * the top right corner of the safe zone instead, at full size. Decided once per
 * stage (format, scene and toolbar), so it never changes corner within a loop.
 */
const AIR = MARK.height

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
 * corner of the safe zone, `INSET` away from both of its edges, beside
 * tldraw's toolbar. One rule for every format: a feed that rounds or crops
 * the corners, or a reel that covers the bottom strip, leaves the sender's
 * mark in the picture, and its padding is the same to the right and below.
 * Where the centred toolbar leaves less than `AIR` beside it (4:5, 1:1 and
 * 9:16 with the toolbar shown) it stands in the top right corner, as far
 * from the top as from the right. The badge is an overlay of
 * the stage: tldraw's toolbar never moves for it. Only if something else of
 * tldraw's stands in that corner (the license notice of an unlicensed build)
 * does the badge move aside, above or below it. The SDK's license
 * notice is not the engine's to move and stays in the corner of the editor.
 * Resolves to where the mark stands, in CSS pixels of the stage. Resolves to
 * null, and leaves the mark hidden, if the license shows tldraw's own
 * watermark: then the badge is in the picture already.
 *
 * Given a rounded surface (Canvas's resting tile), the badge stands in that
 * surface's corner instead, as far from its rounded edge as `CLEARANCE`: a
 * badge half in the gap between two tiles reads as lost, not placed. The
 * stage gives every style that surface, so the badge never moves between
 * styles of one format.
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
  const safeRight = snap(container.offsetWidth - safe.right - INSET)
  let bottom = snap(container.offsetHeight - safe.bottom - INSET)
  let right = safeRight
  let topEdge = safe.top + INSET
  if (surface) {
    const corner = cornerMargin(surface.radius)
    bottom = Math.min(bottom, snap(surface.y + surface.h - corner))
    // Below, the badge stays on the toolbar's line where the surface reaches past it, and so may sit nearer its
    // bottom edge than its right one: the rounded corner then decides how far in from the right it stands.
    right = Math.min(safeRight, snap(surface.x + surface.w - edgeMargin(surface.radius, surface.y + surface.h - bottom)))
    topEdge = Math.max(topEdge, surface.y + corner)
  }
  // What stands beside the badge's place and reaches into it: the toolbar, in a narrow picture.
  const beside = obstacles.filter((o) => o.top < bottom + AIR && o.bottom > bottom - MARK.height - AIR && o.left < right && o.right > right - MARK.width - AIR)
  const below = beside.length === 0
  // In whole export pixels and in the badge's own 3:1, both outer edges rounded down alike: the gap
  // below is then exactly the gap to the right, where a CSS pixel split by the scale cost half a pixel.
  const heightPx = Math.floor(MARK.height * scale)
  const widthPx = (heightPx * MARK.width) / MARK.height
  const width = widthPx / scale
  const height = heightPx / scale

  // Bottom right where nothing crowds it, or top right, `INSET` from the safe zone's edges either way.
  if (!below && surface) right = Math.min(safeRight, snap(surface.x + surface.w - cornerMargin(surface.radius)))
  const left = right - width
  let top = below ? bottom - height : Math.ceil(topEdge * scale) / scale
  // Clear of whatever else of tldraw's stands there (the license notice): up from the bottom, down from the top.
  for (let step = 0; step <= obstacles.length; step++) {
    const hit = obstacles.find((o) => o.left < right + CLEARANCE && o.right > left - CLEARANCE && o.top < top + height + CLEARANCE && o.bottom > top - CLEARANCE)
    if (!hit) break
    top = below ? hit.top - CLEARANCE - height : hit.bottom + CLEARANCE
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

/** How far in from one edge a box's corner stands, `CLEARANCE` off the curve, when it is `other` in from the edge beside it. */
function edgeMargin(radius: number, other: number): number {
  if (other >= radius) return INSET
  const reach = (radius - CLEARANCE) ** 2 - (radius - other) ** 2
  return Math.max(INSET, Math.ceil(radius - Math.sqrt(Math.max(0, reach))))
}
