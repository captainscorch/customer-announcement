import { createElement } from 'react'
import {
  atom,
  CollaboratorCursorOverlayUtil,
  DefaultSharePanel,
  useEditor,
  usePeerIds,
  useValue,
  type Atom,
  type Editor,
  type TLComponents,
  type TldrawOptions,
} from 'tldraw'
import type { CaptureMode } from './stage'

const peopleMenus = new WeakMap<Editor, Atom<boolean>>()

function peopleMenuOf(editor: Editor): Atom<boolean> {
  let shown = peopleMenus.get(editor)
  if (!shown) peopleMenus.set(editor, (shown = atom('people menu', false)))
  return shown
}

/** Whether the scene on stage wants tldraw's people menu. Set by the stage with every frame. */
export function setPeopleMenu(editor: Editor, shown: boolean) {
  const current = peopleMenuOf(editor)
  if (current.get() !== shown) current.set(shown)
}

/**
 * tldraw's people menu, top right, for a scene that is about the people on the
 * canvas and while there are any. It is the SDK's own answer to "whose cursors
 * are these". Every other scene keeps the layout of a single-user editor.
 */
function PeoplePanel() {
  const editor = useEditor()
  const wanted = useValue('people menu', () => peopleMenuOf(editor).get(), [editor])
  const peers = usePeerIds()
  return wanted && peers.length ? createElement(DefaultSharePanel) : null
}

/**
 * What of tldraw's interface is in the picture: its toolbar, and nothing else.
 * The panels around it (menus, pages, styles, zoom, help) are for working in
 * the editor; in a video they pull the eye away from the logo. They are
 * switched off through the SDK's own `components` override, not covered up.
 * The one addition is the people menu of a scene that asks for it, see
 * `Scene.peopleMenu`. The license notice is not a component and is never touched.
 */
const VIDEO_CHROME: TLComponents = {
  SharePanel: PeoplePanel,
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
