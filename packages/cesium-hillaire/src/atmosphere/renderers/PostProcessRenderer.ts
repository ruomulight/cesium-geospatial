import { createAtmosphereStage } from '@cesium-geospatial/core'
import { SceneMode, type Scene } from 'cesium'
import type { AtmosphereRenderer } from '../core/AtmospherePipeline'
import { assertGlobeScene, takeOverAtmosphereScene } from '../integration/CesiumSceneAdapter'
import type { BrunetonResources } from '../models/bruneton/BrunetonLUT'

export const postProcessRenderer: AtmosphereRenderer<Scene, BrunetonResources> = {
  id: 'post-process',
  validate(scene, { quality, cache, resolution }) {
    assertGlobeScene(scene)
    if (
      quality === 'adaptive' || cache.skyView || cache.aerialPerspective ||
      Object.values(resolution).some(scale => scale !== 1)
    ) {
      throw new Error('Bruneton post-process supports fixed quality at full resolution and temporal depth caching')
    }
  },

  attach(scene, { luts }, { lighting, cache, toneMapping }) {
    const restore = takeOverAtmosphereScene(scene)

    try {
      const stage = createAtmosphereStage(scene, luts, {
        sun: lighting.sun,
        moon: lighting.moon,
        higherOrderScattering: lighting.multipleScattering,
        temporalEma: cache.temporal,
        toneMapMode: toneMapping === 'agx' ? 1 : 0,
        lensFlare: false
      })
      const stopMorph = scene.morphStart.addEventListener(() => {
        stage.atmosphereStage.enabled = false
        stage.tonemapStage.enabled = false
        if (stage.depthTemporalStage) stage.depthTemporalStage.enabled = false
      })
      const finishMorph = scene.morphComplete.addEventListener(() => {
        if (scene.mode !== SceneMode.SCENE3D) return
        stage.atmosphereStage.enabled = true
        stage.tonemapStage.enabled = true
        if (stage.depthTemporalStage) stage.depthTemporalStage.enabled = stage.temporalEmaEnabled
      })
      scene.requestRender()

      return {
        destroy() {
          if (scene.isDestroyed()) return
          try {
            stopMorph()
            finishMorph()
            stage.destroy()
          } finally {
            restore()
          }
        }
      }
    } catch (error) {
      restore()
      throw error
    }
  }
}
