/** History contract for separately scheduled passes. */
export interface TemporalCache<Frame> {
  readonly previous: Frame | undefined
  commit(frame: Frame): void
  invalidate(): void
}
