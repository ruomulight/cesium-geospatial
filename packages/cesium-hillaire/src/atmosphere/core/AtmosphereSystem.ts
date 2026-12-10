import type { Scene } from 'cesium'
import { resolveScene, type AtmosphereTarget } from '../integration/CesiumSceneAdapter'
import { brunetonModel } from '../models/bruneton/BrunetonModel'
import { hillaireModel, type HillaireResources } from '../models/hillaire/HillaireModel'
import { hillairePostProcessRenderer } from '../renderers/HillairePostProcessRenderer'
import { postProcessRenderer } from '../renderers/PostProcessRenderer'
import { resolveAtmosphereParameters, type AtmosphereOptions } from './AtmosphereParameters'
import { defineAtmospherePipeline, type AtmospherePipeline } from './AtmospherePipeline'
import type { AtmosphereResources } from './AtmosphereResources'

const builtInPipelines = [
  defineAtmospherePipeline(brunetonModel, postProcessRenderer),
  defineAtmospherePipeline<Scene, HillaireResources>(hillaireModel, hillairePostProcessRenderer)
]
const activeScenes = new WeakSet<Scene>()

export class AtmosphereSystem {
  readonly parameters
  /** Resolves when the model resources have loaded and the renderer is attached. */
  readonly ready: Promise<void>
  private readonly controller = new AbortController()
  private rendering?: AtmosphereResources

  constructor(
    target: AtmosphereTarget,
    options: AtmosphereOptions = {},
    pipelines: readonly AtmospherePipeline<Scene>[] = []
  ) {
    this.parameters = resolveAtmosphereParameters(options)
    const { model, renderer } = this.parameters
    const pipeline = [...pipelines, ...builtInPipelines].find(entry => entry.model === model && entry.renderer === renderer)
    if (!pipeline) throw new Error(`Unsupported atmosphere pipeline: ${model} / ${renderer}`)

    const scene = resolveScene(target)
    if (activeScenes.has(scene)) throw new Error('An AtmosphereSystem is already active for this scene')
    activeScenes.add(scene)
    this.ready = this.start(scene, pipeline)
  }

  private async start(scene: Scene, pipeline: AtmospherePipeline<Scene>): Promise<void> {
    try {
      const signal = this.controller.signal
      const rendering = await pipeline.start(scene, this.parameters, signal)
      if (signal.aborted || scene.isDestroyed()) {
        rendering.destroy()
        signal.throwIfAborted()
        throw new Error('Atmosphere scene was destroyed during initialization')
      }
      this.rendering = {
        destroy() {
          try {
            rendering.destroy()
          } finally {
            activeScenes.delete(scene)
          }
        }
      }
    } catch (error) {
      activeScenes.delete(scene)
      throw error
    }
  }

  /** Call before destroying the Cesium target. Pending initialization rejects with AbortError. */
  destroy(): void {
    if (this.controller.signal.aborted) return
    this.controller.abort()
    const rendering = this.rendering
    this.rendering = undefined
    rendering?.destroy()
  }
}
