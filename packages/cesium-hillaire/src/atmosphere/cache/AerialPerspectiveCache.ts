/** The key identifies the camera state and target dimensions used by the LUT. */
export interface AerialPerspectiveCache<Key, Texture> {
  get(key: Key): Texture | undefined
  store(key: Key, texture: Texture): void
  invalidate(): void
}
