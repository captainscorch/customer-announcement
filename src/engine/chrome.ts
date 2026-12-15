import {
  CollaboratorBrushOverlayUtil,
  CollaboratorCursorOverlayUtil,
  CollaboratorHintOverlayUtil,
  CollaboratorShapeIndicatorOverlayUtil,
  type TLComponents,
  type TldrawOptions,
} from 'tldraw'
import { planeMatrix } from './scenes/canvas-plane'
import type { CaptureMode } from './stage'

/**
 * Only tldraw's toolbar is in the picture; panels pull the eye from the logo. Switched off through the SDK's
 * `components` override, not covered. The people menu too: cursors carry names, and avatars sit where a story has
 * its account bar. The license notice is not a component and is never touched.
 */
const VIDEO_CHROME: TLComponents = {
  SharePanel: null,
  // Main menu, page menu and quick actions.
  MenuPanel: null,
  QuickActions: null,
  ActionsMenu: null,
  StylePanel: null,
  // Zoom menu and minimap.
  NavigationPanel: null,
  HelpMenu: null,
  // "Back to content" and the like.
  HelperButtons: null,
  DebugPanel: null,
}

/** The `components` override for a stage. */
export function videoChrome(mode: CaptureMode): TLComponents {
  // The hybrid painter reads cursors from tldraw's overlay canvas instead of the DOM.
  return mode === 'hybrid' ? { ...VIDEO_CHROME, CollaboratorCursor: null } : VIDEO_CHROME
}

/** tldraw's chevron for an offscreen collaborator, a stray mark in a video; an overlay, so replaced by its type. */
class NoCollaboratorHint extends CollaboratorHintOverlayUtil {
  override isActive() {
    return false
  }
}

/** A collaborator's selection and brush belong to the page, but tldraw paints them on the overlay canvas the Canvas plane does not move: they paint through its matrix. */
class PlaneCollaboratorBrush extends CollaboratorBrushOverlayUtil {
  override render(...args: Parameters<CollaboratorBrushOverlayUtil['render']>) {
    onPlane(this.editor, args[0])
    super.render(...args)
  }
}
class PlaneCollaboratorIndicators extends CollaboratorShapeIndicatorOverlayUtil {
  override render(...args: Parameters<CollaboratorShapeIndicatorOverlayUtil['render']>) {
    onPlane(this.editor, args[0])
    super.render(...args)
  }
}
function onPlane(editor: Parameters<typeof planeMatrix>[0], ctx: CanvasRenderingContext2D) {
  const m = planeMatrix(editor)
  if (m) ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f)
}

export function videoOverlays(mode: CaptureMode) {
  const overlays = [NoCollaboratorHint, PlaneCollaboratorBrush, PlaneCollaboratorIndicators]
  return mode === 'hybrid' ? [...overlays, CollaboratorCursorOverlayUtil] : overlays
}

/** On mid-size layouts tldraw would move undo, redo and delete into the toolbar; they stay out. */
export const VIDEO_OPTIONS: Partial<TldrawOptions> = { actionShortcutsLocation: 'menu' }
