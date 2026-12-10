import { describe, expect, it, vi } from 'vitest'
import { resolveAtmosphereParameters } from './AtmosphereParameters'
import { defineAtmospherePipeline } from './AtmospherePipeline'

describe('defineAtmospherePipeline', () => {
  it('attaches using the prepared model resources and releases them after the renderer', async () => {
    const events: string[] = []
    const resources = { destroy: () => { events.push('model') } }
    const attach = vi.fn(() => ({ destroy: () => { events.push('renderer') } }))
    const pipeline = defineAtmospherePipeline(
      { id: 'model', prepare: async () => resources },
      { id: 'renderer', attach }
    )
    const parameters = resolveAtmosphereParameters({})
    const rendering = await pipeline.start(null, parameters, new AbortController().signal)

    expect(attach).toHaveBeenCalledWith(null, resources, parameters)
    rendering.destroy()
    expect(events).toEqual(['renderer', 'model'])
  })

  it('releases model resources when cancelled during preparation', async () => {
    const controller = new AbortController()
    const resources = { destroy: vi.fn() }
    const attach = vi.fn()
    const pipeline = defineAtmospherePipeline(
      {
        id: 'model',
        async prepare() {
          controller.abort()
          return resources
        }
      },
      { id: 'renderer', attach }
    )

    await expect(pipeline.start(null, resolveAtmosphereParameters({}), controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(attach).not.toHaveBeenCalled()
    expect(resources.destroy).toHaveBeenCalledOnce()
  })

  it('releases model resources if the renderer fails to attach', async () => {
    const failure = new Error('Renderer failed')
    const resources = { destroy: vi.fn() }
    const pipeline = defineAtmospherePipeline(
      { id: 'model', prepare: async () => resources },
      { id: 'renderer', attach: () => { throw failure } }
    )

    await expect(pipeline.start(null, resolveAtmosphereParameters({}), new AbortController().signal))
      .rejects.toBe(failure)
    expect(resources.destroy).toHaveBeenCalledOnce()
  })
})
