/**
 * S04 演员层：静态摆位的敌人与 Boss（8 大黄金机位的主体）
 *
 * 模型正面朝 -Z（socket_head / socket_muzzle 位于 -Z 侧）。静态摆位仅用于 S04 摄影与构图核验；
 * S08 运行时敌人由 enemy_ai.js 接管，届时可整体隐藏 level.actors。
 */
import * as THREE from 'three'
import { trs, basisMatrix } from './level_kit.js'

/** 风管侧面攀附姿态：局部 +Y 指向 +X（背离风管面），局部 -Z 仍指向 -Z（沿管向北爬行） */
const DUCT_CLING = basisMatrix(
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(-19.88, 7.1, 5)
)

export const ACTOR_PLACEMENTS = [
  { id: 'sentinel_east', model: 'enemy_sentinel_shield', matrix: trs(15.5, 3.6, 4, 2.05) },
  { id: 'sentinel_tunnel', model: 'enemy_sentinel_shield', matrix: trs(0, 0, -28.2, Math.PI) },
  { id: 'hound_gallery', model: 'enemy_hound_crawler', matrix: trs(-15.12, 4.1, 8.6, 4.602) },
  { id: 'hound_wall', model: 'enemy_hound_crawler', matrix: DUCT_CLING },
  { id: 'bee_a', model: 'enemy_drone_welder', matrix: trs(0.5, 5.5, -12.5, -2.0) },
  { id: 'bee_b', model: 'enemy_drone_welder', matrix: trs(-5.5, 10.2, -10.5, -1.2) },
  { id: 'boss_warden', model: 'enemy_boss_warden', matrix: trs(-0.4, 1.2, 4.7, Math.PI + 0.44) }
]

/** Boss 胸腔外露涡轮核心（局部坐标）：HDR 自发光球 + 辉光锚点 */
export const BOSS_CORE_LOCAL = new THREE.Vector3(0, 2.15, -0.36)
export const BOSS_CORE_GLOW_LOCAL = new THREE.Vector3(0, 2.15, -0.72)

export async function buildActors(kit, ctx) {
  const group = new THREE.Group()
  group.name = 'level::actors'
  ctx.scene.add(group)
  const anchors = {}

  for (const placement of ACTOR_PLACEMENTS) {
    const tpl = await kit.template(placement.model)
    const holder = new THREE.Group()
    holder.name = 'actor::' + placement.id
    holder.applyMatrix4(placement.matrix)
    for (const part of tpl.parts) {
      const mesh = new THREE.Mesh(part.geometry, part.material)
      mesh.name = 'actor::' + placement.id + '::part'
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.userData.actor = placement.id
      holder.add(mesh)
    }
    group.add(holder)
    const sockets = {}
    for (const [name, position] of Object.entries(tpl.sockets)) {
      sockets[name] = position.clone().applyMatrix4(placement.matrix)
    }
    anchors[placement.id] = { matrix: placement.matrix, sockets, holder }
  }

  // Boss 核心：MeshBasicMaterial 走 HDR 直出（不进入 IBL / 介质阴影捕获，避免污染探针）
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.36, 24, 16),
    new THREE.MeshBasicMaterial({ name: 'level::boss_core', color: new THREE.Color(5.2, 1.9, 0.45) })
  )
  core.position.copy(BOSS_CORE_LOCAL)
  core.name = 'actor::boss_core'
  core.userData.actor = 'boss_warden'
  anchors.boss_warden.holder.add(core)
  ctx.disposables.push(core.geometry, core.material)

  return { group, anchors }
}
