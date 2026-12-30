/**
 * Bespoke Zero-SDK Native Three.js Render Setup (Pure Three.js r187 · Zero Local Render SDK)
 *
 * Designed for projects choosing `sdkPolicy.render === "bespoke"` (MiniMax M4 + Skill self-developed):
 * - Zero local render SDK imports — relies exclusively on standard `three` + `three/addons/`
 * - Physically calibrated WebGLRenderer (`ACESFilmicToneMapping`, `SRGBColorSpace`, `PCFSoftShadowMap`)
 * - HalfFloat equirect HDR sky -> PMREM `scene.environment` (anti-crushed-black IBL for high-metal scenes)
 * - Standard `EffectComposer` + `RenderPass` + `UnrealBloomPass` + `OutputPass` + native grade pass (vignette + grain)
 * - Full API parity with `mountFpsLookdev` (`{ renderer, view, budget }`) so `main.js` and QA hooks work identically
 * - Pure Three.js offscreen audits: `auditGoldenShotCoverage()` (bare-floor probe) and
 *   `auditMaterialQuotas()` (visible-pixel weighted specular / metallic quota from real ORM texels)
 */

import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'

const SPECULAR_ROUGHNESS_MAX = 0.55
const METALLIC_MIN = 0.5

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
 * Generates procedural mottled surface/roughness breakup textures for wet/oil/dusty floors.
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
        0.30 * valueNoise2d(u * 8, v * 8, 8, seed + 17) +
        0.15 * valueNoise2d(u * 16, v * 16, 16, seed + 53)
      const fine = valueNoise2d(u * 32, v * 32, 32, seed + 97)

      const basin = Math.max(0.08, Math.min(0.98, fbm * 0.85 + fine * 0.15))
      // Low basin -> wet puddle -> low G-channel roughness (glossy specular reflection); high basin -> drier -> rougher
      const roughnessVal = Math.max(0.06, Math.min(0.94, 0.12 + basin * 0.78 + (fine - 0.5) * 0.16))
      const lumaMod = Math.max(0.55, Math.min(0.96, 0.65 + basin * 0.30))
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
 * Procedural dusty albedo breakup (sRGB) used to modulate the specular tint of large metal deck surfaces.
 */
export function createDustAlbedoTexture({ size = 256, seed = 42, warm = 0.05 } = {}) {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      const fbm =
        0.5 * valueNoise2d(u * 4, v * 4, 4, seed) +
        0.3 * valueNoise2d(u * 8, v * 8, 8, seed + 31) +
        0.2 * valueNoise2d(u * 16, v * 16, 16, seed + 77)
      const fine = valueNoise2d(u * 32, v * 32, 32, seed + 131)
      const luma = Math.max(0.6, Math.min(1.0, 0.72 + fbm * 0.24 + (fine - 0.5) * 0.1))
      const i = (y * size + x) * 4
      data[i] = Math.round(Math.min(1, luma * (1 + warm)) * 255)
      data[i + 1] = Math.round(luma * 255)
      data[i + 2] = Math.round(Math.max(0, luma * (1 - warm)) * 255)
      data[i + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

const DEFAULT_NATIVE_PRESET = {
  renderer: 'three-native',
  mode: 'native',
  scale: 1,
  toneMapping: 'ACESFilmic',
  exposure: 1.12,
  environmentIntensity: 1.65,
  shadows: { enabled: true, mapSize: 2048 },
  bloom: { enabled: true, strength: 0.32, radius: 0.45, threshold: 0.92 },
  fog: { enabled: true, color: '#16202b', density: 0.018 },
  atmosphere: { background: '#0f1722' },
  grade: { grain: { enabled: false, amount: 0.02 }, vignette: { enabled: false, amount: 0.3, onset: 0.22, softness: 0.79 } },
  bevel: { enabled: true, radius: 0.025, segments: 2 }
}

function mergeNativePreset(overrides) {
  const base = { ...DEFAULT_NATIVE_PRESET }
  if (!overrides || typeof overrides !== 'object') return base
  const out = { ...base, ...overrides }
  for (const key of Object.keys(base)) {
    const b = base[key]
    const o = overrides[key]
    if (b && typeof b === 'object' && !Array.isArray(b)) {
      out[key] = { ...b, ...(o && typeof o === 'object' ? o : {}) }
      for (const sub of Object.keys(b)) {
        if (b[sub] && typeof b[sub] === 'object' && o && o[sub] && typeof o[sub] === 'object') {
          out[key][sub] = { ...b[sub], ...o[sub] }
        }
      }
    }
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

const GradeShader = {
  name: 'NativeGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.024 },
    uVignette: { value: 0.34 },
    uOnset: { value: 0.22 },
    uSoftness: { value: 0.79 },
    uResolution: { value: new THREE.Vector2(1280, 720) }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uOnset;
    uniform float uSoftness;
    uniform vec2 uResolution;
    varying vec2 vUv;
    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 q = vUv - 0.5;
      float aspect = uResolution.x / max(1.0, uResolution.y);
      float d = length(vec2(q.x * min(aspect, 1.9), q.y));
      float v = smoothstep(uOnset, uOnset + uSoftness, d);
      c.rgb *= 1.0 - uVignette * v;
      float n = hash12(vUv * uResolution + fract(uTime * 7.13) * 913.7) - 0.5;
      c.rgb += vec3(n) * uGrain;
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), 1.0);
    }
  `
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
    antialias: true,
    powerPreference: 'high-performance'
  })
  renderer.setPixelRatio(pixelRatio)
  renderer.setSize(width, height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = Number(preset.exposure ?? 1.12)
  renderer.shadowMap.enabled = preset.shadows?.enabled !== false
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  if (preset.atmosphere?.background && !scene.background) {
    scene.background = new THREE.Color(preset.atmosphere.background)
  }
  if (preset.fog?.enabled !== false && !scene.fog) {
    scene.fog = new THREE.FogExp2(preset.fog?.color || '#16202b', Number(preset.fog?.density ?? 0.018))
  }

  // HalfFloat equirect HDR sky authored by the scene -> PMREM prefiltered IBL (anti-crushed-black)
  let pmremTarget = null
  if (scene.environment && scene.environment.mapping === THREE.EquirectangularReflectionMapping) {
    const pmrem = new THREE.PMREMGenerator(renderer)
    pmremTarget = pmrem.fromEquirectangular(scene.environment)
    scene.environment = pmremTarget.texture
    pmrem.dispose()
  }
  if (Number.isFinite(preset.environmentIntensity) && scene.environment) {
    scene.environmentIntensity = preset.environmentIntensity
  }

  let composer = null
  let bloomPass = null
  let gradePass = null
  try {
    composer = new EffectComposer(renderer)
    composer.setPixelRatio(pixelRatio)
    composer.setSize(width, height)
    composer.addPass(new RenderPass(scene, camera))
    if (preset.bloom?.enabled !== false) {
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(2, width), Math.max(2, height)),
        Number(preset.bloom?.strength ?? 0.32),
        Number(preset.bloom?.radius ?? 0.45),
        Number(preset.bloom?.threshold ?? 0.92)
      )
      composer.addPass(bloomPass)
    }
    composer.addPass(new OutputPass())
    const grade = preset.grade || {}
    if (grade.grain?.enabled === true || grade.vignette?.enabled === true) {
      gradePass = new ShaderPass(GradeShader)
      gradePass.uniforms.uGrain.value = grade.grain?.enabled === true ? Number(grade.grain.amount ?? 0.02) : 0
      gradePass.uniforms.uVignette.value = grade.vignette?.enabled === true ? Number(grade.vignette.amount ?? 0.3) : 0
      gradePass.uniforms.uOnset.value = Number(grade.vignette?.onset ?? 0.22)
      gradePass.uniforms.uSoftness.value = Number(grade.vignette?.softness ?? 0.79)
      gradePass.uniforms.uResolution.value.set(Math.max(2, width), Math.max(2, height))
      composer.addPass(gradePass)
    }
  } catch {
    composer = null
    bloomPass = null
    gradePass = null
  }

  let paused = false
  const frameHooks = []
  const budget = createFrameBudget(budgetTier)

  function detectBevel() {
    const presetBevelOk = preset?.bevel?.enabled === true && Number(preset?.bevel?.radius) > 0
    let beveled = 0
    let meshes = 0
    scene.traverseVisible(node => {
      if (!node.isMesh) return
      meshes++
      const geo = node.geometry
      if (geo?.type === 'RoundedBoxGeometry' && Number(geo.parameters?.radius) > 0) {
        beveled++
        return
      }
      if (geo?.type === 'ExtrudeGeometry' && geo.parameters?.bevelEnabled === true) {
        beveled++
        return
      }
      if (node.userData?.beveled === true || geo?.userData?.beveled === true) beveled++
    })
    return { bevel: presetBevelOk && beveled > 0, beveledMeshCount: beveled, visibleMeshCount: meshes }
  }

  const view = {
    mode: 'native',
    sdk: 'three-native',
    camera,
    scene,
    renderer,
    composer,
    get bloomPass() { return bloomPass },
    get gradePass() { return gradePass },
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
      if (composer) {
        composer.setPixelRatio(dpr)
        composer.setSize(w, h)
      }
      if (bloomPass) bloomPass.setSize(Math.max(2, Math.round(w * dpr)), Math.max(2, Math.round(h * dpr)))
      if (gradePass) gradePass.uniforms.uResolution.value.set(Math.max(2, w), Math.max(2, h))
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
        try { h.render(frame, () => {}) } catch {}
      }
      if (gradePass) gradePass.uniforms.uTime.value = seconds
      if (composer) composer.render()
      else renderer.render(scene, camera)
    },
    diagnostics() {
      return []
    },
    stats() {
      return { mode: 'native', scale: 1, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }
    },
    renderAudit() {
      const detected = detectBevel()
      return {
        preset: preset?.preset || 'native-bespoke',
        enabledEffects: [
          'ACESFilmicToneMapping',
          'PMREM_HDR_IBL',
          'PCFSoftShadowMap',
          ...(composer ? ['EffectComposer', 'UnrealBloomPass', 'OutputPass'] : []),
          ...(gradePass ? ['NativeGradePass'] : []),
          ...(preset?.bevel?.enabled !== false ? ['GeometryBevel'] : [])
        ],
        bevel: detected.bevel,
        beveledMeshCount: detected.beveledMeshCount,
        visibleMeshCount: detected.visibleMeshCount
      }
    },
    createBudget(opts = {}) {
      return createFrameBudget(opts.tier || budgetTier)
    },
    dispose() {
      composer?.dispose?.()
      bloomPass?.dispose?.()
      gradePass?.dispose?.()
      pmremTarget?.dispose?.()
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
    node.userData = { ...(node.userData || {}), prismContact: false, prismShadow: false }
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

function applyShotToCamera(camera, shot) {
  const pos = shot.position || shot.pos || [0, 2, 10]
  const look = shot.target || shot.lookAt || [0, 1.5, 0]
  camera.position.set(pos[0], pos[1], pos[2])
  camera.lookAt(look[0], look[1], look[2])
  if (Number.isFinite(shot.fov)) {
    camera.fov = shot.fov
    camera.updateProjectionMatrix()
  }
  camera.updateMatrixWorld(true)
}

/**
 * Pure Three.js offscreen coverage probe measuring bareFloor pixel ratio across golden shots.
 */
export function auditGoldenShotCoverage({ renderer, scene, camera, shots, width = 320, height = 180, onBeforeShot = null }) {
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
      if (!node.visible || node.userData?.prismShadow === false) {
        node.visible = false
        return
      }
      node.material = node.userData?.bareFloor === true ? bareMat : otherMat
    })

    renderer.setRenderTarget(rt)
    const total = Math.max(1, width * height)
    for (const shot of shots || []) {
      if (typeof onBeforeShot === 'function') onBeforeShot(shot)
      applyShotToCamera(camera, shot)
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

const textureSampleCache = new Map()

/**
 * Downsamples a texture to a small RGBA sample grid (G = roughness, B = metalness in glTF ORM packing).
 */
function sampleTextureChannels(texture, size = 64) {
  if (!texture || !texture.image) return null
  const cacheKey = texture.uuid
  if (textureSampleCache.has(cacheKey)) return textureSampleCache.get(cacheKey)
  const img = texture.image
  let g = null
  let b = null
  let n = 0
  if (img.data && img.width && img.height) {
    const w = img.width
    const h = img.height
    const data = img.data
    const channels = Math.max(1, Math.floor(data.length / (w * h)))
    if (channels >= 3) {
      const stepX = Math.max(1, Math.floor(w / size))
      const stepY = Math.max(1, Math.floor(h / size))
      const samples = []
      for (let y = 0; y < h; y += stepY) {
        for (let x = 0; x < w; x += stepX) {
          const i = (y * w + x) * channels
          samples.push(data[i + 1] / 255, data[i + 2] / 255)
        }
      }
      n = samples.length / 2
      g = new Float32Array(n)
      b = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        g[i] = samples[i * 2]
        b[i] = samples[i * 2 + 1]
      }
    }
  } else if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(img, 0, 0, size, size)
      const px = ctx.getImageData(0, 0, size, size).data
      n = size * size
      g = new Float32Array(n)
      b = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        g[i] = px[i * 4 + 1] / 255
        b[i] = px[i * 4 + 2] / 255
      }
    } catch {
      g = null
      b = null
    }
  }
  const out = g && b && n > 0 ? { g, b, n } : null
  textureSampleCache.set(cacheKey, out)
  return out
}

const materialClassCache = new Map()

/**
 * Classifies one material by the share of its real ORM texels that count as specular / metallic.
 */
export function classifyMaterialQuota(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return { specular: 0, metallic: 0, counted: false }
  if (materialClassCache.has(mat.uuid)) return materialClassCache.get(mat.uuid)
  const rf = Number.isFinite(mat.roughness) ? mat.roughness : 1
  const mf = Number.isFinite(mat.metalness) ? mat.metalness : 0
  const rStats = mat.roughnessMap ? sampleTextureChannels(mat.roughnessMap) : null
  const mStats = mat.metalnessMap ? sampleTextureChannels(mat.metalnessMap) : null
  let specular = rf <= SPECULAR_ROUGHNESS_MAX ? 1 : 0
  let metallic = mf >= METALLIC_MIN ? 1 : 0
  if (rStats) {
    let hits = 0
    for (let i = 0; i < rStats.n; i++) if (rStats.g[i] * rf <= SPECULAR_ROUGHNESS_MAX) hits++
    specular = hits / rStats.n
  }
  if (mStats) {
    let hits = 0
    for (let i = 0; i < mStats.n; i++) if (mStats.b[i] * mf >= METALLIC_MIN) hits++
    metallic = hits / mStats.n
  }
  const out = { specular, metallic, counted: true }
  materialClassCache.set(mat.uuid, out)
  return out
}

/**
 * Visible-pixel weighted specular / metallic material quota across the golden shots.
 * Each visible pixel is attributed to its material; a material contributes the share of its real ORM
 * texels that pass the specular (roughness <= 0.55) / metallic (metalness >= 0.5) thresholds.
 */
export function auditMaterialQuotas({ renderer, scene, camera, shots, width = 480, height = 270, onBeforeShot = null }) {
  const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true, stencilBuffer: false })
  const buf = new Uint8Array(width * height * 4)
  const idMaterials = new Map()
  const saved = []
  const prevBg = scene.background
  const prevFog = scene.fog
  const prevTarget = renderer.getRenderTarget()
  const prevTone = renderer.toneMapping
  const perShot = []
  let specSum = 0
  let metalSum = 0
  let counted = 0
  let materialCount = 0
  const seenMaterials = new Set()

  function idMaterialFor(mat) {
    const key = mat && mat.uuid ? mat.uuid : 'none'
    if (!idMaterials.has(key)) {
      const cls = classifyMaterialQuota(mat)
      idMaterials.set(key, new THREE.MeshBasicMaterial({
        color: new THREE.Color(cls.specular, cls.metallic, cls.counted ? 1 : 0),
        toneMapped: false,
        fog: false
      }))
    }
    return idMaterials.get(key)
  }

  try {
    scene.background = new THREE.Color(0x000000)
    scene.fog = null
    renderer.toneMapping = THREE.NoToneMapping
    scene.traverse(node => {
      if (!node.isMesh) return
      saved.push([node, node.material, node.visible])
      if (!node.visible || node.userData?.quotaExclude === true) {
        node.visible = false
        return
      }
      const mats = Array.isArray(node.material) ? node.material : [node.material]
      for (const m of mats) if (m && m.uuid) seenMaterials.add(m.uuid)
      node.material = Array.isArray(node.material) ? mats.map(idMaterialFor) : idMaterialFor(mats[0])
    })
    materialCount = seenMaterials.size

    renderer.setRenderTarget(rt)
    for (const shot of shots || []) {
      if (typeof onBeforeShot === 'function') onBeforeShot(shot)
      applyShotToCamera(camera, shot)
      renderer.clear()
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf)
      let s = 0
      let m = 0
      let c = 0
      for (let i = 0; i < buf.length; i += 4) {
        if (buf[i + 2] > 128) {
          s += buf[i]
          m += buf[i + 1]
          c++
        }
      }
      specSum += s
      metalSum += m
      counted += c
      perShot.push({
        id: shot.id || null,
        specularRatio: c ? Number((s / (255 * c)).toFixed(4)) : 0,
        metallicRatio: c ? Number((m / (255 * c)).toFixed(4)) : 0,
        countedPixels: c
      })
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
    for (const m of idMaterials.values()) m.dispose()
    rt.dispose()
  }

  return {
    specularRatio: counted ? Number((specSum / (255 * counted)).toFixed(4)) : 0,
    metallicRatio: counted ? Number((metalSum / (255 * counted)).toFixed(4)) : 0,
    materialCount,
    countedPixels: counted,
    method: 'visible-pixel-weighted over golden shots; per-material share of ORM texels passing roughness<=0.55 / metalness>=0.5',
    perShot
  }
}
