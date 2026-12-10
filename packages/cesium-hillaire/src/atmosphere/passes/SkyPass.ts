/** Produces sky radiance for composition in linear color space. */
export interface SkyPass<Inputs, Target> {
  execute(inputs: Inputs, target: Target): void
}
