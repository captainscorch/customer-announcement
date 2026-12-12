import { CollaboratorCursorOverlayUtil, type TLComponents, type TldrawOptions } from 'tldraw'
import type { CaptureMode } from './stage'

/**
 * What of tldraw's interface is in the picture: its toolbar, and nothing else.
 * The panels around it (menus, pages, styles, zoom, help) are for working in
 * the editor; in a video they pull the eye away from the logo. They are
 * switched off through the SDK's own `components` override, not covered up.
 * The license notice is not a component and is never touched.
 */
const VIDEO_CHROME: TLComponents = {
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

export function videoOverlays(mode: CaptureMode) {
  return mode === 'hybrid' ? [CollaboratorCursorOverlayUtil] : undefined
}

/** On mid-size layouts tldraw would move undo, redo and delete into the toolbar; they stay out. */
export const VIDEO_OPTIONS: Partial<TldrawOptions> = { actionShortcutsLocation: 'menu' }
