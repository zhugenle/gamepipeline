/**
 * S08 敌人 AI 行为树 + 运行时实例池（焊蜂 / 管猎 / 闸卫 / 涡轮监工）
 *
 * 设计要点：
 *   - 实例池在 boot 期从 level.actors 的静态演员模板克隆（共享 geometry + material），
 *     不重复下载 / 不重复上传 4K PBR 贴图；每个实例只多一个 HDR 弱点核心球
 *   - 行为树：approach / move → telegraph（前摇）→ attack → recover，另有 stagger / overheat / dying
 *   - 寻路：nav_graph 路点图 A*（出生 / 玩家大幅移动 / 脱困时重算），平台内直接追击；
 *     地面敌人用 level.colliders 做局部推挤 + 切向侧移脱困
 *   - 弱点：命中点落在弱点球内即暴击（焊蜂背部燃料罐 / 猎犬背部散热鳍 / 哨兵背部冷却核心 / Boss 胸腔涡轮核心）
 *   - 哨兵正面减伤 85% 并消耗护盾值，护盾击碎后 4s 过热硬直且核心暴露
 *   - Boss 三阶段（66% / 33%）：重炮连射 / 蒸汽过载 / 激光扫射 / 冲撞 + 召唤
 *   - 全部循环零分配（模块级草稿向量），射线只用于攻击判定与视线检测（带节流）
 */

import * as THREE from 'three'
import { ENEMY_DEFS } from './game_config.js'
import { LAYOUT } from '../scene/level_layout_data.js'
import {
  surfaceHeight,
  isOnDeck,
  NAV_NODES,
  findPath,
  nearestNodeId,
  SPAWNS,
  AIR_SLOTS,
  AIR_APPROACH
} from './nav_graph.js'

const TEMPLATE_SOURCE = {
  enemy_drone_welder: 'actor::bee_a',
  enemy_hound_crawler: 'actor::hound_gallery',
  enemy_sentinel_shield: 'actor::sentinel_east',
  enemy_boss_warden: 'actor::boss_warden'
}

const LOOP_KEY = {
  enemy_drone_welder: 'enemy_hover_loop',
  enemy_hound_crawler: 'enemy_skitter_loop'
}

const COLLISION_HEIGHT = 1.0
const BOSS_CORE_GEOM_RADIUS = 0.36

function randRange(a, b) {
  return a + Math.random() * (b - a)
}

export function createEnemyManager({ scene, level, vfx, screenFx, audio, camera, hooks = {} }) {
  const colliders = level && Array.isArray(level.colliders) ? level.colliders : []
  const shootable = level && Array.isArray(level.shootableMeshes) ? level.shootableMeshes : []
  const bounds = LAYOUT.bounds
  const units = []
  const pools = {}
  const byId = new Map()
  let targets = null
  let idCounter = 0
  let killCounter = 0
  let active = false
  let hpScale = 1

  const losRay = new THREE.Raycaster()
  const losHits = []
  const shotRay = new THREE.Raycaster()
  const shotHits = []
  const _v = new THREE.Vector3()
  const _v2 = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  const _end = new THREE.Vector3()
  const _nrm = new THREE.Vector3()
  const _aim = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)

  /* ── 模板与实例池 ── */
  const templates = {}
  const actorsGroup = level && level.actors ? level.actors : null
  const bossCoreTemplate = actorsGroup ? actorsGroup.getObjectByName('actor::boss_core') : null

  function buildTemplates() {
    for (const id of Object.keys(TEMPLATE_SOURCE)) {
      const holder = actorsGroup ? actorsGroup.getObjectByName(TEMPLATE_SOURCE[id]) : null
      const parts = []
      if (holder) {
        for (const child of holder.children) {
          if (!child.isMesh) continue
          if (child.name === 'actor::boss_core') continue
          parts.push({ geometry: child.geometry, material: child.material })
        }
      }
      templates[id] = parts
    }
  }

  function makeCoreMaterial(def) {
    if (def.isBoss && bossCoreTemplate && bossCoreTemplate.material) return bossCoreTemplate.material
    return new THREE.MeshBasicMaterial({
      name: 's08::enemy_core::' + def.id,
      color: new THREE.Color(def.coreColor[0], def.coreColor[1], def.coreColor[2])
    })
  }

  function createInstance(def) {
    const root = new THREE.Group()
    root.name = 's08::enemy::' + def.id
    const parts = templates[def.id] || []
    const meshes = []
    for (let i = 0; i < parts.length; i++) {
      const mesh = new THREE.Mesh(parts[i].geometry, parts[i].material)
      mesh.name = 's08::enemy_mesh::' + def.id
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.userData.enemyId = null
      root.add(mesh)
      meshes.push(mesh)
    }
    let core = null
    if (bossCoreTemplate && bossCoreTemplate.geometry) {
      core = new THREE.Mesh(bossCoreTemplate.geometry, makeCoreMaterial(def))
      core.name = 's08::enemy_core::' + def.id
      core.position.fromArray(def.coreLocal)
      core.scale.setScalar(def.coreRadius / BOSS_CORE_GEOM_RADIUS)
      core.userData.enemyId = null
      root.add(core)
      meshes.push(core)
    }
    root.visible = false
    scene.add(root)
    return { root, meshes, core }
  }

  function makeUnit(def, inst, index) {
    return {
      id: '',
      def,
      inst,
      index,
      alive: false,
      state: 'idle',
      stateTimer: 0,
      hp: def.hp,
      maxHp: def.hp,
      phase: 1,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      yaw: 0,
      path: null,
      pathIdx: 0,
      pathGoal: '',
      repathTimer: 0,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      stuckTimer: 0,
      lastX: 0,
      lastZ: 0,
      detourTimer: 0,
      attackCooldown: 0,
      cycleCount: 0,
      shotsLeft: 0,
      shotTimer: 0,
      blindTimer: 0,
      staggerTimer: 0,
      paralyzeTimer: 0,
      shieldHp: def.shieldHp || 0,
      shieldBroken: 0,
      shieldCenter: new THREE.Vector3(),
      aimPoint: new THREE.Vector3(),
      muzzleWorld: new THREE.Vector3(),
      slot: -1,
      slotPos: new THREE.Vector3(),
      approachPos: new THREE.Vector3(),
      hoverPhase: Math.random() * 6.28,
      deadTimer: 0,
      hitFlash: 0,
      losTimer: 0,
      los: false,
      loop: null,
      stepTimer: 0,
      roamTimer: 0,
      roamTarget: new THREE.Vector3(),
      attackTimer: 2,
      summonTimer: 0,
      steamTick: 0,
      knockX: 0,
      knockZ: 0,
      knockTimer: 0,
      killIndex: 0
    }
  }

  function buildPools() {
    for (const id of Object.keys(ENEMY_DEFS)) {
      const def = ENEMY_DEFS[id]
      pools[id] = []
      for (let i = 0; i < def.pool; i++) {
        const unit = makeUnit(def, createInstance(def), i)
        pools[id].push(unit)
        units.push(unit)
      }
    }
  }

  buildTemplates()
  buildPools()

  /* ── 工具 ── */
  function playAudio(key, position, gain) {
    if (!audio || !key) return
    if (position) audio.play(key, { position, gain: gain === undefined ? 1 : gain })
    else audio.play(key)
  }

  function setEnemyId(unit, id) {
    const meshes = unit.inst.meshes
    for (let i = 0; i < meshes.length; i++) meshes[i].userData.enemyId = id
  }

  function addTarget(root) {
    if (targets && targets.indexOf(root) === -1) targets.push(root)
  }

  function removeTarget(root) {
    if (!targets) return
    const idx = targets.indexOf(root)
    if (idx >= 0) targets.splice(idx, 1)
  }

  function stopLoop(unit) {
    if (unit.loop && unit.loop.stop) unit.loop.stop(0.25)
    unit.loop = null
  }

  function getAimPoint(unit, out) {
    return out.set(unit.position.x, unit.position.y + unit.def.height * 0.55, unit.position.z)
  }

  function getMuzzleWorld(unit, out) {
    const m = unit.def.muzzleLocal
    const s = Math.sin(unit.yaw)
    const c = Math.cos(unit.yaw)
    out.set(
      unit.position.x + m[0] * c + m[2] * s,
      unit.position.y + m[1],
      unit.position.z - m[0] * s + m[2] * c
    )
    return out
  }

  function forwardOf(unit, out) {
    return out.set(-Math.sin(unit.yaw), 0, -Math.cos(unit.yaw))
  }

  function faceToward(unit, tx, tz, dt, rate) {
    const want = Math.atan2(-(tx - unit.position.x), -(tz - unit.position.z))
    let d = want - unit.yaw
    d = Math.atan2(Math.sin(d), Math.cos(d))
    const k = Math.min(1, rate * dt)
    unit.yaw += d * k
  }

  function checkLOS(from, to) {
    if (!shootable.length) return true
    _dir.subVectors(to, from)
    const dist = _dir.length()
    if (dist < 0.01) return true
    _dir.multiplyScalar(1 / dist)
    losHits.length = 0
    losRay.set(from, _dir)
    losRay.far = dist - 0.15
    losRay.intersectObjects(shootable, true, losHits)
    return losHits.length === 0
  }

  function refreshLOS(unit, ctx, force) {
    unit.losTimer -= ctx.dt
    if (!force && unit.losTimer > 0) return unit.los
    unit.losTimer = 0.4
    unit.los = checkLOS(unit.muzzleWorld, ctx.playerEye)
    return unit.los
  }

  function resolveGround(unit, dt) {
    const r = unit.def.radius
    const p = unit.position
    let pushed = false
    let nx = 0
    let nz = 0
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i]
      if (p.y >= box.max.y - 0.05 || p.y + COLLISION_HEIGHT <= box.min.y + 0.05) continue
      const cx = p.x < box.min.x ? box.min.x : p.x > box.max.x ? box.max.x : p.x
      const cz = p.z < box.min.z ? box.min.z : p.z > box.max.z ? box.max.z : p.z
      const dx = p.x - cx
      const dz = p.z - cz
      const d2 = dx * dx + dz * dz
      if (d2 >= r * r) continue
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2)
        const push = r - d
        nx = dx / d
        nz = dz / d
        p.x += nx * push
        p.z += nz * push
      } else {
        const toMinX = p.x - box.min.x
        const toMaxX = box.max.x - p.x
        const toMinZ = p.z - box.min.z
        const toMaxZ = box.max.z - p.z
        const m = Math.min(toMinX, toMaxX, toMinZ, toMaxZ)
        if (m === toMinX) {
          p.x = box.min.x - r
          nx = -1
          nz = 0
        } else if (m === toMaxX) {
          p.x = box.max.x + r
          nx = 1
          nz = 0
        } else if (m === toMinZ) {
          p.z = box.min.z - r
          nx = 0
          nz = -1
        } else {
          p.z = box.max.z + r
          nx = 0
          nz = 1
        }
      }
      pushed = true
    }
    if (pushed) {
      const side = unit.strafeSign * unit.def.speed * 0.7 * dt
      p.x += -nz * side
      p.z += nx * side
    }
    if (p.x < bounds[0] + r) p.x = bounds[0] + r
    else if (p.x > bounds[2] - r) p.x = bounds[2] - r
    if (p.z < bounds[1] + r) p.z = bounds[1] + r
    else if (p.z > bounds[3] - r) p.z = bounds[3] - r
    p.y = surfaceHeight(p.x, p.z, p.y, 0.7)
  }

  function steerGround(unit, tx, tz, speed, dt) {
    const p = unit.position
    const dx = tx - p.x
    const dz = tz - p.z
    const dist = Math.sqrt(dx * dx + dz * dz)
    if (dist > 0.05) {
      unit.velocity.x = (dx / dist) * speed
      unit.velocity.z = (dz / dist) * speed
    } else {
      unit.velocity.x = 0
      unit.velocity.z = 0
    }
    p.x += unit.velocity.x * dt
    p.z += unit.velocity.z * dt
    resolveGround(unit, dt)
  }

  function moveAir(unit, tx, ty, tz, speed, dt) {
    const p = unit.position
    const dx = tx - p.x
    const dy = ty - p.y
    const dz = tz - p.z
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (d < 0.05) return
    const step = Math.min(d, speed * dt)
    p.x += (dx / d) * step
    p.y += (dy / d) * step
    p.z += (dz / d) * step
    if (p.y < 2.2) p.y = 2.2
    if (p.x < bounds[0] + 1) p.x = bounds[0] + 1
    else if (p.x > bounds[2] - 1) p.x = bounds[2] - 1
    if (p.z < bounds[1] + 1) p.z = bounds[1] + 1
    else if (p.z > bounds[3] - 1) p.z = bounds[3] - 1
  }

  function repath(unit, ctx) {
    const fromId = nearestNodeId(unit.position.x, unit.position.y, unit.position.z, false)
    const goalId = nearestNodeId(ctx.playerPos.x, ctx.playerPos.y, ctx.playerPos.z, true)
    unit.path = findPath(fromId, goalId)
    unit.pathIdx = 0
    unit.pathGoal = goalId
    unit.repathTimer = 2.5
  }

  /** 沿路点图前进；到达终点或已在平台上时改为直接追击玩家 */
  function followPath(unit, speed, ctx, dt) {
    const p = unit.position
    if (unit.repathTimer <= 0 || !unit.path) repath(unit, ctx)
    unit.repathTimer -= dt

    if (isOnDeck(p.x, p.y, p.z)) {
      steerGround(unit, ctx.playerPos.x, ctx.playerPos.z, speed, dt)
      faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 9)
      return
    }

    while (unit.pathIdx < unit.path.length) {
      const node = NAV_NODES[unit.path[unit.pathIdx]]
      const dx = node[0] - p.x
      const dz = node[2] - p.z
      if (dx * dx + dz * dz < 0.81) {
        unit.pathIdx += 1
        continue
      }
      let tx = node[0]
      let tz = node[2]
      if (unit.detourTimer > 0) {
        unit.detourTimer -= dt
        const len = Math.sqrt(dx * dx + dz * dz) || 1
        tx += (-dz / len) * unit.strafeSign * 1.6
        tz += (dx / len) * unit.strafeSign * 1.6
      }
      steerGround(unit, tx, tz, speed, dt)
      faceToward(unit, tx, tz, dt, 8)
      return
    }
    steerGround(unit, ctx.playerPos.x, ctx.playerPos.z, speed, dt)
    faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 9)
  }

  function updateStuck(unit, dt) {
    unit.stuckTimer += dt
    if (unit.stuckTimer < 1.0) return
    const moved = Math.abs(unit.position.x - unit.lastX) + Math.abs(unit.position.z - unit.lastZ)
    unit.lastX = unit.position.x
    unit.lastZ = unit.position.z
    unit.stuckTimer = 0
    if (moved < 0.3) {
      unit.strafeSign *= -1
      unit.detourTimer = 0.9
      unit.repathTimer = 0
    }
  }

  /* ── 玩家受击 / 敌方射击 ── */
  function enemyShot(unit, damage, hitChance, ctx) {
    getMuzzleWorld(unit, unit.muzzleWorld)
    const eye = ctx.playerEye
    const los = refreshLOS(unit, ctx, true)
    let chance = hitChance
    if (unit.blindTimer > 0) chance = 0
    chance *= 1 - Math.min(0.45, ctx.playerSpeed / 14)
    const hit = los && !ctx.playerInvulnerable && Math.random() < chance
    if (hit) {
      _end.copy(eye)
      hooks.onPlayerDamaged && hooks.onPlayerDamaged(damage, unit.position, { kind: 'bullet', unit })
    } else {
      _end.set(eye.x + randRange(-1.3, 1.3), eye.y + randRange(-0.9, 0.7), eye.z + randRange(-1.3, 1.3))
    }
    _dir.subVectors(_end, unit.muzzleWorld).normalize()
    if (!hit && shootable.length) {
      shotHits.length = 0
      shotRay.set(unit.muzzleWorld, _dir)
      shotRay.far = 70
      shotRay.intersectObjects(shootable, true, shotHits)
      if (shotHits.length > 0) {
        _end.copy(shotHits[0].point)
        _nrm.copy(_dir).negate()
        vfx.onImpact({ position: _end, normal: _nrm, surface: 'metal', crit: false, decal: true })
      }
    }
    if (vfx.triggerEffect) {
      vfx.triggerEffect('GUN02', {
        origin: unit.muzzleWorld,
        target: _end,
        burstCount: 1,
        fireInterval: 0.01,
        speed: 150,
        trailLength: 4.0,
        width: 0.18,
        coreColor: '#ffe2c0',
        color: '#ff5a2b',
        hdrGain: 4.0,
        impactSparks: 0
      })
    }
    playAudio('enemy_fire', unit.muzzleWorld, 1)
  }

  /* ── 焊蜂 ── */
  function pickSlot(unit) {
    let idx = Math.floor(Math.random() * AIR_SLOTS.length)
    if (idx === unit.slot) idx = (idx + 1) % AIR_SLOTS.length
    unit.slot = idx
    unit.slotPos.fromArray(AIR_SLOTS[idx])
  }

  function updateDrone(unit, ctx, dt) {
    const def = unit.def
    const p = unit.position
    unit.hoverPhase += dt
    getMuzzleWorld(unit, unit.muzzleWorld)
    const eye = ctx.playerEye
    const dx = eye.x - p.x
    const dy = eye.y - p.y
    const dz = eye.z - p.z
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)

    if (unit.state === 'approach') {
      moveAir(unit, unit.approachPos.x, unit.approachPos.y, unit.approachPos.z, def.speed, dt)
      faceToward(unit, unit.approachPos.x, unit.approachPos.z, dt, 5)
      if (p.distanceToSquared(unit.approachPos) < 2.25) unit.state = 'toSlot'
      return
    }
    if (unit.state === 'toSlot') {
      moveAir(unit, unit.slotPos.x, unit.slotPos.y, unit.slotPos.z, def.speed, dt)
      faceToward(unit, unit.slotPos.x, unit.slotPos.z, dt, 5)
      if (p.distanceToSquared(unit.slotPos) < 0.64) {
        unit.state = 'hover'
        unit.stateTimer = randRange(def.hoverSec[0], def.hoverSec[1])
      }
      return
    }
    if (unit.state === 'hover') {
      const t = unit.hoverPhase
      moveAir(
        unit,
        unit.slotPos.x + Math.cos(t * 1.3) * 1.1,
        unit.slotPos.y + Math.sin(t * 2.1) * 0.35,
        unit.slotPos.z + Math.sin(t * 1.1) * 0.8,
        def.speed * 0.6,
        dt
      )
      faceToward(unit, eye.x, eye.z, dt, 7)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      if (unit.blindTimer > 0) {
        unit.stateTimer = 0.8
        return
      }
      if (dist < def.flame.range && refreshLOS(unit, ctx, true)) {
        unit.state = 'telegraph'
        unit.stateTimer = def.flame.telegraph
        playAudio('enemy_torch_ignite', unit.muzzleWorld, 1)
        return
      }
      if (unit.cycleCount >= 2 && unit.cycleCount % 3 === 2) {
        unit.state = 'diveTelegraph'
        unit.stateTimer = def.dive.telegraph
        playAudio('enemy_charge', unit.muzzleWorld, 1)
        return
      }
      pickSlot(unit)
      unit.state = 'toSlot'
      return
    }
    if (unit.state === 'telegraph') {
      faceToward(unit, eye.x, eye.z, dt, 10)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'flame'
      unit.stateTimer = def.flame.duration
      unit.shotTimer = 0.1
      _dir.set(dx, dy, dz).normalize()
      vfx.onEnemySignature('welder_flame', {
        position: unit.muzzleWorld,
        direction: _dir,
        length: def.flame.range * 0.8,
        radius: 0.55,
        duration: def.flame.duration,
        floorY: ctx.playerPos.y
      })
      playAudio('enemy_fire', unit.muzzleWorld, 0.8)
      return
    }
    if (unit.state === 'flame') {
      faceToward(unit, eye.x, eye.z, dt, 6)
      moveAir(unit, p.x + Math.cos(unit.hoverPhase * 1.7) * 0.6, p.y, p.z, def.speed * 0.25, dt)
      unit.stateTimer -= dt
      unit.shotTimer -= dt
      if (unit.shotTimer <= 0) {
        unit.shotTimer += 0.1
        if (dist < def.flame.range && refreshLOS(unit, ctx, false)) {
          hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.flame.dps * 0.1, p, { kind: 'flame', unit })
        }
      }
      if (unit.stateTimer <= 0) {
        unit.cycleCount += 1
        unit.state = 'hover'
        unit.stateTimer = randRange(def.hoverSec[0], def.hoverSec[1])
      }
      return
    }
    if (unit.state === 'diveTelegraph') {
      faceToward(unit, eye.x, eye.z, dt, 12)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'dive'
      unit.stateTimer = 0.9
      unit.velocity.set(dx, dy, dz).normalize()
      playAudio('enemy_dive', unit.muzzleWorld, 1)
      return
    }
    if (unit.state === 'dive') {
      moveAir(unit, p.x + unit.velocity.x * 4, p.y + unit.velocity.y * 4, p.z + unit.velocity.z * 4, def.dive.speed, dt)
      unit.stateTimer -= dt
      if (dist < def.dive.reach) {
        hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.dive.damage, p, { kind: 'dive', unit })
        unit.hp = Math.max(1, unit.hp - unit.maxHp * def.dive.selfDamageRatio)
        unit.state = 'recover'
        unit.stateTimer = 1.2
        return
      }
      if (unit.stateTimer <= 0) {
        unit.state = 'recover'
        unit.stateTimer = 1.0
      }
      return
    }
    if (unit.state === 'recover') {
      moveAir(unit, unit.slotPos.x, unit.slotPos.y + 1.2, unit.slotPos.z, def.speed * 0.7, dt)
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) {
        unit.cycleCount += 1
        unit.state = 'toSlot'
      }
      return
    }
    unit.state = 'toSlot'
  }

  /* ── 管猎 ── */
  function updateHound(unit, ctx, dt) {
    const def = unit.def
    const p = unit.position
    const eye = ctx.playerEye
    const dx = ctx.playerPos.x - p.x
    const dz = ctx.playerPos.z - p.z
    const dy = ctx.playerPos.y - p.y
    const dist = Math.sqrt(dx * dx + dz * dz)

    if (unit.state === 'move') {
      followPath(unit, def.speed, ctx, dt)
      updateStuck(unit, dt)
      unit.stepTimer -= dt
      if (unit.stepTimer <= 0) {
        unit.stepTimer = 0.28
        playAudio('mech_step', p, 0.5)
      }
      if (unit.attackCooldown <= 0 && unit.blindTimer <= 0 && dist < def.bite.triggerRange && Math.abs(dy) < 1.6) {
        unit.state = 'telegraph'
        unit.stateTimer = def.bite.telegraph
        playAudio('enemy_charge', p, 0.9)
      }
      return
    }
    if (unit.state === 'telegraph') {
      faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 14)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'leap'
      unit.stateTimer = def.bite.leapSec
      if (dist > 0.05) unit.velocity.set(dx / dist, 0, dz / dist)
      playAudio('enemy_dive', p, 1)
      return
    }
    if (unit.state === 'leap') {
      steerGround(unit, p.x + unit.velocity.x * 3, p.z + unit.velocity.z * 3, def.bite.leapSpeed, dt)
      unit.stateTimer -= dt
      if (dist < def.bite.reach && Math.abs(dy) < 1.8) {
        hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.bite.damage, p, { kind: 'bite', unit })
        unit.state = 'maul'
        unit.shotsLeft = def.maul.hits
        unit.shotTimer = def.maul.interval
        return
      }
      if (unit.stateTimer <= 0) {
        unit.state = 'recover'
        unit.stateTimer = 0.7
        unit.attackCooldown = 1.1
      }
      return
    }
    if (unit.state === 'maul') {
      faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 12)
      unit.shotTimer -= dt
      if (unit.shotTimer <= 0) {
        unit.shotTimer = def.maul.interval
        unit.shotsLeft -= 1
        if (dist < def.maul.range && Math.abs(dy) < 1.8) {
          hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.maul.damage, p, { kind: 'maul', unit })
        }
      }
      if (unit.shotsLeft <= 0) {
        unit.state = 'recover'
        unit.stateTimer = 0.9
        unit.attackCooldown = 1.4
      }
      return
    }
    if (unit.state === 'recover') {
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) {
        unit.state = 'move'
        unit.repathTimer = 0
      }
      return
    }
    unit.state = 'move'
  }

  /* ── 闸卫 ── */
  function updateSentinel(unit, ctx, dt) {
    const def = unit.def
    const p = unit.position
    const dx = ctx.playerPos.x - p.x
    const dz = ctx.playerPos.z - p.z
    const dy = ctx.playerPos.y - p.y
    const dist = Math.sqrt(dx * dx + dz * dz)
    getMuzzleWorld(unit, unit.muzzleWorld)
    forwardOf(unit, _v)
    unit.shieldCenter.set(p.x + _v.x * 1.25, p.y + def.shieldLocal[1], p.z + _v.z * 1.25)

    if (unit.state === 'overheat') {
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) {
        unit.shieldBroken = 0
        unit.shieldHp = def.shieldHp
        unit.state = 'move'
      }
      return
    }
    if (unit.state === 'move') {
      followPath(unit, def.speed, ctx, dt)
      updateStuck(unit, dt)
      unit.stepTimer -= dt
      if (unit.stepTimer <= 0) {
        unit.stepTimer = 1.1
        playAudio('mech_step', p, 0.9)
      }
      if (unit.attackCooldown > 0 || unit.blindTimer > 0) return
      if (dist < def.bash.range && Math.abs(dy) < 1.6) {
        unit.state = 'bashTelegraph'
        unit.stateTimer = def.bash.telegraph
        playAudio('enemy_charge', p, 1)
        return
      }
      if (dist < def.burst.range && refreshLOS(unit, ctx, true)) {
        unit.state = 'telegraph'
        unit.stateTimer = def.burst.telegraph
        playAudio('enemy_charge', p, 0.8)
      }
      return
    }
    if (unit.state === 'telegraph') {
      faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 6)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'burst'
      unit.shotsLeft = def.burst.shots
      unit.shotTimer = 0
      return
    }
    if (unit.state === 'burst') {
      faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 4)
      unit.shotTimer -= dt
      if (unit.shotTimer <= 0 && unit.shotsLeft > 0) {
        unit.shotTimer = def.burst.interval
        unit.shotsLeft -= 1
        enemyShot(unit, def.burst.damage, def.burst.hitChance, ctx)
      }
      if (unit.shotsLeft <= 0) {
        unit.state = 'recover'
        unit.stateTimer = 1.4
        unit.attackCooldown = 2.2
      }
      return
    }
    if (unit.state === 'bashTelegraph') {
      faceToward(unit, ctx.playerPos.x, ctx.playerPos.z, dt, 8)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      if (dist < def.bash.range * 1.15 && Math.abs(dy) < 1.8) {
        hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.bash.damage, p, { kind: 'bash', unit, knockback: def.bash.knockback })
      }
      unit.state = 'recover'
      unit.stateTimer = 1.2
      unit.attackCooldown = 2.4
      return
    }
    if (unit.state === 'recover') {
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) unit.state = 'move'
      return
    }
    unit.state = 'move'
  }

  /* ── 涡轮监工（Boss） ── */
  function summon(unit, drones, hounds) {
    for (let i = 0; i < drones; i++) hooks.onSummon && hooks.onSummon('enemy_drone_welder', i)
    for (let i = 0; i < hounds; i++) hooks.onSummon && hooks.onSummon('enemy_hound_crawler', i)
  }

  function updateBoss(unit, ctx, dt) {
    const def = unit.def
    const p = unit.position
    const eye = ctx.playerEye
    getMuzzleWorld(unit, unit.muzzleWorld)
    const ratio = unit.hp / unit.maxHp
    const phase = ratio > def.phaseThresholds[0] ? 1 : ratio > def.phaseThresholds[1] ? 2 : 3
    if (phase !== unit.phase) {
      unit.phase = phase
      unit.state = 'stagger'
      unit.stateTimer = 1.6
      unit.attackTimer = 2.2
      playAudio('boss_phase_shift')
      vfx.onEnemySignature('tank_blast', { position: getAimPoint(unit, _aim), radius: 5, duration: 1.2, scale: 0.6, floorY: p.y })
      if (screenFx) screenFx.addTrauma(0.45, 0, 40)
      if (phase === 2) summon(unit, def.summon.phase2.drones, def.summon.phase2.hounds)
      hooks.onBossPhase && hooks.onBossPhase(unit, phase)
      return
    }

    if (unit.state === 'spawn') {
      p.y -= 11 * dt
      if (p.y <= def.home[1]) {
        p.y = def.home[1]
        unit.state = 'idle'
        unit.stateTimer = 1.4
        vfx.onSkillShockwave({ position: p, radius: 8, ringRadius: 6, distanceToPlayer: 14, floorY: p.y })
        if (screenFx) screenFx.addTrauma(0.5, 14, 40)
        playAudio('boss_roar')
        playAudio('explosion', p, 1)
      }
      return
    }

    if (unit.state === 'stagger') {
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) unit.state = 'idle'
      return
    }

    if (unit.state === 'idle') {
      faceToward(unit, eye.x, eye.z, dt, 2.6)
      unit.roamTimer -= dt
      if (unit.roamTimer <= 0) {
        unit.roamTimer = randRange(3, 5.5)
        unit.roamTarget.set(randRange(def.roam.minX, def.roam.maxX), def.home[1], randRange(def.roam.minZ, def.roam.maxZ))
      }
      const rx = unit.roamTarget.x - p.x
      const rz = unit.roamTarget.z - p.z
      if (rx * rx + rz * rz > 0.5) {
        steerGround(unit, unit.roamTarget.x, unit.roamTarget.z, def.speed, dt)
        unit.stepTimer -= dt
        if (unit.stepTimer <= 0) {
          unit.stepTimer = 1.4
          playAudio('mech_step_heavy', p, 1)
        }
      }
      if (unit.phase === 1) {
        unit.summonTimer -= dt
        if (unit.summonTimer <= 0) {
          unit.summonTimer = def.summon.phase1.every
          summon(unit, def.summon.phase1.drones, def.summon.phase1.hounds)
        }
      }
      unit.attackTimer -= dt
      if (unit.attackTimer > 0 || unit.blindTimer > 0) return
      const roll = Math.random()
      if (unit.phase >= 3 && roll < 0.25) {
        unit.state = 'sweepTelegraph'
        unit.stateTimer = def.sweep.telegraph
        playAudio('boss_roar')
      } else if (unit.phase >= 3 && roll < 0.42) {
        unit.state = 'ramTelegraph'
        unit.stateTimer = def.ram.telegraph
        playAudio('enemy_charge', p, 1)
      } else if (unit.phase >= 2 && roll < 0.62) {
        unit.state = 'steamTelegraph'
        unit.stateTimer = def.steam.telegraph
        playAudio('boss_overload')
        vfx.onSkillShockwave({ position: p, radius: 9, ringRadius: 6, distanceToPlayer: 14, floorY: p.y })
      } else {
        unit.state = 'cannonTelegraph'
        unit.stateTimer = def.cannon.telegraph
        playAudio('enemy_charge', p, 1)
      }
      return
    }

    if (unit.state === 'cannonTelegraph') {
      faceToward(unit, eye.x, eye.z, dt, 5)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'cannon'
      unit.shotsLeft = def.cannon.shots
      unit.shotTimer = 0
      return
    }
    if (unit.state === 'cannon') {
      faceToward(unit, eye.x, eye.z, dt, 3.5)
      unit.shotTimer -= dt
      if (unit.shotTimer <= 0 && unit.shotsLeft > 0) {
        unit.shotTimer = def.cannon.interval
        unit.shotsLeft -= 1
        enemyShot(unit, def.cannon.damage, def.cannon.hitChance, ctx)
      }
      if (unit.shotsLeft <= 0) {
        unit.state = 'idle'
        unit.attackTimer = 2.8 - unit.phase * 0.45
      }
      return
    }
    if (unit.state === 'steamTelegraph') {
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'steam'
      unit.stateTimer = def.steam.duration
      unit.steamTick = 0.25
      return
    }
    if (unit.state === 'steam') {
      unit.stateTimer -= dt
      unit.steamTick -= dt
      if (unit.steamTick <= 0) {
        unit.steamTick = 0.25
        if (!ctx.playerCrouching || refreshLOS(unit, ctx, true)) {
          hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.steam.dps * 0.25, p, { kind: 'steam', unit })
        }
      }
      if (unit.stateTimer <= 0) {
        unit.state = 'idle'
        unit.attackTimer = 2.4
      }
      return
    }
    if (unit.state === 'sweepTelegraph') {
      faceToward(unit, eye.x, eye.z, dt, 6)
      vfx.setGuideLaser({ origin: unit.muzzleWorld, target: eye, color: '#ff3b2b', gain: 6 })
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      vfx.setGuideLaser({ enabled: false })
      playAudio('boss_sweep')
      if (refreshLOS(unit, ctx, true) && !ctx.playerInvulnerable && !(ctx.playerCrouching && !unit.los)) {
        hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.sweep.damage, p, { kind: 'sweep', unit })
      }
      unit.state = 'idle'
      unit.attackTimer = 2.2
      return
    }
    if (unit.state === 'ramTelegraph') {
      faceToward(unit, eye.x, eye.z, dt, 6)
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) return
      unit.state = 'ram'
      unit.stateTimer = 1.1
      unit.roamTarget.set(0, def.home[1], 11.5)
      return
    }
    if (unit.state === 'ram') {
      steerGround(unit, unit.roamTarget.x, unit.roamTarget.z, 9, dt)
      unit.stateTimer -= dt
      const d2 = Math.sqrt((ctx.playerPos.x - p.x) * (ctx.playerPos.x - p.x) + (ctx.playerPos.z - p.z) * (ctx.playerPos.z - p.z))
      if (d2 < def.ram.range && Math.abs(ctx.playerPos.y - p.y) < 2.4) {
        hooks.onPlayerDamaged && hooks.onPlayerDamaged(def.ram.damage, p, { kind: 'ram', unit, knockback: 3 })
        unit.stateTimer = 0
      }
      if (unit.stateTimer <= 0) {
        unit.state = 'idle'
        unit.attackTimer = 2.0
        unit.roamTimer = 0
      }
      return
    }
    unit.state = 'idle'
  }

  /* ── 视觉同步 ── */
  function syncVisual(unit, dt) {
    const root = unit.inst.root
    const def = unit.def
    root.position.copy(unit.position)
    let tiltX = 0
    let tiltZ = 0
    let bob = 0
    if (def.flying) {
      bob = Math.sin(unit.hoverPhase * 3.1) * 0.08
      tiltZ = Math.cos(unit.hoverPhase * 1.3) * 0.09
      tiltX = unit.state === 'dive' ? -0.5 : 0.06
    } else if (def.id === 'enemy_hound_crawler') {
      bob = Math.abs(Math.sin(unit.hoverPhase * 14)) * 0.05
      tiltX = unit.state === 'telegraph' ? 0.25 : unit.state === 'leap' ? -0.3 : 0
    } else if (def.id === 'enemy_sentinel_shield') {
      bob = Math.sin(unit.hoverPhase * 2.4) * 0.03
      tiltX = unit.state === 'overheat' ? 0.22 : 0
    } else {
      bob = Math.sin(unit.hoverPhase * 1.4) * 0.04
      tiltX = unit.state === 'stagger' ? 0.2 : 0
    }
    unit.hoverPhase += def.flying ? 0 : dt
    root.position.y += bob
    root.rotation.set(tiltX, unit.yaw, tiltZ)
    if (unit.hitFlash > 0) {
      unit.hitFlash -= dt
      root.scale.setScalar(1 + Math.max(0, unit.hitFlash) * 0.5)
    } else if (root.scale.x !== 1) {
      root.scale.setScalar(1)
    }
    if (unit.loop && unit.loop.setPosition) unit.loop.setPosition(unit.position)
  }

  /* ── 生命周期 ── */
  function spawn(archetypeId, spawnKey) {
    const def = ENEMY_DEFS[archetypeId]
    if (!def) return null
    const pool = pools[archetypeId]
    let unit = null
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].alive && pool[i].state !== 'dying') {
        unit = pool[i]
        break
      }
    }
    if (!unit) return null

    const spawnPoint = SPAWNS[spawnKey] || SPAWNS.north_gate
    unit.id = 'enemy_' + ++idCounter
    unit.alive = true
    unit.maxHp = def.hp * hpScale
    unit.hp = unit.maxHp
    unit.phase = 1
    unit.attackCooldown = 0
    unit.cycleCount = 0
    unit.shotsLeft = 0
    unit.blindTimer = 0
    unit.staggerTimer = 0
    unit.paralyzeTimer = 0
    unit.shieldHp = def.shieldHp || 0
    unit.shieldBroken = 0
    unit.hitFlash = 0
    unit.stuckTimer = 0
    unit.detourTimer = 0
    unit.repathTimer = 0
    unit.path = null
    unit.pathIdx = 0
    unit.losTimer = 0
    unit.los = false
    unit.knockTimer = 0
    unit.summonTimer = def.isBoss ? def.summon.phase1.every : 0
    unit.attackTimer = 2.4
    unit.roamTimer = 0
    unit.position.fromArray(spawnPoint.position)
    unit.velocity.set(0, 0, 0)
    unit.yaw = Math.PI
    unit.lastX = unit.position.x
    unit.lastZ = unit.position.z
    setEnemyId(unit, unit.id)
    byId.set(unit.id, unit)
    unit.inst.root.visible = true
    unit.inst.root.scale.setScalar(1)
    addTarget(unit.inst.root)

    if (def.flying) {
      pickSlot(unit)
      const side = Math.random() < 0.5 ? AIR_APPROACH.west : AIR_APPROACH.east
      unit.approachPos.fromArray(side)
      unit.state = 'approach'
    } else if (def.isBoss) {
      unit.position.set(def.home[0], 10, def.home[2])
      unit.state = 'spawn'
    } else {
      unit.state = 'move'
    }

    const loopKey = LOOP_KEY[archetypeId]
    if (loopKey && audio) {
      try {
        unit.loop = audio.startLoop(loopKey, { position: unit.position, gain: 0.8 })
      } catch {
        unit.loop = null
      }
    }
    getAimPoint(unit, unit.aimPoint)
    syncVisual(unit, 0)
    if (hooks.onSpawn) hooks.onSpawn(unit)
    return unit
  }

  function kill(unit) {
    if (!unit.alive) return
    unit.alive = false
    unit.state = 'dying'
    unit.deadTimer = unit.def.isBoss ? 2.4 : 0.75
    unit.killIndex = ++killCounter
    removeTarget(unit.inst.root)
    stopLoop(unit)
    byId.delete(unit.id)
    setEnemyId(unit, null)
    getAimPoint(unit, _aim)
    if (unit.def.id === 'enemy_drone_welder') {
      vfx.onEnemySignature('tank_blast', { position: _aim, radius: 2.6, duration: 1.1, scale: 0.5, floorY: unit.position.y })
    } else {
      vfx.onEnemySignature('burn_dissolve', { position: _aim, duration: unit.def.isBoss ? 1.8 : 0.9, scale: 1 })
    }
    if (unit.def.isBoss) {
      vfx.onEnemySignature('tank_blast', { position: _aim, radius: 6, duration: 1.6, scale: 0.9, floorY: unit.position.y })
      if (screenFx) screenFx.addTrauma(0.6, 10, 60)
      playAudio('boss_overload')
    }
    playAudio('explosion', _aim, unit.def.isBoss ? 1 : 0.7)
    if (hooks.onEnemyKilled) hooks.onEnemyKilled(unit)
  }

  function finalizeDeath(unit) {
    unit.state = 'idle'
    unit.inst.root.visible = false
  }

  /* ── 伤害与状态 ── */
  function resolveZone(unit, point, out) {
    const def = unit.def
    const s = Math.sin(unit.yaw)
    const c = Math.cos(unit.yaw)
    const w = def.weakLocal
    const wx = unit.position.x + w[0] * c + w[2] * s
    const wy = unit.position.y + w[1]
    const wz = unit.position.z - w[0] * s + w[2] * c
    const dx = point.x - wx
    const dy = point.y - wy
    const dz = point.z - wz
    out.crit = dx * dx + dy * dy + dz * dz <= def.weakRadius * def.weakRadius
    out.mult = out.crit ? def.weakMult : 1
    return out
  }

  function applyDamage(id, info) {
    const unit = byId.get(id)
    if (!unit || !unit.alive) return null
    const def = unit.def
    const result = { dealt: 0, killed: false, shieldHit: false, shieldBroken: false, blocked: false, executed: false, crit: Boolean(info.crit) }
    let dmg = info.damage

    if (def.frontalReduction && unit.shieldBroken <= 0 && !info.pierceShield) {
      forwardOf(unit, _v)
      const frontal = _v.x * info.dir.x + _v.z * info.dir.z < 0.15
      if (frontal) {
        result.shieldHit = true
        result.blocked = true
        unit.shieldHp -= dmg * (info.shieldMult || 1)
        dmg *= 1 - def.frontalReduction
        if (unit.shieldHp <= 0) {
          unit.shieldHp = 0
          unit.shieldBroken = def.overheatSec
          unit.state = 'overheat'
          unit.stateTimer = def.overheatSec
          result.shieldBroken = true
          vfx.onEnemySignature('shield_break', { position: unit.shieldCenter, direction: info.dir, radius: 1.7 })
        } else if (vfx.triggerEffect) {
          vfx.triggerEffect('AUR01', {
            position: unit.shieldCenter,
            radius: 1.15,
            duration: 0.45,
            variant: 'hex_dome_hit',
            color: '#3beeff',
            hdrGain: 2.2
          })
        }
      }
    }

    if (info.execute && (def.id === 'enemy_hound_crawler' || def.id === 'enemy_drone_welder')) {
      if (unit.hp / unit.maxHp < (info.executeRatio || 0.25)) {
        dmg = unit.hp + 1
        result.executed = true
      }
    }
    if (info.paralyzeSec && !def.isBoss) {
      unit.paralyzeTimer = Math.max(unit.paralyzeTimer, info.paralyzeSec)
      if (unit.state === 'telegraph' || unit.state === 'flame' || unit.state === 'dive' || unit.state === 'burst') {
        unit.state = 'recover'
        unit.stateTimer = 0.6
      }
    }

    unit.hp = Math.max(0, unit.hp - dmg)
    result.dealt = dmg
    unit.hitFlash = 0.12
    if (unit.hp <= 0) {
      result.killed = true
      kill(unit)
    }
    return result
  }

  function applyStagger(unit, sec) {
    if (!unit || !unit.alive || unit.def.isBoss) return
    unit.staggerTimer = Math.max(unit.staggerTimer, sec)
    if (unit.state === 'telegraph' || unit.state === 'flame' || unit.state === 'dive' || unit.state === 'burst') {
      unit.state = 'recover'
      unit.stateTimer = 0.5
    }
  }

  function interruptThrusters(unit) {
    if (!unit || !unit.alive || !unit.def.flying) return
    applyStagger(unit, 0.8)
  }

  function applySteamPulse(center, radius, knockback, blindSec) {
    let count = 0
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]
      if (!unit.alive) continue
      const dx = unit.position.x - center.x
      const dz = unit.position.z - center.z
      const dy = unit.position.y - center.y
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (dist > radius + unit.def.radius) continue
      count += 1
      unit.blindTimer = Math.max(unit.blindTimer, blindSec)
      if (unit.state === 'telegraph' || unit.state === 'flame' || unit.state === 'dive' || unit.state === 'diveTelegraph') {
        unit.state = 'recover'
        unit.stateTimer = 1.0
      }
      if (!unit.def.isBoss && dist > 0.05) {
        // 线性衰减冲量：0.42s 内总位移 = knockback（设计值 6m）
        unit.knockX = (dx / dist) * knockback * 4.8
        unit.knockZ = (dz / dist) * knockback * 4.8
        unit.knockTimer = 0.42
      }
    }
    return count
  }

  function findMeleeTarget(origin, dir, range, arcDeg) {
    let best = null
    let bestDist = Infinity
    const cosArc = Math.cos((arcDeg * Math.PI) / 360)
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]
      if (!unit.alive) continue
      getAimPoint(unit, _v)
      _v2.subVectors(_v, origin)
      const dist = _v2.length()
      if (dist > range + unit.def.radius) continue
      _v2.multiplyScalar(1 / Math.max(0.001, dist))
      if (dist > 1.3 && _v2.dot(dir) < cosArc) continue
      if (dist < bestDist) {
        bestDist = dist
        best = unit
      }
    }
    return best
  }

  function findChainTarget(unit, radius, out) {
    let best = null
    let bestDist = radius
    for (let i = 0; i < units.length; i++) {
      const other = units[i]
      if (!other.alive || other === unit) continue
      const d = other.position.distanceTo(unit.position)
      if (d < bestDist) {
        bestDist = d
        best = other
      }
    }
    if (!best) return null
    getAimPoint(best, out)
    return out
  }

  /* ── 帧更新 ── */
  function update(dt, ctx) {
    if (!active) return
    ctx.dt = dt
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]
      if (!unit.alive) {
        if (unit.state === 'dying') {
          unit.deadTimer -= dt
          if (unit.deadTimer <= 0) finalizeDeath(unit)
        }
        continue
      }
      unit.attackCooldown = Math.max(0, unit.attackCooldown - dt)
      if (unit.blindTimer > 0) unit.blindTimer = Math.max(0, unit.blindTimer - dt)
      getAimPoint(unit, unit.aimPoint)

      if (unit.knockTimer > 0) {
        unit.knockTimer -= dt
        const k = Math.max(0, unit.knockTimer / 0.42)
        if (unit.def.flying) {
          unit.position.x += unit.knockX * k * dt
          unit.position.z += unit.knockZ * k * dt
        } else {
          unit.position.x += unit.knockX * k * dt
          unit.position.z += unit.knockZ * k * dt
          resolveGround(unit, dt)
        }
      }

      if (unit.staggerTimer > 0) {
        unit.staggerTimer -= dt
        if (unit.def.flying) unit.position.y = Math.max(2.2, unit.position.y - 1.2 * dt)
        syncVisual(unit, dt)
        continue
      }
      if (unit.paralyzeTimer > 0) {
        unit.paralyzeTimer -= dt
        syncVisual(unit, dt)
        continue
      }

      const id = unit.def.id
      if (id === 'enemy_drone_welder') updateDrone(unit, ctx, dt)
      else if (id === 'enemy_hound_crawler') updateHound(unit, ctx, dt)
      else if (id === 'enemy_sentinel_shield') updateSentinel(unit, ctx, dt)
      else updateBoss(unit, ctx, dt)

      if (!unit.alive) continue
      if (unit.def.coreDrain > 0 && isOnDeck(unit.position.x, unit.position.y, unit.position.z)) {
        hooks.onCoreDamaged && hooks.onCoreDamaged(unit.def.coreDrain * dt, unit)
      }
      syncVisual(unit, dt)
    }
  }

  function reset() {
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]
      stopLoop(unit)
      removeTarget(unit.inst.root)
      if (unit.id) byId.delete(unit.id)
      setEnemyId(unit, null)
      unit.alive = false
      unit.state = 'idle'
      unit.inst.root.visible = false
      unit.inst.root.scale.setScalar(1)
    }
    idCounter = 0
    killCounter = 0
    if (vfx && vfx.setGuideLaser) vfx.setGuideLaser({ enabled: false })
  }

  /**
   * S08 boot 预热：把全部实例池摆到预热机位正前方并置为可见，返回还原函数。
   * 目的：让敌人 GLB 的 4K PBR 贴图上传、材质着色器与阴影深度程序编译在加载幕后面完成；
   * 实测若不预热，首波敌人出现的那一帧 view.render 会阻塞 ~1.45s。
   */
  function prewarm(camera) {
    if (!camera) return null
    const origin = new THREE.Vector3()
    const dir = new THREE.Vector3()
    camera.getWorldPosition(origin)
    camera.getWorldDirection(dir)
    dir.y = 0
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1)
    dir.normalize()
    const right = new THREE.Vector3(-dir.z, 0, dir.x)
    const saved = []
    let i = 0
    for (const id of Object.keys(pools)) {
      const pool = pools[id]
      for (let k = 0; k < pool.length; k++) {
        const root = pool[k].inst.root
        saved.push({
          root,
          visible: root.visible,
          pos: root.position.clone(),
          quat: root.quaternion.clone(),
          scale: root.scale.clone()
        })
        const col = i % 6
        const row = Math.floor(i / 6)
        root.visible = true
        root.position.copy(origin).addScaledVector(dir, 7 + row * 3).addScaledVector(right, (col - 2.5) * 2.4)
        root.position.y = origin.y - 1.4 + row * 0.9
        root.quaternion.identity()
        root.scale.setScalar(1)
        root.updateMatrixWorld(true)
        i += 1
      }
    }
    return function restorePrewarm() {
      for (let s = 0; s < saved.length; s++) {
        const item = saved[s]
        item.root.visible = item.visible
        item.root.position.copy(item.pos)
        item.root.quaternion.copy(item.quat)
        item.root.scale.copy(item.scale)
        item.root.updateMatrixWorld(true)
      }
    }
  }

  function setActive(flag) {
    active = Boolean(flag)
    if (!active) {
      for (let i = 0; i < units.length; i++) {
        const unit = units[i]
        if (unit.alive) unit.inst.root.visible = false
      }
    } else {
      for (let i = 0; i < units.length; i++) {
        const unit = units[i]
        if (unit.alive) unit.inst.root.visible = true
      }
    }
  }

  function getBoss() {
    const pool = pools.enemy_boss_warden || []
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].alive) return pool[i]
    }
    return null
  }

  function getAliveCount() {
    let n = 0
    for (let i = 0; i < units.length; i++) if (units[i].alive) n += 1
    return n
  }

  return {
    units,
    pools,
    spawn,
    update,
    reset,
    setActive,
    prewarm,
    setHpScale: v => {
      hpScale = v
    },
    attachTargets: arr => {
      targets = arr
    },
    getUnit: id => byId.get(id) || null,
    getBoss,
    getAliveCount,
    resolveZone,
    applyDamage,
    applyStagger,
    interruptThrusters,
    applySteamPulse,
    findMeleeTarget,
    findChainTarget,
    getAimPoint,
    dispose() {
      reset()
      for (let i = 0; i < units.length; i++) scene.remove(units[i].inst.root)
    }
  }
}
