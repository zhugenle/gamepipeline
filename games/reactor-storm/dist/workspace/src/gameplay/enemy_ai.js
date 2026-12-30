/**
 * REACTOR STORM · 敌军 AI 行为树与战斗结算（S08 终版）
 *
 * 数值来源：design/game_spec.json#enemies / #difficulty_modes（逐项对齐，非演示值）。
 *
 * 朝向铁律：S03 敌军 GLB **正面 = -Z**。因此「面向目标」一律使用
 * `rotation.y = atan2(-dx, -dz)` 并做角速度平滑；**严禁 Object3D.lookAt()**（它把 +Z 转向目标，
 * 会造成历史缺陷中的「侧面横飞 / 朝向反转」）。
 *
 * 部位伤害：弱点碰撞体由 enemy_models.js 贴合真实模型正面生成，武器射线命中后
 * `userData.weakpoint === true` → crit。弱点倍率以 **敌方弱点表** 为准（game_spec 逐敌给定），
 * 因此这里用 `damage * (enemyWeakMult / weaponWeakMult)` 把武器自带的通用弱点倍率换算成敌方专属倍率。
 *
 * 装甲模型（game_spec.armor + weapons[*].damage.armor_damage）：
 * - `armor` 是独立耐久池，**只被武器的 armorDamage 消耗**（过载 ×3、霰弹近距离 ×3、割刀 300）；
 * - 装甲未破时本体伤害乘 `ARMOR_HP_FACTOR`；弱点命中无视装甲减伤；
 * - 壁垒重装另有正面防盾 80% 减伤（仅正面的非弱点命中），破盾后踉跄 1.5s。
 *
 * 性能：零逐帧堆分配（模块级 scratch 向量 + 单位对象常驻字段）；敌军网格已在模型池关闭
 * prismShadow / prismContact / noLOD，不进 Lookdev 阴影通道。
 */

import * as THREE from 'three'

/** 装甲未破时的本体伤害系数 */
const ARMOR_HP_FACTOR = 0.55

/** 逐敌数值表：全部取自 design/game_spec.json#enemies */
export const ENEMY_DEFS = Object.freeze({
  crawler: {
    archetype: 'crawler',
    name: 'SCRAP CRAWLER',
    nameZh: '拾荒爬行者',
    hp: 90,
    armor: 0,
    speed: 6.2,
    weakMult: 2.5,
    attack: { kind: 'melee', damage: 18, range: 1.8, telegraph: 0.5, cooldown: 1.1 },
    reactorDps: 8,
    preferReactor: true,
    staggerOnCrit: 0.4,
    score: 20,
    airborne: false
  },
  trooper: {
    archetype: 'trooper',
    name: 'RIVET TROOPER',
    nameZh: '铆钉突击兵',
    hp: 160,
    armor: 40,
    speed: 3.6,
    weakMult: 2.2,
    attack: { kind: 'burst', damage: 9, shots: 3, range: 30, telegraph: 0.6, cooldown: 1.6, holdRange: 17 },
    reactorDps: 14,
    preferReactor: false,
    staggerOnCrit: 0.35,
    score: 35,
    airborne: false
  },
  wasp: {
    archetype: 'wasp',
    name: 'ARC WASP',
    nameZh: '电弧蜂',
    hp: 70,
    armor: 0,
    speed: 8.5,
    weakMult: 3.0,
    attack: { kind: 'dive', damage: 22, range: 4, telegraph: 0.7, cooldown: 2.4 },
    reactorDps: 6,
    preferReactor: false,
    staggerOnCrit: 0.3,
    score: 30,
    airborne: true
  },
  bulwark: {
    archetype: 'bulwark',
    name: 'BULWARK',
    nameZh: '壁垒重装',
    hp: 620,
    armor: 320,
    frontShield: 0.8,
    speed: 2.4,
    weakMult: 2.0,
    attack: { kind: 'cannon', damage: 60, radius: 3, range: 16, telegraph: 1.1, cooldown: 3.2, melee: 35, meleeRange: 2.6 },
    reactorDamagePerHit: 60,
    reactorDps: 0,
    preferReactor: true,
    staggerOnCrit: 0,
    shieldBreakStagger: 1.5,
    score: 150,
    airborne: false
  },
  boss: {
    archetype: 'boss',
    name: 'MELTDOWN OVERSEER',
    nameZh: '熔毁统领',
    hp: 5200,
    armor: 1800,
    speed: 2.8,
    weakMult: 2.5,
    weakMultByPhase: [1.6, 1.6, 2.5],
    attack: { kind: 'boss', damage: 16, range: 34, telegraph: 0.9, cooldown: 2.6 },
    reactorDamagePerHit: 90,
    reactorDps: 0,
    preferReactor: true,
    staggerOnCrit: 0,
    phases: [1.0, 0.66, 0.33],
    phaseInvuln: 2.0,
    selfDestructSec: 25,
    score: 2000,
    airborne: false
  }
})

const _toTarget = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _muzzle = new THREE.Vector3()
const _impact = new THREE.Vector3()
const _normal = new THREE.Vector3()
const _tmp = new THREE.Vector3()
const _vel = new THREE.Vector3()
const _weakWorld = new THREE.Vector3()

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

/** 角度最短路径插值 */
function approachAngle(current, target, maxStep) {
  let d = target - current
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  if (Math.abs(d) <= maxStep) return target
  return current + Math.sign(d) * maxStep
}

export function createEnemyManager({
  scene = null,
  shootableMeshes = [],
  pool = null,
  colliders = [],
  bounds = [-26, -26, 26, 26],
  floorY = 0,
  vfx = null,
  audio = null,
  camera = null,
  reactorCenter = new THREE.Vector3(0, 0, 0),
  reactorAlertRadius = 9,
  onPlayerDamaged = null,
  onReactorDamaged = null,
  onEnemyKilled = null,
  onBossPhase = null,
  onPlayerKnockback = null,
  onBossSelfDestruct = null
} = {}) {
  if (!pool) throw new Error('createEnemyManager requires a model pool')

  const units = []
  const byId = new Map()
  const difficulty = { hp: 1, damage: 1 }
  const playerState = { position: new THREE.Vector3(), yaw: 0, sprinting: false, sliding: false, invulnerable: false }
  let bossUnit = null
  let timeSec = 0

  /* ------------------------------------------------------------------ 碰撞（复用玩家同款 AABB 推出） */
  function resolveCircle(pos, radius) {
    pos.x = clamp(pos.x, bounds[0] + radius, bounds[2] - radius)
    pos.z = clamp(pos.z, bounds[1] + radius, bounds[3] - radius)
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i]
      if (pos.y >= box.max.y - 0.05 || pos.y + 1.75 <= box.min.y) continue
      const cx = clamp(pos.x, box.min.x, box.max.x)
      const cz = clamp(pos.z, box.min.z, box.max.z)
      const dx = pos.x - cx
      const dz = pos.z - cz
      const distSq = dx * dx + dz * dz
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq) || 0.0001
        const push = radius - dist
        pos.x += (dx / dist) * push
        pos.z += (dz / dist) * push
      }
    }
  }

  /* ------------------------------------------------------------------ 生成 */
  function spawn(archetype, position, opts = {}) {
    const def = ENEMY_DEFS[archetype]
    if (!def) return null
    const inst = pool.acquire(archetype)
    if (!inst) return null

    const maxHp = Math.round(def.hp * difficulty.hp * (opts.hpScale || 1))
    const maxArmor = Math.round(def.armor * difficulty.hp)
    const unit = {
      id: inst.id,
      archetype,
      def,
      inst,
      active: true,
      dead: false,
      hp: maxHp,
      maxHp,
      lastDamage: 0,
      deadTimer: 0,
      armor: maxArmor,
      maxArmor,
      shieldUp: def.frontShield ? true : false,
      state: 'advance',
      stateTimer: 0,
      attackTimer: 0.6 + Math.random() * 0.8,
      burstLeft: 0,
      burstTimer: 0,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      strafeTimer: 1.5 + Math.random() * 2,
      targetKind: def.preferReactor ? 'reactor' : 'player',
      yaw: 0,
      knockX: 0,
      knockZ: 0,
      reactorHitTimer: 0,
      // 飞行单位
      orbitAngle: Math.random() * Math.PI * 2,
      orbitRadius: 6.5 + Math.random() * 3,
      altitude: 3.6 + Math.random() * 2.4,
      bank: 0,
      pitch: 0,
      diveT: 0,
      // Boss
      phase: 1,
      invulnTimer: 0,
      skillTimer: 3,
      selfDestruct: 0,
      summonTimer: 6
    }

    inst.holder.position.set(position.x, position.y === undefined ? floorY : position.y, position.z)
    // 初始朝向目标（-Z 为正面）
    const tx = unit.targetKind === 'reactor' ? reactorCenter.x : playerState.position.x
    const tz = unit.targetKind === 'reactor' ? reactorCenter.z : playerState.position.z
    unit.yaw = Math.atan2(-(tx - position.x), -(tz - position.z))
    inst.holder.rotation.set(0, unit.yaw, 0, 'YXZ')
    if (inst.core) inst.core.scale.setScalar(1)

    units.push(unit)
    byId.set(unit.id, unit)
    if (archetype === 'boss') bossUnit = unit
    return unit
  }

  function releaseUnit(unit) {
    pool.release(unit.inst)
    unit.active = false
    const i = units.indexOf(unit)
    if (i >= 0) units.splice(i, 1)
    byId.delete(unit.id)
    if (bossUnit === unit) bossUnit = null
  }

  /* ------------------------------------------------------------------ 伤害结算 */
  function kill(unit, info) {
    if (unit.dead) return
    unit.dead = true
    unit.hp = 0
    const pos = unit.inst.holder.position
    if (vfx && vfx.onImpact) {
      _impact.set(pos.x, pos.y + unit.inst.def.height * 0.55, pos.z)
      _normal.set(0, 1, 0)
      _dir.set(0, 0, -1)
      vfx.onImpact({
        position: _impact,
        normal: _normal,
        direction: _dir,
        surface: 'metal',
        crit: true,
        armorBreak: true,
        scale: unit.archetype === 'boss' ? 2.6 : unit.archetype === 'bulwark' ? 1.9 : 1.35,
        chainTargets: null
      })
    }
    if (audio && audio.playExplosion && (unit.archetype === 'boss' || unit.archetype === 'bulwark' || unit.archetype === 'wasp')) {
      audio.playExplosion(pos, unit.archetype === 'boss' ? 1.0 : 0.7)
    } else if (audio && audio.playSpatialSfx) {
      audio.playSpatialSfx('armor_break', pos, 0.9)
    }
    if (audio && audio.playSpatialSfx) audio.playSpatialSfx('kill_confirm', null, 0.7)
    onEnemyKilled?.({ unit, crit: Boolean(info && info.crit), weaponId: info && info.weaponId })
    // 立即从射线目标中移除（避免死后挡子弹），模型稍后由 reset / 波次回收
    const idx = shootableMeshes.indexOf(unit.inst.holder)
    if (idx >= 0) shootableMeshes.splice(idx, 1)
    unit.inst.holder.visible = false
    unit.state = 'dead'
    unit.deadTimer = 0.6
  }

  function applyDamage(enemyId, payload = {}) {
    const unit = byId.get(enemyId)
    if (!unit || unit.dead || !unit.active) return null
    if (unit.invulnTimer > 0) {
      // Boss 阶段切换无敌：仅给命中反馈，不结算伤害
      return unit
    }

    const crit = Boolean(payload.crit)
    let dmg = Number(payload.damage || 0)
    if (crit) {
      const weaponMult = Number(payload.weaponWeakMult || 1) || 1
      dmg = dmg * (unit.def.weakMult / weaponMult)
    }

    // 壁垒正面防盾：仅正面（非弱点）命中减伤
    if (unit.def.frontShield && unit.shieldUp && !crit && payload.direction) {
      _dir.copy(payload.direction)
      const forwardX = -Math.sin(unit.yaw)
      const forwardZ = -Math.cos(unit.yaw)
      if (_dir.x * forwardX + _dir.z * forwardZ < -0.15) {
        dmg *= 1 - unit.def.frontShield
      }
    }

    const armorDamage = Number(payload.armorDamage || 0) * Number(payload.armorMult || 1)
    if (unit.armor > 0) {
      unit.armor = Math.max(0, unit.armor - armorDamage)
      if (!crit) dmg *= ARMOR_HP_FACTOR
      if (unit.armor === 0) {
        if (unit.def.frontShield) unit.shieldUp = false
        if (audio && audio.playSpatialSfx) audio.playSpatialSfx('armor_break', unit.inst.holder.position, 1.0)
        if (unit.def.shieldBreakStagger) {
          unit.state = 'stagger'
          unit.stateTimer = unit.def.shieldBreakStagger
        }
      }
    }

    unit.lastDamage = dmg
    unit.hp = Math.max(0, unit.hp - dmg)
    if (unit.hp <= 0) {
      kill(unit, payload)
      return unit
    }

    if (crit && unit.def.staggerOnCrit > 0) {
      unit.state = 'stagger'
      unit.stateTimer = unit.def.staggerOnCrit
      if (payload.direction) {
        unit.knockX = payload.direction.x * 2.4
        unit.knockZ = payload.direction.z * 2.4
      }
    }

    // Boss 阶段推进
    if (unit.archetype === 'boss') {
      const ratio = unit.hp / unit.maxHp
      const nextPhase = ratio <= unit.def.phases[2] ? 3 : ratio <= unit.def.phases[1] ? 2 : 1
      if (nextPhase > unit.phase) enterBossPhase(unit, nextPhase)
    }
    return unit
  }

  function enterBossPhase(unit, phase) {
    unit.phase = phase
    unit.invulnTimer = unit.def.phaseInvuln
    unit.state = 'stagger'
    unit.stateTimer = unit.def.phaseInvuln
    unit.skillTimer = 1.2
    if (phase === 3) unit.selfDestruct = unit.def.selfDestructSec
    if (audio && audio.playSpatialSfx) {
      audio.playSpatialSfx('boss_phase', unit.inst.holder.position, 1.0)
      audio.playSpatialSfx('boss_roar', unit.inst.holder.position, 1.0)
    }
    if (vfx && vfx.onSkill) {
      _impact.copy(unit.inst.holder.position)
      _impact.y = floorY + 0.1
      vfx.onSkill('E', { position: _impact, radius: 9, distanceToPlayer: _impact.distanceTo(playerState.position), chainTargets: null })
    }
    onBossPhase?.({ unit, phase })
    onPlayerKnockback?.({ from: unit.inst.holder.position, strength: 9 })
  }

  function applyAreaDamage({ position, radius = 5, damage = 100, key = '' } = {}) {
    if (!position) return 0
    let hits = 0
    for (let i = units.length - 1; i >= 0; i--) {
      const unit = units[i]
      if (unit.dead || !unit.active) continue
      const pos = unit.inst.holder.position
      const d = Math.hypot(pos.x - position.x, pos.z - position.z)
      const reach = radius + unit.inst.def.bodyRadius
      if (d > reach) continue
      const falloff = 1 - 0.5 * clamp(d / Math.max(0.001, reach), 0, 1)
      _dir.set(pos.x - position.x, 0, pos.z - position.z)
      if (_dir.lengthSq() > 1e-6) _dir.normalize()
      applyDamage(unit.id, {
        damage: damage * falloff,
        crit: false,
        armorDamage: damage * 0.5 * falloff,
        direction: _dir,
        weaponId: 'skill_' + key
      })
      hits++
    }
    return hits
  }

  /** 供武器系统取邻近目标弱点世界坐标（连锁电弧 / 技能跳火）。事件驱动，不在逐帧路径上。 */
  function query({ position = null, radius = 6, limit = 2, exclude = null } = {}) {
    const out = []
    if (!position) return out
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]
      if (unit.dead || !unit.active || unit.id === exclude) continue
      const pos = unit.inst.holder.position
      const d = Math.hypot(pos.x - position.x, pos.z - position.z)
      if (d <= radius) out.push({ unit, d })
    }
    out.sort((a, b) => a.d - b.d)
    const picked = out.slice(0, Math.max(0, limit))
    return picked.map(entry => {
      entry.unit.inst.weak.getWorldPosition(_weakWorld)
      return _weakWorld.clone()
    })
  }

  /* ------------------------------------------------------------------ 攻击结算 */
  function damagePlayer(unit, damage, kind) {
    if (playerState.invulnerable) return
    const pos = unit.inst.holder.position
    const worldBearing = Math.atan2(pos.x - playerState.position.x, -(pos.z - playerState.position.z))
    const rel = Math.atan2(Math.sin(worldBearing + playerState.yaw), Math.cos(worldBearing + playerState.yaw))
    onPlayerDamaged?.({
      unit,
      angleRad: rel,
      damage: Math.round(damage * difficulty.damage),
      severity: clamp(damage / 45, 0.25, 1),
      kind
    })
  }

  function damageReactor(unit, damage) {
    onReactorDamaged?.({ unit, damage: damage * difficulty.damage, position: unit.inst.holder.position })
  }

  function muzzleOf(unit, out) {
    const socket = unit.inst.sockets.socket_muzzle || unit.inst.sockets.socket_head || null
    if (socket) socket.getWorldPosition(out)
    else out.copy(unit.inst.holder.position).setY(unit.inst.holder.position.y + unit.inst.def.height * 0.6)
    return out
  }

  function fireTracer(unit, target, colorHex) {
    if (!vfx || !vfx.onWeaponFire) return
    muzzleOf(unit, _muzzle)
    vfx.onWeaponFire({
      weaponKind: 'primary',
      actionKey: 'primaryFire',
      muzzlePos: _muzzle,
      muzzleNode: null,
      ejectNode: null,
      auxNode: null,
      targetPos: target,
      recoil: null,
      colorHex
    })
  }

  function hitChance(dist) {
    let c = clamp(0.82 - dist / 70, 0.35, 0.8)
    if (playerState.sprinting) c *= 0.6
    if (playerState.sliding) c *= 0.45
    return c
  }

  /* ------------------------------------------------------------------ 逐帧更新 */
  function updateGround(unit, dt, goalX, goalZ, faceX, faceZ, stopRange) {
    const pos = unit.inst.holder.position
    _toTarget.set(goalX - pos.x, 0, goalZ - pos.z)
    const dist = _toTarget.length()

    if (dist > stopRange && unit.state !== 'stagger') {
      _dir.copy(_toTarget).divideScalar(dist)
      // 侧向包抄：接近时叠加切向分量，避免直线排队
      if (unit.strafeTimer > 0) {
        unit.strafeTimer -= dt
        if (unit.strafeTimer <= 0) {
          unit.strafeSign *= -1
          unit.strafeTimer = 1.5 + Math.random() * 2
        }
      }
      const flank = unit.archetype === 'trooper' ? 0.45 : unit.archetype === 'crawler' ? 0.3 : 0
      const vx = _dir.x + -_dir.z * unit.strafeSign * flank
      const vz = _dir.z + _dir.x * unit.strafeSign * flank
      const len = Math.hypot(vx, vz) || 1
      pos.x += (vx / len) * unit.def.speed * dt
      pos.z += (vz / len) * unit.def.speed * dt
    }

    if (unit.knockX !== 0 || unit.knockZ !== 0) {
      pos.x += unit.knockX * dt
      pos.z += unit.knockZ * dt
      const k = Math.exp(-6 * dt)
      unit.knockX *= k
      unit.knockZ *= k
      if (Math.abs(unit.knockX) + Math.abs(unit.knockZ) < 0.05) {
        unit.knockX = 0
        unit.knockZ = 0
      }
    }

    resolveCircle(pos, unit.inst.def.bodyRadius)
    pos.y = floorY

    const fx = faceX - pos.x
    const fz = faceZ - pos.z
    if (fx * fx + fz * fz > 1e-4) {
      const want = Math.atan2(-fx, -fz)
      unit.yaw = approachAngle(unit.yaw, want, (unit.state === 'telegraph' || unit.state === 'attack' ? 9 : 6) * dt)
    }
    unit.inst.holder.rotation.set(0, unit.yaw, 0, 'YXZ')
    return dist
  }

  function updateWasp(unit, dt) {
    const pos = unit.inst.holder.position
    const target = unit.targetKind === 'reactor' ? reactorCenter : playerState.position
    const def = unit.def

    if (unit.state === 'stagger') {
      unit.stateTimer -= dt
      pos.y = Math.max(floorY + 1.2, pos.y - 3 * dt)
      if (unit.stateTimer <= 0) unit.state = 'advance'
    } else if (unit.state === 'advance') {
      // 盘旋：绕目标做 3D 弧线，角速度随半径变化
      unit.orbitAngle += (def.speed / Math.max(3, unit.orbitRadius)) * dt * unit.strafeSign
      const wantX = target.x + Math.cos(unit.orbitAngle) * unit.orbitRadius
      const wantZ = target.z + Math.sin(unit.orbitAngle) * unit.orbitRadius
      const wantY = floorY + unit.altitude + Math.sin(unit.orbitAngle * 2.3) * 0.6
      _vel.set(wantX - pos.x, wantY - pos.y, wantZ - pos.z)
      const k = 1 - Math.exp(-3.2 * dt)
      pos.x += _vel.x * k
      pos.y += _vel.y * k
      pos.z += _vel.z * k

      unit.attackTimer -= dt
      const dist = Math.hypot(target.x - pos.x, target.z - pos.z)
      if (unit.attackTimer <= 0 && dist < unit.orbitRadius + 4) {
        unit.state = 'telegraph'
        unit.stateTimer = def.attack.telegraph
        if (audio && audio.playSpatialSfx) audio.playSpatialSfx('enemy_charge', pos, 0.8)
      }
    } else if (unit.state === 'telegraph') {
      // 蓄力前摇：悬停并把核心光球放大，机身压头对准目标
      unit.stateTimer -= dt
      _toTarget.set(target.x - pos.x, target.y + 1.1 - pos.y, target.z - pos.z)
      const len = _toTarget.length() || 1
      pos.x += (_toTarget.x / len) * def.speed * 0.35 * dt
      pos.z += (_toTarget.z / len) * def.speed * 0.35 * dt
      pos.y += (_toTarget.y / len) * def.speed * 0.35 * dt
      if (unit.stateTimer <= 0) {
        unit.state = 'attack'
        unit.stateTimer = 1.1
        unit.diveT = 0
      }
    } else if (unit.state === 'attack') {
      // 俯冲放电
      unit.stateTimer -= dt
      unit.diveT += dt
      _toTarget.set(target.x - pos.x, target.y + 1.0 - pos.y, target.z - pos.z)
      const len = _toTarget.length() || 1
      const speed = def.speed * 1.5
      pos.x += (_toTarget.x / len) * speed * dt
      pos.y += (_toTarget.y / len) * speed * dt
      pos.z += (_toTarget.z / len) * speed * dt
      if (len <= def.attack.range) {
        // 放电：曳光 + 命中反馈
        _impact.set(target.x, target.y + 1.1, target.z)
        fireTracer(unit, _impact, 0xffd24a)
        damagePlayer(unit, def.attack.damage, 'arc')
        if (audio && audio.playSpatialSfx) audio.playSpatialSfx('arc_zap', pos, 0.9)
        unit.state = 'recover'
        unit.stateTimer = 1.2
        unit.attackTimer = def.attack.cooldown
      } else if (unit.stateTimer <= 0) {
        unit.state = 'recover'
        unit.stateTimer = 0.8
        unit.attackTimer = def.attack.cooldown
      }
    } else if (unit.state === 'recover') {
      // 拉起脱离
      unit.stateTimer -= dt
      pos.y += def.speed * 0.7 * dt
      pos.x += -Math.sin(unit.yaw) * def.speed * 0.5 * dt
      pos.z += -Math.cos(unit.yaw) * def.speed * 0.5 * dt
      if (unit.stateTimer <= 0) unit.state = 'advance'
    }

    pos.y = Math.max(floorY + 1.1, pos.y)
    pos.x = clamp(pos.x, bounds[0] + 1, bounds[2] - 1)
    pos.z = clamp(pos.z, bounds[1] + 1, bounds[3] - 1)

    // 朝向：机动时朝飞行方向，蓄力 / 放电时正对目标
    let faceX
    let faceZ
    if (unit.state === 'telegraph' || unit.state === 'attack') {
      faceX = target.x
      faceZ = target.z
    } else {
      faceX = pos.x + Math.cos(unit.orbitAngle + Math.PI * 0.5 * unit.strafeSign) * 4
      faceZ = pos.z + Math.sin(unit.orbitAngle + Math.PI * 0.5 * unit.strafeSign) * 4
    }
    const fx = faceX - pos.x
    const fz = faceZ - pos.z
    if (fx * fx + fz * fz > 1e-4) {
      const want = Math.atan2(-fx, -fz)
      unit.yaw = approachAngle(unit.yaw, want, 7 * dt)
    }
    // 压坡倾转（banking）：切向速度越大机身越倾
    const lateral = clamp(unit.def.speed / 9, 0.2, 1)
    const wantBank = unit.state === 'advance' ? -0.5 * unit.strafeSign * lateral : 0
    unit.bank += (wantBank - unit.bank) * (1 - Math.exp(-5 * dt))
    const wantPitch = unit.state === 'attack' ? -0.55 : unit.state === 'telegraph' ? -0.25 : 0
    unit.pitch += (wantPitch - unit.pitch) * (1 - Math.exp(-6 * dt))
    unit.inst.holder.rotation.set(unit.pitch, unit.yaw, unit.bank, 'YXZ')
  }

  function updateBoss(unit, dt, distPlayer) {
    const def = unit.def
    const pos = unit.inst.holder.position
    if (unit.invulnTimer > 0) unit.invulnTimer = Math.max(0, unit.invulnTimer - dt)

    // P3 自爆倒计时
    if (unit.phase === 3 && unit.selfDestruct > 0) {
      unit.selfDestruct -= dt
      if (unit.selfDestruct <= 0) {
        unit.selfDestruct = 0
        onBossSelfDestruct?.({ unit })
        kill(unit, { crit: false })
        return
      }
    }

    // 阶段技能
    unit.skillTimer -= dt
    if (unit.skillTimer <= 0 && unit.state !== 'stagger' && unit.invulnTimer <= 0) {
      if (unit.phase === 1) {
        unit.skillTimer = 7
        unit.summonTimer -= 1
        if (audio && audio.playSpatialSfx) audio.playSpatialSfx('boss_sweep', pos, 1.0)
        // 旋转机炮扫射
        for (let i = 0; i < 4; i++) {
          _impact.set(playerState.position.x + (Math.random() - 0.5) * 2.4, playerState.position.y + 1.0, playerState.position.z + (Math.random() - 0.5) * 2.4)
          fireTracer(unit, _impact, 0xff3b30)
        }
        if (Math.random() < hitChance(distPlayer)) damagePlayer(unit, def.attack.damage * 2, 'cannon')
        // 召唤拾荒爬行者
        if (unit.summonTimer <= 0) {
          unit.summonTimer = 3
          for (let i = 0; i < 2; i++) {
            const a = Math.random() * Math.PI * 2
            _tmp.set(pos.x + Math.cos(a) * 4, floorY, pos.z + Math.sin(a) * 4)
            spawn('crawler', _tmp)
          }
        }
      } else if (unit.phase === 2) {
        unit.skillTimer = 6
        // 电弧线圈阵列：落点预警圈 + 范围伤害
        _impact.copy(playerState.position)
        _impact.y = floorY + 0.1
        if (vfx && vfx.onSkill) {
          vfx.onSkill('E', { position: _impact, radius: 6, distanceToPlayer: _impact.distanceTo(playerState.position), chainTargets: null })
        }
        if (audio && audio.playExplosion) audio.playExplosion(_impact, 0.9)
        if (Math.hypot(playerState.position.x - _impact.x, playerState.position.z - _impact.z) < 6) {
          damagePlayer(unit, def.attack.damage * 2.2, 'arc')
        }
      } else {
        unit.skillTimer = 3.4
        // 堆芯过载：连续范围攻击
        _impact.copy(pos)
        _impact.y = floorY + 0.1
        if (vfx && vfx.onSkill) {
          vfx.onSkill('F', { position: _impact, radius: 7.5, distanceToPlayer: _impact.distanceTo(playerState.position), chainTargets: null })
        }
        if (audio && audio.playExplosion) audio.playExplosion(_impact, 1.0)
        if (distPlayer < 7.5) damagePlayer(unit, def.attack.damage * 2.6, 'meltdown')
      }
    }
  }

  function updateUnit(unit, dt) {
    const def = unit.def
    if (def.airborne) {
      updateWasp(unit, dt)
      return
    }

    // 目标选择：偏好反应堆的单位在玩家贴近时转火玩家
    const pos = unit.inst.holder.position
    const distPlayer = Math.hypot(playerState.position.x - pos.x, playerState.position.z - pos.z)
    if (def.preferReactor) {
      const switchRange = def.attack.kind === 'cannon' ? def.attack.range : 7
      unit.targetKind = distPlayer < switchRange ? 'player' : 'reactor'
    } else {
      unit.targetKind = distPlayer <= def.attack.range + 6 ? 'player' : 'reactor'
    }
    // 高差保护：近战单位无法穿过平台隔层攻击上方玩家（甲板高 3.6m），否则会出现隔板咬人
    if (def.attack.kind === 'melee' && Math.abs(playerState.position.y - pos.y) > 1.8) {
      unit.targetKind = 'reactor'
    }

    const goal = unit.targetKind === 'reactor' ? reactorCenter : playerState.position
    const face = unit.targetKind === 'reactor' ? reactorCenter : playerState.position
    const distReactor = Math.hypot(reactorCenter.x - pos.x, reactorCenter.z - pos.z)

    let stopRange = 2.2
    if (def.attack.kind === 'burst') stopRange = unit.targetKind === 'player' ? def.attack.holdRange : reactorAlertRadius
    else if (def.attack.kind === 'cannon') stopRange = unit.targetKind === 'player' ? 10 : reactorAlertRadius - 1
    else if (def.attack.kind === 'boss') stopRange = reactorAlertRadius - 1
    else if (def.attack.kind === 'melee') stopRange = unit.targetKind === 'player' ? 1.4 : reactorAlertRadius - 1.5

    const dist = updateGround(unit, dt, goal.x, goal.z, face.x, face.z, stopRange)

    if (unit.archetype === 'boss') updateBoss(unit, dt, distPlayer)
    if (unit.dead) return

    // 核心光球：蓄力前摇时放大，作为清晰可读的预警
    if (unit.inst.core) {
      const want = unit.state === 'telegraph' ? 2.3 : unit.state === 'attack' ? 1.6 : 1
      const s = unit.inst.core.scale.x + (want - unit.inst.core.scale.x) * (1 - Math.exp(-12 * dt))
      unit.inst.core.scale.setScalar(s)
    }

    if (unit.state === 'stagger') {
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) unit.state = 'advance'
      return
    }

    // 反应堆攻击：进入 9m 警戒圈后按 spec 的 reactorDps / per-hit 结算
    if (unit.targetKind === 'reactor' && distReactor <= reactorAlertRadius) {
      if (def.reactorDps > 0) damageReactor(unit, def.reactorDps * dt)
      if (def.reactorDamagePerHit) {
        unit.reactorHitTimer -= dt
        if (unit.reactorHitTimer <= 0) {
          unit.reactorHitTimer = def.attack.cooldown
          damageReactor(unit, def.reactorDamagePerHit)
          if (vfx && vfx.onImpact) {
            _impact.set(reactorCenter.x, floorY + 1.4, reactorCenter.z)
            _normal.set(0, 1, 0)
            _dir.set(0, 0, 1)
            vfx.onImpact({ position: _impact, normal: _normal, direction: _dir, surface: 'metal', crit: false, armorBreak: true, scale: 1.4, chainTargets: null })
          }
        }
      }
    }

    unit.attackTimer -= dt
    if (unit.state === 'advance') {
      const inRange = unit.targetKind === 'player' ? dist <= def.attack.range : distReactor <= reactorAlertRadius
      if (inRange && unit.attackTimer <= 0) {
        unit.state = 'telegraph'
        unit.stateTimer = def.attack.telegraph
        if (audio && audio.playSpatialSfx) audio.playSpatialSfx('enemy_charge', pos, 0.7)
      }
    } else if (unit.state === 'telegraph') {
      unit.stateTimer -= dt
      if (unit.stateTimer <= 0) {
        unit.state = 'attack'
        unit.stateTimer = 0.9
        unit.burstLeft = def.attack.shots || 1
        unit.burstTimer = 0
      }
    } else if (unit.state === 'attack') {
      unit.stateTimer -= dt
      unit.burstTimer -= dt
      if (unit.burstLeft > 0 && unit.burstTimer <= 0) {
        unit.burstLeft -= 1
        unit.burstTimer = 0.16
        if (unit.targetKind === 'player') {
          _impact.set(playerState.position.x, playerState.position.y + 1.0, playerState.position.z)
          if (def.attack.kind === 'cannon') {
            // 蒸汽炮：落点范围伤害
            // 落点跟随玩家实际所在高度（站在平台上时爆点也在平台上）
            _impact.y = Math.max(floorY + 0.1, playerState.position.y + 0.1)
            if (vfx && vfx.onSkill) {
              vfx.onSkill('E', { position: _impact, radius: def.attack.radius, distanceToPlayer: _impact.distanceTo(playerState.position), chainTargets: null })
            }
            if (audio && audio.playExplosion) audio.playExplosion(_impact, 0.8)
            if (dist <= def.attack.radius) damagePlayer(unit, def.attack.damage, 'steam')
            else if (audio && audio.playSpatialSfx) audio.playSpatialSfx('enemy_mortar', pos, 0.9)
          } else if (def.attack.kind === 'melee') {
            if (dist <= def.attack.range + 0.4) damagePlayer(unit, def.attack.damage, 'bite')
            if (audio && audio.playSpatialSfx) audio.playSpatialSfx('enemy_dive', pos, 0.8)
          } else {
            // 点射：带命中判定与曳光
            if (Math.random() < hitChance(dist)) {
              fireTracer(unit, _impact, 0xff6a3c)
              damagePlayer(unit, def.attack.damage, 'bullet')
            } else {
              _impact.x += (Math.random() - 0.5) * 2.6
              _impact.z += (Math.random() - 0.5) * 2.6
              fireTracer(unit, _impact, 0xff6a3c)
            }
            if (audio && audio.playSpatialSfx) audio.playSpatialSfx('enemy_fire', pos, 0.85)
          }
        } else if (def.attack.kind === 'melee' && distReactor <= reactorAlertRadius) {
          // 近战单位啃咬反应堆基座（已由 reactorDps 结算，这里只放音效）
          if (audio && audio.playSpatialSfx) audio.playSpatialSfx('enemy_dive', pos, 0.6)
        }
      }
      if (unit.stateTimer <= 0 && unit.burstLeft <= 0) {
        unit.state = 'advance'
        unit.attackTimer = def.attack.cooldown
      }
    }
  }

  function update(dt, player = null) {
    timeSec += dt
    if (player) {
      playerState.position.copy(player.position)
      playerState.yaw = player.yaw || 0
      playerState.sprinting = Boolean(player.sprinting)
      playerState.sliding = Boolean(player.sliding)
      playerState.invulnerable = Boolean(player.invulnerable)
    }
    for (let i = units.length - 1; i >= 0; i--) {
      const unit = units[i]
      if (!unit || !unit.active) continue
      if (unit.dead) {
        // 阵亡单位在爆炸反馈结束后归还模型池（波次间复用，零运行时克隆）
        unit.deadTimer -= dt
        if (unit.deadTimer <= 0) releaseUnit(unit)
        continue
      }
      updateUnit(unit, dt)
    }
  }

  /* ------------------------------------------------------------------ 查询 / 生命周期 */
  // 常驻快照对象：HUD 每帧读取，零逐帧分配
  const snapshot = { alive: 0, total: 0, boss: null }
  const bossSnap = {
    name: '',
    title: '',
    hp: 0,
    maxHp: 0,
    armor: 0,
    maxArmor: 0,
    phase: 1,
    totalPhases: 3,
    exposedMs: 0,
    exposedTotalMs: 2000,
    vulnerable: true,
    selfDestructMs: 0
  }
  const PHASE_TITLES = ['I', 'II', 'III']

  function getSnapshot() {
    let alive = 0
    for (let i = 0; i < units.length; i++) if (!units[i].dead) alive++
    snapshot.alive = alive
    snapshot.total = units.length
    const boss = bossUnit && !bossUnit.dead ? bossUnit : null
    if (boss) {
      bossSnap.name = boss.def.name
      bossSnap.title = '// PHASE ' + PHASE_TITLES[boss.phase - 1]
      bossSnap.hp = boss.hp
      bossSnap.maxHp = boss.maxHp
      bossSnap.armor = boss.armor
      bossSnap.maxArmor = boss.maxArmor
      bossSnap.phase = boss.phase
      bossSnap.exposedMs = boss.invulnTimer * 1000
      bossSnap.exposedTotalMs = boss.def.phaseInvuln * 1000
      bossSnap.vulnerable = boss.invulnTimer <= 0
      bossSnap.selfDestructMs = boss.selfDestruct * 1000
      snapshot.boss = bossSnap
    } else {
      snapshot.boss = null
    }
    return snapshot
  }

  function reset() {
    for (let i = units.length - 1; i >= 0; i--) releaseUnit(units[i])
    bossUnit = null
  }

  function setDifficulty({ hp = 1, damage = 1 } = {}) {
    difficulty.hp = hp
    difficulty.damage = damage
  }

  return {
    units,
    spawn,
    update,
    applyDamage,
    applyAreaDamage,
    query,
    reset,
    setDifficulty,
    getSnapshot,
    getAliveCount: () => units.reduce((n, u) => n + (u.dead ? 0 : 1), 0),
    getBoss: () => (bossUnit && !bossUnit.dead ? bossUnit : null),
    dispose: () => reset()
  }
}
