import type { Scene, SceneInfo } from '../types'
import { canvas } from './canvas'
import { canvasPlus } from './canvas-plus'
import { connect } from './connect'
import { connectPlus } from './connect-plus'
import { makeReal } from './make-real'
import { sketch } from './sketch'
import { together } from './together'
import { zoomOut } from './zoom-out'

/** Every video style. Add a scene here and it shows up in the app. */
const registry: Scene[] = [sketch, together, canvas, canvasPlus, makeReal, zoomOut, connect, connectPlus]

/** For pickers: id, name, poster position and color rule of every scene. */
export const scenes: SceneInfo[] = registry.map(({ id, name, posterT, drawsInLogoColors }) => ({ id, name, posterT, drawsInLogoColors }))

/** The scene for an id, or the first one if the id is unknown (for example from an older project). */
export function getScene(id: string): Scene {
  return registry.find((scene) => scene.id === id) ?? registry[0]
}
