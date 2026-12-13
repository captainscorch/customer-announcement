import { domToCanvas } from 'modern-screenshot'
import { Box, type TLShapeId } from 'tldraw'
import { capturePlane, capturePlaneUi } from './scenes/canvas-plane'
import type { Painter, StageParts } from './stage'

/**
 * The fallback for browsers without HTML-in-canvas. A frame is composed from
 * what tldraw can hand over itself:
 *
 * 1. shapes: tldraw's own SVG export of the viewport, rasterised
 * 2. overlays (scribbles, collaborator cursors, selection): its overlay canvas
 * 3. UI: a DOM raster, cached until the UI's markup changes
 * 4. the tldraw badge and the local cursor image
 *
 * It is slower than the HTML-in-canvas path and not pixel-identical to it:
 * pattern fills rasterise slightly differently.
 */

/** How far tldraw's editor dims a shape that is being erased. Its SVG export does not, so this path does. */
const ERASING_OPACITY = 0.32

// tldraw draws its UI icons as CSS masks on an SVG sprite. A DOM rasteriser
// cannot load that file from inside its SVG, so this path hands tldraw the same
// icons as data URLs instead.
const rawIcons = import.meta.glob<string>('../../node_modules/@tldraw/assets/icons/icon/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
})

export const inlineIconUrls: Record<string, string> = Object.fromEntries(
  Object.entries(rawIcons)
    .map(([path, svg]) => [path.slice(path.lastIndexOf('/') + 1).replace('.svg', ''), `data:image/svg+xml;base64,${btoa(svg)}`])
    .filter(([name]) => name !== '0_merged'),
)

export function createHybridPainter({ editor, canvas, stage, cursor, mark, layout, background, size }: StageParts): Painter {
  const container = editor.getContainer()
  const ctx = canvas.getContext('2d')!
  // Frames are composed off screen, so the visible canvas never shows half of one.
  const frame = document.createElement('canvas')
  const fctx = frame.getContext('2d')!

  let disposed = false
  let ui: { key: string; image: HTMLCanvasElement } | null = null
  let watermark: { key: string; image: HTMLCanvasElement; x: number; y: number } | null = null

  const place = (el: Element) => {
    const origin = stage.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    return { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.width, h: rect.height }
  }

  async function paint() {
    if (disposed) return
    // The picture's size may change between two frames, see `Stage.resize`.
    const { width, height } = size()
    if (frame.width !== width || frame.height !== height) {
      frame.width = width
      frame.height = height
    }
    const scale = width / layout.width
    const editorBox = place(container)
    fctx.setTransform(1, 0, 0, 1, 0, 0)
    fctx.fillStyle = background
    fctx.fillRect(0, 0, frame.width, frame.height)
    fctx.setTransform(scale, 0, 0, scale, 0, 0)

    // The Canvas scene shows the page through a matrix, over tiles of its own.
    const plane = capturePlane(editor)
    if (plane) fctx.drawImage(plane.tiles, editorBox.x + plane.stage.x, editorBox.y + plane.stage.y, plane.stage.w, plane.stage.h)

    const drawShapes = async (ids: TLShapeId[], alpha: number) => {
      if (!ids.length) return
      const page = plane ? new Box(plane.page.x, plane.page.y, plane.page.w, plane.page.h) : editor.getViewportPageBounds()
      const result = await editor.getSvgString(ids, { bounds: page, padding: 0, scale: 1, background: false })
      if (!result) return
      fctx.save()
      fctx.globalAlpha = alpha
      if (plane) {
        const m = plane.matrix
        fctx.transform(m.a, m.b, m.c, m.d, m.e + editorBox.x, m.f + editorBox.y)
        fctx.drawImage(await decodeSvg(result.svg), page.x, page.y, page.w, page.h)
      } else {
        fctx.drawImage(await decodeSvg(result.svg), editorBox.x, editorBox.y, editorBox.w, editorBox.h)
      }
      fctx.restore()
    }
    // An export knows no "erasing": the shapes under the eraser are drawn apart, dimmed as the editor dims them.
    const erasing = new Set(editor.getErasingShapeIds())
    const ids = [...editor.getCurrentPageShapeIds()]
    await drawShapes(ids.filter((id) => !erasing.has(id)), 1)
    await drawShapes(ids.filter((id) => erasing.has(id)), ERASING_OPACITY)

    const overlays = container.querySelector<HTMLCanvasElement>('canvas.tl-canvas-overlays')
    if (overlays?.width) fctx.drawImage(overlays, editorBox.x, editorBox.y, editorBox.w, editorBox.h)

    const uiLayer = container.querySelector<HTMLElement>('.tlui-layout')
    if (uiLayer) {
      const key = `${scale}:${uiLayer.innerHTML}`
      if (ui?.key !== key) {
        ui = { key, image: await domToCanvas(uiLayer, { width: editorBox.w, height: editorBox.h, scale }) }
      }
      // A Canvas scene lays the interface on a tile; the raster is the flat layer, drawn through the same turn and move.
      const turn = capturePlaneUi(editor)
      fctx.save()
      if (turn) {
        const k = editorBox.w / container.offsetWidth
        fctx.globalAlpha = turn.opacity
        fctx.translate(editorBox.x + (turn.x + turn.e) * k, editorBox.y + (turn.y + turn.f) * k)
        fctx.transform(turn.a, turn.b, turn.c, turn.d, 0, 0)
        fctx.translate(-(editorBox.x + turn.x * k), -(editorBox.y + turn.y * k))
      }
      fctx.drawImage(ui.image, editorBox.x, editorBox.y, editorBox.w, editorBox.h)
      fctx.restore()
    }

    // The SDK's license notice is part of the picture, as in the other capture path.
    const notice = container.querySelector<HTMLElement>('.tl-watermark_SEE-LICENSE')
    if (notice) {
      const box = place(notice)
      const key = `${scale}:${notice.outerHTML}:${box.w}:${box.h}`
      if (watermark?.key !== key) watermark = { key, image: await domToCanvas(notice, { scale }), x: box.x, y: box.y }
      fctx.drawImage(watermark.image, watermark.x, watermark.y, box.w, box.h)
    }

    if (mark.style.display !== 'none' && mark.width) {
      const box = place(mark)
      fctx.globalAlpha = Number(mark.style.opacity) || 1
      fctx.drawImage(mark, box.x, box.y, box.w, box.h)
      fctx.globalAlpha = 1
    }

    if (cursor.style.display !== 'none' && cursor.complete && cursor.naturalWidth) {
      const box = place(cursor)
      fctx.drawImage(cursor, box.x, box.y, box.w, box.h)
    }

    if (disposed) return
    if (canvas.width !== frame.width || canvas.height !== frame.height) {
      canvas.width = frame.width
      canvas.height = frame.height
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(frame, 0, 0)
  }

  return {
    paint,
    dispose() {
      disposed = true
    },
  }
}

async function decodeSvg(svg: string): Promise<HTMLImageElement> {
  // A data URL, not a blob: tldraw exports text as HTML inside the SVG, and
  // Chrome taints a canvas that such an SVG is drawn on from a blob URL.
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  return img
}
