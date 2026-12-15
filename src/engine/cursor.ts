import { getCursor, TLPOINTER_ID, type Editor } from 'tldraw'

interface CursorImage {
  url: string
  hotspotX: number
  hotspotY: number
}

const images = new WeakMap<Editor, Map<string, CursorImage | null>>()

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
  // tldraw leaves the select tool's arrow to the operating system: there is no image to show.
  if (type === 'default') return null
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
