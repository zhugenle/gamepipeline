/**
 * S04 三层场景装配（Macro 结构 / Meso 布景 / Micro 细节）+ Lookdev 绑定 + 材质配额审计
 *
 * - 自建 HalfFloat HDR 场景环境（暖钠灯顶棚 + 冷青地平线 + 湿暗地面），避免高金属表面死黑
 * - 13 盏常开局部光（只调 intensity，绝不切 visible，避免 NUM_POINT_LIGHTS 重编译）
 * - 湿地遮罩按 level_layout.json 的 7 个积水区生成（createWetTextures zones）
 * - foundation.localProbe：主探针 + 控制平台 / 闸门两个附加探针点，FX 根从捕获中排除
 */
import * as THREE from 'three'
import { createLevelKit, computeMaterialQuotas, boxAt } from './level_kit.js'
import { LAYOUT } from './level_layout_data.js'
import { buildStructure } from './level_structure.js'
import { buildDressing } from './level_dressing.js'
import { buildActors, BOSS_CORE_LOCAL } from './level_actors.js'
import { buildLevelFx } from './level_fx.js'
import { createWetTextures } from '../render/lookdev_setup.js'

export { computeMaterialQuotas }

/**
 * 程序化 HalfFloat HDR 环境（512x256 等距柱状）：
 * 顶部 28 盏钠灯方向的高亮光斑 + 暖色顶棚漫反射 + 冷青地平线 + 湿暗地面反弹。
 */
function createHallEnvironment() {
  const w = 512
  const h = 256
  const data = new Uint16Array(w * h * 4)
  const half = THREE.DataUtils.toHalfFloat
  const lamps = []
  for (let z = -24; z <= 24; z += 8) {
    for (const x of [-15, -5, 5, 15]) lamps.push(new THREE.Vector3(x * 0.35, 9, z * 0.35).normalize())
  }
  const dir = new THREE.Vector3()
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    const polar = (v - 0.5) * Math.PI
    const cosP = Math.cos(polar)
    const sinP = Math.sin(polar)
    for (let x = 0; x < w; x++) {
      const az = ((x + 0.5) / w - 0.5) * Math.PI * 2
      dir.set(cosP * Math.cos(az), sinP, cosP * Math.sin(az))
      const up = Math.max(0, dir.y)
      const down = Math.max(0, -dir.y)
      const ceiling = Math.pow(up, 0.7)
      let r = 0.05 + 0.5 * ceiling - 0.025 * down
      let g = 0.075 + 0.31 * ceiling - 0.045 * down
      let b = 0.09 + 0.13 * ceiling - 0.055 * down
      let spot = 0
      let halo = 0
      for (const lamp of lamps) {
        const d = dir.dot(lamp)
        if (d < 0.9) continue
        const angle = Math.acos(Math.min(1, d))
        spot += Math.exp(-(angle * angle) / 0.001444)
        halo += Math.exp(-(angle * angle) / 0.0256)
      }
      r += 40 * spot + 1.5 * halo
      g += 26 * spot + 0.95 * halo
      b += 11 * spot + 0.42 * halo
      const i = (y * w + x) * 4
      data[i] = half(Math.max(0, r))
      data[i + 1] = half(Math.max(0, g))
      data[i + 2] = half(Math.max(0, b))
      data[i + 3] = half(1)
    }
  }
  const env = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  env.mapping = THREE.EquirectangularReflectionMapping
  env.minFilter = THREE.LinearFilter
  env.magFilter = THREE.LinearFilter
  env.needsUpdate = true
  return env
}

function boxFromOccluder(id) {
  const o = LAYOUT.occluders.find(entry => entry[0] === id)
  return new THREE.Box3(new THREE.Vector3(o[1], o[2], o[3]), new THREE.Vector3(o[4], o[5], o[6]))
}

/**
 * 构建三层战斗关卡，返回
 * { scene, bindings, foundation, colliders, walkMeshes, shootableMeshes, actors, fx, lights, update, getMaterialQuotas, dispose }
 */
export async function buildLevelScene(levelLayout = {}) {
  const scene = new THREE.Scene()
  const hdrEnv = createHallEnvironment()
  scene.environment = hdrEnv
  scene.environmentIntensity = 1.1

  const bounds = levelLayout.bounds || LAYOUT.bounds
  const floorY = Number.isFinite(levelLayout.floor) ? levelLayout.floor : LAYOUT.floor
  const disposables = [hdrEnv]
  const colliders = []
  const walkMeshes = []
  const shootableMeshes = []
  const kit = createLevelKit()
  const ctx = { scene, disposables, colliders, walkMeshes, shootableMeshes }

  // Macro 结构 + Meso/Micro 布景
  const structure = await buildStructure(kit, ctx)
  const mats = structure.mats
  await buildDressing(kit, ctx, mats)

  // 短路接线箱（G08 金属火星来源）
  kit.add(mats.painted, boxAt(0.42, 0.34, 0.32, -11.6, 1.27, 2.9, 0.4), { name: 'level::junction_box', tag: 'detail' })

  const actors = await buildActors(kit, ctx)
  const groups = await kit.flush(scene)
  const batches = kit.buildBatches(scene)
  const fx = buildLevelFx({ scene, actors, disposables })

  // 外墙降调：墙板与闸门上方搪瓷板压暗，避免背景墙比涡轮 / 交火通道更亮（主次倒置）
  const WALL_TINT = 0.46
  const tinted = new Set()
  scene.traverse(object => {
    if (!object.isMesh || typeof object.name !== 'string') return
    if (!object.name.startsWith('level::arch_hall_wall_kit')) return
    const list = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of list) {
      if (!material || !material.color || tinted.has(material)) continue
      tinted.add(material)
      material.color.multiplyScalar(WALL_TINT)
    }
  })
  if (mats.enamel && mats.enamel.color) mats.enamel.color.multiplyScalar(0.5)
  const drained = new Set()
  scene.traverse(object => {
    if (!object.isMesh || typeof object.name !== 'string') return
    if (!object.name.startsWith('level::arch_floor_drain_channel')) return
    const list = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of list) {
      if (!material || !material.color || drained.has(material)) continue
      drained.add(material)
      material.color.multiplyScalar(0.55)
    }
  })

  for (const group of groups) {
    if (group.walk) walkMeshes.push(...group.cells)
    if (group.shoot || group.tag === 'archMacro') shootableMeshes.push(...group.cells)
  }
  for (const name of ['level::service_deck', 'level::ramp_deck', 'level::gallery_filler']) {
    const mesh = batches.get(name)
    if (mesh) {
      walkMeshes.push(mesh)
      shootableMeshes.push(mesh)
    }
  }
  for (const o of LAYOUT.occluders) {
    colliders.push(new THREE.Box3(new THREE.Vector3(o[1], o[2], o[3]), new THREE.Vector3(o[4], o[5], o[6])))
  }

  // 常开局部光（冷暖交替，全部 castShadow=false，只调 intensity）
  const lights = []
  const pointLight = (color, intensity, distance, x, y, z) => {
    const light = new THREE.PointLight(color, intensity, distance, 2)
    light.position.set(x, y, z)
    light.castShadow = false
    scene.add(light)
    lights.push(light)
    return light
  }
  const spotLight = (color, intensity, distance, angle, penumbra, from, to) => {
    const light = new THREE.SpotLight(color, intensity, distance, angle, penumbra, 2)
    light.position.set(from[0], from[1], from[2])
    light.target.position.set(to[0], to[1], to[2])
    light.castShadow = false
    scene.add(light, light.target)
    lights.push(light)
    return light
  }
  const bossCore = BOSS_CORE_LOCAL.clone().applyMatrix4(actors.anchors.boss_warden.matrix)
  const beeMuzzle = actors.anchors.bee_a.sockets.socket_muzzle
  pointLight('#ffc98a', 220, 30, 2, 14.5, 1) // 涡轮主补光
  spotLight('#8fd8ff', 340, 40, 0.5, 0.7, [0, 5.6, -34], [0, 0.8, -17]) // 闸门逆光（隧道内）
  pointLight('#6fe6ff', 16, 10, 0, 6.0, 20.2) // 控制台辉光
  pointLight('#9fd8f0', 40, 14, -17.5, 6.2, -3) // 西管廊
  pointLight('#9fd8f0', 40, 14, 15.5, 6.6, 1) // 东走道
  pointLight('#ffd9a8', 60, 12, 13.4, 6.4, 6.4) // 东走道哨兵主光
  pointLight('#cfe9ff', 36, 9, -13.2, 5.8, 8.8) // 管廊猎犬检修灯
  pointLight('#ffc98a', 45, 10, 0, 4.6, 1.6) // 检修台
  pointLight('#ff8a3c', 45, 12, -17.4, 5.4, -4) // 转子橙光
  pointLight('#ffb878', 18, 9, 0, 2.0, 20) // 控制平台下
  pointLight('#ff7a2e', 22, 9, bossCore.x, bossCore.y, bossCore.z + 1.95) // Boss 核心
  pointLight('#ff3b2f', 30, 12, 0, 6.0, -22.6) // 闸门红色警示
  pointLight('#ffbe78', 26, 8, beeMuzzle.x + 0.9, beeMuzzle.y - 0.2, beeMuzzle.z + 0.4) // 焊蜂焊枪
  spotLight('#ffd9a0', 260, 26, 0.55, 0.6, [0, 13.2, 3], [0, 3.5, -4]) // 涡轮顶光
  const sparkLight = pointLight('#ff8a3c', 36, 10, -11.6, 2.1, 2.9) // 短路火花（闪烁，同时在湿地留下镜面高光）

  // 湿地遮罩（含 7 个积水区）
  const wetTex = createWetTextures({ size: 512, seed: 42, bounds, zones: LAYOUT.puddleZones })
  disposables.push(wetTex.surface, wetTex.detail, wetTex.fallback)
  const ground = [structure.ground.concrete, structure.ground.substrate, structure.ground.plates]

  const bindings = {
    bounds,
    floor: floorY,
    ground,
    wetMap: {
      bounds: new THREE.Vector4(bounds[0], bounds[1], bounds[2] - bounds[0], bounds[3] - bounds[1]),
      height: floorY,
      surface: wetTex.surface,
      detail: wetTex.detail,
      fallback: wetTex.fallback
    },
    emitters: [
      { center: new THREE.Vector3(-5, 13.04, -8), normal: new THREE.Vector3(0, -1, 0), radius: 0.35, tint: new THREE.Color('#ffb347'), gain: 1.6 },
      { center: new THREE.Vector3(0, 6.6, -25.2), normal: new THREE.Vector3(0, 0, 1), radius: 0.4, tint: new THREE.Color('#ff3b2f'), gain: 1.5 },
      { center: new THREE.Vector3(0, 5.6, 21.5), normal: new THREE.Vector3(0, 0, -1), radius: 0.5, tint: new THREE.Color('#6fe6ff'), gain: 1.2 },
      { center: beeMuzzle.clone(), normal: new THREE.Vector3(0.909, -0.1, 0.416).normalize(), radius: 0.25, tint: new THREE.Color('#ffb46a'), gain: 1.4 }
    ],
    spill: {
      origin: new THREE.Vector3(0, 3, -25),
      receivers: ground,
      blockers: [boxFromOccluder('occ_turbine_set'), boxFromOccluder('occ_gate_leaf_west'), boxFromOccluder('occ_gate_leaf_east'), boxFromOccluder('occ_control_core')]
    },
    lights: {
      lights: {
        center: new THREE.Vector3(0, 2, 0),
        span: 52,
        staticCasters: true,
        fixedShadow: { width: 76, depth: 120, resolution: 4096 }
      },
      receivers: [
        { center: new THREE.Vector3(0, 0, 0), normal: new THREE.Vector3(0, 1, 0), span: 52, bias: 0.04, tolerance: 0.13 },
        { center: new THREE.Vector3(0, 4.5, 21), normal: new THREE.Vector3(0, 1, 0), span: 22, bias: 0.04, tolerance: 0.13 },
        { center: new THREE.Vector3(0, 1.2, 4.5), normal: new THREE.Vector3(0, 1, 0), span: 16, bias: 0.04, tolerance: 0.13 }
      ]
    },
    beams: {
      source: [0, 5.2, -31.5],
      aim: [0, 0.8, -15],
      light: [0.45, 0.62, 0.78],
      haze: [0.1, 0.14, 0.18],
      bounds,
      floor: floorY,
      field: [0, 6, -2],
      extent: [44, 12, 52],
      pedestal: [0, -4, 7.5]
    }
  }

  const foundation = {
    localProbe: {
      position: new THREE.Vector3(6, 7.5, 3),
      radius: 26,
      strength: 0.55,
      size: 256,
      exclude: [fx.root],
      zones: [
        { position: new THREE.Vector3(0, 6.2, 20), radius: 9, strength: 0.6, size: 128, exclude: [fx.root] },
        { position: new THREE.Vector3(0, 3.5, -23), radius: 8, strength: 0.6, size: 128, exclude: [fx.root] }
      ]
    }
  }

  const sparkBase = sparkLight.intensity
  function update(seconds) {
    fx.update(seconds)
    const flicker = 0.55 + 0.45 * Math.sin(seconds * 23.0) * Math.sin(seconds * 7.3 + 1.7)
    sparkLight.intensity = sparkBase * Math.max(0.15, flicker)
  }

  function dispose() {
    kit.dispose()
    for (const item of disposables) item.dispose?.()
  }

  return {
    scene,
    bindings,
    foundation,
    colliders,
    walkMeshes,
    shootableMeshes,
    actors: actors.group,
    fx: fx.root,
    lights,
    update,
    getMaterialQuotas: () => computeMaterialQuotas(scene),
    dispose
  }
}
