/** A model or renderer handle whose owner releases its resources. */
export interface AtmosphereResources {
  destroy(): void
}
