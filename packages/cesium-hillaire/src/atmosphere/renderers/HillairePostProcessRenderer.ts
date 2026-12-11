import { buildTonemapFragmentShader, resolvePostHdrDatatype } from '@cesium-geospatial/core'
import { Cartesian3, PixelDatatype, PixelFormat, PostProcessStage, PostProcessStageComposite, SceneMode, Texture, type Scene } from 'cesium'
import type { AtmosphereRenderer } from '../core/AtmospherePipeline'
import { assertGlobeScene, getSceneContext, takeOverAtmosphereScene } from '../integration/CesiumSceneAdapter'
import { attachHillaireGlobeLighting } from '../integration/HillaireGlobeLighting'
import type { AtmosphereLut } from '../models/hillaire/HillaireLUT'
import type { HillaireResources } from '../models/hillaire/HillaireModel'
import { GROUND_RADIUS } from '../models/hillaire/atmosphereMedium'
import { hillaireFragmentShader } from '../models/hillaire/shaders'
import { createHillaireViewCache } from '../cache/HillaireViewCache'

export const hillairePostProcessRenderer: AtmosphereRenderer<Scene, HillaireResources> = {
  id: 'post-process',
  validate(scene, { cache, resolution }) {
    assertGlobeScene(scene)
    const caps = getSceneContext(scene) as { webgl2: boolean; depthTexture: boolean }
    if (!caps.webgl2 || !caps.depthTexture) throw new Error('Hillaire requires WebGL 2 and a depth texture')
    if (cache.temporal || resolution.clouds !== 1) {
      throw new Error('Temporal accumulation and cloud rendering are unavailable in the Hillaire atmosphere pass')
    }
  },

  attach(scene, { luts }, parameters) {
    const { lighting, toneMapping } = parameters
    const context = getSceneContext(scene)
    const restore = takeOverAtmosphereScene(scene)
    const textures: Texture[] = []
    const passes: PostProcessStage[] = []
    let pipeline: PostProcessStageComposite | undefined
    let stopMorph: (() => void) | undefined
    let finishMorph: (() => void) | undefined
    let viewCache: ReturnType<typeof createHillaireViewCache> | undefined
    let detachGlobeLighting: (() => void) | undefined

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
          viewCache?.destroy()
          for (const texture of textures) {
            if (!texture.isDestroyed()) texture.destroy()
          }
        } finally {
          try {
            detachGlobeLighting?.()
          } finally {
            restore()
          }
        }
      }
    }

    try {
      if (lighting.ground) detachGlobeLighting = attachHillaireGlobeLighting(scene.globe)
      const transmittance = upload(luts.transmittance)
      const multipleScattering = luts.multipleScattering ? upload(luts.multipleScattering) : transmittance
      const worldToAtmosphere = Cartesian3.multiplyByScalar(scene.globe.ellipsoid.oneOverRadii, GROUND_RADIUS, new Cartesian3())
      const media = {
        u_transmittance: () => transmittance, u_multipleScattering: () => multipleScattering,
        u_useMultipleScattering: () => luts.multipleScattering !== undefined
      }
      const datatype = resolvePostHdrDatatype(scene)
      viewCache = createHillaireViewCache(scene, context, parameters, worldToAtmosphere, media, datatype, transmittance)
      passes.push(new PostProcessStage({
        name: 'hillaire-scattering',
        fragmentShader: hillaireFragmentShader,
        pixelDatatype: datatype,
        uniforms: {
          ...media,
          ...viewCache.uniforms,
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
