import { buildTonemapFragmentShader, resolvePostHdrDatatype } from '@cesium-geospatial/core'
import { Cartesian3, PixelDatatype, PixelFormat, PostProcessStage, PostProcessStageComposite, SceneMode, Texture, type Scene } from 'cesium'
import type { AtmosphereRenderer } from '../core/AtmospherePipeline'
import { assertGlobeScene, getSceneContext, takeOverAtmosphereScene } from '../integration/CesiumSceneAdapter'
import type { AtmosphereLut } from '../models/hillaire/HillaireLUT'
import type { HillaireResources } from '../models/hillaire/HillaireModel'
import { GROUND_RADIUS } from '../models/hillaire/atmosphereMedium'
import { hillaireFragmentShader } from '../models/hillaire/shaders'

export const hillairePostProcessRenderer: AtmosphereRenderer<Scene, HillaireResources> = {
  id: 'post-process',
  validate(scene, { quality, cache, resolution }) {
    assertGlobeScene(scene)
    if (quality === 'adaptive' || cache.skyView || cache.aerialPerspective || cache.temporal ||
        Object.values(resolution).some(scale => scale !== 1)) {
      throw new Error('Hillaire post-process uses fixed quality and full-resolution ray integration')
    }
  },

  attach(scene, { luts }, { lighting, toneMapping }) {
    const context = getSceneContext(scene)
    const restore = takeOverAtmosphereScene(scene)
    const textures: Texture[] = []
    const passes: PostProcessStage[] = []
    let pipeline: PostProcessStageComposite | undefined
    let stopMorph: (() => void) | undefined
    let finishMorph: (() => void) | undefined

    function upload(lut: AtmosphereLut): Texture {
      const texture = new Texture({
        context,
        source: { width: lut.width, height: lut.height, arrayBufferView: lut.pixels },
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        flipY: false
      })
      textures.push(texture)
      return texture
    }

    function destroy() {
      try {
        if (!scene.isDestroyed()) {
          stopMorph?.()
          finishMorph?.()
          if (pipeline && !pipeline.isDestroyed()) {
            if (!scene.postProcessStages.remove(pipeline)) pipeline.destroy()
          } else if (!pipeline) {
            for (const pass of passes) pass.destroy()
          }
        }
      } finally {
        try {
          for (const texture of textures) {
            if (!texture.isDestroyed()) texture.destroy()
          }
        } finally {
          restore()
        }
      }
    }

    try {
      const transmittance = upload(luts.transmittance)
      const multipleScattering = luts.multipleScattering ? upload(luts.multipleScattering) : transmittance
      const worldToAtmosphere = Cartesian3.multiplyByScalar(scene.globe.ellipsoid.oneOverRadii, GROUND_RADIUS, new Cartesian3())
      passes.push(new PostProcessStage({
        name: 'hillaire-scattering',
        fragmentShader: hillaireFragmentShader,
        pixelDatatype: resolvePostHdrDatatype(scene),
        uniforms: {
          u_transmittance: () => transmittance,
          u_multipleScattering: () => multipleScattering,
          u_useMultipleScattering: luts.multipleScattering !== undefined,
          u_drawSun: lighting.sun,
          u_drawMoon: lighting.moon,
          u_worldToAtmosphere: worldToAtmosphere
        }
      }))
      passes.push(new PostProcessStage({
        name: 'hillaire-tonemap',
        fragmentShader: buildTonemapFragmentShader(),
        uniforms: { u_debugMode: 0, u_ditherScale: 1, u_agxExposure: 1, u_toneMapMode: toneMapping === 'agx' ? 1 : 0 }
      }))
      const composite = new PostProcessStageComposite({ name: 'hillaire-atmosphere', stages: passes })
      pipeline = composite
      scene.postProcessStages.add(composite)
      stopMorph = scene.morphStart.addEventListener(() => { composite.enabled = false })
      finishMorph = scene.morphComplete.addEventListener(() => { composite.enabled = scene.mode === SceneMode.SCENE3D })
      scene.requestRender()
      return { destroy }
    } catch (error) {
      destroy()
      throw error
    }
  }
}
