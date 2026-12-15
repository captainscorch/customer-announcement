/**
 * WebP from libwebp as WebAssembly (`@jsquash/webp`), not the canvas: Safari answers
 * `toBlob('image/webp')` with a PNG, and other browsers differ. About 130 KB, fetched on first use.
 */

/** The pixels of an encoded image. */
async function pixelsOf(image: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(image)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    bitmap.close()
  }
}

/** @param quality 0 to 1, as for `canvas.toBlob`. */
export async function toWebp(image: Blob, quality: number): Promise<Blob> {
  const [{ default: encode }, pixels] = await Promise.all([import('@jsquash/webp/encode'), pixelsOf(image)])
  const buffer = await encode(pixels, { quality: Math.round(quality * 100) })
  return new Blob([buffer], { type: 'image/webp' })
}
