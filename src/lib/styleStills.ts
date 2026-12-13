import type { SceneId } from './settings'

/**
 * Every style's poster frame with the Google sample, rendered ahead by `scripts/style-stills.mjs`.
 * They are inlined as data URLs (about 60 KB together), so a card or a picker tile has its picture
 * on the first paint instead of standing grey until the engine has drawn its own frame or the
 * file has come over the network.
 */
const STILLS = import.meta.glob<string>('../assets/styles/*.webp', { query: '?inline', import: 'default', eager: true })

/** The stage with no logo on it: the canvas and tldraw's toolbar. */
export const EMPTY_STILL = STILLS['../assets/styles/empty.webp']

/** A style's still. One that has none yet shows the empty stage until the engine has drawn its frame. */
export const stillOf = (sceneId: SceneId): string | undefined => STILLS[`../assets/styles/${sceneId}.webp`] ?? EMPTY_STILL
