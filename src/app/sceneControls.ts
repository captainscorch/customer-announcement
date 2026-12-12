import type { SceneId, Settings } from '../lib/settings'

/** A setting that only some scenes use. Everything else applies to every scene. */
export type SceneControl = Extract<
  keyof Settings,
  'strokeSize' | 'fill' | 'dash' | 'showToolbar' | 'tileShadow' | 'showCursors' | 'collaborators'
>

/**
 * Which of those settings each scene reads. The editor hides the rest, so a control on screen
 * always changes the video. `showToolbar` and `showCursors` are read by the engine's stage, for
 * every scene; the others have to stay in step with the scenes in the engine. `together` and
 * `canvas` list what those scenes are planned to read until the engine registers them.
 */
const SCENE_CONTROLS: Record<SceneId, readonly SceneControl[]> = {
  // One pen draws the logo and an eraser clears it, under tldraw's toolbar.
  sketch: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors'],
  // Collaborators build the logo together.
  together: ['strokeSize', 'dash', 'showToolbar', 'showCursors', 'collaborators'],
  // The camera travels over tiles of canvas.
  canvas: ['strokeSize', 'dash', 'showToolbar', 'tileShadow', 'showCursors', 'collaborators'],
}

export function sceneUses(sceneId: SceneId, control: SceneControl): boolean {
  return SCENE_CONTROLS[sceneId].includes(control)
}
