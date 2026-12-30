/**
 * S04 · Three-Layer Scene Assembler (Macro / Meso / Micro) + Lookdev Mode C Bindings
 * Project: reactor-storm-m4-max (核堆暴雨 · REACTOR STORM)
 *
 * Layers
 * - Macro : perimeter wall modules (3 interleaved types, never one repeated module), torn roof-truss ring,
 *           platforms P1/P2/P3 + gantry walkway P4, reactor plinth + vessel, control bunker, container stack
 * - Meso  : 21 design cover clusters, pipe racks on portal frames, reactor containment frame, ramps, rails
 * - Micro : drain channels, cable trays, warning beacons + emissive lenses, wind pennants, fastener packs
 *
 * Hard rules honoured
 * - Lookdev Mode C only; HalfFloat scene.environment IBL + 15 cold/warm local PointLight/SpotLight fixtures
 * - every local light stays visible = true forever (only .intensity is modulated) to avoid NUM_*_LIGHTS recompiles
 * - every repeated rigid part goes through createStaticCells (one draw per material per spatial cell)
 * - only the wet concrete slab and the floor-plate cells are bindings.ground receivers
 */

import * as THREE from 'three'
import { createStaticCells } from '@prism/lookdev'
import { createWetTextures } from '../render/lookdev_setup.js'
import { createAssetLoader } from './asset_loader.js'

const D2R = Math.PI / 180
const WET_ROUGHNESS = 0.72
const DEFAULT_EMISSIVE_GAIN = 3.5
const REACTOR_BASE_Y = 0.8
const REACTOR_CORE_Y = 6.3

/** Per-slot surface roles so Lookdev F01/F02 shade metal / paint / concrete correctly. */
const ASSET_TABLE = {
  arch_wall_blast_concrete: { path: 'assets/models/arch/arch_wall_blast_concrete.glb', roles: ['concrete', 'paint', 'concrete', 'paint'] },
  arch_wall_truss_curtain: { path: 'assets/models/arch/arch_wall_truss_curtain.glb', roles: ['metal', 'metal', 'metal'] },
  arch_wall_pipe_gallery: { path: 'assets/models/arch/arch_wall_pipe_gallery.glb', roles: ['metal', 'metal', 'metal'] },
  arch_gate_south: { path: 'assets/models/arch/arch_gate_south.glb', roles: ['metal', 'paint', 'paint', 'metal', 'paint'] },
  arch_gate_side_door: { path: 'assets/models/arch/arch_gate_side_door.glb', roles: ['metal', 'metal', 'paint', 'paint', 'paint'] },
  arch_wall_breach: { path: 'assets/models/arch/arch_wall_breach.glb', roles: ['concrete', 'metal'] },
  arch_reactor_plinth: { path: 'assets/models/arch/arch_reactor_plinth.glb', roles: ['concrete', 'paint', 'metal'] },
  arch_platform_deck: { path: 'assets/models/arch/arch_platform_deck.glb', roles: ['metal', 'metal'] },
  arch_platform_pillar: { path: 'assets/models/arch/arch_platform_pillar.glb', roles: ['metal', 'paint', 'paint'] },
  arch_ramp_stairs: { path: 'assets/models/arch/arch_ramp_stairs.glb', roles: ['metal', 'paint'] },
  arch_roof_truss: { path: 'assets/models/arch/arch_roof_truss.glb', roles: ['metal', 'metal'] },
  arch_pipe_rack: { path: 'assets/models/arch/arch_pipe_rack.glb', roles: ['metal', 'metal', 'metal', 'paint'] },
  arch_gantry_crane: { path: 'assets/models/arch/arch_gantry_crane.glb', roles: ['paint', 'metal', 'metal', 'paint', 'paint'] },
  arch_control_bunker: { path: 'assets/models/arch/arch_control_bunker.glb', roles: ['concrete', 'concrete', 'metal', 'paint', 'paint'] },
  arch_cover_shield_wall: { path: 'assets/models/arch/arch_cover_shield_wall.glb', roles: ['metal', 'paint', 'metal', 'paint'] },
  arch_cover_low_barrier: { path: 'assets/models/arch/arch_cover_low_barrier.glb', roles: ['paint', 'metal'] },
  arch_cover_pipe_bundle: { path: 'assets/models/arch/arch_cover_pipe_bundle.glb', roles: ['metal', 'metal', 'metal'] },
  arch_cover_coolant_tank: { path: 'assets/models/arch/arch_cover_coolant_tank.glb', roles: ['metal', 'paint', 'paint'] },
  arch_floor_plate_grate: { path: 'assets/models/arch/arch_floor_plate_grate.glb', roles: ['metal', 'concrete', 'concrete'] },
  hero_reactor_vessel: { path: 'assets/models/hero/hero_reactor_vessel.glb', roles: ['metal'] },
  prop_warning_beacon: { path: 'assets/models/props/prop_warning_beacon.glb', roles: ['metal'] },
  prop_floodlight_tower: { path: 'assets/models/props/prop_floodlight_tower.glb', roles: ['metal', 'metal', 'metal', 'paint', 'metal', 'paint', 'metal'] },
  prop_shipping_container: { path: 'assets/models/props/prop_shipping_container.glb', roles: ['metal', 'metal', 'metal'] },
  prop_rail_segment: { path: 'assets/models/props/prop_rail_segment.glb', roles: ['paint', 'metal'] },
  prop_switchgear_cabinet: { path: 'assets/models/props/prop_switchgear_cabinet.glb', roles: ['metal', 'metal', 'metal', 'paint', 'paint'] },
  prop_coolant_tank_small: { path: 'assets/models/props/prop_coolant_tank_small.glb', roles: ['metal', 'metal', 'metal', 'metal', 'paint'] },
  prop_control_console: { path: 'assets/models/props/prop_control_console.glb', roles: ['metal'] },
  prop_arc_fault_node: { path: 'assets/models/props/prop_arc_fault_node.glb', roles: ['metal'] },
  prop_generator_unit: { path: 'assets/models/props/prop_generator_unit.glb', roles: ['metal', 'paint', 'metal', 'paint', 'metal', 'metal', 'paint', 'paint'] },
  prop_pipe_valve_assembly: { path: 'assets/models/props/prop_pipe_valve_assembly.glb', roles: ['metal', 'metal', 'metal', 'metal', 'metal', 'paint'] },
  prop_cable_reel: { path: 'assets/models/props/prop_cable_reel.glb', roles: ['metal', 'metal', 'metal', 'paint'] },
  prop_steel_drum_cluster: { path: 'assets/models/props/prop_steel_drum_cluster.glb', roles: ['paint', 'metal', 'paint'] },
  prop_pallet_crate_stack: { path: 'assets/models/props/prop_pallet_crate_stack.glb', roles: ['paint', 'metal', 'paint'] },
  prop_barrier_jersey: { path: 'assets/models/props/prop_barrier_jersey.glb', roles: ['concrete', 'paint', 'paint'] },
  micro_fasteners_pack: { path: 'assets/models/props/micro_fasteners_pack.glb', roles: ['metal', 'metal'] }
}

/** Emissive slot gains so authored lamps actually read through rain, fog and bloom. */
const EMISSIVE_GAIN = {
  'arch_gate_south::slot_0_2': 4.5,
  'arch_control_bunker::slot_0_3': 4,
  'arch_gantry_crane::slot_0_3': 3.5,
  'arch_gate_side_door::slot_0_3': 3,
  'prop_generator_unit::slot_0_6': 3.5,
  'prop_generator_unit::slot_0_7': 3.5,
  'prop_switchgear_cabinet::slot_0_3': 3.5,
  'prop_switchgear_cabinet::slot_0_4': 3.5,
  'prop_floodlight_tower::slot_0_4': 2.2
}

/** Sheltered rectangles [minX, minZ, maxX, maxZ] under the three decks (no standing water, no rain streaks). */
const SHELTERED_RECTS = [
  [-11, -23, 11, -17],
  [17, -8, 23, 8],
  [-23, -5, -17, 9]
]

function composeMatrix(x, y, z, rotY, sx, sy, sz) {
  const m = new THREE.Matrix4()
  m.compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY || 0),
    new THREE.Vector3(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz)
  )
  return m
}

function composeEuler(x, y, z, rx, ry, rz, sx, sy, sz) {
  const m = new THREE.Matrix4()
  m.compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz)
  )
  return m
}

function isIdentity(m) {
  const e = m.elements
  const eps = 1e-6
  return Math.abs(e[0] - 1) < eps && Math.abs(e[5] - 1) < eps && Math.abs(e[10] - 1) < eps &&
    Math.abs(e[15] - 1) < eps && Math.abs(e[12]) < eps && Math.abs(e[13]) < eps && Math.abs(e[14]) < eps &&
    Math.abs(e[1]) < eps && Math.abs(e[2]) < eps && Math.abs(e[4]) < eps && Math.abs(e[6]) < eps &&
    Math.abs(e[8]) < eps && Math.abs(e[9]) < eps
}

function boxFromSpec(position, size, rotY) {
  const hx = size[0] / 2
  const hy = size[1] / 2
  const hz = size[2] / 2
  const c = Math.abs(Math.cos(rotY || 0))
  const s = Math.abs(Math.sin(rotY || 0))
  const ex = hx * c + hz * s
  const ez = hx * s + hz * c
  return new THREE.Box3(
    new THREE.Vector3(position[0] - ex, position[1], position[2] - ez),
    new THREE.Vector3(position[0] + ex, position[1] + size[1], position[2] + ez)
  )
}

/**
 * GLTFLoader splits a multi-primitive mesh into one Mesh per primitive, so the array index is
 * always 0. The authored slot index lives in the material name (`<asset>::slot_<n>`).
 */
function slotOfMaterial(material, fallback) {
  const m = /::slot_(\d+)$/.exec(String((material && material.name) || ''))
  return m ? Number(m[1]) : fallback
}

/** Flattens a GLB template into one { geometry, material, slot } entry per primitive. */
function flattenTemplate(root) {
  root.updateMatrixWorld(true)
  const parts = []
  root.traverse(node => {
    if (!node.isMesh) return
    let geometry = node.geometry
    if (!isIdentity(node.matrixWorld)) {
      geometry = node.geometry.clone()
      geometry.applyMatrix4(node.matrixWorld)
      geometry.computeBoundingBox()
      const ext = geometry.boundingBox.getSize(new THREE.Vector3())
      geometry.userData.detailShape = [ext.x, ext.y, ext.z, 0]
    }
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (let i = 0; i < mats.length; i++) parts.push({ geometry, material: mats[i], slot: slotOfMaterial(mats[i], i) })
  })
  return parts
}

/** Storm wetness + emissive gains + explicit surface roles, applied once per template material. */
function prepareMaterials(assetId, parts) {
  const roles = ASSET_TABLE[assetId].roles || []
  for (const part of parts) {
    const mat = part.material
    if (!mat || !mat.isMeshStandardMaterial || mat.userData.s04Ready) continue
    mat.userData.s04Ready = true
    mat.userData.surface = roles[part.slot] || 'metal'
    mat.roughness = Math.max(0.08, mat.roughness * WET_ROUGHNESS)
    const ef = mat.emissive
    if (ef && ef.r + ef.g + ef.b > 0.001) {
      mat.emissiveIntensity = EMISSIVE_GAIN[mat.name] || DEFAULT_EMISSIVE_GAIN
    }
  }
}

/**
 * Derives a cyan emissive mask from the reactor vessel albedo using the same UVs,
 * so every authored observation port / coolant line glows exactly where the model has it.
 */
function buildCyanEmissiveMask(albedoTexture) {
  if (!albedoTexture || !albedoTexture.image || typeof document === 'undefined') return null
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(albedoTexture.image, 0, 0, size, size)
  const src = ctx.getImageData(0, 0, size, size)
  const out = ctx.createImageData(size, size)
  for (let i = 0; i < src.data.length; i += 4) {
    const r = src.data[i] / 255
    const g = src.data[i + 1] / 255
    const b = src.data[i + 2] / 255
    const k = Math.max(0, Math.min(1, (Math.min(g, b) - r - 0.08) * 4))
    const v = Math.round(k * 255)
    out.data[i] = v
    out.data[i + 1] = v
    out.data[i + 2] = v
    out.data[i + 3] = 255
  }
  ctx.putImageData(out, 0, 0)
  const mask = new THREE.CanvasTexture(canvas)
  mask.name = 'reactor::cyan_emissive_mask'
  mask.flipY = albedoTexture.flipY
  mask.wrapS = albedoTexture.wrapS
  mask.wrapT = albedoTexture.wrapT
  mask.colorSpace = THREE.NoColorSpace
  mask.needsUpdate = true
  return mask
}

const channelMeanCache = new Map()

/** Mean of one RGBA channel of a texture image, sampled through a 32x32 canvas. */
function textureChannelMean(texture, channel) {
  if (!texture || !texture.image || typeof document === 'undefined') return null
  const key = texture.uuid + ':' + channel
  if (channelMeanCache.has(key)) return channelMeanCache.get(key)
  let value = null
  try {
    const size = 32
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(texture.image, 0, 0, size, size)
    const data = ctx.getImageData(0, 0, size, size).data
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += data[i + channel]
    value = sum / (size * size * 255)
  } catch (err) {
    value = null
  }
  channelMeanCache.set(key, value)
  return value
}

function effectiveRoughness(mat) {
  const factor = Number(mat.roughness ?? 1)
  if (!mat.roughnessMap) return factor
  const mean = textureChannelMean(mat.roughnessMap, 1)
  return mean === null ? factor : factor * mean
}

function effectiveMetalness(mat) {
  const factor = Number(mat.metalness ?? 0)
  if (!mat.metalnessMap) return factor
  const mean = textureChannelMean(mat.metalnessMap, 2)
  return mean === null ? factor : factor * mean
}

/**
 * Visible-surface-area-weighted Specular (>= 70%) & Metallic (>= 40%) ratios.
 * glTF texture slots keep factor 1.0, so the effective value is factor x ORM channel mean
 * (G = roughness, B = metalness) on top of the storm wetness already applied to the factor.
 */
export function computeMaterialQuotas(scene, { specularRoughnessMax = 0.55, metallicMin = 0.5 } = {}) {
  let totalArea = 0
  let specularArea = 0
  let metallicArea = 0
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const cross = new THREE.Vector3()
  const instMat = new THREE.Matrix4()
  const instScale = new THREE.Vector3()
  const dummyPos = new THREE.Vector3()
  const dummyQuat = new THREE.Quaternion()

  scene.updateMatrixWorld(true)
  scene.traverse(node => {
    if (!node.isMesh || !node.visible || node.userData?.prismShadow === false) return
    const geo = node.geometry
    const pos = geo?.attributes?.position
    if (!pos) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    const stdMats = mats.filter(m => m && m.isMeshStandardMaterial)
    if (!stdMats.length) return

    let meshArea = 0
    const idx = geo.index
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(node.matrixWorld)
        b.fromBufferAttribute(pos, idx.getX(i + 1)).applyMatrix4(node.matrixWorld)
        c.fromBufferAttribute(pos, idx.getX(i + 2)).applyMatrix4(node.matrixWorld)
        ab.subVectors(b, a)
        ac.subVectors(c, a)
        meshArea += cross.crossVectors(ab, ac).length() * 0.5
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld)
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(node.matrixWorld)
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(node.matrixWorld)
        ab.subVectors(b, a)
        ac.subVectors(c, a)
        meshArea += cross.crossVectors(ab, ac).length() * 0.5
      }
    }

    let area = meshArea
    if (node.isInstancedMesh && node.count > 0) {
      let scaleSum = 0
      for (let k = 0; k < node.count; k++) {
        node.getMatrixAt(k, instMat)
        instMat.decompose(dummyPos, dummyQuat, instScale)
        const s = (Math.abs(instScale.x) + Math.abs(instScale.y) + Math.abs(instScale.z)) / 3
        scaleSum += s * s
      }
      area = meshArea * scaleSum
    }

    const mat = stdMats[0]
    totalArea += area
    if (effectiveRoughness(mat) <= specularRoughnessMax) specularArea += area
    if (effectiveMetalness(mat) >= metallicMin) metallicArea += area
  })

  return {
    totalArea: Number(totalArea.toFixed(2)),
    specularRatio: totalArea > 0 ? Number((specularArea / totalArea).toFixed(4)) : 0,
    metallicRatio: totalArea > 0 ? Number((metallicArea / totalArea).toFixed(4)) : 0
  }
}

/**
 * Night-storm industrial sky as a HalfFloat equirect IBL: cold overcast zenith, light-polluted horizon,
 * plus flood / warning / core lobes so high-metallic surfaces always have something to reflect.
 */
function createStormEnvironment() {
  const w = 128
  const h = 64
  const data = new Uint16Array(w * h * 4)
  const half = THREE.DataUtils.toHalfFloat
  const lobes = [
    { dir: [-0.6, 0.5, 0.62], color: [2.3, 2.8, 3.3], power: 26 },
    { dir: [0.6, 0.5, -0.62], color: [2.3, 2.8, 3.3], power: 26 },
    { dir: [0, 0.32, 0.95], color: [2.8, 0.55, 0.38], power: 44 },
    { dir: [0, 0.94, 0], color: [0.55, 1.7, 2.1], power: 10 },
    { dir: [-0.72, 0.16, -0.68], color: [1.5, 0.95, 0.5], power: 54 },
    { dir: [0.72, 0.16, 0.68], color: [1.5, 0.95, 0.5], power: 54 }
  ]
  for (const lobe of lobes) {
    const len = Math.hypot(lobe.dir[0], lobe.dir[1], lobe.dir[2])
    lobe.dir = [lobe.dir[0] / len, lobe.dir[1] / len, lobe.dir[2] / len]
  }
  for (let y = 0; y < h; y++) {
    // three samples an equirect map as u = atan2(z, x) / 2PI + 0.5, v = asin(y) / PI + 0.5.
    const theta = ((y + 0.5) / h) * Math.PI
    const dy = -Math.cos(theta)
    const ring = Math.sin(theta)
    const horizonMix = Math.max(0, Math.min(1, dy / 0.62))
    const skyR = 0.05 + (0.22 - 0.05) * (1 - horizonMix)
    const skyG = 0.08 + (0.30 - 0.08) * (1 - horizonMix)
    const skyB = 0.11 + (0.36 - 0.11) * (1 - horizonMix)
    for (let x = 0; x < w; x++) {
      const phi = ((x + 0.5) / w) * Math.PI * 2 - Math.PI
      const dx = Math.cos(phi) * ring
      const dz = Math.sin(phi) * ring
      let r = skyR
      let g = skyG
      let b = skyB
      if (dy < 0) {
        const ground = Math.max(0, Math.min(1, -dy / 0.18))
        r = r * (1 - ground) + 0.075 * ground
        g = g * (1 - ground) + 0.08 * ground
        b = b * (1 - ground) + 0.086 * ground
      }
      for (const lobe of lobes) {
        const d = dx * lobe.dir[0] + dy * lobe.dir[1] + dz * lobe.dir[2]
        if (d <= 0) continue
        const k = Math.pow(Math.min(1, d), lobe.power)
        r += lobe.color[0] * k
        g += lobe.color[1] * k
        b += lobe.color[2] * k
      }
      const i = (y * w + x) * 4
      data[i] = half(r)
      data[i + 1] = half(g)
      data[i + 2] = half(b)
      data[i + 3] = half(1)
    }
  }
  const env = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  env.name = 'reactor::storm_ibl'
  env.mapping = THREE.EquirectangularReflectionMapping
  env.colorSpace = THREE.LinearSRGBColorSpace
  env.needsUpdate = true
  return env
}

/**
 * Builds the three-layer combat level and returns
 * `{ scene, bindings, foundation, passes, colliders, walkMeshes, shootableMeshes, getMaterialQuotas, dispose }`.
 */
export async function buildLevelScene(levelLayout = {}) {
  const layout = levelLayout || {}
  const bounds = Array.isArray(layout.bounds) ? layout.bounds : [-26, -26, 26, 26]
  const floorY = Number.isFinite(layout.floor) ? layout.floor : 0
  const minX = bounds[0]
  const minZ = bounds[1]
  const spanX = bounds[2] - bounds[0]
  const spanZ = bounds[3] - bounds[1]
  const halfX = spanX / 2
  const halfZ = spanZ / 2

  const scene = new THREE.Scene()
  scene.name = 'reactor-storm-level'
  const hdrEnv = createStormEnvironment()
  scene.environment = hdrEnv
  // Lookdev multiplies environmentIntensity by 0.085 for a night dome, so the calibrated value is ~14.
  scene.environmentIntensity = 14

  const loader = createAssetLoader()
  const disposables = [hdrEnv]
  const staticGroups = []
  const groundMeshes = []
  const spillReceivers = []
  const extraColliders = []
  const placements = new Map()

  const place = (assetId, x, y, z, rotY, sx, sy, sz) => {
    if (!placements.has(assetId)) placements.set(assetId, [])
    placements.get(assetId).push(composeMatrix(x, y, z, rotY || 0, sx, sy, sz))
  }
  const placeEuler = (assetId, x, y, z, rx, ry, rz, sx, sy, sz) => {
    if (!placements.has(assetId)) placements.set(assetId, [])
    placements.get(assetId).push(composeEuler(x, y, z, rx, ry, rz, sx, sy, sz))
  }

  // ---------------------------------------------------------------- templates
  const templates = new Map()
  await Promise.all(Object.keys(ASSET_TABLE).map(async assetId => {
    const gltf = await loader.loadGlb(ASSET_TABLE[assetId].path)
    const parts = flattenTemplate(gltf.scene)
    prepareMaterials(assetId, parts)
    const box = new THREE.Box3()
    for (const part of parts) {
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox()
      box.union(part.geometry.boundingBox)
    }
    templates.set(assetId, { parts, box, size: box.getSize(new THREE.Vector3()) })
  }))

  const tpl = assetId => templates.get(assetId)
  const partBySlot = (assetId, slot) => tpl(assetId).parts.find(p => p.slot === slot) || tpl(assetId).parts[0]

  // ------------------------------------------------------- macro: perimeter walls
  const WALL_TYPES = ['arch_wall_blast_concrete', 'arch_wall_truss_curtain', 'arch_wall_pipe_gallery']
  const wallInset = assetId => -tpl(assetId).box.min.z
  const wallWidth = assetId => tpl(assetId).size.x
  const WALL_H = 10

  // South wall, detail face (-Z) towards the hall.
  {
    const gateW = tpl('arch_gate_south').size.x
    const segLen = (spanX - gateW) / 6
    for (let i = 0; i < 6; i++) {
      const id = WALL_TYPES[i % 3]
      const cx = minX + segLen * (i + 0.5) + (i >= 3 ? gateW : 0)
      place(id, cx, floorY, bounds[3] + wallInset(id), 0, segLen / wallWidth(id), 1, 1)
    }
    place('arch_gate_south', 0, floorY, bounds[3] - tpl('arch_gate_south').box.min.z, 0)
  }

  // North wall, rotated so the detail face points at +Z; carries the breach and its compressed lintel.
  {
    const breachX = -21
    const breachW = tpl('arch_wall_breach').size.x
    const breachH = tpl('arch_wall_breach').size.y
    const narrowLen = (breachX - breachW / 2) - minX
    const idN = WALL_TYPES[0]
    place(idN, minX + narrowLen / 2, floorY, minZ - wallInset(idN), Math.PI, narrowLen / wallWidth(idN), 1, 1)
    place('arch_wall_breach', breachX, floorY, minZ - 0.741, Math.PI)
    place(idN, breachX, floorY + breachH, minZ - wallInset(idN), Math.PI,
      breachW / wallWidth(idN), (WALL_H - breachH) / WALL_H, 1)
    const tailStart = breachX + breachW / 2
    const tailLen = (bounds[2] - tailStart) / 8
    for (let i = 0; i < 8; i++) {
      const id = WALL_TYPES[(i + 1) % 3]
      place(id, tailStart + tailLen * (i + 0.5), floorY, minZ - wallInset(id), Math.PI, tailLen / wallWidth(id), 1, 1)
    }
  }

  // East wall, detail face towards -X; side door at z = -20 with a compressed lintel above it.
  {
    const doorZ = -20
    const doorW = tpl('arch_gate_side_door').size.x
    const doorH = tpl('arch_gate_side_door').size.y
    const narrowLen = (doorZ - doorW / 2) - minZ
    const idE = WALL_TYPES[0]
    place(idE, bounds[2] + wallInset(idE), floorY, minZ + narrowLen / 2, Math.PI / 2, narrowLen / wallWidth(idE), 1, 1)
    place('arch_gate_side_door', bounds[2] + 0.8, floorY, doorZ, -Math.PI / 2)
    place(idE, bounds[2] + wallInset(idE), floorY + doorH, doorZ, Math.PI / 2,
      doorW / wallWidth(idE), (WALL_H - doorH) / WALL_H, 1)
    const tailStart = doorZ + doorW / 2
    const tailLen = (bounds[3] - tailStart) / 8
    for (let i = 0; i < 8; i++) {
      const id = WALL_TYPES[(i + 2) % 3]
      place(id, bounds[2] + wallInset(id), floorY, tailStart + tailLen * (i + 0.5), Math.PI / 2, tailLen / wallWidth(id), 1, 1)
    }
  }

  // West wall, detail face towards +X; side door at z = 14.
  {
    const doorZ = 14
    const doorW = tpl('arch_gate_side_door').size.x
    const doorH = tpl('arch_gate_side_door').size.y
    const headLen = (doorZ - doorW / 2) - minZ
    const headEach = headLen / 7
    for (let i = 0; i < 7; i++) {
      const id = WALL_TYPES[i % 3]
      place(id, minX - wallInset(id), floorY, minZ + headEach * (i + 0.5), -Math.PI / 2, headEach / wallWidth(id), 1, 1)
    }
    place('arch_gate_side_door', minX - 0.8, floorY, doorZ, Math.PI / 2)
    place(WALL_TYPES[0], minX - wallInset(WALL_TYPES[0]), floorY + doorH, doorZ, -Math.PI / 2,
      doorW / wallWidth(WALL_TYPES[0]), (WALL_H - doorH) / WALL_H, 1)
    const tailStart = doorZ + doorW / 2
    const tailLen = (bounds[3] - tailStart) / 2
    for (let i = 0; i < 2; i++) {
      const id = WALL_TYPES[(i + 1) % 3]
      place(id, minX - wallInset(id), floorY, tailStart + tailLen * (i + 0.5), -Math.PI / 2, tailLen / wallWidth(id), 1, 1)
    }
  }

  // ------------------------------------------------- macro: torn roof-truss ring
  {
    const ringLen = spanX / 4
    const sx = ringLen / tpl('arch_roof_truss').size.x
    const wallMid = 0.8
    for (let i = 0; i < 4; i++) {
      const c = minX + ringLen * (i + 0.5)
      place('arch_roof_truss', c, WALL_H, bounds[3] + wallMid, 0, sx, 1, 1)
      place('arch_roof_truss', c, WALL_H, minZ - wallMid, 0, sx, 1, 1)
      place('arch_roof_truss', bounds[2] + wallMid, WALL_H, c, Math.PI / 2, sx, 1, 1)
      place('arch_roof_truss', minX - wallMid, WALL_H, c, Math.PI / 2, sx, 1, 1)
    }
    // Cross trusses reach 13 m into the hall; the reactor bay stays open to the storm.
    for (const c of [-19.5, 19.5]) {
      place('arch_roof_truss', c, WALL_H, -13, 0, sx, 1, 1)
      place('arch_roof_truss', c, WALL_H, 13, 0, sx, 1, 1)
      place('arch_roof_truss', -13, WALL_H, c, Math.PI / 2, sx, 1, 1)
      place('arch_roof_truss', 13, WALL_H, c, Math.PI / 2, sx, 1, 1)
    }
    // S08 rev1：原先悬在反应堆开口上空的两截「断梁残片」与外墙 / 龙门立柱均不相连，
    // 抬头仰视时会在夜空里读成孤立浮空桁架（见 _history/S08_rev1 存档的 e2e_04_fired.png 左上），
    // 已按人工审核意见移除；「破损屋顶」由内圈 L 形悬挑桁架 + 中央露天开口保留。
  }

  // ------------------------------------------- macro: platforms, pillars, ramps
  const deckSize = tpl('arch_platform_deck').size
  for (const p of (layout.platforms || [])) {
    if (p.asset_id !== 'arch_platform_deck') continue
    const lenX = p.size[0]
    const lenZ = p.size[2]
    const nx = Math.max(1, Math.round(lenX / deckSize.x))
    const nz = Math.max(1, Math.round(lenZ / deckSize.z))
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        place('arch_platform_deck',
          p.center[0] - lenX / 2 + (lenX / nx) * (i + 0.5),
          p.deck_y - deckSize.y,
          p.center[2] - lenZ / 2 + (lenZ / nz) * (j + 0.5),
          0, (lenX / nx) / deckSize.x, 1, (lenZ / nz) / deckSize.z)
      }
    }
  }

  const pillarSize = tpl('arch_platform_pillar').size
  for (const occ of (layout.occluders || [])) {
    if (!/^occ_p\d_pillar_/.test(occ.id)) continue
    place('arch_platform_pillar',
      (occ.min[0] + occ.max[0]) / 2, occ.min[1], (occ.min[2] + occ.max[2]) / 2, 0,
      (occ.max[0] - occ.min[0]) / pillarSize.x,
      (occ.max[1] - occ.min[1]) / pillarSize.y,
      (occ.max[2] - occ.min[2]) / pillarSize.z)
  }

  const rampSize = tpl('arch_ramp_stairs').size
  const RAMP_SPEC = [
    { x: -15, y: 0, z: -20, rot: -Math.PI / 2, sx: 1, sz: 8 / rampSize.z },
    { x: 15, y: 0, z: -20, rot: Math.PI / 2, sx: 1, sz: 8 / rampSize.z },
    { x: 20, y: 0, z: 12, rot: 0, sx: 1, sz: 8 / rampSize.z },
    { x: -20, y: 0, z: -9, rot: Math.PI, sx: 1, sz: 8 / rampSize.z },
    { x: 7, y: 3.6, z: -13.3, rot: Math.PI, sx: 2.6 / rampSize.x, sz: 7.4 / rampSize.z },
    { x: -7, y: 3.6, z: -13.3, rot: Math.PI, sx: 2.6 / rampSize.x, sz: 7.4 / rampSize.z }
  ]
  for (const r of RAMP_SPEC) place('arch_ramp_stairs', r.x, r.y, r.z, r.rot, r.sx, 1, r.sz)

  // gantry walkway: its deck sits 1.31 m above the model base, so the base lands at 7.2 - 1.31.
  place('arch_gantry_crane', 0, 7.2 - 1.31, -8, 0)

  // ------------------------------------------- macro: reactor plinth and vessel
  place('arch_reactor_plinth', 0, floorY, 0, 0)
  place('hero_reactor_vessel', 0, REACTOR_BASE_Y, 0, 0)

  // ---------------------------------------------------- macro: corner buildings
  place('arch_control_bunker', -22.75, floorY, 22.25, Math.PI)
  {
    // South-east container stack: three columns, two tiers, squeezed to the collision footprint.
    const cSize = tpl('prop_shipping_container').size
    const sz = (7.0 / 3) / cSize.z
    const xs = [20.17, 22.5, 24.83]
    for (const x of xs) {
      place('prop_shipping_container', x, floorY, 22.25, Math.PI / 2, 1, 1, sz)
      place('prop_shipping_container', x, floorY + cSize.y, 22.25, Math.PI / 2, 1, 1, sz)
    }
    extraColliders.push(new THREE.Box3(
      new THREE.Vector3(19, floorY, 18.5),
      new THREE.Vector3(26, floorY + cSize.y * 2, 26)
    ))
  }

  // --------------------------------------------------- procedural material bank
  const MATS = {
    steelDark: new THREE.MeshStandardMaterial({ name: 'level::steel_dark', color: 0x2b3238, metalness: 0.86, roughness: 0.36 }),
    steelBright: new THREE.MeshStandardMaterial({ name: 'level::steel_bright', color: 0x8a949c, metalness: 0.95, roughness: 0.24 }),
    hazardYellow: new THREE.MeshStandardMaterial({ name: 'level::hazard_yellow', color: 0xc8901a, metalness: 0.32, roughness: 0.46 }),
    rubber: new THREE.MeshStandardMaterial({ name: 'level::rubber_cable', color: 0x121417, metalness: 0.0, roughness: 0.72 }),
    copper: new THREE.MeshStandardMaterial({ name: 'level::copper_busbar', color: 0xb06a3a, metalness: 1.0, roughness: 0.28 }),
    glowCyan: new THREE.MeshStandardMaterial({ name: 'level::glow_cyan', color: 0x06141a, emissive: 0x39e6ff, emissiveIntensity: 2.6, metalness: 0.2, roughness: 0.3 }),
    glowRed: new THREE.MeshStandardMaterial({ name: 'level::glow_red', color: 0x1a0606, emissive: 0xff2a1e, emissiveIntensity: 4.2, metalness: 0.2, roughness: 0.3 })
  }
  MATS.steelDark.userData.surface = 'metal'
  MATS.steelBright.userData.surface = 'metal'
  MATS.copper.userData.surface = 'metal'
  MATS.hazardYellow.userData.surface = 'paint'
  MATS.rubber.userData.surface = 'rubber'
  MATS.glowCyan.userData.surface = 'paint'
  MATS.glowRed.userData.surface = 'paint'
  for (const key of Object.keys(MATS)) disposables.push(MATS[key])

  const unitBox = new THREE.BoxGeometry(1, 1, 1)
  unitBox.userData.detailShape = [1, 1, 1, 0]
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 14)
  unitCyl.userData.detailShape = [2, 1, 2, 0]
  const pennantGeo = new THREE.BoxGeometry(0.5, 0.9, 0.02)
  pennantGeo.userData.detailShape = [0.5, 0.9, 0.02, 0]
  pennantGeo.userData.growth = 'blade'
  const lensGeo = new THREE.CylinderGeometry(0.148, 0.148, 0.3, 16)
  lensGeo.userData.detailShape = [0.296, 0.3, 0.296, 0]
  disposables.push(unitBox, unitCyl, pennantGeo, lensGeo)

  const boxBank = { steelDark: [], steelBright: [], hazardYellow: [], rubber: [], copper: [], glowCyan: [], glowRed: [] }
  const cylBank = { steelDark: [], steelBright: [], copper: [] }
  const pennantMatrices = []
  const lensMatrices = []
  const addBox = (bucket, cx, cy, cz, sx, sy, sz, rotY) => boxBank[bucket].push(composeMatrix(cx, cy, cz, rotY || 0, sx, sy, sz))
  const addCyl = (bucket, cx, cy, cz, radius, height) => cylBank[bucket].push(composeMatrix(cx, cy, cz, 0, radius, height, radius))
  const addCollider = (cx, cz, sx, sy, sz, rotY, baseY) => {
    const c = Math.abs(Math.cos(rotY || 0))
    const s = Math.abs(Math.sin(rotY || 0))
    const ex = (sx / 2) * c + (sz / 2) * s
    const ez = (sx / 2) * s + (sz / 2) * c
    const y0 = baseY === undefined ? floorY : baseY
    extraColliders.push(new THREE.Box3(
      new THREE.Vector3(cx - ex, y0, cz - ez),
      new THREE.Vector3(cx + ex, y0 + sy, cz + ez)
    ))
  }

  // -------------------------------------------------- meso: 21 design cover clusters
  for (const cluster of (layout.cover_clusters || [])) {
    for (const item of cluster.items) {
      const rotY = (item.rotation_y_deg || 0) * D2R
      place(item.asset_id, item.position[0], item.position[1], item.position[2], rotY)
    }
  }

  // ------------------------------------------- meso: pipe racks on portal frames
  {
    const rackLen = tpl('arch_pipe_rack').size.x
    const rackY = 6.4
    for (const x of [-7.333, 0, 7.333]) place('arch_pipe_rack', x, rackY, -20, 0, 7.333 / rackLen, 1, 1)
    for (const z of [-4, 4]) place('arch_pipe_rack', 20, rackY, z, Math.PI / 2, 8 / rackLen, 1, 1)
    for (const z of [-1.5, 5.5]) place('arch_pipe_rack', -20, rackY, z, Math.PI / 2, 7 / rackLen, 1, 1)

    const portal = (cx, cz, baseY, topY, alongX) => {
      const h = topY - baseY
      const off = 0.55
      for (const s of [-1, 1]) {
        if (alongX) addBox('steelDark', cx, baseY + h / 2, cz + s * off, 0.18, h, 0.18, 0)
        else addBox('steelDark', cx + s * off, baseY + h / 2, cz, 0.18, h, 0.18, 0)
      }
      if (alongX) addBox('steelDark', cx, topY - 0.08, cz, 0.16, 0.16, off * 2 + 0.3, 0)
      else addBox('steelDark', cx, topY - 0.08, cz, off * 2 + 0.3, 0.16, 0.16, 0)
    }
    for (const x of [-10.4, 0, 10.4]) portal(x, -20, 3.6, rackY, true)
    for (const z of [-7.4, 0, 7.4]) portal(20, z, 3.6, rackY, false)
    for (const z of [-4.4, 2, 8.4]) portal(-20, z, 3.6, rackY, false)
  }

  // --------------------------- meso: reactor containment frame (fills the 8.4 m collision box)
  {
    const y0 = REACTOR_BASE_Y
    const y1 = 9.6
    const h = y1 - y0
    const c = 3.9
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox('steelDark', sx * c, y0 + h / 2, sz * c, 0.44, h, 0.44, 0)
        addCyl('steelBright', sx * 2.75, y0 + (9.1 - y0) / 2, sz * 2.75, 0.17, 9.1 - y0)
      }
    }
    for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      addBox('steelDark', ax * c, y0 + h / 2, az * c, ax ? 0.3 : 0.3, h, 0.3, 0)
      // cyan status bar on the outer face of every mullion
      addBox('glowCyan', ax * (c + 0.19), 4.7, az * (c + 0.19), ax ? 0.06 : 0.22, 5.2, ax ? 0.22 : 0.06, 0)
    }
    for (const y of [1.9, 4.1, 6.3, 8.5]) {
      for (const s of [-1, 1]) {
        addBox('steelDark', 0, y, s * c, c * 2, 0.26, 0.24, 0)
        addBox('steelDark', s * c, y, 0, 0.24, 0.26, c * 2, 0)
      }
    }
    // hazard band and the mounting collar that closes the plinth socket under the vessel
    for (const s of [-1, 1]) {
      addBox('hazardYellow', 0, 2.05, s * (c + 0.14), c * 2 - 0.6, 0.18, 0.06, 0)
      addBox('hazardYellow', s * (c + 0.14), 2.05, 0, 0.06, 0.18, c * 2 - 0.6, 0)
    }
    addCyl('steelDark', 0, 0.54, 0, 2.45, 0.52)
    addCyl('steelBright', 0, REACTOR_BASE_Y + 0.03, 0, 1.95, 0.06)
  }

  // ------------------------------------------------------ meso: platform railings
  const railSize = tpl('prop_rail_segment').size
  const railRun = (ax, az, bx, bz, y, gaps) => {
    const dx = bx - ax
    const dz = bz - az
    const len = Math.hypot(dx, dz)
    const ux = dx / len
    const uz = dz / len
    const rot = Math.atan2(-dz, dx)
    const spans = []
    let start = 0
    const sorted = (gaps || []).slice().sort((p, q) => p[0] - q[0])
    for (const [g0, g1] of sorted) {
      if (g0 > start) spans.push([start, Math.min(g0, len)])
      start = Math.max(start, g1)
    }
    if (start < len) spans.push([start, len])
    for (const [s0, s1] of spans) {
      const spanLen = s1 - s0
      if (spanLen < 0.4) continue
      const n = Math.max(1, Math.round(spanLen / railSize.x))
      const segLen = spanLen / n
      for (let i = 0; i < n; i++) {
        const t = s0 + segLen * (i + 0.5)
        place('prop_rail_segment', ax + ux * t, y, az + uz * t, rot, segLen / railSize.x, 1, 1)
      }
      const mid = (s0 + s1) / 2
      addCollider(ax + ux * mid, az + uz * mid, spanLen, railSize.y, 0.12, rot, y)
    }
  }
  railRun(-11, -17.05, 11, -17.05, 3.6, [[2.6, 5.4], [16.6, 19.4]])
  railRun(-11, -22.95, 11, -22.95, 3.6, [])
  railRun(-10.95, -23, -10.95, -17, 3.6, [[1.5, 4.5]])
  railRun(10.95, -23, 10.95, -17, 3.6, [[1.5, 4.5]])
  railRun(17.05, -8, 17.05, 8, 3.6, [])
  railRun(22.95, -8, 22.95, 8, 3.6, [])
  railRun(17, -7.95, 23, -7.95, 3.6, [])
  railRun(17, 7.95, 23, 7.95, 3.6, [[1.5, 4.5]])
  railRun(-17.05, -5, -17.05, 9, 3.6, [])
  railRun(-22.95, -5, -22.95, 9, 3.6, [])
  railRun(-23, -4.95, -17, -4.95, 3.6, [[1.5, 4.5]])
  railRun(-23, 8.95, -17, 8.95, 3.6, [])

  // -------------------------------------------------------------- meso: hero props
  const propBox = (assetId, x, y, z, rotY) => {
    const size = tpl(assetId).size
    place(assetId, x, y, z, rotY)
    addCollider(x, z, size.x, size.y, size.z, rotY, y)
  }
  propBox('prop_coolant_tank_small', -2.2, 0, -7.3, 0)
  propBox('prop_coolant_tank_small', 2.2, 0, -7.3, 0)
  propBox('prop_coolant_tank_small', -2.2, 0, 7.3, 0)
  propBox('prop_coolant_tank_small', 2.2, 0, 7.3, 0)
  propBox('prop_coolant_tank_small', -8.2, 0, 24.2, 0)
  propBox('prop_coolant_tank_small', 8.2, 0, 24.2, 0)
  propBox('prop_generator_unit', 23.6, 0, -24.4, 0)
  propBox('prop_generator_unit', -24.9, 0, -24.2, Math.PI / 2)
  propBox('prop_control_console', 0, REACTOR_BASE_Y, 5.0, 0)
  propBox('prop_control_console', -20.6, 0, 17.4, Math.PI)
  propBox('prop_arc_fault_node', 14.0, 0, -9.6, 0.4)
  propBox('prop_arc_fault_node', 11.2, 0, -11.4, -0.6)
  propBox('prop_arc_fault_node', -14.2, 0, 5.8, 1.1)
  propBox('prop_floodlight_tower', -17, 0, 15, 122.9 * D2R)
  propBox('prop_floodlight_tower', 17, 0, -15, -57.1 * D2R)

  // ------------------------------------- micro: warning beacons + emissive lenses
  const BEACONS = [
    [-4.2, 9.885, 26.9], [4.2, 9.885, 26.9],
    [26.3, 4.5, -20], [-26.3, 4.5, 14],
    [-13.5, 9.09, -8], [13.5, 9.09, -8],
    [-3.9, 9.6, 3.9], [3.9, 9.6, 3.9]
  ]
  for (const [bx, by, bz] of BEACONS) {
    place('prop_warning_beacon', bx, by, bz, 0)
    lensMatrices.push(composeMatrix(bx, by + 0.33, bz, 0, 1, 1, 1))
  }

  // ------------------------------------ micro: drain channels and cable trays
  for (const s of [-1, 1]) {
    addBox('steelDark', s * 16.4, 0.02, 0, 19.2, 0.04, 0.46, 0)
    addBox('steelDark', 0, 0.02, s * 16.4, 0.46, 0.04, 19.2, 0)
  }
  addBox('rubber', 0, 0.05, -25.35, 30, 0.1, 0.32, 0)
  addBox('rubber', -25.35, 0.05, -4, 0.32, 0.1, 26, 0)
  addBox('rubber', 25.35, 0.05, 6, 0.32, 0.1, 24, 0)
  for (const s of [-1, 1]) {
    addBox('copper', s * 25.5, 0.16, -20, 0.12, 0.12, 11.6, 0)
    addBox('copper', s * 12.4, 0.16, -25.5, 24, 0.12, 0.12, 0)
  }

  // ------------------------------------------- micro: wind-reactive hazard pennants
  const PENNANTS = [
    [-11, 4.65, -16.9, 0.4], [11, 4.65, -16.9, -0.4],
    [-15, 8.4, -6.3, 0.2], [15, 8.4, -6.3, -0.2],
    [-17, 9.4, 14.3, 0.9], [17, 9.4, -14.3, -0.9]
  ]
  for (const [px, py, pz, ry] of PENNANTS) pennantMatrices.push(composeMatrix(px, py, pz, ry, 1, 1, 1))

  // ------------------------------------------------- micro: fastener packs (1.0x, never enlarged)
  {
    let seed = 20260420
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    const spots = []
    for (const cluster of (layout.cover_clusters || [])) {
      const cx = cluster.center[0]
      const cz = cluster.center[2]
      for (let i = 0; i < 2; i++) {
        const ang = rnd() * Math.PI * 2
        const rad = 2.5 + rnd() * 1.4
        spots.push([cx + Math.cos(ang) * rad, cz + Math.sin(ang) * rad])
      }
    }
    for (let i = 0; i < 16; i++) {
      const side = i % 4
      const t = -22 + (i / 16) * 44
      if (side === 0) spots.push([t, -25.1])
      else if (side === 1) spots.push([t, 25.1])
      else if (side === 2) spots.push([-25.1, t])
      else spots.push([25.1, t])
    }
    const FOREGROUND = [
      [0.6, 22.4], [-3.2, 6.4], [-6.2, -17.6], [5.2, -6.2],
      [17.6, 4.2], [-2.6, -17.2], [2.6, 14.4], [-13.4, -14.2]
    ]
    for (const [fx, fz] of FOREGROUND) {
      spots.push([fx + 0.5, fz + 0.4])
      spots.push([fx - 0.7, fz - 0.3])
    }
    for (const [sx, sz] of spots) place('micro_fasteners_pack', sx, floorY, sz, rnd() * Math.PI * 2)
  }

  // ------------------------------------------------------------- ground layer
  const TILE = 4
  const SLAB_SPAN = spanX + 0.4
  const SLAB_TEXTURE_M = 6
  const SLAB_ROUGHNESS = 0.5
  const plateTpl = tpl('arch_floor_plate_grate')
  const platePart = partBySlot('arch_floor_plate_grate', 1)
  const slabMat = platePart.material.clone()
  slabMat.name = 'level::wet_concrete_slab'
  slabMat.userData = { surface: 'concrete' }
  slabMat.metalnessMap = null
  slabMat.metalness = 0
  slabMat.aoMap = null
  slabMat.roughness = SLAB_ROUGHNESS
  for (const key of ['map', 'normalMap', 'roughnessMap']) {
    const src = platePart.material[key]
    if (!src) continue
    const copy = src.clone()
    copy.repeat.set(SLAB_SPAN / SLAB_TEXTURE_M, SLAB_SPAN / SLAB_TEXTURE_M)
    copy.needsUpdate = true
    slabMat[key] = copy
    disposables.push(copy)
  }
  disposables.push(slabMat)
  const slabGeo = new THREE.PlaneGeometry(SLAB_SPAN, SLAB_SPAN)
  slabGeo.rotateX(-Math.PI / 2)
  slabGeo.userData.walk = true
  disposables.push(slabGeo)
  const slab = new THREE.Mesh(slabGeo, slabMat)
  slab.name = 'Ground / wet concrete slab'
  slab.position.set(0, floorY - 0.06, 0)
  slab.userData.bareFloor = true
  slab.matrixAutoUpdate = false
  slab.updateMatrix()
  scene.add(slab)
  groundMeshes.push(slab)

  // 4 m floor-plate modules; the plinth footprint and the authored puddle basins stay bare concrete.
  const PUDDLES = (layout.wetMap?.puddles || []).map(p => ({ x: p.center[0], z: p.center[1], r: p.radius_m }))
  const BARE_PADDING = 0.8
  const tileCount = Math.round(spanX / TILE)
  let bareCells = 0
  for (let ix = 0; ix < tileCount; ix++) {
    for (let iz = 0; iz < tileCount; iz++) {
      const cx = minX + TILE * (ix + 0.5)
      const cz = minZ + TILE * (iz + 0.5)
      if (Math.abs(cx) <= 6 && Math.abs(cz) <= 6) continue
      let bare = false
      for (const puddle of PUDDLES) {
        if (Math.hypot(cx - puddle.x, cz - puddle.z) <= puddle.r + BARE_PADDING) { bare = true; break }
      }
      if (bare) { bareCells++; continue }
      place('arch_floor_plate_grate', cx, floorY - plateTpl.size.y, cz, 0)
    }
  }
  for (const part of plateTpl.parts) part.material.aoMap = null

  // --------------------------------------------- reactor core emissive mask
  const vesselPart = partBySlot('hero_reactor_vessel', 0)
  const cyanMask = buildCyanEmissiveMask(vesselPart.material.map)
  if (cyanMask) {
    vesselPart.material.emissive = new THREE.Color(0x39e6ff)
    vesselPart.material.emissiveMap = cyanMask
    vesselPart.material.emissiveIntensity = 8
    vesselPart.material.needsUpdate = true
    disposables.push(cyanMask)
  }

  // ------------------------------------------- static cell construction (macro/meso)
  const TRANSPARENT_SLOTS = new Set(['prop_floodlight_tower::slot_0_5', 'prop_generator_unit::slot_0_1'])
  for (const [assetId, matrices] of placements) {
    const template = tpl(assetId)
    if (!template || !matrices.length) continue
    const isGround = assetId === 'arch_floor_plate_grate'
    const cellSize = isGround ? 52 : 26
    for (const part of template.parts) {
      const geometry = part.geometry
      if (!Array.isArray(geometry.userData.detailShape)) {
        if (!geometry.boundingBox) geometry.computeBoundingBox()
        const ext = geometry.boundingBox.getSize(new THREE.Vector3())
        geometry.userData.detailShape = [ext.x, ext.y, ext.z, 0]
      }
      if (TRANSPARENT_SLOTS.has(part.material.name)) {
        for (const matrix of matrices) {
          const mesh = new THREE.Mesh(geometry, part.material)
          mesh.name = assetId + ' / transparent slot ' + part.slot
          mesh.matrixAutoUpdate = false
          mesh.matrix.copy(matrix)
          mesh.matrixWorldNeedsUpdate = true
          scene.add(mesh)
        }
        continue
      }
      const built = createStaticCells(geometry, part.material, matrices, cellSize)
      built.group.name = assetId + ' / slot ' + part.slot
      scene.add(built.group)
      staticGroups.push(built)
      if (isGround) for (const cell of built.cells) groundMeshes.push(cell)
      if (assetId === 'arch_reactor_plinth' || assetId === 'hero_reactor_vessel') {
        for (const cell of built.cells) spillReceivers.push(cell)
      }
    }
  }

  // ------------------------------------------- static cell construction (procedural)
  const pennantMat = new THREE.MeshStandardMaterial({
    name: 'level::hazard_pennant', color: 0xc8901a, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide
  })
  pennantMat.userData.surface = 'paint'
  disposables.push(pennantMat)
  const bankJobs = []
  for (const key of Object.keys(boxBank)) if (boxBank[key].length) bankJobs.push([unitBox, MATS[key], boxBank[key], 'box_' + key])
  for (const key of Object.keys(cylBank)) if (cylBank[key].length) bankJobs.push([unitCyl, MATS[key], cylBank[key], 'cyl_' + key])
  if (pennantMatrices.length) bankJobs.push([pennantGeo, pennantMat, pennantMatrices, 'pennants'])
  if (lensMatrices.length) bankJobs.push([lensGeo, MATS.glowRed, lensMatrices, 'beacon_lenses'])
  for (const [geometry, material, matrices, label] of bankJobs) {
    const built = createStaticCells(geometry, material, matrices, 26)
    built.group.name = 'procedural::' + label
    scene.add(built.group)
    staticGroups.push(built)
  }

  // ------------------------------------------------------------------ local lights
  // Every fixture stays visible = true forever; only .intensity is modulated by the beacon pulse,
  // so NUM_POINT_LIGHTS never changes and Lookdev never recompiles mid-combat.
  const lightRoot = new THREE.Group()
  lightRoot.name = 'level::local_lights'
  scene.add(lightRoot)
  const pulses = []
  const addPoint = (color, intensity, distance, x, y, z, phase) => {
    const light = new THREE.PointLight(color, intensity, distance, 2)
    light.position.set(x, y, z)
    light.visible = true
    lightRoot.add(light)
    if (phase !== undefined) pulses.push({ light, base: intensity, phase })
    return light
  }
  const addSpot = (color, intensity, distance, angle, x, y, z, tx, ty, tz) => {
    const light = new THREE.SpotLight(color, intensity, distance, angle, 0.45, 2)
    light.position.set(x, y, z)
    light.target.position.set(tx, ty, tz)
    light.visible = true
    lightRoot.add(light)
    lightRoot.add(light.target)
    return light
  }
  // cold industrial key: reactor core + open-bay top light + three open-hall fills.
  // Every fill sits at least 3 m from any surface so no fixture blows out its neighbour.
  addPoint(0x39e6ff, 380, 30, 0, REACTOR_CORE_Y, 0)
  addPoint(0x8fe9ff, 200, 24, 0, 12.4, 0)
  addPoint(0xcfe6f5, 130, 20, 12.5, 6.2, 0)
  addPoint(0xcfe6f5, 130, 20, -12.5, 6.2, 2)
  // warm work light under the north gallery deck (cold/warm contrast for G06)
  addPoint(0xffb46b, 34, 9, 0, 1.6, -22.3)
  // warning red: south gate, east door, west door (all pulsed)
  addPoint(0xff2a1e, 160, 18, 0, 8.6, 23, 0)
  addPoint(0xff2a1e, 150, 15, 23, 5.2, -20, 1.7)
  addPoint(0xff2a1e, 150, 15, -23, 5.2, 14, 3.1)
  // floodlight towers aimed across the reactor bay
  addSpot(0xdbeaf7, 1400, 36, 0.62, -16.27, 10.1, 15.08, 0, 1, 4)
  addSpot(0xdbeaf7, 1400, 36, 0.62, 16.27, 10.1, -15.08, 0, 1, -4)

  const passes = [{
    id: 'project.beacon-pulse',
    order: 10,
    render(frame, next) {
      const t = frame.time
      for (let i = 0; i < pulses.length; i++) {
        const pulse = pulses[i]
        pulse.light.intensity = pulse.base * (0.78 + 0.22 * Math.sin(5.2 * t + pulse.phase))
      }
      next()
    }
  }]
  // ------------------------------------------------------------------- bindings
  const wetTex = createWetTextures({
    size: 512,
    seed: 42,
    bounds,
    puddles: PUDDLES.map(p => ({ center: [p.x, p.z], radius: p.r })),
    dryZones: SHELTERED_RECTS
  })
  disposables.push(wetTex.surface, wetTex.detail, wetTex.fallback)

  const wetMap = {
    bounds: new THREE.Vector4(minX, minZ, spanX, spanZ),
    height: floorY,
    surface: wetTex.surface,
    detail: wetTex.detail,
    fallback: wetTex.fallback
  }

  // Open sky above the hall; the three decks shelter the ground below 3.2 m.
  const catchment = {
    height: floorY,
    extent: new THREE.Vector4(minX, minZ, spanX, spanZ),
    roof: { minX: 0, minZ: 0, maxX: 0, maxZ: 0, height: floorY + 3.2 },
    onPlate: (x, z) => x >= minX && x <= bounds[2] && z >= minZ && z <= bounds[3],
    sheltered: (x, z) => {
      for (let i = 0; i < SHELTERED_RECTS.length; i++) {
        const rect = SHELTERED_RECTS[i]
        if (x >= rect[0] && x <= rect[2] && z >= rect[1] && z <= rect[3]) return true
      }
      return false
    }
  }

  // E04 spill baffles: the four cover pieces that actually shadow the reactor bounce.
  const blockers = [
    boxFromSpec([0, 0, -13], [3.2, 2.2, 0.6], 0),
    boxFromSpec([0, 0, 13.4], [3.2, 2.2, 0.6], 0),
    boxFromSpec([0, 0, 20.6], [3.2, 2.2, 0.6], 0),
    boxFromSpec([9.2, 0, -9.2], [2.4, 2.2, 2.4], 0)
  ]

  const emitters = [
    { center: new THREE.Vector3(0, REACTOR_CORE_Y, 1.9), normal: new THREE.Vector3(0, 0, 1), tint: new THREE.Color(0x39e6ff), radius: 1.5, gain: 2.2 },
    { center: new THREE.Vector3(0, 9.6, 25.6), normal: new THREE.Vector3(0, 0, -1), tint: new THREE.Color(0xff2a1e), radius: 0.7, gain: 1.7 },
    { center: new THREE.Vector3(26.45, 1.52, -18.73), normal: new THREE.Vector3(-1, 0, 0), tint: new THREE.Color(0x2effd0), radius: 0.35, gain: 1.2 },
    { center: new THREE.Vector3(-26.45, 1.52, 12.73), normal: new THREE.Vector3(1, 0, 0), tint: new THREE.Color(0x2effd0), radius: 0.35, gain: 1.2 }
  ]

  const bindings = {
    bounds,
    floor: floorY,
    ground: groundMeshes,
    wetMap,
    catchment,
    lights: {
      lights: {
        center: new THREE.Vector3(0, floorY + 2, 0),
        span: 52,
        staticCasters: true,
        fixedShadow: { width: 78, depth: 156, resolution: 2048 }
      },
      receivers: [
        { center: new THREE.Vector3(0, floorY, 0), normal: new THREE.Vector3(0, 1, 0), span: 52, bias: 0.04, tolerance: 0.13 }
      ]
    },
    spill: { origin: new THREE.Vector3(0, REACTOR_CORE_Y, 0), receivers: spillReceivers, blockers },
    emitters,
    beams: {
      source: [0, 14, 0],
      aim: [0, 0.4, 0],
      light: [0.22, 0.9, 1.0],
      haze: [0.3, 0.42, 0.5],
      bounds: [-26, -26, 26, 26],
      floor: floorY,
      field: [0, 3.5, 0],
      extent: [52, 7, 52]
    },
    heat: { core: new THREE.Vector3(0, 9.4, 0) }
  }

  // The probe must be explicit: createBProfile otherwise captures at the camera origin inside the plinth.
  const foundation = {
    localProbe: {
      position: new THREE.Vector3(0, 2.4, 10),
      radius: 16,
      size: 128,
      strength: 0.5,
      zones: [
        { position: new THREE.Vector3(0, 1.7, -20), radius: 6, size: 128, strength: 0.6 },
        { position: new THREE.Vector3(20, 1.7, 0), radius: 5.5, size: 128, strength: 0.6 },
        { position: new THREE.Vector3(-20, 1.7, 2), radius: 5.5, size: 128, strength: 0.6 }
      ]
    }
  }

  // ------------------------------------------------------------------ collision
  const collision = await loader.loadCollisionWorld()
  const colliders = [...collision.wallBoxes, ...extraColliders]
  const walkMeshes = [slab, ...collision.walkMeshes]
  const shootableMeshes = [slab, ...collision.coverMeshes, ...collision.walkMeshes]

  return {
    scene,
    bindings,
    foundation,
    passes,
    colliders,
    walkMeshes,
    shootableMeshes,
    stats: { bareCells, tileCount, lights: lightRoot.children.length },
    getMaterialQuotas: () => computeMaterialQuotas(scene),
    dispose() {
      for (const built of staticGroups) built.dispose()
      for (const item of disposables) {
        if (item && typeof item.dispose === 'function') item.dispose()
      }
      for (const entry of templates) {
        for (const part of entry[1].parts) {
          part.geometry.dispose()
          part.material.dispose()
        }
      }
      scene.clear()
    }
  }
}
