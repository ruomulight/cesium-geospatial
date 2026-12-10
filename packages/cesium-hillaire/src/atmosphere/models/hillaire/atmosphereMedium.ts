// Distances are in kilometers and the coefficients are per kilometer.
export const GROUND_RADIUS = 6360
export const SUN_ANGULAR_RADIUS = 0.004675
export const TOP_RADIUS = 6460
export const RAYLEIGH = [0.005802, 0.013558, 0.0331] as const
export const OZONE = [0.00065, 0.001881, 0.000085] as const
export const MIE_SCATTERING = 0.003996
export const MIE_EXTINCTION = 0.00444
export const HORIZON_DISTANCE = Math.sqrt(TOP_RADIUS ** 2 - GROUND_RADIUS ** 2)

export function distanceToTop(radius: number, cosine: number): number {
  const b = radius * cosine
  return -b + Math.sqrt(Math.max(0, b * b + (TOP_RADIUS - radius) * (TOP_RADIUS + radius)))
}

export function density(height: number): [number, number, number] {
  return [Math.exp(-height / 8), Math.exp(-height / 1.2), Math.max(0, 1 - Math.abs(height - 25) / 15)]
}
