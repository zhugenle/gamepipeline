/**
 * First-Person Arsenal, Viewmodel Rig & Tactical Skills (S06)
 *
 * - 3 theme weapons from `design/game_spec.json#weapons` (HX-7 pulse rifle / TF-12 thermal scatter / S-3 sentry deployer)
 * - Camera-space viewmodel: `player_arms.glb` split into left/right connected components so every weapon gets its own
 *   grip calibration (two-handed vs one-handed with the left arm tucked away) — arms are NEVER scaled on Z, so the
 *   sleeve rear always stays behind the camera near plane (zero exposed cross-section).
 * - Hitscan ballistics against the analytic collision world + bone-attached enemy hitboxes; pellets, spread, crits,
 *   resonance / molten-core bonus shots, burn, ADS, reload, weapon switch and 3 tactical skills (Q / E / F).
 * - Zero per-frame heap allocations in `update()`.
 */

import * as THREE from 'three'

const TAU = Math.PI * 2
const EMPTY = []

export const WEAPON_SPECS = [
  {
    id: 'wpn_pulse_rifle',
    name: 'HX-7 脉冲步枪',
    short: 'HX-7',
    kind: 'firearm',
    profile: 'pulse',
    rpm: 620,
    magSize: 36,
    reserve: 288,
    damage: 26,
    critMult: 1.8,
    reloadSec: 1.7,
    rangeM: 90,
    colorHex: 0x39e6d8,
    pellets: 1,
    spreadHip: 1.1,
    spreadAds: 0.14,
    resonanceEvery: 12,
    resonanceMult: 1.6,
    resonanceStagger: 0.5,
    recoil: { kickZ: 0.028, kickPitch: 0.011, kickRoll: 0.006 },
    gripMode: 'two_handed',
    hip: [0.26, -0.33, -0.3],
    ads: [0, -0.285, -0.3],
    armOffsetR: [0, 0, 0],
    armOffsetL: [0, 0, 0],
    modelOffset: [0, 0, 0],
    modelRotDeg: [0, 0, 0],
    modelScale: 1,
    hideLeftArm: false
  },
  {
    id: 'wpn_thermal_scatter',
    name: 'TF-12 热能喷火霰弹炮',
    short: 'TF-12',
    kind: 'firearm',
    profile: 'thermal',
    rpm: 86,
    magSize: 6,
    reserve: 48,
    damage: 15,
    critMult: 1.5,
    reloadSec: 2.2,
    rangeM: 26,
    colorHex: 0xffb23a,
    pellets: 8,
    spreadHip: 4.4,
    spreadAds: 2.8,
    burnDps: 6,
    burnSec: 3,
    moltenEvery: 3,
    moltenWindow: 2.5,
    moltenMult: 1.6,
    moltenRadius: 2.4,
    recoil: { kickZ: 0.06, kickPitch: 0.03, kickRoll: 0.014 },
    gripMode: 'two_handed',
    hip: [0.27, -0.36, -0.3],
    ads: [0, -0.329, -0.3],
    armOffsetR: [0, 0, 0.017],
    armOffsetL: [0, 0, 0.017],
    modelOffset: [0, 0, 0],
    modelRotDeg: [0, 0, 0],
    modelScale: 1,
    hideLeftArm: false
  },
  {
    id: 'gadget_sentry_turret',
    name: 'S-3 哨戒机枪部署器',
    short: 'S-3',
    kind: 'deployer',
    profile: 'sentry',
    rpm: 70,
    magSize: 0,
    reserve: 0,
    damage: 0,
    critMult: 1,
    reloadSec: 0,
    rangeM: 12,
    colorHex: 0xffb23a,
    pellets: 0,
    spreadHip: 0,
    spreadAds: 0,
    recoil: { kickZ: 0.02, kickPitch: 0.01, kickRoll: 0.004 },
    gripMode: 'one_handed',
    hip: [0.3, -0.44, -0.36],
    ads: [0.12, -0.4, -0.34],
    armOffsetR: [0, 0, 0],
    armOffsetL: [0, 0, 0],
    modelOffset: [0.02, 0.02, 0.16],
    modelRotDeg: [-16, 12, 6],
    modelScale: 0.5,
    hideLeftArm: true
  }
]

export const SKILL_SPECS = {
  tracker: { id: 'tracker', key: 'Q', cooldown: 12, radius: 22, revealSec: 5, larvaStagger: 0.4 },
  sentry: { id: 'sentry', key: 'E', cooldown: 1.5, range: 12, maxCount: 2, deploySec: 1.2, recallAmmo: 0.6 },
  bash: { id: 'bash', key: 'F', cooldown: 2.5, range: 2.4, damage: 45, knockback: 2.6, arcDeg: 70 }
}

const _origin = new THREE.Vector3()
const _aim = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _right = new THREE.Vector3()
const _up = new THREE.Vector3()
const _muzzle = new THREE.Vector3()
const _point = new THREE.Vector3()
const _normal = new THREE.Vector3()
const _tmp = new THREE.Vector3()
const _raycaster = new THREE.Raycaster()
const _hitBuf = []
const _worldOut = { hit: false, distance: 0, nx: 0, ny: 1, nz: 0, px: 0, py: 0, pz: 0, surface: 'metal' }

function findAncestor(obj, key) {
  let cur = obj
  while (cur) {
    if (cur.userData && cur.userData[key] !== undefined) return cur.userData[key]
    cur = cur.parent
  }
  return undefined
}

function findFirstMesh(root) {
  let found = null
  root.traverse(node => {
    if (!found && node.isMesh) found = node
  })
  return found
}

/** Splits a single-mesh GLB into its connected components (position-merged) so left/right arms can be posed apart. */
function splitMeshByComponent(mesh) {
  const geo = mesh.geometry
  const pos = geo.attributes.position
  const index = geo.index
  const triCount = index ? index.count / 3 : pos.count / 3
  const keyToId = new Map()
  const vid = new Int32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const key = pos.getX(i).toFixed(4) + ',' + pos.getY(i).toFixed(4) + ',' + pos.getZ(i).toFixed(4)
    let id = keyToId.get(key)
    if (id === undefined) {
      id = keyToId.size
      keyToId.set(key, id)
    }
    vid[i] = id
  }
  const parent = new Int32Array(keyToId.size)
  for (let i = 0; i < parent.length; i++) parent[i] = i
  const find = a => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]]
      a = parent[a]
    }
    return a
  }
  const vertOf = (t, k) => (index ? index.getX(t * 3 + k) : t * 3 + k)
  for (let t = 0; t < triCount; t++) {
    const a = find(vid[vertOf(t, 0)])
    const b = find(vid[vertOf(t, 1)])
    const c = find(vid[vertOf(t, 2)])
    if (a !== b) parent[b] = a
    if (find(a) !== find(c)) parent[c] = a
  }
  const comps = new Map()
  for (let t = 0; t < triCount; t++) {
    const r = find(vid[vertOf(t, 0)])
    let list = comps.get(r)
    if (!list) {
      list = []
      comps.set(r, list)
    }
    list.push(t)
  }
  const names = Object.keys(geo.attributes)
  const out = []
  for (const tris of comps.values()) {
    const remap = new Map()
    const buffers = {}
    for (const name of names) buffers[name] = []
    const newIndex = []
    let cx = 0
    let n = 0
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const vi = vertOf(t, k)
        let ni = remap.get(vi)
        if (ni === undefined) {
          ni = remap.size
          remap.set(vi, ni)
          cx += pos.getX(vi)
          n++
          for (const name of names) {
            const attr = geo.attributes[name]
            for (let c = 0; c < attr.itemSize; c++) buffers[name].push(attr.getComponent(vi, c))
          }
        }
        newIndex.push(ni)
      }
    }
    const g = new THREE.BufferGeometry()
    for (const name of names) {
      const attr = geo.attributes[name]
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(buffers[name]), attr.itemSize))
    }
    g.setIndex(newIndex)
    g.computeBoundingBox()
    g.computeBoundingSphere()
    g.userData = { ...(geo.userData || {}) }
    out.push({ geometry: g, tris: tris.length, cx: n > 0 ? cx / n : 0 })
  }
  return out
}

function tagViewmodelMesh(node) {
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
}

export function createWeaponSystem({
  camera,
  world,
  vfx = null,
  audio = null,
  assets = {},
  specs = WEAPON_SPECS,
  getEnemyTargets = null,
  onEnemyHit = null,
  onTracker = null,
  onSentryQuick = null,
  onBash = null,
  onDeploySentry = null,
  getPlayerYaw = () => 0
} = {}) {
  const arsenal = specs.map(s => ({ ...s, ammo: s.magSize, reserve: s.reserve, shotCount: 0 }))
  let activeIndex = 0
  let fireCooldown = 0
  let reloadTimer = 0
  let reloadTotal = 0
  let switchTimer = 0
  let switchTotal = 0
  let pendingIndex = -1
  let ads = false
  let adsBlend = 0
  let hitConfirmTimer = 0
  let hitCritFlag = false
  let lastShotTimer = 9
  let lastMoltenTime = -99
  let moltenCounter = 0
  let visible = true
  let bobPhase = 0
  let swayX = 0
  let swayY = 0
  let sprintBlend = 0
  let lowerBlend = 0
  let wallBlend = 0
  let kickZ = 0
  let kickPitch = 0
  let kickRoll = 0
  let time = 0
  const cooldown = { tracker: 0, sentry: 0, bash: 0 }
  const mods = { damageMult: 1, rpmMult: 1, reloadMult: 1, critBonus: 0, magBonus: 0, reserveMult: 1, burnMult: 1, damageByWeapon: {} }
  let trackerCooldownMult = 1

  // ---------------------------------------------------------------- viewmodel
  const root = new THREE.Group()
  root.name = 'fp_viewmodel'
  root.visible = false
  camera.add(root)

  let armL = null
  let armR = null
  const armMeshes = []
  const weaponNodes = []

  if (assets.arms) {
    const srcMesh = findFirstMesh(assets.arms)
    if (srcMesh) {
      const parts = splitMeshByComponent(srcMesh).sort((a, b) => a.cx - b.cx)
      for (const part of parts) {
        const m = new THREE.Mesh(part.geometry, srcMesh.material)
        m.name = part.cx < 0 ? 'fp_arm_l' : 'fp_arm_r'
        m.userData = { ...(srcMesh.userData || {}) }
        tagViewmodelMesh(m)
        root.add(m)
        armMeshes.push(m)
        if (part.cx < 0) armL = m
        else armR = m
      }
    }
  }

  const assetOrder = ['rifle', 'scatter', 'sentry']
  for (let i = 0; i < arsenal.length; i++) {
    const spec = arsenal[i]
    const src = assets[assetOrder[i]]
    const holder = new THREE.Group()
    holder.name = 'fp_weapon_' + spec.id
    holder.visible = false
    if (src) {
      const clone = src.clone(true)
      clone.traverse(node => {
        if (node.isMesh) {
          node.name = 'fp_weapon_' + spec.id + '_mesh'
          tagViewmodelMesh(node)
        }
      })
      holder.add(clone)
    }
    root.add(holder)
    weaponNodes.push(holder)
  }

  function muzzleSocket() {
    let found = null
    root.traverseVisible(node => {
      if (found) return
      if (typeof node.name === 'string' && node.name.startsWith('socket_muzzle')) found = node
    })
    return found
  }

  function applyHoldPose() {
    const spec = arsenal[activeIndex]
    for (let i = 0; i < weaponNodes.length; i++) weaponNodes[i].visible = i === activeIndex
    const holder = weaponNodes[activeIndex]
    holder.position.set(spec.modelOffset[0], spec.modelOffset[1], spec.modelOffset[2])
    holder.rotation.set(
      (spec.modelRotDeg[0] * Math.PI) / 180,
      (spec.modelRotDeg[1] * Math.PI) / 180,
      (spec.modelRotDeg[2] * Math.PI) / 180
    )
    holder.scale.setScalar(spec.modelScale)
    if (armR) {
      armR.position.set(spec.armOffsetR[0], spec.armOffsetR[1], spec.armOffsetR[2])
      armR.visible = true
    }
    if (armL) {
      armL.position.set(spec.armOffsetL[0], spec.armOffsetL[1], spec.armOffsetL[2])
      armL.visible = !spec.hideLeftArm
    }
  }

  applyHoldPose()

  // ---------------------------------------------------------------- helpers
  function current() {
    return arsenal[activeIndex]
  }

  function magSizeOf(spec) {
    return spec.magSize > 0 ? spec.magSize + mods.magBonus : 0
  }

  function setVisible(flag) {
    visible = Boolean(flag)
    root.visible = visible
  }

  function switchWeapon(index) {
    if (!Number.isFinite(index) || index < 0 || index >= arsenal.length || index === activeIndex) return false
    if (switchTimer > 0) return false
    pendingIndex = index
    switchTotal = 0.34
    switchTimer = switchTotal
    reloadTimer = 0
    audio?.playWeaponSwitch?.()
    return true
  }

  function startReload() {
    const spec = current()
    if (spec.kind !== 'firearm' || reloadTimer > 0 || switchTimer > 0) return false
    const mag = magSizeOf(spec)
    if (spec.ammo >= mag || spec.reserve <= 0) return false
    reloadTotal = spec.reloadSec * mods.reloadMult
    reloadTimer = reloadTotal
    audio?.playWeaponReload?.(spec.id)
    return true
  }

  function resolveHit(dir, range, spec, extra) {
    const worldHit = world.raycast(_origin, dir, range, _worldOut)
    const maxD = worldHit ? _worldOut.distance : range
    _raycaster.set(_origin, dir)
    _raycaster.near = 0
    _raycaster.far = maxD
    _hitBuf.length = 0
    const targets = getEnemyTargets ? getEnemyTargets() : EMPTY
    if (targets.length > 0) _raycaster.intersectObjects(targets, false, _hitBuf)
    const eh = _hitBuf.length > 0 ? _hitBuf[0] : null
    if (eh) {
      _point.copy(eh.point)
      if (eh.face) {
        _normal.copy(eh.face.normal)
        if (eh.object.matrixWorld) {
          _normalMat.getNormalMatrix(eh.object.matrixWorld)
          _normal.applyMatrix3(_normalMat).normalize()
        }
      } else {
        _normal.copy(dir).multiplyScalar(-1)
      }
      return { enemy: true, object: eh.object, distance: eh.distance, world: false }
    }
    if (worldHit) {
      _point.set(_worldOut.px, _worldOut.py, _worldOut.pz)
      _normal.set(_worldOut.nx, _worldOut.ny, _worldOut.nz)
      return { enemy: false, object: null, distance: _worldOut.distance, world: true }
    }
    _point.copy(_origin).addScaledVector(dir, range)
    _normal.copy(dir).multiplyScalar(-1)
    return { enemy: false, object: null, distance: range, world: false }
  }
  const _normalMat = new THREE.Matrix3()

  function fireShot() {
    const spec = current()
    if (spec.kind === 'deployer') {
      return deployFromHand()
    }
    const mag = magSizeOf(spec)
    if (spec.ammo <= 0) {
      audio?.playWeaponEmpty?.()
      startReload()
      return false
    }
    spec.ammo -= 1
    spec.shotCount += 1
    fireCooldown = 60 / (spec.rpm * mods.rpmMult)
    lastShotTimer = 0

    camera.getWorldPosition(_origin)
    camera.getWorldDirection(_aim)
    _right.setFromMatrixColumn(camera.matrixWorld, 0)
    _up.setFromMatrixColumn(camera.matrixWorld, 1)

    const spreadDeg = (adsBlend > 0.55 ? spec.spreadAds : spec.spreadHip) * (1 + sprintBlend * 0.9)
    const spreadRad = (spreadDeg * Math.PI) / 180
    const pellets = Math.max(1, spec.pellets)

    let resonance = false
    if (spec.resonanceEvery && spec.shotCount % spec.resonanceEvery === 0) resonance = true
    let molten = false
    if (spec.moltenEvery) {
      if (time - lastMoltenTime <= spec.moltenWindow) moltenCounter += 1
      else moltenCounter = 1
      lastMoltenTime = time
      if (moltenCounter >= spec.moltenEvery) {
        molten = true
        moltenCounter = 0
      }
    }

    let anyHit = false
    let anyCrit = false
    let anyKill = false
    let centerPoint = null
    let centerDist = 0

    for (let p = 0; p < pellets; p++) {
      const ang = Math.random() * TAU
      const rad = Math.sqrt(Math.random()) * spreadRad * (pellets > 1 ? 1 : 0.4)
      _dir.copy(_aim).addScaledVector(_right, Math.cos(ang) * rad).addScaledVector(_up, Math.sin(ang) * rad).normalize()
      const hit = resolveHit(_dir, spec.rangeM, spec, null)
      if (p === 0) {
        centerPoint = _point.clone()
        centerDist = hit.distance
      }
      if (hit.enemy) {
        const unit = findAncestor(hit.object, 'enemyUnit')
        const partName = hit.object.userData.partName || null
        const crit = Boolean(hit.object.userData.weakpoint)
        let damage = spec.damage * mods.damageMult * (mods.damageByWeapon[spec.id] || 1) * (crit ? spec.critMult + mods.critBonus : 1)
        if (resonance) damage *= spec.resonanceMult
        if (molten) damage *= spec.moltenMult
        const res = onEnemyHit
          ? onEnemyHit({
              object: hit.object,
              unit,
              enemyId: findAncestor(hit.object, 'enemyId'),
              partName,
              damage,
              crit,
              point: _point,
              normal: _normal,
              direction: _dir,
              weaponId: spec.id,
              stagger: resonance ? spec.resonanceStagger : 0,
              burnDps: spec.burnDps ? spec.burnDps * mods.burnMult : 0,
              burnSec: spec.burnSec || 0,
              molten,
              moltenRadius: molten ? spec.moltenRadius : 0
            })
          : null
        anyHit = true
        if (crit || res?.crit) anyCrit = true
        if (res?.killed) anyKill = true
        vfx?.onImpact?.({
          position: _point,
          normal: _normal,
          surface: hit.object.userData.surface || 'organic',
          crit,
          colorHex: spec.colorHex
        })
      } else if (hit.world) {
        vfx?.onImpact?.({ position: _point, normal: _normal, surface: 'metal', crit: false, colorHex: spec.colorHex })
      }
    }

    if (molten && centerPoint) {
      vfx?.onExplosion?.({
        position: centerPoint,
        radius: spec.moltenRadius,
        kind: 'molten_core',
        floorY: world.groundHeight(centerPoint.x, centerPoint.z),
        distanceToPlayer: centerDist
      })
    }

    const socket = muzzleSocket()
    if (socket) socket.getWorldPosition(_muzzle)
    else _muzzle.copy(_origin).addScaledVector(_aim, 0.6)
    if (!centerPoint) centerPoint = _point.clone()
    vfx?.onWeaponFire?.({
      muzzlePos: _muzzle,
      targetPos: centerPoint,
      recoil: spec.recoil,
      colorHex: spec.colorHex,
      weaponId: spec.id,
      profile: spec.profile,
      pellets
    })
    audio?.playWeaponFire?.(spec.id, { position: _origin, gain: 1 })

    kickZ = Math.min(0.09, kickZ + spec.recoil.kickZ)
    kickPitch = Math.min(0.12, kickPitch + spec.recoil.kickPitch)
    kickRoll = Math.min(0.08, kickRoll + spec.recoil.kickRoll * (Math.random() < 0.5 ? -1 : 1))

    if (anyHit) {
      hitConfirmTimer = 0.18
      hitCritFlag = anyCrit
      audio?.playHit?.({ crit: anyCrit, kill: anyKill, armorBreak: false })
    }
    return true
  }

  function deployFromHand() {
    camera.getWorldPosition(_origin)
    camera.getWorldDirection(_aim)
    const hit = world.raycast(_origin, _aim, SKILL_SPECS.sentry.range, _worldOut)
    let px
    let py
    let pz
    if (hit) {
      px = _worldOut.px
      py = _worldOut.py
      pz = _worldOut.pz
      if (_worldOut.ny < 0.6) {
        px = _origin.x + _aim.x * Math.max(2.5, _worldOut.distance - 0.6)
        pz = _origin.z + _aim.z * Math.max(2.5, _worldOut.distance - 0.6)
        py = world.groundHeight(px, pz)
      }
    } else {
      px = _origin.x + _aim.x * SKILL_SPECS.sentry.range
      pz = _origin.z + _aim.z * SKILL_SPECS.sentry.range
      py = world.groundHeight(px, pz)
    }
    const ok = onDeploySentry ? onDeploySentry({ x: px, y: py, z: pz, yaw: getPlayerYaw() }) : false
    fireCooldown = 0.5
    if (!ok) audio?.playUi?.('empty')
    return ok
  }

  function triggerTracker() {
    if (cooldown.tracker > 0) return false
    cooldown.tracker = SKILL_SPECS.tracker.cooldown * trackerCooldownMult
    camera.getWorldPosition(_origin)
    camera.getWorldDirection(_aim)
    const fx = _origin.x + _aim.x * 4.5
    const fz = _origin.z + _aim.z * 4.5
    const floorY = world.groundHeight(fx, fz)
    _point.set(fx, floorY + 0.05, fz)
    vfx?.onTrackerPing?.({
      position: _point,
      radius: 6.5,
      distanceToPlayer: 4.5,
      floorY,
      yaw: getPlayerYaw()
    })
    audio?.playTrackerPing?.()
    onTracker?.({ radius: SKILL_SPECS.tracker.radius, revealSec: SKILL_SPECS.tracker.revealSec, larvaStagger: SKILL_SPECS.tracker.larvaStagger })
    return true
  }

  function triggerSentryQuick() {
    if (cooldown.sentry > 0) return false
    const handled = onSentryQuick ? onSentryQuick({ range: SKILL_SPECS.sentry.range, maxCount: SKILL_SPECS.sentry.maxCount }) : false
    if (handled) cooldown.sentry = SKILL_SPECS.sentry.cooldown
    return handled
  }

  function triggerBash() {
    if (cooldown.bash > 0) return false
    cooldown.bash = SKILL_SPECS.bash.cooldown
    camera.getWorldPosition(_origin)
    camera.getWorldDirection(_aim)
    const hitCount = onBash
      ? onBash({
          origin: _origin,
          direction: _aim,
          yaw: getPlayerYaw(),
          range: SKILL_SPECS.bash.range,
          arcDeg: SKILL_SPECS.bash.arcDeg,
          damage: SKILL_SPECS.bash.damage * mods.damageMult,
          knockback: SKILL_SPECS.bash.knockback
        })
      : 0
    vfx?.onStockBash?.({ origin: _origin, quaternion: camera.quaternion, hit: hitCount > 0 })
    kickZ = Math.min(0.09, kickZ + 0.05)
    kickPitch = Math.min(0.12, kickPitch - 0.05)
    return true
  }

  // ---------------------------------------------------------------- frame
  const moveCtx = { speed: 0, sprinting: false, grounded: true, strafeSign: 0, sliding: false }

  function update(dt, ctx = null, fxStep = null) {
    time += dt
    if (ctx) {
      moveCtx.speed = ctx.speed || 0
      moveCtx.sprinting = Boolean(ctx.sprinting)
      moveCtx.grounded = ctx.grounded !== false
      moveCtx.strafeSign = ctx.strafeSign || 0
      moveCtx.sliding = Boolean(ctx.sliding)
    }
    fireCooldown = Math.max(0, fireCooldown - dt)
    cooldown.tracker = Math.max(0, cooldown.tracker - dt)
    cooldown.sentry = Math.max(0, cooldown.sentry - dt)
    cooldown.bash = Math.max(0, cooldown.bash - dt)
    lastShotTimer += dt
    if (hitConfirmTimer > 0) {
      hitConfirmTimer = Math.max(0, hitConfirmTimer - dt)
      if (hitConfirmTimer === 0) hitCritFlag = false
    }

    if (switchTimer > 0) {
      switchTimer -= dt
      if (pendingIndex >= 0 && switchTimer <= switchTotal * 0.5) {
        activeIndex = pendingIndex
        pendingIndex = -1
        applyHoldPose()
      }
      if (switchTimer <= 0) switchTimer = 0
    }

    if (reloadTimer > 0) {
      reloadTimer -= dt
      if (reloadTimer <= 0) {
        const spec = current()
        const mag = magSizeOf(spec)
        const need = mag - spec.ammo
        const take = Math.min(need, spec.reserve)
        spec.ammo += take
        spec.reserve -= take
        reloadTimer = 0
      }
    }

    // --- viewmodel pose ---------------------------------------------------
    const spec = current()
    const targetAds = ads && spec.kind !== 'deployer' && reloadTimer <= 0 && switchTimer <= 0 ? 1 : 0
    adsBlend += (targetAds - adsBlend) * (1 - Math.exp(-16 * dt))
    const sprintTarget = moveCtx.sprinting && moveCtx.speed > 6.5 && reloadTimer <= 0 ? 1 : 0
    sprintBlend += (sprintTarget - sprintBlend) * (1 - Math.exp(-9 * dt))
    const lowerTarget = switchTimer > 0 ? 1 : reloadTimer > 0 ? 0.55 : 0
    lowerBlend += (lowerTarget - lowerBlend) * (1 - Math.exp(-14 * dt))

    // retract when hugging geometry so the barrel never pokes through walls
    camera.getWorldPosition(_origin)
    camera.getWorldDirection(_aim)
    const wallHit = world.raycast(_origin, _aim, 0.95, _worldOut)
    const wallTarget = wallHit ? Math.min(1, Math.max(0, (0.95 - _worldOut.distance) / 0.5)) : 0
    wallBlend += (wallTarget - wallBlend) * (1 - Math.exp(-12 * dt))

    const moveFactor = Math.min(1, moveCtx.speed / 6.2)
    if (moveCtx.grounded) bobPhase += moveCtx.speed * dt * 1.75
    const bobAmp = moveFactor * (1 - adsBlend * 0.85)
    const bobX = Math.sin(bobPhase) * 0.0075 * bobAmp
    const bobY = Math.abs(Math.cos(bobPhase)) * 0.009 * bobAmp
    swayX += (-moveCtx.strafeSign * 0.012 - swayX) * (1 - Math.exp(-8 * dt))
    swayY += ((moveCtx.grounded ? 0 : 0.012) - swayY) * (1 - Math.exp(-8 * dt))
    const idle = Math.sin(time * 1.6) * 0.0022 * (1 - adsBlend * 0.7)

    kickZ += (0 - kickZ) * (1 - Math.exp(-18 * dt))
    kickPitch += (0 - kickPitch) * (1 - Math.exp(-16 * dt))
    kickRoll += (0 - kickRoll) * (1 - Math.exp(-16 * dt))

    const hip = spec.hip
    const adsPos = spec.ads
    let px = hip[0] + (adsPos[0] - hip[0]) * adsBlend
    let py = hip[1] + (adsPos[1] - hip[1]) * adsBlend
    let pz = hip[2] + (adsPos[2] - hip[2]) * adsBlend
    px += bobX + swayX
    py -= bobY + idle + lowerBlend * 0.16 + wallBlend * 0.05
    pz += kickZ + wallBlend * 0.1
    py -= sprintBlend * 0.05
    px -= sprintBlend * 0.05

    const fxRecoil = fxStep?.weaponRecoil || null
    const recoilZ = fxRecoil ? fxRecoil.z || 0 : 0
    root.position.set(px, py, pz + recoilZ)
    root.rotation.set(
      kickPitch + lowerBlend * 0.5 + wallBlend * 0.55 - sprintBlend * 0.12,
      swayX * 1.5 + sprintBlend * 0.35,
      kickRoll + swayX * -2.2
    )
    root.visible = visible
    root.updateMatrixWorld(true)
  }

  // ---------------------------------------------------------------- QA / HUD
  const snapshot = {
    weaponId: '',
    weaponName: '',
    weaponIndex: 0,
    ammo: 0,
    reserve: 0,
    reloading: false,
    reloadProgress: 0,
    ads: false,
    spread: 0,
    hitConfirm: false,
    hitCrit: false,
    heat: 0,
    slotLabels: arsenal.map(s => s.short),
    slotTiers: [1, 1, 1],
    skillCooldowns: { Q: 0, E: 0, F: 0 }
  }

  function getSnapshot() {
    const spec = current()
    const mag = magSizeOf(spec)
    snapshot.weaponId = spec.id
    snapshot.weaponName = spec.name
    snapshot.weaponIndex = activeIndex
    snapshot.ammo = spec.ammo
    snapshot.reserve = spec.reserve
    snapshot.reloading = reloadTimer > 0
    snapshot.reloadProgress = reloadTimer > 0 && reloadTotal > 0 ? 1 - reloadTimer / reloadTotal : 0
    snapshot.ads = adsBlend > 0.5
    snapshot.spread = spec.kind === 'firearm' ? (adsBlend > 0.55 ? spec.spreadAds : spec.spreadHip) : 0
    snapshot.hitConfirm = hitConfirmTimer > 0
    snapshot.hitCrit = hitCritFlag
    snapshot.heat = mag > 0 ? 1 - spec.ammo / mag : 0
    snapshot.skillCooldowns.Q = cooldown.tracker / SKILL_SPECS.tracker.cooldown
    snapshot.skillCooldowns.E = cooldown.sentry / SKILL_SPECS.sentry.cooldown
    snapshot.skillCooldowns.F = cooldown.bash / SKILL_SPECS.bash.cooldown
    return snapshot
  }

  function setModifiers(next = {}) {
    for (const key of Object.keys(mods)) {
      if (key === 'damageByWeapon') continue
      if (Number.isFinite(next[key])) mods[key] = next[key]
    }
    if (next.damageByWeapon && typeof next.damageByWeapon === 'object') {
      for (const id of Object.keys(next.damageByWeapon)) {
        const mult = next.damageByWeapon[id]
        if (Number.isFinite(mult) && mult > 0) mods.damageByWeapon[id] = mult
      }
    }
    for (const spec of arsenal) {
      if (spec.magSize > 0 && Number.isFinite(next.reserveMult)) {
        spec.reserve = Math.max(spec.reserve, Math.round(spec.reserve * next.reserveMult))
      }
    }
  }

  function reset() {
    mods.damageMult = 1
    mods.rpmMult = 1
    mods.reloadMult = 1
    mods.critBonus = 0
    mods.magBonus = 0
    mods.reserveMult = 1
    mods.burnMult = 1
    mods.damageByWeapon = {}
    trackerCooldownMult = 1
    for (let i = 0; i < arsenal.length; i++) {
      arsenal[i].ammo = specs[i].magSize
      arsenal[i].reserve = specs[i].reserve
      arsenal[i].shotCount = 0
    }
    activeIndex = 0
    pendingIndex = -1
    fireCooldown = 0
    reloadTimer = 0
    switchTimer = 0
    ads = false
    adsBlend = 0
    hitConfirmTimer = 0
    hitCritFlag = false
    cooldown.tracker = 0
    cooldown.sentry = 0
    cooldown.bash = 0
    moltenCounter = 0
    lastMoltenTime = -99
    kickZ = 0
    kickPitch = 0
    kickRoll = 0
    applyHoldPose()
  }

  return {
    root,
    arsenal,
    current,
    getActiveIndex: () => activeIndex,
    switchWeapon,
    startReload,
    triggerPrimary: () => {
      if (fireCooldown > 0 || reloadTimer > 0 || switchTimer > 0) return false
      return fireShot()
    },
    triggerTracker,
    triggerSentryQuick,
    triggerBash,
    setAds: flag => {
      ads = Boolean(flag)
    },
    isAds: () => ads,
    getAdsBlend: () => adsBlend,
    setVisible,
    isVisible: () => visible,
    getSnapshot,
    setModifiers,
    getCooldowns: () => cooldown,
    setTrackerCooldownMult: mult => {
      if (Number.isFinite(mult) && mult > 0) trackerCooldownMult = mult
    },
    getMuzzleWorld: out => {
      const socket = muzzleSocket()
      if (socket) return socket.getWorldPosition(out)
      camera.getWorldPosition(out)
      camera.getWorldDirection(_aim)
      return out.addScaledVector(_aim, 0.6)
    },
    reset,
    update,
    getArmMeshes: () => armMeshes,
    getWeaponNodes: () => weaponNodes
  }
}
