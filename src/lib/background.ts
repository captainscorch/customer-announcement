import { luminance, saturation, type RGB } from './color'

/**
 * Logos that come without transparency: a PNG saved on a white box, an SVG
 * with a background rectangle. Traced as they are, every one of them would be
 * drawn as a rectangle.
 *
 * - `removed`: the image sat on a plain white, black or gray backdrop. The
 *   backdrop is made transparent where it reaches the edge of the image,
 *   and the logo is traced like any other. The same color enclosed by the
 *   logo is part of it and stays: white lettering on a red badge keeps its
 *   white. A letter's closed counter stays too, which on the light canvas is
 *   as good as open; a version on transparency opens it.
 * - `tile`: anything else (a brand color to the edge, a photo, a gradient) is
 *   part of the logo. The image keeps its content and gets round corners, so
 *   it stands on the canvas as a tile.
 * - `none`: the image has transparency already and is left alone.
 */
type Backdrop = 'none' | 'removed' | 'tile'

/** RGB distance below which a pixel is the backdrop itself. */
const KEY = 28
/** Share of the border that has to show the backdrop color for it to count as plain. */
const PLAIN_BORDER = 0.97
/** Corner radius of a tile, as a share of its short side. */
const TILE_RADIUS = 0.12

/** Open up an image without transparency, in place. */
export function openBackground(canvas: HTMLCanvasElement): Backdrop {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const { width, height } = canvas
  const image = ctx.getImageData(0, 0, width, height)
  const { data } = image
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return 'none'

  const backdrop = plainBackdrop(data, width, height)
  if (backdrop && removeBackdrop(data, width, height, backdrop)) {
    ctx.putImageData(image, 0, 0)
    return 'removed'
  }

  ctx.globalCompositeOperation = 'destination-in'
  ctx.beginPath()
  ctx.roundRect(0, 0, width, height, Math.min(width, height) * TILE_RADIUS)
  ctx.fill()
  ctx.globalCompositeOperation = 'source-over'
  return 'tile'
}

/** The color of the border if the whole border shows one neutral color, else null. */
function plainBackdrop(data: Uint8ClampedArray, width: number, height: number): RGB | null {
  const border: number[] = []
  const stepX = Math.max(1, Math.floor(width / 256))
  const stepY = Math.max(1, Math.floor(height / 256))
  for (let x = 0; x < width; x += stepX) border.push(x * 4, ((height - 1) * width + x) * 4)
  for (let y = 0; y < height; y += stepY) border.push(y * width * 4, (y * width + width - 1) * 4)

  const median = (channel: number) => border.map((i) => data[i + channel]).sort((a, b) => a - b)[border.length >> 1]
  const color: RGB = [median(0), median(1), median(2)]
  const same = border.filter((i) => distance(data, i, color) < KEY).length
  if (same < border.length * PLAIN_BORDER) return null
  // A saturated color to the edge is a brand's tile, not an empty backdrop.
  const neutral = saturation(color) < 0.15 || luminance(color) > 0.9
  return neutral ? color : null
}

/**
 * Make the backdrop transparent and soften the edge it leaves. Returns false,
 * with nothing changed, if what remains is not a logo on a backdrop.
 */
function removeBackdrop(data: Uint8ClampedArray, width: number, height: number, backdrop: RGB): boolean {
  const count = width * height
  const far = new Float32Array(count)
  for (let p = 0; p < count; p++) far[p] = distance(data, p * 4, backdrop)

  // The backdrop is what has its color and is connected to the edge of the image. Filled from the
  // border, four neighbours a pixel, so a diagonal gap in a line does not let it in.
  const outside = new Uint8Array(count)
  const queue = new Int32Array(count)
  let tail = 0
  const visit = (p: number) => {
    if (outside[p] || far[p] >= KEY) return
    outside[p] = 1
    queue[tail++] = p
  }
  for (let x = 0; x < width; x++) {
    visit(x)
    visit((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    visit(y * width)
    visit(y * width + width - 1)
  }
  for (let head = 0; head < tail; head++) {
    const p = queue[head]
    const x = p % width
    if (x > 0) visit(p - 1)
    if (x < width - 1) visit(p + 1)
    if (p >= width) visit(p - width)
    if (p < count - width) visit(p + width)
  }
  const ink = count - tail
  if (ink < count * 0.005 || ink > count * 0.97) return false

  const isBackdrop = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height || outside[y * width + x] === 1
  const out = new Uint8ClampedArray(data)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      if (outside[p]) {
        out[p * 4 + 3] = 0
        continue
      }
      if (!isBackdrop(x - 1, y) && !isBackdrop(x + 1, y) && !isBackdrop(x, y - 1) && !isBackdrop(x, y + 1)) continue
      // An edge pixel is ink blended into the backdrop: give it the color of the
      // ink beside it and the share of ink as alpha, so no pale fringe is left.
      let solid = p
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          if (far[ny * width + nx] > far[solid]) solid = ny * width + nx
        }
      }
      if (solid === p) continue
      out[p * 4] = data[solid * 4]
      out[p * 4 + 1] = data[solid * 4 + 1]
      out[p * 4 + 2] = data[solid * 4 + 2]
      out[p * 4 + 3] = Math.round((far[p] / far[solid]) * 255)
    }
  }
  data.set(out)
  return true
}

function distance(data: Uint8ClampedArray, i: number, color: RGB): number {
  return Math.hypot(data[i] - color[0], data[i + 1] - color[1], data[i + 2] - color[2])
}
