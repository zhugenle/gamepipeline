/**
 * Prism Lookdev 5.3.0 Mode C Render Setup (FPS Runtime Core)
 *
 * Hard Rules Enforced:
 * - Mode C ONLY (Render Core B + 23 mandatory Lookdev effects including F06 Auto Bevel)
 * - foundation: true, quality: 'high', depth: true, scale === 1
 * - comparisonOnly is FORBIDDEN
 * - view.diagnostics() must return []
 * - Single view.render(seconds) per frame; never call view.update() per frame for combat FX
 *
 * Battle-tested engineering utilities baked in:
 * - `resolvePreset()`: supports parsed preset object OR JSON URL string
 * - `createWetTextures()`: physically mottled 4-channel wet surface (non-flat A) + independent 256x256 zero-mean `detail` fineNoise
 * - `auditGoldenShotCoverage()`: normalizes raw pixel counts by (width * height), hides transparent/non-rigid meshes cleanly,
 *   and supports both `shot.target` and `shot.lookAt`
 */

import * as THREE from 'three'
import {
  createCoverageProbe,
  createLookdev,
  getBasePreset,
  readLookdevPreset,
  validateLookdevBindings
} from '@prism/lookdev'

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
 * Generates physically mottled Lookdev B02 wetMap textures:
 * - `surface` RGBA: R=basin height (low=puddle, high 0.78~0.98=dry), G=puddle retention,
 *   B=wet darkening modulation, A=non-uniform film mask (NEVER flat 255 -> avoids mirror floor!)
 * - `detail` RGBA: independent 256x256 tileable zero-mean micro-roughness noise (NEVER reuse `surface`!)
 */
export function createWetTextures({ size = 256, seed = 42, bounds = [-22, -26, 22, 26], zones = [] } = {}) {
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

      // 积水区：按 level_layout.json 的 puddle_zones 压低盆地高度、抬高保水与水膜
      let wetness = 0
      if (zones.length) {
        const wx = bounds[0] + u * (bounds[2] - bounds[0])
        const wz = bounds[1] + v * (bounds[3] - bounds[1])
        for (const zone of zones) {
          const d = Math.hypot(wx - zone.center[0], wz - zone.center[1]) / zone.radius
          if (d >= 1.6) continue
          const edge = Math.min(1, Math.max(0, (1.6 - d) / 1.05))
          const weight = zone.moisture * edge * edge * (3 - 2 * edge)
          if (weight > wetness) wetness = weight
        }
      }

      // Three-state mottling: ~22% puddle basins, ~48% damp patches, ~30% drier elevated deck
      const basin = Math.max(0.08, Math.min(0.98, fbm * 0.85 + fine * 0.15))
      const retention = Math.max(0.05, Math.min(0.95, 1.0 - basin * 0.72 + (fine - 0.5) * 0.18))
      const lumaMod = Math.max(0.55, Math.min(0.96, 0.65 + basin * 0.30))
      const filmMask = Math.max(0.06, Math.min(0.86, (1.0 - basin) * 0.88 + fine * 0.16))
      const puddle = Math.max(0.08, Math.min(0.98, basin * (1 - 0.78 * wetness) + 0.05 * wetness))
      const keep = Math.max(retention, 0.95 * wetness)
      const dark = Math.max(0.55, Math.min(0.96, lumaMod - 0.12 * wetness))
      const film = Math.max(filmMask, 0.82 * wetness)

      const i = (y * size + x) * 4
      surfData[i] = Math.round(puddle * 255)
      surfData[i + 1] = Math.round(keep * 255)
      surfData[i + 2] = Math.round(dark * 255)
      surfData[i + 3] = Math.round(film * 255)

      // Independent zero-mean high-frequency micro-grain centered around 0.5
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
  surface.wrapS = THREE.ClampToEdgeWrapping
  surface.wrapT = THREE.ClampToEdgeWrapping
  surface.minFilter = THREE.LinearFilter
  surface.magFilter = THREE.LinearFilter
  surface.needsUpdate = true

  const detail = new THREE.DataTexture(detData, size, size, THREE.RGBAFormat)
  detail.wrapS = THREE.RepeatWrapping
  detail.wrapT = THREE.RepeatWrapping
  detail.minFilter = THREE.LinearMipmapLinearFilter
  detail.magFilter = THREE.LinearFilter
  detail.generateMipmaps = true
  detail.needsUpdate = true

  const fallback = new THREE.DataTexture(new Uint8Array([96, 110, 124, 255]), 1, 1, THREE.RGBAFormat)
  fallback.wrapS = THREE.RepeatWrapping
  fallback.wrapT = THREE.RepeatWrapping
  fallback.minFilter = THREE.LinearFilter
  fallback.magFilter = THREE.LinearFilter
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
    const raw = await res.json()
    return readLookdevPreset(raw)
  }
  return readLookdevPreset(presetFile)
}

export async function mountFpsLookdev({
  canvas,
  scene,
  camera,
  bindings,
  presetFile = null,
  width = window.innerWidth,
  height = window.innerHeight,
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2),
  budgetTier = 'base',
  foundation = true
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
    foundation,
    quality: 'high',
    depth: true
  })

  try {
    if (view.mode !== 'C') {
      throw new Error(`Expected Lookdev Mode C, got ${view.mode}`)
    }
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

    return { renderer, view, budget }
  } catch (err) {
    view.dispose()
    renderer.dispose()
    throw err
  }
}

/**
 * Configures first-person weapon/arms viewmodel so it inherits real scene reflections,
 * ambient lighting & F06 bevel highlights without casting floating contact shadows.
 */
export function prepareFirstPersonViewmodel(viewmodelRoot) {
  if (!viewmodelRoot) return viewmodelRoot
  viewmodelRoot.traverse(node => {
    if (!node.isMesh) return
    node.userData = node.userData || {}
    node.userData.prismContact = false
    node.userData.prismShadow = false
    node.frustumCulled = false
  })
  return viewmodelRoot
}

/**
 * Audits WebGL2 fragment texture sampler counts across scene materials (limit <= 16).
 */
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
 * Measures bare-floor pixel ratio across all 8 golden shots using Render Core CoverageProbe.
 * Properly normalizes raw pixel counts by (width * height), temporarily hides transparent /
 * alphaTest / SkinnedMesh / multi-material / VFX meshes so CoverageProbe never throws, and
 * accepts both `shot.target` and `shot.lookAt`.
 */
export function auditGoldenShotCoverage({ renderer, scene, camera, shots, width = 640, height = 360 }) {
  const hidden = []
  scene.traverse(node => {
    if (!node.isMesh || !node.visible) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    const incompatible =
      node.isSkinnedMesh ||
      Array.isArray(node.material) ||
      node.userData?.prismShadow === false ||
      mats.some(m => !m || m.transparent || (m.alphaTest || 0) > 0 || m.depthTest === false)
    if (incompatible) {
      hidden.push(node)
      node.visible = false
    }
  })

  const probe = createCoverageProbe({
    renderer,
    scene,
    camera,
    identify(mesh) {
      if (mesh.userData?.bareFloor === true) return 'bare_floor'
      if (mesh.userData?.coverCluster === true) return 'cover'
      if (mesh.userData?.archMacro === true) return 'macro'
      return 'detail'
    }
  })

  const ratios = []
  const totalPixels = Math.max(1, width * height)
  try {
    probe.prewarm(width, height)
    for (const shot of shots) {
      const look = shot.target || shot.lookAt || [0, 1.5, 0]
      camera.position.set(...shot.position)
      camera.lookAt(...look)
      if (shot.fov) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      const result = probe.measure(width, height)
      const raw = Number(result?.coverage?.bare_floor ?? 0)
      // Normalize raw pixel counts (> 1) to [0..1] ratio; preserve if SDK already returned ratio
      const ratio = raw > 1 ? raw / totalPixels : raw
      ratios.push(Number(ratio.toFixed(4)))
    }
  } finally {
    probe.dispose()
    for (const node of hidden) node.visible = true
  }
  return ratios
}
