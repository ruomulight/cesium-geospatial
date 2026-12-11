import type { AtmosphereQuality, AtmosphereResolution } from './AtmosphereQuality'

export interface AtmosphereOptions {
  model?: string
  renderer?: string
  quality?: AtmosphereQuality
  cache?: {
    skyView?: boolean
    aerialPerspective?: boolean
    temporal?: boolean
  }
  resolution?: Partial<AtmosphereResolution>
  lighting?: {
    /** Shade the Cesium globe with the Hillaire sun direction when it has no existing lighting or material. */
    ground?: boolean
    sun?: boolean
    moon?: boolean
    multipleScattering?: boolean
  }
  toneMapping?: 'agx' | 'aces'
  /** Directory containing the precomputed Bruneton LUTs. */
  lutUrl?: string
}

export interface AtmosphereParameters {
  readonly model: string
  readonly renderer: string
  readonly quality: AtmosphereQuality
  readonly cache: Readonly<Required<NonNullable<AtmosphereOptions['cache']>>>
  readonly resolution: AtmosphereResolution
  readonly lighting: Readonly<Required<NonNullable<AtmosphereOptions['lighting']>>>
  readonly toneMapping: NonNullable<AtmosphereOptions['toneMapping']>
  readonly lutUrl: string
}

export function resolveAtmosphereParameters(options: AtmosphereOptions): AtmosphereParameters {
  const resolution = Object.freeze({
    sky: options.resolution?.sky ?? 1,
    aerialPerspective: options.resolution?.aerialPerspective ?? 1,
    clouds: options.resolution?.clouds ?? 1
  })

  for (const [name, scale] of Object.entries(resolution)) {
    if (!Number.isFinite(scale) || scale <= 0 || scale > 1) {
      throw new RangeError(`Atmosphere resolution.${name} must be greater than 0 and at most 1`)
    }
  }

  return Object.freeze({
    model: options.model ?? 'bruneton',
    renderer: options.renderer ?? 'post-process',
    quality: options.quality ?? 'fixed',
    cache: Object.freeze({
      skyView: options.cache?.skyView ?? options.model === 'hillaire',
      aerialPerspective: options.cache?.aerialPerspective ?? options.model === 'hillaire',
      temporal: options.cache?.temporal ?? options.model !== 'hillaire'
    }),
    resolution,
    lighting: Object.freeze({
      ground: options.lighting?.ground ?? options.model === 'hillaire',
      sun: options.lighting?.sun ?? true,
      moon: options.lighting?.moon ?? true,
      multipleScattering: options.lighting?.multipleScattering ?? true
    }),
    toneMapping: options.toneMapping ?? 'agx',
    lutUrl: options.lutUrl ?? './cesium-geospatial-assets/luts'
  })
}
