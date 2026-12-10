import { SceneMode, type Scene } from 'cesium'
import { describe, expect, it, vi } from 'vitest'
import { AtmosphereSystem, defineAtmospherePipeline } from '../index'

function createScene(): Scene {
  return { isDestroyed: () => false, mode: SceneMode.SCENE3D, globe: {} } as Scene
}

describe('AtmosphereSystem', () => {
  it('leaves the native sky active when the Hillaire depth texture is unavailable', async () => {
    const scene = Object.assign(createScene(), {
      context: { webgl2: true, depthTexture: false },
      skyAtmosphere: { show: true }
    })
    const system = new AtmosphereSystem(scene, { model: 'hillaire' })
    await expect(system.ready).rejects.toThrow('depth texture')
    expect(scene.skyAtmosphere.show).toBe(true)
    system.destroy()
  })

  it('selects the requested pair and frees the scene for a new system after destroy', async () => {
    const scene = createScene()
    const release = vi.fn()
    const detach = vi.fn()
    const pipeline = defineAtmospherePipeline<Scene, { destroy(): void }>(
      { id: 'custom-model', prepare: async () => ({ destroy: release }) },
      { id: 'custom-renderer', attach: () => ({ destroy: detach }) }
    )
    const options = { model: 'custom-model', renderer: 'custom-renderer' }
    const first = new AtmosphereSystem(scene, options, [pipeline])

    await first.ready
    expect(() => new AtmosphereSystem(scene, options, [pipeline])).toThrow('already active')
    first.destroy()
    first.destroy()
    expect(detach).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledOnce()

    const second = new AtmosphereSystem(scene, options, [pipeline])
    await second.ready
    second.destroy()
  })

  it('rejects unsupported options before loading assets and releases the scene reservation', async () => {
    const scene = createScene()
    const first = new AtmosphereSystem(scene, { quality: 'adaptive' })
    await expect(first.ready).rejects.toThrow('supports fixed quality')

    const second = new AtmosphereSystem(scene, { cache: { skyView: true } })
    await expect(second.ready).rejects.toThrow('supports fixed quality')
  })
})
