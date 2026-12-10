import { describe, expect, it } from 'vitest'
import { buildMultipleScatteringLut, buildTransmittanceLut } from './HillaireLUT'

describe('Hillaire LUTs', () => {
  it('preserves the analytic sea-level zenith optical depth after RGBA8 decoding', () => {
    const lut = buildTransmittanceLut()
    // Integral of each exponential profile and of the triangular ozone layer (km).
    const rayleighColumn = 8 * (1 - Math.exp(-100 / 8))
    const extinction = 0.0331 * rayleighColumn + 0.00444 * 1.2 + 0.000085 * 15
    expect((lut.pixels[2] / 255) ** 2).toBeCloseTo(Math.exp(-extinction), 2)
  })

  it('leaves a zero-length ray unchanged and attenuates blue light along the horizon', () => {
    const lut = buildTransmittanceLut()
    const top = (lut.height - 1) * lut.width * 4
    const horizon = (lut.width - 1) * 4
    expect(lut.pixels.slice(top, top + 3)).toEqual(new Uint8Array([255, 255, 255]))
    expect(lut.pixels[horizon + 2]).toBeLessThan(lut.pixels[horizon])
    expect(lut.pixels[horizon]).toBeLessThan(lut.pixels[0])
  })

  it('produces stronger multiple scattering on the lit side than on the unlit side', () => {
    const lut = buildMultipleScatteringLut(buildTransmittanceLut())
    const noon = (lut.width - 1) * 4
    expect(lut.pixels[noon]).toBeGreaterThan(lut.pixels[0])
    expect(lut.pixels[noon + 2]).toBeGreaterThan(lut.pixels[2])
    expect(lut.pixels[noon + 2]).toBeLessThan(255)
  })
})
