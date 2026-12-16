/**
 * The video engine: a real tldraw editor as renderer. Previews (`<ScenePreview>`), exports (`exportVideos`), posters
 * (`renderPoster`), and what the app asks about a logo (`isLostOn`, `canInk`, `logoWarnings`, `hasLiveText`).
 * To add a style, write a `Scene` (see `scenes/sketch.ts`) and register it in `scenes/index.ts`.
 */
export {
	exportVideos,
	renderPoster,
	type ExportedVideo,
	type ExportProgress,
	type PosterOptions,
	type RenderProject,
} from './export'
export { safeZone, stageLayout, type Margins } from './layout'
export { canInk, inkChanges, LOGO_INKS, type LogoInk } from './ink'
export { useUnlicensed } from './license'
export { fitNameTag } from './nametag'
export { isLightLogo, isLostOn } from './palette'
export { hasLiveText, logoWarnings, type LogoWarning } from './checks'
export {
	createLoopClock,
	ScenePreview,
	type LoopClock,
	type ScenePreviewProps,
} from './ScenePreview'
export { getScene, scenes } from './scenes'
export { hasCleanCut } from './scenes/canvas'
export { supportsElementCapture, type CaptureMode } from './stage'
export type { Scene, SceneInfo } from './types'
