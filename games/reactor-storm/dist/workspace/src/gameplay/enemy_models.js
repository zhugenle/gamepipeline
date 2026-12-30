/**
 * REACTOR STORM · 敌军模型池（S08）
 *
 * 职责：
 * - 在 boot 阶段一次性实例化 5 类 S03 敌军 GLB（crawler / trooper / wasp / bulwark / boss），
 *   运行期只做「取出 / 归还」，**零运行时 GLB 克隆、零着色器重编译、零逐帧分配**。
 * - 为每个实例生成与真实模型正面贴合的弱点碰撞体（沿模型正面 -Z 向内射线求表面， sphere 仅外凸 2cm），
 *   并把根节点打上 `userData.enemyId` / `userData.surface`，使 weapon_system 的
 *   `findAncestorData(hit.object, 'weakpoint' | 'enemyId' | 'surface')` 部位伤害链路直接生效。
 * - 所有敌军网格关闭阴影投影 / 接触阴影 / LOD（`prismShadow:false, prismContact:false, noLOD:true`），
 *   动态敌人不进 Lookdev 阴影通道，直接削掉每帧 shadow pass 的 draw call。
 *
 * 朝向约定（与 S03 精修资产一致）：**模型正面 = -Z**，因此「面向目标」= `rotation.y = atan2(-dx, -dz)`。
 * 严禁使用 `Object3D.lookAt()`（它把 +Z 转向目标，会造成历史缺陷里的「朝向反转」）。
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'

/** 几何指标取自 S03 GLB 实测（bbox / socket 节点），单位：米 */
export const ENEMY_MODEL_DEFS = Object.freeze({
  crawler: {
    glb: 'assets/models/hero/enemy_crawler.glb',
    weakSocket: 'socket_weak_core',
    weakRadius: 0.17,
    height: 1.06,
    bodyRadius: 0.46,
    coreColor: 0xff7a2e
  },
  trooper: {
    glb: 'assets/models/hero/enemy_trooper.glb',
    weakSocket: 'socket_weak_optic',
    weakRadius: 0.15,
    height: 2.0,
    bodyRadius: 0.52,
    coreColor: 0x62e8ff
  },
  wasp: {
    glb: 'assets/models/hero/enemy_wasp.glb',
    weakSocket: 'socket_weak_battery',
    weakRadius: 0.16,
    height: 0.42,
    bodyRadius: 0.56,
    coreColor: 0xffd24a
  },
  bulwark: {
    glb: 'assets/models/hero/enemy_bulwark.glb',
    weakSocket: 'socket_weak_coolant',
    weakRadius: 0.2,
    height: 2.6,
    bodyRadius: 0.82,
    coreColor: 0x7dffb0
  },
  boss: {
    glb: 'assets/models/hero/enemy_boss.glb',
    weakSocket: 'socket_core',
    weakRadius: 0.36,
    height: 5.0,
    bodyRadius: 1.75,
    coreColor: 0xff3b30
  }
})

const _ray = new THREE.Raycaster()
const _origin = new THREE.Vector3()
const _dir = new THREE.Vector3(0, 0, 1)
const _socketWorld = new THREE.Vector3()

/** 弱点核心发光体共享材质（HDR 亮度 > 1，由 Lookdev H03 Bloom 自然溢出） */
let sharedCoreMaterial = null
function getCoreMaterial() {
  if (!sharedCoreMaterial) {
    sharedCoreMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 1.5, 0.9),
      toneMapped: false,
      fog: false
    })
  }
  return sharedCoreMaterial
}

function markEnemyNode(node) {
  node.userData = node.userData || {}
  node.userData.prismShadow = false
  node.userData.prismContact = false
  node.userData.noLOD = true
  if (node.isMesh) {
    node.castShadow = false
    node.receiveShadow = false
    node.raycast = node.raycast // 保留射线能力（武器部位伤害依赖）
  }
}

export function createEnemyModelPool({
  scene,
  shootableMeshes,
  loader = null,
  showWeakCore = true
} = {}) {
  if (!scene || !Array.isArray(shootableMeshes)) {
    throw new Error('createEnemyModelPool requires { scene, shootableMeshes }')
  }
  const assetLoader = loader || createAssetLoader()
  /** archetype -> 实例栈（空闲） */
  const free = new Map()
  /** archetype -> 全部实例（用于预热 / 释放） */
  const all = new Map()
  const weakGeometryCache = new Map()
  let serial = 0

  function weakGeometry(radius) {
    let g = weakGeometryCache.get(radius)
    if (!g) {
      g = new THREE.SphereGeometry(radius, 14, 10)
      weakGeometryCache.set(radius, g)
    }
    return g
  }

  async function buildInstance(archetype) {
    const def = ENEMY_MODEL_DEFS[archetype]
    if (!def) throw new Error('unknown enemy archetype: ' + archetype)
    const { root: model, sockets } = await assetLoader.instantiateGlb(def.glb, { defaultSurface: 'metal' })
    const id = archetype + '_' + (serial++)
    const holder = new THREE.Group()
    holder.name = 'enemy::' + id
    holder.add(model)
    holder.visible = false
    holder.userData = { enemyId: id, surface: 'metal', enemyArchetype: archetype }

    model.traverse(node => {
      markEnemyNode(node)
      node.userData.enemyId = id
      node.userData.surface = 'metal'
    })

    // 弱点碰撞体：沿正面（-Z）向内射线求弱点挂点高度处的真实表面，再外凸 2cm
    holder.updateMatrixWorld(true)
    const socket = sockets[def.weakSocket] || null
    if (socket) socket.getWorldPosition(_socketWorld)
    else _socketWorld.set(0, def.height * 0.55, 0)
    _origin.set(_socketWorld.x, _socketWorld.y, -500)
    _ray.set(_origin, _dir)
    _ray.near = 0
    _ray.far = 1000
    const hits = _ray.intersectObject(model, true)
    const frontZ = hits.length > 0 ? hits[0].point.z : -def.bodyRadius

    const weak = new THREE.Mesh(
      weakGeometry(def.weakRadius),
      new THREE.MeshBasicMaterial({ visible: false })
    )
    weak.name = 'enemy-weakpoint::' + id
    weak.position.set(_socketWorld.x, _socketWorld.y, frontZ + def.weakRadius - 0.02)
    weak.castShadow = false
    weak.receiveShadow = false
    weak.frustumCulled = false
    weak.userData = {
      weakpoint: true,
      enemyId: id,
      surface: 'metal',
      prismShadow: false,
      prismContact: false,
      noLOD: true
    }
    holder.add(weak)

    // 可读性：弱点核心发光体（HDR，供 Bloom 溢出），命中判定仍由不可见碰撞体负责
    let core = null
    if (showWeakCore) {
      core = new THREE.Mesh(weakGeometry(def.weakRadius * 0.62), getCoreMaterial())
      core.name = 'enemy-core::' + id
      core.position.copy(weak.position)
      core.position.z += 0.03
      core.castShadow = false
      core.receiveShadow = false
      core.userData = {
        enemyId: id,
        surface: 'metal',
        prismShadow: false,
        prismContact: false,
        noLOD: true,
        weakCore: true
      }
      // 发光体不参与武器射线，避免遮挡弱点碰撞体
      core.raycast = () => {}
      holder.add(core)
    }

    scene.add(holder)
    holder.updateMatrixWorld(true)

    return {
      id,
      archetype,
      def,
      holder,
      model,
      sockets,
      weak,
      core,
      active: false,
      /** 弱点在 holder 局部空间的坐标（用于朝向 / 瞄准辅助） */
      weakLocal: weak.position.clone()
    }
  }

  /** boot 阶段调用：按数量预实例化 */
  async function prepare(counts = {}) {
    for (const archetype of Object.keys(ENEMY_MODEL_DEFS)) {
      const n = Math.max(0, counts[archetype] | 0)
      const list = all.get(archetype) || []
      for (let i = 0; i < n; i++) {
        const inst = await buildInstance(archetype)
        list.push(inst)
      }
      all.set(archetype, list)
      free.set(archetype, list.slice())
    }
    return {
      total: Array.from(all.values()).reduce((acc, l) => acc + l.length, 0),
      byArchetype: Object.fromEntries(Array.from(all.entries()).map(([k, v]) => [k, v.length]))
    }
  }

  function acquire(archetype) {
    const stack = free.get(archetype)
    if (!stack || stack.length === 0) return null
    const inst = stack.pop()
    inst.active = true
    inst.holder.visible = true
    inst.holder.position.set(0, 0, 0)
    inst.holder.rotation.set(0, 0, 0)
    inst.holder.scale.set(1, 1, 1)
    if (!shootableMeshes.includes(inst.holder)) shootableMeshes.push(inst.holder)
    return inst
  }

  function release(inst) {
    if (!inst || !inst.active) return
    inst.active = false
    inst.holder.visible = false
    const i = shootableMeshes.indexOf(inst.holder)
    if (i >= 0) shootableMeshes.splice(i, 1)
    const stack = free.get(inst.archetype)
    if (stack) stack.push(inst)
  }

  function releaseAll() {
    for (const list of all.values()) {
      for (const inst of list) release(inst)
    }
  }

  /** 预热：让全部实例短暂可见，供 renderer.compile 一次性编译着色器 */
  function setAllVisible(flag) {
    for (const list of all.values()) {
      for (const inst of list) {
        if (inst.active) continue
        inst.holder.visible = Boolean(flag)
      }
    }
  }

  function stats() {
    const out = {}
    for (const [k, list] of all.entries()) {
      out[k] = { total: list.length, free: (free.get(k) || []).length, active: list.length - (free.get(k) || []).length }
    }
    return out
  }

  function dispose() {
    for (const list of all.values()) {
      for (const inst of list) {
        const i = shootableMeshes.indexOf(inst.holder)
        if (i >= 0) shootableMeshes.splice(i, 1)
        scene.remove(inst.holder)
        inst.model.traverse(node => {
          if (node.isMesh) {
            node.geometry?.dispose?.()
            const mats = Array.isArray(node.material) ? node.material : [node.material]
            for (const m of mats) m?.dispose?.()
          }
        })
        inst.weak.material.dispose()
      }
    }
    for (const g of weakGeometryCache.values()) g.dispose()
    all.clear()
    free.clear()
  }

  return { prepare, acquire, release, releaseAll, setAllVisible, stats, dispose }
}
