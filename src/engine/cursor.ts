import { getCursor, TLPOINTER_ID, type Editor } from 'tldraw'

interface CursorImage {
  url: string
  hotspotX: number
  hotspotY: number
}

const images = new WeakMap<Editor, Map<string, CursorImage | null>>()

/** tldraw's image for the current cursor, from the CSS the browser would use; null where tldraw leaves it to the OS. */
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

/** Draw the local cursor at the store's pointer, since the OS cursor is in no capture. */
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
