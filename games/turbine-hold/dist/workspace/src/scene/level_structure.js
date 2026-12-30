/**
 * S04 场景结构层（Macro）：地面、四面墙、闸门与隧道、顶棚、吊车、涡轮机组、平台、坡道
 *
 * 坐标：米制，Y 向上，+X 东，-Z 北，+Z 南。外壳（墙/顶/隧道）不投影，让 Lookdev 主光作为
 * 「顶棚钠灯阵列」直接照进大厅；结构件（桁架/吊车/平台/坡道）正常投影。
 */
import * as THREE from 'three'
import { HALL, trs, boxAt, cylAt, worldUv, basisMatrix } from './level_kit.js'
import { LAYOUT, DRAIN_RECTS, CONCRETE_RECTS } from './level_layout_data.js'

export async function loadLevelMaterials(kit, disposables) {
  const [deckPlate, blued, brass, bronze, concrete, painted, enamel, darkSteel, hazard, vessel] = await Promise.all([
    kit.material('steel_deck_plate', { set: 'steel_deck_plate', surface: 'metal' }),
    kit.material('blued_steel', { set: 'blued_steel_4k', surface: 'metal' }),
    kit.material('brushed_brass', { set: 'brushed_brass_4k', surface: 'metal' }),
    kit.material('oxidized_bronze', { set: 'oxidized_bronze_4k', surface: 'metal' }),
    kit.material('wet_concrete', { set: 'wet_oily_concrete', surface: 'stone' }),
    kit.material('rusty_paint', { set: 'rusty_painted_metal', surface: 'paint' }),
    kit.material('enamel_slate', { set: 'wet_enamel_slate_4k', surface: 'paint' }),
    kit.material('dark_steel', { set: 'blued_steel_4k', surface: 'metal', color: 0x9aa3ab }),
    kit.material('hazard_pennant', { set: 'rusty_painted_metal', surface: 'paint', color: 0xff8a2a }),
    kit.material('vessel_paint', { set: 'rusty_painted_metal', surface: 'paint', color: 0x8a9aa2 })
  ])
  const coldGlow = new THREE.MeshStandardMaterial({
    name: 'level::cold_glow',
    color: 0x06141a,
    emissive: new THREE.Color('#7fe6ff'),
    emissiveIntensity: 7,
    roughness: 0.45,
    metalness: 0
  })
  coldGlow.userData.surface = 'paint'
  const warmGlow = new THREE.MeshStandardMaterial({
    name: 'level::warm_glow',
    color: 0x1a0d04,
    emissive: new THREE.Color('#ffb347'),
    emissiveIntensity: 8,
    roughness: 0.45,
    metalness: 0
  })
  warmGlow.userData.surface = 'paint'
  disposables.push(coldGlow, warmGlow)
  return { deckPlate, blued, brass, bronze, concrete, painted, enamel, darkSteel, hazard, vessel, coldGlow, warmGlow }
}

function inRects(x, z, rects) {
  for (const r of rects) {
    if (x >= r[0] && x < r[2] && z >= r[1] && z < r[3]) return true
  }
  return false
}

/** 地面：混凝土垫层（裸地）+ 垫层下的基底 + 2m 花纹钢板（留 1.5cm 缝） */
function buildFloor(kit, ctx, mats) {
  const { scene, walkMeshes, shootableMeshes } = ctx
  const cell = HALL.cell
  const nx = Math.round((HALL.maxX - HALL.minX) / cell)
  const nz = Math.round((HALL.maxZ - HALL.minZ) / cell)
  const concreteGeos = []
  const substrateGeos = []
  const plateGeos = []
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const cx = HALL.minX + (i + 0.5) * cell
      const cz = HALL.minZ + (j + 0.5) * cell
      if (inRects(cx, cz, DRAIN_RECTS)) continue
      const quad = new THREE.PlaneGeometry(cell, cell)
      quad.rotateX(-Math.PI / 2)
      quad.translate(cx, 0, cz)
      worldUv(quad, 2)
      if (inRects(cx, cz, CONCRETE_RECTS)) {
        concreteGeos.push(quad)
      } else {
        substrateGeos.push(quad)
        plateGeos.push(boxAt(cell - 0.015, 0.04, cell - 0.015, cx, 0, cz, 0, 1))
      }
    }
  }
  const concrete = kit.mergedMesh(concreteGeos, mats.concrete, { name: 'level::floor_concrete', tag: 'bareFloor', cast: false, receive: true })
  const substrate = kit.mergedMesh(substrateGeos, mats.concrete, { name: 'level::floor_substrate', tag: 'substrate', cast: false, receive: true })
  const plates = kit.mergedMesh(plateGeos, mats.deckPlate, { name: 'level::floor_plates', tag: 'detail', cast: false, receive: true })
  scene.add(concrete, substrate, plates)
  walkMeshes.push(concrete, substrate, plates)
  shootableMeshes.push(concrete, substrate, plates)
  return { concrete, substrate, plates }
}

/** 四面墙（3 套墙板混搭 + 壁柱 + 腰梁）、北闸门与门后检修隧道 */
function buildShell(kit, ctx, mats) {
  const kits = ['arch_hall_wall_kit', 'arch_hall_wall_kit_b', 'arch_hall_wall_kit_c']
  const seq = [0, 2, 1, 0, 2, 0, 1, 2, 0, 1, 2, 0, 2, 1]
  let cursor = 0
  const next = () => kits[seq[cursor++ % seq.length]]
  const wall = { tag: 'archMacro', cast: false, receive: true }

  for (const x of [-20, -16, -12, -8, 8, 12, 16, 20]) kit.place(next(), trs(x, 0, -26.43, Math.PI), wall)
  for (let x = -20; x <= 20; x += 4) kit.place(next(), trs(x, 0, 26.43, 0), wall)
  for (let z = -24; z <= 24; z += 4) kit.place(next(), trs(-22.43, 0, z, -Math.PI / 2), wall)
  for (let z = -24; z <= 24; z += 4) kit.place(next(), trs(22.43, 0, z, Math.PI / 2), wall)

  const shell = { name: 'level::shell', tag: 'archMacro', cast: false, receive: true }
  kit.add(mats.blued, boxAt(1, 7.88, 0.85, -5.5, 3.94, -26.43), shell)
  kit.add(mats.blued, boxAt(1, 7.88, 0.85, 5.5, 3.94, -26.43), shell)
  kit.add(mats.enamel, boxAt(12, 8.12, 0.85, 0, 11.94, -26.43), shell)
  kit.add(mats.blued, boxAt(10.6, 0.5, 1.1, 0, 8.13, -26.3), shell)
  kit.place('arch_breach_gate', trs(0, 0, -25.76, Math.PI), { tag: 'archMacro', cast: true, receive: true, shoot: true })

  const tunnel = { name: 'level::tunnel', tag: 'archMacro', cast: false, receive: true }
  kit.add(mats.concrete, boxAt(0.4, 6.4, 7.5, -3.4, 3.2, -30.6), tunnel)
  kit.add(mats.concrete, boxAt(0.4, 6.4, 7.5, 3.4, 3.2, -30.6), tunnel)
  kit.add(mats.concrete, boxAt(7.2, 0.4, 7.5, 0, 6.6, -30.6), tunnel)
  kit.add(mats.concrete, boxAt(7.2, 6.4, 0.4, 0, 3.2, -34.55), tunnel)
  kit.add(mats.deckPlate, boxAt(6.4, 0.04, 8.35, 0, 0, -30.175, 0, 1), { name: 'level::tunnel_floor', cast: false, receive: true })
  kit.add(mats.coldGlow, boxAt(5.2, 0.22, 0.06, 0, 4.6, -34.3, 0, 1), { name: 'level::tunnel_glow', cast: false, receive: false })

  const pilaster = { name: 'level::pilasters', tag: 'archMacro', cast: false, receive: true }
  for (const x of [-18, -10, 6, 14]) kit.add(mats.darkSteel, boxAt(0.5, 16, 0.34, x, 8, -25.83), pilaster)
  for (const x of [-18, -10, -2, 6, 14]) kit.add(mats.darkSteel, boxAt(0.5, 16, 0.34, x, 8, 25.83), pilaster)
  for (const z of [-20, -12, -4, 4, 12, 20]) {
    kit.add(mats.darkSteel, boxAt(0.34, 16, 0.5, -21.83, 8, z), pilaster)
    kit.add(mats.darkSteel, boxAt(0.34, 16, 0.5, 21.83, 8, z), pilaster)
  }

  const girt = { name: 'level::girts', tag: 'archMacro', cast: false, receive: true }
  kit.add(mats.darkSteel, boxAt(44, 0.3, 0.22, 0, 8.2, -25.89), girt)
  kit.add(mats.darkSteel, boxAt(44, 0.3, 0.22, 0, 8.2, 25.89), girt)
  kit.add(mats.darkSteel, boxAt(0.22, 0.3, 52, -21.89, 8.2, 0), girt)
  kit.add(mats.darkSteel, boxAt(0.22, 0.3, 52, 21.89, 8.2, 0), girt)
}

/** 顶棚：金属屋面板 + 檩条 + 7 榀桁架 + 28 盏钠灯 */
function buildCeiling(kit, ctx, mats) {
  kit.add(mats.blued, boxAt(44.6, 0.3, 52.6, 0, 16.15, 0, 0, 4), { name: 'level::roof', tag: 'archMacro', cast: false, receive: true })
  for (let z = -24; z <= 24; z += 4) {
    kit.add(mats.blued, boxAt(44, 0.34, 0.24, 0, 15.83, z), { name: 'level::purlins', tag: 'archMacro', cast: true, receive: true })
  }
  for (const z of [-24, -16, -8, 0, 8, 16, 24]) {
    kit.place('arch_ceiling_truss', trs(0, 13.6, z), { tag: 'archMacro', cast: true, receive: true, shoot: true })
    for (const x of [-15, -5, 5, 15]) {
      kit.place('prop_sodium_highbay_lamp', trs(x, 13.02, z), { tag: 'detail', cast: false, receive: false })
    }
  }
}

/** 双桥式吊车 + 吊钩 + 钢索 + 风动警示旗 */
function buildCranes(kit, ctx, mats) {
  kit.place('arch_gantry_crane', trs(0, 11.6, -12, Math.PI), { tag: 'archMacro', cast: true, receive: true, shoot: true })
  kit.place('arch_gantry_crane', trs(0, 11.6, 4, 0), { tag: 'archMacro', cast: true, receive: true, shoot: true })
  for (const [x, z] of [[-4, -12], [4, 4]]) {
    kit.place('landmark_crane_hook', trs(x, 8.6, z), { tag: 'detail', cast: true, receive: true })
    for (const dx of [-0.14, 0.14]) {
      kit.add(mats.darkSteel, cylAt(0.03, 0.7, x + dx, 11.3, z, { seg: 8, density: 1 }), { name: 'level::crane_cables', tag: 'detail' })
    }
  }

  // D04 风动生长标签：几何局部 y=0 为固定端、向 +Y 延伸，实例绕 X 翻转 180° 悬挂
  const pennant = new THREE.BoxGeometry(0.16, 1.5, 0.02)
  pennant.translate(0, 0.75, 0)
  pennant.computeBoundingBox()
  const size = pennant.boundingBox.getSize(new THREE.Vector3())
  pennant.userData.detailShape = [size.x, size.y, size.z, 0]
  ctx.disposables.push(pennant)
  const hang = [
    [-12, 11.6, -12],
    [-6, 11.6, -12],
    [6, 11.6, -12],
    [12, 11.6, -12],
    [-10, 11.6, 4],
    [-2, 11.6, 4],
    [8, 11.6, 4],
    [14, 11.6, 4],
    [-15.1, 3.0, 2],
    [13.1, 3.6, -4],
    [-9.9, 4.5, 20.5],
    [9.9, 4.5, 20.5]
  ]
  const growth = []
  for (const [x, y, z] of hang) {
    const mesh = new THREE.Mesh(pennant, mats.hazard)
    mesh.applyMatrix4(trs(x, y, z, 0, 1, 1, 1, Math.PI, 0))
    mesh.userData.growth = 'blade'
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.name = 'level::pennant'
    ctx.scene.add(mesh)
    growth.push(mesh)
  }
  return growth
}

/** 涡轮机组：机匣（西端开口）+ 转子（轴朝东插入机匣）+ 排气立管 */
function buildTurbine(kit) {
  kit.place('arch_turbine_casing', trs(-3, 0, -4), { tag: 'archMacro', cast: true, receive: true, shoot: true })
  kit.place('landmark_turbine_rotor', trs(-12.19, 1.2, -4, -Math.PI / 2), { tag: 'detail', cast: true, receive: true })
  kit.place('arch_exhaust_stack', trs(0, 7.0, -4), { tag: 'archMacro', cast: true, receive: true, shoot: true })
}

function railRowZ(kit, x, y, z0, z1, rotY, skip) {
  const count = Math.max(1, Math.round((z1 - z0) / 2.4))
  const start = z0 + (z1 - z0 - count * 2.4) / 2 + 1.2
  for (let i = 0; i < count; i++) {
    const z = start + i * 2.4
    if (skip && z + 1.2 > skip[0] && z - 1.2 < skip[1]) continue
    kit.place('arch_parapet_rail', trs(x, y, z, rotY), { tag: 'detail', cast: true, receive: true })
  }
}

function railRowX(kit, z, y, x0, x1, rotY, skip) {
  const count = Math.max(1, Math.round((x1 - x0) / 2.4))
  const start = x0 + (x1 - x0 - count * 2.4) / 2 + 1.2
  for (let i = 0; i < count; i++) {
    const x = start + i * 2.4
    if (skip && x + 1.2 > skip[0] && x - 1.2 < skip[1]) continue
    kit.place('arch_parapet_rail', trs(x, y, z, rotY), { tag: 'detail', cast: true, receive: true })
  }
}

/** 四座平台 + 立柱 + 控制核心 + 全部护栏 */
function buildPlatforms(kit, ctx, mats) {
  const walk = { tag: 'archMacro', cast: true, receive: true, walk: true, shoot: true }
  // 控制平台：资产甲板顶面 local y=1.16 → 世界 4.5；中央控制台基座位于世界 z 20~23
  kit.place('arch_control_deck', trs(0, 3.34, 21), walk)
  for (const x of [-9, -3, 3, 9]) {
    for (const z of [17, 25]) kit.place('arch_support_column', trs(x, 0, z), { tag: 'archMacro', cast: true, receive: true, shoot: true })
  }
  kit.place('landmark_control_core', trs(0, 4.5, 22.7), { tag: 'detail', cast: true, receive: true, shoot: true })

  // 东侧走道（模块顶面 local y=0.5 → 世界 3.6）与西侧管廊（世界 3.0）
  for (let z = -14; z <= 18; z += 4) kit.place('arch_walkway_module', trs(15.5, 3.1, z), walk)
  for (let z = -16; z <= 16; z += 4) kit.place('arch_walkway_module', trs(-17.5, 2.5, z), walk)
  kit.add(mats.deckPlate, boxAt(5, 0.5, 2, -17.5, 2.75, 19, 0, 1), { name: 'level::gallery_filler', tag: 'archMacro', cast: true, receive: true })

  // 检修平台（程序化）
  kit.add(mats.deckPlate, boxAt(14, 0.12, 9, 0, 1.14, 4.5, 0, 1), { name: 'level::service_deck', tag: 'archMacro', cast: true, receive: true })
  const frame = { name: 'level::service_frame', tag: 'archMacro', cast: true, receive: true }
  kit.add(mats.blued, boxAt(14, 0.3, 0.2, 0, 0.93, 0.1), frame)
  kit.add(mats.blued, boxAt(14, 0.3, 0.2, 0, 0.93, 8.9), frame)
  kit.add(mats.blued, boxAt(0.2, 0.3, 9, -6.9, 0.93, 4.5), frame)
  kit.add(mats.blued, boxAt(0.2, 0.3, 9, 6.9, 0.93, 4.5), frame)
  for (const x of [-6.8, 0, 6.8]) {
    for (const z of [0.3, 4.5, 8.7]) kit.add(mats.blued, boxAt(0.24, 0.93, 0.24, x, 0.465, z), frame)
  }

  // 护栏：控制平台北缘留 5.6m 斜坡缺口；走道/管廊在接坡处留口
  railRowX(kit, 16.12, 4.5, -10, -2.8, Math.PI)
  railRowX(kit, 16.12, 4.5, 2.8, 10, Math.PI)
  railRowZ(kit, 9.88, 4.5, 20.5, 26, Math.PI / 2)
  railRowZ(kit, -9.88, 4.5, 20.5, 26, -Math.PI / 2)
  railRowZ(kit, 13.12, 3.6, -16, 20, Math.PI / 2, [17.5, 20.5])
  railRowZ(kit, 17.88, 3.6, -16, 20, -Math.PI / 2)
  railRowZ(kit, -15.12, 3.0, -18, 20, -Math.PI / 2, [17.5, 20.5])
  railRowZ(kit, -19.88, 3.0, -18, 20, Math.PI / 2)
  railRowX(kit, 0.12, 1.2, -7, 7, 0)
  railRowX(kit, 8.88, 1.2, -7, -2.2, Math.PI)
  railRowX(kit, 8.88, 1.2, 2.2, 7, Math.PI)
  railRowZ(kit, -6.88, 1.2, 0, 2.8, -Math.PI / 2)
  railRowZ(kit, -6.88, 1.2, 6.2, 9, -Math.PI / 2)
  railRowZ(kit, 6.88, 1.2, 0, 2.8, Math.PI / 2)
  railRowZ(kit, 6.88, 1.2, 6.2, 9, Math.PI / 2)
}

/** 7 条坡道（程序化：防滑面板 + 侧梁 + 扶手 + 支腿） */
function buildRamps(kit, ctx, mats) {
  const up = new THREE.Vector3(0, 1, 0)
  for (const ramp of LAYOUT.ramps) {
    const s = new THREE.Vector3(...ramp.start)
    const e = new THREE.Vector3(...ramp.end)
    const dir = e.clone().sub(s)
    const length = dir.length()
    const zAxis = dir.clone().normalize()
    const xAxis = up.clone().cross(zAxis).normalize()
    const yAxis = zAxis.clone().cross(xAxis).normalize()
    const mid = s.clone().add(e).multiplyScalar(0.5)
    const at = (dx, dy, dz) =>
      basisMatrix(xAxis, yAxis, zAxis, mid.clone().addScaledVector(xAxis, dx).addScaledVector(yAxis, dy).addScaledVector(zAxis, dz))

    const thickness = 0.14
    const deck = new THREE.BoxGeometry(ramp.width, thickness, length)
    deck.applyMatrix4(at(0, -thickness / 2, 0))
    kit.add(mats.deckPlate, worldUv(deck, 1), { name: 'level::ramp_deck', tag: 'detail', cast: true, receive: true })

    for (const side of [-1, 1]) {
      const sx = side * (ramp.width / 2 - 0.06)
      const stringer = new THREE.BoxGeometry(0.12, 0.34, length)
      stringer.applyMatrix4(at(sx, -0.24, 0))
      kit.add(mats.blued, worldUv(stringer, 1), { name: 'level::ramp_frame', tag: 'detail' })
      for (const h of [1.02, 0.55]) {
        const bar = new THREE.BoxGeometry(0.05, 0.05, length)
        bar.applyMatrix4(at(sx, h, 0))
        kit.add(mats.blued, worldUv(bar, 1), { name: 'level::ramp_frame', tag: 'detail' })
      }
      const posts = Math.max(2, Math.round(length / 1.4))
      for (let i = 0; i <= posts; i++) {
        const t = (i / posts - 0.5) * (length - 0.12)
        const post = new THREE.BoxGeometry(0.05, 1.02, 0.05)
        post.applyMatrix4(at(sx, 0.51, t))
        kit.add(mats.blued, worldUv(post, 1), { name: 'level::ramp_frame', tag: 'detail' })
      }
    }

    for (const t of [0.3, 0.6, 0.85]) {
      const p = s.clone().lerp(e, t)
      const h = p.y - 0.3
      if (h < 0.5) continue
      for (const side of [-1, 1]) {
        const offset = xAxis.clone().multiplyScalar(side * (ramp.width / 2 - 0.1))
        kit.add(mats.blued, boxAt(0.16, h, 0.16, p.x + offset.x, h / 2, p.z + offset.z, 0, 1), { name: 'level::ramp_frame', tag: 'detail' })
      }
    }
  }
}

export async function buildStructure(kit, ctx) {
  const mats = await loadLevelMaterials(kit, ctx.disposables)
  const ground = buildFloor(kit, ctx, mats)
  buildShell(kit, ctx, mats)
  buildCeiling(kit, ctx, mats)
  const growth = buildCranes(kit, ctx, mats)
  buildTurbine(kit)
  buildPlatforms(kit, ctx, mats)
  buildRamps(kit, ctx, mats)
  return { mats, ground, growth }
}
