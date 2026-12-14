import type { SceneId, Settings } from '../lib/settings'

/** A setting that only some scenes use. Everything else applies to every scene. */
export type SceneControl = Extract<
  keyof Settings,
  'colorSource' | 'strokeSize' | 'fill' | 'dash' | 'showToolbar' | 'tileShadow' | 'showCursors' | 'collaborators' | 'showTldrawMark'
>

/**
 * Which of those settings each scene reads. The editor hides the rest, so a control on screen
 * always changes the video. Together, Canvas Plus and Connect Plus draw in the logo's colors
 * (the engine's `drawsInLogoColors`): their Color row shows the palette off, with the reason.
 * `showToolbar` is read by the engine's stage, for every scene; the others have to stay in step
 * with the scenes in `src/engine/scenes/`.
 */
const SCENE_CONTROLS: Record<SceneId, readonly SceneControl[]> = {
  // One pen draws the logo, and undo takes it back for the next round. The pen is the viewer's own cursor, which carries no name.
  sketch: ['colorSource', 'strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'showTldrawMark'],
  // Three collaborators build the logo: one draws a part, two bring the others. The customer is
  // the one who watches, so their name is nowhere in the picture.
  together: ['colorSource', 'strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'collaborators', 'showTldrawMark'],
  // The team erases the logo and draws it onto the next tile while the camera travels there. The
  // logo says whose it is: no cursor carries the customer's name.
  canvas: ['colorSource', 'strokeSize', 'fill', 'dash', 'showToolbar', 'tileShadow', 'showCursors', 'collaborators', 'showTldrawMark'],
  // Canvas with another build on the tile ahead: the same stage, flight and team, so the same controls.
  'canvas-plus': ['colorSource', 'strokeSize', 'fill', 'dash', 'showToolbar', 'tileShadow', 'showCursors', 'collaborators', 'showTldrawMark'],
  // The viewer's own hand sketches the logo and presses the button. The sketch is always an outline in tldraw's hand-drawn line.
  'make-real': ['colorSource', 'strokeSize', 'showToolbar', 'showCursors', 'showTldrawMark'],
  // The camera zooms out to a board where the team works; one of them erases the logo and draws it again.
  'zoom-out': ['colorSource', 'showToolbar', 'showCursors', 'collaborators', 'showTldrawMark'],
  // The team erases the arrow to tldraw's logo, draws it anew and labels it. tldraw's logo is in the picture, so the
  // "made with tldraw" badge would say it twice and is not offered. Nothing of the customer's logo is drawn, so there is
  // no color source.
  connect: ['showToolbar', 'showCursors', 'collaborators'],
  'connect-plus': ['colorSource', 'strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'collaborators'],
}

export function sceneUses(sceneId: SceneId, control: SceneControl): boolean {
  return SCENE_CONTROLS[sceneId].includes(control)
}

/** Whether the collaborators' names show anywhere in the video. They are the cursors' name tags and nothing else. */
export function showsNames(settings: Settings): boolean {
  return sceneUses(settings.sceneId, 'collaborators') && settings.showCursors
}
