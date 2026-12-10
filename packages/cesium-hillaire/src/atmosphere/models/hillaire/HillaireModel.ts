import type { AtmosphereModel } from '../../core/AtmospherePipeline'
import type { AtmosphereResources } from '../../core/AtmosphereResources'
import { buildMultipleScatteringLut, buildTransmittanceLut, type HillaireLUT } from './HillaireLUT'

export interface HillaireResources extends AtmosphereResources {
  readonly luts: HillaireLUT
}

export const hillaireModel: AtmosphereModel<unknown, HillaireResources> = {
  id: 'hillaire',
  async prepare(_target, { lighting }, signal) {
    signal.throwIfAborted()
    const transmittance = buildTransmittanceLut()
    const multipleScattering = lighting.multipleScattering ? buildMultipleScatteringLut(transmittance) : undefined
    return { luts: { transmittance, multipleScattering }, destroy() {} }
  }
}
