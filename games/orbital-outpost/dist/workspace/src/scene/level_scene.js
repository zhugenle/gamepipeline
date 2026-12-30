/**
 * S04 · 环星前哨「七号停机坪」三层高密布景装配（纯标准 Three.js r187，零本地渲染 SDK）
 *
 * Macro：天穹 / 环星 / 22m 轨道发动机 / 5m 防爆围墙 / 闸门 / 码头 / 栈桥
 * Meso ：登陆艇 / 集装箱 / 储罐 / 泵撬 / 掩体簇 K1-K15 / 自建扶壁 / 门厅 / 灯具
 * Micro：甲板砖边框与嵌条 / 走道踏板 / 同心嵌环 / 排水格栅 / 电缆沟盖板 / 掩体垫板 / 水洼 / 紧固件
 *
 * 关键约束：
 * - 零 @prism/lookdev / @prism/vfx / ui-kits 导入，只用标准 three + three/addons/
 * - 所有自建结构均为真实比例带倒角几何（RoundedBoxGeometry / ExtrudeGeometry bevel）
 * - 局部光源全部常亮（visible 恒为 true），只调 intensity，避免 NUM_POINT_LIGHTS 重编译
 * - 静态网格按材质合并合批（mergeGeometries），降低 draw call
 */

import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import nativePreset from '../render/lookdev_preset.json' with { type: 'json' }
import { createAssetLoader, resolveProjectUrl } from './asset_loader.js'
import {
  createWetTextures,
  createDustAlbedoTexture,
  prepareFirstPersonViewmodel
} from '../render/lookdev_setup.js'
import {
  createStructureMaterials,
  PadStructureBuilder,
  buildDeckStructures,
  buildPerimeterDressing,
  buildGateDressing,
  buildGateDebris
} from './pad_structures.js'
import {
  createHdrSkyEnvironment,
  createSkyDome,
  orientRingedPlanet,
  createPlasmaColumn,
  createGlowBillboard,
  createSporeField,
  createGroundDust,
  createPlanetMaterial,
  createRingMaterial
} from './pad_fx.js'

const BOUNDS = [-24, -20, 24, 20]
const FLOOR_Y = 0
const ENGINE_SCALE = 0.87
const ENGINE_POS = [0, 1.2, -13.5]
const ENGINE_BASE_CENTER_Z = -14.3
const NOZZLE_WORLD = [0, 20.0, -14.46]

const ARCH = [
  'arch_pad_deck_tile',
  'arch_perimeter_wall_module',
  'arch_perimeter_wall_module_b',
  'arch_perimeter_wall_module_c',
  'arch_engine_plinth',
  'arch_west_cargo_dock',
  'arch_east_gantry_gallery',
  'arch_plinth_ramp',
  'arch_dock_ramp',
  'arch_dock_stair',
  'arch_gantry_stair',
  'arch_catwalk_bridge',
  'arch_bridge_ramp_short',
  'arch_bridge_ramp_long',
  'arch_breach_gate',
  'sky_ringed_planet'
]

const PROPS = [
  'prop_crate_stack',
  'prop_coolant_tank_horizontal',
  'prop_coolant_pylon',
  'prop_coolant_pipe_run',
  'prop_container_20ft',
  'prop_cable_drum',
  'prop_antenna_mast',
  'prop_ammo_pallet',
  'prop_generator_skid',
  'prop_floodlight_mast',
  'prop_equipment_rack',
  'prop_fuel_tank_vertical',
  'prop_fuel_bowser',
  'prop_engine_control_console',
  'prop_spore_pod_cluster',
  'prop_rock_spire',
  'prop_pump_skid',
  'prop_jersey_barrier',
  'prop_micro_fasteners_pack',
  'prop_hazard_beacon',
  'prop_tow_tractor'
]

const HERO = [
  'hero_orbital_engine_core',
  'vehicle_supply_lander',
  'weapon_primary_rail_rifle',
  'fp_arms_rig',
  'enemy_drill_crawler',
  'enemy_mining_hauler',
  'enemy_survey_drone',
  'enemy_boss_deepcore_rig'
]

/** 掩体簇 K1-K15（坐标 / 旋转 / 高度来自 design/level_layout.json，硬编码以保证 dist/ 独立运行） */
const PROP_PLACEMENTS = [
  ['prop_jersey_barrier', -3.5, 0, 15.2, 0, 'k1'],
  ['prop_jersey_barrier', 3.5, 0, 15.2, 0, 'k1'],
  ['prop_hazard_beacon', 6.6, 0, 16.4, 0],
  ['prop_crate_stack', -3, 0, 13.2, 0],
  ['prop_floodlight_mast', -15.2, 0, 17.6, 0],
  ['prop_tow_tractor', 3.5, 0, 2.6, 0],
  ['prop_ammo_pallet', -4.5, 0, 2.2, 0],
  ['prop_cable_drum', -1.5, 0, 9.5, 0],
  ['prop_coolant_tank_horizontal', 5.5, 0, 9.5, 0],
  ['prop_pump_skid', 12.5, 0, 9.5, 0],
  ['prop_coolant_pipe_run', 9.4, 0, 9.5, 0],
  ['prop_container_20ft', -13, 0, -4, 90],
  ['prop_crate_stack', -12.5, 0, 2.5, 0],
  ['prop_crate_stack', -6.8, 0, -5.2, 0],
  ['prop_generator_skid', 6.5, 0, -5, 0],
  ['prop_fuel_bowser', 11.5, 0, 2, 90],
  ['prop_jersey_barrier', 12.5, 0, -5.5, 0],
  ['prop_floodlight_mast', 14.6, 0, -7, 0],
  ['prop_ammo_pallet', -3.4, 0, -6.2, 0],
  ['prop_ammo_pallet', 3.6, 0, -6.2, 0],
  ['prop_pump_skid', -13, 0, -10.5, 90],
  ['prop_container_20ft', -18.5, 0, -16.5, 0],
  ['prop_coolant_pipe_run', -10, 0, -17, 0],
  ['prop_fuel_tank_vertical', 12.5, 0, -17.2, 0],
  ['prop_crate_stack', 13.5, 0, -9, 0],
  ['prop_container_20ft', 19, 0, -17, 0],
  ['prop_fuel_tank_vertical', -18.2, 0, 17.2, 0],
  ['prop_jersey_barrier', -11, 0, 15.5, 0],
  ['prop_jersey_barrier', 17, 0, 17, 0],
  ['prop_crate_stack', 10, 0, 15.5, 0],
  ['prop_crate_stack', 17.5, 0, 15.2, 0],
  ['prop_crate_stack', 19, 0, 0, 0],
  ['prop_equipment_rack', 18, 0, -6, 90],
  ['prop_coolant_pipe_run', 20.8, 0, -2, 0],
  ['prop_pump_skid', 18.5, 0, 8, 90],
  ['prop_container_20ft', -21, 1.8, 3, 90],
  ['prop_crate_stack', -21, 1.8, -3.5, 0],
  ['prop_jersey_barrier', -19.5, 1.8, 7.2, 0],
  ['prop_crate_stack', -21.3, 1.8, 10.2, 0],
  ['prop_crate_stack', -21.5, 1.8, -12.5, 0],
  ['prop_equipment_rack', 17.2, 3.6, 4, 0],
  ['prop_ammo_pallet', 21, 3.6, -4, 90],
  ['prop_ammo_pallet', 17.2, 3.6, -7.5, 90],
  ['prop_engine_control_console', 0, 1.2, -9.6, 0],
  ['prop_coolant_pylon', 5.2, 1.2, -9.5, 0],
  ['prop_coolant_pylon', -5.2, 1.2, -9.5, 0]
]

/** 墙外天际线：赤铁矿岩柱 + 天线阵列（不投影，避免把北侧阴影压进场地） */
const OUTSIDE_DRESSING = [
  ['prop_rock_spire', -31, 0, -31, 20, 1.0],
  ['prop_rock_spire', 29, 0, -35, 130, 1.15],
  ['prop_rock_spire', -38, 0, 2, 250, 0.9],
  ['prop_rock_spire', 36, 0, 8, 75, 1.05],
  ['prop_rock_spire', 6, 0, -44, 200, 1.25],
  ['prop_rock_spire', -14, 0, -42, 310, 1.1],
  ['prop_rock_spire', 34, 0, 30, 15, 0.95],
  ['prop_rock_spire', -34, 0, 28, 160, 1.0],
  ['prop_antenna_mast', -21, 0, -22.6, 0, 1.0],
  ['prop_antenna_mast', 20.5, 0, -23.2, 40, 1.0],
  ['prop_antenna_mast', -26.5, 0, -8, 90, 1.0],
  ['prop_antenna_mast', 26.8, 0, 3, 90, 1.0],
  ['prop_antenna_mast', 2.5, 0, -24.5, 0, 1.0]
]

const SPORE_PODS = [
  [-22.2, 0, -17.4, 30],
  [-21.7, 0, 8.6, 110],
  [22.2, 0, -12.8, 200],
  [-8.7, 0, 18.2, 45],
  [9.5, 0, 18.1, 135],
  [14.9, 0, -18.3, 320]
]

const PUDDLES = [
  { center: [5.6, -6.6], radius: 2.2 },
  { center: [-6.2, -6.9], radius: 1.8 },
  { center: [11.6, 11.6], radius: 1.6 },
  { center: [18.9, 4.6], radius: 1.4 },
  { center: [-13.4, -8.4], radius: 1.5 }
]

/** 常亮局部光源（PointLight，decay 2）：[name, x, y, z, color, intensity, distance] */
const LIGHT_SPECS = [
  ['ring_center', 0, 13.5, -13.5, '#9fe8ff', 180, 42],
  ['nozzle_glow', 0, 21.5, -14.4, '#8fe4ff', 240, 48],
  ['engine_face', 0, 9, -3, '#b8f0ff', 60, 30],
  ['pylon_w', -6.5, 2.2, -10.6, '#ff9a5a', 16, 14],
  ['pylon_e', 6.5, 2.2, -10.6, '#ff9a5a', 16, 14],
  ['flood_sw', -15.2, 7.1, 17.6, '#ffe2c4', 90, 32],
  ['flood_ne', 14.6, 7.1, -7.0, '#ffe2c4', 90, 32],
  ['flood_se', 10.5, 4.6, 18.3, '#ffe2c4', 50, 20],
  ['gate_w', -7.25, 6.4, 18.5, '#ff4a36', 36, 18],
  ['gate_e', 7.25, 6.4, 18.5, '#ff4a36', 36, 18],
  ['gallery_under_n', 19, 2.9, -4.5, '#cfe4ff', 16, 14],
  ['gallery_under_s', 19, 2.9, 6.0, '#cfe4ff', 16, 14],
  ['gallery_deck', 19, 6.5, 2.0, '#ffd2a8', 14, 13],
  ['generator_ne', 6.5, 1.9, -3.9, '#ffb86b', 9, 9],
  ['col_lamp_n', 15.2, 3.0, -3.7, '#ffe6c8', 14, 14],
  ['col_lamp_s', 15.2, 3.0, 8.3, '#ffe6c8', 14, 14],
  ['dock_lamp_n', -15.4, 1.5, -6.0, '#ffd9b0', 9, 10],
  ['dock_lamp_s', -15.4, 1.5, 6.0, '#ffd9b0', 9, 10],
  ['boss_core', 0.2, 3.0, 12.4, '#ff5a2a', 0, 26],
  ['enemy_weak', 0, 1.2, 13.5, '#ff6a2a', 0, 14]
]

const SHOTS = [
  { id: 'G01', position: [7.4, 1.68, 17.2], target: [0.5, 6.5, -13], fov: 62 },
  { id: 'G02', position: [2.5, 1.68, 6.5], target: [-1.2, 2.2, -8], fov: 55, viewmodel: true },
  { id: 'G03', position: [0, 1.68, -3.2], target: [0, 1.6, 18], fov: 68 },
  { id: 'G04', position: [-18.5, 3.48, 9.5], target: [2, 1, -3], fov: 66 },
  { id: 'G05', position: [19, 5.28, 8], target: [-4, 2.2, -11], fov: 64 },
  { id: 'G06', position: [17.2, 1.68, 6.5], target: [-2, 3, -9], fov: 60 },
  { id: 'G07', position: [-2.4, 1.68, 3.4], target: [0.4, 3.8, 16.5], fov: 70 },
  { id: 'G08', position: [5.6, 1.68, -2.6], target: [0, 7.5, -14], fov: 72 }
]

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

function modelPath(id) {
  const dir = ARCH.includes(id) ? 'arch' : PROPS.includes(id) ? 'props' : 'hero'
  return `assets/models/${dir}/${id}.glb`
}

const texStatsCache = new Map()
function textureChannelStats(tex) {
  if (!tex || !tex.image) return null
  if (texStatsCache.has(tex.uuid)) return texStatsCache.get(tex.uuid)
  let out = null
  try {
    const size = 32
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(tex.image, 0, 0, size, size)
    const px = ctx.getImageData(0, 0, size, size).data
    let g = 0
    let b = 0
    for (let i = 0; i < px.length; i += 4) {
      g += px[i + 1]
      b += px[i + 2]
    }
    out = { g: g / (size * size * 255), b: b / (size * size * 255) }
  } catch {
    out = null
  }
  texStatsCache.set(tex.uuid, out)
  return out
}

function pickMaterial(gltf, pred) {
  let found = null
  gltf.scene.traverse(n => {
    if (found || !n.isMesh) return
    const m = n.material
    if (m && !Array.isArray(m) && pred(m)) found = m
  })
  return found
}

function place(root, { x = 0, y = 0, z = 0, rotY = 0, scale = 1, cast = true, receive = true, name = null, keep = false } = {}) {
  if (!keep) {
    root.position.set(x, y, z)
    root.rotation.y = rotY
  }
  if (scale !== 1) root.scale.setScalar(scale)
  if (name) root.name = name
  root.traverse(n => {
    if (!n.isMesh) return
    n.castShadow = cast
    n.receiveShadow = receive
  })
  return root
}

/** 按 x 平面裁剪几何（Sutherland-Hodgman，插值全部顶点属性），用于撕开闸门门扇。 */
function clipGeometryX(geo, cutAt, keepGreater) {
  const src = geo.index ? geo.toNonIndexed() : geo.clone()
  const names = Object.keys(src.attributes)
  const attrs = names.map(k => src.attributes[k])
  const out = names.map(() => [])
  const P = src.attributes.position
  const tri = [0, 1, 2].map(() => {
    const v = {}
    names.forEach((k, ai) => {
      const a = attrs[ai]
      v[k] = Array.from({ length: a.itemSize }, (_, c) => a.array[c])
    })
    return v
  })
  const push = v => names.forEach((k, ai) => { for (const c of v[k]) out[ai].push(c) })
  for (let t = 0; t < P.count; t += 3) {
    names.forEach((k, ai) => {
      const a = attrs[ai]
      for (let i = 0; i < 3; i++) {
        const base = (t + i) * a.itemSize
        for (let c = 0; c < a.itemSize; c++) tri[i][k][c] = a.array[base + c]
      }
    })
    const cut = cutAt((tri[0].position[1] + tri[1].position[1] + tri[2].position[1]) / 3)
    const inside = tri.map(v => (keepGreater ? v.position[0] >= cut : v.position[0] <= cut))
    if (inside.every(Boolean)) {
      push(tri[0])
      push(tri[1])
      push(tri[2])
      continue
    }
    if (!inside.some(Boolean)) continue
    const poly = []
    for (let i = 0; i < 3; i++) {
      const a = tri[i]
      const b = tri[(i + 1) % 3]
      const ia = inside[i]
      const ib = inside[(i + 1) % 3]
      if (ia) poly.push(a)
      if (ia !== ib) {
        const k = (cut - a.position[0]) / (b.position[0] - a.position[0])
        const v = {}
        names.forEach(name => {
          v[name] = a[name].map((av, c) => av + (b[name][c] - av) * k)
        })
        poly.push(v)
      }
    }
    for (let i = 1; i + 1 < poly.length; i++) {
      push(poly[0])
      push(poly[i])
      push(poly[i + 1])
    }
  }
  const res = new THREE.BufferGeometry()
  names.forEach((k, ai) => {
    const size = attrs[ai].itemSize
    res.setAttribute(k, new THREE.BufferAttribute(new Float32Array(out[ai]), size))
  })
  src.dispose()
  return res
}

/** 按 x 符号拆分单网格（第一人称手臂左右分离摆放）。 */
function splitMeshByX(mesh) {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
  const names = Object.keys(src.attributes)
  const attrs = names.map(k => src.attributes[k])
  const P = src.attributes.position
  const buckets = { left: names.map(() => []), right: names.map(() => []) }
  for (let t = 0; t < P.count; t += 3) {
    const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3
    const bucket = cx >= 0 ? buckets.right : buckets.left
    for (let i = 0; i < 3; i++) {
      names.forEach((k, ai) => {
        const a = attrs[ai]
        const base = (t + i) * a.itemSize
        for (let c = 0; c < a.itemSize; c++) bucket[ai].push(a.array[base + c])
      })
    }
  }
  const build = bucket => {
    const g = new THREE.BufferGeometry()
    names.forEach((k, ai) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(bucket[ai]), attrs[ai].itemSize)))
    return g
  }
  const out = { left: build(buckets.left), right: build(buckets.right) }
  src.dispose()
  return out
}

/** 静态网格按材质合并（烘焙世界矩阵），大幅降低 draw call；含倒角来源的合批标记 beveled。 */
function mergeStaticMeshes(nodes, scene, disposables) {
  const groups = new Map()
  for (const node of nodes) {
    if (node.isInstancedMesh || node.isSkinnedMesh) continue
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    if (mats.length !== 1 || !mats[0]) continue
    const geo = node.geometry
    if (!geo?.attributes?.position || !geo.attributes.normal || !geo.attributes.uv) continue
    node.updateMatrixWorld(true)
    const key = `${mats[0].uuid}|${node.castShadow ? 1 : 0}|${node.receiveShadow ? 1 : 0}`
    if (!groups.has(key)) {
      groups.set(key, { material: mats[0], cast: node.castShadow, receive: node.receiveShadow, items: [] })
    }
    groups.get(key).items.push(node)
  }
  const merged = []
  for (const g of groups.values()) {
    if (g.items.length < 2) continue
    const allIndexed = g.items.every(n => !!n.geometry.index)
    const hasUv1 = g.items.every(n => !!n.geometry.attributes.uv1)
    const beveled = g.items.some(n => {
      const t = n.geometry.type
      return t === 'RoundedBoxGeometry' || (t === 'ExtrudeGeometry' && n.geometry.parameters?.bevelEnabled === true)
    })
    const geos = []
    for (const n of g.items) {
      let geo = n.geometry.clone()
      if (!allIndexed) geo = geo.toNonIndexed()
      if (geo.attributes.tangent) geo.deleteAttribute('tangent')
      if (!hasUv1 && geo.attributes.uv1) geo.deleteAttribute('uv1')
      geo.applyMatrix4(n.matrixWorld)
      geos.push(geo)
    }
    const out = mergeGeometries(geos, false)
    for (const geo of geos) geo.dispose()
    if (!out) continue
    const mesh = new THREE.Mesh(out, g.material)
    mesh.name = `static::${g.material.name || g.material.uuid.slice(0, 6)}`
    mesh.castShadow = g.cast
    mesh.receiveShadow = g.receive
    mesh.userData = { ...(g.items[0].userData || {}), mergedStatic: true, beveled }
    scene.add(mesh)
    disposables.push(out)
    for (const n of g.items) n.parent?.remove(n)
    merged.push(mesh)
  }
  return merged
}

function ensureWorldUv1(scene, period = 12) {
  const v = new THREE.Vector3()
  scene.traverse(node => {
    if (!node.isMesh || node.isInstancedMesh) return
    const mat = node.material
    if (Array.isArray(mat) || !mat?.userData?.deckPlate) return
    if (node.geometry.attributes.uv1) return
    const pos = node.geometry.attributes.position
    node.updateMatrixWorld(true)
    const uv1 = new Float32Array(pos.count * 2)
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld)
      uv1[i * 2] = v.x / period
      uv1[i * 2 + 1] = v.z / period
    }
    node.geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
  })
}

export async function buildLevelScene({ camera = null, levelLayout = {} } = {}) {
  const scene = new THREE.Scene()
  const disposables = []
  const theme = nativePreset.theme || {}
  const bounds = levelLayout.bounds || BOUNDS
  const floorY = Number.isFinite(levelLayout.floor) ? levelLayout.floor : FLOOR_Y
  const staticRoots = []
  const pointLights = {}

  // ---------------------------------------------------------------- 天穹 / 环境
  const planetCfg = theme.planet || {}
  const el = THREE.MathUtils.degToRad(Number(planetCfg.elevationDeg ?? 20))
  const bearing = THREE.MathUtils.degToRad(Number(planetCfg.bearingDeg ?? 0))
  const planetDistance = 348 / Math.tan(THREE.MathUtils.degToRad(Number(planetCfg.angularRadiusDeg ?? 16)))
  const planetPos = [
    Math.sin(bearing) * Math.cos(el) * planetDistance,
    Math.sin(el) * planetDistance,
    -Math.cos(bearing) * Math.cos(el) * planetDistance
  ]
  const viewDir = new THREE.Vector3(planetPos[0], planetPos[1], planetPos[2]).normalize()
  const plasmaDir = new THREE.Vector3(0, 0.62, -0.78).normalize()
  const tilt = THREE.MathUtils.degToRad(Number(planetCfg.ringTiltDeg ?? 18))
  const e2 = new THREE.Vector3(0, Math.cos(el), Math.sin(el))
  const ringTargetNormal = new THREE.Vector3(-Math.sin(tilt), 0, 0)
    .add(e2.clone().multiplyScalar(Math.cos(tilt)))
    .multiplyScalar(Math.cos(tilt))
    .add(viewDir.clone().multiplyScalar(-Math.sin(tilt)))
    .normalize()

  const hdrEnv = createHdrSkyEnvironment({ planetDir: viewDir.toArray(), plasmaDir: plasmaDir.toArray() })
  disposables.push(hdrEnv)
  scene.environment = hdrEnv
  scene.environmentIntensity = Number(nativePreset.environmentIntensity ?? 1.85)
  scene.background = new THREE.Color(nativePreset.atmosphere?.background || '#170a0c')
  scene.fog = new THREE.FogExp2(nativePreset.fog?.color || '#3a1616', Number(nativePreset.fog?.density ?? 0.011))

  // ---------------------------------------------------------------- 资产加载
  const loader = createAssetLoader()
  const ids = [...ARCH, ...PROPS, ...HERO]
  const lib = {}
  await Promise.all(ids.map(async id => { lib[id] = await loader.loadGlb(modelPath(id)) }))
  const clone = id => lib[id].scene.clone(true)

  const texLoader = new THREE.TextureLoader()
  const loadTex = (rel, srgb) => texLoader.loadAsync(resolveProjectUrl(rel)).then(t => {
    t.wrapS = THREE.RepeatWrapping
    t.wrapT = THREE.RepeatWrapping
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    t.anisotropy = 8
    return t
  })
  const [treadAlbedo, treadNormal, treadOrm, regAlbedo, regNormal, regOrm] = await Promise.all([
    loadTex('assets/textures/pbr/pbr_tread_plate_4k/albedo.jpg', true),
    loadTex('assets/textures/pbr/pbr_tread_plate_4k/normal.png', false),
    loadTex('assets/textures/pbr/pbr_tread_plate_4k/orm.png', false),
    loadTex('assets/textures/pbr/pbr_regolith_rock_4k/albedo.jpg', true),
    loadTex('assets/textures/pbr/pbr_regolith_rock_4k/normal.png', false),
    loadTex('assets/textures/pbr/pbr_regolith_rock_4k/orm.png', false)
  ])
  disposables.push(treadAlbedo, treadNormal, treadOrm, regAlbedo, regNormal, regOrm)

  // 镜面 deck_plate 修复：暗钢色 F0 + 世界连续尘 roughness（uv1，12m 周期）
  const wet = createWetTextures({ size: 256, seed: 42 })
  const dustAlbedo = createDustAlbedoTexture({ size: 256, seed: 42 })
  const dustUv0 = wet.surface
  // 甲板专用尘 roughness：抬高下限（0.20-0.78），避免整片镜面把天穹映成白板
  const deckRoughData = new Uint8Array(wet.surface.image.data.length)
  for (let i = 0; i < deckRoughData.length; i += 4) {
    deckRoughData[i] = wet.surface.image.data[i]
    deckRoughData[i + 1] = Math.round(0.16 * 255 + wet.surface.image.data[i + 1] * 0.66)
    deckRoughData[i + 2] = wet.surface.image.data[i + 2]
    deckRoughData[i + 3] = 255
  }
  const deckRough = new THREE.DataTexture(deckRoughData, wet.surface.image.width, wet.surface.image.height, THREE.RGBAFormat)
  deckRough.name = 'deck_dust_roughness'
  deckRough.wrapS = THREE.RepeatWrapping
  deckRough.wrapT = THREE.RepeatWrapping
  deckRough.minFilter = THREE.LinearMipmapLinearFilter
  deckRough.magFilter = THREE.LinearFilter
  deckRough.generateMipmaps = true
  deckRough.channel = 1
  deckRough.needsUpdate = true
  disposables.push(wet.surface, wet.detail, wet.fallback, dustAlbedo, deckRough)
  for (const id of ids) {
    lib[id].scene.traverse(node => {
      if (!node.isMesh) return
      const mats = Array.isArray(node.material) ? node.material : [node.material]
      for (const m of mats) {
        if (!m || !m.isMeshStandardMaterial) continue
        if (m.emissiveIntensity > 2.5) m.emissiveIntensity = 2.5
        if (m.userData.deckPlate !== undefined) continue
        const rs = textureChannelStats(m.roughnessMap)
        const ms = textureChannelStats(m.metalnessMap)
        if (rs && ms && rs.g < 0.09 && ms.b > 0.9) {
          m.userData.deckPlate = true
          m.roughnessMap = deckRough
          m.roughness = 1.0
          m.metalnessMap = null
          m.metalness = 1.0
          m.color.setRGB(0.3, 0.31, 0.33)
          m.needsUpdate = true
        } else {
          m.userData.deckPlate = false
        }
      }
    })
  }

  // ---------------------------------------------------------------- 甲板砖（实例化 12x10）
  const tilePrims = []
  lib.arch_pad_deck_tile.scene.traverse(n => { if (n.isMesh) tilePrims.push(n) })
  const mainPrim = tilePrims.find(p => p.material?.userData?.deckPlate === true) || tilePrims[0]
  const tileGrid = []
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 10; j++) tileGrid.push({ i, j, cx: -22 + 4 * i, cz: -18 + 4 * j })
  }
  const dummy = new THREE.Object3D()
  const deckMeshes = []
  for (const prim of tilePrims) {
    if (prim === mainPrim) continue
    const im = new THREE.InstancedMesh(prim.geometry, prim.material, tileGrid.length)
    tileGrid.forEach((t, k) => {
      dummy.position.set(t.cx, -0.4, t.cz)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      im.setMatrixAt(k, dummy.matrix)
    })
    im.instanceMatrix.needsUpdate = true
    im.receiveShadow = true
    im.castShadow = false
    im.name = `deck_trim_${prim.material?.name || 'prim'}`
    im.userData.surface = 'metal'
    scene.add(im)
    deckMeshes.push(im)
  }
  const cxOff = [2 / 12, 6 / 12, 10 / 12]
  const czOff = [6 / 12, 10 / 12, 2 / 12]
  const mainPos = mainPrim.geometry.attributes.position
  for (let a = 0; a < 3; a++) {
    for (let b = 0; b < 3; b++) {
      const geo = mainPrim.geometry.clone()
      const uv1 = new Float32Array(mainPos.count * 2)
      for (let k = 0; k < mainPos.count; k++) {
        uv1[k * 2] = mainPos.getX(k) / 12 + cxOff[a]
        uv1[k * 2 + 1] = mainPos.getZ(k) / 12 + czOff[b]
      }
      geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
      const list = tileGrid.filter(t => t.i % 3 === a && t.j % 3 === b)
      const im = new THREE.InstancedMesh(geo, mainPrim.material, list.length)
      list.forEach((t, k) => {
        dummy.position.set(t.cx, -0.4, t.cz)
        dummy.updateMatrix()
        im.setMatrixAt(k, dummy.matrix)
      })
      im.instanceMatrix.needsUpdate = true
      im.receiveShadow = true
      im.castShadow = false
      im.name = `deck_main_${a}${b}`
      im.userData.bareFloor = true
      im.userData.surface = 'metal'
      scene.add(im)
      deckMeshes.push(im)
      disposables.push(geo)
    }
  }

  // ---------------------------------------------------------------- 平台 / 坡道 / 楼梯
  const addStatic = (root, opts) => {
    place(root, opts)
    scene.add(root)
    staticRoots.push(root)
    return root
  }
  addStatic(clone('arch_engine_plinth'), { x: 0, y: 0, z: -13.5, name: 'plinth' })
  addStatic(clone('arch_west_cargo_dock'), { x: -19.5, y: 0, z: -1.35, name: 'dock' })
  addStatic(clone('arch_east_gantry_gallery'), { x: 19, y: 0, z: 2, name: 'gallery' })
  addStatic(clone('arch_plinth_ramp'), { x: 0, y: 0, z: -6.3, name: 'ramp_plinth' })
  addStatic(clone('arch_dock_ramp'), { x: -14.5, y: 0, z: 11.0, rotY: Math.PI, name: 'ramp_dock' })
  addStatic(clone('arch_dock_stair'), { x: -14.9, y: 0, z: 5, rotY: Math.PI, name: 'stair_dock' })
  addStatic(clone('arch_gantry_stair'), { x: 21, y: 0, z: 11, name: 'stair_gantry' })
  addStatic(clone('arch_catwalk_bridge'), { x: 19, y: 3.29, z: -12.25, name: 'bridge_p4' })
  addStatic(clone('arch_bridge_ramp_short'), { x: -12.5, y: 1.2, z: -13.5, rotY: Math.PI, name: 'ramp_rp5' })
  const rp4 = new THREE.Group()
  rp4.name = 'ramp_rp4'
  rp4.position.set(13.5, 1.535, -13.5)
  rp4.rotation.z = 0.0965
  rp4.add(clone('arch_bridge_ramp_long'))
  addStatic(rp4, { keep: true })

  // ---------------------------------------------------------------- 围墙（模块 A/B/C 混排，打破四方盒平铺）
  const wallSpecs = []
  for (let i = 0; i < 12; i++) {
    wallSpecs.push({
      id: i % 3 === 1 ? 'arch_perimeter_wall_module' : 'arch_perimeter_wall_module_b',
      x: -22 + 4 * i,
      z: -19.5,
      rotY: 0,
      cast: false
    })
  }
  for (const x of [-22, -18, -14, -10, 10, 14, 18, 22]) {
    wallSpecs.push({
      id: Math.abs(x) % 8 === 2 ? 'arch_perimeter_wall_module_c' : 'arch_perimeter_wall_module',
      x,
      z: 19.5,
      rotY: 0
    })
  }
  for (let k = 0; k < 8; k++) {
    wallSpecs.push({
      id: k % 2 === 0 ? 'arch_perimeter_wall_module_b' : 'arch_perimeter_wall_module',
      x: -23.5,
      z: -18 + 4 * k,
      rotY: Math.PI / 2
    })
    wallSpecs.push({
      id: k % 2 === 0 ? 'arch_perimeter_wall_module_c' : 'arch_perimeter_wall_module',
      x: 23.5,
      z: -18 + 4 * k,
      rotY: Math.PI / 2
    })
  }
  for (const w of wallSpecs) addStatic(clone(w.id), { x: w.x, y: 0, z: w.z, rotY: w.rotY, cast: w.cast !== false, name: 'wall' })

  // ---------------------------------------------------------------- 闸门（撕开门扇：默认 7m / Boss 8.8m）
  const gateSrc = lib.arch_breach_gate.scene
  const gateRoot = new THREE.Group()
  gateRoot.name = 'breach_gate'
  gateRoot.position.set(0, 0, 19.3)
  const frameNode = gateSrc.getObjectByName('arch_breach_gate_frame')
  const frame = frameNode.clone(true)
  frame.traverse(n => {
    if (n.isMesh) {
      n.castShadow = true
      n.receiveShadow = true
    }
  })
  gateRoot.add(frame)
  const leafMatCache = new Map()
  const leafMaterial = m => {
    if (!leafMatCache.has(m.uuid)) {
      const c = m.clone()
      c.side = THREE.DoubleSide
      c.userData = { ...(m.userData || {}) }
      leafMatCache.set(m.uuid, c)
    }
    return leafMatCache.get(m.uuid)
  }
  const jagged = base => y => base + 0.26 * Math.sin(y * 2.3 + 1.1) + 0.15 * Math.sin(y * 5.1 + 0.4)
  const buildLeaf = (nodeName, cut, keepGreater) => {
    const g = new THREE.Group()
    g.name = `${nodeName}_${cut}`
    const node = gateSrc.getObjectByName(nodeName)
    node.traverse(n => {
      if (!n.isMesh) return
      const geo = clipGeometryX(n.geometry, jagged(cut), keepGreater)
      disposables.push(geo)
      const mesh = new THREE.Mesh(geo, leafMaterial(n.material))
      mesh.castShadow = true
      mesh.receiveShadow = true
      g.add(mesh)
    })
    gateRoot.add(g)
    return g
  }
  const leavesDefault = [buildLeaf('arch_breach_gate_leaf_e', 3.5, true), buildLeaf('arch_breach_gate_leaf_w', 3.5, false)]
  const leavesBoss = [buildLeaf('arch_breach_gate_leaf_e', 4.4, true), buildLeaf('arch_breach_gate_leaf_w', 4.4, false)]
  scene.add(gateRoot)
  staticRoots.push(frame)

  // ---------------------------------------------------------------- 主地标 / 英雄载具
  const engine = clone('hero_orbital_engine_core')
  addStatic(engine, { x: ENGINE_POS[0], y: ENGINE_POS[1], z: ENGINE_POS[2], scale: ENGINE_SCALE, cast: false, name: 'orbital_engine' })
  const lander = clone('vehicle_supply_lander')
  addStatic(lander, { x: -8.5, y: 0, z: 9, rotY: Math.PI / 2, name: 'supply_lander' })

  // ---------------------------------------------------------------- 道具（K1-K15）
  const k1Barriers = []
  for (const [id, x, y, z, rotDeg, tag] of PROP_PLACEMENTS) {
    const root = clone(id)
    place(root, { x, y, z, rotY: THREE.MathUtils.degToRad(rotDeg), name: id })
    scene.add(root)
    if (tag === 'k1') k1Barriers.push(root)
    else staticRoots.push(root)
  }

  // 墙外天际线
  for (const [id, x, y, z, rotDeg, scale] of OUTSIDE_DRESSING) {
    const root = clone(id)
    addStatic(root, { x, y, z, rotY: THREE.MathUtils.degToRad(rotDeg), scale, cast: false, name: id })
  }

  // 墙根孢子囊簇
  for (const [x, y, z, rotDeg] of SPORE_PODS) {
    addStatic(clone('prop_spore_pod_cluster'), { x, y, z, rotY: THREE.MathUtils.degToRad(rotDeg), name: 'spore_pod' })
  }

  // ---------------------------------------------------------------- 自建结构（真实比例 + 倒角）
  const wallMat = pickMaterial(lib.arch_perimeter_wall_module, m => String(m.name).endsWith('::slot_0_0'))
  const concreteMat = pickMaterial(lib.arch_engine_plinth, m => {
    const s = textureChannelStats(m.metalnessMap)
    return !!s && s.b < 0.1
  })
  const leafMat = pickMaterial(lib.arch_breach_gate, m => String(m.name).endsWith('::slot_2_0'))
  const mats = createStructureMaterials({
    dustUv0,
    concreteMat,
    leafMat,
    wallMat,
    tread: { albedo: treadAlbedo, normal: treadNormal, orm: treadOrm }
  })
  const lampCool = new THREE.MeshStandardMaterial({
    name: 'level::lamp_cool',
    color: 0x101416,
    emissive: 0xcfe4ff,
    emissiveIntensity: 5,
    roughness: 0.4,
    metalness: 0
  })
  disposables.push(lampCool)
  mats.lampWarm.emissiveIntensity = 2.6
  mats.lampRed.emissiveIntensity = 3.0
  mats.lampCyan.emissiveIntensity = 2.2
  lampCool.emissiveIntensity = 2.4
  const builder = new PadStructureBuilder({
    scene,
    materials: mats,
    bevelRadius: Number(nativePreset.bevel?.radius ?? 0.03),
    disposables
  })
  const rng = mulberry32(20260426)
  buildDeckStructures({ builder, mats, puddles: PUDDLES })
  buildPerimeterDressing({ builder, mats, rng })
  buildGateDressing({ builder, mats, rng })
  const debrisLight = buildGateDebris({ builder, mats, rng, heavy: false })
  const debrisHeavy = buildGateDebris({ builder, mats, rng, heavy: true })
  scene.add(debrisLight, debrisHeavy)

  // 侧门填充墙段（西 2m+2m / 东 3m+1m）
  builder.box({ x: -23.5, y: 2.5, z: 13, w: 1, h: 5, d: 2, material: mats.wall, radius: 0.05 })
  builder.box({ x: -23.5, y: 2.5, z: 19, w: 1, h: 5, d: 2, material: mats.wall, radius: 0.05 })
  builder.box({ x: 23.5, y: 2.5, z: 13.5, w: 1, h: 5, d: 3, material: mats.wall, radius: 0.05 })
  builder.box({ x: 23.5, y: 2.5, z: 19.5, w: 1, h: 5, d: 1, material: mats.wall, radius: 0.05 })

  // 坡道下部支撑（实心斜坡）
  builder.box({ x: -12.5, y: 0.6, z: -13.5, w: 7, h: 1.2, d: 2.4, material: mats.concrete, radius: 0.04, uvPeriod: 4 })
  builder.wedge({ x0: 9.13, x1: 18, z0: -14.7, z1: -12.3, yLow: 1.1, yHigh: 1.95, material: mats.concrete, uvPeriod: 4 })

  // 台基顶面：警示边 + 踏板 + 电缆沟盖板 + 工作灯
  for (const sx of [-1, 1]) {
    builder.plate({ x: sx * 5.65, z: -8.25, w: 6.9, d: 0.4, top: 1.24, thick: 0.09, material: mats.hazard, uvPeriod: 0.9 })
    builder.plate({ x: sx * 4.6, z: -9.3, w: 3.0, d: 1.5, top: 1.235, thick: 0.085, material: mats.tread, uvPeriod: 2 })
    builder.plate({ x: sx * 8.1, z: -10.8, w: 1.6, d: 4.6, top: 1.235, thick: 0.085, material: mats.tread, uvPeriod: 2 })
    builder.box({ x: sx * 7.7, y: 1.42, z: -9.0, w: 0.28, h: 0.44, d: 0.28, material: mats.lampWarm, radius: 0.04, cast: false })
    builder.box({ x: sx * 7.7, y: 1.42, z: -17.8, w: 0.28, h: 0.44, d: 0.28, material: mats.lampWarm, radius: 0.04, cast: false })
    builder.box({ x: sx * 3.3, y: 1.42, z: -8.55, w: 0.28, h: 0.44, d: 0.28, material: mats.lampWarm, radius: 0.04, cast: false })
  }
  builder.plate({ x: 0, z: -8.75, w: 4.0, d: 1.2, top: 1.235, thick: 0.085, material: mats.tread, uvPeriod: 2 })
  builder.plate({ x: 0, z: -11.6, w: 15.5, d: 0.5, top: 1.232, thick: 0.08, material: mats.drain, uvPeriod: 0.5 })

  // 码头顶面：东缘踏板走道 + 道具垫板 + 工作灯
  builder.plate({ x: -16.95, z: -1.35, w: 1.5, d: 25.4, top: 1.835, thick: 0.085, material: mats.tread, uvPeriod: 2 })
  builder.plate({ x: -20.6, z: 3.0, w: 4.4, d: 7.2, top: 1.83, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })
  builder.plate({ x: -20.9, z: -8.0, w: 3.6, d: 6.4, top: 1.83, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })
  builder.plate({ x: -20.8, z: 10.2, w: 3.4, d: 3.2, top: 1.83, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })
  for (const z of [-6.0, 6.0]) {
    builder.box({ x: -15.94, y: 1.45, z, w: 0.1, h: 0.18, d: 0.8, material: mats.lampWarm, radius: 0.02, cast: false })
  }

  // 栈桥：立柱工作灯 / 桥下冷白灯 / 顶棚暖灯 / 桥面踏板
  for (const z of [-3.7, 8.3]) {
    builder.box({ x: 16.02, y: 3.0, z, w: 0.12, h: 0.2, d: 0.9, material: mats.lampWarm, radius: 0.02, cast: false })
  }
  for (const z of [-4.5, 6.0]) {
    builder.box({ x: 19, y: 3.22, z, w: 1.6, h: 0.1, d: 0.26, material: lampCool, radius: 0.02, cast: false })
  }
  builder.box({ x: 19, y: 7.12, z: 2.0, w: 1.4, h: 0.1, d: 0.26, material: mats.lampWarm, radius: 0.02, cast: false })
  builder.plate({ x: 16.85, z: -1.0, w: 1.3, d: 17.0, top: 3.635, thick: 0.085, material: mats.tread, uvPeriod: 2 })
  builder.plate({ x: 21.0, z: -4.0, w: 1.6, d: 3.2, top: 3.632, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })
  builder.plate({ x: 17.2, z: 4.0, w: 1.6, d: 3.4, top: 3.632, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })

  // G06 遮蔽区通道与东侧甲板的补充铺装（真实比例踏板 / 垫板 / 格栅 / 沟盖）
  builder.plate({ x: 13.8, z: 5.6, w: 3.6, d: 1.4, top: 0.035, thick: 0.085, material: mats.tread, uvPeriod: 2 })
  builder.plate({ x: 14.6, z: -1.6, w: 2.6, d: 4.4, top: 0.028, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })
  builder.plate({ x: 10.2, z: 5.8, w: 4.0, d: 0.6, top: 0.022, thick: 0.07, material: mats.drain, uvPeriod: 0.5 })
  builder.plate({ x: 11.0, z: -3.0, w: 0.6, d: 2.8, top: 0.03, thick: 0.08, material: mats.tread, uvPeriod: 2 })
  builder.plate({ x: 20.3, z: 3.9, w: 1.6, d: 5.2, top: 0.035, thick: 0.085, material: mats.tread, uvPeriod: 2 })
  builder.plate({ x: 19.6, z: 6.4, w: 2.4, d: 0.5, top: 0.022, thick: 0.07, material: mats.drain, uvPeriod: 0.5 })

  // 东南泛光灯（托起 G01 前景）与发电机状态灯
  builder.box({ x: 10.5, y: 4.75, z: 18.92, w: 1.3, h: 0.34, d: 0.16, material: mats.lampWarm, radius: 0.03, cast: false })
  builder.box({ x: 6.5, y: 1.9, z: -3.94, w: 0.5, h: 0.14, d: 0.06, material: mats.lampWarm, radius: 0.02, cast: false })

  // 微细节：闸门前的紧固件（真实比例 1.0-1.4，绝不放大凑覆盖率）
  const boltSrc = lib.prop_micro_fasteners_pack.scene
  const boltPrims = []
  boltSrc.traverse(n => { if (n.isMesh) boltPrims.push(n) })
  const boltCount = 72
  for (const prim of boltPrims) {
    const im = new THREE.InstancedMesh(prim.geometry, prim.material, boltCount)
    for (let k = 0; k < boltCount; k++) {
      const a = rng() * Math.PI * 2
      const r = 0.4 + Math.sqrt(rng()) * 2.8
      dummy.position.set(Math.cos(a) * r, 0.012, 16.2 + Math.sin(a) * r * 0.8)
      dummy.rotation.set(0, rng() * Math.PI * 2, 0)
      dummy.scale.setScalar(1.0 + rng() * 0.4)
      dummy.updateMatrix()
      im.setMatrixAt(k, dummy.matrix)
    }
    im.instanceMatrix.needsUpdate = true
    im.receiveShadow = true
    im.castShadow = false
    im.name = 'micro_bolt_scatter'
    scene.add(im)
  }
  dummy.scale.setScalar(1)
  dummy.rotation.set(0, 0, 0)

  // ---------------------------------------------------------------- 墙外风化层
  const regolith = new THREE.MeshStandardMaterial({
    name: 'level::regolith_outer',
    map: regAlbedo,
    normalMap: regNormal,
    roughnessMap: regOrm,
    metalnessMap: regOrm,
    roughness: 1,
    metalness: 1,
    color: 0x9a6252
  })
  const outerGeo = new THREE.PlaneGeometry(280, 280, 1, 1)
  outerGeo.rotateX(-Math.PI / 2)
  const ouv = outerGeo.attributes.uv
  for (let i = 0; i < ouv.count; i++) ouv.setXY(i, ouv.getX(i) * 46, ouv.getY(i) * 46)
  const outerGround = new THREE.Mesh(outerGeo, regolith)
  outerGround.position.set(0, -0.06, 0)
  outerGround.receiveShadow = true
  outerGround.name = 'outer_regolith'
  scene.add(outerGround)
  disposables.push(regolith, outerGeo)

  // ---------------------------------------------------------------- 天体 / 气象
  const planet = clone('sky_ringed_planet')
  planet.name = 'ringed_planet'
  planet.position.set(planetPos[0], planetPos[1], planetPos[2])
  planet.traverse(n => {
    if (!n.isMesh) return
    const srcMat = n.material
    const tex = srcMat.emissiveMap || srcMat.map
    const isRing = /ring/i.test(String(srcMat.name || ''))
    n.material = isRing ? createRingMaterial({ map: tex, gain: 0.62 }) : createPlanetMaterial({ map: tex, gain: 1.15 })
    n.renderOrder = isRing ? -50 : -60
    n.castShadow = false
    n.receiveShadow = false
    n.userData = { prismShadow: false, prismContact: false, quotaExclude: true, noShoot: true }
  })
  const ringInfo = orientRingedPlanet(planet, ringTargetNormal.toArray())
  scene.add(planet)

  const skyDome = createSkyDome({ planetDir: viewDir.toArray(), plasmaDir: plasmaDir.toArray(), theme: theme.sky || {} })
  scene.add(skyDome)

  const plasma = createPlasmaColumn({ base: NOZZLE_WORLD, height: 30, colorEdge: '#3fb8ff', colorCore: '#e9fdff' })
  scene.add(plasma)
  const nozzleGlow = createGlowBillboard({ position: [NOZZLE_WORLD[0], NOZZLE_WORLD[1] + 0.4, NOZZLE_WORLD[2]], radius: 3.4, color: '#8ff5ff', intensity: 1.5, falloff: 2.4 })
  scene.add(nozzleGlow)

  const spores = createSporeField({
    count: Number(theme.spores?.count ?? 9000),
    color: theme.spores?.color || '#ffc24d'
  })
  scene.add(spores)

  const dust = createGroundDust({ engineXZ: [0, ENGINE_BASE_CENTER_Z] })
  scene.add(dust)

  // ---------------------------------------------------------------- 灯光（全部常亮，只调 intensity）
  const hemi = new THREE.HemisphereLight('#b8694f', '#1c0e0b', 0.32)
  scene.add(hemi)
  const keyCfg = theme.key || {}
  const keyEl = THREE.MathUtils.degToRad(Number(keyCfg.elevationDeg ?? 40))
  const keyAz = THREE.MathUtils.degToRad(Number(keyCfg.azimuthDeg ?? -12))
  const key = new THREE.DirectionalLight(keyCfg.color || '#ff8f5e', Number(keyCfg.intensity ?? 1.5))
  key.position.set(Math.sin(keyAz) * Math.cos(keyEl) * 40, Math.sin(keyEl) * 40, -Math.cos(keyAz) * Math.cos(keyEl) * 40)
  key.target.position.set(0, 0, 0)
  key.castShadow = true
  key.shadow.mapSize.set(Number(nativePreset.shadows?.mapSize ?? 2048), Number(nativePreset.shadows?.mapSize ?? 2048))
  const sc = key.shadow.camera
  sc.left = -32
  sc.right = 32
  sc.top = 32
  sc.bottom = -32
  sc.near = 5
  sc.far = 95
  sc.updateProjectionMatrix()
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.03
  scene.add(key, key.target)

  const plasmaCfg = theme.plasma || {}
  const wash = new THREE.SpotLight(
    plasmaCfg.color || '#8ff5ff',
    Number(plasmaCfg.washIntensity ?? 2600),
    72,
    THREE.MathUtils.degToRad(Number(plasmaCfg.washAngleDeg ?? 50)),
    0.6,
    2
  )
  wash.position.set(0, 21, -14.4)
  wash.target.position.set(0, 0, 6)
  wash.castShadow = false
  scene.add(wash, wash.target)

  for (const [name, x, y, z, color, intensity, distance] of LIGHT_SPECS) {
    const light = new THREE.PointLight(color, intensity, distance, 2)
    light.position.set(x, y, z)
    light.name = name
    light.userData.baseIntensity = intensity
    scene.add(light)
    pointLights[name] = light
  }

  // ---------------------------------------------------------------- 敌人分镜（弱点橙红自发光 + 辉光）
  const glowMat = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), fog: false })
  const weakOrange = glowMat(2.0, 0.5, 0.11)
  const coreOrange = glowMat(2.6, 0.7, 0.16)
  const sphereGeo = new THREE.SphereGeometry(1, 14, 10)
  disposables.push(weakOrange, coreOrange, sphereGeo)
  const addWeakPoint = (root, pos, radius, mat, glowRadius) => {
    const s = new THREE.Mesh(sphereGeo, mat)
    s.scale.setScalar(radius)
    s.position.set(pos[0], pos[1], pos[2])
    s.userData = { noShoot: true }
    root.add(s)
    if (glowRadius > 0) {
      const g = createGlowBillboard({ position: pos, radius: glowRadius, color: '#ff5a1e', intensity: 1.0, falloff: 2.0 })
      root.add(g)
    }
  }
  const enemyLib = {
    crawler: lib.enemy_drill_crawler,
    hauler: lib.enemy_mining_hauler,
    drone: lib.enemy_survey_drone,
    boss: lib.enemy_boss_deepcore_rig
  }
  const makeEnemy = (kind, x, y, z, rotY) => {
    const root = enemyLib[kind].scene.clone(true)
    root.position.set(x, y, z)
    root.rotation.y = rotY
    root.name = `staged_${kind}`
    root.traverse(n => {
      if (!n.isMesh) return
      n.castShadow = true
      n.receiveShadow = true
    })
    if (kind === 'crawler') {
      addWeakPoint(root, [0, 0.7, -0.5], 0.15, weakOrange, 0.32)
      addWeakPoint(root, [0, 0.42, 0.86], 0.07, weakOrange, 0)
    } else if (kind === 'hauler') {
      addWeakPoint(root, [0, 2.1, 1.3], 0.12, weakOrange, 0)
      addWeakPoint(root, [-0.55, 2.35, -1.25], 0.2, weakOrange, 0.45)
      addWeakPoint(root, [0.55, 2.35, -1.25], 0.2, weakOrange, 0.45)
    } else if (kind === 'drone') {
      addWeakPoint(root, [0, 0.2, 0.66], 0.06, weakOrange, 0)
      addWeakPoint(root, [0, 0.03, 0.1], 0.12, weakOrange, 0.3)
    } else if (kind === 'boss') {
      addWeakPoint(root, [0, 2.9, 3.5], 0.5, coreOrange, 1.5)
      addWeakPoint(root, [-1.7, 4.5, -2.4], 0.32, weakOrange, 0.8)
      addWeakPoint(root, [1.7, 4.5, -2.4], 0.32, weakOrange, 0.8)
      addWeakPoint(root, [0, 4.9, -3.0], 0.32, weakOrange, 0.8)
    }
    return root
  }
  const swarmGroup = new THREE.Group()
  swarmGroup.name = 'staged_swarm'
  for (const [kind, x, y, z] of [
    ['crawler', -0.8, 0, 12.6],
    ['crawler', 1.2, 0, 13.8],
    ['crawler', -3.6, 0, 13.0],
    ['crawler', 3.6, 0, 13.6],
    ['crawler', -1.6, 0, 16.8],
    ['hauler', 1.2, 0, 17.8],
    ['drone', -2.6, 2.6, 11.5],
    ['drone', 2.9, 3.4, 13.0]
  ]) swarmGroup.add(makeEnemy(kind, x, y, z, Math.PI))
  const bossGroup = new THREE.Group()
  bossGroup.name = 'staged_boss'
  for (const [kind, x, y, z] of [
    ['boss', 0.2, 0, 16.5],
    ['crawler', -5.4, 0, 11.6],
    ['crawler', 4.8, 0, 12.4],
    ['drone', 3.4, 4.6, 12.8]
  ]) bossGroup.add(makeEnemy(kind, x, y, z, Math.PI))
  const bossDust = createGroundDust({
    size: [16, 14],
    center: [0.2, 14.5],
    layers: [0.35, 0.9, 1.6],
    color: '#c65a34',
    alpha: 0.2,
    engineXZ: [0, 60]
  })
  bossDust.name = 'boss_dust'
  bossGroup.add(bossDust)
  scene.add(swarmGroup, bossGroup)

  // ---------------------------------------------------------------- 第一人称视模（磁轨步枪 + 双手臂）
  const vm = new THREE.Group()
  vm.name = 'fp_viewmodel'
  const rifle = clone('weapon_primary_rail_rifle')
  rifle.name = 'fp_rail_rifle'
  rifle.position.set(0.19, -0.27, -0.66)
  rifle.rotation.set(0.02, 0.06, -0.04)
  vm.add(rifle)
  const tubeMat = glowMat(0.55, 1.6, 1.8)
  const tubeGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.34, 8)
  tubeGeo.rotateX(Math.PI / 2)
  disposables.push(tubeMat, tubeGeo)
  for (const [x, y, z] of [[-0.034, 0.165, -0.06], [-0.034, 0.132, -0.06], [-0.034, 0.1, -0.06]]) {
    const tube = new THREE.Mesh(tubeGeo, tubeMat)
    tube.position.set(x, y, z)
    tube.userData = { noShoot: true }
    rifle.add(tube)
  }
  let armsMesh = null
  lib.fp_arms_rig.scene.traverse(n => { if (n.isMesh && !armsMesh) armsMesh = n })
  const armParts = splitMeshByX(armsMesh)
  disposables.push(armParts.left, armParts.right)
  const armR = new THREE.Mesh(armParts.right, armsMesh.material)
  const armL = new THREE.Mesh(armParts.left, armsMesh.material)
  rifle.updateMatrix()
  const mountArm = (arm, socket, grip, euler) => {
    arm.rotation.copy(euler)
    arm.updateMatrix()
    const p = socket.clone().applyEuler(euler)
    arm.position.copy(grip).sub(p)
    vm.add(arm)
  }
  mountArm(armR, new THREE.Vector3(0.174, 0.167, -0.224), new THREE.Vector3(0, 0.067, 0.263).applyMatrix4(rifle.matrix), new THREE.Euler(0.35, 0.22, 0.05))
  mountArm(armL, new THREE.Vector3(-0.173, 0.167, -0.224), new THREE.Vector3(-0.009, 0.067, -0.169).applyMatrix4(rifle.matrix), new THREE.Euler(0.3, -0.34, -0.05))
  prepareFirstPersonViewmodel(vm)
  vm.visible = false
  if (camera) camera.add(vm)

  // ---------------------------------------------------------------- 静态合批 + uv1
  const builderStatic = builder.meshes.filter(m => m.parent === scene)
  const mergedMeshes = mergeStaticMeshes([...staticRoots, ...builderStatic], scene, disposables)
  ensureWorldUv1(scene, 12)

  // ---------------------------------------------------------------- 碰撞世界（S06 使用）
  const collision = await loader.loadCollisionWorld('assets/models/collision.glb')
  const colliders = collision.wallBoxes
  const walkMeshes = collision.walkMeshes
  const shootableMeshes = [...collision.coverMeshes, ...collision.walkMeshes]

  // ---------------------------------------------------------------- 机位分镜
  function stageShot(shot) {
    const id = shot?.id || null
    const showVm = Boolean(shot?.viewmodel) || id === 'G02'
    const boss = id === 'G07'
    const swarm = id === 'G03'
    vm.visible = showVm
    swarmGroup.visible = swarm
    bossGroup.visible = boss
    for (const leaf of leavesDefault) leaf.visible = !boss
    for (const leaf of leavesBoss) leaf.visible = boss
    debrisLight.visible = !boss
    debrisHeavy.visible = boss
    for (const b of k1Barriers) b.visible = !boss
    if (pointLights.boss_core) pointLights.boss_core.intensity = boss ? 110 : 0
    if (pointLights.enemy_weak) {
      pointLights.enemy_weak.intensity = swarm ? 26 : boss ? 18 : 0
      pointLights.enemy_weak.position.set(swarm ? 0 : -0.4, 1.2, swarm ? 13.6 : 11.4)
    }
    return { id, viewmodel: showVm, boss, swarm }
  }
  stageShot(null)

  function update(time, cam) {
    if (cam) skyDome.position.copy(cam.position)
    skyDome.material.uniforms.uTime.value = time
    spores.material.uniforms.uTime.value = time
    plasma.userData.update(time)
    dust.userData.update(time)
    if (bossGroup.visible) bossDust.userData.update(time)
  }

  function dispose() {
    for (const d of disposables) d.dispose?.()
    for (const m of deckMeshes) m.dispose?.()
    scene.traverse(n => {
      if (n.isMesh && n.userData?.mergedStatic) n.geometry?.dispose?.()
    })
  }

  const bindings = { bounds, floor: floorY, ground: deckMeshes }
  return {
    scene,
    bindings,
    colliders,
    walkMeshes,
    shootableMeshes,
    staticCells: mergedMeshes,
    shots: SHOTS,
    stageShot,
    update,
    info: {
      engine: { scale: ENGINE_SCALE, position: ENGINE_POS, baseCenterZ: ENGINE_BASE_CENTER_Z },
      planet: { position: planetPos, ring: ringInfo },
      pointLightCount: Object.keys(pointLights).length,
      mergedMeshCount: mergedMeshes.length
    },
    dispose
  }
}
