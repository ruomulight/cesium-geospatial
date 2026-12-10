import type { AtmosphereParameters } from './AtmosphereParameters'
import type { AtmosphereResources } from './AtmosphereResources'

export interface AtmosphereModel<Target, Resources extends AtmosphereResources> {
  readonly id: string
  prepare(target: Target, parameters: AtmosphereParameters, signal: AbortSignal): Promise<Resources>
}

export interface AtmosphereRenderer<Target, Resources extends AtmosphereResources> {
  readonly id: string
  validate?(target: Target, parameters: AtmosphereParameters): void
  attach(target: Target, resources: Resources, parameters: AtmosphereParameters): AtmosphereResources
}

export interface AtmospherePipeline<Target> {
  readonly model: string
  readonly renderer: string
  start(target: Target, parameters: AtmosphereParameters, signal: AbortSignal): Promise<AtmosphereResources>
}

export function defineAtmospherePipeline<Target, Resources extends AtmosphereResources>(
  model: AtmosphereModel<Target, Resources>,
  renderer: AtmosphereRenderer<Target, Resources>
): AtmospherePipeline<Target> {
  return {
    model: model.id,
    renderer: renderer.id,
    async start(target, parameters, signal) {
      signal.throwIfAborted()
      renderer.validate?.(target, parameters)
      const resources = await model.prepare(target, parameters, signal)
      try {
        signal.throwIfAborted()
        const rendering = renderer.attach(target, resources, parameters)
        return {
          destroy() {
            try {
              rendering.destroy()
            } finally {
              resources.destroy()
            }
          }
        }
      } catch (error) {
        resources.destroy()
        throw error
      }
    }
  }
}
