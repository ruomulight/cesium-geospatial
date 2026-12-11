import { Material, type Globe } from 'cesium'

export function attachHillaireGlobeLighting(globe: Globe): (() => void) | undefined {
  if (globe.enableLighting || globe.material) return

  const material = new Material({
    translucent: false,
    fabric: {
      source: `
czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    material.diffuse = vec3(0.0);
    material.alpha = 0.0;
    if (czm_sceneMode == czm_sceneMode3D) {
        vec3 positionWC = czm_viewerPositionWC - czm_inverseViewRotation * materialInput.positionToEyeEC;
        vec3 normal = normalize(positionWC * czm_ellipsoidInverseRadii * czm_ellipsoidInverseRadii);
        float incidence = dot(normal, czm_sunDirectionWC);
        float direct = smoothstep(-0.06, 0.50, incidence);
        // The globe buffer is display-encoded before the Hillaire scattering pass.
        // Keep a small night-side floor and leave the lit side at full brightness.
        material.alpha = 1.0 - mix(0.13, 1.0, direct);
    }
    return material;
}
`
    }
  })
  globe.material = material

  return () => {
    if (!globe.isDestroyed() && globe.material === material) globe.material = undefined
    material.destroy()
  }
}
