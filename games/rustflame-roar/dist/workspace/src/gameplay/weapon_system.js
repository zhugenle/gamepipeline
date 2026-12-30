/**
 * FPS Weapon Arsenal, First-Person Viewmodel & Tactical State Machine (S06 · 锈焰轰鸣)
 *
 * 三件武装（数值单源 = design/game_spec.json#weapons）：
 *   1. weapon_rivet_flamer_smg      双模式：铆钉连射（hitscan 曳光）/ 喷火（锥形持续伤害 + 点燃）
 *   2. weapon_sawblade_scattergun   气动锯片弹（真实弹道 + 最多 3 次弹跳寻敌 + 破盾破甲）
 *   3. gadget_fuel_arc_canister     单手蓄力投掷爆裂罐（引信 / 电弧连锁 / 火池）
 * 战术动作：枪托冲撞（F）
 *
 * 视模：player_arms.glb + 三件武器 GLB 全部挂到相机子节点；每帧调用 alignArmsToWeaponSockets
 * 把 part_arm_l / part_arm_r 的掌心插槽贴到当前武器的 socket_grip_l / socket_grip_r，
 * 单手装备自动收起左臂。腰射/ADS/后坐/换弹/切枪/贴墙收枪全部在同一相机空间内插值。
 */

import * as THREE from 'three'
import { WEAPON_CONFIGS, TACTICAL_CONFIG, VIEWMODEL_CONFIG } from './game_config.js'
import { alignArmsToWeaponSockets } from './viewmodel_grip.js'

const UP = new THREE.Vector3(0, 1, 0)

const RIVET_PROFILE = {
  kind: 'rivet', pellets: 1, fireInterval: 0, speed: 190, trailLength: 2.4, width: 0.11,
  spread: 0, muzzleScale: 0.55, petals: 4, vent: 0.36, sparks: 8, trauma: 0.12
}
const FLAME_PROFILE = { ...RIVET_PROFILE, kind: 'flame', stream: true, sparks: 3, trauma: 0.03 }
const SAW_PROFILE = {
  kind: 'saw', pellets: 1, fireInterval: 0, speed: 118, trailLength: 2.2, width: 0.16,
  spread: 0, muzzleScale: 0.85, petals: 8, vent: 0.36, sparks: 14, trauma: 0.26
}
const CANISTER_PROFILE = { ...RIVET_PROFILE, kind: 'canister', muzzleScale: 0.2, sparks: 2, trauma: 0.05 }

function findAncestorData(obj, key) {
  let cur = obj
  while (cur) {
    if (cur.userData && cur.userData[key] !== undefined) return cur.userData[key]
    cur = cur.parent
  }
  return undefined
}

function isHitTargetActive(obj) {
  let cur = obj
  while (cur) {
    if (cur.visible === false) return false
    const ud = cur.userData
    if (ud) {
      if (ud.dead === true) return false
      const unit = ud.enemyUnit
      if (unit && (unit.state === 'dead' || unit.state === 'dying' || unit.hp <= 0)) return false
      if (ud.objectiveId && ud.objectiveDestroyed === true) return false
    }
    cur = cur.parent
  }
  return true
}

function tagViewmodel(root) {
  root.traverse(node => {
    if (!node.isMesh) return
    node.castShadow = false
    node.receiveShadow = false
    node.frustumCulled = false
    node.userData = {
      ...(node.userData || {}),
      prismShadow: false,
      prismContact: false,
      shadowOptOut: true,
      contactShadowOptOut: true,
      noLOD: true
    }
  })
}

export function createWeaponSystem({
  camera,
  loader,
  vfx = null,
  audio = null,
  screenFx = null,
  mods = null,
  getTargets = () => [],
  getWallDistance = () => 99,
  getGroundHeight = () => 0,
  onHit = null,
  onFlame = null,
  onBash = null,
  onSpawnProjectile = null,
  onEvent = null
} = {}) {
  const viewmodel = new THREE.Group()
  viewmodel.name = 'fp_viewmodel'
  viewmodel.visible = false
  camera.add(viewmodel)

  let armsRoot = null
  const weaponSlots = []
  const arsenal = WEAPON_CONFIGS.map(cfg => ({
    config: cfg,
    ammo: cfg.modes ? cfg.modes.rivet.mag : cfg.fire ? cfg.fire.mag : 0,
    reserve: cfg.modes ? cfg.modes.rivet.reserve : cfg.fire ? cfg.fire.reserve : 0,
    fuel: cfg.modes ? cfg.modes.flame.fuelMax : 0,
    pressure: cfg.pressure ? cfg.pressure.full : 0,
    carry: cfg.throw ? cfg.throw.carryMax : 0,
    mode: cfg.modes ? 'rivet' : null
  }))

  let activeIndex = 0
  let ready = false
  let fireCooldown = 0
  let reloadTimer = 0
  let reloadTotal = 1
  let bashCooldown = 0
  let bashAnim = 0
  let switchTimer = 0
  let switchTotal = 1
  let ads = false
  let adsBlend = 0
  let primaryHeld = false
  let canisterCharge = 0
  let canisterCooldown = 0
  let pressureDelay = 0
  let flameActive = false
  let flameTick = 0
  let hitConfirmTimer = 0
  let hitCritFlag = false
  let swayX = 0
  let swayY = 0
  let bobTime = 0
  let wallRetract = 0
  let spreadBloom = 0
  let lastRecoil = null

  const raycaster = new THREE.Raycaster()
  const dir = new THREE.Vector3()
  const rightVec = new THREE.Vector3()
  const upVec = new THREE.Vector3()
  const muzzleWorld = new THREE.Vector3()
  const endPoint = new THREE.Vector3()
  const toTarget = new THREE.Vector3()
  const worldNormal = new THREE.Vector3()
  const normalMat = new THREE.Matrix3()
  const scratch = new THREE.Vector3()
  const posePos = new THREE.Vector3()
  const poseRot = new THREE.Vector3()
  const flameOrigin = new THREE.Vector3()
  const flameDir = new THREE.Vector3()

  function emit(type, payload) {
    onEvent?.({ type, ...payload })
  }

  function current() {
    return arsenal[activeIndex]
  }

  async function init() {
    const arms = await loader.instantiateGlb(VIEWMODEL_CONFIG.armsAsset, { defaultSurface: 'canvas' })
    armsRoot = arms.root
    armsRoot.name = 'viewmodel_arms'
    // 第一人称视模审计以「网格名 + 父节点名」判定左右手：裸 part_arm_l / part_arm_r 被父名拼接后
    // 会丢失 `_l` / `_r` 结尾信号而退化为按屏幕 X 坐标分桶（双手持枪时左臂整条落入右桶）。
    // 追加 `-mesh` 后缀让左右手按名字稳定分类，几何与握持逻辑完全不变。
    armsRoot.traverse(node => {
      if (typeof node.name !== 'string') return
      if (/^(?:part_)?arm[_-]?[lr]$/i.test(node.name)) node.name = node.name + '-mesh'
    })
    tagViewmodel(armsRoot)
    viewmodel.add(armsRoot)

    for (let i = 0; i < WEAPON_CONFIGS.length; i++) {
      const cfg = WEAPON_CONFIGS[i]
      const inst = await loader.instantiateGlb(cfg.asset, { defaultSurface: 'metal' })
      inst.root.name = 'viewmodel_weapon_' + i
      tagViewmodel(inst.root)
      inst.root.visible = i === 0
      viewmodel.add(inst.root)
      weaponSlots.push({ root: inst.root, sockets: inst.sockets || {} })
    }

    vfx?.setWeaponProfile?.('weapon_rivet_flamer_smg', RIVET_PROFILE)
    vfx?.setWeaponProfile?.('weapon_sawblade_scattergun', SAW_PROFILE)
    vfx?.setWeaponProfile?.('gadget_fuel_arc_canister', CANISTER_PROFILE)

    ready = true
    applyViewmodelPose(0, null)
  }

  function muzzleSocketName(st) {
    const cfg = st.config
    if (cfg.modes) return st.mode === 'flame' ? cfg.muzzleSockets.flame : cfg.muzzleSockets.rivet
    if (cfg.fire) return cfg.muzzleSockets.saw
    return cfg.muzzleSockets.throw
  }

  function getMuzzleWorld(out, st = current()) {
    const slot = weaponSlots[activeIndex]
    const socket = slot?.sockets?.[muzzleSocketName(st)]
    if (socket) {
      socket.getWorldPosition(out)
      return out
    }
    camera.getWorldDirection(scratch)
    return out.copy(camera.position).addScaledVector(scratch, 0.6)
  }

  function applySpread(outDir, spreadDeg) {
    if (!(spreadDeg > 0)) return outDir
    const tan = Math.tan((spreadDeg * Math.PI) / 180)
    const r = Math.sqrt(Math.random()) * tan
    const a = Math.random() * Math.PI * 2
    rightVec.setFromMatrixColumn(camera.matrixWorld, 0)
    upVec.setFromMatrixColumn(camera.matrixWorld, 1)
    outDir.addScaledVector(rightVec, Math.cos(a) * r).addScaledVector(upVec, Math.sin(a) * r).normalize()
    return outDir
  }

  function currentSpreadDeg(st) {
    const cfg = st.config
    const mode = cfg.modes?.rivet || cfg.fire || null
    if (!mode) return 0
    const adsMult = adsBlend > 0.5 ? (mode.adsSpreadMult ?? 1) : 1
    return ((mode.spreadDeg || 0) + spreadBloom) * adsMult
  }

  function registerHit(hit, st, damage, crit, direction, kind) {
    const isWeakpoint = Boolean(findAncestorData(hit.object, 'weakpoint'))
    const enemyId = findAncestorData(hit.object, 'enemyId') || null
    const partName = findAncestorData(hit.object, 'partName') || null
    const partRole = findAncestorData(hit.object, 'partRole') || null
    const objectiveId = findAncestorData(hit.object, 'objectiveId') || null
    const surface = findAncestorData(hit.object, 'surface') || 'metal'
    if (hit.face?.normal && hit.object?.matrixWorld) {
      normalMat.getNormalMatrix(hit.object.matrixWorld)
      worldNormal.copy(hit.face.normal).applyMatrix3(normalMat).normalize()
    } else {
      worldNormal.copy(direction).multiplyScalar(-1)
    }
    const effectiveCrit = Boolean(crit || isWeakpoint)
    vfx?.onImpact?.({
      position: hit.point,
      normal: worldNormal,
      surface,
      crit: effectiveCrit,
      floorY: getGroundHeight(hit.point.x, hit.point.z)
    })
    hitConfirmTimer = 0.16
    hitCritFlag = effectiveCrit
    audio?.playSpatialSfx?.(effectiveCrit ? 'headshot_crit' : 'hitmarker', null, 0.8)
    onHit?.({
      object: hit.object,
      enemyId,
      partName,
      partRole,
      objectiveId,
      point: hit.point,
      normal: worldNormal,
      direction,
      damage,
      crit: effectiveCrit,
      surface,
      weaponId: st.config.id,
      kind
    })
    return { enemyId, objectiveId }
  }

  function fireRivet(st) {
    const mode = st.config.modes.rivet
    if (st.ammo <= 0) {
      audio?.playSpatialSfx?.('weapon_empty', null, 0.7)
      startReload()
      return false
    }
    st.ammo -= 1
    fireCooldown = 60 / (mode.rpm * (mods?.fireRateMult || 1))
    spreadBloom = Math.min(2.2, spreadBloom + 0.22)

    camera.getWorldDirection(dir)
    applySpread(dir, currentSpreadDeg(st))
    raycaster.set(camera.position, dir)
    raycaster.near = 0.05
    raycaster.far = mode.rangeM
    const hits = raycaster.intersectObjects(getTargets(), true)
    const maxPierce = mods?.rivetPierce || 0
    let pierced = 0
    let stopped = false
    const damage = Math.round(mode.damage * (mods?.rivetDamageMult || 1))
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i]
      if (!h?.object || !isHitTargetActive(h.object)) continue
      const res = registerHit(h, st, damage, false, dir, 'rivet')
      if (res.enemyId && pierced < maxPierce) {
        pierced += 1
        continue
      }
      endPoint.copy(h.point)
      stopped = true
      break
    }
    if (!stopped) endPoint.copy(camera.position).addScaledVector(dir, mode.rangeM)

    getMuzzleWorld(muzzleWorld, st)
    toTarget.subVectors(endPoint, muzzleWorld)
    if (toTarget.dot(dir) < 0.35) endPoint.copy(muzzleWorld).addScaledVector(dir, 2.0)

    vfx?.onWeaponFire?.({
      muzzlePos: muzzleWorld,
      targetPos: endPoint,
      recoil: mode.recoil,
      colorHex: st.config.colorHex,
      weaponId: st.config.id,
      mode: 'rivet',
      trackMuzzle: (outPos, outQuat) => {
        getMuzzleWorld(outPos, st)
        if (outQuat) outQuat.copy(camera.quaternion)
      }
    })
    audio?.playWeaponFire?.({ weaponId: st.config.id, position: muzzleWorld, gain: 0.9, mode: 'rivet' })
    audio?.playSpatialSfx?.('shell_casing', muzzleWorld, 0.35)
    emit('fire', { weaponId: st.config.id, mode: 'rivet' })
    return true
  }

  function fireSaw(st) {
    const f = st.config.fire
    if (st.ammo <= 0) {
      audio?.playSpatialSfx?.('weapon_empty', null, 0.7)
      startReload()
      return false
    }
    if (st.pressure < st.config.pressure.costPerShot) {
      audio?.playSpatialSfx?.('saw_pressure_low', null, 0.8)
      return false
    }
    st.ammo -= 1
    st.pressure = Math.max(0, st.pressure - st.config.pressure.costPerShot)
    pressureDelay = st.config.pressure.regenDelaySec
    const lowPressure = st.pressure < st.config.pressure.costPerShot
    fireCooldown = (60 / (f.rpm * (mods?.fireRateMult || 1))) * (lowPressure ? 1.85 : 1)

    camera.getWorldDirection(dir)
    applySpread(dir, currentSpreadDeg(st))
    raycaster.set(camera.position, dir)
    raycaster.near = 0.05
    raycaster.far = f.rangeM
    const hits = raycaster.intersectObjects(getTargets(), true)
    const first = hits.find(h => h?.object && isHitTargetActive(h.object)) || null
    if (first) endPoint.copy(first.point)
    else endPoint.copy(camera.position).addScaledVector(dir, f.rangeM)

    getMuzzleWorld(muzzleWorld, st)
    vfx?.onWeaponFire?.({
      muzzlePos: muzzleWorld,
      targetPos: endPoint,
      recoil: f.recoil,
      colorHex: st.config.colorHex,
      weaponId: st.config.id,
      mode: 'saw',
      trackMuzzle: (outPos, outQuat) => {
        getMuzzleWorld(outPos, st)
        if (outQuat) outQuat.copy(camera.quaternion)
      }
    })
    audio?.playWeaponFire?.({ weaponId: st.config.id, position: muzzleWorld, gain: 1.0, mode: 'saw' })
    if (lowPressure) audio?.playSpatialSfx?.('saw_exhaust', muzzleWorld, 0.7)

    onSpawnProjectile?.({
      kind: 'saw',
      weaponId: st.config.id,
      origin: muzzleWorld,
      direction: dir,
      speedMps: f.speedMps,
      damage: f.damage,
      bounces: f.bounces + (mods?.sawBounceBonus || 0),
      bounceDamageDecay: f.bounceDamageDecay,
      bounceSeekRadiusM: f.bounceSeekRadiusM,
      shieldDamageMult: f.shieldDamageMult,
      armorPierce: f.armorPierce,
      rangeM: f.rangeM,
      colorHex: st.config.colorHex
    })
    emit('fire', { weaponId: st.config.id, mode: 'saw' })
    return true
  }

  function throwCanister(st, charge01) {
    const t = st.config.throw
    if (st.carry <= 0) {
      audio?.playSpatialSfx?.('weapon_empty', null, 0.7)
      return false
    }
    st.carry -= 1
    canisterCooldown = t.cooldownSec * (mods?.canisterCooldownMult || 1)
    fireCooldown = canisterCooldown
    camera.getWorldDirection(dir)
    getMuzzleWorld(muzzleWorld, st)
    const speed = t.minSpeedMps + (t.maxSpeedMps - t.minSpeedMps) * Math.min(1, Math.max(0, charge01))
    scratch.copy(dir).multiplyScalar(speed)
    scratch.y += 2.6 + charge01 * 1.6
    onSpawnProjectile?.({
      kind: 'canister',
      weaponId: st.config.id,
      origin: muzzleWorld,
      velocity: scratch,
      fuseSec: t.fuseSec,
      radiusM: t.radiusM,
      damageCenter: t.damageCenter,
      damageEdge: t.damageEdge,
      arcChain: {
        targets: st.config.arcChain.targets + (mods?.arcTargetBonus || 0),
        rangeM: st.config.arcChain.rangeM,
        damage: st.config.arcChain.damage,
        stunSec: st.config.arcChain.stunSec
      },
      firePool: st.config.firePool,
      bossTankMult: t.bossTankMult
    })
    audio?.playSpatialSfx?.('canister_throw', muzzleWorld, 0.9)
    emit('throw', { weaponId: st.config.id })
    return true
  }

  function fireOnce() {
    if (!ready || fireCooldown > 0 || reloadTimer > 0 || switchTimer > 0) return false
    const st = current()
    if (st.config.modes) {
      if (st.mode === 'flame') return startFlame(st)
      return fireRivet(st)
    }
    if (st.config.fire) return fireSaw(st)
    return throwCanister(st, 0.55)
  }

  function startFlame(st) {
    if (st.fuel <= 0) {
      audio?.playSpatialSfx?.('weapon_empty', null, 0.7)
      emit('flameEmpty', {})
      return false
    }
    if (!flameActive) {
      flameActive = true
      audio?.playWeaponFire?.({ weaponId: st.config.id, position: camera.position, gain: 0.8, mode: 'flame' })
      audio?.startLoop?.('player_flame', 'player_flame', camera.position, 0.7)
      emit('fire', { weaponId: st.config.id, mode: 'flame' })
    }
    return true
  }

  function stopFlame() {
    if (!flameActive) return
    flameActive = false
    audio?.stopLoop?.('player_flame')
    camera.getWorldDirection(scratch)
    vfx?.onFlamethrower?.({ active: false, origin: camera.position, direction: scratch, range: 1, coneDeg: 1, intensity: 0 })
  }

  function updateFlame(st, dt) {
    const mode = st.config.modes.flame
    const range = mode.rangeM * (mods?.flameRangeMult || 1)
    const coneDeg = mode.coneDeg
    st.fuel = Math.max(0, st.fuel - mode.fuelPerSec * dt)
    getMuzzleWorld(flameOrigin, st)
    camera.getWorldDirection(flameDir)
    const floorY = getGroundHeight(camera.position.x, camera.position.z)
    vfx?.onFlamethrower?.({ active: true, origin: flameOrigin, direction: flameDir, range, coneDeg, intensity: 1, floorY })
    flameTick -= dt
    if (flameTick <= 0) {
      flameTick = 0.1
      onFlame?.({
        origin: flameOrigin,
        direction: flameDir,
        range,
        coneDeg,
        damage: mode.dps * 0.1,
        igniteDps: mode.igniteDps,
        igniteSec: mode.igniteSec,
        weaponId: st.config.id,
        floorY
      })
    }
    if (st.fuel <= 0) stopFlame()
  }

  function startReload() {
    const st = current()
    const cfg = st.config
    if (reloadTimer > 0 || switchTimer > 0) return false
    if (cfg.modes) {
      if (st.mode === 'flame') {
        const fuelMax = cfg.modes.flame.fuelMax * (mods?.fuelMaxMult || 1)
        if (st.fuel >= fuelMax - 0.5) return false
        reloadTotal = 1.6 * (mods?.reloadMult || 1)
        reloadTimer = reloadTotal
        audio?.playSpatialSfx?.(cfg.sfx.reload, null, 0.8)
        emit('reload', { weaponId: cfg.id, kind: 'fuel' })
        return true
      }
      const mag = cfg.modes.rivet.mag
      if (st.ammo >= mag || st.reserve <= 0) return false
      reloadTotal = cfg.reloadSec * (mods?.reloadMult || 1)
      reloadTimer = reloadTotal
      audio?.playSpatialSfx?.(cfg.sfx.reload, null, 0.85)
      emit('reload', { weaponId: cfg.id, kind: 'mag' })
      return true
    }
    if (cfg.fire) {
      if (st.ammo >= cfg.fire.mag || st.reserve <= 0) return false
      reloadTotal = cfg.fire.reloadSec * (mods?.reloadMult || 1)
      reloadTimer = reloadTotal
      audio?.playSpatialSfx?.(cfg.sfx.reload, null, 0.85)
      emit('reload', { weaponId: cfg.id, kind: 'mag' })
      return true
    }
    return false
  }

  function finishReload() {
    const st = current()
    const cfg = st.config
    if (cfg.modes) {
      if (st.mode === 'flame') {
        st.fuel = cfg.modes.flame.fuelMax * (mods?.fuelMaxMult || 1)
      } else {
        const mag = cfg.modes.rivet.mag
        const taken = Math.min(mag - st.ammo, st.reserve)
        st.ammo += taken
        st.reserve -= taken
      }
    } else if (cfg.fire) {
      const taken = Math.min(cfg.fire.mag - st.ammo, st.reserve)
      st.ammo += taken
      st.reserve -= taken
    }
    emit('reloadDone', { weaponId: cfg.id })
  }

  function switchWeapon(index) {
    if (!ready) return false
    if (!Number.isInteger(index) || index < 0 || index >= arsenal.length) return false
    if (index === activeIndex) return false
    stopFlame()
    activeIndex = index
    reloadTimer = 0
    canisterCharge = 0
    switchTotal = arsenal[index].config.switchSec || 0.34
    switchTimer = switchTotal
    fireCooldown = Math.max(fireCooldown, 0.12)
    for (let i = 0; i < weaponSlots.length; i++) weaponSlots[i].root.visible = i === activeIndex
    audio?.playSpatialSfx?.('weapon_switch', null, 0.8)
    emit('switch', { weaponId: arsenal[index].config.id, index })
    return true
  }

  // Q 键「循环切换武器」：按槽位逆序轮转（1 -> 3 -> 2 -> 1），
  // 与 Digit1/2/3 直选互补，保证任意两把武器之间都能一键往返。
  function cycleWeapon() {
    return switchWeapon((activeIndex - 1 + arsenal.length) % arsenal.length)
  }

  function toggleMode() {
    const st = current()
    if (!st.config.modes) return false
    stopFlame()
    st.mode = st.mode === 'rivet' ? 'flame' : 'rivet'
    vfx?.setWeaponProfile?.(st.config.id, st.mode === 'flame' ? FLAME_PROFILE : RIVET_PROFILE)
    audio?.playSpatialSfx?.('weapon_mode_toggle', null, 0.8)
    emit('mode', { weaponId: st.config.id, mode: st.mode })
    return true
  }

  function triggerBash() {
    if (!ready || bashCooldown > 0) return false
    const t = TACTICAL_CONFIG.buttstock_bash
    bashCooldown = t.cooldownSec
    bashAnim = 0.32
    camera.getWorldDirection(dir)
    getMuzzleWorld(muzzleWorld)
    const hits = onBash?.({
      origin: camera.position,
      direction: dir,
      range: t.rangeM,
      coneDeg: t.coneDeg,
      damage: t.damage,
      knockbackM: t.knockbackM,
      shieldDamage: t.shieldDamage,
      staggerSec: t.staggerSec
    })
    vfx?.onMeleeSlash?.({ origin: muzzleWorld, quaternion: camera.quaternion, hit: Number(hits) > 0 })
    audio?.playSpatialSfx?.('buttstock_bash', null, 0.9)
    screenFx?.addTrauma?.(0.18)
    emit('bash', { hits: Number(hits) || 0 })
    return true
  }

  function setAds(flag) {
    const next = Boolean(flag)
    if (next === ads) return
    ads = next
    if (ads) audio?.playSpatialSfx?.('ads_focus', null, 0.45)
  }

  function setPrimaryHeld(flag) {
    const next = Boolean(flag)
    if (next === primaryHeld) return
    primaryHeld = next
    if (!ready) return
    const st = current()
    if (st.config.throw) {
      if (next) {
        if (st.carry > 0 && canisterCooldown <= 0) canisterCharge = 0.0001
      } else if (canisterCharge > 0) {
        const charge = Math.min(1, canisterCharge / st.config.throw.chargeSec)
        canisterCharge = 0
        if (fireCooldown <= 0 && reloadTimer <= 0 && switchTimer <= 0) throwCanister(st, charge)
      }
      return
    }
    if (!next) stopFlame()
  }

  function applyViewmodelPose(dt, moveState) {
    const st = current()
    const cfg = st.config
    const slot = weaponSlots[activeIndex]
    if (!slot || !armsRoot) return
    const k = adsBlend
    posePos.set(
      cfg.hip.pos[0] + (cfg.ads.pos[0] - cfg.hip.pos[0]) * k,
      cfg.hip.pos[1] + (cfg.ads.pos[1] - cfg.hip.pos[1]) * k,
      cfg.hip.pos[2] + (cfg.ads.pos[2] - cfg.hip.pos[2]) * k
    )
    poseRot.set(
      cfg.hip.rot[0] + (cfg.ads.rot[0] - cfg.hip.rot[0]) * k,
      cfg.hip.rot[1] + (cfg.ads.rot[1] - cfg.hip.rot[1]) * k,
      cfg.hip.rot[2] + (cfg.ads.rot[2] - cfg.hip.rot[2]) * k
    )

    const hipWeight = 1 - k * 0.85
    if (moveState) {
      const moving = moveState.sprinting || moveState.crouching ? 1 : 0.6
      bobTime += dt * (moveState.sprinting ? 11.5 : 8.2) * (moveState.grounded ? 1 : 0.25)
      posePos.x += Math.cos(bobTime * 0.5) * VIEWMODEL_CONFIG.bobAmp * hipWeight * moving
      posePos.y += Math.abs(Math.sin(bobTime)) * VIEWMODEL_CONFIG.bobAmp * 1.4 * hipWeight * moving
      if (moveState.sliding) {
        posePos.y -= 0.03 * hipWeight
        poseRot.z += 0.16 * hipWeight
      }
      poseRot.z += -0.035 * (moveState.strafeSign || 0) * hipWeight
    }
    posePos.x += swayX * hipWeight
    posePos.y += swayY * hipWeight
    poseRot.y += swayX * 1.6 * hipWeight
    poseRot.x += swayY * 1.6 * hipWeight

    if (lastRecoil) {
      poseRot.x += lastRecoil.pitch * 0.6
      poseRot.z += lastRecoil.roll * 0.6
      posePos.z += lastRecoil.z
    }

    if (reloadTimer > 0) {
      const p = 1 - reloadTimer / reloadTotal
      const dip = Math.sin(Math.min(1, p) * Math.PI)
      posePos.y -= 0.11 * dip
      poseRot.x -= 0.5 * dip
      poseRot.z += 0.25 * dip
    }
    if (switchTimer > 0) {
      const p = switchTimer / switchTotal
      const dip = p * p
      posePos.y -= 0.2 * dip
      poseRot.x -= 0.65 * dip
    }
    if (bashAnim > 0) {
      const p = bashAnim / 0.32
      const thrust = Math.sin(p * Math.PI)
      posePos.z -= 0.2 * thrust
      posePos.x -= 0.07 * thrust
      poseRot.y += 0.55 * thrust
      poseRot.z -= 0.35 * thrust
    }
    if (canisterCharge > 0) {
      const c = Math.min(1, canisterCharge / (cfg.throw?.chargeSec || 1))
      posePos.z += 0.1 * c
      posePos.y += 0.05 * c
      poseRot.x += 0.35 * c
    }
    if (wallRetract > 0) {
      posePos.z += 0.13 * wallRetract
      posePos.y -= 0.05 * wallRetract
      poseRot.x += 0.6 * wallRetract
    }

    slot.root.position.copy(posePos)
    slot.root.rotation.set(poseRot.x, poseRot.y, poseRot.z)
    alignArmsToWeaponSockets({
      armsRoot,
      weaponRoot: slot.root,
      gripProfile: cfg.gripProfile,
      gripMode: cfg.gripMode
    })
    viewmodel.updateMatrixWorld(true)
  }

  function update(dt, { moveState = null, weaponRecoil = null, lookDeltaX = 0, lookDeltaY = 0 } = {}) {
    if (!ready) return
    if (weaponRecoil) lastRecoil = weaponRecoil
    const st = current()

    fireCooldown = Math.max(0, fireCooldown - dt)
    bashCooldown = Math.max(0, bashCooldown - dt)
    bashAnim = Math.max(0, bashAnim - dt)
    switchTimer = Math.max(0, switchTimer - dt)
    canisterCooldown = Math.max(0, canisterCooldown - dt)
    spreadBloom = Math.max(0, spreadBloom - dt * 3.2)

    if (hitConfirmTimer > 0) {
      hitConfirmTimer = Math.max(0, hitConfirmTimer - dt)
      if (hitConfirmTimer === 0) hitCritFlag = false
    }

    if (reloadTimer > 0) {
      reloadTimer -= dt
      if (reloadTimer <= 0) {
        reloadTimer = 0
        finishReload()
      }
    }

    if (st.config.pressure) {
      pressureDelay = Math.max(0, pressureDelay - dt)
      if (pressureDelay <= 0 && st.pressure < st.config.pressure.full) {
        st.pressure = Math.min(st.config.pressure.full, st.pressure + st.config.pressure.regenPerSec * dt)
      }
    }

    if (st.config.throw && canisterCharge > 0 && primaryHeld) {
      canisterCharge = Math.min(st.config.throw.chargeSec, canisterCharge + dt)
    }

    if (primaryHeld && fireCooldown <= 0 && reloadTimer <= 0 && switchTimer <= 0) {
      if (st.config.modes) {
        if (st.mode === 'flame') startFlame(st)
        else fireRivet(st)
      } else if (st.config.fire) {
        fireSaw(st)
      }
    }
    if (flameActive) {
      if (primaryHeld && st.config.modes && st.mode === 'flame') updateFlame(st, dt)
      else stopFlame()
    }

    const adsTarget = ads ? (st.config.throw ? 0.6 : 1) : 0
    adsBlend += (adsTarget - adsBlend) * (1 - Math.exp(-VIEWMODEL_CONFIG.adsLerp * dt))
    const wallDist = getWallDistance()
    const retractTarget = wallDist >= VIEWMODEL_CONFIG.wallRetractStartM
      ? 0
      : Math.min(1, (VIEWMODEL_CONFIG.wallRetractStartM - wallDist) / (VIEWMODEL_CONFIG.wallRetractStartM - VIEWMODEL_CONFIG.wallRetractFullM))
    wallRetract += (retractTarget - wallRetract) * (1 - Math.exp(-16 * dt))
    swayX += (-lookDeltaX * 0.00035 - swayX) * (1 - Math.exp(-VIEWMODEL_CONFIG.swayLerp * dt))
    swayY += (lookDeltaY * 0.00035 - swayY) * (1 - Math.exp(-VIEWMODEL_CONFIG.swayLerp * dt))

    applyViewmodelPose(dt, moveState)
  }

  function reset() {
    for (let i = 0; i < arsenal.length; i++) {
      const st = arsenal[i]
      const cfg = st.config
      st.ammo = cfg.modes ? cfg.modes.rivet.mag : cfg.fire ? cfg.fire.mag : 0
      st.reserve = cfg.modes ? cfg.modes.rivet.reserve : cfg.fire ? cfg.fire.reserve : 0
      st.fuel = cfg.modes ? cfg.modes.flame.fuelMax : 0
      st.pressure = cfg.pressure ? cfg.pressure.full : 0
      st.carry = cfg.throw ? cfg.throw.carryMax : 0
      st.mode = cfg.modes ? 'rivet' : null
    }
    activeIndex = 0
    fireCooldown = 0
    reloadTimer = 0
    bashCooldown = 0
    bashAnim = 0
    switchTimer = 0
    canisterCharge = 0
    canisterCooldown = 0
    pressureDelay = 0
    ads = false
    adsBlend = 0
    primaryHeld = false
    hitConfirmTimer = 0
    hitCritFlag = false
    spreadBloom = 0
    stopFlame()
    for (let i = 0; i < weaponSlots.length; i++) weaponSlots[i].root.visible = i === 0
    vfx?.setWeaponProfile?.('weapon_rivet_flamer_smg', RIVET_PROFILE)
    applyViewmodelPose(0, null)
  }

  function refillAmmo() {
    for (let i = 0; i < arsenal.length; i++) {
      const st = arsenal[i]
      const cfg = st.config
      const mult = mods?.ammoMaxMult || 1
      if (cfg.modes) {
        st.ammo = cfg.modes.rivet.mag
        st.reserve = Math.min(Math.round(cfg.modes.rivet.reserve * mult), st.reserve + Math.round(cfg.modes.rivet.mag * 2))
        st.fuel = cfg.modes.flame.fuelMax * (mods?.fuelMaxMult || 1)
      } else if (cfg.fire) {
        st.ammo = cfg.fire.mag
        st.reserve = Math.min(Math.round(cfg.fire.reserve * mult), st.reserve + Math.round(cfg.fire.mag * 2))
        st.pressure = cfg.pressure.full
      } else if (cfg.throw) {
        st.carry = cfg.throw.carryMax
      }
    }
  }

  const snapshot = {
    weaponId: '',
    weaponName: '',
    weaponIndex: 0,
    ammo: 0,
    reserve: 0,
    magSize: 0,
    reloading: false,
    reloadProgress: 0,
    fireMode: '',
    fireModeTone: 'rivet',
    ads: false,
    adsBlend: 0,
    adsFov: 78,
    spread: 0,
    hitConfirm: false,
    hitCrit: false,
    heat: 0,
    skillCooldown: 0,
    bashCooldown: 0,
    mode: '',
    pressure: 0,
    fuel: 0,
    carry: 0
  }

  function getSnapshot() {
    const st = current()
    const cfg = st.config
    snapshot.weaponId = cfg.id
    snapshot.weaponName = cfg.name
    snapshot.weaponIndex = activeIndex
    snapshot.ads = ads
    snapshot.adsBlend = adsBlend
    snapshot.adsFov = cfg.adsFov
    snapshot.hitConfirm = hitConfirmTimer > 0
    snapshot.hitCrit = hitCritFlag
    snapshot.reloading = reloadTimer > 0
    snapshot.reloadProgress = reloadTimer > 0 ? 1 - reloadTimer / reloadTotal : 0
    snapshot.spread = Math.min(1, currentSpreadDeg(st) / 8)
    snapshot.bashCooldown = bashCooldown
    snapshot.skillCooldown = bashCooldown
    snapshot.mode = st.mode || ''
    snapshot.pressure = st.pressure
    snapshot.fuel = st.fuel
    snapshot.carry = st.carry
    if (cfg.modes) {
      snapshot.ammo = st.ammo
      snapshot.reserve = st.reserve
      snapshot.magSize = cfg.modes.rivet.mag
      snapshot.fireMode = st.mode === 'flame' ? cfg.modes.flame.label : cfg.modes.rivet.label
      snapshot.fireModeTone = st.mode === 'flame' ? 'flame' : 'rivet'
      snapshot.heat = st.mode === 'flame'
        ? st.fuel / (cfg.modes.flame.fuelMax * (mods?.fuelMaxMult || 1))
        : st.ammo / cfg.modes.rivet.mag
    } else if (cfg.fire) {
      snapshot.ammo = st.ammo
      snapshot.reserve = st.reserve
      snapshot.magSize = cfg.fire.mag
      snapshot.fireMode = cfg.fireModeLabel
      snapshot.fireModeTone = cfg.fireModeTone
      snapshot.heat = st.pressure / cfg.pressure.full
    } else {
      snapshot.ammo = st.carry
      snapshot.reserve = 0
      snapshot.magSize = cfg.throw.carryMax
      snapshot.fireMode = cfg.fireModeLabel
      snapshot.fireModeTone = cfg.fireModeTone
      snapshot.heat = st.carry / cfg.throw.carryMax
    }
    return snapshot
  }

  return {
    init,
    viewmodel,
    arsenal,
    current,
    isReady: () => ready,
    getActiveIndex: () => activeIndex,
    switchWeapon,
    cycleWeapon,
    toggleMode,
    startReload,
    triggerPrimary: () => fireOnce(),
    triggerSkill: () => triggerBash(),
    triggerBash,
    setPrimaryHeld,
    setAds,
    isAds: () => ads,
    getAdsBlend: () => adsBlend,
    getMuzzleWorld: out => getMuzzleWorld(out),
    setVisible: flag => { viewmodel.visible = Boolean(flag) },
    refillAmmo,
    getSnapshot,
    reset,
    update,
    dispose() {
      camera.remove(viewmodel)
    }
  }
}

void UP
