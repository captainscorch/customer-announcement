import type { Editor } from 'tldraw'
import type { PreparedLogo } from '../lib/logo'
import type { Settings } from '../lib/settings'

/** One video style: `apply` sets the store to the frame at `t`, and tldraw renders it. */
export interface Scene {
  id: string
  name: string
  /** Loop position (0 – 1) that shows the finished logo. Exports and previews start here. */
  posterT: number
  /** The scene shows tldraw's logo itself, so no badge. */
  showsTldraw?: boolean
  /** Set the store for `t` in [0, 1). Pure, and `t = 0` equals `t → 1`: seamless, renderable in any order. */
  apply(editor: Editor, t: number, logo: PreparedLogo, settings: Settings): void
  /** Take down what the scene put up outside the store before another scene takes the editor. */
  leave?(editor: Editor): void
}

/** Public part of a scene, for pickers. */
export type SceneInfo = Pick<Scene, 'id' | 'name' | 'posterT'>

