import type { Scene, SceneInfo } from '../types'
import { sketch } from './sketch'

/** Every video style. Add a scene here and it shows up in the app. */
const registry: Scene[] = [sketch]

/** For pickers: id, name and poster position of every scene. */
export const scenes: SceneInfo[] = registry.map(({ id, name, posterT }) => ({ id, name, posterT }))

/** The scene for an id, or the first one if the id is unknown (for example from an older project). */
export function getScene(id: string): Scene {
  return registry.find((scene) => scene.id === id) ?? registry[0]
}
