/**
 * S04 · Prism Lookdev 5.3.0 Mode C Render Setup (Action-FPS runtime core)
 *
 * Hard rules enforced here:
 * - Mode C ONLY: full Render Core B foundation + all 23 mandatory Lookdev effects (incl. F06 bevel)
 * - foundation: true (full B profile), quality: 'high', depth: true, scale === 1
 * - comparisonOnly is forbidden, and view.diagnostics() must stay empty
 * - exactly ONE view.render(seconds) per frame; never renderer.render(...), never per-frame view.update()
 *
 * Battle-tested engineering utilities:
 * - `resolveLookdevPreset()`: parsed preset object OR JSON URL
 * - `createWetTextures()`: authored puddles + drainage rings + plate seams (non-uniform film mask,
 *   never a flat 255 mirror floor) and an independent 256x256 zero-mean tileable `detail` texture
 * - `auditGoldenShotCoverage()`: Render Core CoverageProbe bare-floor ratios for the 8 golden shots
 * - `auditSamplerUsage()`: lossless texture-unit accounting against MAX_TEXTURE_IMAGE_UNITS
 */

import * as THREE from 'three'
import {
  createCoverageProbe,
  createLookdev,
  getBasePreset,
  readLookdevPreset,
  validateLookdevBindings
} from '@prism/lookdev'

/**
 * Lookdev effect codes (lookdev-catalog.json) keyed by preset `parameterPath` — used for the live audit.
 * NOTE: the catalogue `group` for G01/G02/C05 is `camera`, but their preset parameter path is `lens.*`
 * (readLookdevPreset() returns `lens`), so the audit must key on `lens.*`.
 */
export const EFFECT_CODES = {
  'climate.dome': 'A01',
  'climate.sun': 'A02',
  'climate.moon': 'A03',
  'climate.stars': 'A04',
  'weather.rain': 'B01',
  'weather.wet': 'B02',
  'weather.ripple': 'B03',
  'weather.snow': 'B04',
  'weather.snowpack': 'B05',
  'weather.sand': 'B06',
  'grade.fog': 'C01',
  'medium.shaft': 'C02',
  'medium.motes': 'C03',
  'medium.mist': 'C04',
  'lens.heat': 'C05',
  'climate.sky': 'D01',
  'climate.shade': 'D02',
  'climate.overcast': 'D03',
  'climate.wind': 'D04',
  'grade.lighting': 'E01',
  'grade.contact': 'E02',
  'grade.rim': 'E03',
  'optics.spill': 'E04',
  'screen.ao': 'E05',
  'detail.grain': 'F01',
  'detail.wear': 'F02',
  'detail.caustic': 'F03',
  'detail.deposit': 'F04',
  'screen.ssr': 'F05',
  'detail.bevel': 'F06',
  'lens.dof': 'G01',
  'lens.adapt': 'G02',
  'optics.flare': 'G03',
  'optics.streak': 'G04',
  'optics.dirt': 'G05',
  'grade.exposure': 'H01',
  'grade.grade': 'H02',
  'grade.bloom': 'H03',
  'grade.vignette': 'H04',
  'grade.grain': 'H05'
}

/** Returns the enabled effect codes of a resolved preset (sorted, catalogue order). */
export function listEnabledEffects(preset) {
  const effects = preset?.effects || preset || {}
  const out = []
  for (const [path, code] of Object.entries(EFFECT_CODES)) {
    const [group, key] = path.split('.')
    const entry = effects?.[group]?.[key] ?? (group === 'lens' ? effects?.camera?.[key] : undefined)
    if (entry?.enabled === true) out.push(code)
  }
  return out.sort()
}

function hashAt(ix, iy, seed) {
  let h2 = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041)
  h2 = Math.imul(h2 ^ (h2 >>> 13), 1274126177)
  return ((h2 ^ (h2 >>> 16)) >>> 0) / 4294967296
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Wet-surface masks for Lookdev B02.
 *
 * `surface` (R = basin elevation, G = water retention, B = exposed metal, A = wettable film) resolves
 * into three clearly separated bands instead of one uniform film:
 *   (a) organic puddles  R 0.04-0.26 / G 0.85-1.0 / A 0.85-1.0 / B 0.62-0.76  -> mirror pool
 *   (b) damp halo        R 0.56-0.72 / G 0.35-0.60 / A 0.28-0.50 / B 0.76-0.88 -> soft sheen
 *   (c) dry brass/grate  R 0.78-0.98 / G 0.05-0.20 / A 0.04-0.16 / B 0.90-1.0  -> pool = 0
 * The Alpha channel is therefore NEVER a flat 255 (that would turn the deck into a mirror board).
 * `detail` is an independent, seamlessly tiling, zero-mean 256x256 micro-noise texture; it never
 * aliases `surface`.
 */
export function createWetTextures(bounds, puddles = [], shelterTest = () => false) {
  const size = 256
  const [x0, z0, x1, z1] = bounds
  const w = x1 - x0
  const h = z1 - z0
  const centerX = (x0 + x1) * 0.5
  const centerZ = (z0 + z1) * 0.5
  const rand = mulberry32(20261220)
  const smooth = (v, a, b) => THREE.MathUtils.smoothstep(v, a, b)
  const vnoise = (x, y, seed) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const fx = x - ix
    const fy = y - iy
    const ux = fx * fx * (3 - 2 * fx)
    const uy = fy * fy * (3 - 2 * fy)
    const a = hashAt(ix, iy, seed)
    const b = hashAt(ix + 1, iy, seed)
    const c = hashAt(ix, iy + 1, seed)
    const d = hashAt(ix + 1, iy + 1, seed)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
  }
  const fbm = (x, y, seed, octaves = 4) => {
    let amp = 0.5
    let sum = 0
    let norm = 0
    for (let i = 0; i < octaves; i++) {
      sum += amp * vnoise(x, y, seed + i * 17)
      norm += amp
      x *= 2.03
      y *= 2.03
      amp *= 0.5
    }
    return sum / norm
  }
  const DRY = { r: 0.88, g: 0.12, a: 0.1, b: 0.95 }
  const DAMP = { r: 0.64, g: 0.48, a: 0.39, b: 0.82 }
  const POOL = { r: 0.15, g: 0.93, a: 0.93, b: 0.69 }

  const surface = new THREE.DataTexture(new Uint8Array(size * size * 4), size, size)
  const data = surface.image.data
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const wx = x0 + ((px + 0.5) / size) * w
      const wz = z0 + ((py + 0.5) / size) * h
      const rr = Math.hypot(wx - centerX, wz - centerZ)

      // (a) authored puddles with a noise-warped, non-circular shoreline
      const warp = (fbm(wx * 0.16, wz * 0.16, 11, 3) - 0.5) * 2
      let pool = 0
      let halo = 0
      for (const puddle of puddles) {
        const edge = puddle.radius_m
        const d = Math.hypot(wx - puddle.center[0], wz - puddle.center[1]) + warp * edge * 0.26
        pool = Math.max(pool, 1 - smooth(d, edge * 0.6, edge * 0.94))
        halo = Math.max(halo, 1 - smooth(d, edge * 0.94, edge * 1.55))
      }
      // organic satellite pools wherever the medium-frequency field peaks
      const organic = fbm(wx * 0.33 + 31.7, wz * 0.33 - 12.3, 29, 4)
      pool = Math.max(pool, smooth(organic, 0.66, 0.73) * 0.92)
      halo = Math.max(halo, smooth(organic, 0.56, 0.66))

      // (b) drainage ring grooves between the raised dais rings + 8 m plate seams
      const ringGroove = Math.max(
        1 - smooth(Math.abs(rr - 6.55), 0.16, 0.42),
        1 - smooth(Math.abs(rr - 12.9), 0.16, 0.42),
        1 - smooth(Math.abs(rr - 17.8), 0.16, 0.42)
      )
      const seamX = Math.abs(wx - Math.round(wx / 8) * 8)
      const seamZ = Math.abs(wz - Math.round(wz / 8) * 8)
      const seam = 1 - smooth(Math.min(seamX, seamZ), 0.05, 0.24)
      const dampField = smooth(fbm(wx * 0.07 + 5.1, wz * 0.07 + 9.4, 43, 4), 0.36, 0.62)

      // (c) raised brushed-brass dais rings and the inlaid cardinal walkways stay dry
      const raised = Math.max(
        1 - smooth(Math.abs(rr - 5.3), 0.32, 0.5),
        1 - smooth(Math.abs(rr - 7.8), 0.32, 0.5),
        1 - smooth(Math.abs(rr - 10.85), 0.2, 0.34),
        1 - smooth(Math.abs(rr - 15.05), 0.2, 0.34),
        1 - smooth(Math.abs(rr - 20.5), 0.22, 0.36)
      )
      const walkway = (Math.abs(wx - centerX) < 1.5 || Math.abs(wz - centerZ) < 1.5) && rr > 12.2 && rr < 24 ? 1 : 0

      let t2 = pool
      let t1 = Math.max(dampField * 0.9, ringGroove * 0.95, seam * 0.85, halo)
      if (shelterTest(wx, wz)) {
        t1 *= 0.12
        t2 = 0
      }
      if (t2 < 0.02) t1 *= 1 - Math.max(raised, walkway) * 0.9

      const j = (rand() - 0.5) * 2
      const o = (py * size + px) * 4
      const mix2 = (k, jitter) => {
        const v = THREE.MathUtils.lerp(THREE.MathUtils.lerp(DRY[k], DAMP[k], t1), POOL[k], t2) + j * jitter
        return THREE.MathUtils.clamp(Math.round(v * 255), 0, 255)
      }
      data[o] = mix2('r', 0.05)
      data[o + 1] = mix2('g', 0.04)
      data[o + 2] = mix2('b', 0.03)
      data[o + 3] = mix2('a', 0.03)
    }
  }
  surface.wrapS = surface.wrapT = THREE.ClampToEdgeWrapping
  surface.magFilter = surface.minFilter = THREE.LinearFilter
  surface.needsUpdate = true

  // Independent 256x256 seamless zero-mean micro-noise for wetNoiseAt() (pore roughness + mirror wobble).
  const dsize = 256
  const detail = new THREE.DataTexture(new Uint8Array(dsize * dsize * 4), dsize, dsize)
  const ddata = detail.image.data
  const tileNoise = (px, py, cell, seed) => {
    const n = dsize / cell
    const fx = px / cell
    const fy = py / cell
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const tx = fx - ix
    const ty = fy - iy
    const ux = tx * tx * (3 - 2 * tx)
    const uy = ty * ty * (3 - 2 * ty)
    const at = (i, k) => hashAt(((i % n) + n) % n, ((k % n) + n) % n, seed)
    const a = at(ix, iy)
    const b = at(ix + 1, iy)
    const c = at(ix, iy + 1)
    const d = at(ix + 1, iy + 1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
  }
  const acc = new Float32Array(dsize * dsize * 2)
  let sumR = 0
  let sumG = 0
  for (let py = 0; py < dsize; py++) {
    for (let px = 0; px < dsize; px++) {
      const i = py * dsize + px
      const grainR = rand() - 0.5
      const grainG = rand() - 0.5
      const r = (tileNoise(px, py, 32, 71) - 0.5) * 0.34 + (tileNoise(px, py, 8, 83) - 0.5) * 0.3 + (tileNoise(px, py, 2, 97) - 0.5) * 0.26 + grainR * 0.34
      const g = (tileNoise(px, py, 32, 131) - 0.5) * 0.34 + (tileNoise(px, py, 8, 149) - 0.5) * 0.3 + (tileNoise(px, py, 2, 163) - 0.5) * 0.26 + grainG * 0.34
      acc[i * 2] = r
      acc[i * 2 + 1] = g
      sumR += r
      sumG += g
    }
  }
  const meanR = sumR / (dsize * dsize)
  const meanG = sumG / (dsize * dsize)
  for (let i = 0; i < dsize * dsize; i++) {
    const o = i * 4
    ddata[o] = THREE.MathUtils.clamp(Math.round((0.5 + (acc[i * 2] - meanR)) * 255), 0, 255)
    ddata[o + 1] = THREE.MathUtils.clamp(Math.round((0.5 + (acc[i * 2 + 1] - meanG)) * 255), 0, 255)
    ddata[o + 2] = 128
    ddata[o + 3] = 255
  }
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping
  detail.magFilter = THREE.LinearFilter
  detail.minFilter = THREE.LinearMipmapLinearFilter
  detail.generateMipmaps = true
  detail.needsUpdate = true

  const fallback = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4)
  for (let i = 0; i < 16; i++) {
    fallback.image.data[i * 4] = 96
    fallback.image.data[i * 4 + 1] = 110
    fallback.image.data[i * 4 + 2] = 124
    fallback.image.data[i * 4 + 3] = 255
  }
  fallback.wrapS = fallback.wrapT = THREE.RepeatWrapping
  fallback.magFilter = fallback.minFilter = THREE.LinearFilter
  fallback.needsUpdate = true

  return { surface, detail, fallback }
}

export async function resolveLookdevPreset(presetFile) {
  if (!presetFile) {
    const base = getBasePreset()
    if (base?.grade?.grain) base.grade.grain.amount = Math.min(base.grade.grain.amount ?? 0.02, 0.02)
    return base
  }
  if (typeof presetFile === 'string') {
    const res = await fetch(presetFile, { cache: 'no-store' })
    if (!res.ok) throw new Error(`Failed to fetch Lookdev preset (${res.status}): ${presetFile}`)
    return readLookdevPreset(await res.json())
  }
  return readLookdevPreset(presetFile)
}

export async function mountFpsLookdev({
  canvas,
  scene,
  camera,
  bindings,
  presetFile = null,
  passes = null,
  width = window.innerWidth,
  height = window.innerHeight,
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2),
  budgetTier = 'base'
}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance'
  })
  renderer.setPixelRatio(pixelRatio)
  renderer.setSize(width, height, false)

  validateLookdevBindings(scene, bindings)
  const preset = await resolveLookdevPreset(presetFile)

  const view = createLookdev({
    renderer,
    scene,
    camera,
    bindings,
    preset,
    foundation: true,
    quality: 'high',
    depth: true
  })

  try {
    if (view.mode !== 'C') {
      throw new Error(`Expected Lookdev Mode C, got ${view.mode}`)
    }
    // Scene-owned passes (storm rain clocks, steam, lightning) wrap the foundation + lookdev.
    const extraPasses = passes ?? scene.userData?.lookdevPasses ?? []
    for (const pass of extraPasses) view.use(pass)

    view.resize(width, height, pixelRatio)
    view.prewarm()
    await view.whenReady()

    const diagnostics = view.diagnostics()
    if (diagnostics.length > 0) {
      throw new Error(`Lookdev diagnostics non-empty:\n${diagnostics.join('\n')}`)
    }

    const stats = view.stats()
    if (stats && stats.scale !== 1) {
      throw new Error(`Lookdev resolution scale must remain 1, got ${stats.scale}`)
    }

    const budget = view.createBudget({
      tier: budgetTier,
      width: Math.round(width * pixelRatio),
      height: Math.round(height * pixelRatio),
      mode: 'C'
    })

    return { renderer, view, budget, preset }
  } catch (err) {
    view.dispose()
    renderer.dispose()
    throw err
  }
}

/**
 * Configures the first-person weapon/arms viewmodel so it inherits real scene reflections,
 * ambient lighting and F06 bevel highlights without floating contact shadows.
 */
export function prepareFirstPersonViewmodel(viewmodelRoot) {
  if (!viewmodelRoot) return viewmodelRoot
  viewmodelRoot.traverse(node => {
    if (!node.isMesh) return
    node.userData = node.userData || {}
    node.userData.prismContact = false
    node.userData.prismShadow = false
    node.castShadow = false
    node.userData.layer = 'viewmodel'
    node.frustumCulled = false
  })
  return viewmodelRoot
}

/**
 * Measures the bare-floor pixel ratio of every golden shot with the Render Core coverage probe.
 * Transparent / VFX / viewmodel meshes are hidden first so the probe only sees rigid scene geometry.
 */
export function auditGoldenShotCoverage({
  renderer,
  scene,
  camera,
  shots,
  width = 640,
  height = 360,
  identify = mesh => mesh?.userData?.layer ?? null
}) {
  const hidden = []
  scene.traverse(node => {
    if (!node.isMesh || !node.visible) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    const incompatible =
      node.isSkinnedMesh ||
      node.morphTargetInfluences?.length > 0 ||
      Array.isArray(node.material) ||
      node.userData?.prismShadow === false ||
      node.userData?.layer === 'viewmodel' ||
      mats.some(m => !m || m.transparent || (m.alphaTest || 0) > 0 || m.depthTest === false)
    if (incompatible) {
      hidden.push(node)
      node.visible = false
    }
  })
  const probe = createCoverageProbe({ renderer, scene, camera, identify })
  const details = []
  try {
    probe.prewarm(width, height)
    for (const shot of shots) {
      camera.position.set(...shot.position)
      if (shot.fov) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.lookAt(...(shot.target || shot.lookAt))
      camera.updateMatrixWorld(true)
      const result = probe.measure(width, height)
      const pixels = width * height
      const ratio = label => Number(((result.coverage?.[label] ?? 0) / pixels).toFixed(4))
      details.push({
        id: shot.id,
        name: shot.name,
        bareFloor: ratio('bare_floor'),
        cover: ratio('cover'),
        macro: ratio('macro'),
        detail: ratio('detail'),
        hudCovered: Number(((result.hudCovered?.bare_floor ?? 0) / pixels).toFixed(4))
      })
    }
  } finally {
    probe.dispose()
    for (const node of hidden) node.visible = true
  }
  return { ratios: details.map(d => d.bareFloor), details }
}

/**
 * Lossless texture-unit accounting: counts sampler uniforms of every linked program and compares
 * the worst program with MAX_TEXTURE_IMAGE_UNITS. Overflow is never solved by dropping maps.
 */
export function auditSamplerUsage(renderer) {
  const gl = renderer.getContext()
  const maxUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)
  const samplerTypes = new Set([
    gl.SAMPLER_2D,
    gl.SAMPLER_3D,
    gl.SAMPLER_CUBE,
    gl.SAMPLER_2D_ARRAY,
    gl.SAMPLER_2D_SHADOW,
    gl.SAMPLER_CUBE_SHADOW,
    gl.SAMPLER_2D_ARRAY_SHADOW,
    gl.INT_SAMPLER_2D,
    gl.UNSIGNED_INT_SAMPLER_2D
  ])
  let worst = 0
  let worstProgram = ''
  const programs = renderer.info.programs || []
  for (const entry of programs) {
    const program = entry.program
    if (!program) continue
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0
    let samplers = 0
    for (let i = 0; i < count; i++) {
      const uniform = gl.getActiveUniform(program, i)
      if (uniform && samplerTypes.has(uniform.type)) samplers++
    }
    if (samplers > worst) {
      worst = samplers
      worstProgram = entry.name || 'unnamed'
    }
  }
  return {
    maxTextureUnits: maxUnits,
    linkedPrograms: programs.length,
    maxSamplersPerProgram: worst,
    worstProgram,
    withinLimit: worst > 0 && worst <= maxUnits
  }
}
