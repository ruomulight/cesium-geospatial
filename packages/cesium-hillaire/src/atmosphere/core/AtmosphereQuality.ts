export type AtmosphereQuality = 'fixed' | 'adaptive'

export interface AtmosphereResolution {
  readonly sky: number
  readonly aerialPerspective: number
  readonly clouds: number
}
