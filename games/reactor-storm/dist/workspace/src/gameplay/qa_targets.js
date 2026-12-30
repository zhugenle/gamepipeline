/**
 * S06 QA 靶标（真实 S03 敌人 GLB + 弱点碰撞体）
 *
 * 仅由 `window.__FPS_QA__.spawnTestTargets()` 触发，用于 S06 实战连拍：
 * - 使用真实 `enemy_trooper.glb` / `enemy_bulwark.glb`，朝向（模型 -Z 为正面）对准玩家；
 * - 在弱点挂点（`socket_weak_optic` / `socket_weak_coolant`）沿正面射线求出真实表面，
 *   放置一个仅外凸 2cm 的不可见球体碰撞体（`material.visible = false`，Three.js Raycaster 不检查
 *   material.visible，因此既不渲染又能被命中）；
 * - 根节点打 `userData.enemyId` / `userData.surface = 'metal'` 并 push 进 `level.shootableMeshes`，
 *   使武器射线、连锁电弧与范围技能都能命中真实敌人；
 * - `query()` 供破甲连锁电弧 / 技能电弧取邻近目标世界坐标。
 *
 * 不注册进 `enemy_ai.js` 管理器，保证连拍过程 100% 确定性（不移动、不攻击、不改朝向）。
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'

const TARGET_KINDS = {
  trooper: { glb: 'assets/models/hero/enemy_trooper.glb', weakSocket: 'socket_weak_optic', weakRadius: 0.14 },
  bulwark: { glb: 'assets/models/hero/enemy_bulwark.glb', weakSocket: 'socket_weak_coolant', weakRadius: 0.18 }
}

export function createQaTargets({ scene, shootableMeshes, loader = null } = {}) {
  if (!scene || !Array.isArray(shootableMeshes)) {
    throw new Error('createQaTargets requires { scene, shootableMeshes }')
  }
  const assetLoader = loader || createAssetLoader()
  const targets = []
  const ray = new THREE.Raycaster()
  const origin = new THREE.Vector3()
  const dir = new THREE.Vector3(0, 0, 1)
  const socketWorld = new THREE.Vector3()

  async function build(kind, id) {
    const def = TARGET_KINDS[kind]
    if (!def) throw new Error('unknown QA target kind: ' + kind)
    const { root: model, sockets } = await assetLoader.instantiateGlb(def.glb, { defaultSurface: 'metal' })

    const holder = new THREE.Group()
    holder.name = 'qa-target::' + id
    holder.add(model)
    holder.updateMatrixWorld(true)

    // 弱点碰撞体：沿模型正面（-Z）向内射线，求出弱点挂点高度处的真实表面深度
    const socket = sockets[def.weakSocket] || null
    if (socket) socket.getWorldPosition(socketWorld)
    else socketWorld.set(0, 1, 0)
    origin.set(socketWorld.x, socketWorld.y, -500)
    ray.set(origin, dir)
    ray.near = 0
    ray.far = 1000
    const hits = ray.intersectObject(model, true)
    const frontZ = hits.length > 0 ? hits[0].point.z : -0.3

    const r = def.weakRadius
    const weak = new THREE.Mesh(
      new THREE.SphereGeometry(r, 16, 12),
      new THREE.MeshBasicMaterial({ visible: false })
    )
    weak.name = 'qa-weakpoint::' + id
    weak.position.set(socketWorld.x, socketWorld.y, frontZ + r - 0.02)
    weak.castShadow = false
    weak.receiveShadow = false
    weak.frustumCulled = false
    weak.userData = { weakpoint: true, enemyId: id, surface: 'metal', noLOD: true, prismShadow: false, prismContact: false }
    holder.add(weak)

    holder.userData = { enemyId: id, surface: 'metal', qaTarget: true }
    model.traverse(node => {
      node.userData = node.userData || {}
      node.userData.enemyId = id
      node.userData.surface = 'metal'
    })

    return { id, kind, holder, model, weak, weakLocal: weak.position.clone() }
  }

  async function spawn(specs = []) {
    const out = []
    for (const spec of specs) {
      const id = spec.id || 'qa_' + targets.length
      const t = await build(spec.kind || 'trooper', id)
      const y = spec.y === undefined ? 0 : spec.y
      t.holder.position.set(spec.x || 0, y, spec.z || 0)
      if (spec.faceX !== undefined && spec.faceZ !== undefined) {
        // 让模型 -Z（正面）朝向 face 点
        const dx = spec.faceX - (spec.x || 0)
        const dz = spec.faceZ - (spec.z || 0)
        t.holder.rotation.y = Math.atan2(-dx, -dz)
      } else if (spec.yaw !== undefined) {
        t.holder.rotation.y = spec.yaw
      }
      scene.add(t.holder)
      t.holder.updateMatrixWorld(true)
      t.weakWorld = t.weak.getWorldPosition(new THREE.Vector3())
      t.centerWorld = t.holder.localToWorld(new THREE.Vector3(0, t.weakLocal.y, 0))
      shootableMeshes.push(t.holder)
      targets.push(t)
      out.push({
        id: t.id,
        kind: t.kind,
        weak: t.weakWorld.toArray(),
        center: t.centerWorld.toArray()
      })
    }
    return out
  }

  function query({ position = null, radius = 6, limit = 2, exclude = null } = {}) {
    const out = []
    if (!position) return out
    for (const t of targets) {
      if (exclude && t.id === exclude) continue
      const d = t.weakWorld.distanceTo(position)
      if (d <= radius) out.push({ t, d })
    }
    out.sort((a, b) => a.d - b.d)
    return out.slice(0, Math.max(0, limit)).map(e => e.t.weakWorld.clone())
  }

  function getAimPoint(id, weak = true) {
    const t = targets.find(x => x.id === id)
    if (!t) return null
    return weak ? t.weakWorld : t.centerWorld
  }

  function clear() {
    for (const t of targets) {
      const i = shootableMeshes.indexOf(t.holder)
      if (i >= 0) shootableMeshes.splice(i, 1)
      scene.remove(t.holder)
      t.weak.geometry.dispose()
      t.weak.material.dispose()
    }
    targets.length = 0
  }

  return {
    targets,
    spawn,
    query,
    getAimPoint,
    clear,
    list: () => targets.map(t => ({ id: t.id, kind: t.kind, weak: t.weakWorld.toArray(), center: t.centerWorld.toArray() }))
  }
}
