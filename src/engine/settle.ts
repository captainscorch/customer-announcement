import type { Editor } from 'tldraw'

export const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/**
 * Wait until tldraw has rendered what is in the store. tldraw renders through
 * signals, React and animation frames, an image shape resolves its asset
 * later, and fonts load when first used; a frame captured before that is a
 * frame of the previous state. Two animation frames cover the normal case,
 * then the DOM is checked against the store until it matches.
 *
 * Returns false when the frame did not settle in time. The caller decides
 * whether to use it anyway.
 */
export async function settle(editor: Editor, root: HTMLElement, timeoutMs = 3000): Promise<boolean> {
  const deadline = performance.now() + timeoutMs
  await nextFrame()
  await nextFrame()
  for (;;) {
    const pending = pendingWork(editor, root)
    if (!pending) return true
    if (performance.now() > deadline) {
      console.warn(`[engine] frame did not settle: ${pending}`)
      return false
    }
    await nextFrame()
  }
}

/** What still separates the DOM from the store, or null when the frame is complete. */
function pendingWork(editor: Editor, root: HTMLElement): string | null {
  if (document.fonts.status !== 'loaded') return 'fonts are loading'

  const culled = editor.getCulledShapes()
  const elements = new Map<string, HTMLElement>()
  for (const el of root.querySelectorAll<HTMLElement>('.tl-shape:not(.tl-shape-background)')) {
    if (el.dataset.shapeId) elements.set(el.dataset.shapeId, el)
  }

  const shapes = editor.getCurrentPageShapes()
  if (elements.size !== shapes.length) return `${elements.size} of ${shapes.length} shapes are in the DOM`

  for (const shape of shapes) {
    if (culled.has(shape.id)) continue
    const el = elements.get(shape.id)
    if (!el) return `${shape.id} is not in the DOM`
    if (Number(el.style.opacity || 1).toFixed(3) !== (shape.opacity * erasingFactor(editor, shape.id)).toFixed(3)) return `${shape.id} has a stale opacity`
    if (shape.type === 'image') {
      const images = el.querySelectorAll('img')
      if (!images.length) return `${shape.id} has no image yet`
      // While tldraw swaps sources it keeps two images; the frame is done when one loaded image is left.
      if (images.length > 1) return `${shape.id} is swapping its image`
      if (!images[0].complete || !images[0].naturalWidth) return `${shape.id} is decoding`
    }
  }

  for (const img of root.querySelectorAll('img')) {
    if (img.src && !img.complete) return 'an image is loading'
  }
  return null
}

/** tldraw shows shapes under the eraser at 32 % of their opacity. */
function erasingFactor(editor: Editor, id: string): number {
  return editor.getErasingShapeIds().some((erasing) => erasing === id) ? 0.32 : 1
}
