import type { Editor } from 'tldraw'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'

/**
 * One video style. A scene never animates anything itself: `apply` makes the
 * editor's store equal to the frame at `t`, and tldraw renders that store.
 */
export interface Scene {
  id: string
  name: string
  /** Loop position (0 – 1) that shows the finished logo. Exports and previews start here. */
  posterT: number
  /** The scene shows tldraw's logo itself, so the "made with tldraw" badge would say it twice: it is never shown. */
  showsTldraw?: boolean
  /**
   * Set the store for loop position `t` in [0, 1) of the 8 second loop.
   * Must be pure: the same `t` gives the same store whatever came before,
   * and `t = 0` equals `t → 1`, so the loop is seamless and frames can be
   * rendered in any order.
   */
  apply(editor: Editor, t: number, logo: PreparedLogo, settings: Settings): void
  /**
   * Take down what the scene put up outside the store, if it did: the stage
   * calls this before another scene, or an empty canvas, takes the editor
   * over. What is in the store needs no cleaning up, the next frame replaces it.
   */
  leave?(editor: Editor): void
}

/** Public part of a scene, for pickers. */
export type SceneInfo = Pick<Scene, 'id' | 'name' | 'posterT'>

/** A rounded box the badge stands on. */
export interface BadgeSurface {
  x: number
  y: number
  w: number
  h: number
  radius: number
}
