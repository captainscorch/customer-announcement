import type { SceneId, Settings } from '../lib/settings'

/** A setting that only some scenes use. Everything else applies to every scene. */
export type SceneControl = Extract<
  keyof Settings,
  'strokeSize' | 'fill' | 'dash' | 'showToolbar' | 'tileShadow' | 'showCursors' | 'collaborators' | 'showTldrawMark' | 'drawWholeLogo'
>

/**
 * Which of those settings each scene reads. The editor hides the rest, so a control on screen
 * always changes the video. Every scene draws in the logo's own colors. `showToolbar` is read by
 * the engine's stage, for every scene; the others have to stay in step with the scenes in
 * `src/engine/scenes/`.
 */
const SCENE_CONTROLS: Record<SceneId, readonly SceneControl[]> = {
  // One pen draws the logo, and undo takes it back for the next round. The pen is the viewer's own cursor, which carries no name.
  sketch: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'showTldrawMark'],
  // Three collaborators build the logo: one draws a part, two bring the others. The customer is
  // the one who watches, so their name is nowhere in the picture.
  together: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'collaborators', 'showTldrawMark'],
  // The team erases the logo and builds it on the next tile while the camera travels there. The
  // logo says whose it is: no cursor carries the customer's name.
  canvas: ['strokeSize', 'fill', 'dash', 'showToolbar', 'tileShadow', 'showCursors', 'collaborators', 'showTldrawMark', 'drawWholeLogo'],
  // The team builds the logo and connects it to tldraw's. tldraw's logo is in the picture, so the
  // "made with tldraw" badge would say it twice and is not offered.
  connect: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'collaborators', 'drawWholeLogo'],
}

export function sceneUses(sceneId: SceneId, control: SceneControl): boolean {
  return SCENE_CONTROLS[sceneId].includes(control)
}

/** Whether the collaborators' names show anywhere in the video. They are the cursors' name tags and nothing else. */
export function showsNames(settings: Settings): boolean {
  return sceneUses(settings.sceneId, 'collaborators') && settings.showCursors
}
