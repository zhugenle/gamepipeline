/**
 * S08 武器库与技能状态机（MK-7 BALLAST / LP-9 / MELT-CUT）
 *
 * 数值来自 design/game_spec.json#weapons：
 *   - MK-7：36+216 / 660rpm / 24 伤害 / 弱点 ×2 / 换弹 2.1s；每第 12 发「过热铆钉」×1.8 且击穿哨兵正面护盾；
 *     连续 3 次弱点命中触发 0.6s 熔断硬直；热量满仓强制泄压
 *   - LP-9：6+36 / 90rpm / 145 伤害 / 弱点 ×2.5 / 蓄力 0.35s / 对护盾 ×2 / 全程穿雾引导激光
 *   - MELT-CUT：120 伤害 / 挥砍 0.42s / CD 0.75s / 关节命中瘫痪 0.8s / 处决 HP<25% 的焊蜂与猎犬 /
 *     挥砍后 1.5s 内主武器换弹 +30%
 *
 * 渲染与反馈：
 *   - 枪口 / 抛壳 / 刀身节点全部取自 S06 viewmodel rig（harness.weapons[i]），特效与真实枪口对齐
 *   - 命中只调 vfx.onWeaponFire（其内部按弹道飞行时间排队触发命中特效），不再重复调 onImpact
 *   - 命中判定：相机射线打 level.shootableMeshes + 运行时敌人根节点；弱点用「命中点 vs 弱点球」判定
 */

import * as THREE from 'three'
import { WEAPON_DEFS, SKILL_DEFS } from './game_config.js'

const HIT_CONFIRM_SEC = 0.16
const HIT_CRIT_SEC = 0.22
const MAX_SPREAD_RAD = 0.03
const HEAT_COOL_PER_SEC = 0.14
const COOLANT_REGEN_PER_SEC = 0.045

function findEnemyId(obj) {
  let cur = obj
  while (cur) {
    if (cur.userData && cur.userData.enemyId) return cur.userData.enemyId
    cur = cur.parent
  }
  return null
}

function findSurface(obj) {
  let cur = obj
  while (cur) {
    const mat = cur.material
    if (mat && !Array.isArray(mat) && mat.userData && mat.userData.surface) return mat.userData.surface
    cur = cur.parent
  }
  return 'metal'
}

export function createWeaponSystem({ camera, vfx, screenFx, audio, harness, targets, enemyManager, hooks = {} }) {
  const arsenal = WEAPON_DEFS.map(def => ({ def, ammo: def.magSize, reserve: def.reserve }))
  const skills = {}
  for (const def of SKILL_DEFS) skills[def.id] = { def, remaining: 0, total: def.cooldown }

  let activeIndex = 0
  let fireCooldown = 0
  let switchTimer = 0
  let reloadTimer = 0
  let reloadTotal = 1
  let charging = false
  let chargeTimer = 0
  let ventTimer = 0
  let heat = 0
  let coolant = 0.64
  let shotCount = 0
  let fuseCount = 0
  let guardTimer = 0
  let fastReloadTimer = 0
  let reloadBoostTimer = 0
  let hitConfirmTimer = 0
  let hitCritTimer = 0
  let fireHeld = false
  let firePressed = false
  let adsFlag = false
  let guideLaserOn = false
  let aimDistance = 45

  const raycaster = new THREE.Raycaster()
  const hits = []
  const dir = new THREE.Vector3()
  const right = new THREE.Vector3()
  const up = new THREE.Vector3()
  const worldUp = new THREE.Vector3(0, 1, 0)
  const muzzleWorld = new THREE.Vector3()
  const ejectWorld = new THREE.Vector3()
  const endPoint = new THREE.Vector3()
  const worldNormal = new THREE.Vector3()
  const normalMat = new THREE.Matrix3()
  const toTarget = new THREE.Vector3()
  const aimPoint = new THREE.Vector3()
  const skillPos = new THREE.Vector3()
  const bladeBase = new THREE.Vector3()
  const bladeTip = new THREE.Vector3()
  const meleePoint = new THREE.Vector3()
  const meleeNormal = new THREE.Vector3()
  const meleeDir = new THREE.Vector3()
  const zoneOut = { crit: false, mult: 1 }

  const snapshot = {
    weaponId: '',
    weaponName: '',
    ammo: 0,
    magSize: 1,
    reserve: 0,
    reloading: false,
    reloadProgress: 0,
    ads: false,
    spread: 0.3,
    hitConfirm: false,
    hitCrit: false,
    heat: 0,
    coolant: 0.64,
    venting: false,
    guardActive: false,
    skills
  }

  function slot() {
    return arsenal[activeIndex]
  }

  function playAudio(key, opts) {
    if (!audio || !key) return
    if (opts) audio.play(key, opts)
    else audio.play(key)
  }

  function rigWeapon() {
    return harness && harness.weapons ? harness.weapons[activeIndex] : null
  }

  function computeMuzzle() {
    const rw = rigWeapon()
    if (rw && rw.muzzleNode) rw.muzzleNode.getWorldPosition(muzzleWorld)
    else {
      camera.getWorldDirection(dir)
      muzzleWorld.copy(camera.position).addScaledVector(dir, 0.55)
    }
    return muzzleWorld
  }

  function setWeapon(index) {
    if (!Number.isInteger(index) || index < 0 || index >= arsenal.length) return false
    if (index === activeIndex) return true
    activeIndex = index
    const def = slot().def
    switchTimer = def.switchSec || 0.2
    fireCooldown = 0
    reloadTimer = 0
    charging = false
    fuseCount = 0
    if (harness && harness.setWeapon) harness.setWeapon(index)
    playAudio('weapon_switch')
    if (hooks.onWeaponSwitch) hooks.onWeaponSwitch(index, def)
    return true
  }

  function startReload() {
    const s = slot()
    const def = s.def
    if (def.kind !== 'firearm' || reloadTimer > 0 || ventTimer > 0) return false
    if (s.ammo >= def.magSize || s.reserve <= 0) return false
    let speed = 1
    if (reloadBoostTimer > 0) speed *= def.id === 'weapon_primary' ? arsenal[0].def.reloadBoostMult : 1
    if (fastReloadTimer > 0) speed *= 1.5
    reloadTotal = def.reloadSec / speed
    reloadTimer = reloadTotal
    charging = false
    playAudio(def.id === 'weapon_primary' ? 'reload_primary' : 'reload_secondary')
    return true
  }

  function resolveHit(def) {
    hits.length = 0
    raycaster.set(camera.position, dir)
    raycaster.far = def.rangeM
    raycaster.intersectObjects(targets, true, hits)
    const hit = hits.length > 0 ? hits[0] : null
    if (hit) {
      endPoint.copy(hit.point)
      if (hit.face && hit.object && hit.object.matrixWorld) {
        normalMat.getNormalMatrix(hit.object.matrixWorld)
        worldNormal.copy(hit.face.normal).applyMatrix3(normalMat).normalize()
        if (worldNormal.dot(dir) > 0) worldNormal.negate()
      } else {
        worldNormal.copy(dir).negate()
      }
    } else {
      endPoint.copy(camera.position).addScaledVector(dir, def.rangeM)
      worldNormal.copy(dir).negate()
    }
    aimDistance = Math.max(2, endPoint.distanceTo(camera.position))
    return hit
  }

  function fire(ctx) {
    const s = slot()
    const def = s.def
    if (def.kind !== 'firearm') return false
    if (s.ammo <= 0) {
      playAudio('weapon_empty')
      startReload()
      return false
    }

    computeMuzzle()
    const rw = rigWeapon()
    if (rw && rw.ejectNode) rw.ejectNode.getWorldPosition(ejectWorld)
    else ejectWorld.copy(muzzleWorld)

    camera.getWorldDirection(dir)
    const spread = snapshot.spread
    const ang = spread * MAX_SPREAD_RAD
    if (ang > 0.0005) {
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * ang
      right.crossVectors(dir, worldUp)
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
      right.normalize()
      up.crossVectors(right, dir).normalize()
      dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize()
    }

    const hit = resolveHit(def)
    toTarget.subVectors(endPoint, muzzleWorld)
    if (toTarget.dot(dir) < 0.35) {
      endPoint.copy(muzzleWorld).addScaledVector(dir, Math.max(0.65, 2.0))
    }

    s.ammo -= 1
    shotCount += 1
    fireCooldown = 60 / def.rpm

    const rivet = def.overheatEvery ? shotCount % def.overheatEvery === 0 : false
    let enemyId = null
    let crit = false
    let surface = 'metal'
    let shieldCenter = null
    let chainTo = null
    let decal = false

    if (hit) {
      enemyId = findEnemyId(hit.object)
      if (enemyId) {
        const unit = enemyManager ? enemyManager.getUnit(enemyId) : null
        if (unit) {
          enemyManager.resolveZone(unit, endPoint, zoneOut)
          crit = zoneOut.crit || rivet
          surface = unit.def.id === 'enemy_sentinel_shield' && !zoneOut.crit ? 'shield' : 'metal'
          let damage = def.damage * (zoneOut.crit ? def.weakMult : 1) * (rivet ? def.overheatMult : 1)
          const result = enemyManager.applyDamage(unit.id, {
            damage,
            crit,
            point: endPoint,
            normal: worldNormal,
            dir,
            weaponId: def.id,
            pierceShield: rivet,
            shieldMult: def.shieldMult || 1
          })
          if (result) {
            if (result.shieldBroken) playAudio('armor_break')
            if (result.killed) playAudio('kill_confirm')
            if (result.shieldHit && unit.shieldCenter) shieldCenter = unit.shieldCenter
            if (hooks.onHitEnemy) hooks.onHitEnemy(unit, result, def)
          }
          if (zoneOut.crit && def.fuseHits) {
            fuseCount += 1
            if (fuseCount >= def.fuseHits) {
              fuseCount = 0
              enemyManager.applyStagger(unit, def.fuseStaggerSec)
            }
          } else {
            fuseCount = 0
          }
          if (def.id === 'weapon_secondary') enemyManager.interruptThrusters(unit)
          chainTo = enemyManager.findChainTarget(unit, 8, chainTo)
        }
      } else {
        surface = findSurface(hit.object)
        decal = true
      }
    }

    vfx.onWeaponFire({
      weaponId: def.id,
      muzzlePos: muzzleWorld,
      muzzleQuat: camera.quaternion,
      targetPos: endPoint,
      targetNormal: worldNormal,
      recoil: def.recoil,
      surface,
      crit,
      chainTo,
      shieldCenter,
      decal,
      ejectPos: ejectWorld,
      floorY: ctx ? ctx.supportY : null
    })
    if (audio) audio.playWeaponFire(def.id, { position: muzzleWorld })

    if (enemyId) {
      hitConfirmTimer = HIT_CONFIRM_SEC
      hitCritTimer = crit ? HIT_CRIT_SEC : 0
      playAudio(crit ? 'headshot_crit' : 'hitmarker')
    }

    if (def.heatPerShot) {
      heat = Math.min(1, heat + def.heatPerShot * (rivet ? 1.6 : 1))
      if (heat >= 1) {
        ventTimer = def.ventSec || 1.6
        playAudio('steam_burst')
        if (hooks.onOverheat) hooks.onOverheat(def)
      }
    }
    if (def.coolantPerShot) coolant = Math.max(0, coolant - def.coolantPerShot)
    if (hooks.onShot) hooks.onShot(def, enemyId !== null, crit)
    if (s.ammo === 0 && s.reserve > 0) startReload()
    return true
  }

  function meleeSwing(ctx) {
    const def = slot().def
    if (def.kind !== 'melee') return false
    fireCooldown = def.cooldownSec
    reloadBoostTimer = def.reloadBoostSec

    let hiltNode = null
    let tipNode = null
    if (harness && harness.startMeleeSwing) {
      const swing = harness.startMeleeSwing(bladeBase, bladeTip)
      hiltNode = swing ? swing.hiltNode : null
      tipNode = swing ? swing.tipNode : null
    } else {
      camera.getWorldDirection(dir)
      bladeBase.copy(camera.position).addScaledVector(dir, 0.5)
      bladeTip.copy(camera.position).addScaledVector(dir, 1.2)
    }

    camera.getWorldDirection(dir)
    const unit = enemyManager ? enemyManager.findMeleeTarget(camera.position, dir, def.rangeM, def.arcDeg) : null
    let hit = false
    if (unit) {
      hit = true
      enemyManager.getAimPoint(unit, meleePoint)
      meleeNormal.subVectors(camera.position, meleePoint).normalize()
      meleeDir.set(-0.55, -0.45, -0.7).applyQuaternion(camera.quaternion).normalize()
      const result = enemyManager.applyDamage(unit.id, {
        damage: def.damage,
        crit: false,
        point: meleePoint,
        normal: meleeNormal,
        dir,
        weaponId: def.id,
        melee: true,
        execute: true,
        executeRatio: def.executeRatio,
        paralyzeSec: def.paralyzeSec
      })
      hitConfirmTimer = HIT_CONFIRM_SEC
      hitCritTimer = result && result.executed ? HIT_CRIT_SEC : 0
      if (screenFx) screenFx.triggerHitConfirm({ crit: Boolean(result && result.executed) })
      playAudio('melee_hit')
      if (result && result.killed) playAudio('kill_confirm')
      if (hooks.onHitEnemy) hooks.onHitEnemy(unit, result, def)
    }

    vfx.onMeleeSlash({
      origin: camera.position,
      quaternion: camera.quaternion,
      hit,
      hitPoint: hit ? meleePoint : null,
      hitNormal: hit ? meleeNormal : null,
      hitDirection: hit ? meleeDir : null,
      bladeBase,
      bladeTip,
      bladeBaseNode: hiltNode,
      bladeTipNode: tipNode,
      floorY: ctx ? ctx.supportY : null
    })
    playAudio('melee_swing')
    if (hooks.onShot) hooks.onShot(def, hit, Boolean(hitCritTimer > 0))
    return true
  }

  function triggerSkill(id, ctx) {
    const sk = skills[id]
    if (!sk || sk.remaining > 0) return false
    const def = sk.def
    sk.remaining = def.cooldown

    if (id === 'skill_steam_pulse') {
      const y = ctx ? ctx.supportY : 0
      skillPos.set(ctx ? ctx.position.x : 0, y, ctx ? ctx.position.z : 0)
      vfx.onSkillShockwave({ position: skillPos, radius: def.radius, ringRadius: 6, distanceToPlayer: 0, floorY: y })
      playAudio('skill_steam_pulse')
      if (screenFx) screenFx.addTrauma(0.32, 0, 28)
      if (enemyManager) enemyManager.applySteamPulse(skillPos, def.radius, def.knockback, def.blindSec)
    } else if (id === 'skill_blast_guard') {
      guardTimer = def.duration
      camera.getWorldDirection(dir)
      skillPos.copy(camera.position).addScaledVector(dir, 0.95)
      if (vfx.triggerEffect) {
        vfx.triggerEffect('AUR01', {
          position: skillPos,
          radius: 1.55,
          duration: def.duration,
          variant: 'directional_barrier',
          barrierMode: true,
          color: '#ffb347',
          rippleColor: '#fff1d0',
          hdrGain: 2.2
        })
      }
      playAudio('parry')
    } else if (id === 'skill_coolant_flush') {
      heat = 0
      ventTimer = 0
      coolant = 1
      fastReloadTimer = def.fastReloadSec
      if (reloadTimer > 0) {
        reloadTimer = Math.min(reloadTimer, reloadTotal * 0.4)
      }
      skillPos.copy(camera.position)
      if (vfx.triggerEffect) {
        vfx.triggerEffect('AUR01', {
          position: skillPos,
          radius: 1.2,
          duration: 0.9,
          variant: 'aegis_pulse',
          color: '#58dcff',
          hdrGain: 2.0
        })
      }
      playAudio('steam_burst')
      if (hooks.onArmorGain) hooks.onArmorGain(def.armorGain)
    }
    if (hooks.onSkill) hooks.onSkill(id, def)
    return true
  }

  function update(dt, ctx) {
    const s = slot()
    const def = s.def

    fireCooldown = Math.max(0, fireCooldown - dt)
    switchTimer = Math.max(0, switchTimer - dt)
    guardTimer = Math.max(0, guardTimer - dt)
    fastReloadTimer = Math.max(0, fastReloadTimer - dt)
    reloadBoostTimer = Math.max(0, reloadBoostTimer - dt)
    if (hitConfirmTimer > 0) hitConfirmTimer = Math.max(0, hitConfirmTimer - dt)
    if (hitCritTimer > 0) hitCritTimer = Math.max(0, hitCritTimer - dt)

    for (const id in skills) {
      const sk = skills[id]
      if (sk.remaining > 0) {
        sk.remaining = Math.max(0, sk.remaining - dt)
        if (sk.remaining === 0) playAudio('ui_skill_ready')
      }
    }

    if (ventTimer > 0) {
      ventTimer = Math.max(0, ventTimer - dt)
      heat = Math.max(0, heat - dt / Math.max(0.2, arsenal[0].def.ventSec || 1.6))
    } else {
      heat = Math.max(0, heat - HEAT_COOL_PER_SEC * dt)
    }
    coolant = Math.min(1, coolant + COOLANT_REGEN_PER_SEC * dt)

    if (reloadTimer > 0) {
      reloadTimer -= dt
      if (reloadTimer <= 0) {
        reloadTimer = 0
        const need = def.magSize - s.ammo
        const take = Math.min(need, s.reserve)
        s.ammo += take
        s.reserve -= take
      }
    }

    const ready = switchTimer <= 0 && reloadTimer <= 0 && ventTimer <= 0
    if (def.kind === 'melee') {
      if (firePressed && fireCooldown <= 0 && switchTimer <= 0) meleeSwing(ctx)
    } else if (def.id === 'weapon_secondary') {
      if (charging) {
        chargeTimer -= dt
        if (chargeTimer <= 0) {
          charging = false
          if (ready && fireCooldown <= 0) fire(ctx)
        }
      } else if (firePressed && ready && fireCooldown <= 0) {
        if (s.ammo <= 0) {
          playAudio('weapon_empty')
          startReload()
        } else {
          charging = true
          chargeTimer = def.chargeSec * (coolant > 0.02 ? 1 : 1.8)
          playAudio('weapon_secondary_charge')
        }
      }
    } else if (fireHeld && ready && fireCooldown <= 0) {
      fire(ctx)
    }
    firePressed = false

    // LP-9 穿雾引导激光（每帧刷新枪口与瞄准点）
    if (def.id === 'weapon_secondary' && reloadTimer <= 0) {
      computeMuzzle()
      camera.getWorldDirection(dir)
      aimPoint.copy(camera.position).addScaledVector(dir, aimDistance)
      vfx.setGuideLaser({ origin: muzzleWorld, target: aimPoint, color: '#7ff3ff', gain: 4.5 })
      guideLaserOn = true
    } else if (guideLaserOn) {
      guideLaserOn = false
      vfx.setGuideLaser({ enabled: false })
    }

    // HUD 快照（脏检查在 S05 hud 侧，这里只做数值汇总）
    const hudSlot = def.kind === 'melee' ? arsenal[0] : s
    snapshot.weaponId = def.id
    snapshot.weaponName = def.name
    snapshot.ammo = hudSlot.ammo
    snapshot.magSize = Math.max(1, hudSlot.def.magSize)
    snapshot.reserve = hudSlot.reserve
    snapshot.reloading = reloadTimer > 0
    snapshot.reloadProgress = reloadTimer > 0 ? 1 - reloadTimer / reloadTotal : 0
    snapshot.ads = adsFlag
    const moving = ctx ? Math.min(1, ctx.speed / 5.4) : 0
    const air = ctx && !ctx.grounded ? 0.25 : 0
    const base = def.spreadBase + def.spreadMove * moving + air
    snapshot.spread = base + (def.spreadAds - base) * (ctx ? ctx.adsBlend : 0) + Math.min(0.25, heat * 0.2)
    snapshot.hitConfirm = hitConfirmTimer > 0
    snapshot.hitCrit = hitCritTimer > 0
    snapshot.heat = heat
    snapshot.coolant = coolant
    snapshot.venting = ventTimer > 0
    snapshot.guardActive = guardTimer > 0
    return snapshot
  }

  function reset() {
    for (let i = 0; i < arsenal.length; i++) {
      arsenal[i].ammo = arsenal[i].def.magSize
      arsenal[i].reserve = arsenal[i].def.reserve
    }
    for (const id in skills) skills[id].remaining = 0
    activeIndex = 0
    fireCooldown = 0
    switchTimer = 0
    reloadTimer = 0
    charging = false
    chargeTimer = 0
    ventTimer = 0
    heat = 0
    coolant = 0.64
    shotCount = 0
    fuseCount = 0
    guardTimer = 0
    fastReloadTimer = 0
    reloadBoostTimer = 0
    hitConfirmTimer = 0
    hitCritTimer = 0
    fireHeld = false
    firePressed = false
    adsFlag = false
    aimDistance = 45
    if (guideLaserOn) {
      guideLaserOn = false
      vfx.setGuideLaser({ enabled: false })
    }
    if (harness && harness.setWeapon) harness.setWeapon(0)
  }

  /** 波间补给：弹药回满 + 技能冷却清零 */
  function resupply() {
    for (let i = 0; i < arsenal.length; i++) {
      arsenal[i].ammo = arsenal[i].def.magSize
      arsenal[i].reserve = arsenal[i].def.reserve
    }
    for (const id in skills) skills[id].remaining = 0
    heat = 0
    ventTimer = 0
    coolant = 1
  }

  return {
    arsenal,
    skills,
    current: slot,
    getActiveIndex: () => activeIndex,
    setWeapon,
    startReload,
    triggerSkill,
    setFireHeld: flag => {
      fireHeld = Boolean(flag)
      if (flag) firePressed = true
    },
    pressFire: () => {
      firePressed = true
    },
    setAds: flag => {
      adsFlag = Boolean(flag)
    },
    isGuarding: () => guardTimer > 0,
    getSnapshot: () => snapshot,
    update,
    reset,
    resupply,
    /** QA：无视冷却立即开火一次（run-browser-qa.py --scenario combat 每 12 帧调用） */
    qaFire: ctx => {
      const def = slot().def
      if (def.kind === 'melee') return meleeSwing(ctx)
      charging = false
      return fire(ctx)
    },
    /** QA：无视冷却释放蒸汽脉冲 */
    qaSkill: ctx => {
      const sk = skills.skill_steam_pulse
      sk.remaining = 0
      return triggerSkill('skill_steam_pulse', ctx)
    }
  }
}
