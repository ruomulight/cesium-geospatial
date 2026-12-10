/** Frame scheduling contract for backends that execute individual atmosphere passes. */
export interface AtmosphereScheduler<Frame> {
  schedule(frame: Frame): void
  invalidate(): void
}
