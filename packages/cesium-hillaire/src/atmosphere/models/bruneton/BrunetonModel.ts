import type { Scene } from 'cesium'
import type { AtmosphereModel } from '../../core/AtmospherePipeline'
import { getSceneContext } from '../../integration/CesiumSceneAdapter'
import { loadBrunetonResources, type BrunetonResources } from './BrunetonLUT'

export const brunetonModel: AtmosphereModel<Scene, BrunetonResources> = {
  id: 'bruneton',
  prepare(scene, parameters, signal) {
    return loadBrunetonResources(
      getSceneContext(scene),
      parameters.lutUrl,
      parameters.lighting.multipleScattering,
      signal
    )
  }
}
