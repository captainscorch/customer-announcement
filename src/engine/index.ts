/**
 * The video engine: a real tldraw editor as renderer.
 *
 * - `scenes`: the available video styles (`{ id, name, posterT }`)
 * - `<ScenePreview>`: a live preview of one scene in one format
 * - `exportVideos`: a video (MP4 or WebM) and a PNG poster per format
 * - `renderPoster`: the poster frame alone, for thumbnails
 * - `legibleTheme`: the theme a logo is rendered in, which is not the chosen one if the logo would vanish on it
 * - `safeZone`: the part of a format that platforms leave clear, which the stage composes by
 *
 * To add a style, write a `Scene` (see `scenes/sketch.ts`) and register it in `scenes/index.ts`.
 */
export { exportVideos, renderPoster, type ExportedVideo, type ExportProgress, type PosterOptions, type RenderProject } from './export'
export { safeZone, type Margins } from './layout'
export { legibleTheme } from './palette'
export { ScenePreview, type ScenePreviewProps } from './ScenePreview'
export { getScene, scenes } from './scenes'
export { supportsElementCapture, type CaptureMode } from './stage'
export type { Scene, SceneInfo } from './types'
