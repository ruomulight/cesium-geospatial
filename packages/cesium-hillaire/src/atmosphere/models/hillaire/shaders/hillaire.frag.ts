import { LOG_DEPTH_GLSL } from '@cesium-geospatial/core'
import { GROUND_RADIUS, HORIZON_DISTANCE, MIE_EXTINCTION, MIE_SCATTERING, OZONE, RAYLEIGH, TOP_RADIUS } from '../atmosphereMedium'

export const hillaireFragmentShader = `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D u_transmittance;
uniform sampler2D u_multipleScattering;
uniform bool u_useMultipleScattering;
uniform bool u_drawSun;
uniform bool u_drawMoon;
uniform vec3 u_worldToAtmosphere;
in vec2 v_textureCoordinates;

${LOG_DEPTH_GLSL}

const float GROUND = ${GROUND_RADIUS}.0;
const float TOP = ${TOP_RADIUS}.0;
const float HORIZON = ${HORIZON_DISTANCE};
const float PI = 3.14159265359;
const vec3 RAYLEIGH = vec3(${RAYLEIGH.join(', ')});
const vec3 OZONE = vec3(${OZONE.join(', ')});

vec2 sphereInterval(vec3 origin, vec3 ray, float sphereRadius) {
  float b = dot(origin, ray);
  float radius = length(origin);
  float discriminant = b * b - (radius - sphereRadius) * (radius + sphereRadius);
  if (discriminant < 0.0) return vec2(1.0, -1.0);
  float root = sqrt(discriminant);
  return vec2(-b - root, -b + root);
}

vec2 lutUv(sampler2D lut, vec2 uv) {
  vec2 size = vec2(textureSize(lut, 0));
  return (clamp(uv, 0.0, 1.0) * (size - 1.0) + 0.5) / size;
}

vec3 sunTransmittance(float radius, float cosine) {
  float rho = sqrt(max(0.0, (radius - GROUND) * (radius + GROUND)));
  if (cosine < -rho / radius) return vec3(0.0);
  float b = radius * cosine;
  float minimum = TOP - radius;
  float distance = -b + sqrt(max(0.0, b * b + minimum * (TOP + radius)));
  vec2 uv = vec2((distance - minimum) / (rho + HORIZON - minimum), rho / HORIZON);
  return texture(u_transmittance, lutUv(u_transmittance, uv)).rgb;
}

vec3 multipleScattering(float height, float sunCosine) {
  if (!u_useMultipleScattering) return vec3(0.0);
  vec2 uv = vec2(sunCosine * 0.5 + 0.5, height / (TOP - GROUND));
  vec3 encoded = texture(u_multipleScattering, lutUv(u_multipleScattering, uv)).rgb;
  return encoded * encoded;
}

void main() {
  vec4 sceneColor = texture(colorTexture, v_textureCoordinates);
  vec3 eyeDirection = normalize(reconstructViewPosition(v_textureCoordinates, 0.0));
  vec3 scaledDirection = (czm_inverseViewRotation * eyeDirection) * u_worldToAtmosphere;
  vec3 ray = normalize(scaledDirection);
  vec3 sun = normalize(czm_sunDirectionWC * u_worldToAtmosphere);
  vec3 origin = czm_viewerPositionWC * u_worldToAtmosphere;
  float cameraRadius = length(origin);
  origin *= max(cameraRadius, GROUND + 0.001) / max(1.0, cameraRadius);

  vec2 atmosphere = sphereInterval(origin, ray, TOP);
  float start = max(0.0, atmosphere.x);
  float end = atmosphere.y;
  vec2 surface = sphereInterval(origin, ray, GROUND);
  bool hitsGround = surface.x >= 0.0 && surface.y >= surface.x;
  float depth = texture(depthTexture, v_textureCoordinates).r;
  bool hasGeometry = depth < 1.0;
  if (hitsGround) end = min(end, surface.x);
  if (hasGeometry) {
    float distance = czm_reverseLogDepthDist(depth, czm_currentFrustum.x, czm_currentFrustum.y);
    end = min(end, distance * length(scaledDirection) / max(1e-5, -eyeDirection.z));
  }

  float cosine = dot(ray, sun);
  float cosineSquared = cosine * cosine;
  float phaseR = 3.0 * (1.0 + cosineSquared) / (16.0 * PI);
  const float g = 0.8;
  float phaseM = 3.0 * (1.0 - g * g) * (1.0 + cosineSquared) /
    (8.0 * PI * (2.0 + g * g) * pow(max(0.001, 1.0 + g * g - 2.0 * g * cosine), 1.5));
  vec3 transmittance = vec3(1.0);
  vec3 radiance = vec3(0.0);

  if (end > start) {
    const int samples = 24;
    float pathLength = end - start;
    bool crossesLimb = atmosphere.x > 0.0 && !hitsGround && !hasGeometry;
    float previous = start;
    for (int i = 0; i < samples; ++i) {
      float fraction = float(i + 1) / float(samples);
      float next = start + pathLength * (crossesLimb ? fraction : fraction * fraction);
      vec3 samplePosition = origin + ray * (0.5 * (previous + next));
      float radius = clamp(length(samplePosition), GROUND, TOP);
      float height = radius - GROUND;
      float sunCosine = dot(samplePosition, sun) / radius;
      vec3 rayleigh = RAYLEIGH * exp(-height / 8.0);
      float mieDensity = exp(-height / 1.2);
      float mie = ${MIE_SCATTERING} * mieDensity;
      vec3 extinction = rayleigh + ${MIE_EXTINCTION} * mieDensity +
        OZONE * max(0.0, 1.0 - abs(height - 25.0) / 15.0);
      vec3 segment = exp(-extinction * (next - previous));
      vec3 source = sunTransmittance(radius, sunCosine) * (rayleigh * phaseR + mie * phaseM) +
        multipleScattering(height, sunCosine) * (rayleigh + mie);
      radiance += transmittance * source * (1.0 - segment) / max(extinction, vec3(1e-8));
      transmittance *= segment;
      previous = next;
    }
  }

  vec3 background = pow(max(vec3(0.0), sceneColor.rgb), vec3(2.2));
  if (!hasGeometry && !hitsGround) {
    float sunEdge = max(1e-7, fwidth(cosine));
    if (u_drawSun) background += vec3(18.0 * smoothstep(0.999989 - sunEdge, 0.999989 + sunEdge, cosine));
    vec3 moon = normalize((czm_inverseViewRotation * czm_moonDirectionEC) * u_worldToAtmosphere);
    float moonCosine = dot(ray, moon);
    float moonEdge = max(1e-7, fwidth(moonCosine));
    if (u_drawMoon) {
      float phase = 0.5 - 0.5 * dot(moon, sun);
      background += vec3(0.08, 0.09, 0.11) * phase * smoothstep(0.99999 - moonEdge, 0.99999 + moonEdge, moonCosine);
    }
  }
  out_FragColor = vec4(background * transmittance + 13.0 * radiance, 1.0);
}
`
