/** Combines scene color, sky radiance, and aerial perspective in linear color space. */
export interface AtmosphereCompositePass<Inputs, Target> {
  execute(inputs: Inputs, target: Target): void
}
