/**
 * WebP from libwebp compiled to WebAssembly (Squoosh's encoder, packaged as `@jsquash/webp`), not
 * from the browser's canvas. A canvas is free to answer `toBlob('image/webp')` with a PNG, which
 * is what Safari's does, and where it does write WebP every browser brings its own encoder and
 * settings. This one writes the same file everywhere.
 *
 * The encoder is about 130 KB over the wire and is fetched with the first WebP poster, not with
 * the app.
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

/**
 * Encodes an image, a PNG as a rule, as WebP.
 *
 * @param quality 0 to 1, as for `canvas.toBlob`.
 */
export async function toWebp(image: Blob, quality: number): Promise<Blob> {
  const [{ default: encode }, pixels] = await Promise.all([import('@jsquash/webp/encode'), pixelsOf(image)])
  const buffer = await encode(pixels, { quality: Math.round(quality * 100) })
  return new Blob([buffer], { type: 'image/webp' })
}
