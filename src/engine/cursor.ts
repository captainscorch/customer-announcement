import { getCursor, TLPOINTER_ID, type Editor } from 'tldraw'

interface CursorImage {
  url: string
  hotspotX: number
  hotspotY: number
}

const images = new WeakMap<Editor, Map<string, CursorImage | null>>()

/** Editors whose scene shows the select tool's arrow, see `showLocalArrow`. */
const arrows = new WeakSet<Editor>()

/**
 * Whether the stage shows an arrow for the select tool. tldraw leaves that
 * cursor to the operating system, so it is in no capture; a scene in which
 * the viewer's own hand selects and clicks (Make Real) asks for tldraw's own
 * arrow in its place: the one tldraw draws for collaborators (`CursorDef` in
 * @tldraw/editor's LiveCollaborators), in the theme's cursor colour.
 */
export function showLocalArrow(editor: Editor, on: boolean) {
  if (on) arrows.add(editor)
  else arrows.delete(editor)
}

/** tldraw's collaborator arrow, its tip at (2, 2) of a 24 px square. */
const arrowImage = (color: string): CursorImage => {
  const shape = (fill: string, dx: number, dy: number, paths: string[]) => `<g fill="${fill}" transform="translate(${dx},${dy})">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`
  const outline = ['m12 24.4219v-16.015l11.591 11.619h-6.781l-.411.124z', 'm21.0845 25.0962-3.605 1.535-4.682-11.089 3.686-1.553z']
  const body = ['m19.751 24.4155-1.844.774-3.1-7.374 1.841-.775z', 'm13 10.814v11.188l2.969-2.866.428-.139h4.768z']
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="-2 -3.6 24 24">${shape('rgba(0,0,0,.2)', -11, -9, outline)}${shape('white', -12, -10, outline)}${shape(color, -12, -10, body)}</svg>`
  return { url: `data:image/svg+xml,${encodeURIComponent(svg)}`, hotspotX: 2, hotspotY: 2 }
}

/**
 * tldraw's own image for the cursor the editor currently asks for, read from
 * the same CSS the browser would use (`--tl-cursor-cross` and friends).
 * Null for cursors tldraw leaves to the operating system, such as the arrow.
 */
function cursorImage(editor: Editor): CursorImage | null {
  const { type, rotation } = editor.getInstanceState().cursor
  const key = `${type}:${rotation}:${editor.getColorMode()}`
  let known = images.get(editor)
  if (!known) images.set(editor, (known = new Map()))
  if (known.has(key)) return known.get(key)!

  const color = editor.getCurrentTheme().colors[editor.getColorMode()].cursor
  if (type === 'default') {
    const arrow = arrows.has(editor) ? arrowImage(color) : null
    return arrow
  }
  let css = getCursor(type, rotation, color)
  const variable = /^var\((--[\w-]+)\)$/.exec(css)
  if (variable) css = getComputedStyle(editor.getContainer()).getPropertyValue(variable[1])
  // `url("data:image/svg+xml,…") 16 16, crosshair`
  const match = /url\((["'])(.+?)\1\)\s+(\d+)\s+(\d+)/s.exec(css)
  const image = match ? { url: match[2], hotspotX: Number(match[3]), hotspotY: Number(match[4]) } : null
  known.set(key, image)
  return image
}

/**
 * Put the local cursor where the store's pointer record says it is. The real
 * cursor belongs to the operating system and is in no capture, so the stage
 * shows the image tldraw would have asked the browser for.
 */
export function syncLocalCursor(editor: Editor, el: HTMLImageElement, visible: boolean) {
  const pointer = editor.store.get(TLPOINTER_ID)
  const image = visible && pointer ? cursorImage(editor) : null
  if (!image || !pointer) {
    el.style.display = 'none'
    return
  }
  if (el.dataset.url !== image.url) {
    el.dataset.url = image.url
    el.src = image.url
    el.style.marginLeft = `${-image.hotspotX}px`
    el.style.marginTop = `${-image.hotspotY}px`
  }
  const point = editor.pageToViewport(pointer)
  el.style.display = ''
  el.style.transform = `translate(${point.x}px, ${point.y}px)`
}
