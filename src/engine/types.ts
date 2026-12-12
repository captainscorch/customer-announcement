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
  /** Show tldraw's people menu while the scene has collaborators on the canvas. Off by default. */
  peopleMenu?: boolean
  /**
   * Set the store for loop position `t` in [0, 1) of the 8 second loop.
   * Must be pure: the same `t` gives the same store whatever came before,
   * and `t = 0` equals `t → 1`, so the loop is seamless and frames can be
   * rendered in any order.
   */
  apply(editor: Editor, t: number, logo: PreparedLogo, settings: Settings): void
}

/** Public part of a scene, for pickers. */
export type SceneInfo = Pick<Scene, 'id' | 'name' | 'posterT'>
