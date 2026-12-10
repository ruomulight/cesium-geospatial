import type { Ellipsoid, Scene } from 'cesium'

export function getSceneEllipsoid(scene: Scene): Ellipsoid | undefined {
  return scene.globe?.ellipsoid
}
