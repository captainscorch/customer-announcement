import type { Editor } from 'tldraw'

/** What a scene needs to know about the picture it composes into, in CSS pixels. */
export interface Frame {
  width: number
  height: number
  /** The part of the canvas that tldraw's own UI (menus, toolbar, style panel) leaves free. */
  safe: { x: number; y: number; w: number; h: number }
}

const frames = new WeakMap<Editor, Frame>()

/** Set by the stage once tldraw's UI is laid out. */
export function setFrame(editor: Editor, frame: Frame) {
  frames.set(editor, frame)
}

export function getFrame(editor: Editor): Frame {
  const known = frames.get(editor)
  if (known) return known
  const { w, h } = editor.getViewportScreenBounds()
  return { width: w, height: h, safe: { x: 0, y: 0, w, h } }
}

/**
 * Measure where tldraw put its UI. Call while the draw tool is active, so the
 * style panel is on screen if this layout has one.
 */
export function measureFrame(editor: Editor): Frame {
  const container = editor.getContainer()
  const box = container.getBoundingClientRect()
  const width = container.offsetWidth
  const height = container.offsetHeight
  // The stage may be painted at another size than it is laid out at.
  const k = box.width ? width / box.width : 1
  const rectOf = (selector: string) => {
    const el = container.querySelector(selector)
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return null
    return { left: (r.left - box.left) * k, top: (r.top - box.top) * k, right: (r.right - box.left) * k, bottom: (r.bottom - box.top) * k }
  }

  const margin = 16
  let top = margin
  let bottom = height - margin
  let right = width - margin

  const menu = rectOf('.tlui-menu-zone')
  if (menu) top = Math.max(top, menu.bottom + margin)
  const toolbar = rectOf('.tlui-main-toolbar')
  if (toolbar) bottom = Math.min(bottom, toolbar.top - margin)
  const panel = rectOf('.tlui-style-panel__wrapper')
  // Only a panel docked to the right edge takes width; on small layouts it is a popover.
  if (panel && panel.right > width - 24 && panel.bottom - panel.top > 80) right = Math.min(right, panel.left - margin)

  // Keep the logo centred in the picture: what the panel takes on the right is left free on the left too.
  const side = width - right
  return { width, height, safe: { x: side, y: top, w: Math.max(1, width - side * 2), h: Math.max(1, bottom - top) } }
}
