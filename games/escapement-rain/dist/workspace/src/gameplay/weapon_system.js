import * as THREE from 'three'
import GUN28 from '@prism/vfx/effects/GUN28'
import FBK07 from '@prism/vfx/effects/FBK07'

/**
 * S08 · Three-Weapon Combat State Machine (design/game_spec.json#weapons)
 *
 *  1  PRISM  棱镜霰弹枪「折光」  8 x 11 dmg · 9 deg fan · 0.72 s · 6/36 · 1.9 s reload
 *           折光链: a pellet that lands on a crystal / enamel surface or on an enemy refracts into
 *           a secondary beam that homes onto the nearest enemy within 6 m (x0.6, max 2 segments).
 *           右键蓄力 0.6 s -> 过载光矛 (GUN28): shield-piercing lance.
 *  2  NAILER 游丝钉枪「擒纵」    320 RPM auto · 14 dmg · 24/120 · 1.5 s reload · weak x2.5
 *           3 consecutive weak-point hits -> 擒纵锁定 (pinned 1.2 s, weak point forced open).
 *           右键蓄力 0.8 s -> 穿甲钉 (pierces shields and up to 3 targets).
 *  3  BLADE  水晶擒纵叉刃「棘爪」 45 / 80 dmg · 2.2 m · 0.45 s
 *           弹反: swinging within 0.18 s of an incoming strike reflects the projectile / cancels the
 *           strike and opens 擒纵时刻 (FBK07 slow motion, 1.5 s, refraction-chain damage +50%).
 *
 * Hit detection is fully analytic (collision_world.js + enemy_ai.js ray queries): zero mesh
 * raycasts on the gameplay path, zero per-frame allocations.
 */

export const WEAPON_DEFS = [
  {
    id: 'prism',
    kind: 'firearm',
    auto: false,
    name: 'PRISM',
    label: '折光',
    magSize: 6,
    reserve: 36,
    interval: 0.72,
    reloadSec: 1.9,
    rangeM: 26,
    falloffStart: 14,
    pellets: 8,
    spreadDeg: 9,
    damage: 11,
    chargeSec: 0.6,
    chainRange: 6,
    chainSegments: 2,
    chainPellets: 4,
    spreadHip: 0.62,
    spreadAds: 0.18
  },
  {
    id: 'nailer',
    kind: 'firearm',
    auto: true,
    name: 'NAILER',
    label: '擒纵',
    magSize: 24,
    reserve: 120,
    interval: 60 / 320,
    reloadSec: 1.5,
    rangeM: 60,
    falloffStart: 30,
    pellets: 1,
    spreadDeg: 0.5,
    damage: 14,
    chargeSec: 0.8,
    spreadHip: 0.3,
    spreadAds: 0.08
  },
  {
    id: 'blade',
    kind: 'melee',
    auto: false,
    name: 'BLADE',
    label: '棘爪',
    magSize: 0,
    reserve: 0,
    interval: 0.45,
    reloadSec: 0,
    rangeM: 2.2,
    damage: 45,
    heavyDamage: 80,
    parryWindow: 0.18,
    spreadHip: 0.2,
    spreadAds: 0.1
  }
]

export const TUNING_EFFECTS = {
  prism_cyan: { chainMult: 1, magSize: 6, rateMul: 1, pierce: false },
  prism_amber: { chainMult: 1.25, magSize: 5, rateMul: 1, pierce: false },
  prism_crimson: { chainMult: 1, magSize: 6, rateMul: 0.85, pierce: true },
  hairspring_std: { damageMul: 1, rateMul: 1 },
  hairspring_ap: { damageMul: 1.3, rateMul: 0.75 },
  blade_parry: { parryWindow: 0.18, execArmor: 12 },
  blade_exec: { parryWindow: 0.18, execArmor: 18 }
}

const MOMENT_DURATION = 1.5
const MOMENT_COOLDOWN = 15
const MOMENT_CHAIN_BONUS = 1.5
const CHAIN_BEAM_LIFE = 0.72
const UP = new THREE.Vector3(0, 1, 0)

export function createWeaponSystem({
  camera,
  vfx = null,
  audio = null,
  screenFx = null,
  level = null,
  collision = null,
  enemies = null,
  player = null,
  floorY = 0,
  onParry = null,
  onMeleeKill = null,
  onMeshHit = null
} = {}) {
  if (vfx && vfx.registerEffects) vfx.registerEffects([GUN28, FBK07])

  const arsenal = WEAPON_DEFS.map(def => ({
    def,
    id: def.id,
    kind: def.kind,
    name: def.name,
    magSize: def.magSize,
    reserveMax: def.reserve,
    ammo: def.magSize,
    reserve: def.reserve
  }))

  let activeIndex = 0
  let fireCooldown = 0
  let reloadTimer = 0
  let reloadTotal = 0
  let charge = 0
  let charging = false
  let triggerHeld = false
  let hitConfirmTimer = 0
  let hitCritFlag = false
  let lockTimer = 0
  let momentTimer = 0
  let momentCooldown = 0
  let chainCharge = 0
  let chainSegments = 0
  let chainTimer = 0
  let shotsFired = 0
  let shotsHit = 0
  let tunings = { prism: 'prism_cyan', nailer: 'hairspring_std', blade: 'blade_parry' }

  const _aim = new THREE.Vector3()
  const _right = new THREE.Vector3()
  const _upv = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  const _muzzle = new THREE.Vector3()
  const _eject = new THREE.Vector3()
  const _target = new THREE.Vector3()
  const _hitPoint = new THREE.Vector3()
  const _normal = new THREE.Vector3()
  const _toTarget = new THREE.Vector3()
  const _bladeTip = new THREE.Vector3()
  const _chainOrigin = new THREE.Vector3()
  const _anchor = new THREE.Vector3()
  const _chainA = new THREE.Vector3()
  const _chainB = new THREE.Vector3()
  const _chainC = new THREE.Vector3()
  const _chainTargets = [_chainA, _chainB, _chainC]
  const _enemyHit = { unit: null, t: 0, weak: false, part: '' }
  const _shot = {
    t: 0,
    enemy: null,
    weak: false,
    part: '',
    world: false,
    surface: 'metal',
    kind: 'ground',
    nx: 0,
    ny: 1,
    nz: 0
  }
  const _info = {
    weak: false,
    pierce: false,
    kind: 'shot',
    weaponId: 'prism',
    part: '',
    point: null,
    fromX: 0,
    fromY: 0,
    fromZ: 0
  }
  const _raycaster = new THREE.Raycaster()
  const _meshHits = []

  const snapshot = {
    weaponId: 'prism',
    weaponName: 'PRISM',
    ammo: 0,
    reserve: 0,
    magSize: 0,
    primaryAmmo: 0,
    primaryReserve: 0,
    reloading: false,
    reloadProgress: 0,
    ads: false,
    spread: 0.45,
    hitConfirm: false,
    hitCrit: false,
    heat: 0,
    locked: false,
    charging: false,
    momentMs: 0,
    momentCooldownMs: 0,
    chainCharge: 0,
    chainSegments: 0,
    chainActive: false,
    skillCooldown: 0,
    shotsFired: 0,
    shotsHit: 0
  }

  function current() {
    return arsenal[activeIndex]
  }

  function tuningOf(id) {
    return TUNING_EFFECTS[tunings[id]] || null
  }

  function setTunings(next) {
    if (!next) return
    const before = tunings
    tunings = {
      prism: TUNING_EFFECTS[next.prism] ? next.prism : 'prism_cyan',
      nailer: TUNING_EFFECTS[next.nailer] ? next.nailer : 'hairspring_std',
      blade: TUNING_EFFECTS[next.blade] ? next.blade : 'blade_parry'
    }
    const mag = TUNING_EFFECTS[tunings.prism].magSize
    if (before.prism !== tunings.prism || arsenal[0].magSize !== mag) {
      arsenal[0].magSize = mag
      arsenal[0].ammo = Math.min(arsenal[0].ammo, mag)
    }
  }

  /* ------------------------------------------------------------------ geometry helpers */

  function computeMuzzle(out) {
    if (level && level.viewmodelSocket && level.viewmodelSocket('muzzle', out)) return out
    camera.getWorldDirection(_dir)
    return out.copy(camera.position).addScaledVector(_dir, 0.55)
  }

  function buildBasis() {
    camera.getWorldDirection(_aim)
    _right.crossVectors(_aim, UP)
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0)
    _right.normalize()
    _upv.crossVectors(_right, _aim).normalize()
  }

  /** Nearest hit along a ray: analytic world first, then the enemy spheres. */
  function resolveRay(ox, oy, oz, dx, dy, dz, range) {
    let best = range
    _shot.enemy = null
    _shot.world = false
    _shot.weak = false
    _shot.part = ''
    if (collision) {
      const hit = collision.raycast(ox, oy, oz, dx, dy, dz, range)
      if (hit) {
        best = hit.t
        _shot.world = true
        _shot.surface = hit.surface
        _shot.kind = hit.kind
        _shot.nx = hit.nx
        _shot.ny = hit.ny
        _shot.nz = hit.nz
      }
    }
    if (enemies) {
      const eh = enemies.raycast(ox, oy, oz, dx, dy, dz, best, _enemyHit)
      if (eh) {
        _shot.enemy = eh.unit
        _shot.weak = eh.weak
        _shot.part = eh.part
        _shot.world = false
        best = eh.t
      }
    }
    _shot.t = best
    return _shot.enemy !== null || _shot.world
  }

  function nearestUnused(x, y, z, maxDist, exA, exB) {
    if (!enemies) return null
    const list = enemies.enemies
    let best = null
    let bestD = maxDist
    for (let i = 0; i < list.length; i++) {
      const u = list[i]
      if (!u.alive || u === exA || u === exB) continue
      const d = Math.hypot(u.position.x - x, u.position.y - y, u.position.z - z)
      if (d < bestD) {
        bestD = d
        best = u
      }
    }
    return best
  }

  /** Ray / sphere pick that can skip already-pierced units (AP nail). */
  function rayUnitExcluding(ox, oy, oz, dx, dy, dz, maxDist, exA, exB) {
    if (!enemies) return null
    const list = enemies.enemies
    let best = null
    let bestT = maxDist
    for (let i = 0; i < list.length; i++) {
      const u = list[i]
      if (!u.alive || u === exA || u === exB) continue
      const px = u.position.x - ox
      const py = u.position.y - oy
      const pz = u.position.z - oz
      const proj = px * dx + py * dy + pz * dz
      if (proj < 0 || proj > bestT + u.radius) continue
      const d2 = px * px + py * py + pz * pz - proj * proj
      const r = u.radius
      if (d2 > r * r) continue
      const t = Math.max(0, proj - Math.sqrt(r * r - d2))
      if (t < bestT) {
        bestT = t
        best = u
      }
    }
    return best
  }

  function falloff(def, t) {
    if (t <= def.falloffStart) return 1
    const span = def.rangeM - def.falloffStart
    if (span <= 0) return 1
    const k = Math.min(1, (t - def.falloffStart) / span)
    return 1 - 0.65 * k
  }

  /**
   * Applies damage through the enemy manager and folds the result into the per-shot tallies.
   * Returns the shared result record (read it before the next call).
   */
  function damage(unit, amount, weak, part, pierce, kind, weaponId, fromX, fromY, fromZ) {
    _info.weak = weak
    _info.pierce = pierce
    _info.kind = kind
    _info.weaponId = weaponId
    _info.part = part
    _info.point = _hitPoint
    _info.fromX = fromX
    _info.fromY = fromY
    _info.fromZ = fromZ
    return enemies.applyDamage(unit, amount, _info)
  }

  function confirmHit(crit) {
    hitConfirmTimer = 0.18
    if (crit) hitCritFlag = true
  }

  function clampTargetForward(minForward) {
    _toTarget.subVectors(_target, _muzzle)
    if (_toTarget.dot(_aim) < 0.35) {
      _target.copy(_muzzle).addScaledVector(_aim, Math.max(0.65, minForward))
      return true
    }
    return false
  }

  /* ------------------------------------------------------------------ refraction chain */

  function emitChain(anchor, firstUnit) {
    const def = arsenal[0].def
    const tune = TUNING_EFFECTS[tunings.prism]
    const base = def.damage * def.chainPellets * 0.6 * tune.chainMult * (momentTimer > 0 ? MOMENT_CHAIN_BONUS : 1)
    let fromX = anchor.x
    let fromY = anchor.y
    let fromZ = anchor.z
    let exA = firstUnit
    let exB = null
    let count = 0
    for (let seg = 0; seg < def.chainSegments; seg++) {
      const unit = nearestUnused(fromX, fromY, fromZ, def.chainRange, exA, exB)
      if (!unit) break
      _chainTargets[count].copy(unit.position)
      _hitPoint.copy(unit.position)
      const res = damage(unit, base, false, '', false, 'chain', 'prism', fromX, fromY, fromZ)
      if (res && res.locked) lockTimer = Math.max(lockTimer, 1.2)
      if (res && res.killed && onMeleeKill) onMeleeKill(unit, 'chain')
      fromX = unit.position.x
      fromY = unit.position.y
      fromZ = unit.position.z
      exB = exA
      exA = unit
      count++
    }
    if (!count) return 0
    for (let i = count; i < 3; i++) _chainTargets[i].copy(_chainTargets[count - 1])
    _chainOrigin.copy(anchor)
    if (vfx) {
      vfx.triggerEffect('BEM07', {
        variant: 'newton_spectrum_split',
        origin: _muzzle,
        prismPosition: _chainOrigin,
        secondaryTargets: _chainTargets,
        duration: CHAIN_BEAM_LIFE,
        beamRadius: 0.06,
        prismScale: 0.36,
        prismSpinSpeed: 4.4,
        sweepAmplitude: 0.14,
        primaryColor: tunings.prism === 'prism_amber' ? '#ffd79a' : '#b8f8ff',
        prismTint: tunings.prism === 'prism_crimson' ? '#ff4d5e' : '#2fe3a0'
      })
    }
    audio && audio.playSpatialSfx('refraction_chain', _chainOrigin, 0.85)
    chainSegments = count
    chainTimer = CHAIN_BEAM_LIFE
    chainCharge = Math.min(1, chainCharge + 0.34 * count)
    return count
  }

  /* ------------------------------------------------------------------ firearms */

  function firePrism() {
    const w = arsenal[0]
    const def = w.def
    const tune = TUNING_EFFECTS[tunings.prism]
    w.ammo = Math.max(0, w.ammo - 1)
    fireCooldown = def.interval / tune.rateMul
    shotsFired++
    buildBasis()
    computeMuzzle(_muzzle)
    const ox = camera.position.x
    const oy = camera.position.y
    const oz = camera.position.z
    const spreadRad = (def.spreadDeg * Math.PI) / 180
    let anyHit = false
    let anyWeak = false
    let anyAbsorbed = false
    let impacts = 0
    let anchorSet = false
    let anchorUnit = null
    let centerT = def.rangeM
    for (let i = 0; i < def.pellets; i++) {
      const ring = i === 0 ? 0 : Math.sqrt(i / (def.pellets - 1)) * spreadRad * (0.6 + 0.4 * Math.random())
      const angle = i * 2.39996323 + Math.random() * 0.4
      _dir.copy(_aim)
        .addScaledVector(_right, Math.cos(angle) * ring)
        .addScaledVector(_upv, Math.sin(angle) * ring)
        .normalize()
      if (!resolveRay(ox, oy, oz, _dir.x, _dir.y, _dir.z, def.rangeM)) {
        if (i === 0) centerT = def.rangeM
        continue
      }
      if (i === 0) centerT = _shot.t
      _hitPoint.set(ox + _dir.x * _shot.t, oy + _dir.y * _shot.t, oz + _dir.z * _shot.t)
      if (_shot.enemy) {
        const unit = _shot.enemy
        const res = damage(unit, def.damage * falloff(def, _shot.t), _shot.weak, _shot.part, tune.pierce, 'shot', 'prism', ox, oy, oz)
        if (res) {
          if (res.dealt > 0 || res.absorbed > 0) anyHit = true
          if (res.absorbed > 0) anyAbsorbed = true
          if (res.crit) anyWeak = true
          if (res.locked) lockTimer = Math.max(lockTimer, 1.2)
        }
        if (!anchorSet) {
          anchorSet = true
          anchorUnit = unit
          _anchor.copy(_hitPoint)
        }
        if (impacts < 3 && vfx) {
          impacts++
          _normal.copy(_dir).multiplyScalar(-1)
          vfx.onImpact({ position: _hitPoint, normal: _normal, surface: 'metal', crit: _shot.weak, chain: false, scale: 0.7, floorY })
        }
      } else {
        const refractive = _shot.surface === 'crystal' || _shot.kind === 'prop'
        if (!anchorSet && refractive) {
          anchorSet = true
          anchorUnit = null
          _anchor.copy(_hitPoint)
        }
        if (impacts < 3 && vfx) {
          impacts++
          _normal.set(_shot.nx, _shot.ny, _shot.nz)
          vfx.onImpact({ position: _hitPoint, normal: _normal, surface: _shot.surface, crit: false, chain: false, scale: 0.8, floorY })
        }
      }
    }
    _target.set(ox + _aim.x * centerT, oy + _aim.y * centerT, oz + _aim.z * centerT)
    clampTargetForward(2.0)
    const eject = level && level.viewmodelSocket ? level.viewmodelSocket('eject', _eject) : null
    if (vfx) {
      vfx.onWeaponFire({
        weaponId: 'prism',
        muzzlePos: _muzzle,
        muzzleQuat: camera.quaternion,
        targetPos: _target,
        ejectPos: eject,
        hit: anyHit,
        floorY
      })
    }
    audio && audio.playWeaponFire({ weaponPrefix: 'prism' })
    if (anyHit) {
      shotsHit++
      confirmHit(anyWeak)
      audio && audio.playSpatialSfx(anyWeak ? 'headshot_crit' : 'hitmarker', null, 0.85)
    } else if (anyAbsorbed) {
      audio && audio.playSpatialSfx('impact_metal', null, 0.7)
    }
    if (anchorSet) emitChain(_anchor, anchorUnit)
    return true
  }

  function fireNailer() {
    const w = arsenal[1]
    const def = w.def
    const tune = TUNING_EFFECTS[tunings.nailer]
    w.ammo = Math.max(0, w.ammo - 1)
    fireCooldown = def.interval / tune.rateMul
    shotsFired++
    buildBasis()
    computeMuzzle(_muzzle)
    const ox = camera.position.x
    const oy = camera.position.y
    const oz = camera.position.z
    const jitter = (def.spreadDeg * Math.PI) / 180 * (charging ? 0.2 : 1)
    _dir.copy(_aim)
      .addScaledVector(_right, (Math.random() - 0.5) * 2 * jitter)
      .addScaledVector(_upv, (Math.random() - 0.5) * 2 * jitter)
      .normalize()
    const hit = resolveRay(ox, oy, oz, _dir.x, _dir.y, _dir.z, def.rangeM)
    const t = hit ? _shot.t : def.rangeM
    _hitPoint.set(ox + _dir.x * t, oy + _dir.y * t, oz + _dir.z * t)
    let anyHit = false
    let anyWeak = false
    if (hit && _shot.enemy) {
      const res = damage(_shot.enemy, def.damage * tune.damageMul * falloff(def, t), _shot.weak, _shot.part, false, 'shot', 'nailer', ox, oy, oz)
      if (res) {
        if (res.dealt > 0 || res.absorbed > 0) anyHit = true
        if (res.crit) anyWeak = true
        if (res.locked) lockTimer = Math.max(lockTimer, 1.2)
        if (res.absorbed > 0 && !res.dealt) audio && audio.playSpatialSfx('impact_metal', null, 0.6)
      }
      if (vfx) {
        _normal.copy(_dir).multiplyScalar(-1)
        vfx.onImpact({ position: _hitPoint, normal: _normal, surface: 'metal', crit: _shot.weak, chain: false, scale: 0.6, floorY })
      }
    } else if (hit && vfx) {
      _normal.set(_shot.nx, _shot.ny, _shot.nz)
      vfx.onImpact({ position: _hitPoint, normal: _normal, surface: _shot.surface, crit: false, chain: false, scale: 0.6, floorY })
    }
    _target.copy(_hitPoint)
    clampTargetForward(2.0)
    const eject = level && level.viewmodelSocket ? level.viewmodelSocket('eject', _eject) : null
    if (vfx) {
      vfx.onWeaponFire({
        weaponId: 'nailer',
        muzzlePos: _muzzle,
        muzzleQuat: camera.quaternion,
        targetPos: _target,
        ejectPos: eject,
        hit,
        floorY
      })
    }
    audio && audio.playWeaponFire({ weaponPrefix: 'nailer' })
    if (anyHit) {
      shotsHit++
      confirmHit(anyWeak)
      audio && audio.playSpatialSfx(anyWeak ? 'headshot_crit' : 'hitmarker', null, 0.8)
    }
    return true
  }

  /** 蓄力过载光矛 (PRISM) — shield-piercing single lance. */
  function fireLance() {
    const w = arsenal[0]
    const def = w.def
    w.ammo = Math.max(0, w.ammo - 1)
    fireCooldown = (def.interval / TUNING_EFFECTS[tunings.prism].rateMul) * 1.15
    shotsFired++
    buildBasis()
    computeMuzzle(_muzzle)
    const ox = camera.position.x
    const oy = camera.position.y
    const oz = camera.position.z
    const range = 46
    const hit = resolveRay(ox, oy, oz, _aim.x, _aim.y, _aim.z, range)
    const t = hit ? _shot.t : range
    _hitPoint.set(ox + _aim.x * t, oy + _aim.y * t, oz + _aim.z * t)
    let anyHit = false
    let anyWeak = false
    if (hit && _shot.enemy) {
      const res = damage(_shot.enemy, def.damage * def.pellets * 1.6, _shot.weak, _shot.part, true, 'lance', 'prism', ox, oy, oz)
      if (res) {
        anyHit = true
        if (res.crit) anyWeak = true
        if (res.locked) lockTimer = Math.max(lockTimer, 1.2)
      }
      if (vfx) {
        _normal.copy(_aim).multiplyScalar(-1)
        vfx.onImpact({ position: _hitPoint, normal: _normal, surface: 'crystal', crit: true, chain: false, scale: 1.1, floorY })
      }
    } else if (hit && vfx) {
      _normal.set(_shot.nx, _shot.ny, _shot.nz)
      vfx.onImpact({ position: _hitPoint, normal: _normal, surface: _shot.surface, crit: true, chain: false, scale: 1.0, floorY })
    }
    _target.copy(_hitPoint)
    clampTargetForward(2.4)
    if (vfx) {
      vfx.triggerEffect('GUN28', {
        variant: 'crystal_split',
        position: _muzzle,
        target: _target,
        rayCount: 7,
        fanSpread: 0.5,
        speed: 60,
        beamWidth: 0.11,
        beamHold: 0.32,
        hueOffset: 0.44,
        hueSpan: 0.24,
        coreColor: '#eefaff',
        hdrGain: 3.2,
        glintCount: 40,
        recoil: 0.5
      })
      const eject = level && level.viewmodelSocket ? level.viewmodelSocket('eject', _eject) : null
      if (eject) {
        vfx.triggerEffect('GUN04', {
          variant: 'brass_556',
          position: eject,
          direction: _dir.set(0.86, 0.46, 0.2).normalize(),
          scale: 1.1,
          speed: 3.4,
          spread: 8,
          spin: 34,
          smoke: 0.2,
          sparkCount: 2,
          duration: 1.4,
          color: '#ffc15b'
        })
      }
    }
    screenFx && screenFx.addWeaponRecoil({ kickZ: 0.11, kickPitch: 0.095, kickRoll: 0.03 })
    screenFx && screenFx.addTrauma(0.42)
    audio && audio.playWeaponFire({ weaponPrefix: 'prism' })
    audio && audio.playSpatialSfx('ads_focus', null, 0.7)
    if (anyHit) {
      shotsHit++
      confirmHit(anyWeak)
      audio && audio.playSpatialSfx(anyWeak ? 'headshot_crit' : 'hitmarker', null, 0.95)
    }
    return true
  }

  /** 游丝张力穿甲钉 (NAILER) — pierces shields and up to three targets. */
  function fireArmorPiercingNail() {
    const w = arsenal[1]
    const def = w.def
    const tune = TUNING_EFFECTS[tunings.nailer]
    w.ammo = Math.max(0, w.ammo - 1)
    fireCooldown = (def.interval / tune.rateMul) * 2.4
    shotsFired++
    buildBasis()
    computeMuzzle(_muzzle)
    const ox = camera.position.x
    const oy = camera.position.y
    const oz = camera.position.z
    const range = def.rangeM
    const wall = collision ? collision.raycast(ox, oy, oz, _aim.x, _aim.y, _aim.z, range) : null
    const maxT = wall ? wall.t : range
    let exA = null
    let exB = null
    let anyHit = false
    let anyWeak = false
    let lastT = maxT
    for (let i = 0; i < 3; i++) {
      const unit = rayUnitExcluding(ox, oy, oz, _aim.x, _aim.y, _aim.z, lastT, exA, exB)
      if (!unit) break
      const px = unit.position.x - ox
      const py = unit.position.y - oy
      const pz = unit.position.z - oz
      const proj = Math.max(0, px * _aim.x + py * _aim.y + pz * _aim.z)
      _hitPoint.set(ox + _aim.x * proj, oy + _aim.y * proj, oz + _aim.z * proj)
      const res = damage(unit, def.damage * tune.damageMul * 4, false, '', true, 'apnail', 'nailer', ox, oy, oz)
      if (res) {
        anyHit = true
        if (res.locked) lockTimer = Math.max(lockTimer, 1.2)
      }
      if (vfx) {
        _normal.copy(_aim).multiplyScalar(-1)
        vfx.onImpact({ position: _hitPoint, normal: _normal, surface: 'metal', crit: true, chain: false, scale: 0.9, floorY })
      }
      exB = exA
      exA = unit
      lastT = proj
    }
    if (wall) {
      _hitPoint.set(ox + _aim.x * wall.t, oy + _aim.y * wall.t, oz + _aim.z * wall.t)
      if (vfx) {
        _normal.set(wall.nx, wall.ny, wall.nz)
        vfx.onImpact({ position: _hitPoint, normal: _normal, surface: wall.surface, crit: false, chain: false, scale: 0.8, floorY })
      }
    } else {
      _hitPoint.set(ox + _aim.x * range, oy + _aim.y * range, oz + _aim.z * range)
    }
    _target.copy(_hitPoint)
    clampTargetForward(2.4)
    if (vfx) {
      vfx.onWeaponFire({
        weaponId: 'nailer',
        muzzlePos: _muzzle,
        muzzleQuat: camera.quaternion,
        targetPos: _target,
        ejectPos: level && level.viewmodelSocket ? level.viewmodelSocket('eject', _eject) : null,
        hit: anyHit,
        floorY
      })
    }
    screenFx && screenFx.addTrauma(0.26)
    audio && audio.playWeaponFire({ weaponPrefix: 'nailer' })
    audio && audio.playSpatialSfx('tension_tick', null, 0.7)
    if (anyHit) {
      shotsHit++
      confirmHit(anyWeak)
      audio && audio.playSpatialSfx('hitmarker', null, 0.9)
    }
    return true
  }

  /* ------------------------------------------------------------------ melee */

  function swingBlade() {
    const def = arsenal[2].def
    const tune = TUNING_EFFECTS[tunings.blade]
    fireCooldown = def.interval
    buildBasis()
    const px = player ? player.position.x : camera.position.x
    const py = player ? player.position.y : camera.position.y - 1.6
    const pz = player ? player.position.z : camera.position.z
    const ox = camera.position.x
    const oy = camera.position.y
    const oz = camera.position.z

    // 弹反: a projectile / strike that would land inside the parry window is reflected / cancelled.
    let parried = false
    if (enemies && momentCooldown <= 0) {
      const target = enemies.parryTarget(px, py + 1.0, pz, tune.parryWindow)
      if (target) {
        parried = true
        if (target.active === true) enemies.reflectProjectile(target)
        else enemies.cancelStrike(target)
        momentTimer = MOMENT_DURATION
        momentCooldown = MOMENT_COOLDOWN
        _hitPoint.set(px + _aim.x * 1.2, py + 1.15 + _aim.y * 1.2, pz + _aim.z * 1.2)
        if (vfx) {
          vfx.triggerEffect('FBK07', {
            variant: 'chrono_gold_focus',
            position: _hitPoint,
            duration: MOMENT_DURATION,
            hitstopMs: 34,
            slowMoScale: 0.3,
            domeRadius: 4.6,
            waveStrength: 1.2,
            radialFocus: 0.8,
            chromaSplit: 0.7,
            moteCount: 60,
            primaryColor: '#ffb347',
            secondaryColor: '#8efaff',
            hdrGain: 2.2
          })
        }
        screenFx && screenFx.addTrauma(0.45)
        audio && audio.playSpatialSfx('parry', null, 1.0)
        if (onParry) onParry(target)
      }
    }

    // 斩击: nearest enemy inside the 2.2 m reach and a 70 deg forward cone.
    let bestUnit = null
    let bestD = def.rangeM
    if (enemies) {
      const list = enemies.enemies
      for (let i = 0; i < list.length; i++) {
        const u = list[i]
        if (!u.alive) continue
        const dx = u.position.x - ox
        const dy = u.position.y - oy
        const dz = u.position.z - oz
        const dist = Math.hypot(dx, dy, dz)
        const reach = def.rangeM + u.radius
        if (dist > reach || dist < 1e-3) continue
        const dot = (dx * _aim.x + dy * _aim.y + dz * _aim.z) / dist
        if (dot < 0.34) continue
        const eff = dist - u.radius
        if (eff < bestD) {
          bestD = eff
          bestUnit = u
        }
      }
    }

    let hit = false
    if (bestUnit) {
      hit = true
      const heavy = bestUnit.exposed > 0 || bestUnit.lockTimer > 0 || momentTimer > 0 || parried
      _hitPoint.copy(bestUnit.position)
      const res = damage(bestUnit, heavy ? def.heavyDamage : def.damage, false, '', true, 'melee', 'blade', ox, oy, oz)
      if (res) {
        if (res.killed && onMeleeKill) onMeleeKill(bestUnit, 'blade')
        if (res.locked) lockTimer = Math.max(lockTimer, 1.2)
      }
      confirmHit(false)
      audio && audio.playSpatialSfx(bestUnit.def && bestUnit.def.weak === 'core' ? 'blade_hit_crystal' : 'blade_hit_metal', bestUnit.position, 0.95)
    }

    const rig = level && level.getViewmodel ? level.getViewmodel() : null
    const slot = rig ? rig.slots[rig.active] : null
    if (level && level.viewmodelSocket) level.viewmodelSocket('tip', _bladeTip)
    else _bladeTip.copy(camera.position).addScaledVector(_aim, 0.8)
    if (vfx) {
      vfx.onMeleeSlash({
        origin: _bladeTip,
        quaternion: camera.quaternion,
        direction: _aim,
        hit,
        hitPoint: hit ? _hitPoint : null,
        hiltOffset: slot ? slot.base : null,
        tipOffset: slot ? slot.tip : null,
        bladeLength: slot && slot.base && slot.tip ? slot.base.distanceTo(slot.tip) * slot.holder.scale.x : 0.42
      })
    }
    if (level && level.playMeleeSwing) level.playMeleeSwing()
    audio && audio.playSpatialSfx('melee_swing', null, 0.9)
    return true
  }

  /* ------------------------------------------------------------------ public actions */

  function canFire() {
    return fireCooldown <= 0 && reloadTimer <= 0
  }

  function startReload() {
    const w = current()
    if (w.kind !== 'firearm' || reloadTimer > 0) return false
    if (w.ammo >= w.magSize || w.reserve <= 0) return false
    reloadTimer = w.def.reloadSec
    reloadTotal = w.def.reloadSec
    audio && audio.playSpatialSfx('weapon_reload', null, 0.85)
    return true
  }

  function switchWeapon(index) {
    const i = index | 0
    if (i < 0 || i >= arsenal.length || i === activeIndex) return false
    activeIndex = i
    reloadTimer = 0
    reloadTotal = 0
    charge = 0
    charging = false
    fireCooldown = 0.22
    audio && audio.playSpatialSfx('weapon_switch', null, 0.8)
    return true
  }

  /**
   * Primary action. `meshTargets` is an optional QA-only array (S06 burst captures stage a real
   * wasp mesh in front of the crosshair); the gameplay path is 100% analytic.
   */
  function triggerPrimary(meshTargets = null) {
    const w = current()
    if (w.kind === 'melee') {
      if (!canFire()) return false
      return swingBlade()
    }
    if (reloadTimer > 0) return false
    if (w.ammo <= 0) {
      startReload()
      return false
    }
    if (fireCooldown > 0) return false
    if (meshTargets && meshTargets.length && onMeshHit) {
      camera.getWorldDirection(_dir)
      _raycaster.set(camera.position, _dir)
      _raycaster.far = w.def.rangeM
      _meshHits.length = 0
      _raycaster.intersectObjects(meshTargets, true, _meshHits)
      if (_meshHits.length) {
        const first = _meshHits[0]
        onMeshHit(first.object, first.point)
      }
    }
    return w.id === 'prism' ? firePrism() : fireNailer()
  }

  /** Quick melee (F): swings the blade, equipping it first when another weapon is active. */
  function triggerMelee() {
    if (activeIndex !== 2) {
      activeIndex = 2
      reloadTimer = 0
      reloadTotal = 0
      charge = 0
      charging = false
      fireCooldown = 0.1
    }
    if (fireCooldown > 0) return false
    return swingBlade()
  }

  /** QA / instant alt-fire: skips the charge and releases the weapon's overload immediately. */
  function triggerSkill() {
    const w = current()
    if (w.kind === 'melee') {
      if (fireCooldown > 0) return false
      return swingBlade()
    }
    if (reloadTimer > 0) return false
    if (w.ammo <= 0) {
      startReload()
      return false
    }
    charge = 0
    charging = false
    return w.id === 'prism' ? fireLance() : fireArmorPiercingNail()
  }

  function setTriggerHeld(flag) {
    triggerHeld = Boolean(flag)
  }

  function setAltHeld(flag) {
    const next = Boolean(flag)
    if (next && !charging && current().kind === 'firearm' && reloadTimer <= 0 && current().ammo > 0) {
      charging = true
      charge = 0
      audio && audio.playSpatialSfx('tension_tick', null, 0.55)
    } else if (!next) {
      charging = false
      charge = 0
    }
  }

  function addAmmo(prismRounds, nailerRounds) {
    arsenal[0].reserve = Math.min(arsenal[0].reserveMax, arsenal[0].reserve + (prismRounds | 0))
    arsenal[1].reserve = Math.min(arsenal[1].reserveMax, arsenal[1].reserve + (nailerRounds | 0))
  }

  function refill() {
    for (let i = 0; i < arsenal.length; i++) {
      arsenal[i].ammo = arsenal[i].magSize
      arsenal[i].reserve = arsenal[i].reserveMax
    }
    reloadTimer = 0
    reloadTotal = 0
  }

  /* ------------------------------------------------------------------ update */

  function update(dt) {
    fireCooldown = Math.max(0, fireCooldown - dt)
    momentCooldown = Math.max(0, momentCooldown - dt)
    momentTimer = Math.max(0, momentTimer - dt)
    lockTimer = Math.max(0, lockTimer - dt)
    chainTimer = Math.max(0, chainTimer - dt)
    chainCharge = Math.max(0, chainCharge - dt * 0.12)
    if (hitConfirmTimer > 0) {
      hitConfirmTimer = Math.max(0, hitConfirmTimer - dt)
      if (hitConfirmTimer === 0) hitCritFlag = false
    }

    if (reloadTimer > 0) {
      reloadTimer -= dt
      if (reloadTimer <= 0) {
        const w = current()
        const taken = Math.min(w.magSize - w.ammo, w.reserve)
        w.ammo += taken
        w.reserve -= taken
        reloadTimer = 0
        reloadTotal = 0
      }
    }

    const w = current()
    if (w.kind === 'firearm') {
      if (triggerHeld && w.def.auto && canFire()) {
        if (w.ammo > 0) fireNailer()
        else startReload()
      }
      if (charging) {
        charge += dt
        if (charge >= w.def.chargeSec) {
          charging = false
          charge = 0
          if (w.ammo > 0) {
            if (w.id === 'prism') fireLance()
            else fireArmorPiercingNail()
          }
        }
      }
      if (w.ammo <= 0 && reloadTimer <= 0 && w.reserve > 0 && fireCooldown <= 0) startReload()
    } else {
      charging = false
      charge = 0
    }
  }

  function getSnapshot() {
    const w = current()
    snapshot.weaponId = w.id
    snapshot.weaponName = w.name
    snapshot.ammo = w.ammo
    snapshot.reserve = w.reserve
    snapshot.magSize = w.magSize
    snapshot.primaryAmmo = arsenal[0].ammo
    snapshot.primaryReserve = arsenal[0].reserve
    snapshot.reloading = reloadTimer > 0
    snapshot.reloadProgress = reloadTotal > 0 ? 1 - reloadTimer / reloadTotal : 0
    snapshot.ads = charging
    snapshot.charging = charging
    snapshot.spread = w.def.kind === 'melee' ? w.def.spreadHip : charging ? w.def.spreadAds : w.def.spreadHip
    snapshot.hitConfirm = hitConfirmTimer > 0
    snapshot.hitCrit = hitCritFlag
    snapshot.heat = charging && w.def.chargeSec > 0 ? Math.min(1, charge / w.def.chargeSec) : 0
    snapshot.locked = lockTimer > 0
    snapshot.momentMs = momentTimer * 1000
    snapshot.momentCooldownMs = momentCooldown * 1000
    snapshot.chainCharge = chainCharge
    snapshot.chainSegments = chainSegments
    snapshot.chainActive = chainTimer > 0
    snapshot.skillCooldown = momentCooldown
    snapshot.shotsFired = shotsFired
    snapshot.shotsHit = shotsHit
    return snapshot
  }

  function reset() {
    for (let i = 0; i < arsenal.length; i++) {
      arsenal[i].magSize = WEAPON_DEFS[i].magSize
      arsenal[i].ammo = arsenal[i].magSize
      arsenal[i].reserveMax = WEAPON_DEFS[i].reserve
      arsenal[i].reserve = arsenal[i].reserveMax
    }
    setTunings(tunings)
    activeIndex = 0
    fireCooldown = 0
    reloadTimer = 0
    reloadTotal = 0
    charge = 0
    charging = false
    triggerHeld = false
    hitConfirmTimer = 0
    hitCritFlag = false
    lockTimer = 0
    momentTimer = 0
    momentCooldown = 0
    chainCharge = 0
    chainSegments = 0
    chainTimer = 0
    shotsFired = 0
    shotsHit = 0
  }

  return {
    arsenal,
    current,
    switchWeapon,
    startReload,
    triggerPrimary,
    triggerMelee,
    triggerSkill,
    setTriggerHeld,
    setAltHeld,
    setAds: setAltHeld,
    isAds: () => charging,
    addAmmo,
    refill,
    setTunings,
    getTunings: () => tunings,
    getSnapshot,
    isMomentActive: () => momentTimer > 0,
    reset,
    update,
    dispose() {}
  }
}
