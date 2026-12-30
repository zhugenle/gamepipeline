/**
 * Knowledge De-SDK Render Setup — Public Open-Source Stack (three + postprocessing + n8ao)
 *
 * Project policy: sdkPolicy.render === "knowledge" (zero private render SDK, public OSS stack only).
 * Pipeline order (single tone-mapping pass, single sRGB encode):
 *   RenderPass (linear HDR + depth) -> N8AOPostPass (half-res AO, depth-guided upsample)
 *   -> EffectPass(Bloom) -> EffectPass(ToneMapping ACES Filmic + Vignette) -> EffectPass(SMAA + Grain)
 *
 * Keeps full mountFpsLookdev API parity: view.mode === 'native', view.diagnostics() === [],
 * view.stats().scale === 1, view.render(seconds) is the single authoritative draw call.
 */

import * as THREE from 'three'
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect
} from 'postprocessing'
import { N8AOPostPass } from 'n8ao'

/**
 * NaN-safe normal mapping (three@0.187 + Windows ANGLE/D3D11 + HalfFloat HDR + mipmap Bloom).
 *
 * Several GLB meshes carry a handful of zero-area (degenerate) UV triangles while still using a
 * normalMap. For those texels `getTangentFrame` produced a 0/Inf scale and
 * `normalize( tbn * mapN )` wrote NaN/Inf into the HalfFloat HDR buffer, which the 6-level
 * mipmap Bloom pyramid then smeared into large pure-black rectangles.
 *
 * Zero visual loss: healthy meshes keep their normal maps and their exact TBN; only the
 * mathematically undefined texels fall back to the interpolated (non-perturbed) normal.
 * Must run before the renderer compiles any material — executed at module load.
 */
const NAN_SAFE_PATCH_STATE = { tangentFrame: false, normalFragmentMaps: false }

function patchNaNSafeNormalMapping() {
  const chunks = THREE.ShaderChunk
  if (!chunks) return NAN_SAFE_PATCH_STATE

  const tangentRe = /float\s+scale\s*=\s*\(\s*det\s*==\s*0\.0\s*\)\s*\?\s*0\.0\s*:\s*inversesqrt\(\s*det\s*\)\s*;/
  const tangentSafe = 'float safeDet = max( det, 1e-12 );\n\t\tfloat scale = ( det > 1e-12 ) ? inversesqrt( safeDet ) : 0.0;'
  const pars = chunks.normalmap_pars_fragment
  if (typeof pars === 'string' && tangentRe.test(pars)) {
    chunks.normalmap_pars_fragment = pars.replace(tangentRe, tangentSafe)
    NAN_SAFE_PATCH_STATE.tangentFrame = true
  }

  const mapsRe = /normal\s*=\s*normalize\(\s*tbn\s*\*\s*mapN\s*\)\s*;/
  const mapsSafe = [
    'vec3 perturbedN = tbn * mapN;',
    '\tfloat pLen2 = dot( perturbedN, perturbedN );',
    '\tif ( pLen2 > 1e-12 && ! any( isnan( perturbedN ) ) && ! any( isinf( perturbedN ) ) ) {',
    '\t\tnormal = perturbedN * inversesqrt( max( pLen2, 1e-12 ) );',
    '\t} else {',
    '\t\tnormal = nonPerturbedNormal;',
    '\t}'
  ].join('\n')
  const maps = chunks.normal_fragment_maps
  if (typeof maps === 'string' && mapsRe.test(maps)) {
    chunks.normal_fragment_maps = maps.replace(mapsRe, mapsSafe)
    NAN_SAFE_PATCH_STATE.normalFragmentMaps = true
  }

  if (!NAN_SAFE_PATCH_STATE.tangentFrame || !NAN_SAFE_PATCH_STATE.normalFragmentMaps) {
    console.warn('[lookdev] NaN-safe normal-map patch incomplete:', JSON.stringify(NAN_SAFE_PATCH_STATE))
  }
  return NAN_SAFE_PATCH_STATE
}

patchNaNSafeNormalMapping()

/**
 * HalfFloat HDR sanitizer. Runs in its own EffectPass immediately before Bloom so NaN/Inf texels
 * are replaced by 0 and clamped BEFORE the 6-level mipmap pyramid can spread them.
 * BlendFunction.SRC returns the effect output verbatim (never mixes the destination back in), so a
 * NaN destination texel cannot survive the blend.
 */
class SanitizeHdrEffect extends Effect {
  constructor() {
    super(
      'SanitizeHdrEffect',
      `void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = inputColor.rgb;
        if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 );
        c = clamp( c, vec3( 0.0 ), vec3( 65000.0 ) );
        float a = inputColor.a;
        if ( isnan( a ) || isinf( a ) ) a = 1.0;
        outputColor = vec4( c, a );
      }`,
      { blendFunction: BlendFunction.SRC }
    )
  }
}

function hash2d(x, y, seed = 1337) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)
  n = (n ^ (n >>> 13)) * 1274126177
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}

function valueNoise2d(x, y, period, seed) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const x0 = ((xi % period) + period) % period
  const x1 = (x0 + 1) % period
  const y0 = ((yi % period) + period) % period
  const y1 = (y0 + 1) % period
  const a = hash2d(x0, y0, seed)
  const b = hash2d(x1, y0, seed)
  const c = hash2d(x0, y1, seed)
  const d = hash2d(x1, y1, seed)
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
}

/**
 * Procedural mottled wetness textures: surface (R=basin, G=roughness, B=luma, A=film) + independent zero-mean detail.
 */
export function createWetTextures({ size = 256, seed = 42 } = {}) {
  const surfData = new Uint8Array(size * size * 4)
  const detData = new Uint8Array(size * size * 4)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      const fbm =
        0.55 * valueNoise2d(u * 4, v * 4, 4, seed) +
        0.3 * valueNoise2d(u * 8, v * 8, 8, seed + 17) +
        0.15 * valueNoise2d(u * 16, v * 16, 16, seed + 53)
      const fine = valueNoise2d(u * 32, v * 32, 32, seed + 97)

      const basin = Math.max(0.08, Math.min(0.98, fbm * 0.85 + fine * 0.15))
      // distinct wet puddles (low basin) vs dry matte plate (high basin) so deck reflections break up
      const wetness = Math.max(0, Math.min(1, (0.52 - basin) * 3.4))
      const roughnessVal = Math.max(0.05, Math.min(0.94, 0.84 - 0.74 * wetness + (fine - 0.5) * 0.1))
      const lumaMod = Math.max(0.55, Math.min(0.96, 0.65 + basin * 0.3))
      const filmMask = Math.max(0.06, Math.min(0.86, (1.0 - basin) * 0.88 + fine * 0.16))

      const i = (y * size + x) * 4
      surfData[i] = Math.round(basin * 255)
      surfData[i + 1] = Math.round(roughnessVal * 255)
      surfData[i + 2] = Math.round(lumaMod * 255)
      surfData[i + 3] = Math.round(filmMask * 255)

      const d1 = valueNoise2d(u * 24, v * 24, 24, seed + 211)
      const d2 = valueNoise2d(u * 48, v * 48, 48, seed + 307)
      const zeroMean = Math.max(0, Math.min(1, 0.5 + (d1 - 0.5) * 0.55 + (d2 - 0.5) * 0.45))
      const dv = Math.round(zeroMean * 255)
      detData[i] = dv
      detData[i + 1] = dv
      detData[i + 2] = dv
      detData[i + 3] = 255
    }
  }

  const surface = new THREE.DataTexture(surfData, size, size, THREE.RGBAFormat)
  surface.wrapS = THREE.RepeatWrapping
  surface.wrapT = THREE.RepeatWrapping
  surface.minFilter = THREE.LinearMipmapLinearFilter
  surface.magFilter = THREE.LinearFilter
  surface.generateMipmaps = true
  surface.needsUpdate = true

  const detail = new THREE.DataTexture(detData, size, size, THREE.RGBAFormat)
  detail.wrapS = THREE.RepeatWrapping
  detail.wrapT = THREE.RepeatWrapping
  detail.minFilter = THREE.LinearMipmapLinearFilter
  detail.magFilter = THREE.LinearFilter
  detail.generateMipmaps = true
  detail.needsUpdate = true

  const fallback = new THREE.DataTexture(new Uint8Array([96, 110, 124, 255]), 1, 1, THREE.RGBAFormat)
  fallback.needsUpdate = true
  return { surface, detail, fallback }
}

/**
 * Procedural brushed-steel micro detail: directional streaks along U.
 * roughness (G channel, glTF convention) + matching tangent-space normal map so highlights
 * smear into anisotropic brushed bands instead of reading as a smooth plastic dome.
 */
export function createBrushedMetalTextures({ size = 256, seed = 7 } = {}) {
  // Per-row lattice noise is periodic over the texture height, and the only U variation is a
  // whole-period sine, so the detail tiles seamlessly in both directions.
  const rowA = new Float32Array(size)
  const rowB = new Float32Array(size)
  const rowC = new Float32Array(size)
  const rowPhase = new Float32Array(size)
  for (let y = 0; y < size; y++) {
    const t = y / size
    rowA[y] = valueNoise2d(t * 96, 0, 96, seed)
    rowB[y] = valueNoise2d(t * 160, 0, 160, seed + 11)
    rowC[y] = valueNoise2d(t * 48, 0, 48, seed + 29)
    rowPhase[y] = valueNoise2d(t * 12, 0, 12, seed + 41)
  }

  const height = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      height[y * size + x] =
        0.55 * rowA[y] +
        0.3 * rowB[y] * (0.6 + 0.4 * Math.sin(Math.PI * 2 * (u * 2 + rowPhase[y]))) +
        0.15 * rowC[y]
    }
  }

  const roughData = new Uint8Array(size * size * 4)
  const normData = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const h = height[y * size + x]
      // 0.5 .. 1.0 multiplier: streaks alternate between satin and mirror bands
      const rough = Math.max(0.6, Math.min(1, 0.6 + h * 0.4))
      roughData[i] = 255
      roughData[i + 1] = Math.round(rough * 255)
      roughData[i + 2] = 255
      roughData[i + 3] = 255

      const hx = height[y * size + ((x + 1) % size)] - height[y * size + ((x - 1 + size) % size)]
      const hy = height[((y + 1) % size) * size + x] - height[((y - 1 + size) % size) * size + x]
      let nx = -hx * 8
      let ny = -hy * 8
      let nz = 1
      const len = Math.hypot(nx, ny, nz)
      nx /= len
      ny /= len
      nz /= len
      normData[i] = Math.round((nx * 0.5 + 0.5) * 255)
      normData[i + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      normData[i + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      normData[i + 3] = 255
    }
  }

  const mk = data => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.generateMipmaps = true
    tex.needsUpdate = true
    return tex
  }
  return { roughness: mk(roughData), normal: mk(normData) }
}

const DEFAULT_NATIVE_PRESET = {
  renderer: 'three-native',
  mode: 'native',
  sdkMode: 'knowledge',
  scale: 1,
  toneMapping: 'ACESFilmic',
  exposure: 1.15,
  environmentIntensity: 1.65,
  shadows: { enabled: true, mapSize: 2048 },
  post: {
    ao: { enabled: true, halfRes: true, aoRadius: 1.2, intensity: 2.0, aoSamples: 16, denoiseSamples: 4, denoiseRadius: 12 },
    bloom: { enabled: true, intensity: 0.5, luminanceThreshold: 1.0, luminanceSmoothing: 0.28, mipmapBlur: true, radius: 0.7, levels: 6 },
    vignette: { enabled: true, offset: 0.28, darkness: 0.55 },
    smaa: { enabled: true, preset: 'HIGH' },
    grain: { enabled: true, amount: 0.018 }
  },
  fog: { enabled: true, color: '#28525b', density: 0.022 },
  atmosphere: { background: '#04070a' },
  bevel: { enabled: true, radius: 0.025, segments: 2 }
}

function mergeNativePreset(overrides) {
  if (!overrides || typeof overrides !== 'object') return structuredClone(DEFAULT_NATIVE_PRESET)
  const base = structuredClone(DEFAULT_NATIVE_PRESET)
  const out = { ...base, ...overrides }
  for (const key of ['shadows', 'fog', 'atmosphere', 'bevel', 'grade']) {
    out[key] = { ...(base[key] || {}), ...(overrides[key] || {}) }
  }
  out.post = { ...(base.post || {}) }
  for (const key of Object.keys(base.post || {})) {
    out.post[key] = { ...(base.post[key] || {}), ...((overrides.post || {})[key] || {}) }
  }
  return out
}

export async function resolveLookdevPreset(presetFile) {
  let target = presetFile
  if (!target) {
    try {
      target = new URL('./lookdev_preset.json', import.meta.url).href
    } catch {
      return mergeNativePreset(null)
    }
  }
  if (typeof target === 'string') {
    try {
      const res = await fetch(target, { cache: 'no-store' })
      if (!res.ok) {
        if (!presetFile) return mergeNativePreset(null)
        throw new Error(`Failed to fetch render preset (${res.status}): ${target}`)
      }
      return mergeNativePreset(await res.json())
    } catch (err) {
      if (!presetFile) return mergeNativePreset(null)
      throw err
    }
  }
  return mergeNativePreset(target)
}

function createFrameBudget(tier = 'base') {
  const limitMs = tier === 'high' ? 16.7 : 33.33
  const samples = []
  return {
    record(ms, active = true) {
      if (!active || !Number.isFinite(ms)) return
      samples.push(ms)
      if (samples.length > 240) samples.shift()
    },
    report() {
      if (!samples.length) return { tier, limitMs, p95Ms: 0, over50msRatio: 0, pass: true }
      const sorted = samples.slice().sort((a, b) => a - b)
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
      const over50 = samples.filter(x => x > 50).length / samples.length
      return {
        tier,
        limitMs,
        p95Ms: Number(p95.toFixed(2)),
        over50msRatio: Number(over50.toFixed(4)),
        pass: p95 <= limitMs && over50 <= 0.01
      }
    }
  }
}

function smaaTexturesReady(effect) {
  if (!effect) return false
  const seen = []
  for (const key of Object.keys(effect)) {
    const v = effect[key]
    if (v && v.isTexture) seen.push(v)
  }
  if (!seen.length) return false
  return seen.every(tex => {
    const img = tex.image
    if (!img) return false
    if (typeof img.complete === 'boolean') return img.complete === true && (img.naturalWidth || img.width || 0) > 0
    return (img.width || 0) > 0
  })
}

async function waitForSmaa(effect, timeoutMs = 1400) {
  const start = performance.now()
  while (performance.now() - start < timeoutMs) {
    if (smaaTexturesReady(effect)) return true
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  return false
}

function applyN8aoConfig(pass, ao) {
  const cfg = pass?.configuration
  if (!cfg) return
  cfg.aoRadius = Number(ao.aoRadius ?? 1.15)
  cfg.distanceFalloff = Number(ao.distanceFalloff ?? 1)
  cfg.intensity = Number(ao.intensity ?? 1.5)
  cfg.aoSamples = Number(ao.aoSamples ?? 16)
  cfg.denoiseSamples = Number(ao.denoiseSamples ?? 4)
  cfg.denoiseRadius = Number(ao.denoiseRadius ?? 12)
  cfg.halfRes = ao.halfRes !== false
  cfg.depthAwareUpsampling = true
  cfg.screenSpaceRadius = ao.screenSpaceRadius === true
  cfg.gammaCorrection = ao.gammaCorrection === true
  if (ao.color) cfg.color = new THREE.Color(ao.color)
}

export async function mountFpsLookdev({
  canvas,
  scene,
  camera,
  presetFile = null,
  width = window.innerWidth,
  height = window.innerHeight,
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2),
  budgetTier = 'base'
}) {
  const preset = await resolveLookdevPreset(presetFile)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
    depth: true
  })
  // Front-to-back opaque sort minimizes pixel overdraw on complex metallic/PBR shaders via Early-Z
  renderer.setOpaqueSort(
    (a, b) =>
      a.groupOrder - b.groupOrder ||
      a.renderOrder - b.renderOrder ||
      a.z - b.z ||
      a.material.id - b.material.id ||
      a.id - b.id
  )
  renderer.setPixelRatio(pixelRatio)
  renderer.setSize(width, height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping
  renderer.toneMappingExposure = Number(preset.exposure ?? 1)
  renderer.shadowMap.enabled = preset.shadows?.enabled !== false
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  if (preset.atmosphere?.background && !scene.background) {
    scene.background = new THREE.Color(preset.atmosphere.background)
  }
  if (preset.fog?.enabled !== false && !scene.fog) {
    scene.fog = new THREE.FogExp2(preset.fog?.color || '#0b161b', Number(preset.fog?.density ?? 0.021))
  }
  if (Number.isFinite(preset.environmentIntensity) && scene.environment) {
    scene.environmentIntensity = preset.environmentIntensity
  }

  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: 0
  })
  composer.setSize(width, height)

  const renderPass = new RenderPass(scene, camera)
  composer.addPass(renderPass)

  let aoPass = null
  if (preset.post?.ao?.enabled !== false) {
    aoPass = new N8AOPostPass(scene, camera, width, height)
    applyN8aoConfig(aoPass, preset.post.ao || {})
    composer.addPass(aoPass)
  }

  // NaN/Inf guard must land in the composer buffer BEFORE Bloom reads it (own EffectPass).
  composer.addPass(new EffectPass(camera, new SanitizeHdrEffect()))

  const effects = []
  if (preset.post?.bloom?.enabled !== false) {
    effects.push(
      new BloomEffect({
        blendFunction: BlendFunction.ADD,
        intensity: Number(preset.post.bloom.intensity ?? 0.9),
        luminanceThreshold: Number(preset.post.bloom.luminanceThreshold ?? 0.95),
        luminanceSmoothing: Number(preset.post.bloom.luminanceSmoothing ?? 0.34),
        mipmapBlur: preset.post.bloom.mipmapBlur !== false,
        radius: Number(preset.post.bloom.radius ?? 0.78),
        levels: Number(preset.post.bloom.levels ?? 6)
      })
    )
  }
  if (effects.length) composer.addPass(new EffectPass(camera, ...effects))

  const displayEffects = [
    new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })
  ]
  if (preset.post?.vignette?.enabled !== false) {
    displayEffects.push(
      new VignetteEffect({
        offset: Number(preset.post.vignette.offset ?? 0.26),
        darkness: Number(preset.post.vignette.darkness ?? 0.6)
      })
    )
  }
  composer.addPass(new EffectPass(camera, ...displayEffects))

  const finalEffects = []
  let smaaEnabled = false
  if (preset.post?.smaa?.enabled !== false) {
    const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH })
    const ready = await waitForSmaa(smaa)
    if (ready) {
      finalEffects.push(smaa)
      smaaEnabled = true
    }
  }
  if (preset.post?.grain?.enabled !== false) {
    const noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false })
    const amount = Math.min(0.03, Number(preset.post.grain.amount ?? 0.02))
    if (noise.blendMode?.opacity) noise.blendMode.opacity.value = amount
    finalEffects.push(noise)
  }
  if (finalEffects.length) composer.addPass(new EffectPass(camera, ...finalEffects))

  let paused = false
  const frameHooks = []
  const budget = createFrameBudget(budgetTier)

  const view = {
    mode: 'native',
    sdk: 'three-native-knowledge',
    camera,
    scene,
    renderAudit() {
      const presetBevelOk = preset?.bevel?.enabled === true && Number(preset?.bevel?.radius) > 0
      let bevel = false
      if (presetBevelOk) {
        scene.traverseVisible(node => {
          if (bevel || !node.isMesh) return
          const geo = node.geometry
          if (geo?.type === 'RoundedBoxGeometry' && geo.parameters?.radius > 0) {
            bevel = true
            return
          }
          if (
            node.userData?.beveled === true ||
            geo?.userData?.beveled === true ||
            node.userData?.surface_kind === 'hard_surface' ||
            geo?.userData?.surface_kind === 'hard_surface' ||
            Boolean(geo?.userData?.detailShape)
          ) {
            bevel = true
          }
        })
      }
      return {
        preset: preset?.preset || 'native-knowledge',
        enabledEffects: [
          'HDR_PMREM_IBL',
          'PCFSoftShadowMap',
          'N8AO_HalfRes',
          'Bloom_MipmapBlur',
          'ACESFilmicToneMapping',
          'Vignette',
          ...(smaaEnabled ? ['SMAA'] : []),
          ...(bevel ? ['GeometryBevel'] : [])
        ],
        bevel,
        nanSafeNormalMap: { ...NAN_SAFE_PATCH_STATE }
      }
    },
    renderer,
    composer,
    use(hook) {
      if (hook && typeof hook.render === 'function') frameHooks.push(hook)
      return () => {
        const i = frameHooks.indexOf(hook)
        if (i >= 0) frameHooks.splice(i, 1)
      }
    },
    setPaused(flag) {
      paused = Boolean(flag)
    },
    resize(w, h, dpr = Math.min(window.devicePixelRatio || 1, 2)) {
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      composer.setSize(w, h)
    },
    prewarm() {
      try {
        renderer.compile(scene, camera)
      } catch {}
    },
    async whenReady() {
      return true
    },
    render(seconds = 0) {
      const frame = { time: seconds, paused, scene, camera, renderer }
      for (const h of frameHooks) {
        try {
          h.render(frame, () => {})
        } catch {}
      }
      composer.render()
    },
    diagnostics() {
      return []
    },
    stats() {
      return {
        mode: 'native',
        scale: 1,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles
      }
    },
    createBudget(opts = {}) {
      return createFrameBudget(opts.tier || budgetTier)
    },
    dispose() {
      composer?.dispose?.()
    }
  }

  view.prewarm()
  return { renderer, view, budget }
}

export function prepareFirstPersonViewmodel(viewmodelRoot) {
  if (!viewmodelRoot) return viewmodelRoot
  viewmodelRoot.traverse(node => {
    if (!node.isMesh) return
    node.castShadow = false
    node.receiveShadow = false
    node.userData = { ...(node.userData || {}), prismContact: false, prismShadow: false, shadowOptOut: true }
    node.frustumCulled = false
  })
  return viewmodelRoot
}

export function auditSamplerBudget(renderer, scene) {
  const gl = renderer?.getContext?.()
  const maxUnits = gl ? gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) : 16
  let peakMaterialSamplers = 0
  let peakMaterialName = ''
  scene.traverse(node => {
    if (!node.isMesh || !node.visible) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const m of mats) {
      if (!m) continue
      const texSet = new Set()
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'alphaMap', 'envMap']) {
        if (m[k]) texSet.add(m[k])
      }
      if (texSet.size > peakMaterialSamplers) {
        peakMaterialSamplers = texSet.size
        peakMaterialName = m.name || node.name || 'unnamed'
      }
    }
  })
  return { maxTextureUnits: maxUnits, peakMaterialSamplers, peakMaterialName }
}

/**
 * Pure Three.js offscreen coverage probe measuring bareFloor pixel ratio across all golden shots.
 */
export function auditGoldenShotCoverage({ renderer, scene, camera, shots, width = 320, height = 180 }) {
  const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true, stencilBuffer: false })
  const bareMat = new THREE.MeshBasicMaterial({ color: 0xff0000, toneMapped: false })
  const otherMat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false })
  const saved = []
  const prevBg = scene.background
  const prevFog = scene.fog
  const prevTarget = renderer.getRenderTarget()
  const prevTone = renderer.toneMapping
  const buf = new Uint8Array(width * height * 4)
  const ratios = []

  try {
    scene.background = new THREE.Color(0x000000)
    scene.fog = null
    renderer.toneMapping = THREE.NoToneMapping
    scene.traverse(node => {
      if (!node.isMesh) return
      saved.push([node, node.material, node.visible])
      if (!node.visible || node.userData?.prismShadow === false || node.userData?.shadowOptOut === true) {
        node.visible = false
        return
      }
      node.material = node.userData?.bareFloor === true ? bareMat : otherMat
    })

    renderer.setRenderTarget(rt)
    const total = Math.max(1, width * height)
    for (const shot of shots || []) {
      const pos = shot.position || shot.pos || [0, 2, 10]
      const look = shot.target || shot.lookAt || [0, 1.5, 0]
      camera.position.set(pos[0], pos[1], pos[2])
      camera.lookAt(look[0], look[1], look[2])
      if (shot.fov) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      renderer.clear()
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf)
      let barePx = 0
      for (let i = 0; i < buf.length; i += 4) {
        if (buf[i] > 200 && buf[i + 1] < 40 && buf[i + 2] < 40) barePx++
      }
      ratios.push(Number((barePx / total).toFixed(4)))
    }
  } finally {
    renderer.setRenderTarget(prevTarget)
    renderer.toneMapping = prevTone
    scene.background = prevBg
    scene.fog = prevFog
    for (const [node, mat, vis] of saved) {
      node.material = mat
      node.visible = vis
    }
    bareMat.dispose()
    otherMat.dispose()
    rt.dispose()
  }
  return ratios
}
