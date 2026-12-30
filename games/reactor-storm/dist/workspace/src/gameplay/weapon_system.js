/**
 * REACTOR STORM · 武器库与技能状态机（S06 版：真实视模挂点 + 多弹丸 + 三技能）
 *
 * - 枪口 / 抛壳口 / 刀尖坐标全部来自 `viewmodel_rig.js` 暴露的真实 S03 GLB 挂点
 *   （`socket_muzzle` / `socket_eject` / `socket_coil` / `socket_blade_tip`），
 *   射线前向取自相机世界方向；严禁使用固定相机偏移充当枪口。
 * - 数值严格取自 S01 `design/game_spec.json`（ARC-9 / BREACH-12 / ARC-BLADE）。
 * - 零逐帧堆分配（模块级 scratch 向量 / 矩阵）。
 * - 近距离（< 0.35m）防倒喷保护：命中点落在枪口后方时沿瞄准射线前推。
 */

import * as THREE from 'three'

export const WEAPON_DEFS = [
  {
    id: "weapon_primary",
    kind: "firearm",
    actionKey: "primaryFire",
    name: "ARC-9 COIL RIFLE",
    nameZh: "电弧线圈步枪「熔断」",
    rpm: 660,
    magSize: 40,
    reserve: 240,
    damage: 26,
    weakMult: 2.2,
    armorDamage: 14,
    rangeM: 60,
    falloffStart: 32,
    falloffEnd: 60,
    falloffMin: 0.6,
    pellets: 1,
    spreadDeg: 0,
    spreadHipDeg: 1.4,
    spreadAdsDeg: 0.25,
    bloomDeg: 0.18,
    bloomRecover: 0.35,
    adsFov: 48,
    adsTime: 0.18,
    armorMultClose: 1,
    colorHex: 0x69e6ff,
    recoil: { kickZ: 0.035, kickPitch: 0.04, kickRoll: 0.012 },
    reloadSec: 1.9
  },
  {
    id: "weapon_secondary",
    kind: "firearm",
    actionKey: "secondaryFire",
    name: "BREACH-12 SHOTGUN",
    nameZh: "熔断霰弹炮「破城」",
    rpm: 78,
    magSize: 6,
    reserve: 42,
    damage: 14,
    weakMult: 1.8,
    armorDamage: 22,
    rangeM: 18,
    falloffStart: 6,
    falloffEnd: 18,
    falloffMin: 0.25,
    pellets: 9,
    spreadDeg: 5.5,
    spreadHipDeg: 5.5,
    spreadAdsDeg: 4.2,
    bloomDeg: 0,
    bloomRecover: 0,
    adsFov: 54,
    adsTime: 0.22,
    armorMultClose: 3,
    colorHex: 0xffb84d,
    recoil: { kickZ: 0.09, kickPitch: 0.075, kickRoll: 0.025 },
    reloadSec: 2.6
  },
  {
    id: "weapon_melee",
    kind: "melee",
    actionKey: "melee",
    name: "ARC-BLADE CUTTER",
    nameZh: "高频等离子割刀「断路」",
    rpm: 110,
    magSize: 0,
    reserve: 0,
    damage: 120,
    weakMult: 2.0,
    armorDamage: 300,
    rangeM: 2.6,
    spreadDeg: 0,
    spreadHipDeg: 0,
    spreadAdsDeg: 0,
    bloomDeg: 0,
    bloomRecover: 0,
    adsFov: 0,
    adsTime: 0,
    armorMultClose: 1,
    colorHex: 0x70f5ff,
    recoil: { kickZ: 0.03, kickPitch: 0.02, kickRoll: 0.04 },
    reloadSec: 0
  }
]

export const SKILL_DEFS = {
  Q: { id: "overcharge", name: "过载蓄能", cooldown: 9 },
  E: { id: "arc_nova", name: "电弧震爆", cooldown: 14 },
  F: { id: "meltdown", name: "熔毁冲击", cooldown: 22 }
}

/** 霰弹 9 弹丸确定性散布（中心 1 + 8 向环），保证连拍可复现 */
const PELLET_PATTERN = [
  [0, 0],
  [0.5, 0.0],
  [-0.5, 0.0],
  [0.0, 0.5],
  [0.0, -0.5],
  [0.36, 0.36],
  [-0.36, 0.36],
  [0.36, -0.36],
  [-0.36, -0.36]
]

function findAncestorData(obj, key) {
  let cur = obj
  while (cur) {
    if (cur.userData && cur.userData[key] !== undefined) return cur.userData[key]
    cur = cur.parent
  }
  return undefined
}

export function createWeaponSystem({
  weapons = WEAPON_DEFS,
  camera,
  scene,
  vfx,
  audio,
  viewmodel = null,
  onHitTarget = null,
  onAreaDamage = null,
  queryEnemies = null
} = {}) {
  const arsenal = weapons.map(w => ({ ...w, ammo: w.magSize }))
  let activeIndex = 0
  let fireCooldown = 0
  let reloadTimer = 0
  let hitConfirmTimer = 0
  let hitCritFlag = false
  let ads = false
  let adsBlend = 0
  let spreadBloom = 0
  let overchargeShots = 0
  let meleeTrailActive = false

  const skillCooldowns = { Q: 0, E: 0, F: 0 }

  const raycaster = new THREE.Raycaster()
  const dir = new THREE.Vector3()
  const aimDir = new THREE.Vector3()
  const right = new THREE.Vector3()
  const up = new THREE.Vector3()
  const muzzleWorld = new THREE.Vector3()
  const endPoint = new THREE.Vector3()
  const toTarget = new THREE.Vector3()
  const worldNormal = new THREE.Vector3()
  const normalMat = new THREE.Matrix3()
  const skillPoint = new THREE.Vector3()
  const bladeBase = new THREE.Vector3()
  const pelletTargets = []
  const pelletPool = []
  for (let i = 0; i < 16; i++) pelletPool.push(new THREE.Vector3())

  function current() {
    return arsenal[activeIndex]
  }

  function computeMuzzlePose(outPos) {
    if (viewmodel && viewmodel.getMuzzleWorld) return viewmodel.getMuzzleWorld(outPos)
    camera.getWorldDirection(dir)
    return outPos.copy(camera.position).addScaledVector(dir, 0.55)
  }

  function damageAt(w, dist, isWeakpoint) {
    let k = 1
    if (w.falloffEnd > w.falloffStart && dist > w.falloffStart) {
      const t = Math.min(1, (dist - w.falloffStart) / (w.falloffEnd - w.falloffStart))
      k = 1 - (1 - w.falloffMin) * t
    }
    return Math.round(w.damage * k * (isWeakpoint ? w.weakMult : 1))
  }

  function resolveHit(hit, w, outPoint) {
    if (hit) {
      outPoint.copy(hit.point)
      return true
    }
    outPoint.copy(camera.position).addScaledVector(aimDir, w.rangeM)
    return false
  }

  function clampForwardFromMuzzle(w) {
    toTarget.subVectors(endPoint, muzzleWorld)
    if (toTarget.dot(aimDir) < 0.35) {
      endPoint.copy(muzzleWorld).addScaledVector(aimDir, Math.max(0.65, w.kind === "melee" ? 1.4 : 2.0))
      return false
    }
    return true
  }

  function applyHit(hit, w, dist, opts = {}) {
    const isWeakpoint = Boolean(findAncestorData(hit.object, "weakpoint"))
    const enemyId = findAncestorData(hit.object, "enemyId")
    const surface = findAncestorData(hit.object, "surface") || "metal"
    const damage = damageAt(w, dist, isWeakpoint) * (opts.damageScale || 1)
    if (hit.face && hit.face.normal && hit.object.matrixWorld) {
      normalMat.getNormalMatrix(hit.object.matrixWorld)
      worldNormal.copy(hit.face.normal).applyMatrix3(normalMat).normalize()
    } else {
      worldNormal.set(0, 1, 0)
    }

    let chainTargets = null
    if ((isWeakpoint || opts.overcharge) && queryEnemies) {
      chainTargets = queryEnemies({ position: hit.point, radius: 6, limit: 2, exclude: enemyId })
    }

    if (vfx && vfx.onImpact) {
      vfx.onImpact({
        position: hit.point,
        normal: worldNormal,
        direction: aimDir,
        surface,
        crit: isWeakpoint,
        armorBreak: Boolean(opts.overcharge) || (w.kind === "firearm" && w.pellets > 1 && dist < 6),
        scale: opts.impactScale || 1,
        chainTargets
      })
    }

    hitConfirmTimer = 0.14
    hitCritFlag = isWeakpoint
    if (audio && audio.playSpatialSfx) {
      audio.playSpatialSfx(isWeakpoint ? "headshot_crit" : "hitmarker", null, 0.85)
    }
    // 破甲倍率：过载蓄能 ×3（spec），霰弹 6m 内 ×3（spec「破甲冲击」）
    const armorMult = (opts.overcharge ? 3 : 1) * (w.armorMultClose > 1 && dist < 6 ? w.armorMultClose : 1)
    if (onHitTarget) {
      onHitTarget({
        object: hit.object,
        enemyId,
        point: hit.point,
        normal: worldNormal,
        damage,
        crit: isWeakpoint,
        armorDamage: w.armorDamage,
        armorMult,
        weaponWeakMult: w.weakMult,
        weaponId: w.id
      })
    }
    return { isWeakpoint, enemyId }
  }

  function switchWeapon(index, opts = {}) {
    if (index < 0 || index >= arsenal.length) return false
    const immediate = Boolean(opts && opts.immediate)
    const changed = index !== activeIndex
    activeIndex = index
    if (changed) {
      reloadTimer = 0
      fireCooldown = immediate ? 0 : 0.24
      if (meleeTrailActive) {
        meleeTrailActive = false
        if (vfx && vfx.endMeleeTrail) vfx.endMeleeTrail()
      }
    }
    // 即使 index === activeIndex 也必须通知视模：清掉预热 / 连切遗留的半程切换状态，杜绝「HUD 与手里武器错配」
    if (viewmodel) {
      if (immediate && viewmodel.setWeaponImmediate) viewmodel.setWeaponImmediate(index)
      else if (viewmodel.setWeapon) viewmodel.setWeapon(index)
    }
    return changed
  }

  function startReload() {
    const w = current()
    if (w.kind !== "firearm" || reloadTimer > 0 || w.ammo >= w.magSize || w.reserve <= 0) return false
    reloadTimer = w.reloadSec
    if (viewmodel && viewmodel.startReload) viewmodel.startReload(w.reloadSec)
    if (audio && audio.playSpatialSfx) audio.playSpatialSfx("weapon_reload", null, 0.85)
    return true
  }

  function triggerPrimary(targets = []) {
    const w = current()
    if (fireCooldown > 0 || reloadTimer > 0) return false
    if (w.kind === "firearm") {
      if (w.ammo <= 0) {
        startReload()
        return false
      }
      w.ammo -= 1
    }
    fireCooldown = 60 / w.rpm

    camera.getWorldDirection(aimDir)
    computeMuzzlePose(muzzleWorld)

    if (w.kind === "melee") return triggerMelee(w, targets)

    const overcharge = overchargeShots > 0
    if (overcharge) overchargeShots -= 1

    if (w.pellets > 1) {
      // --- 霰弹：9 弹丸确定性扇面 ---
      right.crossVectors(aimDir, up.set(0, 1, 0)).normalize()
      up.crossVectors(right, aimDir).normalize()
      const spreadDeg = (ads ? w.spreadAdsDeg : w.spreadHipDeg) + spreadBloom
      const spread = Math.tan((spreadDeg * Math.PI) / 180)
      pelletTargets.length = 0
      let impacts = 0
      for (let i = 0; i < w.pellets && i < PELLET_PATTERN.length; i++) {
        const pat = PELLET_PATTERN[i]
        dir.copy(aimDir).addScaledVector(right, pat[0] * spread).addScaledVector(up, pat[1] * spread).normalize()
        raycaster.set(camera.position, dir)
        raycaster.far = w.rangeM
        const hits = raycaster.intersectObjects(targets, true)
        const hit = hits[0] || null
        const target = pelletPool[i]
        if (hit) target.copy(hit.point)
        else target.copy(camera.position).addScaledVector(dir, w.rangeM)
        pelletTargets.push(target)
        if (hit) {
          const dist = hit.distance
          aimDir.copy(dir)
          applyHit(hit, w, dist, { impactScale: impacts === 0 ? 1.5 : 0.8 })
          impacts++
          if (impacts >= 4) {
            // 后续弹丸仅保留命中点，避免过量火花糊屏
            continue
          }
        }
      }
      camera.getWorldDirection(aimDir)
      endPoint.copy(pelletTargets[0])
      if (vfx && vfx.onWeaponFire) {
        vfx.onWeaponFire({
          weaponKind: "secondary",
          actionKey: "secondaryFire",
          muzzlePos: muzzleWorld,
          muzzleNode: viewmodel ? viewmodel.getMuzzleNode() : null,
          ejectNode: viewmodel && viewmodel.entries ? viewmodel.entries[activeIndex].eject : null,
          auxNode: viewmodel && viewmodel.entries ? viewmodel.entries[activeIndex].aux : null,
          targetPos: endPoint,
          pelletTargets,
          recoil: w.recoil,
          colorHex: w.colorHex
        })
      }
      if (audio && audio.playWeaponFire) audio.playWeaponFire({ weaponPrefix: w.id })
      return true
    }

    // --- 主武器：单发精确射线 + 行进式电弧曳光 ---
    const shotSpreadDeg = (ads ? w.spreadAdsDeg : w.spreadHipDeg) + spreadBloom
    dir.copy(aimDir)
    if (shotSpreadDeg > 0) {
      right.crossVectors(aimDir, up.set(0, 1, 0)).normalize()
      up.crossVectors(right, aimDir).normalize()
      const rad = Math.tan((shotSpreadDeg * Math.PI) / 180)
      const rr = Math.sqrt(Math.random()) * rad
      const ang = Math.random() * Math.PI * 2
      dir.addScaledVector(right, Math.cos(ang) * rr).addScaledVector(up, Math.sin(ang) * rr).normalize()
    }
    spreadBloom = Math.min(6, spreadBloom + (w.bloomDeg || 0))
    raycaster.set(camera.position, dir)
    raycaster.far = w.rangeM
    const hits = raycaster.intersectObjects(targets, true)
    const hit = hits[0] || null
    const hasHit = resolveHit(hit, w, endPoint)
    clampForwardFromMuzzle(w)

    if (vfx && vfx.onWeaponFire) {
      vfx.onWeaponFire({
        weaponKind: "primary",
        actionKey: "primaryFire",
        muzzlePos: muzzleWorld,
        muzzleNode: viewmodel ? viewmodel.getMuzzleNode() : null,
        ejectNode: viewmodel && viewmodel.entries ? viewmodel.entries[activeIndex].eject : null,
        auxNode: viewmodel && viewmodel.entries ? viewmodel.entries[activeIndex].aux : null,
        targetPos: endPoint,
        recoil: w.recoil,
        colorHex: w.colorHex,
        overcharge
      })
    }
    if (audio && audio.playWeaponFire) audio.playWeaponFire({ weaponPrefix: w.id })

    if (hasHit && hit) applyHit(hit, w, hit.distance, { overcharge, impactScale: 1 })
    return true
  }

  function triggerMelee(w, targets) {
    if (viewmodel && viewmodel.startMelee) viewmodel.startMelee()
    if (viewmodel && viewmodel.getBladeBaseWorld) viewmodel.getBladeBaseWorld(bladeBase)
    else bladeBase.copy(camera.position).addScaledVector(aimDir, 0.35)

    raycaster.set(camera.position, aimDir)
    raycaster.far = w.rangeM
    const hits = raycaster.intersectObjects(targets, true)
    const hit = hits[0] || null
    resolveHit(hit, w, endPoint)
    clampForwardFromMuzzle(w)

    if (vfx && vfx.onMeleeSlash) {
      vfx.onMeleeSlash({
        origin: bladeBase,
        direction: aimDir,
        bladeNode: viewmodel ? viewmodel.getMuzzleNode() : null,
        hit: Boolean(hit),
        hitPoint: hit ? hit.point : null,
        hitNormal: null
      })
    }
    meleeTrailActive = true
    if (audio && audio.playSpatialSfx) audio.playSpatialSfx("melee_swing", null, 0.9)

    if (hit) applyHit(hit, w, hit.distance, { impactScale: 1.4 })
    return true
  }

  function triggerSkill(key = "E", targets = []) {
    const def = SKILL_DEFS[key] || SKILL_DEFS.E
    if (skillCooldowns[key] > 0) return false
    skillCooldowns[key] = def.cooldown

    camera.getWorldDirection(aimDir)
    computeMuzzlePose(muzzleWorld)
    raycaster.set(camera.position, aimDir)
    raycaster.far = 60
    const hits = raycaster.intersectObjects(targets, true)
    const hit = hits[0] || null
    endPoint.copy(hit ? hit.point : camera.position).addScaledVector(aimDir, hit ? 0 : 12)

    if (key === "Q") {
      overchargeShots = 6
      clampForwardFromMuzzle(current())
      if (vfx && vfx.onSkill) {
        vfx.onSkill("Q", {
          muzzlePos: muzzleWorld,
          muzzleNode: viewmodel ? viewmodel.getMuzzleNode() : null,
          targetPos: endPoint,
          chainTargets: queryEnemies ? queryEnemies({ position: endPoint, radius: 6, limit: 2 }) : null
        })
      }
      if (hit) applyHit(hit, current(), hit.distance, { overcharge: true, damageScale: 1.6 })
      if (audio && audio.playWeaponFire) audio.playWeaponFire({ weaponPrefix: "weapon_primary_overcharge" })
      return true
    }

    // E / F：落点取瞄准命中点（无命中则取前方地面），限制在 3–16m 战斗距离内
    skillPoint.copy(endPoint)
    const dist = skillPoint.distanceTo(camera.position)
    if (dist < 3) skillPoint.copy(camera.position).addScaledVector(aimDir, 3)
    if (dist > 16) skillPoint.copy(camera.position).addScaledVector(aimDir, 16)
    if (key === "F") {
      skillPoint.y = Math.max(0.05, Math.min(skillPoint.y, 2.5))
    } else {
      skillPoint.y = Math.max(0.05, skillPoint.y - 1.0)
    }

    const radius = key === "F" ? 5.6 : 8.5
    if (vfx && vfx.onSkill) {
      vfx.onSkill(key, {
        position: skillPoint,
        radius,
        distanceToPlayer: skillPoint.distanceTo(camera.position),
        chainTargets: queryEnemies ? queryEnemies({ position: skillPoint, radius, limit: 5 }) : null
      })
    }
    if (audio && audio.playExplosion) audio.playExplosion(skillPoint, key === "F" ? 1.0 : 0.9)
    if (onAreaDamage) {
      onAreaDamage({ position: skillPoint, radius, damage: key === "F" ? 320 : 180, key })
    }
    return true
  }

  function setAds(flag) {
    ads = Boolean(flag)
    if (viewmodel && viewmodel.setAds) viewmodel.setAds(ads)
  }

  /** 当前 ADS 混合系数（0 腰射 → 1 完全开镜），供 main.js 驱动相机 FOV */
  function getAdsBlend() {
    return adsBlend
  }

  function getAdsFov() {
    const w = current()
    return w.adsFov > 0 ? w.adsFov : null
  }

  function currentSpreadDeg() {
    const w = current()
    return (ads ? w.spreadAdsDeg : w.spreadHipDeg) + spreadBloom
  }

  function update(dt) {
    fireCooldown = Math.max(0, fireCooldown - dt)
    const w0 = current()
    const adsTime = w0.adsTime > 0 ? w0.adsTime : 0.2
    adsBlend += ((ads ? 1 : 0) - adsBlend) * (1 - Math.exp(-dt / Math.max(0.02, adsTime / 3)))
    if (spreadBloom > 0) {
      const recover = w0.bloomRecover > 0 ? w0.bloomRecover : 0.35
      spreadBloom = Math.max(0, spreadBloom - (6 / recover) * dt)
    }
    for (const k of Object.keys(skillCooldowns)) skillCooldowns[k] = Math.max(0, skillCooldowns[k] - dt)
    if (hitConfirmTimer > 0) {
      hitConfirmTimer = Math.max(0, hitConfirmTimer - dt)
      if (hitConfirmTimer === 0) hitCritFlag = false
    }
    if (reloadTimer > 0) {
      reloadTimer -= dt
      if (reloadTimer <= 0) {
        const w = current()
        const needed = w.magSize - w.ammo
        const taken = Math.min(needed, w.reserve)
        w.ammo += taken
        w.reserve -= taken
      }
    }
    if (meleeTrailActive && viewmodel && viewmodel.isSwinging && !viewmodel.isSwinging()) {
      meleeTrailActive = false
      if (vfx && vfx.endMeleeTrail) vfx.endMeleeTrail()
    }
  }

  function reset() {
    for (let i = 0; i < arsenal.length; i++) {
      arsenal[i].ammo = weapons[i].magSize
      arsenal[i].reserve = weapons[i].reserve
    }
    activeIndex = 0
    fireCooldown = 0
    reloadTimer = 0
    hitConfirmTimer = 0
    hitCritFlag = false
    ads = false
    adsBlend = 0
    spreadBloom = 0
    overchargeShots = 0
    meleeTrailActive = false
    skillCooldowns.Q = 0
    skillCooldowns.E = 0
    skillCooldowns.F = 0
    if (viewmodel && viewmodel.setWeaponImmediate) viewmodel.setWeaponImmediate(0)
    else if (viewmodel && viewmodel.setWeapon) viewmodel.setWeapon(0)
    if (viewmodel && viewmodel.setAds) viewmodel.setAds(false)
    if (vfx && vfx.endMeleeTrail) vfx.endMeleeTrail()
  }

  const snapshot = {
    weaponId: "",
    weaponName: "",
    ammo: 0,
    reserve: 0,
    reloading: false,
    skillCooldown: 0,
    skills: { Q: 0, E: 0, F: 0 },
    overchargeShots: 0,
    ads: false,
    adsBlend: 0,
    adsFov: 0,
    spread: 0,
    spreadDeg: 0,
    reloadProgress: 0,
    hitConfirm: false,
    hitCrit: false,
    heat: 0
  }

  function getSnapshot() {
    const w = current()
    snapshot.weaponId = w.id
    snapshot.weaponName = w.name
    snapshot.ammo = w.ammo
    snapshot.reserve = w.reserve
    snapshot.reloading = reloadTimer > 0
    snapshot.skills.Q = skillCooldowns.Q
    snapshot.skills.E = skillCooldowns.E
    snapshot.skills.F = skillCooldowns.F
    snapshot.skillCooldown = Math.max(skillCooldowns.Q, skillCooldowns.E, skillCooldowns.F)
    snapshot.overchargeShots = overchargeShots
    snapshot.ads = ads
    snapshot.adsBlend = adsBlend
    snapshot.adsFov = w.adsFov > 0 ? w.adsFov : 0
    snapshot.spreadDeg = currentSpreadDeg()
    // 准星张开量：把 spec 的角度映射到 0..1 的视觉刻度（1.4° 腰射 ≈ 0.45）
    snapshot.spread = Math.min(1, currentSpreadDeg() / 3.1)
    snapshot.reloadProgress = reloadTimer > 0 && w.reloadSec > 0 ? 1 - reloadTimer / w.reloadSec : 0
    snapshot.hitConfirm = hitConfirmTimer > 0
    snapshot.hitCrit = hitCritFlag
    snapshot.heat = w.magSize > 0 ? 1 - w.ammo / w.magSize : 0
    return snapshot
  }

  return {
    arsenal,
    current,
    switchWeapon,
    startReload,
    triggerPrimary,
    triggerSkill,
    setAds,
    isAds: () => ads,
    getAdsBlend,
    getAdsFov,
    getSnapshot,
    getSkillCooldowns: () => skillCooldowns,
    reset,
    update
  }
}
