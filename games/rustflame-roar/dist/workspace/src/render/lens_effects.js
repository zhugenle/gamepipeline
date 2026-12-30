/**
 * Knowledge Recipes `render.lens.heat` + `render.optics.flare` — lens optics on linear HDR (public stack only).
 *
 * Order inside one pass: flare (probe 4x1 + composite) -> heat refraction on the flare result.
 * The display pass then extracts bloom from the UNDISTORTED flare result and adds it back after refraction.
 * Heat never creates light and never modifies scene materials; near silhouettes are protected by a 4-point
 * depth footprint test.
 */
import * as THREE from 'three'
import { Pass } from 'postprocessing'

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const HEAT_FRAGMENT = /* glsl */ `
uniform highp sampler2D sceneHDR;
uniform highp sampler2D sceneDepth;
uniform vec2 nearFar;
uniform vec4 flow;
uniform bool airMode, aperture, showMask;
uniform vec3 eyeWorld, anchorPxZ;
uniform mat4 unprojectWorld;
uniform mat3 planeFromNdc;
uniform float pixelMetres;
varying vec2 vUv;

float depthM(ivec2 at) {
  float d = texelFetch(sceneDepth, at, 0).r;
  float n = nearFar.x, f = nearFar.y;
  return d >= 0.9999999 ? 1e5 : n * f / (f - d * (f - n));
}

float wave(vec2 p) {
  vec2 cell = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  float seed = dot(cell, vec2(41.0, 289.0));
  vec4 h = fract(sin(seed + vec4(0.0, 41.0, 289.0, 330.0)) * 4375.5);
  vec2 rows = mix(h.xz, h.yw, u.x);
  return 2.0 * mix(rows.x, rows.y, u.y) - 1.0;
}

bool clearFootprint(vec2 tap, ivec2 extent, float limit) {
  ivec2 a = ivec2(floor(tap - 0.5));
  ivec2 b = a + ivec2(1);
  if (any(lessThan(a, ivec2(0))) || any(greaterThanEqual(b, extent))) return false;
  float r0 = min(depthM(a), depthM(ivec2(b.x, a.y)));
  float r1 = min(depthM(ivec2(a.x, b.y)), depthM(b));
  return min(r0, r1) > limit;
}

void main() {
  ivec2 extent = textureSize(sceneHDR, 0);
  vec2 sizePx = vec2(extent), p = gl_FragCoord.xy;
  ivec2 indexPx = ivec2(p);
  vec4 result = texelFetch(sceneHDR, indexPx, 0);
  float z = depthM(indexPx);
  vec2 ndc = 2.0 * (p / sizePx) - 1.0;
  float m, limit;
  vec2 q;
  if (airMode) {
    vec4 farH = unprojectWorld * vec4(ndc, 1.0, 1.0);
    vec3 ray = normalize(farH.xyz / farH.w - eyeWorld);
    vec3 w = eyeWorld + ray * min(0.78 * z, 6.0);
    q = vec2(w.x + 0.57 * w.z, w.y - flow.y) / flow.z;
    float column = smoothstep(1.2, flow.w + 2.0, z);
    float horizon = 1.0 - smoothstep(0.08, 0.64, ray.y);
    float field = wave(0.82 * q + 0.38 * wave(1.7 * q));
    m = column * horizon * smoothstep(-0.9, 0.7, field);
    if (showMask) { gl_FragColor = vec4(m, 0.55 * m, 0.15 * m, 1.0); return; }
    if (m < 0.001) { gl_FragColor = result; return; }
    limit = min(0.72 * z, 4.0);
  } else {
    vec2 d = (p - anchorPxZ.xy) * pixelMetres;
    float front = anchorPxZ.z;
    float area;
    if (aperture) {
      vec3 h = planeFromNdc * vec3(ndc, 1.0);
      front = 1.0 / max(h.z, 0.00001);
      d = h.xy * front;
      area = 1.0 - smoothstep(0.45, 1.0, length(d) / flow.w);
    } else {
      float r = length(d * vec2(2.05, 1.0)) / flow.w;
      area = smoothstep(-0.08, 0.12, d.y) * (1.0 - smoothstep(0.06, 1.0, r));
    }
    ivec2 center = clamp(ivec2(anchorPxZ.xy), ivec2(0), extent - 1);
    float visible = step(anchorPxZ.z - 0.03, depthM(center));
    vec2 edge = min(p, sizePx - p);
    m = visible * smoothstep(front, front + 0.18, z) * area * step(z, 9999.0);
    m *= smoothstep(1.0, 18.0, min(edge.x, edge.y));
    if (showMask) { gl_FragColor = vec4(m, m, m, 1.0); return; }
    if (m <= 0.0 || z > 9999.0) { gl_FragColor = result; return; }
    q = (d - vec2(0.0, flow.y)) / flow.z;
    limit = front;
  }
  vec2 gains = airMode ? vec2(0.43, 0.54) : vec2(0.42, 0.55);
  vec2 drift = vec2(wave(3.2 * q) + gains.x * wave(7.1 * q + 1.0),
                    gains.y * wave(4.1 * q + 17.0));
  vec2 tap = p + drift * m * flow.x;
  if (clearFootprint(tap, extent, limit)) {
    result = textureLod(sceneHDR, tap / sizePx, 0.0);
  }
  gl_FragColor = result;
}
`

const PROBE_FRAGMENT = /* glsl */ `
uniform highp sampler2D uSource;
uniform highp sampler2D uDepth;
uniform vec2 uPixels, uClip;
uniform vec4 uDisk[4];
uniform vec3 uLens;
uniform int uCount, uTaps;
uniform float uThreshold;

void main() {
  int i = int(gl_FragCoord.x);
  if (i >= uCount) { gl_FragColor = vec4(0.0); return; }
  vec4 disk = uDisk[i];
  vec2 extent = disk.w * vec2(uPixels.y / uPixels.x, 1.0);
  float area = 0.0;
  float energy = 0.0;
  for (int j = 0; j < 32; ++j) {
    if (j >= uTaps) break;
    float angle = 2.399963 * float(j);
    float rho = sqrt((float(j) + 0.5) / float(uTaps));
    vec2 uv = disk.xy + extent * rho * vec2(cos(angle), sin(angle));
    if (any(lessThanEqual(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) continue;
    float depth = textureLod(uDepth, uv, 0.0).r;
    float z = uClip.x * uClip.y / (uClip.y - depth * (uClip.y - uClip.x));
    float q = smoothstep(-0.065, -0.012, z - disk.z);
    vec3 rgb = textureLod(uSource, uv, 0.0).rgb;
    area += q;
    energy += q * min(16.0, dot(rgb, vec3(0.2126, 0.7152, 0.0722)));
  }
  float vis = area / float(uTaps);
  float lum = energy / max(area, 1.0);
  float pen = smoothstep(0.015, 0.985, vis);
  float gate = smoothstep(0.82, 2.35, lum);
  float w = pow(pen, mix(0.52, 3.0, uLens.z)) * gate;
  float streak = smoothstep(uThreshold, uThreshold + 0.65, lum);
  gl_FragColor = vec4(w, pen * gate * streak, pen * gate, vis);
}
`

const GHOST_FRAGMENT = /* glsl */ `
uniform highp sampler2D uSource, uWeights;
uniform vec2 uPixels;
uniform vec4 uDisk[4];
uniform vec3 uLight[4], uLens;
uniform int uCount;

float spoke(vec2 d, vec2 axis, float reach) {
  float x = abs(dot(d, axis));
  float y = dot(d, vec2(-axis.y, axis.x));
  float t = y / (0.0035 + 0.058 * x);
  return exp(-x / reach - 0.5 * t * t);
}

vec3 ghost(vec2 p, vec2 h, float radius) {
  vec2 v = (p + h) / radius;
  vec2 b = 0.018 * h / radius;
  return exp(-1.7 * vec3(dot(v + b, v + b), dot(v, v), dot(v - b, v - b)));
}

vec3 profile(vec2 p, vec2 s, float scale) {
  vec2 d = (p - s) / scale;
  float rr = dot(d, d);
  float r = sqrt(rr);
  float core = 0.0;
  if (r < 0.4) {
    float aura = 1.2 / (1.0 + rr / (0.011 * 0.011))
               + 0.43 / (1.0 + rr / (0.037 * 0.037))
               + 0.042 * exp(-10.0 * r);
    float rays = 0.42 * spoke(d, vec2( 0.985, -0.174), 0.052)
               + 0.28 * spoke(d, vec2( 0.174,  0.985), 0.044)
               + 0.16 * spoke(d, vec2( 0.819,  0.574), 0.041)
               + 0.19 * spoke(d, vec2(-0.574,  0.819), 0.050);
    core = (aura + rays) * (1.0 - smoothstep(0.15, 0.4, r));
  }
  vec3 chain = vec3(0.052, 0.090, 0.078) * ghost(p,  0.43 * s, 0.053 * scale)
             + vec3(0.038, 0.024, 0.012) * ghost(p,  1.08 * s, 0.106 * scale)
             + vec3(0.018, 0.052, 0.086) * ghost(p, -0.32 * s, 0.026 * scale)
             + vec3(0.065, 0.105, 0.143) * ghost(p,  0.76 * s, 0.016 * scale);
  return vec3(core) + chain * smoothstep(0.015, 0.27, length(s));
}

void main() {
  vec4 base = texelFetch(uSource, ivec2(gl_FragCoord.xy), 0);
  vec2 p = (gl_FragCoord.xy - 0.5 * uPixels) / uPixels.y;
  vec3 total = vec3(0.0);
  for (int i = 0; i < 4; ++i) {
    if (i >= uCount) break;
    float w = texelFetch(uWeights, ivec2(i, 0), 0).r;
    if (w <= 0.0) continue;
    vec2 s = (uDisk[i].xy - 0.5) * uPixels / uPixels.y;
    total += uLight[i] * (uLens.x * w) * profile(p, s, uLens.y);
  }
  float peak = max(total.r, max(total.g, total.b));
  gl_FragColor = vec4(base.rgb + total / (1.0 + 0.46 * peak), base.a);
}
`

const smoothstep01 = (x, a, b) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Lens optics pass. Writes the flare result into the composer output buffer (needsSwap follows whether it wrote)
 * and keeps the heat-refracted image in an internal target consumed by the display pass.
 */
export class LensFxPass extends Pass {
  constructor({ camera, quality = 'high' } = {}) {
    super('LensFxPass')
    this.needsDepthTexture = true
    // postprocessing's Pass prototype declares a setter-only `mainCamera` accessor with an empty body,
    // so a plain assignment there is silently swallowed and reads back as undefined. Keep the scene
    // camera on an own field instead.
    this.viewCamera = camera
    this.quality = quality
    this.seconds = 0
    this.heat = { enabled: true, source: 'air', offset: 2.5, speed: 1.15, scale: 0.7, falloff: 4 }
    this.flare = { enabled: true, brightness: 0.64, size: 1.16, fade: 0.42, threshold: 1.6 }
    this.emitters = []
    this.anchors = {}
    this.refractedTexture = null
    this.depthTexture = null
    this.warped = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false
    })
    this.warped.texture.name = 'LensFx.HeatWarped'
    this.weights = new THREE.WebGLRenderTarget(4, 1, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false
    })
    this.weights.texture.name = 'LensFx.FlareWeights'

    this.heatUniforms = {
      sceneHDR: { value: null },
      sceneDepth: { value: null },
      nearFar: { value: new THREE.Vector2(0.1, 1000) },
      flow: { value: new THREE.Vector4() },
      airMode: { value: true },
      aperture: { value: false },
      showMask: { value: false },
      eyeWorld: { value: new THREE.Vector3() },
      anchorPxZ: { value: new THREE.Vector3() },
      unprojectWorld: { value: new THREE.Matrix4() },
      planeFromNdc: { value: new THREE.Matrix3() },
      pixelMetres: { value: 0 }
    }
    this.heatMaterial = new THREE.ShaderMaterial({
      name: 'lens::heat',
      uniforms: this.heatUniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: HEAT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })

    this.probeUniforms = {
      uSource: { value: null },
      uDepth: { value: null },
      uPixels: { value: new THREE.Vector2(1, 1) },
      uClip: { value: new THREE.Vector2(0.1, 1000) },
      uDisk: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      uLens: { value: new THREE.Vector3() },
      uCount: { value: 0 },
      uTaps: { value: quality === 'high' ? 32 : 10 },
      uThreshold: { value: 1.6 }
    }
    this.probeMaterial = new THREE.ShaderMaterial({
      name: 'lens::flare_probe',
      uniforms: this.probeUniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: PROBE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })

    this.ghostUniforms = {
      uSource: { value: null },
      uWeights: { value: this.weights.texture },
      uPixels: this.probeUniforms.uPixels,
      uDisk: this.probeUniforms.uDisk,
      uLight: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
      uLens: this.probeUniforms.uLens,
      uCount: this.probeUniforms.uCount
    }
    this.ghostMaterial = new THREE.ShaderMaterial({
      name: 'lens::flare_ghosts',
      uniforms: this.ghostUniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: GHOST_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })
    this.fullscreenMaterial = this.ghostMaterial
    this._v = new THREE.Vector3()
    this._eye = new THREE.Vector3()
    this._dir = new THREE.Vector3()
    this._vp = new THREE.Matrix4()
    this._clip = new THREE.Vector4()
  }

  configure({ heat, flare } = {}) {
    if (heat) Object.assign(this.heat, heat)
    if (flare) Object.assign(this.flare, flare)
  }

  setDepthTexture(depthTexture) {
    this.depthTexture = depthTexture
    this.probeUniforms.uDepth.value = depthTexture
    this.heatUniforms.sceneDepth.value = depthTexture
  }

  setSize(width, height) {
    this.warped.setSize(Math.max(1, width), Math.max(1, height))
    this.probeUniforms.uPixels.value.set(Math.max(1, width), Math.max(1, height))
  }

  _setupFlare(camera, colorTexture, depthTexture, renderer) {
    const u = this.probeUniforms
    const g = this.ghostUniforms
    camera.updateWorldMatrix(true, false)
    const eye = this._eye.setFromMatrixPosition(camera.matrixWorld)
    let n = 0
    for (const e of this.emitters) {
      if (n >= 4) break
      if (!e || !e.center || !(e.radius > 0)) continue
      const v = this._v.copy(e.center).applyMatrix4(camera.matrixWorldInverse)
      const z = -v.z
      if (z <= camera.near || z >= camera.far) continue
      const toEye = this._dir.subVectors(eye, e.center).normalize()
      const normal = e.omni ? toEye : e.normal
      if (!normal) continue
      const a = toEye.dot(normal)
      if (a <= 0) continue
      v.applyMatrix4(camera.projectionMatrix)
      const m = Math.max(Math.abs(v.x), Math.abs(v.y))
      if (m >= 1) continue
      const edge = 1 - smoothstep01(m, 0.86, 1)
      const facing = smoothstep01(a, 0, 0.55)
      u.uDisk.value[n].set(0.5 + 0.5 * v.x, 0.5 + 0.5 * v.y, z, (0.5 * e.radius * camera.projectionMatrix.elements[5]) / z)
      g.uLight.value[n].set(e.tint.r, e.tint.g, e.tint.b).multiplyScalar((e.gain ?? 1) * edge * facing)
      n++
    }
    u.uCount.value = n
    g.uCount.value = n
    u.uTaps.value = this.quality === 'high' ? 32 : 10
    u.uThreshold.value = this.flare.threshold
    u.uLens.value.set(this.flare.brightness, this.flare.size, this.flare.fade)
    u.uSource.value = colorTexture
    u.uDepth.value = depthTexture
    u.uClip.value.set(camera.near, camera.far)
    g.uSource.value = colorTexture
    return n
  }

  _setupHeat(camera, colorTexture, depthTexture, width, height) {
    const u = this.heatUniforms
    const cfg = this.heat
    const air = cfg.source === 'air'
    const radial = cfg.source === 'core'
    u.sceneHDR.value = colorTexture
    u.sceneDepth.value = depthTexture
    u.nearFar.value.set(camera.near, camera.far)
    u.airMode.value = air
    u.aperture.value = radial
    u.showMask.value = false
    u.flow.value.set(cfg.offset * (height / 1080), cfg.speed * this.seconds * 0.65, cfg.scale, cfg.falloff)
    if (air) {
      u.eyeWorld.value.setFromMatrixPosition(camera.matrixWorld)
      u.unprojectWorld.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
      return true
    }
    const anchor = this.anchors?.[cfg.source]
    if (!anchor || !Number.isFinite(anchor.x + anchor.y + anchor.z)) return false
    const vp = this._vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const clip = this._clip.set(anchor.x, anchor.y, anchor.z, 1).applyMatrix4(vp)
    const z = clip.w
    if (z <= camera.near || Math.max(Math.abs(clip.x), Math.abs(clip.y), Math.abs(clip.z)) >= z) return false
    u.anchorPxZ.value.set(((clip.x / z + 1) * width) / 2, ((clip.y / z + 1) * height) / 2, z)
    u.pixelMetres.value = (2 * z) / (height * camera.projectionMatrix.elements[5])
    if (radial) {
      const e = vp.elements
      const plane = u.planeFromNdc.value
      plane.set(e[0], e[4], clip.x, e[1], e[5], clip.y, e[3], e[7], clip.w)
      if (plane.determinant() === 0) return false
      plane.invert()
    }
    return true
  }

  render(renderer, inputBuffer, outputBuffer) {
    const camera = this.viewCamera
    const depth = this.depthTexture
    if (!camera || !depth) {
      this.needsSwap = false
      this.refractedTexture = null
      return
    }
    const width = inputBuffer.width
    const height = inputBuffer.height
    let wrote = false
    let source = inputBuffer

    const flareOn = this.flare.enabled && this.flare.brightness > 0 && this.emitters.length > 0 && Boolean(depth)
    if (flareOn && this._setupFlare(camera, inputBuffer.texture, depth) > 0) {
      this.fullscreenMaterial = this.probeMaterial
      this.probeMaterial.uniformsNeedUpdate = true
      renderer.setRenderTarget(this.weights)
      renderer.render(this.scene, this.camera)
      this.fullscreenMaterial = this.ghostMaterial
      this.ghostMaterial.uniformsNeedUpdate = true
      renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer)
      renderer.render(this.scene, this.camera)
      wrote = true
      source = outputBuffer
    }
    this.needsSwap = wrote

    if (this.heat.enabled && this.heat.offset > 0 && depth && this._setupHeat(camera, source.texture, depth, width, height)) {
      this.fullscreenMaterial = this.heatMaterial
      this.heatMaterial.uniformsNeedUpdate = true
      renderer.setRenderTarget(this.warped)
      renderer.render(this.scene, this.camera)
      this.refractedTexture = this.warped.texture
    } else {
      this.refractedTexture = null
    }
  }

  dispose() {
    this.warped.dispose()
    this.weights.dispose()
    this.heatMaterial.dispose()
    this.probeMaterial.dispose()
    this.ghostMaterial.dispose()
  }
}
