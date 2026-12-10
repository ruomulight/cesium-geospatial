import type { AtmosphereRenderer } from '../core/AtmospherePipeline'
import type { AtmosphereResources } from '../core/AtmosphereResources'

/** Extension contract for direct render-pass submission. Implementation pending. */
export interface NativePipelineRenderer<Target, Resources extends AtmosphereResources>
  extends AtmosphereRenderer<Target, Resources> {
  readonly id: 'native-pipeline'
}
