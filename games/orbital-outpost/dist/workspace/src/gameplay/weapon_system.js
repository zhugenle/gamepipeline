/**
 * S06 · 武器系统（磁轨步枪 / 等离子霰弹炮 / 热能切割刃）
 * ---------------------------------------------------------------------------
 * 混合弹道：解析射线（世界盒 + 敌人局部命中体/弱点球），贯穿弹沿弹道穿透全部敌人。
 * 轨道电容、熔痕叠层、弹反窗口、过载喷流、蓄力贯穿弹全部按 design/game_spec.json 实现。
 */

import * as THREE from 'three'
import { WEAPONS } from './level_data.js'

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

export function createWeaponSystem({
  camera,
  world,
  viewmodel,
  vfx,
  audio,
  input,
  player,
  enemies,
  onHit = () => {},
  onWeaponEvent = () => {}
}) {
  const hitList = []
  const pelletTargets = []
  for (let i = 0; i < 9; i++) pelletTargets.push({ x: 0, y: 0, z: 0 })
  const meleeList = []
  const worldHit = { t: -1, nx: 0, ny: 1, nz: 0, name: '', index: -1 }
  const muzzlePos = new THREE.Vector3()
  const muzzleQuat = new THREE.Quaternion()
  const dir = new THREE.Vector3()
  const right = new THREE.Vector3()
  const up = new THREE.Vector3()
  const tmp = new THREE.Vector3()
  const impactPos = { x: 0, y: 0, z: 0 }
  const impactNormal = { x: 0, y: 1, z: 0 }
  const slashOrigin = new THREE.Vector3()

  const ammo = WEAPONS.map(w => w.magazine)
  const reserve = WEAPONS.map(w => w.reserve)

  let slot = 0
  let fireCd = 0
  let reloading = false
  let reloadT = 0
  let reloadDur = 1
  let switching = false
  let switchT = 0
  let switchDur = 0.3
  let adsBlend = 0
  let capacitor = 0
  let capHits = 0
  let charging = false
  let chargeT = 0
  let meleeT = 0
  let meleeDur = 0.26
  let meleeHeavy = false
  let meleeQueued = false
  let spreadDeg = 2.4
  let bloom = 0
  let hitT = 0
  let hitCrit = false
  let pendingNumber = 0
  let pendingNumberCrit = false
  let damageMult = 1
  let capSpeed = 1
  let enabled = true
  let lastHitSound = 0
  let clock = 0
  let wasAds = false
  let triggerHeld = false

  function audioLive() {
    return Boolean(audio?.context && audio.context.state === 'running')
  }

  function play(id, opts) {
    if (!audioLive()) return
    audio.play(id, opts)
  }

  function setSlot(index) {
    const next = clamp(index | 0, 0, WEAPONS.length - 1)
    if (!viewmodel.hasWeapon(next)) return false
    if (next === slot && !switching) return false
    slot = next
    switching = true
    switchT = 0
    switchDur = WEAPONS[slot].switchTime
    reloading = false
    charging = false
    chargeT = 0
    meleeQueued = false
    viewmodel.setWeapon(slot)
    viewmodel.state.switchPct = 0
    play('weapon_switch')
    audio?.setMeleeEquipped?.(audioLive() && slot === 2)
    onWeaponEvent('switch', { slot })
    return true
  }

  function startReload() {
    const spec = WEAPONS[slot]
    if (spec.kind === 'cutter') return false
    if (reloading || switching || ammo[slot] >= spec.magazine || reserve[slot] <= 0) return false
    reloading = true
    reloadT = 0
    reloadDur = spec.reload
    play(spec.kind === 'rail' ? 'reload_primary' : 'reload_secondary')
    onWeaponEvent('reload', { slot })
    return true
  }

  function finishReload() {
    const spec = WEAPONS[slot]
    const need = spec.magazine - ammo[slot]
    const take = Math.min(need, reserve[slot])
    ammo[slot] += take
    reserve[slot] -= take
    reloading = false
  }

  function addCapacitorHits(n) {
    const spec = WEAPONS[0]
    capHits += n * capSpeed
    while (capHits >= spec.capHitsPerPip && capacitor < spec.capMax) {
      capHits -= spec.capHitsPerPip
      capacitor++
      play('capacitor_charge')
      onWeaponEvent('capacitor', { capacitor })
    }
    if (capacitor >= spec.capMax) capHits = 0
  }

  function reportHit(unit, damage, crit, weapon, point) {
    if (damage <= 0) return
    hitT = 0.14
    hitCrit = crit
    pendingNumber = damage
    pendingNumberCrit = crit
    if (clock - lastHitSound > 0.05) {
      lastHitSound = clock
      play(crit ? 'crit' : 'hitmarker')
    }
    onHit({
      unit,
      damage,
      crit,
      killed: !unit.alive,
      weapon,
      point
    })
  }

  function applySpread(baseDeg) {
    const rad = (baseDeg * Math.PI) / 180
    const a = Math.random() * Math.PI * 2
    const r = Math.sqrt(Math.random()) * Math.tan(rad)
    dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize()
  }

  function rayOrigin() {
    return camera.position
  }

  // ---------------------------------------------------------------- 磁轨步枪
  function fireRail() {
    const spec = WEAPONS[0]
    ammo[slot]--
    fireCd = 60 / spec.rpm
    onWeaponEvent('fire', { weapon: 'rail' })
    viewmodel.getMuzzleWorld(muzzlePos)
    viewmodel.getMuzzleQuat(muzzleQuat)
    camera.getWorldDirection(dir)
    right.set(1, 0, 0).applyQuaternion(camera.quaternion)
    up.set(0, 1, 0).applyQuaternion(camera.quaternion)
    applySpread(spreadDeg)
    bloom = Math.min(3, bloom + 0.35)

    const o = rayOrigin()
    const tWorld = world.raycast(o.x, o.y, o.z, dir.x, dir.y, dir.z, spec.range, worldHit)
    const maxD = tWorld >= 0 ? tWorld : spec.range
    const n = enemies.raycast(o.x, o.y, o.z, dir.x, dir.y, dir.z, maxD, hitList, false)

    let tx = o.x + dir.x * maxD
    let ty = o.y + dir.y * maxD
    let tz = o.z + dir.z * maxD
    if (n > 0) {
      const h = hitList[0]
      tx = h.x
      ty = h.y
      tz = h.z
      const crit = h.part === 'weak'
      const dmg = enemies.applyDamage(h.unit, spec.damage * damageMult, {
        part: h.part,
        weak: h.weak,
        tower: h.tower,
        dirX: dir.x,
        dirZ: dir.z,
        weapon: 'rail'
      })
      impactPos.x = h.x
      impactPos.y = h.y
      impactPos.z = h.z
      impactNormal.x = h.nx
      impactNormal.y = h.ny
      impactNormal.z = h.nz
      vfx?.onImpact?.({ position: impactPos, normal: impactNormal, surface: crit ? 'weakpoint' : 'metal', crit })
      reportHit(h.unit, dmg, crit, 'rail', impactPos)
      addCapacitorHits(1)
    } else if (tWorld >= 0) {
      impactPos.x = tx
      impactPos.y = ty
      impactPos.z = tz
      impactNormal.x = worldHit.nx
      impactNormal.y = worldHit.ny
      impactNormal.z = worldHit.nz
      vfx?.onImpact?.({ position: impactPos, normal: impactNormal, surface: 'metal' })
    }

    tmp.set(tx, ty, tz)
    vfx?.onWeaponFire?.({ muzzlePos, muzzleQuat, targetPos: tmp, kind: 'rail' })
    if (audioLive()) audio.fireWeapon(spec.audioId)
  }

  function firePierce() {
    const spec = WEAPONS[0]
    capacitor = Math.max(0, capacitor - 1)
    capHits = 0
    viewmodel.getMuzzleWorld(muzzlePos)
    viewmodel.getMuzzleQuat(muzzleQuat)
    camera.getWorldDirection(dir)
    const o = rayOrigin()
    const tWorld = world.raycast(o.x, o.y, o.z, dir.x, dir.y, dir.z, spec.range, worldHit)
    const maxD = tWorld >= 0 ? tWorld : spec.range
    const n = enemies.raycast(o.x, o.y, o.z, dir.x, dir.y, dir.z, maxD, hitList, true)
    for (let i = 0; i < n; i++) {
      const h = hitList[i]
      const crit = h.part === 'weak'
      const base = spec.damage * spec.pierceMult * damageMult * (crit ? spec.pierceWeakBonus : 1)
      const dmg = enemies.applyDamage(h.unit, base, {
        part: h.part,
        weak: h.weak,
        tower: h.tower,
        dirX: dir.x,
        dirZ: dir.z,
        weapon: 'pierce'
      })
      impactPos.x = h.x
      impactPos.y = h.y
      impactPos.z = h.z
      impactNormal.x = h.nx
      impactNormal.y = h.ny
      impactNormal.z = h.nz
      vfx?.onImpact?.({ position: impactPos, normal: impactNormal, surface: crit ? 'weakpoint' : 'metal', crit, scale: 1.6 })
      reportHit(h.unit, dmg, crit, 'pierce', impactPos)
    }
    const end = tWorld >= 0 ? maxD : spec.range
    tmp.set(o.x + dir.x * end, o.y + dir.y * end, o.z + dir.z * end)
    vfx?.onWeaponFire?.({ muzzlePos, muzzleQuat, targetPos: tmp, kind: 'rail' })
    if (tWorld >= 0) {
      impactPos.x = tmp.x
      impactPos.y = tmp.y
      impactPos.z = tmp.z
      impactNormal.x = worldHit.nx
      impactNormal.y = worldHit.ny
      impactNormal.z = worldHit.nz
      vfx?.onImpact?.({ position: impactPos, normal: impactNormal, surface: 'metal', crit: true, scale: 1.8 })
    }
    if (audioLive()) audio.playAltFire(spec.audioId)
    onWeaponEvent('pierce', { capacitor })
  }

  // ---------------------------------------------------------------- 等离子霰弹炮
  function fireScatter() {
    const spec = WEAPONS[1]
    ammo[slot]--
    fireCd = spec.interval
    onWeaponEvent('fire', { weapon: 'scatter' })
    viewmodel.getMuzzleWorld(muzzlePos)
    viewmodel.getMuzzleQuat(muzzleQuat)
    camera.getWorldDirection(dir)
    right.set(1, 0, 0).applyQuaternion(camera.quaternion)
    up.set(0, 1, 0).applyQuaternion(camera.quaternion)
    const o = rayOrigin()
    const baseDirX = dir.x
    const baseDirY = dir.y
    const baseDirZ = dir.z
    let anyHit = false
    for (let i = 0; i < spec.pellets; i++) {
      dir.set(baseDirX, baseDirY, baseDirZ)
      applySpread(spreadDeg)
      const tWorld = world.raycast(o.x, o.y, o.z, dir.x, dir.y, dir.z, spec.range, worldHit)
      const maxD = tWorld >= 0 ? tWorld : spec.range
      const n = enemies.raycast(o.x, o.y, o.z, dir.x, dir.y, dir.z, maxD, hitList, false)
      const p = pelletTargets[i]
      if (n > 0) {
        const h = hitList[0]
        p.x = h.x
        p.y = h.y
        p.z = h.z
        const crit = h.part === 'weak'
        const dmg = enemies.applyDamage(h.unit, spec.damage * damageMult, {
          part: h.part,
          weak: h.weak,
          tower: h.tower,
          dirX: dir.x,
          dirZ: dir.z,
          weapon: 'scatter'
        })
        enemies.addMark(h.unit, 1, spec.meltTime)
        if (i < 3) {
          impactPos.x = h.x
          impactPos.y = h.y
          impactPos.z = h.z
          impactNormal.x = h.nx
          impactNormal.y = h.ny
          impactNormal.z = h.nz
          vfx?.onImpact?.({ position: impactPos, normal: impactNormal, surface: crit ? 'weakpoint' : 'metal', crit, scale: 0.8 })
          reportHit(h.unit, dmg, crit, 'scatter', impactPos)
        }
        anyHit = true
      } else {
        p.x = o.x + dir.x * maxD
        p.y = o.y + dir.y * maxD
        p.z = o.z + dir.z * maxD
        if (tWorld >= 0 && i % 3 === 0) {
          impactPos.x = p.x
          impactPos.y = p.y
          impactPos.z = p.z
          impactNormal.x = worldHit.nx
          impactNormal.y = worldHit.ny
          impactNormal.z = worldHit.nz
          vfx?.onImpact?.({ position: impactPos, normal: impactNormal, surface: 'metal', scale: 0.7 })
        }
      }
    }
    tmp.set(pelletTargets[0].x, pelletTargets[0].y, pelletTargets[0].z)
    vfx?.onWeaponFire?.({ muzzlePos, muzzleQuat, targetPos: tmp, pelletTargets, kind: 'scatter' })
    if (audioLive()) audio.fireWeapon(spec.audioId)
    bloom = Math.min(4, bloom + 1.2)
    if (anyHit) addCapacitorHits(0.5)
  }

  function fireOverload() {
    const spec = WEAPONS[1]
    if (ammo[slot] < spec.overloadAmmo) {
      play('weapon_empty')
      return false
    }
    ammo[slot] -= spec.overloadAmmo
    fireCd = spec.interval
    viewmodel.getMuzzleWorld(muzzlePos)
    viewmodel.getMuzzleQuat(muzzleQuat)
    camera.getWorldDirection(dir)
    const o = rayOrigin()
    const feetY = player.position.y
    let hits = 0
    for (let i = 0; i < enemies.units.length; i++) {
      const u = enemies.units[i]
      if (!u.alive || u.dying > 0) continue
      const dx = u.x - o.x
      const dz = u.z - o.z
      const d = Math.hypot(dx, dz)
      if (d > spec.overloadRange + u.spec.radius) continue
      if (Math.abs(u.y + u.spec.height * 0.5 - (feetY + 1)) > 2.8) continue
      if (d > 0.6 && (dx * dir.x + dz * dir.z) / d < 0.72) continue
      u.stun = Math.max(u.stun, spec.overloadStun)
      u.armorMelted = 4
      const dmg = enemies.applyDamage(u, 22 * damageMult, { part: 'body', weapon: 'overload', dirX: dir.x, dirZ: dir.z })
      reportHit(u, dmg, false, 'overload', { x: u.x, y: u.y + u.spec.height * 0.5, z: u.z })
      hits++
    }
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * 0.9
      const p = pelletTargets[i]
      p.x = o.x + (dir.x * Math.cos(a) - dir.z * Math.sin(a)) * spec.overloadRange
      p.y = o.y + dir.y * spec.overloadRange - 0.2
      p.z = o.z + (dir.x * Math.sin(a) + dir.z * Math.cos(a)) * spec.overloadRange
    }
    tmp.set(pelletTargets[4].x, pelletTargets[4].y, pelletTargets[4].z)
    vfx?.onWeaponFire?.({ muzzlePos, muzzleQuat, targetPos: tmp, pelletTargets, kind: 'scatter' })
    vfx?.onSporeBurst?.({ position: tmp, radius: 2.2, distanceToPlayer: 2 })
    if (audioLive()) audio.playAltFire(spec.audioId)
    onWeaponEvent('overload', { hits })
    return true
  }

  // ---------------------------------------------------------------- 热能切割刃
  function startMelee(heavy) {
    const spec = WEAPONS[2]
    if (meleeT > 0 || fireCd > 0 || switching) return false
    meleeHeavy = heavy
    meleeT = meleeDur
    fireCd = heavy ? spec.heavyInterval : spec.interval
    // 挥砍方向必须取当帧相机朝向（dir 在上一帧开火时被改写）
    camera.getWorldDirection(dir)
    const o = rayOrigin()
    slashOrigin.copy(o).addScaledVector(dir, 0.5)
    const parry = enemies.findParryTarget(o.x, player.position.y, o.z, spec.range + 0.7, spec.parryWindow)
    let hits = 0
    if (parry) {
      parry.stun = Math.max(parry.stun, spec.parryStun)
      parry.exposed = 3.5
      parry.windup = 0
      if (parry.kind === 'drone') parry.hp = 0
      play('melee_parry')
      onWeaponEvent('parry', { unit: parry })
    }
    const n = enemies.findMeleeTargets(o.x, player.position.y, o.z, spec.range, meleeList)
    const base = (heavy ? spec.heavyDamage : spec.damage) * damageMult
    for (let i = 0; i < n && i < 3; i++) {
      const u = meleeList[i]
      if (parry && u === parry && u.kind === 'drone') {
        const dmg = enemies.applyDamage(u, 9999, { part: 'body', weapon: 'cutter' })
        reportHit(u, dmg, true, 'cutter', { x: u.x, y: u.y, z: u.z })
        hits++
        continue
      }
      const dmg = enemies.applyDamage(u, base, { part: 'body', weapon: 'cutter', dirX: dir.x, dirZ: dir.z })
      reportHit(u, dmg, false, 'cutter', { x: u.x, y: u.y + u.spec.height * 0.5, z: u.z })
      hits++
    }
    vfx?.onMeleeSlash?.({ origin: slashOrigin, quaternion: camera.quaternion, hit: hits > 0 })
    if (audioLive()) audio.fireWeapon(spec.audioId)
    if (hits > 0) play('melee_hit')
    onWeaponEvent('melee', { hits, heavy })
    return true
  }

  // ---------------------------------------------------------------- 帧更新
  function update(dt, ctx = {}) {
    clock += dt
    const spec = WEAPONS[slot]
    fireCd = Math.max(0, fireCd - dt)
    hitT = Math.max(0, hitT - dt)
    bloom = Math.max(0, bloom - dt * 6)

    const fireDown = enabled && input.buttonDown(0)
    const firePressed = enabled && input.buttonPressed(0)
    const adsDown = enabled && input.buttonDown(2)
    const altPressed = enabled && (input.wasPressed('KeyV') || input.buttonPressed(1))

    if (enabled) {
      if (input.wasPressed('Digit1')) setSlot(0)
      else if (input.wasPressed('Digit2')) setSlot(1)
      else if (input.wasPressed('Digit3')) setSlot(2)
      else if (input.mouse.wheel !== 0) setSlot((slot + (input.mouse.wheel > 0 ? 1 : WEAPONS.length - 1)) % WEAPONS.length)
      if (input.wasPressed('KeyR')) startReload()
      if (input.wasPressed('KeyF')) {
        if (slot !== 2) {
          setSlot(2)
          meleeQueued = true
        } else {
          startMelee(false)
        }
      }
    }

    // ---- 切枪
    if (switching) {
      switchT += dt
      viewmodel.state.switchPct = Math.min(1, switchT / switchDur)
      if (switchT >= switchDur) {
        switching = false
        viewmodel.state.switchPct = 1
      }
    }

    // ---- 换弹
    if (reloading) {
      reloadT += dt
      if (reloadT >= reloadDur) finishReload()
    }

    // ---- 瞄准
    const wantAds = adsDown && !reloading && !switching && spec.kind !== 'cutter' && !ctx.sprinting
    adsBlend += ((wantAds ? 1 : 0) - adsBlend) * Math.min(1, dt * 11)
    if (wantAds && !wasAds) play('ads_focus')
    wasAds = wantAds
    player.setAds(adsBlend, spec.adsFov || 60)

    // ---- 散布
    const movePenalty = ctx.speed > 1 ? 1.1 : 0
    const airPenalty = ctx.grounded === false ? 1.8 : 0
    const hipSpread = spec.hipSpreadDeg ?? 0
    const adsSpread = spec.adsSpreadDeg ?? hipSpread
    const baseSpread = hipSpread + (adsSpread - hipSpread) * adsBlend
    // 近战武器无散布字段：归零，避免 NaN 传入 HUD 准星
    spreadDeg = spec.kind === 'cutter'
      ? 0
      : baseSpread + (movePenalty + airPenalty) * (1 - adsBlend * 0.6) + bloom * (1 - adsBlend * 0.5)

    // ---- 开火
    if (!switching && !reloading) {
      if (spec.kind === 'rail') {
        if (fireDown && fireCd <= 0) {
          if (ammo[slot] > 0) fireRail()
          else if (firePressed) {
            play('weapon_empty')
            startReload()
          } else if (reserve[slot] > 0) startReload()
        }
      } else if (spec.kind === 'scatter') {
        if ((fireDown || firePressed) && fireCd <= 0) {
          if (ammo[slot] > 0) fireScatter()
          else if (firePressed) {
            play('weapon_empty')
            startReload()
          } else if (reserve[slot] > 0) startReload()
        }
      } else if (spec.kind === 'cutter') {
        if (meleeT > 0) {
          meleeT = Math.max(0, meleeT - dt)
        } else if (meleeQueued) {
          meleeQueued = false
          startMelee(false)
        } else if (firePressed) {
          startMelee(false)
        } else if (enabled && input.buttonPressed(2)) {
          startMelee(true)
        }
      }
    } else if (reloading && firePressed && ammo[slot] > 0) {
      // 换弹中开火不打断
    }
    if (triggerHeld && !fireDown && spec.kind !== 'cutter') {
      if (audioLive()) audio.ceaseFire(spec.audioId)
    }
    triggerHeld = fireDown

    // ---- 副开火（蓄力贯穿弹 / 过载喷流）
    if (altPressed && !switching && !reloading) {
      if (spec.kind === 'rail') {
        if (capacitor >= 1 && !charging) {
          charging = true
          chargeT = 0
          play('capacitor_charge')
        } else if (capacitor < 1) {
          play('weapon_empty')
          onWeaponEvent('nopips', {})
        }
      } else if (spec.kind === 'scatter') {
        fireOverload()
      }
    }
    if (charging) {
      chargeT += dt
      viewmodel.state.charge = Math.min(1, chargeT / WEAPONS[0].pierceCharge)
      if (chargeT >= WEAPONS[0].pierceCharge) {
        charging = false
        viewmodel.state.charge = 0
        firePierce()
      }
    } else {
      viewmodel.state.charge = 0
    }

    // ---- 视模
    const vs = viewmodel.state
    vs.ads = adsBlend
    vs.reloading = reloading
    vs.reloadPct = reloading ? reloadT / reloadDur : 0
    vs.meleePct = meleeT > 0 ? 1 - meleeT / meleeDur : 0
    vs.meleeHeavy = meleeHeavy
    vs.sprinting = Boolean(ctx.sprinting)
    vs.sliding = Boolean(ctx.sliding)
    vs.speed = ctx.speed || 0
    vs.grounded = ctx.grounded !== false
    vs.recoilPitch = ctx.recoilPitch || 0
    vs.recoilRoll = ctx.recoilRoll || 0
    vs.recoilZ = ctx.recoilZ || 0
    viewmodel.update(dt, player.getYaw(), player.getPitch())
    viewmodel.setCapacitor(capacitor, WEAPONS[0].capMax)
  }

  function reset() {
    for (let i = 0; i < WEAPONS.length; i++) {
      ammo[i] = WEAPONS[i].magazine
      reserve[i] = WEAPONS[i].reserve
    }
    fireCd = 0
    reloading = false
    switching = false
    adsBlend = 0
    capacitor = 0
    capHits = 0
    charging = false
    chargeT = 0
    meleeT = 0
    meleeQueued = false
    bloom = 0
    hitT = 0
    pendingNumber = 0
    viewmodel.state.switchPct = 1
    viewmodel.state.charge = 0
    viewmodel.state.meleePct = 0
    audio?.setMeleeEquipped?.(false)
  }

  function refill() {
    for (let i = 0; i < WEAPONS.length; i++) reserve[i] = WEAPONS[i].reserve
  }

  return {
    update,
    reset,
    refill,
    setSlot,
    getSlot: () => slot,
    startReload,
    setEnabled(flag) { enabled = Boolean(flag) },
    setDamageMult(v) { damageMult = v },
    setCapSpeed(v) { capSpeed = v },
    addCapacitor(n = 1) {
      capacitor = Math.min(WEAPONS[0].capMax, capacitor + n)
      capHits = 0
    },
    /** QA / 自动化：立即开火一次 */
    triggerPrimary() {
      if (switching) return false
      const spec = WEAPONS[slot]
      if (spec.kind === 'rail') {
        if (ammo[slot] <= 0) ammo[slot] = spec.magazine
        fireCd = 0
        fireRail()
        return true
      }
      if (spec.kind === 'scatter') {
        if (ammo[slot] <= 0) ammo[slot] = spec.magazine
        fireCd = 0
        fireScatter()
        return true
      }
      meleeT = 0
      fireCd = 0
      return startMelee(false)
    },
    /** QA / 自动化：副开火 */
    triggerAlt() {
      const spec = WEAPONS[slot]
      if (spec.kind === 'rail') {
        capacitor = Math.max(1, capacitor)
        firePierce()
        return true
      }
      if (spec.kind === 'scatter') {
        if (ammo[slot] < 2) ammo[slot] = spec.magazine
        return fireOverload()
      }
      return startMelee(true)
    },
    getSnapshot(out = {}) {
      const spec = WEAPONS[slot]
      out.slot = slot
      out.name = spec.name
      out.ammo = spec.kind === 'cutter' ? 0 : ammo[slot]
      out.reserve = spec.kind === 'cutter' ? 0 : reserve[slot]
      out.reloading = reloading
      out.reloadPct = reloading ? Math.min(1, reloadT / reloadDur) : 0
      out.ads = adsBlend > 0.5
      out.spread = clamp(Number.isFinite(spreadDeg) ? spreadDeg / 9 : 0, 0, 1)
      out.capacitor = capacitor
      out.capMax = WEAPONS[0].capMax
      out.charging = charging
      out.chargePct = charging ? Math.min(1, chargeT / WEAPONS[0].pierceCharge) : 0
      out.hitmarker = hitT > 0 ? (hitCrit ? 'crit' : 'hit') : ''
      out.damageNumber = pendingNumber > 0 ? pendingNumber : 0
      out.damageNumberCrit = pendingNumberCrit
      out.melee = spec.kind === 'cutter'
      return out
    },
    /** 每帧末尾清空一次性遥测（伤害飘字只送一帧） */
    endFrame() {
      pendingNumber = 0
    },
    dispose() {}
  }
}
