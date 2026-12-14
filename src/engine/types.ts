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
   * The scene builds the logo from pieces of its real image beside drawn ones. The pen then draws in the logo's own
   * colors, whatever the color source says, so the drawn part matches the real pieces: a part in a palette color next
   * to a crop of the real logo would look broken. The real pieces are never tinted.
   */
  drawsInLogoColors?: boolean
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
export type SceneInfo = Pick<Scene, 'id' | 'name' | 'posterT' | 'drawsInLogoColors'>
