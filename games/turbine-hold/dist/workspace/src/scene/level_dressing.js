/**
 * S04 场景布景层（Meso / Micro）：
 * 掩体簇复合配件、导流槽、蒸汽阀站、管廊与通风管、爬梯/排风扇/标牌/警示灯/灭火器、
 * 地面管束、墙面线缆管、冷却水断管、平台支腿、真实比例微细节。
 */
import * as THREE from 'three'
import { trs, boxAt, cylAt, mulberry32 } from './level_kit.js'
import { LAYOUT, DRAIN_RECTS } from './level_layout_data.js'

const FLOOR_ZONE = [-20.5, 20.5, -24.5, 24.5]
const ZONES = {
  C4: [-6.4, 6.4, 0.6, 8.4],
  C7: [-9.4, 9.4, 16.6, 25.4],
  C8: [13.6, 17.4, -15.4, 19.4],
  C9: [-19.4, -15.6, -17.4, 19.4]
}

const ACCESSORY_POOL = [
  { name: 'prop_oil_barrel', r: 0.45 },
  { name: 'prop_cable_reel', r: 0.8 },
  { name: 'prop_tool_cart', r: 0.7 },
  { name: 'prop_ammo_crate', r: 0.5 },
  { name: 'prop_concrete_block_full', r: 1.2 }
]

export async function buildDressing(kit, ctx, mats) {
  const { colliders } = ctx
  const rnd = mulberry32(20260404)
  const occupied = []
  const cover = { tag: 'coverCluster', cast: true, receive: true, shoot: true }
  const detail = { tag: 'detail', cast: true, receive: true }
  const solid = { tag: 'detail', cast: true, receive: true, shoot: true }

  // 1) 9 个掩体簇（48 件，rotation_y_deg = 0，与 S01 布局一致）
  for (const cluster of LAYOUT.cover) {
    for (const p of cluster.full) {
      kit.place('prop_switchgear_cabinet_full', trs(p[0], p[1], p[2], 0), cover)
      occupied.push({ x: p[0], z: p[2], r: 1.35 })
      colliders.push(new THREE.Box3(new THREE.Vector3(p[0] - 1.1, p[1], p[2] - 0.64), new THREE.Vector3(p[0] + 1.1, p[1] + 2.2, p[2] + 0.64)))
    }
    for (const p of cluster.half) {
      kit.place('prop_steel_crate_half', trs(p[0], p[1], p[2], 0), cover)
      occupied.push({ x: p[0], z: p[2], r: 1.35 })
      colliders.push(new THREE.Box3(new THREE.Vector3(p[0] - 1.2, p[1], p[2] - 0.55), new THREE.Vector3(p[0] + 1.2, p[1] + 1.1, p[2] + 0.55)))
    }
  }

  // 2) 每簇复合配件：斜置配件 + 警示灯
  for (const cluster of LAYOUT.cover) {
    const zone = ZONES[cluster.id] || FLOOR_ZONE
    const items = [...cluster.full, ...cluster.half]
    for (const p of items) {
      const count = rnd() < 0.55 ? 1 : 0
      for (let k = 0; k < count; k++) {
        const pick = ACCESSORY_POOL[Math.floor(rnd() * ACCESSORY_POOL.length)]
        for (let attempt = 0; attempt < 6; attempt++) {
          const angle = rnd() * Math.PI * 2
          const dist = 1.5 + rnd() * 0.9
          const x = p[0] + Math.cos(angle) * dist
          const z = p[2] + Math.sin(angle) * dist
          if (x < zone[0] || x > zone[1] || z < zone[2] || z > zone[3]) continue
          if (occupied.some(o => Math.hypot(x - o.x, z - o.z) < o.r + pick.r + 0.25)) continue
          kit.place(pick.name, trs(x, p[1], z, rnd() * Math.PI * 2), solid)
          occupied.push({ x, z, r: pick.r })
          break
        }
      }
    }
    const anchor = cluster.full[0] || cluster.half[0]
    if (anchor) {
      const top = cluster.full[0] ? 2.18 : 1.03
      kit.place('prop_warning_beacon', trs(anchor[0] + 0.5, anchor[1] + top, anchor[2], 0), { tag: 'detail', cast: false, receive: false })
    }
  }

  // 3) 导流槽（2m × 6m，顶面与花纹钢板齐平）
  for (const r of DRAIN_RECTS) {
    kit.place('arch_floor_drain_channel', trs((r[0] + r[2]) / 2, -0.19, (r[1] + r[3]) / 2, 0), { tag: 'detail', cast: false, receive: true, walk: true })
  }

  // 4) 北侧蒸汽阀站（阀组 + 压力罐 + 泄压口）
  const station = { name: 'level::valve_station', tag: 'archMacro', cast: true, receive: true }
  kit.add(mats.concrete, boxAt(4.6, 0.25, 2.4, 0, 0.125, -13.5), station)
  kit.add(mats.vessel, cylAt(0.55, 2.0, -1.3, 1.25, -13.5, { seg: 20 }), station)
  kit.add(mats.vessel, cylAt(0.55, 2.0, 1.3, 1.25, -13.5, { seg: 20 }), station)
  kit.add(mats.bronze, cylAt(0.22, 4.4, 0, 1.2, -13.5, { axis: 'x', seg: 16 }), station)
  kit.add(mats.brass, cylAt(0.3, 0.12, -1.3, 2.3, -13.5, { seg: 16 }), station)
  kit.add(mats.brass, cylAt(0.3, 0.12, 1.3, 2.3, -13.5, { seg: 16 }), station)
  kit.place('prop_valve_wheel', trs(-1.3, 2.36, -13.5, 0), detail)
  kit.place('prop_valve_wheel', trs(1.3, 2.36, -13.5, 0), detail)
  kit.place('prop_valve_wheel', trs(0, 1.42, -13.2, 0), detail)
  kit.place('prop_steam_vent_nozzle', trs(0, 2.4, -13.5, 0), detail)
  kit.place('prop_steam_vent_nozzle', trs(-2.2, 1.25, -13.5, Math.PI / 2), detail)

  // 5) 东西墙多层管束支架 + 高位通风管
  for (const z of [-11, -5, 1, 7]) {
    kit.place('arch_pipe_rack', trs(-21.3, 0, z, 0), { tag: 'archMacro', cast: true, receive: true, shoot: true })
    kit.place('arch_pipe_rack', trs(21.3, 0, z, Math.PI), { tag: 'archMacro', cast: true, receive: true, shoot: true })
  }
  for (const z of [-13, -7, -1, 5, 11]) {
    kit.place('arch_duct_run', trs(-21.0, 6.2, z, 0), { tag: 'archMacro', cast: true, receive: true })
    kit.place('arch_duct_run', trs(21.0, 6.2, z, Math.PI), { tag: 'archMacro', cast: true, receive: true })
  }
  // 管廊栏杆外沿检修灯带（为爬壁猎犬提供冷青勾边光源）
  kit.add(mats.coldGlow, boxAt(0.06, 0.08, 3.0, -14.99, 4.02, 8.6), { name: 'level::inspection_strip', tag: 'detail', cast: false, receive: false })

  // 6) 东南 / 西南冷却液储罐
  kit.place('prop_coolant_tank', trs(-19.5, 0, 23.75, 0), { tag: 'archMacro', cast: true, receive: true, shoot: true })
  kit.place('prop_coolant_tank', trs(19.5, 0, 23.75, Math.PI), { tag: 'archMacro', cast: true, receive: true, shoot: true })

  // 7) 爬梯 / 排风扇 / 标牌 / 灭火器
  for (const z of [-18, 16]) {
    kit.place('prop_caged_ladder', trs(-21.61, 0, z, -Math.PI / 2), detail)
    kit.place('prop_caged_ladder', trs(21.61, 0, z, Math.PI / 2), detail)
  }
  kit.place('prop_exhaust_fan', trs(-21.8, 9.5, -20, -Math.PI / 2), detail)
  kit.place('prop_exhaust_fan', trs(21.8, 9.5, -20, Math.PI / 2), detail)
  kit.place('prop_exhaust_fan', trs(-14, 9.5, -25.8, Math.PI), detail)
  kit.place('prop_exhaust_fan', trs(14, 9.5, -25.8, Math.PI), detail)
  for (const x of [-12, 12]) kit.place('prop_warning_sign', trs(x, 2.4, -25.9, Math.PI), detail)
  for (const x of [-6, 6]) kit.place('prop_warning_sign', trs(x, 2.4, 25.9, 0), detail)
  for (const z of [-6, 6]) {
    kit.place('prop_warning_sign', trs(-21.9, 2.4, z, -Math.PI / 2), detail)
    kit.place('prop_warning_sign', trs(21.9, 2.4, z, Math.PI / 2), detail)
  }
  kit.place('prop_fire_extinguisher', trs(2.9, 4.5, 21.0, Math.PI), detail)
  kit.place('prop_fire_extinguisher', trs(6.2, 1.2, 1.2, 0), detail)
  kit.place('prop_fire_extinguisher', trs(17.2, 3.6, 0, Math.PI / 2), detail)
  kit.place('prop_fire_extinguisher', trs(-19.2, 3.0, 0, -Math.PI / 2), detail)
  kit.place('prop_fire_extinguisher', trs(4.6, 0, -24.4, 0), detail)
  kit.place('prop_warning_beacon', trs(-5.5, 7.88, -25.9, 0), { tag: 'detail', cast: false, receive: false })
  kit.place('prop_warning_beacon', trs(5.5, 7.88, -25.9, 0), { tag: 'detail', cast: false, receive: false })

  // 8) 墙面管汇面板
  kit.place('prop_pipe_flange_set', trs(-16, 0, -25.72, Math.PI), detail)
  kit.place('prop_pipe_flange_set', trs(21.72, 0, -18, Math.PI / 2), detail)
  kit.place('prop_pipe_flange_set', trs(-21.72, 0, 14, -Math.PI / 2), detail)

  // 9) 地面管束 + 法兰
  const pipes = { name: 'level::floor_pipes', tag: 'detail', cast: true, receive: true }
  for (const x of [-19.2, -18.75, 19.2, 18.75]) {
    kit.add(mats.blued, cylAt(0.14, 34, x, 0.16, 1, { axis: 'z', seg: 12, density: 1 }), pipes)
    for (let z = -14; z <= 16; z += 6) {
      kit.add(mats.brass, cylAt(0.2, 0.1, x, 0.16, z, { axis: 'z', seg: 12, density: 1 }), pipes)
    }
  }

  // 10) 墙面高位线缆管
  const conduits = { name: 'level::wall_conduits', tag: 'detail', cast: false, receive: true }
  for (const [y, r] of [[10.6, 0.16], [11.0, 0.11]]) {
    kit.add(mats.blued, cylAt(r, 44, 0, y, -25.7, { axis: 'x', seg: 12, density: 1 }), conduits)
    kit.add(mats.blued, cylAt(r, 44, 0, y, 25.7, { axis: 'x', seg: 12, density: 1 }), conduits)
    kit.add(mats.blued, cylAt(r, 52, -21.7, y, 0, { axis: 'z', seg: 12, density: 1 }), conduits)
    kit.add(mats.blued, cylAt(r, 52, 21.7, y, 0, { axis: 'z', seg: 12, density: 1 }), conduits)
  }

  // 11) 破裂冷却水管（东墙 → 断口在 x=7.5，水幕由此下泄）
  const coolant = { name: 'level::coolant_pipe', tag: 'detail', cast: true, receive: true }
  kit.add(mats.blued, cylAt(0.2, 15, 14.5, 6.8, 3.5, { axis: 'x', seg: 14, density: 1 }), coolant)
  kit.add(mats.brass, cylAt(0.27, 0.14, 7.5, 6.8, 3.5, { axis: 'x', seg: 14, density: 1 }), coolant)
  for (const x of [10, 16]) {
    kit.add(mats.darkSteel, cylAt(0.03, 9.2, x, 11.4, 3.5, { seg: 8, density: 1 }), coolant)
  }

  // 12) 走道 / 管廊支腿与纵梁（模块本身只有 0.5m 厚甲板）
  const legs = { name: 'level::walkway_supports', tag: 'archMacro', cast: true, receive: true }
  for (const z of [-15, -9, -3, 3, 9, 15, 19]) {
    for (const x of [13.4, 17.6]) kit.add(mats.darkSteel, boxAt(0.3, 2.8, 0.3, x, 1.4, z), legs)
  }
  for (const x of [13.4, 17.6]) kit.add(mats.darkSteel, boxAt(0.2, 0.3, 36, x, 2.95, 2), legs)
  for (const z of [-17, -11, -5, 1, 7, 13, 19]) {
    for (const x of [-19.6, -15.4]) kit.add(mats.darkSteel, boxAt(0.3, 2.2, 0.3, x, 1.1, z), legs)
  }
  for (const x of [-19.6, -15.4]) kit.add(mats.darkSteel, boxAt(0.2, 0.3, 38, x, 2.35, 1), legs)

  // 13) 平台杂物
  kit.place('prop_ammo_crate', trs(-2.2, 4.5, 19.2, 0.3), solid)
  kit.place('prop_ammo_crate', trs(2.4, 4.5, 18.6, -0.4), solid)
  kit.place('prop_ammo_can', trs(-1.6, 4.5, 19.5, 0.8), detail)
  kit.place('prop_ammo_can', trs(-1.45, 4.5, 19.62, 2.1), detail)
  kit.place('prop_ammo_can', trs(2.9, 4.5, 18.9, 1.2), detail)
  kit.place('prop_tool_cart', trs(16.6, 3.6, -2, 0.25), solid)
  kit.place('prop_cable_reel', trs(-18.8, 3.0, -4, 0.4), solid)
  kit.place('prop_oil_barrel', trs(16.9, 3.6, 8.5, 0), solid)
  kit.place('prop_oil_barrel', trs(-18.9, 3.0, 6.5, 0), solid)

  // 14) 真实比例微细节（紧固件包 0.18m，禁止放大）
  for (const cluster of LAYOUT.cover) {
    if (cluster.center[1] > 0.1) continue
    for (let i = 0; i < 3; i++) {
      const angle = rnd() * Math.PI * 2
      const dist = 1.7 + rnd() * 1.3
      const x = cluster.center[0] + Math.cos(angle) * dist
      const z = cluster.center[2] + Math.sin(angle) * dist
      if (Math.abs(x) > 20.5 || Math.abs(z) > 24.5) continue
      kit.place('prop_micro_fasteners_pack', trs(x, 0, z, rnd() * Math.PI * 2, 1), { tag: 'detail', cast: false, receive: true })
    }
  }

  return { occupied }
}
