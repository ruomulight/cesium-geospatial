import { FullscreenPass } from '@cesium-geospatial/core'
import {
  BoundingRectangle, Cartesian2, Cartesian3, Framebuffer, JulianDate, Matrix3, PixelDatatype, PixelFormat,
  RenderState, Sampler, SceneMode, Simon1994PlanetaryPositions, Texture, TextureMagnificationFilter,
  TextureMinificationFilter, Transforms, type Context, type Scene
} from 'cesium'
import type { AtmosphereParameters } from '../core/AtmosphereParameters'
import { GROUND_RADIUS, TOP_RADIUS } from '../models/hillaire/atmosphereMedium'
import { AP_SLICES, buildViewLutShader } from '../models/hillaire/shaders/hillaire.frag'

type Uniforms = Record<string, () => unknown>

// Both tables use planet-relative zenith and solar azimuth. A camera rotation or
// viewport resize only changes sampling coordinates; no cached texel changes.
export function createHillaireViewCache(scene: Scene, context: Context, parameters: AtmosphereParameters,
  worldScale: Cartesian3, media: Uniforms, datatype: PixelDatatype, fallbackTexture: Texture) {
  const targets: ReturnType<typeof createTarget>[] = []
  let radius = GROUND_RADIUS
  let solarAngle = 0
  let maxSamples = 40
  let lastRadius = NaN
  let lastAngle = NaN
  let nextTarget = 0
  let removeUpdate: (() => void) | undefined
  const gl = (context as Context & { _gl: WebGL2RenderingContext })._gl
  const timer = parameters.quality === 'adaptive' ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null
  let pending: WebGLQuery | null = null

  // 显式 LINEAR：LUT 采样依赖硬件双线性插值（零额外采样成本）。
  const lutSampler = new Sampler({
    minificationFilter: TextureMinificationFilter.LINEAR,
    magnificationFilter: TextureMagnificationFilter.LINEAR
  })

  function createTarget(volume: boolean, width: number, planeHeight: number) {
    const textureWidth = volume ? width + 1 : width
    const height = planeHeight * (volume ? AP_SLICES : 1)
    const texture = new Texture({
      context, width: textureWidth, height, pixelFormat: PixelFormat.RGBA, pixelDatatype: datatype,
      sampler: lutSampler
    })
    let framebuffer: Framebuffer | undefined
    try {
      framebuffer = new Framebuffer({ context, colorTextures: [texture], destroyAttachments: false })
      const size = new Cartesian2(width, planeHeight)
      const pass = new FullscreenPass(context, {
        framebuffer,
        renderState: RenderState.fromCache({ viewport: new BoundingRectangle(0, 0, textureWidth, height) }),
        fragmentShaderSource: buildViewLutShader(volume),
        uniformMap: { ...media, u_planeSize: () => size, u_radius: () => radius,
          u_solarCosine: () => Math.cos(solarAngle), u_maxSamples: () => maxSamples }
      })
      return { texture, framebuffer, pass, radius: NaN, angle: NaN, dirty: true, weight: 0 }
    } catch (error) {
      framebuffer?.destroy()
      texture.destroy()
      throw error
    }
  }

  function destroy() {
    removeUpdate?.()
    if (pending) gl.deleteQuery(pending)
    pending = null
    for (const target of targets.splice(0)) {
      const program = target.pass.command?.shaderProgram as { destroy(): void } | undefined
      program?.destroy()
      target.pass.destroy()
      target.framebuffer.destroy()
      target.texture.destroy()
    }
  }

  try {
    const add = (volume: boolean, w: number, h: number, scale: number) => {
      const target = createTarget(volume, Math.max(8, Math.round(w * scale)), Math.max(8, Math.round(h * scale)))
      targets.push(target)
      return target
    }
    const hdr = datatype !== PixelDatatype.UNSIGNED_BYTE
    const sky = hdr && parameters.cache.skyView ? add(false, 192, 108, parameters.resolution.sky) : undefined
    const aerial = hdr && parameters.cache.aerialPerspective ? add(true, 48, 40, parameters.resolution.aerialPerspective) : undefined
    const up = new Cartesian3()
    const sun = new Cartesian3()
    const rotation = new Matrix3()
    let solarTime: JulianDate | undefined
    let disabled = false
    if (targets.length) removeUpdate = scene.preRender.addEventListener((_scene: Scene, time) => {
      if (disabled || scene.mode !== SceneMode.SCENE3D) return
      Cartesian3.multiplyComponents(scene.camera.positionWC, worldScale, up)
      radius = Math.max(GROUND_RADIUS + 0.001, Cartesian3.magnitude(up))
      if (radius >= TOP_RADIUS) {
        for (const target of targets) target.weight = 0
        lastRadius = NaN
        return
      }
      Cartesian3.normalize(up, up)
      if (!JulianDate.equals(time, solarTime)) {
        Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(time, sun)
        Transforms.computeIcrfToCentralBodyFixedMatrix(time, rotation)
        Matrix3.multiplyByVector(rotation, sun, sun)
        Cartesian3.multiplyComponents(sun, worldScale, sun)
        Cartesian3.normalize(sun, sun)
        solarTime = JulianDate.clone(time, solarTime)
      }
      solarAngle = Math.acos(Math.min(1, Math.max(-1, Cartesian3.dot(up, sun))))
      const radiusTolerance = 0.003 + 0.001 * (radius - GROUND_RADIUS)
      const relativeChange = (r: number, a: number) => Math.max(
        Math.abs(radius - r) / radiusTolerance, Math.abs(solarAngle - a) / 0.0003)
      // One bake per frame. When the view moves farther than both tables can
      // track, keep the direct path active until consecutive views agree again.
      const motion = Number.isFinite(lastRadius) ? relativeChange(lastRadius, lastAngle) : 0
      lastRadius = radius
      lastAngle = solarAngle
      const confidence = (change: number) => Math.min(1, Math.max(0, (4 - change) / 3))
      const motionWeight = confidence(motion)
      for (const target of targets) target.dirty = !(relativeChange(target.radius, target.angle) <= 1)

      if (timer && pending) {
        if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
          gl.deleteQuery(pending)
          pending = null
        } else if (gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) {
          const ms = gl.getQueryParameter(pending, gl.QUERY_RESULT) / 1e6
          if (ms > 2.5) maxSamples = Math.max(16, maxSamples - 4)
          if (ms < 0.8) maxSamples = Math.min(48, maxSamples + 2)
          gl.deleteQuery(pending)
          pending = null
        }
      }
      // Bake at most one dirty table per frame. Direct integration covers the waiting table.
      for (let i = 0; i < targets.length; i++) {
        const index = (nextTarget + i) % targets.length
        const target = targets[index]
        if (!target.dirty || motionWeight === 0) continue
        const query = timer && !pending && !gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) ? gl.createQuery() : null
        if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
        try {
          target.pass.execute(context)
        } catch (error) {
          disabled = true
          for (const item of targets) item.weight = 0
          console.warn('[hillaire] View LUT bake failed; using direct integration', error)
          return
        } finally {
          if (query) {
            gl.endQuery(timer.TIME_ELAPSED_EXT)
            pending = query
          }
        }
        target.radius = radius
        target.angle = solarAngle
        target.dirty = false
        nextTarget = (index + 1) % targets.length
        break
      }
      let needsFrame = false
      for (const target of targets) {
        const freshness = Number.isFinite(target.radius) ? confidence(relativeChange(target.radius, target.angle)) : 0
        // Blend back after a teleport, first bake, or re-entry. Fade to the
        // orbital marcher over the final kilometre below the atmosphere top.
        const available = Math.min(freshness, motionWeight, TOP_RADIUS - radius)
        target.weight = Math.min(available, target.weight + 0.25)
        needsFrame ||= target.dirty || target.weight < available || motionWeight < 1
      }
      if (needsFrame) scene.requestRender()
    })
    return { destroy, uniforms: {
      u_skyWeight: () => sky?.weight ?? 0, u_skyView: () => sky?.texture ?? fallbackTexture,
      u_aerialWeight: () => aerial?.weight ?? 0, u_aerialView: () => aerial?.texture ?? fallbackTexture
    } }
  } catch (error) {
    destroy()
    throw error
  }
}
