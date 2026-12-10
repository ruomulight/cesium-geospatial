import { SceneMode, type CesiumWidget, type Context, type Scene, type Viewer } from 'cesium'

export type AtmosphereTarget = Viewer | CesiumWidget | Scene

export function resolveScene(target: AtmosphereTarget): Scene {
  if (target.isDestroyed()) throw new Error('Atmosphere target is destroyed')
  return 'scene' in target ? target.scene : target
}

export function getSceneContext(scene: Scene): Context {
  if (scene.isDestroyed()) throw new Error('Atmosphere scene is destroyed')
  return (scene as Scene & { context: Context }).context
}

export function assertGlobeScene(scene: Scene): void {
  if (scene.isDestroyed() || scene.mode !== SceneMode.SCENE3D || !scene.globe) {
    throw new Error('The atmosphere post-process renderer requires a live 3D scene with a globe')
  }
}

export function takeOverAtmosphereScene(scene: Scene): () => void {
  assertGlobeScene(scene)
  const { globe, skyAtmosphere, skyBox, sun, moon, fog } = scene
  const depthTestAgainstTerrain = globe.depthTestAgainstTerrain
  const showGroundAtmosphere = globe.showGroundAtmosphere
  const fogEnabled = fog.enabled
  const logDepth = scene.logarithmicDepthBuffer
  const hdr = scene.highDynamicRange
  const skyObjects = [skyAtmosphere, skyBox, sun, moon].filter(object => object != null)
  const visibility = skyObjects.map(object => object.show)

  function restore() {
    if (scene.isDestroyed()) return
    globe.depthTestAgainstTerrain = depthTestAgainstTerrain
    globe.showGroundAtmosphere = showGroundAtmosphere
    skyObjects.forEach((object, index) => { object.show = visibility[index] })
    fog.enabled = fogEnabled
    scene.logarithmicDepthBuffer = logDepth
    scene.highDynamicRange = hdr
    scene.requestRender()
  }

  try {
    scene.logarithmicDepthBuffer = true
    if (!scene.logarithmicDepthBuffer) throw new Error('Logarithmic depth is unavailable')
    scene.highDynamicRange = false
    globe.depthTestAgainstTerrain = true
    globe.showGroundAtmosphere = false
    for (const object of skyObjects) object.show = false
    fog.enabled = false
    return restore
  } catch (error) {
    restore()
    throw error
  }
}
