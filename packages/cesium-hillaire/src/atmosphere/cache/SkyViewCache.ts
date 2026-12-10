/** Cache contract for a sky-view LUT. The model supplies its invalidation key. */
export interface SkyViewCache<Key, Texture> {
  get(key: Key): Texture | undefined
  store(key: Key, texture: Texture): void
  invalidate(): void
}
