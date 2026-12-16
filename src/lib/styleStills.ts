import type { SceneId } from './settings'

/** Each style's poster with the Google sample (`scripts/style-stills.mjs`), inlined (about 60 KB) for the first paint. */
const STILLS = import.meta.glob<string>('../assets/styles/*.webp', {
	query: '?inline',
	import: 'default',
	eager: true,
})

/** The stage with no logo on it: the canvas and tldraw's toolbar. */
export const EMPTY_STILL = STILLS['../assets/styles/empty.webp']

/** A style's still. One that has none yet shows the empty stage until the engine has drawn its frame. */
export const stillOf = (sceneId: SceneId): string | undefined =>
	STILLS[`../assets/styles/${sceneId}.webp`] ?? EMPTY_STILL
