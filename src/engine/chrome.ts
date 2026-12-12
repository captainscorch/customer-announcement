import { CollaboratorCursorOverlayUtil, CollaboratorHintOverlayUtil, type TLComponents, type TldrawOptions } from 'tldraw'
import type { CaptureMode } from './stage'

/**
 * What of tldraw's interface is in the picture: its toolbar, and nothing else.
 * The panels around it (menus, pages, styles, zoom, help) are for working in
 * the editor; in a video they pull the eye away from the logo. They are
 * switched off through the SDK's own `components` override, not covered up.
 * That includes the people menu, also in a scene with collaborators: their
 * cursors carry their names, and a row of avatars in the corner is noise in a
 * thumbnail and stands where a feed crops and a story has its account bar.
 * The hint for collaborators outside the picture is off too, see
 * `videoOverlays`. The license notice is not a component and is never touched.
 */
const VIDEO_CHROME: TLComponents = {
  // The people menu.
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

/**
 * tldraw's hint for a collaborator outside the viewport: a small chevron in their colour at the
 * edge. In the app it says where to look for somebody. In a video it is a stray mark at the edge
 * of the picture, for people who are only waiting off stage. The hint is an overlay, not a
 * component, so it is switched off the way the SDK replaces an overlay: by its type.
 */
class NoCollaboratorHint extends CollaboratorHintOverlayUtil {
  override isActive() {
    return false
  }
}

export function videoOverlays(mode: CaptureMode) {
  return mode === 'hybrid' ? [NoCollaboratorHint, CollaboratorCursorOverlayUtil] : [NoCollaboratorHint]
}

/** On mid-size layouts tldraw would move undo, redo and delete into the toolbar; they stay out. */
export const VIDEO_OPTIONS: Partial<TldrawOptions> = { actionShortcutsLocation: 'menu' }
