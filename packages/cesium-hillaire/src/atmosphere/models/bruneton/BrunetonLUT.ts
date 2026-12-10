import { loadAtmosphereLUTs, type AtmosphereLUTs } from '@cesium-geospatial/core'
import type { Context } from 'cesium'
import type { AtmosphereResources } from '../../core/AtmosphereResources'

export interface BrunetonResources extends AtmosphereResources {
  readonly luts: AtmosphereLUTs
}

export async function loadBrunetonResources(
  context: Context,
  url: string,
  higherOrderScattering: boolean,
  signal: AbortSignal
): Promise<BrunetonResources> {
  const luts = await loadAtmosphereLUTs(context, url, { higherOrderScattering, signal })
  return {
    luts,
    destroy() {
      for (const texture of Object.values(luts)) {
        if (texture && !texture.isDestroyed()) texture.destroy()
      }
    }
  }
}
