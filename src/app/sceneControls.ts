import type { SceneId, Settings } from '../lib/settings'

/** A setting that only some scenes use. Everything else applies to every scene. */
type SceneControl = Extract<
	keyof Settings,
	| 'strokeSize'
	| 'fill'
	| 'dash'
	| 'showToolbar'
	| 'tileShadow'
	| 'showCursors'
	| 'collaborators'
	| 'showTldrawMark'
	| 'drawWholeLogo'
>

/** Which of those settings each scene reads, so a control on screen always changes the video. Keep in step with `src/engine/scenes/`. */
const SCENE_CONTROLS: Record<SceneId, readonly SceneControl[]> = {
	// The pen is the viewer's own cursor, which carries no name.
	sketch: ['strokeSize', 'fill', 'dash', 'showToolbar', 'showCursors', 'showTldrawMark'],
	// The customer watches, so their name is nowhere in the picture.
	together: [
		'strokeSize',
		'fill',
		'dash',
		'showToolbar',
		'showCursors',
		'collaborators',
		'showTldrawMark',
	],
	// The logo says whose it is: no cursor carries the customer's name.
	canvas: [
		'strokeSize',
		'fill',
		'dash',
		'showToolbar',
		'tileShadow',
		'showCursors',
		'collaborators',
		'showTldrawMark',
		'drawWholeLogo',
	],
	// tldraw's logo is in the picture, so the "made with tldraw" badge would say it twice.
	connect: [
		'strokeSize',
		'fill',
		'dash',
		'showToolbar',
		'showCursors',
		'collaborators',
		'drawWholeLogo',
	],
}

export function sceneUses(sceneId: SceneId, control: SceneControl): boolean {
	return SCENE_CONTROLS[sceneId].includes(control)
}

/** Whether the collaborators' names show anywhere in the video. They are the cursors' name tags and nothing else. */
export function showsNames(settings: Settings): boolean {
	return sceneUses(settings.sceneId, 'collaborators') && settings.showCursors
}
