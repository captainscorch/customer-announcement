import { hasLiveText } from '../engine/checks'
import { traceLogo, type LogoTrace } from '../engine/trace'
import { openBackground } from './background'
import { contrastRatio, hexToRgb, luminance, rgbToHex, saturation, type RGB } from './color'

/** Longest side of the rasterised logo. Large enough to stay crisp at 1920px output. */
const MAX_RASTER = 2048

export interface PreparedLogo {
  /** Trimmed, rasterised logo. */
  image: HTMLCanvasElement
  width: number
  height: number
  /** Most common saturated colours, best first. */
  brandColors: string[]
  /** A sample of visible pixel colours, used for contrast checks. */
  samples: RGB[]
  /** True when the image came without transparency and is shown whole, as a tile with round corners. */
  isTile: boolean
  /** True for an SVG with text that is not converted to outlines: it is set in whatever font this machine has for the name. */
  hasLiveText: boolean
  /** The trimmed logo as a PNG data URL, the source of the tldraw image asset. */
  src: string
  /** Contours and exact ink colours, what the scenes draw with. */
  trace: LogoTrace
}

export const ACCEPTED_TYPES = 'image/svg+xml,image/png,.svg,.png'

export function isAcceptedFile(file: File): boolean {
  return /\.(svg|png)$/i.test(file.name) || file.type === 'image/svg+xml' || file.type === 'image/png'
}

async function isSvg(blob: Blob): Promise<boolean> {
  if (blob.type === 'image/svg+xml') return true
  if (blob.type === 'image/png') return false
  const head = await blob.slice(0, 512).text()
  return /<svg|<\?xml/i.test(head)
}

/** Ensure the SVG has explicit width/height so it rasterises at a useful size. */
async function normalizeSvg(blob: Blob): Promise<Blob> {
  const text = await blob.text()
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const svg = doc.documentElement
  if (!svg || svg.nodeName.toLowerCase() !== 'svg') throw new Error('This SVG could not be read.')

  let w = parseFloat(svg.getAttribute('width') ?? '')
  let h = parseFloat(svg.getAttribute('height') ?? '')
  const viewBox = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number)
  const hasPercent = /%/.test(svg.getAttribute('width') ?? '') || /%/.test(svg.getAttribute('height') ?? '')

  if (viewBox && viewBox.length === 4 && (!w || !h || hasPercent)) {
    w = viewBox[2]
    h = viewBox[3]
  }
  if (!w || !h) {
    w = 512
    h = 512
  }
  if (!viewBox) svg.setAttribute('viewBox', `0 0 ${w} ${h}`)

  const scale = MAX_RASTER / Math.max(w, h)
  svg.setAttribute('width', String(Math.round(w * scale)))
  svg.setAttribute('height', String(Math.round(h * scale)))
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' })
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('This image could not be loaded.'))
    }
    img.src = url
  })
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

export async function prepareLogo(blob: Blob): Promise<PreparedLogo> {
  const svg = await isSvg(blob)
  const img = await loadImage(svg ? await normalizeSvg(blob) : blob)
  const liveText = svg && hasLiveText(await blob.text())
  const nw = img.naturalWidth || img.width
  const nh = img.naturalHeight || img.height
  if (!nw || !nh) throw new Error('This image has no size.')

  const scale = Math.min(1, MAX_RASTER / Math.max(nw, nh))
  const full = makeCanvas(nw * scale, nh * scale)
  const fctx = full.getContext('2d', { willReadFrequently: true })!
  fctx.drawImage(img, 0, 0, full.width, full.height)
  // An image without transparency loses a plain backdrop, or becomes a tile.
  const backdrop = openBackground(full)

  // Trim transparent padding so every logo is measured by its visible ink.
  const { data, width, height } = fctx.getImageData(0, 0, full.width, full.height)
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3]
      if (a > 8) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) throw new Error('This image appears to be empty.')

  const tw = maxX - minX + 1
  const th = maxY - minY + 1
  const trimmed = makeCanvas(tw, th)
  trimmed.getContext('2d')!.drawImage(full, minX, minY, tw, th, 0, 0, tw, th)

  const { brandColors, samples } = analyzeColors(trimmed)

  return {
    image: trimmed,
    width: tw,
    height: th,
    brandColors,
    samples,
    isTile: backdrop === 'tile',
    hasLiveText: liveText,
    src: trimmed.toDataURL('image/png'),
    trace: traceLogo(trimmed),
  }
}

function analyzeColors(source: HTMLCanvasElement): { brandColors: string[]; samples: RGB[] } {
  const size = 64
  const s = Math.min(1, size / Math.max(source.width, source.height))
  const c = makeCanvas(source.width * s, source.height * s)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0, c.width, c.height)
  const { data } = ctx.getImageData(0, 0, c.width, c.height)

  const samples: RGB[] = []
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>()

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    const rgb: RGB = [data[i], data[i + 1], data[i + 2]]
    samples.push(rgb)
    if (saturation(rgb) < 0.25) continue
    const lum = luminance(rgb)
    if (lum < 0.02 || lum > 0.9) continue
    const key = ((rgb[0] >> 4) << 8) | ((rgb[1] >> 4) << 4) | (rgb[2] >> 4)
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
    bucket.count++
    bucket.r += rgb[0]
    bucket.g += rgb[1]
    bucket.b += rgb[2]
    buckets.set(key, bucket)
  }

  const sorted = [...buckets.values()].sort((x, y) => y.count - x.count)
  const brandColors: string[] = []
  for (const bucket of sorted) {
    const hex = rgbToHex([bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count])
    const tooClose = brandColors.some((existing) => colorDistance(existing, hex) < 60)
    if (!tooClose) brandColors.push(hex)
    if (brandColors.length >= 3) break
  }
  return { brandColors, samples }
}

function colorDistance(a: string, b: string): number {
  const ca = hexToRgb(a)
  const cb = hexToRgb(b)
  return Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2])
}

/**
 * Share of the logo (0 – 1) that would be hard to see against `background`.
 * Checks individual pixels so a dark wordmark next to a bright icon is still caught.
 */
export function lowContrastShare(logo: PreparedLogo, background: RGB): number {
  if (!logo.samples.length) return 0
  let low = 0
  for (const px of logo.samples) if (contrastRatio(px, background) < 1.6) low++
  return low / logo.samples.length
}
