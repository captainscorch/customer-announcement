import type { SceneId, Settings } from '../lib/settings'

/** A setting that only some scenes use. Everything else applies to every scene. */
export type SceneControl = Extract<
  keyof Settings,
  'customerName' | 'strokeSize' | 'fill' | 'dash' | 'showToolbar' | 'tileShadow' | 'showCursors' | 'collaborators'
>

/**
 * Which of those settings each scene reads. The editor hides the rest, so a control on screen
 * always changes the video. `showToolbar` is read by the engine's stage, for every scene; the
 * others have to stay in step with the scenes in `src/engine/scenes/`.
 */
const SCENE_CONTROLS: Record<SceneId, readonly SceneControl[]> = {
  // One pen draws the logo, and undo takes it back for the next round. The pen is the viewer's own cursor, which carries no name.
  sketch: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors'],
  // Three collaborators build the logo: one draws a part, two bring the others. The customer is
  // the one who watches, so their name is nowhere in the picture.
  together: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'collaborators'],
  // The team erases the logo and draws it onto the next tile while the camera travels there. The
  // logo says whose it is: no cursor carries the customer's name.
  canvas: ['strokeSize', 'fill', 'dash', 'showToolbar', 'tileShadow', 'showCursors', 'collaborators'],
  // Canvas with another build on the tile ahead: the same stage, flight and team, so the same controls.
  'canvas-plus': ['strokeSize', 'fill', 'dash', 'showToolbar', 'tileShadow', 'showCursors', 'collaborators'],
  // The viewer's own hand sketches the logo and presses the button. The sketch is always an outline in tldraw's hand-drawn line.
  'make-real': ['strokeSize', 'showToolbar', 'showCursors'],
  // Nothing is drawn: the camera zooms out to a board where the team works, and the customer's cursor stays by the logo.
  'zoom-out': ['customerName', 'showToolbar', 'showCursors', 'collaborators'],
  // The customer brings the logo, the team draws the arrow to the tldraw card and labels it.
  connect: ['customerName', 'showToolbar', 'showCursors', 'collaborators'],
}

export function sceneUses(sceneId: SceneId, control: SceneControl): boolean {
  return SCENE_CONTROLS[sceneId].includes(control)
}

/** Whether the collaborators' names show anywhere in the video. They are the cursors' name tags and nothing else. */
export function showsNames(settings: Settings): boolean {
  return sceneUses(settings.sceneId, 'collaborators') && settings.showCursors
}
