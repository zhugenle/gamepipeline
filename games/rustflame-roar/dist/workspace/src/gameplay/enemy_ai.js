/**
 * Enemy AI · 双轨动画驱动 · 部位破坏反制 (S06 · 锈焰轰鸣)
 *
 * - 自动分轨：含 SkinnedMesh 的有机人形 → skinned_rig.js（SkeletonUtils.clone + AnimationMixer +
 *   骨骼命中盒 + Aim-Offset / Flinch / Spring-Bone + 骨骼挂接可击落装备）；刚体机械 → enemy_rig.js
 *   （part_* 关节 + 射线部位破坏 + 32 槽零 GC 残骸池）。
 * - 朝向铁律：unit.yaw 恒为 -Z 前向语义（atan2(-dx, -dz)），严禁 Object3D.lookAt()；
 *   面向 +Z 的人形 GLB 通过内层模型绕 Y 预旋修正，不污染瞄准叠加。
 * - 行为树：接近 / 侧移 / 预警（telegraph）/ 攻击 / 硬直（stagger）/ 眩晕 / 濒死，逐 archetype 独立配置。
 * - 全部伤害入口统一走 applyDamage()（含盾面承伤、正面格挡、弱点倍率、穿甲与破盾倍率）。
 */

import * as THREE from 'three'
import { ENEMY_CONFIGS } from './game_config.js'
import {
  buildArticulatedRig,
  createDebrisPool,
  createRigState,
  injectHitImpulse,
  resetRigVisual,
  resolveHitPart,
  samplePartRotations,
  updateEnemyArticulation
} from './enemy_rig.js'
import {
  buildSkinnedRig,
  createSkinnedRigState,
  hasSkinnedMesh,
  injectSkinnedHitImpulse,
  resetSkinnedRigVisual,
  sampleSkinnedPose,
  updateSkinnedRig
} from './skinned_rig.js'

const TWO_PI = Math.PI * 2

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

function findNodeByName(root, name) {
  let hit = null
  if (!root || !name) return null
  root.traverse(o => {
    if (!hit && o.name === name) hit = o
  })
  return hit
}

export function createEnemyManager({
  scene = null,
  loader = null,
  getFloorY = () => 0,
  worldColliders = null,
  vfx = null,
  audio = null,
  ballistics = null,
  getPlayerPosition = () => null,
  getPlayerEyeHeight = () => 1.68,
  getPlayerYaw = () => 0,
  difficulty = null,
  onPlayerHit = null,
  onEnemyKilled = null,
  onPartBroken = null,
  onAnimEvent = null,
  onChainExplosion = null
} = {}) {
  const enemies = []
  const templates = {}
  const gearTemplates = {}
  const debris = createDebrisPool({ scene, getFloorY, vfx, audio })
  let ready = false
  let spawnSeq = 0

  const _toPlayer = new THREE.Vector3()
  const _strafe = new THREE.Vector3()
  const _partWorld = new THREE.Vector3()
  const _impulseDir = new THREE.Vector3()
  const _losFrom = new THREE.Vector3()
  const _losTo = new THREE.Vector3()
  const _losDir = new THREE.Vector3()
  const _losHit = new THREE.Vector3()
  const _losRay = new THREE.Ray()
  const _muzzle = new THREE.Vector3()
  const _aimPoint = new THREE.Vector3()
  const _obsBox = new THREE.Box3()

  /* ------------------------------------------------------------------ 资源 */

  async function init() {
    for (const [id, cfg] of Object.entries(ENEMY_CONFIGS)) {
      templates[id] = await loader.instantiateGlb(cfg.asset, { defaultSurface: cfg.rig === 'skinned' ? 'organic' : 'metal' })
    }
    const gearAssets = new Set()
    for (const cfg of Object.values(ENEMY_CONFIGS)) {
      for (const g of cfg.gear || []) gearAssets.add(g.asset)
    }
    for (const asset of gearAssets) {
      gearTemplates[asset] = await loader.instantiateGlb(asset, { defaultSurface: 'metal' })
    }
    ready = true
  }

  /* ------------------------------------------------------------------ 工具 */

  function findUnit(id) {
    for (let i = 0; i < enemies.length; i++) if (enemies[i].id === id) return enemies[i]
    return null
  }

  function resolveCircleObstacles(unit) {
    const list = typeof worldColliders === 'function' ? worldColliders() : worldColliders
    if (!Array.isArray(list) || list.length === 0) return
    const r = Math.max(0.4, Number(unit.radius) || 0.55)
    const uMinY = unit.position.y + 0.15
    const uMaxY = unit.position.y + (unit.height || 1.9)
    for (let i = 0; i < list.length; i++) {
      const box = list[i]
      if (!box) continue
      let b = null
      if (box.isBox3) b = box
      else if (box.isObject3D && box.visible !== false) b = _obsBox.setFromObject(box)
      if (!b || b.isEmpty()) continue
      if (b.max.y <= uMinY || b.min.y >= uMaxY) continue
      const nearX = Math.max(b.min.x, Math.min(unit.position.x, b.max.x))
      const nearZ = Math.max(b.min.z, Math.min(unit.position.z, b.max.z))
      const dx = unit.position.x - nearX
      const dz = unit.position.z - nearZ
      const distSq = dx * dx + dz * dz
      if (distSq >= r * r) continue
      if (distSq > 1e-6) {
        const d = Math.sqrt(distSq)
        const push = r - d
        unit.position.x += (dx / d) * push
        unit.position.z += (dz / d) * push
      } else {
        const penL = Math.abs(unit.position.x - b.min.x)
        const penR = Math.abs(b.max.x - unit.position.x)
        const penN = Math.abs(unit.position.z - b.min.z)
        const penF = Math.abs(b.max.z - unit.position.z)
        const m = Math.min(penL, penR, penN, penF)
        if (m === penL) unit.position.x = b.min.x - r
        else if (m === penR) unit.position.x = b.max.x + r
        else if (m === penN) unit.position.z = b.min.z - r
        else unit.position.z = b.max.z + r
      }
    }
  }

  function hasLineOfSight(from, to) {
    _losDir.subVectors(to, from)
    const dist = _losDir.length()
    if (dist < 0.6) return true
    _losDir.divideScalar(dist)
    _losRay.set(from, _losDir)
    const list = typeof worldColliders === 'function' ? worldColliders() : worldColliders
    if (!Array.isArray(list)) return true
    for (let i = 0; i < list.length; i++) {
      const box = list[i]
      if (!box || !box.isBox3 || box.isEmpty()) continue
      const pt = _losRay.intersectBox(box, _losHit)
      if (pt) {
        const d = pt.distanceTo(from)
        if (d > 0.35 && d < dist - 0.45) return false
      }
    }
    return true
  }

  function separateUnits() {
    for (let i = 0; i < enemies.length; i++) {
      const a = enemies[i]
      if (a.state === 'dead' || a.state === 'dying' || a.flying || a.external) continue
      for (let j = i + 1; j < enemies.length; j++) {
        const b = enemies[j]
        if (b.state === 'dead' || b.state === 'dying' || b.flying || b.external) continue
        if (Math.abs(a.position.y - b.position.y) > 1.5) continue
        const dx = b.position.x - a.position.x
        const dz = b.position.z - a.position.z
        const min = a.radius + b.radius
        const dSq = dx * dx + dz * dz
        if (dSq >= min * min || dSq < 1e-6) continue
        const d = Math.sqrt(dSq)
        const push = (min - d) * 0.5
        a.position.x -= (dx / d) * push
        a.position.z -= (dz / d) * push
        b.position.x += (dx / d) * push
        b.position.z += (dz / d) * push
      }
    }
  }

  /* ------------------------------------------------------------------ 装配 */

  function gearContract(g) {
    return {
      role: g.isShield ? 'shield' : g.effect === 'disable_weapon' ? 'weapon' : g.weakpoint ? 'weakpoint' : 'armor',
      label: g.label || g.part,
      weakpoint: Boolean(g.weakpoint),
      destructible: true,
      hp: g.hp,
      mult: g.headMult || (g.weakpoint ? 1.6 : 1.0),
      onBreak: g.effect || 'detach_only',
      isShield: Boolean(g.isShield),
      staggerSec: g.staggerSec || 0,
      explodeRadiusM: g.explodeRadiusM || 0,
      explodeDamage: g.explodeDamage || 0,
      headMult: g.headMult || 1
    }
  }

  function rigidContract(cfg) {
    const out = {}
    for (const [pname, spec] of Object.entries(cfg.parts || {})) {
      out[pname] = {
        role: spec.role || 'chassis',
        label: spec.label || pname,
        weakpoint: spec.role === 'weakpoint',
        destructible: Number(spec.hp) > 0,
        hp: Number(spec.hp) || 0,
        mult: spec.mult || 1,
        onBreak: spec.onBreak || 'detach_only'
      }
    }
    return out
  }

  function attachGear(unit, cfg, rig, rigState) {
    if (!Array.isArray(cfg.gear) || cfg.gear.length === 0) return
    for (const g of cfg.gear) {
      const tpl = gearTemplates[g.asset]
      if (!tpl) continue
      const socket = findNodeByName(rig.root, g.socket)
      const holder = new THREE.Group()
      holder.name = g.part
      const node = tpl.root.clone(true)
      if (Array.isArray(g.mount?.rotation)) node.rotation.set(g.mount.rotation[0], g.mount.rotation[1], g.mount.rotation[2])
      if (Number.isFinite(g.mount?.scale)) node.scale.setScalar(g.mount.scale)
      if (Array.isArray(g.mount?.offset)) node.position.set(g.mount.offset[0], g.mount.offset[1], g.mount.offset[2])
      holder.add(node)
      const spec = gearContract(g)
      holder.traverse(o => {
        o.userData = { ...(o.userData || {}) }
        o.userData.partName = g.part
        o.userData.partRole = spec.role
        o.userData.weakpoint = spec.weakpoint
        o.userData.destructible = true
        if (o.isMesh) {
          o.castShadow = false
          o.receiveShadow = false
          o.userData.prismShadow = false
          o.userData.prismContact = false
          o.userData.shadowOptOut = true
          o.userData.contactShadowOptOut = true
          o.userData.noLOD = true
          o.userData.surface = 'metal'
        }
      })
      ;(socket || rig.root).add(holder)
      rig.nodes[g.part] = holder
      rig.contract[g.part] = spec
      if (Array.isArray(rig.gearNodes)) rig.gearNodes.push(holder)
      if (Array.isArray(rig.raycastTargets)) rig.raycastTargets.push(holder)
      rigState.parts[g.part] = { name: g.part, hp: spec.hp, maxHp: spec.hp, broken: false, spec }
      if (g.isShield) unit.shieldPartName = g.part
      if (g.effect === 'disable_weapon') unit.weaponPartName = g.part
    }
  }

  function tagUnit(unit) {
    const root = unit.mesh
    if (!root) return
    root.position.copy(unit.position)
    root.traverse(node => {
      node.userData = node.userData || {}
      node.userData.enemyId = unit.id
      node.userData.enemyUnit = unit
      node.userData.dead = false
      if (node.isMesh && node.userData.surface === undefined) {
        node.userData.surface = unit.rig?.isSkinned ? 'organic' : 'metal'
      }
    })
  }

  function spawnEnemy({ archetype, position, id = null, hpMult = 1, yaw = null } = {}) {
    if (!ready) return null
    const cfg = ENEMY_CONFIGS[archetype]
    const tpl = templates[archetype]
    if (!cfg || !tpl) return null

    const maxHp = Math.max(1, Math.round(cfg.hp * hpMult * (difficulty?.enemyHpMult || 1)))
    const useSkinned = cfg.rig === 'skinned' && hasSkinnedMesh(tpl.root)
    let rig = null
    let rigState = null
    if (useSkinned) {
      rig = buildSkinnedRig(tpl.root, {
        archetypeId: archetype,
        isBoss: false,
        animations: tpl.animations || [],
        animEvents: null,
        contractOverride: null
      })
      const model = rig.root.children[0]
      if (model && Math.abs(cfg.yawOffset || 0) > 1e-3) model.rotation.y = cfg.yawOffset
      rigState = createSkinnedRigState(rig, maxHp)
    } else {
      rig = buildArticulatedRig(tpl.root, {
        archetypeId: archetype,
        rigType: 'hover_rotor',
        isBoss: false,
        contractOverride: rigidContract(cfg)
      })
      rigState = createRigState(rig, maxHp)
    }

    const unit = {
      id: id || archetype + '_' + (++spawnSeq),
      archetype,
      config: cfg,
      isBoss: false,
      external: false,
      flying: cfg.rig === 'rigid',
      hp: maxHp,
      maxHp,
      phase: 1,
      state: 'alert',
      stateTimer: 0,
      deadTimer: 0,
      deathDuration: 0.9,
      spawnPos: position.clone(),
      position: position.clone(),
      vx: 0,
      vz: 0,
      yaw: 0,
      radius: cfg.radius,
      height: cfg.height,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      baseSpeed: cfg.speedMps,
      speed: cfg.speedMps,
      speedMult: 1,
      damageTakenMult: 1,
      attackRange: cfg.engageRangeM,
      attackCooldowns: {},
      currentAttack: null,
      stunTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      woundedTimer: 0,
      shieldPartName: null,
      weaponPartName: null,
      mesh: rig.root,
      rig,
      rigState
    }
    if (useSkinned) attachGear(unit, cfg, rig, rigState)
    if (scene && !rig.root.parent) scene.add(rig.root)
    tagUnit(unit)
    if (Number.isFinite(yaw)) unit.yaw = yaw
    enemies.push(unit)
    return unit
  }

  function getArchetypeConfig(id) {
    return ENEMY_CONFIGS[id] || null
  }

  /** 外部单位（Boss）注册进统一列表，共享伤害 / 审计 / 射线目标。 */
  function registerUnit(unit) {
    if (!unit) return null
    unit.external = true
    enemies.push(unit)
    return unit
  }

  function removeUnit(unit) {
    const idx = enemies.indexOf(unit)
    if (idx >= 0) enemies.splice(idx, 1)
    if (unit?.mesh?.parent) unit.mesh.parent.remove(unit.mesh)
  }

  /* ------------------------------------------------------------------ 部位破坏 */

  function triggerPartBreak(unit, partState, hitPoint, hitDir) {
    if (!partState || partState.broken) return
    partState.broken = true
    partState.hp = 0
    const rs = unit.rigState
    const pname = partState.name
    const spec = partState.spec || {}
    rs.brokenCount += 1
    if (!rs.brokenList.includes(pname)) rs.brokenList.push(pname)

    const node = unit.rig?.nodes?.[pname] || null
    if (node && node.visible) {
      node.updateMatrixWorld(true)
      node.getWorldPosition(_partWorld)
      if (hitDir) _impulseDir.copy(hitDir)
      else _impulseDir.set(Math.random() - 0.5, 0.35, Math.random() - 0.5)
      debris.spawnFromNode(node, { impulseDir: _impulseDir, speed: 5.8, upward: 4.2, spin: 8.5 })
      node.visible = false
    } else if (hitPoint) {
      _partWorld.copy(hitPoint)
    } else {
      _partWorld.copy(unit.position)
    }

    const eff = spec.onBreak || 'detach_only'
    if (eff === 'disable_weapon') {
      rs.weaponDisabled = true
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, 0.85)
    } else if (eff === 'shatter_shield') {
      rs.shieldDetached = true
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, spec.staggerSec || 2.6)
    } else if (eff === 'cripple_rotor') {
      rs.thrustersLost = (rs.thrustersLost || 0) + 1
      unit.speedMult = Math.max(0.4, unit.speedMult * 0.6)
      unit.damageTakenMult = Math.min(2.0, unit.damageTakenMult * 1.35)
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, 0.7)
      if (rs.thrustersLost >= 2) startCrash(unit)
    } else if (eff === 'explode_core') {
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, 1.4)
      vfx?.onSkillShockwave?.({
        position: _partWorld,
        radius: spec.explodeRadiusM || 3.5,
        distanceToPlayer: 8,
        floorY: getFloorY(_partWorld.x, _partWorld.z)
      })
      audio?.playExplosion?.(_partWorld, 0.85)
      onChainExplosion?.({
        position: _partWorld.clone(),
        radius: spec.explodeRadiusM || 3.5,
        damage: spec.explodeDamage || 60,
        sourceUnit: unit
      })
    } else {
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, 0.6)
    }

    vfx?.onPartBreak?.({
      position: _partWorld,
      normal: _impulseDir,
      surface: unit.rig?.isSkinned ? 'organic' : 'metal',
      isBoss: unit.isBoss,
      partName: pname
    })
    onPartBroken?.({
      unit,
      partName: pname,
      label: spec.label || pname,
      role: spec.role,
      effect: eff,
      position: _partWorld.clone()
    })
  }

  function startCrash(unit) {
    if (unit.state === 'dying' || unit.state === 'dead') return
    unit.state = 'dying'
    unit.deadTimer = unit.deathDuration = 1.4
    unit.crashing = true
    unit.hp = 0
    onEnemyKilled?.({ unit, position: unit.position.clone(), weaponId: 'rotor_crash', crash: true })
  }

  /* ------------------------------------------------------------------ 伤害 */

  function applyDamage(enemyId, damage, {
    crit = false,
    object = null,
    point = null,
    direction = null,
    partName = null,
    shieldDamageMult = 1,
    armorPierce = false,
    weaponId = '',
    stunSec = 0
  } = {}) {
    const unit = findUnit(enemyId)
    if (!unit || unit.state === 'dead' || unit.state === 'dying') return null
    if (unit.external && typeof unit.externalApplyDamage === 'function') {
      return unit.externalApplyDamage(damage, { crit, object, point, direction, partName, shieldDamageMult, armorPierce, weaponId, stunSec })
    }

    const hitPart = partName
      ? { partName, spec: unit.rig?.contract?.[partName] || null }
      : object && unit.rig
        ? resolveHitPart(object, unit.rig.contract)
        : null
    const pname = hitPart?.partName || null
    const spec = hitPart?.spec || null
    const effectiveCrit = Boolean(crit || spec?.weakpoint)

    const shieldName = unit.shieldPartName
    const shieldState = shieldName ? unit.rigState?.parts?.[shieldName] : null
    const shieldIntact = Boolean(shieldState && !shieldState.broken)

    let dmg = damage * unit.damageTakenMult
    let blocked = false
    if (pname && pname === shieldName && shieldIntact) {
      blocked = true
      dmg *= 0.08
      shieldState.hp = Math.max(0, shieldState.hp - damage * shieldDamageMult)
      if (shieldState.hp <= 0) triggerPartBreak(unit, shieldState, point, direction)
    } else {
      if (shieldIntact && !armorPierce && direction) {
        const fx = -Math.sin(unit.yaw)
        const fz = -Math.cos(unit.yaw)
        const facing = -(direction.x * fx + direction.z * fz)
        if (facing > 0.25) {
          blocked = true
          dmg *= 1 - (unit.config.frontBlockRatio || 0)
        }
      }
      if (spec?.mult && !crit) dmg *= spec.mult
      const ps = pname ? unit.rigState?.parts?.[pname] : null
      if (ps && !ps.broken) {
        ps.hp = Math.max(0, ps.hp - damage * (spec?.isShield ? shieldDamageMult : 1))
        if (ps.hp <= 0) triggerPartBreak(unit, ps, point, direction)
      }
    }

    if (unit.rig?.isSkinned) injectSkinnedHitImpulse(unit, point, pname, effectiveCrit ? 1.25 : 0.85)
    else injectHitImpulse(unit, point, pname, effectiveCrit ? 1.25 : 0.85)

    if (stunSec > 0) {
      unit.stunTimer = Math.max(unit.stunTimer, stunSec)
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, stunSec)
    }

    const dealt = Math.max(0, Math.round(dmg))
    unit.hp = Math.max(0, unit.hp - dealt)
    let killed = false
    if (unit.hp <= 0) {
      killed = true
      if (unit.mesh) unit.mesh.userData.dead = true
      vfx?.onEnemyDeath?.({
        position: point || unit.position,
        surface: unit.rig?.isSkinned ? 'organic' : 'metal',
        isBoss: false
      })
      unit.state = 'dying'
      unit.deadTimer = unit.deathDuration
      onEnemyKilled?.({ unit, position: (point || unit.position).clone(), weaponId, crit: effectiveCrit })
    } else if (effectiveCrit && unit.state !== 'stagger' && !unit.flying) {
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, 0.45)
    }

    return { unit, crit: effectiveCrit, partHit: pname, partBroken: pname && unit.rigState?.parts?.[pname]?.broken ? pname : null, dealt, blocked, killed }
  }

  function damagePart(enemyId, partName, damage = 999) {
    const unit = findUnit(enemyId)
    if (!unit || unit.state === 'dead' || unit.state === 'dying') return null
    if (unit.external && typeof unit.externalDamagePart === 'function') return unit.externalDamagePart(partName, damage)
    const node = unit.rig?.nodes?.[partName] || null
    if (node) {
      node.updateMatrixWorld(true)
      node.getWorldPosition(_partWorld)
    } else {
      _partWorld.copy(unit.position)
    }
    return applyDamage(enemyId, damage, { partName, point: _partWorld.clone() })
  }

  function stunUnit(enemyId, sec) {
    const unit = findUnit(enemyId)
    if (!unit || unit.state === 'dead' || unit.state === 'dying') return false
    unit.stunTimer = Math.max(unit.stunTimer, sec)
    unit.state = 'stagger'
    unit.stateTimer = Math.max(unit.stateTimer, sec)
    return true
  }

  function igniteUnit(enemyId, dps, sec) {
    const unit = findUnit(enemyId)
    if (!unit || unit.state === 'dead' || unit.state === 'dying') return false
    unit.burnDps = Math.max(unit.burnDps, dps)
    unit.burnTimer = Math.max(unit.burnTimer, sec)
    return true
  }

  /* ------------------------------------------------------------------ 行为 */

  function pickAttack(unit, dist) {
    const cfg = unit.config
    const ready = a => (unit.attackCooldowns[a.id] || 0) <= 0
    const weaponOk = !unit.rigState?.weaponDisabled
    if (cfg.id === 'enemy_welder_raider') {
      if (weaponOk && dist <= 5 && ready(cfg.attacks[0])) return cfg.attacks[0]
      if (weaponOk && dist <= 14 && dist > 4 && ready(cfg.attacks[1])) return cfg.attacks[1]
      return null
    }
    if (cfg.id === 'enemy_chrome_brute') {
      if (dist <= 3.2 && ready(cfg.attacks[0])) return cfg.attacks[0]
      if (unit.rigState?.shieldDetached && dist <= 12 && ready(cfg.attacks[1])) return cfg.attacks[1]
      return null
    }
    if (cfg.id === 'enemy_scrap_rotorcraft') {
      if (weaponOk && dist <= 16 && ready(cfg.attacks[0])) return cfg.attacks[0]
      return null
    }
    return null
  }

  function beginTelegraph(unit, attack) {
    unit.state = 'telegraph'
    unit.stateTimer = attack.telegraphSec
    unit.currentAttack = attack
    audio?.playSpatialSfx?.(attack.warnSfx, unit.position, 0.8)
    if (attack.radiusM) {
      const p = getPlayerPosition()
      if (p) {
        vfx?.spawnTelegraph?.({
          position: _aimPoint.copy(p),
          radius: attack.radiusM,
          duration: attack.telegraphSec,
          colorHex: 0xff7a2a,
          colorBHex: 0xff2a1a,
          floorY: getFloorY(p.x, p.z),
          hdr: 2.4
        })
      }
    }
  }

  function resolveAttack(unit, attack, playerPos) {
    const cfg = unit.config
    const dmgMult = difficulty?.enemyDamageMult || 1
    _toPlayer.subVectors(playerPos, unit.position)
    const flat = Math.hypot(_toPlayer.x, _toPlayer.z)
    const dist = _toPlayer.length()
    _losFrom.set(unit.position.x, unit.position.y + (unit.flying ? 0 : (unit.height || 1.8) * 0.78), unit.position.z)
    _losTo.set(playerPos.x, playerPos.y + (typeof getPlayerEyeHeight === 'function' ? getPlayerEyeHeight() : 1.68), playerPos.z)

    const worldBearing = Math.atan2(unit.position.x - playerPos.x, -(unit.position.z - playerPos.z))
    const relAngle = wrapAngle(worldBearing + (typeof getPlayerYaw === 'function' ? getPlayerYaw() : 0))

    if (attack.id === 'bomb_drop') {
      const socket = findNodeByName(unit.mesh, 'socket_bomb_drop')
      if (socket) socket.getWorldPosition(_muzzle)
      else _muzzle.copy(unit.position)
      ballistics?.spawnBomb?.({
        origin: _muzzle.clone(),
        target: new THREE.Vector3(playerPos.x, playerPos.y, playerPos.z),
        damage: Math.round(attack.damage * dmgMult),
        radiusM: attack.radiusM,
        fallSec: attack.telegraphSec
      })
      audio?.playSpatialSfx?.(attack.fireSfx, unit.position, 0.8)
      return
    }

    const los = hasLineOfSight(_losFrom, _losTo)
    if (attack.id === 'torch_flare') {
      audio?.playSpatialSfx?.(attack.fireSfx, unit.position, 0.85)
      const facing = Math.cos(wrapAngle(Math.atan2(-_toPlayer.x, -_toPlayer.z) - unit.yaw))
      if (los && flat <= attack.rangeM && facing > 0.45) {
        onPlayerHit?.({ unit, attack, damage: Math.round(attack.damage * dmgMult), angleRad: relAngle, position: unit.position.clone(), burn: true })
      }
      return
    }
    if (attack.id === 'shield_slam') {
      audio?.playSpatialSfx?.(attack.fireSfx, unit.position, 0.9)
      if (los && flat <= attack.rangeM && Math.abs(playerPos.y - unit.position.y) < 1.8) {
        onPlayerHit?.({ unit, attack, damage: Math.round(attack.damage * dmgMult), angleRad: relAngle, position: unit.position.clone(), knockbackM: attack.knockbackM || 0 })
      }
      return
    }
    if (attack.id === 'arc_poke' || attack.id === 'scrap_shotgun') {
      audio?.playSpatialSfx?.(attack.fireSfx, unit.position, 0.85)
      ballistics?.spawnTracer?.(_losFrom.clone(), _losTo.clone(), attack.id === 'arc_poke' ? 0x6fd6ff : 0xffb347, 0.1)
      vfx?.onImpact?.({ position: _losTo, normal: UP_VEC, surface: 'metal', crit: false, floorY: getFloorY(_losTo.x, _losTo.z) })
      if (los && dist <= attack.rangeM + 1.5) {
        onPlayerHit?.({ unit, attack, damage: Math.round(attack.damage * dmgMult), angleRad: relAngle, position: unit.position.clone() })
      }
      return
    }
    void cfg
  }

  const UP_VEC = new THREE.Vector3(0, 1, 0)

  function updateGroundUnit(unit, dt, playerPos, dist, flat) {
    const cfg = unit.config
    const effSpeed = unit.speed * unit.speedMult
    unit.vx = 0
    unit.vz = 0
    _toPlayer.subVectors(playerPos, unit.position)
    _toPlayer.y = 0
    if (flat > 0.05) _toPlayer.divideScalar(flat)

    if (unit.state === 'telegraph' || unit.state === 'attack') {
      unit.vx = 0
      unit.vz = 0
      if (unit.stateTimer <= 0) {
        if (unit.state === 'telegraph') {
          unit.state = 'attack'
          unit.stateTimer = 0.55
          resolveAttack(unit, unit.currentAttack, playerPos)
          unit.attackCooldowns[unit.currentAttack.id] = unit.currentAttack.cooldownSec
          if (unit.rigState) unit.rigState.weaponRecoil = 1
        } else {
          unit.state = 'alert'
          unit.currentAttack = null
          unit.strafeSign *= -1
        }
      }
      return
    }

    if (unit.state === 'stagger') {
      if (unit.stateTimer <= 0 && unit.stunTimer <= 0) unit.state = 'alert'
      return
    }

    const attack = pickAttack(unit, flat)
    if (attack) {
      beginTelegraph(unit, attack)
      return
    }

    const wantRange = cfg.id === 'enemy_chrome_brute' ? 2.4 : 4.2
    if (flat > wantRange + 0.6) {
      unit.vx = _toPlayer.x * effSpeed
      unit.vz = _toPlayer.z * effSpeed
    } else if (flat < wantRange - 1.2) {
      unit.vx = -_toPlayer.x * effSpeed * 0.6
      unit.vz = -_toPlayer.z * effSpeed * 0.6
    } else {
      _strafe.set(-_toPlayer.z * unit.strafeSign, 0, _toPlayer.x * unit.strafeSign)
      unit.vx = _strafe.x * effSpeed * 0.55
      unit.vz = _strafe.z * effSpeed * 0.55
    }
    unit.position.x += unit.vx * dt
    unit.position.z += unit.vz * dt
    unit.position.y = getFloorY(unit.position.x, unit.position.z)
    resolveCircleObstacles(unit)
    void dist
  }

  function updateFlyingUnit(unit, dt, playerPos, flat) {
    const cfg = unit.config
    const effSpeed = unit.speed * unit.speedMult
    unit.vx = 0
    unit.vz = 0
    _toPlayer.subVectors(playerPos, unit.position)
    _toPlayer.y = 0
    if (flat > 0.05) _toPlayer.divideScalar(flat)

    if (unit.state === 'telegraph' || unit.state === 'attack') {
      if (unit.stateTimer <= 0) {
        if (unit.state === 'telegraph') {
          unit.state = 'attack'
          unit.stateTimer = 0.45
          resolveAttack(unit, unit.currentAttack, playerPos)
          unit.attackCooldowns[unit.currentAttack.id] = unit.currentAttack.cooldownSec
        } else {
          unit.state = 'alert'
          unit.currentAttack = null
        }
      }
      return
    }
    if (unit.state === 'stagger') {
      if (unit.stateTimer <= 0 && unit.stunTimer <= 0) unit.state = 'alert'
      return
    }

    const attack = pickAttack(unit, flat)
    if (attack) {
      beginTelegraph(unit, attack)
      return
    }

    const orbit = 9.5
    _strafe.set(-_toPlayer.z * unit.strafeSign, 0, _toPlayer.x * unit.strafeSign)
    const radial = flat > orbit + 2 ? 1 : flat < orbit - 2 ? -0.8 : 0
    unit.vx = (_toPlayer.x * radial + _strafe.x * 0.75) * effSpeed
    unit.vz = (_toPlayer.z * radial + _strafe.z * 0.75) * effSpeed
    unit.position.x += unit.vx * dt
    unit.position.z += unit.vz * dt
    const ground = getFloorY(unit.position.x, unit.position.z)
    const hover = ground + (cfg.hoverMinM + cfg.hoverMaxM) * 0.5 + Math.sin(performance.now() * 0.0016 + unit.spawnPos.x) * 0.6
    unit.position.y += (hover - unit.position.y) * Math.min(1, dt * 2.2)
    unit.position.x = Math.max(-31, Math.min(31, unit.position.x))
    unit.position.z = Math.max(-31, Math.min(31, unit.position.z))
  }

  function updateUnit(unit, dt, playerPos) {
    if (unit.state === 'dead') return
    if (unit.state === 'dying') {
      unit.deadTimer -= dt
      if (unit.crashing) {
        unit.position.y = Math.max(getFloorY(unit.position.x, unit.position.z), unit.position.y - dt * 6.5)
        unit.position.x += Math.sin(unit.yaw) * dt * 3
        unit.position.z += Math.cos(unit.yaw) * dt * 3
        if (unit.deadTimer <= 0.25 && !unit.crashDone) {
          unit.crashDone = true
          vfx?.onSkillShockwave?.({
            position: unit.position,
            radius: unit.config.crashRadiusM || 4,
            distanceToPlayer: 8,
            floorY: getFloorY(unit.position.x, unit.position.z)
          })
          audio?.playExplosion?.(unit.position, 0.9)
          onChainExplosion?.({
            position: unit.position.clone(),
            radius: unit.config.crashRadiusM || 4,
            damage: unit.config.crashDamage || 70,
            sourceUnit: unit
          })
        }
      }
      if (unit.rig?.isSkinned) updateSkinnedRig(unit, dt, { playerPosition: playerPos, onAnimEvent })
      else updateEnemyArticulation(unit, dt, { debris, vfx, audio })
      if (unit.deadTimer <= 0) {
        unit.state = 'dead'
        if (unit.mesh) unit.mesh.visible = false
      }
      return
    }

    unit.stateTimer = Math.max(0, unit.stateTimer - dt)
    unit.stunTimer = Math.max(0, unit.stunTimer - dt)
    for (const key in unit.attackCooldowns) unit.attackCooldowns[key] = Math.max(0, unit.attackCooldowns[key] - dt)

    if (unit.burnTimer > 0) {
      unit.burnTimer -= dt
      const burn = Math.round(unit.burnDps * dt)
      if (burn > 0) {
        unit.hp = Math.max(0, unit.hp - burn)
        if (unit.hp <= 0) {
          applyDamage(unit.id, 1, { point: unit.position, weaponId: 'burn' })
          return
        }
      }
      if (unit.burnTimer <= 0) unit.burnDps = 0
    }

    _toPlayer.subVectors(playerPos, unit.position)
    const flat = Math.hypot(_toPlayer.x, _toPlayer.z)
    const dist = _toPlayer.length()

    if (flat > 0.05 && unit.state !== 'stagger') {
      const want = Math.atan2(-_toPlayer.x, -_toPlayer.z)
      unit.yaw += wrapAngle(want - unit.yaw) * Math.min(1, (unit.flying ? 5 : 7) * dt)
    }

    if (unit.flying) updateFlyingUnit(unit, dt, playerPos, flat)
    else updateGroundUnit(unit, dt, playerPos, dist, flat)

    if (unit.hp < unit.maxHp * 0.5 || (unit.rigState?.brokenCount || 0) > 0) {
      unit.woundedTimer -= dt
      if (unit.woundedTimer <= 0) {
        unit.woundedTimer = 0.35
        vfx?.onEnemyWounded?.({
          position: unit.position,
          surface: unit.rig?.isSkinned ? 'organic' : 'metal',
          isBoss: false,
          hpRatio: unit.hp / Math.max(1, unit.maxHp)
        })
      }
    }

    if (unit.rig?.isSkinned) updateSkinnedRig(unit, dt, { playerPosition: playerPos, onAnimEvent })
    else updateEnemyArticulation(unit, dt, { debris, vfx, audio })
  }

  function update(dt, playerPosition) {
    debris.update(dt)
    const playerPos = playerPosition || getPlayerPosition()
    if (!playerPos) return
    for (let i = 0; i < enemies.length; i++) {
      const unit = enemies[i]
      if (unit.external) continue
      updateUnit(unit, dt, playerPos)
    }
    separateUnits()
  }

  /* ------------------------------------------------------------------ QA / 生命周期 */

  function killAll() {
    debris.reset()
    for (const unit of enemies) {
      if (unit.external && typeof unit.externalForceKill === 'function') {
        unit.externalForceKill()
        continue
      }
      unit.hp = 0
      unit.state = 'dead'
      if (unit.mesh) {
        unit.mesh.visible = false
        unit.mesh.userData.dead = true
      }
    }
  }

  function clear() {
    debris.reset()
    for (const unit of enemies) {
      if (unit.external) continue
      if (unit.mesh?.parent) unit.mesh.parent.remove(unit.mesh)
    }
    for (let i = enemies.length - 1; i >= 0; i--) if (!enemies[i].external) enemies.splice(i, 1)
  }

  function listEnemies() {
    return enemies.map(u => ({
      id: u.id,
      archetype: u.archetype,
      rigKind: u.rig?.isSkinned ? 'skinned' : u.rig ? 'rigid_parts' : 'static',
      isBoss: Boolean(u.isBoss),
      state: u.state,
      hp: u.hp,
      maxHp: u.maxHp,
      dead: u.state === 'dead' || (u.isBoss && u.hp <= 0),
      pos: [u.position.x, u.position.y, u.position.z],
      position: [u.position.x, u.position.y, u.position.z],
      yaw: u.yaw,
      partCount: u.rig ? Object.keys(u.rig.nodes || {}).length : 0,
      boneCount: u.rig?.isSkinned && Array.isArray(u.rig.bones) ? u.rig.bones.length : 0,
      activeClip: u.rigState?.activeClip || null,
      brokenParts: u.rigState ? [...(u.rigState.brokenList || [])] : [],
      parts: u.rig ? (u.rig.isSkinned ? sampleSkinnedPose(u.rig, u.rigState) : samplePartRotations(u.rig)) : {}
    }))
  }

  function getRaycastTargets() {
    const out = []
    for (const u of enemies) {
      if (u.state === 'dead' || u.state === 'dying' || !u.mesh || !u.mesh.visible) continue
      if (u.rig?.isSkinned && Array.isArray(u.rig.raycastTargets) && u.rig.raycastTargets.length > 0) {
        for (const t of u.rig.raycastTargets) if (t.visible) out.push(t)
      } else {
        out.push(u.mesh)
      }
    }
    return out
  }

  function getSeekTargets() {
    const out = []
    for (const u of enemies) {
      if (u.state === 'dead' || u.state === 'dying' || u.hp <= 0) continue
      out.push({ id: u.id, position: u.aimPoint || u.position, isBoss: Boolean(u.isBoss) })
    }
    return out
  }

  function resetVisuals() {
    for (const unit of enemies) {
      if (unit.external) continue
      if (unit.rig && unit.rigState) {
        if (unit.rig.isSkinned) resetSkinnedRigVisual(unit.rig, unit.rigState, unit.maxHp)
        else resetRigVisual(unit.rig, unit.rigState, unit.maxHp)
      }
    }
  }

  void TWO_PI

  return {
    enemies,
    debris,
    init,
    isReady: () => ready,
    spawnEnemy,
    getArchetypeConfig,
    registerUnit,
    removeUnit,
    findUnit,
    applyDamage,
    damagePart,
    stunUnit,
    igniteUnit,
    getRaycastTargets,
    getSeekTargets,
    listEnemies,
    killAll,
    clear,
    resetVisuals,
    update,
    getAliveCount: () => enemies.filter(e => e.state !== 'dead' && e.hp > 0).length,
    getDebrisActiveCount: () => debris.getActiveCount()
  }
}
