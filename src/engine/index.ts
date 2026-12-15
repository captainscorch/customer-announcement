/**
 * The video engine: a real tldraw editor as renderer.
 *
 * - `scenes`: the available video styles (`{ id, name, posterT }`)
 * - `<ScenePreview>`: a live preview of one scene in one format
 * - `exportVideos`: a video (MP4 or WebM) and a PNG poster per format
 * - `renderPoster`: the poster frame alone, for thumbnails
 * - `isLightLogo`, `isLostOn`: whether a logo would vanish on a canvas. The engine never changes the theme by itself
 * - `canInk`, `LOGO_INKS`: whether a logo can be shown in tldraw's black (`settings.logoInk: 'ink'`), and the option's values
 * - `logoWarnings`, `hasLiveText`: what else a logo does to a video that the settings can say before the export
 * - `fitNameTag`: a name as a cursor's tag shows it, cut at a word where it is too wide
 * - `useUnlicensed`: whether the SDK reports no valid license, so the app can show tldraw's notice live
 * - `safeZone`: the part of a format that platforms leave clear, which the stage composes by
 *
 * To add a style, write a `Scene` (see `scenes/sketch.ts`) and register it in `scenes/index.ts`.
 */
export { exportVideos, renderPoster, type ExportedVideo, type ExportProgress, type PosterOptions, type RenderProject } from './export'
export { safeZone, stageLayout, type Margins } from './layout'
export { canInk, LOGO_INKS, type LogoInk } from './ink'
export { useUnlicensed } from './license'
export { fitNameTag } from './nametag'
export { isLightLogo, isLostOn } from './palette'
export { hasLiveText, logoWarnings, type LogoWarning } from './checks'
export { createLoopClock, ScenePreview, type LoopClock, type ScenePreviewProps } from './ScenePreview'
export { getScene, scenes } from './scenes'
export { hasCleanCut } from './scenes/canvas'
export { supportsElementCapture, type CaptureMode } from './stage'
export type { Scene, SceneInfo } from './types'
