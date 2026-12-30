/**
 * Knowledge Recipes `render.grade.bloom` + `render.grade.exposure` + `render.grade.grade` + `render.pattern.public_postprocessing_stack`.
 *
 * ONE fused display draw per view:
 *   repair invalid RGB -> exposure -> + 5-level bloom pyramid (linear) -> ONE ACES Filmic map -> grade -> vignette
 * followed by SMAA (display-linear) and a final encode pass (sRGB OETF + film grain on the encoded colour).
 * No ToneMappingEffect, no OutputPass, no second sRGB conversion.
 */
import * as THREE from 'three'
import { Pass } from 'postprocessing'

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const BLOOM_LEVELS = 5
const BLOOM_TIGHT = [0.62, 0.25, 0.1, 0.03, 0.0]
const BLOOM_WIDE = [0.04, 0.08, 0.16, 0.28, 0.44]

const BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uStep;
uniform bool uExtract;
uniform float uGain;
uniform float uThreshold;
varying vec2 vUv;

bool validLight(vec3 v) {
  uvec3 exponent = floatBitsToUint(v) & uvec3(0x7f800000u);
  return all(notEqual(exponent, uvec3(0x7f800000u)));
}

vec3 fetch(vec2 uv) {
  vec3 c = texture2D(tSrc, uv).rgb;
  if (!validLight(c)) return vec3(0.0);
  c = clamp(c, vec3(0.0), vec3(65000.0));
  if (uExtract) {
    c = clamp(c * uGain, 0.0, 65000.0);
    float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c *= smoothstep(uThreshold, uThreshold + 0.36, y);
  }
  return c;
}

void main() {
  vec3 c = fetch(vUv) * 0.227027;
  c += (fetch(vUv + uStep * 1.384615) + fetch(vUv - uStep * 1.384615)) * 0.316216;
  c += (fetch(vUv + uStep * 3.230769) + fetch(vUv - uStep * 3.230769)) * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}
`

const DISPLAY_FRAGMENT = /* glsl */ `
uniform sampler2D tBase;
uniform sampler2D tBloom0;
uniform sampler2D tBloom1;
uniform sampler2D tBloom2;
uniform sampler2D tBloom3;
uniform sampler2D tBloom4;
uniform float uBloomWeights[5];
uniform float uGain;
uniform float uBloomStrength;
uniform bool uGradeOn;
uniform vec3 uGrading;
uniform vec3 uVignette;
uniform vec2 uSize;
varying vec2 vUv;

bool validLight(vec3 v) {
  uvec3 exponent = floatBitsToUint(v) & uvec3(0x7f800000u);
  return all(notEqual(exponent, uvec3(0x7f800000u)));
}

vec4 sampleHDR(sampler2D tex, ivec2 p) {
  vec4 src = texelFetch(tex, p, 0);
  if (validLight(src.rgb)) return src;
  const ivec2 crossTap[4] = ivec2[4](ivec2(-1, 0), ivec2(1, 0), ivec2(0, -1), ivec2(0, 1));
  ivec2 hi = textureSize(tex, 0) - ivec2(1);
  vec3 total = vec3(0.0);
  float count = 0.0;
  for (int i = 0; i < 4; ++i) {
    ivec2 q = clamp(p + crossTap[i], ivec2(0), hi);
    vec3 v = texelFetch(tex, q, 0).rgb;
    if (validLight(v)) { total += v; count += 1.0; }
  }
  return vec4(total / max(count, 1.0), 1.0);
}

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  color *= 1.0 / 0.6;
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 applyGrade(vec3 mapped, vec3 controls) {
  vec3 balanced = mapped * exp2(vec3(0.65, 0.04, -0.74) * controls.x);
  float y = dot(balanced, vec3(0.2126, 0.7152, 0.0722));
  float d = max(y, 1e-6);
  float level = 0.18 * pow(d / 0.18, controls.y);
  vec3 relative = (balanced - vec3(y)) / d;
  return clamp(level * (vec3(1.0) + controls.z * relative), 0.0, 1.0);
}

vec3 safeBloom(vec3 v) {
  return validLight(v) ? min(v, vec3(65000.0)) : vec3(0.0);
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec3 base = max(sampleHDR(tBase, px).rgb, vec3(0.0));
  vec3 bloom = uBloomWeights[0] * safeBloom(texture2D(tBloom0, vUv).rgb)
             + uBloomWeights[1] * safeBloom(texture2D(tBloom1, vUv).rgb)
             + uBloomWeights[2] * safeBloom(texture2D(tBloom2, vUv).rgb)
             + uBloomWeights[3] * safeBloom(texture2D(tBloom3, vUv).rgb)
             + uBloomWeights[4] * safeBloom(texture2D(tBloom4, vUv).rgb);
  vec3 hdr = base * uGain + bloom * uBloomStrength;
  if (!validLight(hdr)) hdr = base * uGain;
  vec3 mapped = acesFilmic(hdr);
  vec3 graded = uGradeOn ? applyGrade(mapped, uGrading) : mapped;
  vec2 q = (vUv * 2.0 - 1.0) * uSize;
  float r = length(q) / length(uSize);
  float transmit = 1.0 - uVignette.x * smoothstep(uVignette.y, uVignette.y + max(0.001, uVignette.z), r);
  vec3 outRgb = graded * transmit;
  if (!validLight(outRgb)) outRgb = vec3(0.0);
  gl_FragColor = vec4(outRgb, 1.0);
}
`

const ENCODE_FRAGMENT = /* glsl */ `
uniform sampler2D tColor;
uniform float uGrain;
uniform float uSeed;
varying vec2 vUv;

vec3 oetf(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 c = texture2D(tColor, vUv).rgb;
  uvec3 nanExp = floatBitsToUint(c) & uvec3(0x7f800000u);
  if (any(equal(nanExp, uvec3(0x7f800000u)))) c = vec3(0.0);
  c = clamp(c, 0.0, 1.0);
  vec3 e = oetf(c);
  float l = dot(e, vec3(0.2126, 0.7152, 0.0722));
  float n = hash(gl_FragCoord.xy + vec2(mod(uSeed, 289.0), mod(uSeed * 1.7, 289.0))) - 0.5;
  e += n * uGrain * (0.25 + 3.0 * l * (1.0 - l));
  gl_FragColor = vec4(e, 1.0);
}
`

function makeTarget() {
  const target = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false
  })
  target.texture.generateMipmaps = false
  return target
}

/**
 * Fused display pass. Bloom is extracted from the undistorted lens result (`inputBuffer`) and added back on top of
 * the heat-refracted base, then exposure + a single ACES map + grade + vignette.
 */
export class DisplayPass extends Pass {
  constructor({ lensPass = null } = {}) {
    super('DisplayPass')
    this.lensPass = lensPass
    this.config = {
      ev: -0.45,
      baseGain: 1,
      bloom: { enabled: true, strength: 0.34, radius: 0.76, threshold: 1.23 },
      grade: { enabled: true, warmth: 0.26, contrast: 1.12, saturation: 1.04 },
      vignette: { enabled: true, amount: 0.36, onset: 0.22, softness: 0.79 }
    }
    this.levels = []
    for (let i = 0; i < BLOOM_LEVELS; i++) this.levels.push({ tmp: makeTarget(), out: makeTarget() })
    this.blurUniforms = {
      tSrc: { value: null },
      uStep: { value: new THREE.Vector2() },
      uExtract: { value: false },
      uGain: { value: 1 },
      uThreshold: { value: 1.23 }
    }
    this.blurMaterial = new THREE.ShaderMaterial({
      name: 'display::bloom_blur',
      uniforms: this.blurUniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })
    this.displayUniforms = {
      tBase: { value: null },
      tBloom0: { value: this.levels[0].out.texture },
      tBloom1: { value: this.levels[1].out.texture },
      tBloom2: { value: this.levels[2].out.texture },
      tBloom3: { value: this.levels[3].out.texture },
      tBloom4: { value: this.levels[4].out.texture },
      uBloomWeights: { value: [0.2, 0.2, 0.2, 0.2, 0.2] },
      uGain: { value: 1 },
      uBloomStrength: { value: 0.34 },
      uGradeOn: { value: true },
      uGrading: { value: new THREE.Vector3(0.26, 1.12, 1.04) },
      uVignette: { value: new THREE.Vector3(0.36, 0.22, 0.79) },
      uSize: { value: new THREE.Vector2(1, 1) }
    }
    this.displayMaterial = new THREE.ShaderMaterial({
      name: 'display::fused_map',
      uniforms: this.displayUniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: DISPLAY_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })
    this.fullscreenMaterial = this.displayMaterial
    this.applyConfig()
  }

  configure(cfg = {}) {
    if (cfg.ev !== undefined) this.config.ev = cfg.ev
    if (cfg.baseGain !== undefined) this.config.baseGain = cfg.baseGain
    if (cfg.bloom) Object.assign(this.config.bloom, cfg.bloom)
    if (cfg.grade) Object.assign(this.config.grade, cfg.grade)
    if (cfg.vignette) Object.assign(this.config.vignette, cfg.vignette)
    this.applyConfig()
  }

  applyConfig() {
    const c = this.config
    const u = this.displayUniforms
    u.uGain.value = c.baseGain * Math.pow(2, c.ev)
    u.uBloomStrength.value = c.bloom.enabled === false ? 0 : c.bloom.strength
    u.uGradeOn.value = c.grade.enabled !== false
    u.uGrading.value.set(c.grade.warmth, c.grade.contrast, c.grade.saturation)
    u.uVignette.value.set(c.vignette.enabled === false ? 0 : c.vignette.amount, c.vignette.onset, c.vignette.softness)
    const radius = Math.max(0, Math.min(1, c.bloom.radius))
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      u.uBloomWeights.value[i] = BLOOM_TIGHT[i] + (BLOOM_WIDE[i] - BLOOM_TIGHT[i]) * radius
    }
    this.blurUniforms.uGain.value = u.uGain.value
    this.blurUniforms.uThreshold.value = c.bloom.threshold
  }

  setSize(width, height) {
    let w = Math.max(1, Math.ceil(width / 2))
    let h = Math.max(1, Math.ceil(height / 2))
    for (const level of this.levels) {
      level.tmp.setSize(w, h)
      level.out.setSize(w, h)
      w = Math.max(1, Math.ceil(w / 2))
      h = Math.max(1, Math.ceil(h / 2))
    }
    this.displayUniforms.uSize.value.set(Math.max(1, width), Math.max(1, height))
  }

  _blur(renderer, source, target, extract) {
    const u = this.blurUniforms
    u.tSrc.value = source.texture
    u.uStep.value.set(1 / Math.max(1, source.width), 1 / Math.max(1, source.height))
    u.uExtract.value = extract
    this.fullscreenMaterial = this.blurMaterial
    this.blurMaterial.uniformsNeedUpdate = true
    renderer.setRenderTarget(target)
    renderer.render(this.scene, this.camera)
  }

  render(renderer, inputBuffer, outputBuffer) {
    const bloomOn = this.config.bloom.enabled !== false && this.config.bloom.strength > 0
    if (bloomOn) {
      let source = inputBuffer
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        const level = this.levels[i]
        this._blur(renderer, source, level.tmp, i === 0)
        this._blur(renderer, level.tmp, level.out, false)
        source = level.out
      }
    }
    const refracted = this.lensPass?.refractedTexture || null
    const u = this.displayUniforms
    u.tBase.value = refracted || inputBuffer.texture
    this.fullscreenMaterial = this.displayMaterial
    this.displayMaterial.uniformsNeedUpdate = true
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer)
    renderer.render(this.scene, this.camera)
  }

  dispose() {
    for (const level of this.levels) {
      level.tmp.dispose()
      level.out.dispose()
    }
    this.blurMaterial.dispose()
    this.displayMaterial.dispose()
  }
}

/** Final pass: one sRGB OETF per canvas pixel + film grain on the encoded colour (amount <= 0.03). */
export class EncodePass extends Pass {
  constructor({ grain = 0.022, seed = 151, speed = 12 } = {}) {
    super('EncodePass')
    this.grain = Math.max(0, Math.min(0.03, grain))
    this.seed = seed
    this.speed = speed
    this.seconds = 0
    this.uniforms = {
      tColor: { value: null },
      uGrain: { value: this.grain },
      uSeed: { value: seed }
    }
    this.material = new THREE.ShaderMaterial({
      name: 'display::encode_grain',
      uniforms: this.uniforms,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: ENCODE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })
    this.fullscreenMaterial = this.material
  }

  render(renderer, inputBuffer, outputBuffer) {
    this.uniforms.tColor.value = inputBuffer.texture
    this.uniforms.uGrain.value = this.grain
    this.uniforms.uSeed.value = this.seed + Math.floor((this.seconds || 0) * this.speed)
    this.material.uniformsNeedUpdate = true
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer)
    renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.material.dispose()
  }
}
