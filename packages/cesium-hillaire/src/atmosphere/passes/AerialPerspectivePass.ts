/** Produces view-dependent scattering and transmittance for scene geometry. */
export interface AerialPerspectivePass<Inputs, Target> {
  execute(inputs: Inputs, target: Target): void
}
