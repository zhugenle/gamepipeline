/**
 * Boss Controller · 轰鸣改造战车巨械 (S06 · 锈焰轰鸣)
 *
 * - 接管场景内既有 Boss actor（level.bindings.landmarks.boss），不克隆、不新增几何体；
 *   命中判定直接射线命中真实 part_* 网格，反应炉弱点按 socket_reactor 距离判定。
 * - 环形车道巡弋（内径 17 / 外径 23 / 车道半径 20）+ 铲刃冲撞（带预警带与障碍净空修正）。
 * - 四招：ram / turret_sweep / saw_arm / fuel_spray / meltdown（可被炮塔打断，打断后硬直 2.2s）。
 * - 三阶段：p1 碾压巡游 → p2 烈焰拖网（≤66% 或任一油箱殉爆）→ p3 殉爆临界（≤33% 且双油箱已爆，反应炉暴露 ×2）。
 * - 弱点殉爆：油箱 1200 殉爆伤害 + 转向 -35% + 冲撞冷却 +2s + 火池；炮塔 900 殉爆伤害 + 失去横扫 + 打断熔毁。
 * - 死亡演出 2.4s 五段解体（逐段殉爆 → 炮塔脱落 → 车体倾覆下沉 → 终爆隐藏）。
 * - 朝向铁律：模型 -Z 前向，yaw = atan2(-dirX, -dirZ)，严禁 Object3D.lookAt()。
 */

import * as THREE from 'three'
import { BOSS_CONFIG, LEVEL_POINTS } from './game_config.js'

const TWO_PI = Math.PI * 2

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

function findNode(root, name) {
  let hit = null
  if (!root) return null
  root.traverse(o => {
    if (!hit && o.name === name) hit = o
  })
  return hit
}

export function createBossController({
  level = null,
  scene = null,
  vfx = null,
  audio = null,
  screenFx = null,
  ballistics = null,
  enemyManager = null,
  worldColliders = null,
  getPlayerPosition = () => null,
  getPlayerEyeHeight = () => 1.68,
  getPlayerYaw = () => 0,
  difficulty = null,
  onPlayerHit = null,
  onPhaseChange = null,
  onWeakpointBroken = null,
  onBossDefeated = null,
  onBossInterrupted = null
} = {}) {
  const actor = level?.bindings?.landmarks?.boss || (scene ? scene.getObjectByName('boss_raider_war_rig') : null)
  const home = {
    position: actor ? actor.position.clone() : new THREE.Vector3(17, 0, -11),
    rotationY: actor ? actor.rotation.y : -2.5
  }

  const parts = {}
  const sockets = {}
  if (actor) {
    actor.traverse(o => {
      if (o.name && o.name.startsWith('part_')) parts[o.name] = o
      if (o.name && o.name.startsWith('socket_')) sockets[o.name] = o
    })
  }

  const weakpoints = BOSS_CONFIG.weakpoints.map(w => ({
    id: w.id,
    part: w.part,
    socket: w.socket,
    label: w.label,
    hp: w.hp,
    max: w.hp,
    down: false,
    mult: w.mult || 1,
    breakDamage: w.breakDamage || 0,
    turnPenalty: w.turnPenalty || 0,
    ramCooldownAdd: w.ramCooldownAdd || 0,
    node: parts[w.part] || null,
    socketNode: sockets[w.socket] || null
  }))

  const unit = {
    id: BOSS_CONFIG.id,
    archetype: BOSS_CONFIG.id,
    isBoss: true,
    external: true,
    flying: false,
    hp: BOSS_CONFIG.hp,
    maxHp: BOSS_CONFIG.hp,
    phase: 1,
    state: 'idle',
    stateTimer: 0,
    deadTimer: 0,
    deathDuration: BOSS_CONFIG.deathDurationSec,
    position: new THREE.Vector3(),
    aimPoint: new THREE.Vector3(),
    vx: 0,
    vz: 0,
    yaw: 0,
    radius: BOSS_CONFIG.radius,
    height: 4.5,
    damageTakenMult: 1,
    speedMult: 1,
    mesh: actor,
    rig: { isSkinned: false, nodes: parts, contract: {} },
    rigState: { brokenList: [], brokenCount: 0, parts: {} },
    externalApplyDamage: null,
    externalDamagePart: null,
    externalForceKill: null
  }
  for (const w of weakpoints) {
    unit.rigState.parts[w.id] = { name: w.id, hp: w.hp, maxHp: w.hp, broken: w.down, spec: { label: w.label, role: 'weakpoint' } }
  }

  let engaged = false
  let phase = 1
  let turnMult = 1
  let ramCooldownBonus = 0
  let turretDown = false
  let reactorExposed = false
  let speed = BOSS_CONFIG.cruiseSpeedMps
  let driveSign = 1
  let attack = null
  const cooldowns = { ram: 3.5, turret_sweep: 5.5, saw_arm: 6, fuel_spray: 8, meltdown: 10 }
  let chargeDir = new THREE.Vector3()
  let chargeLeft = 0
  let charging = false
  let chargeHitDone = false
  let sweepTick = 0
  let sweepAcc = 0
  let turretYaw = 0
  let wheelSpin = 0
  let turbineSpin = 0
  let deathStage = 0
  let staggerTimer = 0
  let meltdownDamage = 0
  let flameLoopOn = false
  let cinematic = false
  const colliderBox = new THREE.Box3()

  const _dir = new THREE.Vector3()
  const _from = new THREE.Vector3()
  const _to = new THREE.Vector3()
  const _pos = new THREE.Vector3()
  const _sock = new THREE.Vector3()
  const _normal = new THREE.Vector3(0, 1, 0)
  const _hit = new THREE.Vector3()

  /* ------------------------------------------------------------------ 生命周期 */

  function tagActor() {
    if (!actor) return
    actor.traverse(node => {
      node.userData = node.userData || {}
      node.userData.enemyId = unit.id
      node.userData.enemyUnit = unit
      node.userData.isBoss = true
      node.userData.dead = false
      if (node.isMesh) node.userData.surface = 'metal'
    })
    for (const w of weakpoints) {
      if (!w.node) continue
      w.node.traverse(node => {
        node.userData = node.userData || {}
        node.userData.partName = w.part
        node.userData.partRole = 'weakpoint'
        node.userData.weakpoint = w.id !== 'reactor'
        node.userData.destructible = true
      })
    }
  }

  function setDynamicFlags(on) {
    if (!actor) return
    actor.traverse(node => {
      if (!node.isMesh) return
      if (on) {
        node.castShadow = false
        node.receiveShadow = false
        node.userData.prismShadow = false
        node.userData.prismContact = false
        node.userData.shadowOptOut = true
        node.userData.contactShadowOptOut = true
        node.userData.noLOD = true
      } else {
        node.userData.prismShadow = undefined
        node.userData.prismContact = undefined
        node.userData.shadowOptOut = undefined
        node.userData.contactShadowOptOut = undefined
        node.userData.noLOD = undefined
      }
    })
  }

  function restoreParts() {
    for (const w of weakpoints) {
      w.down = false
      w.hp = w.max
      if (w.node) w.node.visible = true
    }
    for (const name of Object.keys(parts)) parts[name].visible = true
    unit.rigState.brokenList.length = 0
    unit.rigState.brokenCount = 0
    for (const w of weakpoints) {
      const ps = unit.rigState.parts[w.id]
      ps.hp = w.max
      ps.broken = false
    }
    turretDown = false
    reactorExposed = false
    turnMult = 1
    ramCooldownBonus = 0
  }

  function reset() {
    engaged = false
    attack = null
    charging = false
    phase = 1
    unit.phase = 1
    unit.hp = unit.maxHp
    unit.state = 'idle'
    unit.deadTimer = 0
    unit.damageTakenMult = 1
    unit.speedMult = 1
    speed = BOSS_CONFIG.cruiseSpeedMps
    staggerTimer = 0
    deathStage = 0
    stopFlameLoop()
    restoreParts()
    if (actor) {
      actor.visible = true
      actor.position.copy(home.position)
      actor.rotation.set(0, home.rotationY, 0)
      actor.updateMatrixWorld(true)
    }
    unit.position.copy(home.position)
    unit.yaw = home.rotationY
    setDynamicFlags(false)
    if (enemyManager) {
      const idx = enemyManager.enemies.indexOf(unit)
      if (idx >= 0) enemyManager.enemies.splice(idx, 1)
    }
  }

  function engage({ position = null, yaw = null } = {}) {
    if (!actor) return false
    reset()
    engaged = true
    unit.state = 'alert'
    if (position) unit.position.copy(position)
    else unit.position.copy(home.position)
    unit.position.y = 0
    if (Number.isFinite(yaw)) unit.yaw = yaw
    unit.aimPoint.set(unit.position.x, 2.2, unit.position.z)
    actor.visible = true
    actor.position.copy(unit.position)
    actor.rotation.set(0, unit.yaw, 0)
    tagActor()
    setDynamicFlags(true)
    if (enemyManager && !enemyManager.enemies.includes(unit)) enemyManager.registerUnit(unit)
    cooldowns.ram = 3.5
    cooldowns.turret_sweep = 5.5
    cooldowns.saw_arm = 6
    cooldowns.fuel_spray = 8
    cooldowns.meltdown = 10
    return true
  }

  /* ------------------------------------------------------------------ 弱点 / 伤害 */

  function breakWeakpoint(w, point) {
    if (w.down) return
    w.down = true
    w.hp = 0
    const ps = unit.rigState.parts[w.id]
    if (ps) ps.broken = true
    unit.rigState.brokenCount += 1
    if (!unit.rigState.brokenList.includes(w.id)) unit.rigState.brokenList.push(w.id)

    const pos = point ? _pos.copy(point) : w.socketNode ? w.socketNode.getWorldPosition(_pos) : _pos.copy(unit.position)
    if (w.node && w.node.visible) {
      w.node.updateMatrixWorld(true)
      enemyManager?.debris?.spawnFromNode?.(w.node, {
        impulseDir: _dir.set(Math.random() - 0.5, 0.6, Math.random() - 0.5).normalize(),
        speed: 7.5,
        upward: 5.5,
        spin: 6
      })
      w.node.visible = false
    }
    vfx?.onPartBreak?.({ position: pos, normal: _normal, surface: 'metal', isBoss: true, partName: w.id })
    vfx?.onSkillShockwave?.({ position: pos, radius: 7, distanceToPlayer: 10, floorY: 0 })
    audio?.playExplosion?.(pos, 1.0)
    screenFx?.addTrauma?.(0.5, 10, 30)

    if (w.id === 'tank_l' || w.id === 'tank_r') {
      turnMult = Math.max(0.4, turnMult - w.turnPenalty)
      ramCooldownBonus += w.ramCooldownAdd
      ballistics?.spawnFirePool?.({ position: pos, radiusM: 3.4, durationSec: 6, dps: 20, source: 'enemy', floorY: 0 })
      audio?.playSpatialSfx?.('fire_pool_ignite', pos, 0.9)
    } else if (w.id === 'turret') {
      turretDown = true
      if (attack && attack.id === 'turret_sweep') cancelAttack()
      if (attack && attack.id === 'meltdown') interruptMeltdown()
    }
    unit.hp = Math.max(0, unit.hp - w.breakDamage)
    onWeakpointBroken?.({ id: w.id, label: w.label, position: pos.clone() })
    checkPhase()
    if (unit.hp <= 0) startDeath()
  }

  function checkPhase() {
    const ratio = unit.hp / Math.max(1, unit.maxHp)
    const tanksDown = weakpoints.filter(w => (w.id === 'tank_l' || w.id === 'tank_r') && w.down).length
    let next = phase
    if (ratio <= 0.33 && tanksDown >= 2) next = 3
    else if (ratio <= 0.66 || tanksDown >= 1) next = Math.max(phase, 2)
    if (next > phase) {
      phase = next
      unit.phase = next
      speed = BOSS_CONFIG.cruiseSpeedMps * (next === 2 ? 1.15 : 1.3)
      if (next >= 3) reactorExposed = true
      onPhaseChange?.({ phase: next, name: BOSS_CONFIG.phases[next - 1]?.name || '' })
      audio?.playSpatialSfx?.('boss_phase_' + next, unit.position, 1.0)
    }
  }

  function applyCoreDamage(damage, { point = null, crit = false, partId = null, weaponId = '', bossTankMult = 1, partName = null, object = null } = {}) {
    if (!engaged || unit.state === 'dying' || unit.state === 'dead') return null
    let wp = null
    if (partId) wp = weakpoints.find(w => w.id === partId) || null
    else if (partName) wp = weakpoints.find(w => w.part === partName) || null
    let mult = 1
    let critHit = Boolean(crit)
    const p = point || unit.position
    if (!wp && reactorExposed && sockets.socket_reactor) {
      sockets.socket_reactor.getWorldPosition(_sock)
      if (_sock.distanceTo(p) <= 1.9) {
        wp = weakpoints.find(w => w.id === 'reactor') || null
        mult = 2
        critHit = true
      }
    }
    if (wp && wp.id === 'reactor') {
      mult = wp.mult
      critHit = true
    } else if (wp && !wp.down && wp.max > 0) {
      wp.hp = Math.max(0, wp.hp - damage * bossTankMult)
      const ps = unit.rigState.parts[wp.id]
      if (ps) ps.hp = wp.hp
      if (attack && attack.id === 'meltdown' && wp.id === 'turret') {
        meltdownDamage += damage * bossTankMult
        if (meltdownDamage >= 250) interruptMeltdown()
      }
      if (wp.hp <= 0) breakWeakpoint(wp, point)
    }
    const dealt = Math.max(0, Math.round(damage * mult * unit.damageTakenMult))
    unit.hp = Math.max(0, unit.hp - dealt)
    let killed = false
    if (unit.hp <= 0) {
      killed = true
      startDeath()
    } else {
      checkPhase()
    }
    void object
    return { unit, crit: critHit, partHit: wp ? wp.id : null, dealt, killed, weaponId }
  }

  unit.externalApplyDamage = (damage, opts = {}) => applyCoreDamage(damage, opts)
  unit.externalDamagePart = (partName, damage = 999) => {
    const wp = weakpoints.find(w => w.id === partName || w.part === partName)
    const node = wp?.node || null
    if (node) {
      node.updateMatrixWorld(true)
      node.getWorldPosition(_hit)
    } else {
      _hit.copy(unit.position)
    }
    return applyCoreDamage(damage, { point: _hit.clone(), partId: wp ? wp.id : null })
  }
  unit.externalForceKill = () => {
    if (!engaged) return
    unit.hp = 0
    startDeath()
  }

  /* ------------------------------------------------------------------ 攻击 */

  function cancelAttack() {
    attack = null
    charging = false
    stopFlameLoop()
    vfx?.onFlamethrower?.({ active: false, origin: _from, direction: _dir.set(0, 0, -1), range: 1, coneDeg: 10, intensity: 0, floorY: 0 })
  }

  function stopFlameLoop() {
    if (!flameLoopOn) return
    flameLoopOn = false
    audio?.stopLoop?.('boss_turret_flame')
  }

  function interruptMeltdown() {
    if (!attack || attack.id !== 'meltdown') return
    cancelAttack()
    staggerTimer = BOSS_CONFIG.interruptStaggerSec
    cooldowns.meltdown = BOSS_CONFIG.attacks.meltdown.cooldownSec
    audio?.playSpatialSfx?.('boss_interrupt', unit.position, 1.0)
    screenFx?.triggerSlowMo?.(0.35, 0.45)
    onBossInterrupted?.({})
  }

  function pickAttack(dist) {
    const a = BOSS_CONFIG.attacks
    if (phase >= 3 && cooldowns.meltdown <= 0) return { id: 'meltdown', spec: a.meltdown }
    if (phase >= 2 && cooldowns.saw_arm <= 0 && dist <= a.saw_arm.radiusM + 2) return { id: 'saw_arm', spec: a.saw_arm }
    if (phase >= 2 && cooldowns.fuel_spray <= 0 && dist <= a.fuel_spray.radiusM + 6) return { id: 'fuel_spray', spec: a.fuel_spray }
    if (!turretDown && cooldowns.turret_sweep <= 0 && dist <= a.turret_sweep.rangeM + 3) return { id: 'turret_sweep', spec: a.turret_sweep }
    if (cooldowns.ram <= 0 && dist <= 32) return { id: 'ram', spec: a.ram }
    return null
  }

  function beginAttack(next, playerPos) {
    attack = { id: next.id, spec: next.spec, stage: 'telegraph', timer: next.spec.telegraphSec }
    audio?.playSpatialSfx?.(next.spec.warnSfx, unit.position, 1.0)
    if (next.id === 'ram') {
      _dir.subVectors(playerPos, unit.position)
      _dir.y = 0
      const dist = _dir.length()
      if (dist > 0.5) _dir.divideScalar(dist)
      else _dir.set(-Math.sin(unit.yaw), 0, -Math.cos(unit.yaw))
      chargeDir.copy(_dir)
      chargeLeft = Math.min(next.spec.lengthM, Math.max(8, dist + 5))
      const end = _pos.copy(unit.position).addScaledVector(chargeDir, chargeLeft)
      vfx?.spawnTelegraph?.({ position: _to.set(end.x, 0.02, end.z), radius: next.spec.bandWidthM * 0.5, duration: next.spec.telegraphSec, colorHex: 0xff7a2a, colorBHex: 0xff2a1a, floorY: 0, hdr: 2.6 })
    } else if (next.id === 'saw_arm' || next.id === 'fuel_spray' || next.id === 'meltdown') {
      vfx?.spawnTelegraph?.({
        position: next.id === 'fuel_spray' ? _to.copy(playerPos).setY(0.02) : _to.copy(unit.position).setY(0.02),
        radius: next.spec.radiusM,
        duration: next.spec.telegraphSec,
        colorHex: next.id === 'meltdown' ? 0xff3a1a : 0xff7a2a,
        colorBHex: 0xff2a1a,
        floorY: 0,
        hdr: 2.8
      })
    } else if (next.id === 'turret_sweep') {
      vfx?.spawnTelegraph?.({ position: _to.copy(playerPos).setY(0.02), radius: 3, duration: next.spec.telegraphSec, colorHex: 0xffb347, colorBHex: 0xff5a1a, floorY: 0, hdr: 2.4 })
    }
    if (next.id === 'meltdown') meltdownDamage = 0
  }

  function hitPlayer(spec, damage, extra = {}) {
    const playerPos = getPlayerPosition()
    if (!playerPos) return
    const worldBearing = Math.atan2(unit.position.x - playerPos.x, -(unit.position.z - playerPos.z))
    const relAngle = wrapAngle(worldBearing + (typeof getPlayerYaw === 'function' ? getPlayerYaw() : 0))
    onPlayerHit?.({
      unit,
      attack: { id: attack ? attack.id : 'boss' },
      damage: Math.round(damage * (difficulty?.enemyDamageMult || 1)),
      angleRad: relAngle,
      position: unit.position.clone(),
      ...extra
    })
  }

  function updateAttack(dt, playerPos) {
    if (!attack) return
    attack.timer -= dt
    const spec = attack.spec
    const flat = Math.hypot(playerPos.x - unit.position.x, playerPos.z - unit.position.z)

    if (attack.stage === 'telegraph') {
      if (attack.timer <= 0) {
        attack.stage = 'active'
        attack.timer = attack.id === 'turret_sweep' ? spec.durationSec : attack.id === 'ram' ? 2.2 : 0.4
        if (attack.id === 'ram') {
          charging = true
          chargeHitDone = false
          audio?.playSpatialSfx?.('boss_engine', unit.position, 1.0)
        } else if (attack.id === 'turret_sweep') {
          sweepTick = 0
          sweepAcc = 0
          if (!flameLoopOn) {
            flameLoopOn = true
            audio?.startLoop?.('boss_turret_flame', 'boss_turret_flame', unit.position, 0.85)
          }
        } else {
          const center = attack.id === 'fuel_spray' ? playerPos : unit.position
          const inRange = Math.hypot(center.x - playerPos.x, center.z - playerPos.z) <= spec.radiusM
          if (attack.id === 'saw_arm') {
            audio?.playSpatialSfx?.(spec.hitSfx || 'saw_arm_hit', unit.position, 1.0)
            vfx?.onMeleeSlash?.({ origin: _from.copy(unit.position).setY(1.6), quaternion: actor ? actor.quaternion : new THREE.Quaternion(), hit: inRange })
            if (inRange) hitPlayer(spec, spec.damage, { knockbackM: 5 })
          } else if (attack.id === 'fuel_spray') {
            audio?.playSpatialSfx?.(spec.fireSfx || 'fuel_spray', unit.position, 1.0)
            if (inRange) hitPlayer(spec, spec.damage)
            ballistics?.spawnFirePool?.({ position: _pos.copy(playerPos).setY(0), radiusM: 3.6, durationSec: 5, dps: 20, source: 'enemy', floorY: 0 })
          } else if (attack.id === 'meltdown') {
            audio?.playSpatialSfx?.(spec.fireSfx || 'meltdown', unit.position, 1.0)
            vfx?.onSkillShockwave?.({ position: unit.position, radius: spec.radiusM, distanceToPlayer: flat, floorY: 0 })
            screenFx?.addTrauma?.(0.7, flat, 40)
            if (inRange) hitPlayer(spec, spec.damage, { knockbackM: 6 })
          }
        }
      }
      return
    }

    if (attack.stage === 'active') {
      if (attack.id === 'turret_sweep') {
        const muzzle = sockets.socket_flamer_muzzle || sockets.socket_turret_pivot
        if (muzzle) muzzle.getWorldPosition(_from)
        else _from.copy(unit.position).setY(3.2)
        _dir.set(playerPos.x - _from.x, (playerPos.y + 1.0) - _from.y, playerPos.z - _from.z)
        const d = _dir.length()
        if (d > 0.01) _dir.divideScalar(d)
        vfx?.onFlamethrower?.({ active: true, origin: _from, direction: _dir, range: spec.rangeM, coneDeg: 26, intensity: 1, floorY: 0 })
        sweepTick -= dt
        if (sweepTick <= 0) {
          sweepTick = 0.1
          const hit = d <= spec.rangeM
          if (hit) {
            sweepAcc += spec.dps * 0.1
            if (sweepAcc >= 3) {
              hitPlayer(spec, sweepAcc, { burn: true })
              sweepAcc = 0
            }
          }
        }
      } else if (attack.id === 'ram') {
        if (charging && !chargeHitDone) {
          const front = _pos.copy(unit.position).addScaledVector(chargeDir, 2.6)
          if (Math.hypot(playerPos.x - front.x, playerPos.z - front.z) <= spec.bandWidthM * 0.5 + 0.6) {
            chargeHitDone = true
            hitPlayer(spec, spec.damage, { knockbackM: 7 })
            audio?.playSpatialSfx?.(spec.hitSfx || 'saw_arm_hit', unit.position, 1.0)
          }
        }
      }
      if (attack.timer <= 0) {
        const cd = attack.id === 'ram' ? spec.cooldownSec + ramCooldownBonus : spec.cooldownSec
        cooldowns[attack.id] = cd
        cancelAttack()
      }
    }
  }

  /* ------------------------------------------------------------------ 行驶 */

  function resolveObstacles() {
    const list = typeof worldColliders === 'function' ? worldColliders() : worldColliders
    if (!Array.isArray(list)) return
    const r = unit.radius
    for (let i = 0; i < list.length; i++) {
      const box = list[i]
      if (!box || !box.isBox3 || box.isEmpty()) continue
      if (box.max.y <= 0.5 || box.min.y >= 4.4) continue
      const nearX = Math.max(box.min.x, Math.min(unit.position.x, box.max.x))
      const nearZ = Math.max(box.min.z, Math.min(unit.position.z, box.max.z))
      const dx = unit.position.x - nearX
      const dz = unit.position.z - nearZ
      const dSq = dx * dx + dz * dz
      if (dSq >= r * r || dSq < 1e-6) continue
      const d = Math.sqrt(dSq)
      unit.position.x += (dx / d) * (r - d)
      unit.position.z += (dz / d) * (r - d)
    }
  }

  function updateDrive(dt, playerPos) {
    const lane = BOSS_CONFIG.ringRoad.laneRadiusM
    const prevX = unit.position.x
    const prevZ = unit.position.z
    if (charging) {
      const step = Math.min(chargeLeft, BOSS_CONFIG.ramSpeedMps * dt)
      unit.position.addScaledVector(chargeDir, step)
      chargeLeft -= step
      if (chargeLeft <= 0.01) charging = false
    } else if (staggerTimer > 0) {
      /* 硬直：原地熄火 */
    } else {
      const r = Math.max(0.001, Math.hypot(unit.position.x, unit.position.z))
      const tx = (-unit.position.z / r) * driveSign
      const tz = (unit.position.x / r) * driveSign
      const rx = unit.position.x / r
      const rz = unit.position.z / r
      const radial = Math.max(-0.7, Math.min(0.7, ((lane - r) / lane) * 2.4))
      const sp = speed * unit.speedMult
      unit.position.x += (tx + rx * radial) * sp * dt
      unit.position.z += (tz + rz * radial) * sp * dt
    }
    const b = LEVEL_POINTS.bounds
    unit.position.x = Math.max(b[0] + 4, Math.min(b[2] - 4, unit.position.x))
    unit.position.z = Math.max(b[1] + 4, Math.min(b[3] - 4, unit.position.z))
    const r2 = Math.hypot(unit.position.x, unit.position.z)
    if (r2 < 14.5) {
      const k = 14.5 / Math.max(0.001, r2)
      unit.position.x *= k
      unit.position.z *= k
    }
    resolveObstacles()
    unit.position.y = 0
    const dx = unit.position.x - prevX
    const dz = unit.position.z - prevZ
    unit.vx = dt > 0 ? dx / dt : 0
    unit.vz = dt > 0 ? dz / dt : 0
    if (Math.hypot(dx, dz) > 0.002) {
      const want = Math.atan2(-dx, -dz)
      unit.yaw += wrapAngle(want - unit.yaw) * Math.min(1, BOSS_CONFIG.turnRateRad * turnMult * dt * 2.2)
    }
    if (actor) {
      actor.position.copy(unit.position)
      actor.rotation.set(0, unit.yaw, 0)
    }
    wheelSpin += Math.hypot(dx, dz) / 0.85
    void playerPos
  }

  function animateParts(dt, playerPos) {
    if (!actor) return
    for (const name of ['part_wheel_fl', 'part_wheel_fr', 'part_wheel_rl', 'part_wheel_rr']) {
      const node = parts[name]
      if (node && node.visible) node.rotation.x = wheelSpin
    }
    turbineSpin += dt * (phase >= 3 ? 26 : phase === 2 ? 18 : 12)
    for (const w of weakpoints) {
      if (w.id !== 'tank_l' && w.id !== 'tank_r') continue
      const inner = w.node && w.node.children.length > 0 ? w.node.children[0] : null
      if (inner && w.node.visible) inner.rotation.z = turbineSpin
    }
    const turret = parts.part_turret
    if (turret && turret.visible) {
      const want = Math.atan2(-(playerPos.x - unit.position.x), -(playerPos.z - unit.position.z))
      turretYaw += wrapAngle(want - unit.yaw - turretYaw) * Math.min(1, dt * 4)
      turret.rotation.y = turretYaw
    }
    const plow = parts.part_plow
    if (plow && plow.visible) plow.rotation.x = charging ? -0.18 : 0
  }

  /* ------------------------------------------------------------------ 死亡演出 */

  function startDeath() {
    if (unit.state === 'dying' || unit.state === 'dead') return
    unit.state = 'dying'
    unit.deadTimer = BOSS_CONFIG.deathDurationSec
    unit.hp = 0
    deathStage = 0
    cancelAttack()
    charging = false
    if (actor) actor.userData.dead = true
    audio?.setCombatMusicState?.('victory')
    onBossDefeated?.({ unit, position: unit.position.clone() })
  }

  function updateDeath(dt) {
    unit.deadTimer -= dt
    const dur = unit.deathDurationSec
    const elapsed = dur - Math.max(0, unit.deadTimer)
    const stageTimes = [0.05, 0.5, 0.95, 1.45, 1.95]
    while (deathStage < stageTimes.length && elapsed >= stageTimes[deathStage]) {
      const idx = deathStage
      deathStage += 1
      const nodeNames = ['part_turbine_l', 'part_turbine_r', 'part_turret', 'part_plow', 'part_body']
      const node = parts[nodeNames[idx]]
      const pos = node ? node.getWorldPosition(_pos) : _pos.copy(unit.position).setY(2)
      vfx?.onPartBreak?.({ position: pos, normal: _normal, surface: 'metal', isBoss: true, partName: nodeNames[idx] })
      vfx?.onSkillShockwave?.({ position: pos, radius: idx === 4 ? 12 : 6, distanceToPlayer: 12, floorY: 0 })
      audio?.playExplosion?.(pos, idx === 4 ? 1.0 : 0.8)
      screenFx?.addTrauma?.(0.45 + idx * 0.1, 12, 40)
      if (idx === 2 && node && node.visible) {
        enemyManager?.debris?.spawnFromNode?.(node, { impulseDir: _dir.set(0.3, 0.8, 0.2).normalize(), speed: 8, upward: 6, spin: 5 })
        node.visible = false
      }
    }
    if (actor) {
      const k = Math.min(1, elapsed / dur)
      actor.rotation.z = k * 0.22
      actor.position.y = -k * 0.85
      actor.updateMatrixWorld(true)
    }
    if (unit.deadTimer <= 0) {
      unit.state = 'dead'
      if (actor) {
        actor.visible = false
        actor.rotation.z = 0
        actor.position.y = 0
      }
    }
  }

  /* ------------------------------------------------------------------ 帧更新 */

  function update(dt) {
    if (!engaged || !actor) return
    const playerPos = getPlayerPosition()
    if (!playerPos) return
    if (unit.state === 'dying') {
      updateDeath(dt)
      return
    }
    if (unit.state === 'dead') return

    for (const key in cooldowns) cooldowns[key] = Math.max(0, cooldowns[key] - dt)
    staggerTimer = Math.max(0, staggerTimer - dt)
    unit.stateTimer = Math.max(0, unit.stateTimer - dt)

    const flat = Math.hypot(playerPos.x - unit.position.x, playerPos.z - unit.position.z)
    if (!attack && staggerTimer <= 0 && !cinematic) {
      const next = pickAttack(flat)
      if (next) beginAttack(next, playerPos)
    }
    updateAttack(dt, playerPos)
    updateDrive(dt, playerPos)
    animateParts(dt, playerPos)
    unit.aimPoint.set(unit.position.x, 2.2, unit.position.z)
    colliderBox.min.set(unit.position.x - 2.4, 0, unit.position.z - 2.4)
    colliderBox.max.set(unit.position.x + 2.4, 4.4, unit.position.z + 2.4)
  }

  /* ------------------------------------------------------------------ 对外 */

  function getHudState() {
    if (!engaged || unit.state === 'dead') return null
    const order = ['tank_l', 'tank_r', 'turret', 'reactor']
    return {
      visible: true,
      hp: unit.hp,
      maxHp: unit.maxHp,
      name: BOSS_CONFIG.name,
      phase,
      weakpoints: order.map(id => {
        const w = weakpoints.find(item => item.id === id)
        return {
          id,
          label: w ? w.label : id,
          hp: w ? w.hp : 0,
          max: w ? w.max : 0,
          down: w ? w.down : false
        }
      })
    }
  }

  function getMarkers() {
    if (!engaged || unit.state === 'dying' || unit.state === 'dead') return []
    const out = []
    for (const w of weakpoints) {
      if (w.down) continue
      if (w.id === 'reactor' && !reactorExposed) continue
      const node = w.socketNode || w.node
      if (!node) continue
      node.getWorldPosition(_sock)
      out.push({ id: w.id, label: w.label, position: _sock.clone() })
    }
    return out
  }

  tagActor()

  return {
    unit,
    actor,
    weakpoints,
    isEngaged: () => engaged,
    isAlive: () => engaged && unit.hp > 0 && unit.state !== 'dead',
    engage,
    reset,
    update,
    getHudState,
    getMarkers,
    getColliderBox: () => (engaged && unit.state !== 'dead' ? colliderBox : null),
    getPhase: () => phase,
    getAttackId: () => (attack ? attack.id : null),
    getAttackStage: () => (attack ? attack.stage : null),
    setCinematic: flag => {
      cinematic = Boolean(flag)
      if (cinematic) cancelAttack()
    },
    damage: (amount, opts = {}) => applyCoreDamage(amount, opts),
    damageWeakpoint: (id, amount = 999) => unit.externalDamagePart(id, amount),
    finish: () => {
      if (!engaged) return false
      unit.hp = 0
      startDeath()
      return true
    },
    getDeathDurationSec: () => BOSS_CONFIG.deathDurationSec,
    dispose() {
      reset()
    }
  }
}

void TWO_PI
