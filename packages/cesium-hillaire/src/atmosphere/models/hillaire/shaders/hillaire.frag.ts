import { LOG_DEPTH_GLSL } from '@cesium-geospatial/core'
import { GROUND_RADIUS, HORIZON_DISTANCE, MIE_EXTINCTION, MIE_SCATTERING, OZONE, RAYLEIGH, SUN_ANGULAR_RADIUS, TOP_RADIUS } from '../atmosphereMedium'

const scatteringGLSL = `
uniform sampler2D u_transmittance;
uniform sampler2D u_multipleScattering;
uniform bool u_useMultipleScattering;
const float GROUND = ${GROUND_RADIUS}.0;
const float TOP = ${TOP_RADIUS}.0;
const float HORIZON = ${HORIZON_DISTANCE};
const float PI = 3.14159265359;
const vec3 RAYLEIGH = vec3(${RAYLEIGH.join(', ')});
const vec3 OZONE = vec3(${OZONE.join(', ')});

vec2 sphereInterval(vec3 origin, vec3 ray, float sphereRadius) {
  float b = dot(origin, ray);
  float radius = length(origin);
  float impact = length(cross(origin, ray));
  float discriminant = (sphereRadius - impact) * (sphereRadius + impact);
  if (discriminant < 0.0) return vec2(1.0, -1.0);
  float root = sqrt(discriminant);
  float farRoot = -b + root;
  float nearRoot = b < 0.0 ? (radius - sphereRadius) * (radius + sphereRadius) / max(1e-8, farRoot) : -b - root;
  return vec2(nearRoot, farRoot);
}

vec2 lutUv(sampler2D lut, vec2 uv) {
  vec2 size = vec2(textureSize(lut, 0));
  return (clamp(uv, 0.0, 1.0) * (size - 1.0) + 0.5) / size;
}

// Interleaved Gradient Noise (Jimenez 2014)：纯数学、无纹理采样的屏幕空间噪声。
// 用于 LUT 亚 texel 抖动，把双线性在 texel 边界的规则条带打散成高频微噪点。
float interleavedGradientNoise(vec2 pixelCoord) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(pixelCoord, magic.xy)));
}

vec3 boundaryTransmittance(float radius, float cosine) {
  float rho = sqrt(max(0.0, (radius - GROUND) * (radius + GROUND)));
  float b = max(-rho, radius * cosine);
  float minimum = TOP - radius;
  float distance = -b + sqrt(max(0.0, b * b + minimum * (TOP + radius)));
  vec2 uv = vec2((distance - minimum) / (rho + HORIZON - minimum), rho / HORIZON);
  vec3 encoded = texture(u_transmittance, lutUv(u_transmittance, uv)).rgb;
  return encoded * encoded;
}

vec3 sunTransmittance(float radius, float cosine) {
  float horizon = -sqrt(max(0.0, (radius - GROUND) * (radius + GROUND))) / radius;
  float disk = ${SUN_ANGULAR_RADIUS} * GROUND / radius;
  float visible = smoothstep(horizon - disk, horizon + disk, cosine);
  return visible * boundaryTransmittance(radius, cosine);
}

vec3 multipleScattering(float height, float sunCosine) {
  if (!u_useMultipleScattering) return vec3(0.0);
  vec2 uv = vec2(sunCosine * 0.5 + 0.5, height / (TOP - GROUND));
  vec3 encoded = texture(u_multipleScattering, lutUv(u_multipleScattering, uv)).rgb;
  return encoded * encoded;
}


float horizonAngle(float radius) {
  float rho = sqrt(max(0.0, (radius - GROUND) * (radius + GROUND)));
  return acos(clamp(-rho / radius, -1.0, 1.0));
}

// Relative solar azimuth and a quadratic zenith mapping concentrate detail at the horizon.
vec2 viewUv(vec3 up, vec3 ray, vec3 sun, float horizon) {
  float zenith = acos(clamp(dot(up, ray), -1.0, 1.0));
  vec3 horizontalRay = ray - up * dot(up, ray);
  vec3 horizontalSun = sun - up * dot(up, sun);
  float azimuth = dot(horizontalRay, horizontalSun) / max(1e-8, length(horizontalRay) * length(horizontalSun));
  float signedZenith = zenith - horizon;
  return vec2(sqrt(clamp(0.5 - 0.5 * azimuth, 0.0, 1.0)),
    0.5 + 0.5 * sign(signedZenith) * sqrt(abs(signedZenith) / (signedZenith > 0.0 ? PI - horizon : horizon)));
}

vec3 integrate(vec3 origin, vec3 ray, vec3 sun, float start, float end, float maxSamples,
               bool outside, out vec3 transmittance) {
  float cosine = dot(ray, sun);
  float cosineSquared = cosine * cosine;
  float phaseR = 3.0 * (1.0 + cosineSquared) / (16.0 * PI);
  const float g = 0.8;
  float phaseM = 3.0 * (1.0 - g * g) * (1.0 + cosineSquared) /
    (8.0 * PI * (2.0 + g * g) * pow(max(0.001, 1.0 + g * g - 2.0 * g * cosine), 1.5));
  transmittance = vec3(1.0);
  vec3 radiance = vec3(0.0);

  if (end > start) {
    int samples = int(mix(8.0, maxSamples, clamp((end - start) / 120.0, 0.0, 1.0)));
    float pathLength = end - start;

    float previous = start;
    for (int i = 0; i < samples; ++i) {
      float fraction = float(i + 1) / float(samples);
      float next = start + pathLength * (outside ? (1.0 - (1.0 - fraction) * (1.0 - fraction)) : fraction * fraction);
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
      vec3 tau = extinction * (next - previous);
      vec3 weight = mix((1.0 - segment) / max(extinction, vec3(1e-12)),
        (next - previous) * (1.0 - 0.5 * tau), lessThan(tau, vec3(0.001)));
      radiance += transmittance * source * weight;
      transmittance *= segment;
      previous = next;
    }
  }

  return radiance;
}
`

// Pack depth planes in a vertical atlas. Each plane is filtered within its own texel centers.
export const AP_SLICES = 32
export const AP_RANGE_KM = 128

export function buildViewLutShader(volume: boolean): string {
  return `${scatteringGLSL}
uniform vec2 u_planeSize;
uniform float u_radius;
uniform float u_solarCosine;
uniform float u_maxSamples;
void main() {
  vec2 pixel = gl_FragCoord.xy - 0.5;
  float slice = floor(pixel.y / u_planeSize.y);
  vec2 uv = vec2(min(pixel.x, u_planeSize.x - 1.0), mod(pixel.y, u_planeSize.y)) / (u_planeSize - 1.0);
  float horizon = horizonAngle(u_radius);
  float y = uv.y * 2.0 - 1.0;
  float zenith = horizon + y * abs(y) * (y > 0.0 ? PI - horizon : horizon);
  float cosAzimuth = 1.0 - 2.0 * uv.x * uv.x;
  vec3 ray = vec3(sin(zenith) * cosAzimuth, sin(zenith) * sqrt(max(0.0, 1.0 - cosAzimuth * cosAzimuth)), cos(zenith));
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - u_solarCosine * u_solarCosine)), 0.0, u_solarCosine);
  vec3 origin = vec3(0.0, 0.0, u_radius);
  float end = sphereInterval(origin, ray, TOP).y;
  vec2 ground = sphereInterval(origin, ray, GROUND);
  if (ground.x >= 0.0 && ground.y >= ground.x) end = min(end, ground.x);
  ${volume ? `end = min(end, ${AP_RANGE_KM}.0 * pow(slice / ${AP_SLICES - 1}.0, 2.0));` : ''}
  vec3 throughput;
  vec3 light = integrate(origin, ray, sun, 0.0, end, u_maxSamples, false, throughput);
  // Extinction is independent of solar azimuth. One extra column per slice
  // stores RGB transmittance for every zenith angle, including at sunset.
  out_FragColor = vec4(${volume ? 'pixel.x >= u_planeSize.x ? throughput : light' : 'light'}, 1.0);
}`
}

export const hillaireFragmentShader = `${scatteringGLSL}
${LOG_DEPTH_GLSL}
uniform sampler2D colorTexture;
uniform highp sampler2D depthTexture;
uniform sampler2D u_skyView;
uniform sampler2D u_aerialView;
uniform bool u_skyReady;
uniform bool u_aerialReady;
uniform bool u_drawSun;
uniform bool u_drawMoon;
uniform vec3 u_worldToAtmosphere;
in vec2 v_textureCoordinates;

void aerialSlice(vec2 uv, float slice, out vec3 light, out vec3 throughput) {
  vec2 size = vec2(textureSize(u_aerialView, 0));
  float height = size.y / ${AP_SLICES}.0;
  // IGN 亚 texel 抖动（±0.5 texel）：把 48×40 气溶胶 LUT 的规则弧形条带
  // 打散成高频微噪点。纯数学开销，不增加任何纹理采样；硬件 LINEAR 插值不变。
  float ignX = interleavedGradientNoise(gl_FragCoord.xy);
  float ignY = interleavedGradientNoise(gl_FragCoord.xy + vec2(5.588238, 13.0));
  vec2 jitter = clamp(vec2(ignX, ignY) - 0.5, vec2(-0.5), vec2(0.5));
  vec2 pixel = clamp(uv, 0.0, 1.0) * vec2(size.x - 2.0, height - 1.0) + 0.5 + jitter;
  // 夹在 light 区 texel 中心范围内，避免抖到 throughput 列或相邻切片。
  pixel.x = clamp(pixel.x, 0.5, size.x - 1.5);
  float rowMin = slice * height + 0.5;
  float rowMax = (slice + 1.0) * height - 0.5;
  pixel.y = clamp(pixel.y + slice * height, rowMin, rowMax);
  light = texture(u_aerialView, pixel / size).rgb;
  throughput = texture(u_aerialView, vec2(size.x - 0.5, pixel.y) / size).rgb;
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
  // 全程使用相机相对/大气空间坐标（不重建 ECEF 世界坐标），避免 float32 大数
  // 精度丢失；地平线用球面交点的 surface.x 钳制，不会因深度误差掉进地下。
  float depthEnd = 1e9;
  if (hasGeometry) {
    float distance = czm_reverseLogDepthDist(depth, czm_currentFrustum.x, czm_currentFrustum.y);
    depthEnd = distance * length(scaledDirection) / max(1e-5, -eyeDirection.z);
  }
  if (hitsGround) {
    end = min(end, surface.x);
    // 裸椭球上，瓦片 LOD 会让 depthEnd 比解析球面略近/略远；只有明显更近
    // （真实地形/山体）才采用深度，避免瓦片缝被气溶胶透视放大成矩形色块。
    if (depthEnd < surface.x - max(0.05, surface.x * 0.001)) end = min(end, depthEnd);
  } else if (hasGeometry) {
    end = min(end, depthEnd);
  }
  end = max(0.0, end);

  vec3 transmittance;
  vec3 radiance;
  vec3 up = normalize(origin);
  vec2 uv = viewUv(up, ray, sun, horizonAngle(length(origin)));
  if (u_skyReady && !hitsGround && !hasGeometry) {
    // Avoid filtering across the geometric horizon, where ground occludes the sky.
    float rowCount = float(textureSize(u_skyView, 0).y);
    uv.y = min(uv.y, (floor(rowCount * 0.5) - 1.0) / (rowCount - 1.0));
    // 天空 LUT 同样做 ±0.5 texel 的 IGN 抖动，消除暗部渐变的等值线弧。
    vec2 skySize = vec2(textureSize(u_skyView, 0));
    float skyIgnX = interleavedGradientNoise(gl_FragCoord.xy + vec2(11.0, 3.0));
    float skyIgnY = interleavedGradientNoise(gl_FragCoord.xy + vec2(23.0, 7.0));
    vec2 skyJitter = (vec2(skyIgnX, skyIgnY) - 0.5) / skySize;
    vec2 skyUv = clamp(lutUv(u_skyView, uv) + skyJitter, vec2(0.5) / skySize, vec2(1.0) - vec2(0.5) / skySize);
    radiance = texture(u_skyView, skyUv).rgb;
    transmittance = boundaryTransmittance(length(origin), dot(up, ray));
  } else if (u_aerialReady && end >= 0.0 && end <= ${AP_RANGE_KM}.0 && (hasGeometry || hitsGround)) {
    float slice = sqrt(end / ${AP_RANGE_KM}.0) * ${AP_SLICES - 1}.0;
    // 距离方向 ±0.5 切片抖动；直接积分权重仍用未抖动值，避免末端闪烁。
    float sliceIgn = interleavedGradientNoise(gl_FragCoord.xy + vec2(37.0, 17.0)) - 0.5;
    float sliceDithered = clamp(slice + sliceIgn, 0.0, ${AP_SLICES - 1}.0);
    vec3 light0, light1, trans0, trans1;
    aerialSlice(uv, floor(sliceDithered), light0, trans0);
    aerialSlice(uv, ceil(sliceDithered), light1, trans1);
    radiance = mix(light0, light1, fract(sliceDithered));
    transmittance = mix(trans0, trans1, fract(sliceDithered));
    // Match the direct path continuously across the last two depth planes.
    float directWeight = smoothstep(${AP_SLICES - 3}.0, ${AP_SLICES - 1}.0, slice);
    if (directWeight > 0.0) {
      vec3 directTrans;
      vec3 directLight = integrate(origin, ray, sun, start, end, 40.0, false, directTrans);
      radiance = mix(radiance, directLight, directWeight);
      transmittance = mix(transmittance, directTrans, directWeight);
    }
  } else {
    radiance = integrate(origin, ray, sun, start, end, 40.0, atmosphere.x > 0.0, transmittance);
  }

  float cosine = dot(ray, sun);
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
