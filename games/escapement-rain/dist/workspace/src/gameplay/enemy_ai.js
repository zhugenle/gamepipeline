/**
 * S08 · Mechanical Swarm Flight AI + Clockwork Queen Boss (3 phases)
 *
 * design/game_spec.json#enemies is the contract:
 *   scout wasp   - hover, 0.35 s amber telegraph, banking frontal dive + 3 needles, pull-up loop
 *   aegis hornet - 6-10 m frontal advance, 120 deg hex shield (AUR01 / AUR02), ram + wax pellets
 *   mortar drone - 14-20 m range / 4-7 m altitude, parabolic shell + 1.1 s SCN04 warning + EXP01/SHK03
 *   brood        - tight formation swarm (reuses the hornet GLB at 0.55 scale, per S03 notes)
 *   queen        - P1 orbit + needle volleys + scouts, P2 ground sweeps + shockwave + mortar salvo,
 *                  P3 dive frenzy + BEM19 chain arcs + warning domains
 *
 * S03 runtime_orientation_notes compensation is applied on the inner pivot, so every actor's head
 * points along its flight / attack direction (never sideways or backwards).
 *
 * Flight model: acceleration-limited arrive steering (spring-damper feel) + banking roll from
 * lateral acceleration + hover bob + wing flutter. Zero per-frame allocations.
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'
import { markVfxMesh } from '@prism/vfx/core'
import AUR01 from '@prism/vfx/effects/AUR01'
import AUR02 from '@prism/vfx/effects/AUR02'
import BEM19 from '@prism/vfx/effects/BEM19'

const UP = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()
const _dv = new THREE.Vector3()
const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()
const _acc = new THREE.Vector3()
const _arcNodes = [new THREE.Vector3(), new THREE.Vector3()]

/** S03 runtime_orientation_notes: rotation.y that normalises each model to "forward = -Z". */
const MODEL_YAW_OFFSET = {
  wasp: -1.570796,
  mortar: -1.570796,
  hornet: -2.0071,
  brood: -2.0071,
  queen: Math.PI
}

export const ENEMY_TYPES = {
  scout: {
    asset: 'wasp',
    scale: 1.25,
    hp: 60,
    armor: 0,
    speed: 9,
    accel: 26,
    minAlt: 1.4,
    maxAlt: 9,
    radius: 0.62,
    weak: 'head',
    weakMult: 2.5,
    label: 'SCOUT WASP'
  },
  hornet: {
    asset: 'hornet',
    scale: 1.15,
    hp: 180,
    armor: 120,
    speed: 5.5,
    accel: 14,
    minAlt: 1.3,
    maxAlt: 7,
    radius: 0.85,
    weak: 'tail',
    weakMult: 2.0,
    shield: 120,
    label: 'AEGIS HORNET'
  },
  mortar: {
    asset: 'mortar',
    scale: 1.1,
    hp: 120,
    armor: 0,
    speed: 4.5,
    accel: 9,
    minAlt: 3.6,
    maxAlt: 7.4,
    radius: 0.6,
    weak: 'tail',
    weakMult: 2.0,
    label: 'MORTAR DRONE'
  },
  brood: {
    asset: 'hornet',
    scale: 0.55,
    hp: 25,
    armor: 0,
    speed: 7.5,
    accel: 22,
    minAlt: 0.9,
    maxAlt: 6,
    radius: 0.4,
    weak: 'head',
    weakMult: 1.0,
    label: 'BROOD'
  },
  queen: {
    asset: 'queen',
    scale: 2.6,
    hp: 3200,
    armor: 0,
    speed: 6.5,
    accel: 12,
    minAlt: 1.7,
    maxAlt: 9.5,
    radius: 2.2,
    weak: 'core',
    weakMult: 2.0,
    isBoss: true,
    label: 'CLOCKWORK QUEEN'
  }
}

const MAX_PROJECTILES = 56
const SHELL_GRAVITY = 14

export function createEnemyManager({
  scene,
  vfx = null,
  audio = null,
  collision,
  level = null,
  assetBase = 'assets/models/',
  floorY = 0,
  onPlayerHit = null,
  onEnemyKilled = null,
  onBossPhase = null,
  onBossSpawn = null,
  onShieldBreak = null
} = {}) {
  const units = []
  const projectiles = []
  const pendingBlasts = []
  const root = new THREE.Group()
  root.name = 'gameplay::enemies'
  scene.add(root)
  const projectileRoot = new THREE.Group()
  projectileRoot.name = 'gameplay::projectiles'
  scene.add(projectileRoot)

  const assets = {}
  let nextId = 1
  let time = 0
  let bossRef = null
  let difficulty = { hp: 1, dmg: 1, boss: 1 }
  const damageResult = { unit: null, dealt: 0, absorbed: 0, crit: false, killed: false, shieldBroken: false, locked: false }

  /* ------------------------------------------------------------------ assets */

  function compensatedBounds(asset, yawOffset) {
    const box = new THREE.Box3()
    for (const part of asset.parts) {
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox()
      box.union(part.geometry.boundingBox)
    }
    const c = Math.cos(yawOffset)
    const s = Math.sin(yawOffset)
    const out = new THREE.Box3()
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          out.expandByPoint(_v1.set(x * c + z * s, y, z * c - x * s))
        }
      }
    }
    return { model: box, view: out }
  }

  function describeAsset(asset, key) {
    const bounds = compensatedBounds(asset, MODEL_YAW_OFFSET[key] ?? 0)
    const center = bounds.model.getCenter(new THREE.Vector3())
    const size = bounds.view.getSize(new THREE.Vector3())
    return { parts: asset.parts, center, length: size.z, width: size.x, height: size.y }
  }

  async function load() {
    if (level?.getAsset) {
      for (const key of ['wasp', 'hornet', 'queen']) {
        const asset = level.getAsset(key)
        if (asset) assets[key] = describeAsset(asset, key)
      }
    }
    if (!assets.mortar) {
      const loader = createAssetLoader()
      const gltf = await loader.loadGlb(assetBase + 'hero/enemy_mortar_drone.glb', { defaultSurface: 'metal' })
      gltf.scene.updateMatrixWorld(true)
      const parts = []
      const identity = new THREE.Matrix4()
      gltf.scene.traverse(node => {
        if (!node.isMesh) return
        const geometry = node.geometry
        if (!node.matrixWorld.equals(identity)) geometry.applyMatrix4(node.matrixWorld)
        if (!geometry.boundingBox) geometry.computeBoundingBox()
        parts.push({ geometry, material: node.material })
      })
      assets.mortar = describeAsset({ parts }, 'mortar')
    }
    if (vfx?.registerEffects) vfx.registerEffects([AUR01, AUR02, BEM19])
    return true
  }

  /* ------------------------------------------------------------------ projectiles */

  const needleGeometry = new THREE.OctahedronGeometry(1, 1)
  const shellGeometry = new THREE.IcosahedronGeometry(1, 1)
  const projectileMaterials = {
    needle: new THREE.MeshBasicMaterial({ color: new THREE.Color(4.4, 2.0, 0.5) }),
    pellet: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.8, 0.55, 0.75) }),
    shell: new THREE.MeshBasicMaterial({ color: new THREE.Color(4.6, 1.25, 0.25) }),
    arc: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 3.3, 4.6) })
  }

  function acquireProjectile() {
    for (let i = 0; i < projectiles.length; i++) {
      if (!projectiles[i].active) return projectiles[i]
    }
    if (projectiles.length >= MAX_PROJECTILES) return null
    const mesh = new THREE.Mesh(needleGeometry, projectileMaterials.needle)
    mesh.rotation.order = 'YXZ'
    mesh.visible = false
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.raycast = () => {}
    markVfxMesh(mesh)
    projectileRoot.add(mesh)
    const slot = {
      active: false,
      kind: 'needle',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: 0.1,
      damage: 0,
      life: 0,
      gravity: 0,
      ownerId: 0,
      ownerType: '',
      splash: 0,
      reflected: false,
      parryable: true,
      mesh
    }
    projectiles.push(slot)
    return slot
  }

  function fireProjectile(kind, x, y, z, vx, vy, vz, damage, life, opts = {}) {
    const p = acquireProjectile()
    if (!p) return null
    p.active = true
    p.kind = kind
    p.x = x
    p.y = y
    p.z = z
    p.vx = vx
    p.vy = vy
    p.vz = vz
    p.damage = damage * difficulty.dmg
    p.life = life
    p.gravity = opts.gravity || 0
    p.ownerId = opts.ownerId || 0
    p.ownerType = opts.ownerType || ''
    p.splash = opts.splash || 0
    p.reflected = false
    p.parryable = opts.parryable !== false
    const mesh = p.mesh
    mesh.material = projectileMaterials[kind] || projectileMaterials.needle
    mesh.geometry = kind === 'shell' ? shellGeometry : needleGeometry
    if (kind === 'shell') mesh.scale.setScalar(0.2)
    else if (kind === 'pellet') mesh.scale.set(0.07, 0.07, 0.2)
    else if (kind === 'arc') mesh.scale.set(0.08, 0.08, 0.42)
    else mesh.scale.set(0.05, 0.05, 0.34)
    mesh.position.set(x, y, z)
    mesh.visible = true
    return p
  }

  function deactivateProjectile(p) {
    p.active = false
    p.mesh.visible = false
  }

  /** mode: shell (player only) | enemy (chain self-destruct) | domain (boss warning field). */
  function explodeAt(x, y, z, radius, damage, mode = 'shell') {
    _v1.set(x, y, z)
    if (vfx) {
      vfx.triggerEffect('EXP01', {
        variant: 'micro_barrel',
        position: _v1,
        radius: Math.max(1.4, radius * 0.5),
        fireColor: mode === 'enemy' ? '#ffb347' : '#ff8a2a',
        coreColor: '#fff1c4',
        sootColor: '#0c1418',
        hdrGain: 2.4,
        shardCount: 12,
        sparkCount: 34,
        trauma: 0
      })
      vfx.triggerEffect('SHK03', {
        variant: 'concrete_urban_wave',
        position: _v1,
        floorY,
        radius: Math.max(3, radius * 1.3),
        duration: 0.7,
        collarHeight: 0.7,
        dustColor: '#5d6c78',
        shadowColor: '#1c232a',
        lipColor: '#ffd9a8',
        emberColor: '#ff8a2a',
        dustOpacity: 0.55,
        pressureGain: 1.1,
        shardCount: 16,
        puffCount: 14,
        refraction: 0.8,
        trauma: 0
      })
    }
    audio?.playExplosion(_v1, 0.85)
    if (mode === 'enemy') {
      for (let i = 0; i < units.length; i++) {
        const u = units[i]
        if (!u.alive) continue
        const d = Math.hypot(u.position.x - x, u.position.y - y, u.position.z - z)
        if (d < radius) applyDamage(u, damage * (1 - (d / radius) * 0.5), { fromX: x, fromY: y, fromZ: z, kind: 'chain', pierce: true })
      }
    }
  }

  /* ------------------------------------------------------------------ units */

  function buildActor(key, scale) {
    const asset = assets[key]
    const group = new THREE.Group()
    group.name = 'enemy::' + key
    group.rotation.order = 'YXZ'
    const pivot = new THREE.Group()
    pivot.rotation.y = MODEL_YAW_OFFSET[key] ?? 0
    pivot.scale.setScalar(scale)
    const model = new THREE.Group()
    model.position.set(-asset.center.x, -asset.center.y, -asset.center.z)
    for (const part of asset.parts) {
      const mesh = new THREE.Mesh(part.geometry, part.material)
      mesh.userData.layer = 'cover'
      // Airborne actors never touch a surface. Opting them out of the Render Core contact-shadow
      // caster set keeps their moving bounds from invalidating the cached contact map every frame,
      // and `noLOD` skips the per-frame LOD tier scan (they always render at full detail).
      mesh.userData.prismContact = false
      mesh.userData.noLOD = true
      model.add(mesh)
    }
    pivot.add(model)
    group.add(pivot)
    return { group, pivot }
  }

  function spawn(type, x, y, z, opts = {}) {
    const def = ENEMY_TYPES[type]
    if (!def || !assets[def.asset]) return null
    const built = buildActor(def.asset, def.scale)
    const hpMult = def.isBoss ? difficulty.boss : difficulty.hp
    const unit = {
      id: nextId++,
      type,
      def,
      isBoss: Boolean(def.isBoss),
      hp: Math.round(def.hp * hpMult),
      maxHp: Math.round(def.hp * hpMult),
      armor: Math.round((def.armor || 0) * difficulty.hp),
      maxArmor: Math.round((def.armor || 0) * difficulty.hp),
      shield: def.shield || 0,
      shieldMax: def.shield || 0,
      shieldUp: Boolean(def.shield),
      shieldTimer: 0,
      shieldRefresh: 0,
      phase: 1,
      state: 'spawn',
      stateTimer: 0,
      alive: true,
      position: new THREE.Vector3(x, y, z),
      velocity: new THREE.Vector3(),
      facing: new THREE.Vector3(0, 0, 1),
      prevVel: new THREE.Vector3(),
      roll: 0,
      group: built.group,
      pivot: built.pivot,
      radius: def.radius,
      weakLocal: new THREE.Vector3(),
      weakRadius: 0,
      weakKind: def.weak,
      weakMode: def.weak,
      weakStreak: 0,
      lockTimer: 0,
      exposed: 0,
      exposedTotal: 0,
      punch: 0,
      minAlt: def.minAlt,
      maxAlt: def.maxAlt,
      orbitAngle: opts.orbitAngle ?? Math.random() * Math.PI * 2,
      orbitDir: Math.random() < 0.5 ? -1 : 1,
      orbitRadius: 7 + Math.random() * 3.5,
      hoverAlt: 3 + Math.random() * 2,
      attackTimer: 1.2 + Math.random() * 1.6,
      burstLeft: 0,
      burstTimer: 0,
      bob: Math.random() * 6.28,
      wingPhase: Math.random() * 6.28,
      sacHp: type === 'mortar' ? 55 : 0,
      wingHpL: 0,
      wingHpR: 0,
      summonTimer: 9,
      coreExposed: false,
      arenaAngle: Math.atan2(x, z),
      diveTarget: new THREE.Vector3(),
      home: new THREE.Vector3(x, y, z)
    }
    const a = assets[def.asset]
    const L = a.length
    const H = a.height
    if (def.weak === 'head') unit.weakLocal.set(0, H * 0.12, -L * 0.36)
    else if (def.weak === 'tail') unit.weakLocal.set(0, -H * 0.06, L * 0.38)
    else unit.weakLocal.set(0, H * 0.04, -L * 0.26)
    unit.weakLocal.multiplyScalar(def.scale)
    unit.weakRadius = Math.max(0.2, unit.radius * (def.isBoss ? 0.3 : 0.46))
    if (def.isBoss) {
      unit.wingHpL = Math.round(260 * difficulty.boss)
      unit.wingHpR = Math.round(260 * difficulty.boss)
      unit.weakMode = 'wings'
      bossRef = unit
    }
    unit.group.position.copy(unit.position)
    root.add(unit.group)
    units.push(unit)
    if (unit.isBoss) onBossSpawn?.(unit)
    return unit
  }

  function removeUnit(unit) {
    unit.alive = false
    unit.state = 'dead'
    unit.group.removeFromParent()
    if (bossRef === unit) bossRef = null
  }

  /* ------------------------------------------------------------------ damage */

  function weakWorld(unit, out) {
    return out.copy(unit.weakLocal).applyQuaternion(unit.group.quaternion).add(unit.position)
  }

  function isFrontal(unit, fromX, fromY, fromZ) {
    _v1.set(fromX - unit.position.x, fromY - unit.position.y, fromZ - unit.position.z)
    const len = _v1.length()
    if (len < 1e-4) return true
    _v1.multiplyScalar(1 / len)
    return _v1.dot(unit.facing) > 0.5
  }

  function applyDamage(unit, amount, info = {}) {
    if (!unit || !unit.alive) return null
    let dmg = amount
    const crit = Boolean(info.weak)
    const result = damageResult
    result.unit = unit
    result.dealt = 0
    result.absorbed = 0
    result.crit = crit
    result.killed = false
    result.shieldBroken = false
    result.locked = false

    // Frontal hex shield (aegis hornet): direct fire is absorbed, chain / lance / flank bypass it.
    if (unit.shieldUp && unit.shield > 0 && !info.pierce && info.kind !== 'chain') {
      const frontal = info.fromX === undefined ? true : isFrontal(unit, info.fromX, info.fromY, info.fromZ)
      if (frontal) {
        const absorbed = Math.min(unit.shield, dmg)
        unit.shield -= absorbed
        dmg = 0
        result.absorbed = absorbed
        if (vfx) {
          vfx.triggerEffect('AUR01', {
            variant: 'hex_dome_hit',
            target: unit.group,
            radius: unit.radius * 1.7,
            duration: 2.0,
            color: '#38e8ff',
            rippleColor: '#d8fbff',
            deepColor: '#05203b',
            hexScale: 10,
            rippleSpeed: 1.6,
            hdrGain: 2.6,
            sparkCount: 14,
            hitPoint: info.point || null
          })
        }
        if (unit.shield <= 0) {
          unit.shieldUp = false
          unit.shieldTimer = 9
          unit.state = 'stagger'
          unit.stateTimer = 1.6
          unit.exposed = 1.6
          unit.exposedTotal = 1.6
          result.shieldBroken = true
          if (vfx) {
            vfx.triggerEffect('AUR02', {
              variant: 'aegis_cyan_break',
              target: unit.group,
              radius: unit.radius * 1.9,
              duration: 1.4,
              breakDelay: 0.22,
              color: '#3beeff',
              warnColor: '#ff4224',
              edgeColor: '#dcfbff',
              deepColor: '#061d36',
              burstSpeed: 5.2,
              hdrGain: 2.8,
              trauma: 0.35
            })
          }
          audio?.playSpatialSfx('armor_break', unit.position, 0.95)
          onShieldBreak?.(unit)
        } else {
          audio?.playSpatialSfx('impact_metal', unit.position, 0.5)
        }
      }
    }

    if (dmg > 0) {
      if (crit) dmg *= unit.def.weakMult
      // Escapement lock: 3 consecutive weak-point hits pin the target and expose it.
      if (crit && info.weaponId === 'nailer') {
        unit.weakStreak += 1
        if (unit.weakStreak >= 3) {
          unit.weakStreak = 0
          unit.lockTimer = 1.2
          unit.exposed = Math.max(unit.exposed, 1.2)
          unit.exposedTotal = Math.max(unit.exposedTotal, 1.2)
          result.locked = true
        }
      } else if (!crit) {
        unit.weakStreak = 0
      }
      if (unit.armor > 0) {
        const take = Math.min(unit.armor, dmg)
        unit.armor -= take
        dmg -= take
      }
      unit.hp = Math.max(0, unit.hp - dmg)
      result.dealt = dmg
      unit.punch = 0.14
      if (unit.type === 'mortar' && crit) {
        unit.sacHp -= dmg
        if (unit.sacHp <= 0) unit.hp = 0
      }
      if (unit.isBoss && info.part === 'wingL') unit.wingHpL -= dmg
      if (unit.isBoss && info.part === 'wingR') unit.wingHpR -= dmg
    }

    if (unit.hp <= 0) {
      result.killed = true
      killUnit(unit, info)
    } else if (unit.isBoss) {
      checkBossPhase(unit)
    }
    return result
  }

  function killUnit(unit, info = {}) {
    const p = unit.position
    if (vfx) {
      if (unit.isBoss) {
        vfx.triggerEffect('EXP01', {
          variant: 'micro_barrel',
          position: p,
          radius: 4.5,
          fireColor: '#ff4d5e',
          coreColor: '#fff1c4',
          sootColor: '#0c1418',
          hdrGain: 2.6,
          shardCount: 30,
          sparkCount: 60,
          trauma: 0.4
        })
        vfx.triggerEffect('SHK01', {
          variant: 'energy_refract',
          position: p,
          normal: UP,
          radius: 12,
          duration: 0.7,
          color: '#ff8a9a',
          secondaryColor: '#ffb347',
          hdrGain: 2.4,
          refraction: 1.2,
          dustCount: 16,
          trauma: 0.3
        })
      } else {
        vfx.onImpact({ position: p, normal: UP, surface: 'metal', crit: true, chain: false, scale: unit.type === 'brood' ? 0.6 : 1 })
      }
    }
    audio?.playSpatialSfx('kill_confirm', p, 0.8)
    const chain = unit.type === 'mortar' && (info.weak || info.kind === 'chain')
    removeUnit(unit)
    onEnemyKilled?.({ unit, crit: Boolean(info.weak), weaponId: info.weaponId || '', kind: info.kind || '' })
    if (chain) explodeAt(p.x, p.y, p.z, 3.2, 60, 'enemy')
    if (unit.isBoss) onBossPhase?.(unit, 0)
  }

  function checkBossPhase(unit) {
    const ratio = unit.hp / unit.maxHp
    const next = ratio <= 0.33 ? 3 : ratio <= 0.66 ? 2 : 1
    if (next > unit.phase) {
      unit.phase = next
      unit.state = 'transition'
      unit.stateTimer = 1.4
      unit.weakMode = next === 1 ? 'wings' : 'core'
      unit.coreExposed = next === 3
      unit.exposed = next === 3 ? 999 : 0
      unit.exposedTotal = next === 3 ? 999 : 0
      unit.velocity.set(0, 0, 0)
      audio?.playBossRoar(unit.position, 1.0)
      audio?.playSpatialSfx('boss_phase', unit.position, 0.95)
      if (vfx) {
        vfx.triggerEffect('SHK01', {
          variant: 'energy_refract',
          position: unit.position,
          normal: UP,
          radius: 9,
          duration: 0.6,
          color: '#ff6a7a',
          secondaryColor: '#ffb347',
          hdrGain: 2.3,
          refraction: 1.1,
          dustCount: 12,
          trauma: 0.3
        })
      }
      onBossPhase?.(unit, next)
    }
  }

  /* ------------------------------------------------------------------ queries */

  /** Nearest enemy hit by a ray; the out record receives unit / t / weak / part. */
  function raycast(ox, oy, oz, dx, dy, dz, maxDist, out) {
    let best = null
    let bestT = maxDist
    let bestWeak = false
    let bestPart = ''
    for (let i = 0; i < units.length; i++) {
      const u = units[i]
      if (!u.alive) continue
      const px = u.position.x - ox
      const py = u.position.y - oy
      const pz = u.position.z - oz
      const proj = px * dx + py * dy + pz * dz
      if (proj < -u.radius || proj > bestT + u.radius) continue
      const d2 = px * px + py * py + pz * pz - proj * proj
      const r = u.radius
      if (d2 > r * r) continue
      const t = proj - Math.sqrt(r * r - d2)
      if (t < 0 || t >= bestT) continue
      bestT = t
      best = u
      bestWeak = false
      bestPart = ''
      const weakOpen = u.exposed > 0 || u.weakKind === 'head' || (u.isBoss && u.coreExposed)
      if (weakOpen) {
        weakWorld(u, _v2)
        const wx = _v2.x - ox
        const wy = _v2.y - oy
        const wz = _v2.z - oz
        const wproj = wx * dx + wy * dy + wz * dz
        const wd2 = wx * wx + wy * wy + wz * wz - wproj * wproj
        const wr = u.weakRadius
        if (wd2 <= wr * wr && wproj <= t + u.radius * 0.6) {
          bestWeak = true
          bestPart = u.weakKind
        }
      }
      if (u.isBoss && u.weakMode === 'wings') {
        const reach = u.weakRadius * 1.5
        for (let side = -1; side <= 1; side += 2) {
          _v2
            .set(side * assets.queen.width * 0.42 * u.def.scale, assets.queen.height * 0.16 * u.def.scale, 0)
            .applyQuaternion(u.group.quaternion)
            .add(u.position)
          const wx = _v2.x - ox
          const wy = _v2.y - oy
          const wz = _v2.z - oz
          const wproj = wx * dx + wy * dy + wz * dz
          const wd2 = wx * wx + wy * wy + wz * wz - wproj * wproj
          if (wd2 <= reach * reach && wproj <= t + u.radius) {
            bestWeak = true
            bestPart = side < 0 ? 'wingL' : 'wingR'
          }
        }
      }
    }
    if (!best) return null
    out.unit = best
    out.t = bestT
    out.weak = bestWeak
    out.part = bestPart
    return out
  }

  function nearest(x, y, z, maxDist, exclude = null) {
    let best = null
    let bestD = maxDist
    for (let i = 0; i < units.length; i++) {
      const u = units[i]
      if (!u.alive || u === exclude) continue
      const d = Math.hypot(u.position.x - x, u.position.y - y, u.position.z - z)
      if (d < bestD) {
        bestD = d
        best = u
      }
    }
    return best
  }

  /** Projectile / melee strike that will reach the player within the parry window. */
  function parryTarget(px, py, pz, window) {
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i]
      if (!p.active || !p.parryable || p.reflected) continue
      const rx = px - p.x
      const ry = py - p.y
      const rz = pz - p.z
      const v2 = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz
      if (v2 < 1e-4) continue
      const t = (rx * p.vx + ry * p.vy + rz * p.vz) / v2
      if (t <= 0 || t > window) continue
      const cx = p.x + p.vx * t - px
      const cy = p.y + p.vy * t - py
      const cz = p.z + p.vz * t - pz
      if (cx * cx + cy * cy + cz * cz < 1.21) return p
    }
    for (let i = 0; i < units.length; i++) {
      const u = units[i]
      if (!u.alive || (u.state !== 'strike' && u.state !== 'ram')) continue
      const d = Math.hypot(u.position.x - px, u.position.y - py, u.position.z - pz)
      if (d < u.radius + 2.6) return u
    }
    return null
  }

  /** Blade parry: send the projectile back at its owner (or the nearest enemy). */
  function reflectProjectile(p) {
    if (!p || !p.active) return null
    let owner = null
    for (let i = 0; i < units.length; i++) {
      if (units[i].alive && units[i].id === p.ownerId) {
        owner = units[i]
        break
      }
    }
    if (!owner) owner = nearest(p.x, p.y, p.z, 30)
    const speed = Math.hypot(p.vx, p.vy, p.vz) * 1.35
    if (owner) _v1.set(owner.position.x - p.x, owner.position.y - p.y, owner.position.z - p.z).normalize()
    else _v1.set(-p.vx, -p.vy, -p.vz).normalize()
    p.vx = _v1.x * speed
    p.vy = _v1.y * speed
    p.vz = _v1.z * speed
    p.reflected = true
    p.parryable = false
    p.life = 2.2
    p.gravity = 0
    p.damage *= 3
    return owner
  }

  /** Cancels a melee strike that the blade parried. */
  function cancelStrike(unit) {
    if (!unit || !unit.alive) return
    unit.state = unit.type === 'brood' ? 'swarm' : 'recover'
    unit.stateTimer = 1.2
    unit.attackTimer = 1.6
    unit.velocity.set(-unit.facing.x * 7, 2.4, -unit.facing.z * 7)
  }

  /* ------------------------------------------------------------------ flight */

  function steerTo(unit, tx, ty, tz, maxSpeed, accel, dt, arrive = 2.4) {
    const dx = tx - unit.position.x
    const dy = ty - unit.position.y
    const dz = tz - unit.position.z
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
    const speed = dist * arrive < maxSpeed ? dist * arrive : maxSpeed
    if (dist > 1e-4) _d.set((dx / dist) * speed, (dy / dist) * speed, (dz / dist) * speed)
    else _d.set(0, 0, 0)
    _dv.subVectors(_d, unit.velocity)
    const maxDv = accel * dt
    const dvLen = _dv.length()
    if (dvLen > maxDv) _dv.multiplyScalar(maxDv / dvLen)
    unit.velocity.add(_dv)
  }

  function constrain(unit) {
    const p = unit.position
    const r = Math.hypot(p.x, p.z)
    const maxR = 24.4
    if (r > maxR) {
      p.x *= maxR / r
      p.z *= maxR / r
    }
    const minR = 4.5 + unit.radius * 0.6
    if (r < minR && p.y < floorY + 8.8) {
      if (r < 1e-3) p.x = minR
      else {
        p.x *= minR / r
        p.z *= minR / r
      }
    }
    if (p.y < floorY + unit.minAlt) {
      p.y = floorY + unit.minAlt
      if (unit.velocity.y < 0) unit.velocity.y = 0
    }
    if (p.y > floorY + unit.maxAlt) {
      p.y = floorY + unit.maxAlt
      if (unit.velocity.y > 0) unit.velocity.y = 0
    }
  }

  function updateFacing(unit, dt, lookX, lookY, lookZ, playerWeight, turnRate) {
    const speed = unit.velocity.length()
    if (speed > 0.6) _d.copy(unit.velocity).multiplyScalar(1 / speed)
    else _d.copy(unit.facing)
    if (playerWeight > 0) {
      _v1.set(lookX - unit.position.x, lookY - unit.position.y, lookZ - unit.position.z)
      const len = _v1.length()
      if (len > 1e-3) {
        _v1.multiplyScalar(1 / len)
        _d.lerp(_v1, playerWeight).normalize()
      }
    }
    unit.facing.lerp(_d, 1 - Math.exp(-turnRate * dt))
    if (unit.facing.lengthSq() < 1e-6) unit.facing.copy(_d)
    unit.facing.normalize()

    // Banking roll from lateral acceleration (turning right dips the right wing).
    _acc.subVectors(unit.velocity, unit.prevVel).multiplyScalar(dt > 0 ? 1 / dt : 0)
    unit.prevVel.copy(unit.velocity)
    const rx = -unit.facing.z
    const rz = unit.facing.x
    const lateral = _acc.x * rx + _acc.z * rz
    const targetRoll = Math.max(-0.75, Math.min(0.75, -lateral * 0.055))
    unit.roll += (targetRoll - unit.roll) * (1 - Math.exp(-9 * dt))

    const yaw = Math.atan2(-unit.facing.x, -unit.facing.z)
    const pitch = Math.asin(Math.max(-1, Math.min(1, unit.facing.y)))
    const flutter = Math.sin(time * 34 + unit.wingPhase) * 0.035
    const bob = Math.sin(time * 2.3 + unit.bob) * 0.09
    unit.group.rotation.set(pitch + flutter, yaw, unit.roll)
    unit.group.position.set(unit.position.x, unit.position.y + bob, unit.position.z)
    if (unit.punch > 0) {
      unit.punch = Math.max(0, unit.punch - dt)
      unit.pivot.scale.setScalar(unit.def.scale * (1 + unit.punch * 0.9))
    }
  }

  function fireNeedles(unit, player, count, spread, damage, speed) {
    const ox = unit.position.x + unit.facing.x * unit.radius * 0.8
    const oy = unit.position.y + unit.facing.y * unit.radius * 0.8
    const oz = unit.position.z + unit.facing.z * unit.radius * 0.8
    _v1.set(player.position.x - ox, player.position.y + 1.2 - oy, player.position.z - oz).normalize()
    for (let i = 0; i < count; i++) {
      const a = count > 1 ? (i / (count - 1) - 0.5) * spread : 0
      const c = Math.cos(a)
      const s = Math.sin(a)
      const dx = _v1.x * c - _v1.z * s
      const dz = _v1.x * s + _v1.z * c
      fireProjectile('needle', ox, oy, oz, dx * speed, _v1.y * speed, dz * speed, damage, 2.4, {
        ownerId: unit.id,
        ownerType: unit.type
      })
    }
    audio?.playSpatialSfx('enemy_fire', unit.position, 0.75)
  }

  function fireShell(unit, player, lead, flight, damage) {
    const tx = player.position.x + player.velocity.x * lead
    const tz = player.position.z + player.velocity.z * lead
    const ty = collision ? collision.groundBelow(tx, tz, player.position.y + 0.5) : floorY
    const ox = unit.position.x
    const oy = unit.position.y - unit.radius * 0.4
    const oz = unit.position.z
    const vx = (tx - ox) / flight
    const vz = (tz - oz) / flight
    const vy = (ty - oy + 0.5 * SHELL_GRAVITY * flight * flight) / flight
    fireProjectile('shell', ox, oy, oz, vx, vy, vz, damage, flight, {
      gravity: SHELL_GRAVITY,
      ownerId: unit.id,
      ownerType: unit.type,
      splash: 3.2,
      parryable: false
    })
    _v2.set(tx, ty + 0.05, tz)
    if (vfx) {
      vfx.triggerEffect('SCN04', {
        variant: 'aoe_circle_warn',
        position: _v2,
        normal: UP,
        radius: 3.2,
        duration: flight,
        color: '#ff5a3c',
        secondaryColor: '#ffb347',
        hdrGain: 2.4,
        detonateFlash: true
      })
    }
    audio?.playSpatialSfx('enemy_mortar', unit.position, 0.85)
    audio?.playSpatialSfx('mortar_warning', _v2, 0.6)
  }

  /* ------------------------------------------------------------------ per-type AI */

  function updateScout(unit, dt, player) {
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z
    unit.attackTimer -= dt
    if (unit.state === 'spawn' || unit.state === 'approach') {
      unit.orbitAngle += unit.orbitDir * 0.55 * dt
      const tx = px + Math.cos(unit.orbitAngle) * unit.orbitRadius
      const tz = pz + Math.sin(unit.orbitAngle) * unit.orbitRadius
      const ty = Math.max(py + 1.6, floorY + unit.hoverAlt)
      steerTo(unit, tx, ty, tz, unit.def.speed * 0.72, unit.def.accel, dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 0.75, 6)
      if (unit.attackTimer <= 0 && Math.hypot(px - unit.position.x, pz - unit.position.z) < 16) {
        unit.state = 'telegraph'
        unit.stateTimer = 0.35
        vfx?.engine?.pools?.light?.pulse({
          position: _v1.copy(unit.position).addScaledVector(unit.facing, -unit.radius),
          color: 0xffb347,
          intensity: 5,
          distance: 6,
          life: 0.4,
          decayPow: 1.6,
          flicker: 0.3
        })
        audio?.playSpatialSfx('enemy_charge', unit.position, 0.7)
      }
    } else if (unit.state === 'telegraph') {
      unit.stateTimer -= dt
      steerTo(unit, unit.position.x, unit.position.y, unit.position.z, 1.5, unit.def.accel, dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 10)
      if (unit.stateTimer <= 0) {
        unit.state = 'dive'
        unit.stateTimer = 1.15
        unit.burstLeft = 3
        unit.burstTimer = 0.05
        unit.diveTarget.set(px, py + 1.15, pz)
        audio?.playSpatialSfx('enemy_dive', unit.position, 0.8)
      }
    } else if (unit.state === 'dive') {
      unit.stateTimer -= dt
      steerTo(unit, unit.diveTarget.x, unit.diveTarget.y, unit.diveTarget.z, unit.def.speed * 1.55, unit.def.accel * 1.6, dt, 3.2)
      updateFacing(unit, dt, px, py + 1.2, pz, 0.15, 9)
      unit.burstTimer -= dt
      if (unit.burstLeft > 0 && unit.burstTimer <= 0) {
        unit.burstLeft -= 1
        unit.burstTimer = 0.14
        fireNeedles(unit, player, 1, 0, 6, 26)
      }
      const dist = Math.hypot(px - unit.position.x, py + 1.1 - unit.position.y, pz - unit.position.z)
      if (dist < 2.2 || unit.stateTimer <= 0) {
        unit.state = 'pullup'
        unit.stateTimer = 0.95
        unit.orbitAngle = Math.atan2(unit.position.z - pz, unit.position.x - px)
        unit.orbitDir = Math.random() < 0.5 ? -1 : 1
      }
    } else {
      unit.stateTimer -= dt
      const ax = unit.position.x - px
      const az = unit.position.z - pz
      const len = Math.hypot(ax, az) || 1
      steerTo(
        unit,
        unit.position.x + (ax / len) * 6,
        Math.min(floorY + 8, unit.position.y + 3.2),
        unit.position.z + (az / len) * 6,
        unit.def.speed,
        unit.def.accel,
        dt
      )
      updateFacing(unit, dt, px, py + 1.2, pz, 0.2, 6)
      if (unit.stateTimer <= 0) {
        unit.state = 'approach'
        unit.attackTimer = 1.4 + Math.random() * 1.4
      }
    }
  }

  function updateHornet(unit, dt, player) {
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z
    if (unit.shieldUp && unit.shield > 0) {
      unit.shieldRefresh -= dt
      if (unit.shieldRefresh <= 0) {
        unit.shieldRefresh = 1.5
        vfx?.triggerEffect('AUR01', {
          variant: 'hex_dome_hit',
          target: unit.group,
          radius: unit.radius * 1.7,
          duration: 2.0,
          color: '#38e8ff',
          rippleColor: '#d8fbff',
          deepColor: '#05203b',
          hdrGain: 2.4,
          sparkCount: 10
        })
      }
    } else if (!unit.shieldUp) {
      unit.shieldTimer -= dt
      if (unit.shieldTimer <= 0) {
        unit.shield = unit.shieldMax
        unit.shieldUp = true
        unit.shieldRefresh = 0
      }
    }
    if (unit.state === 'stagger') {
      unit.stateTimer -= dt
      unit.velocity.multiplyScalar(Math.exp(-6 * dt))
      updateFacing(unit, dt, px, py + 1.2, pz, 0.4, 3)
      if (unit.stateTimer <= 0) unit.state = 'advance'
      return
    }
    unit.attackTimer -= dt
    const dx = px - unit.position.x
    const dz = pz - unit.position.z
    const dist = Math.hypot(dx, dz) || 1
    if (unit.state === 'spawn' || unit.state === 'advance') {
      unit.orbitAngle += unit.orbitDir * 0.22 * dt
      const ring = 7.5 + Math.sin(time * 0.6 + unit.bob) * 1.2
      const tx = px - (dx / dist) * ring * 0.35 + Math.cos(unit.orbitAngle) * ring * 0.65
      const tz = pz - (dz / dist) * ring * 0.35 + Math.sin(unit.orbitAngle) * ring * 0.65
      steerTo(unit, tx, Math.max(py + 1.5, floorY + 2.4), tz, unit.def.speed, unit.def.accel, dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 5)
      if (unit.attackTimer <= 0) {
        if (dist < 9) {
          unit.state = 'telegraph'
          unit.stateTimer = 0.5
          audio?.playSpatialSfx('enemy_charge', unit.position, 0.85)
        } else {
          unit.attackTimer = 1.6
          fireNeedles(unit, player, 3, 0.24, 5, 20)
        }
      }
    } else if (unit.state === 'telegraph') {
      unit.stateTimer -= dt
      unit.velocity.multiplyScalar(Math.exp(-5 * dt))
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 8)
      if (unit.stateTimer <= 0) {
        unit.state = 'ram'
        unit.stateTimer = 0.9
        unit.diveTarget.set(px, py + 1.1, pz)
        audio?.playSpatialSfx('enemy_dive', unit.position, 0.9)
      }
    } else if (unit.state === 'ram') {
      unit.stateTimer -= dt
      steerTo(unit, unit.diveTarget.x, unit.diveTarget.y, unit.diveTarget.z, 11.5, unit.def.accel * 2.2, dt, 3)
      updateFacing(unit, dt, px, py + 1.2, pz, 0.2, 9)
      if (Math.hypot(px - unit.position.x, py + 1.1 - unit.position.y, pz - unit.position.z) < unit.radius + 1.1) {
        onPlayerHit?.({ damage: 18 * difficulty.dmg, x: unit.position.x, y: unit.position.y, z: unit.position.z, kind: 'ram', unit })
        unit.state = 'recover'
        unit.stateTimer = 1.1
      } else if (unit.stateTimer <= 0) {
        unit.state = 'recover'
        unit.stateTimer = 0.8
      }
    } else {
      unit.stateTimer -= dt
      steerTo(unit, unit.position.x, unit.position.y + 1.2, unit.position.z, 3, unit.def.accel, dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 5)
      if (unit.stateTimer <= 0) {
        unit.state = 'advance'
        unit.attackTimer = 2.2 + Math.random() * 1.4
      }
    }
  }

  function updateMortar(unit, dt, player) {
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z
    unit.attackTimer -= dt
    unit.orbitAngle += unit.orbitDir * 0.16 * dt
    const dx = unit.position.x - px
    const dz = unit.position.z - pz
    const dist = Math.hypot(dx, dz) || 1
    const tx = px + (dx / dist) * 16.5 + Math.cos(unit.orbitAngle) * 3
    const tz = pz + (dz / dist) * 16.5 + Math.sin(unit.orbitAngle) * 3
    steerTo(unit, tx, floorY + 5.4 + Math.sin(time * 0.5 + unit.bob) * 0.8, tz, unit.def.speed, unit.def.accel, dt)
    updateFacing(unit, dt, px, py + 1.2, pz, 0.85, 4)
    if (unit.attackTimer <= 0 && dist < 24) {
      unit.attackTimer = 3.4 + Math.random() * 0.8
      fireShell(unit, player, 0.45, 1.1, 22)
    }
  }

  function updateBrood(unit, dt, player) {
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z
    unit.attackTimer -= dt
    const dist = Math.hypot(px - unit.position.x, py + 1.1 - unit.position.y, pz - unit.position.z)
    if (unit.state === 'strike') {
      unit.stateTimer -= dt
      steerTo(unit, px, py + 1.15, pz, unit.def.speed, unit.def.accel, dt, 3)
      updateFacing(unit, dt, px, py + 1.1, pz, 0.5, 8)
      if (unit.stateTimer <= 0) {
        unit.state = 'swarm'
        unit.attackTimer = 1.0
        if (dist < 2.4) {
          onPlayerHit?.({ damage: 4 * difficulty.dmg, x: unit.position.x, y: unit.position.y, z: unit.position.z, kind: 'bite', unit })
        }
        unit.velocity.set(-unit.facing.x * 6, 2.2, -unit.facing.z * 6)
      }
      return
    }
    const tx = px + Math.cos(unit.orbitAngle) * 0.9
    const ty = py + 1.15 + Math.sin(time * 3 + unit.bob) * 0.35
    const tz = pz + Math.sin(unit.orbitAngle) * 0.9
    steerTo(unit, tx, ty, tz, unit.def.speed, unit.def.accel, dt, 3)
    updateFacing(unit, dt, px, py + 1.1, pz, 0.35, 8)
    if (dist < 1.8 && unit.attackTimer <= 0) {
      unit.state = 'strike'
      unit.stateTimer = 0.28
    }
  }

  /* ------------------------------------------------------------------ queen */

  function updateQueen(unit, dt, player) {
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z
    unit.attackTimer -= dt
    unit.summonTimer -= dt
    const dist = Math.hypot(px - unit.position.x, pz - unit.position.z)

    if (unit.state === 'spawn') {
      // Hive breach entrance: rise out of the crown gate, then start the P1 orbit.
      unit.stateTimer += dt
      steerTo(unit, 0, floorY + 5.2, -19.5, 4, 8, dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 5)
      if (unit.stateTimer > 2.2) {
        unit.state = 'orbit'
        unit.attackTimer = 1.5
      }
      return
    }
    if (unit.state === 'transition') {
      unit.stateTimer -= dt
      unit.velocity.multiplyScalar(Math.exp(-4 * dt))
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 6)
      if (unit.stateTimer <= 0) {
        unit.state = unit.phase === 2 ? 'sweep' : unit.phase === 3 ? 'frenzy' : 'orbit'
        unit.attackTimer = 1.2
        unit.stateTimer = 0
      }
      return
    }
    if (unit.state === 'fallen') {
      // Wing membrane broken: grounded for 4 s with the balance core exposed.
      unit.stateTimer -= dt
      unit.exposed = Math.max(0, unit.stateTimer)
      unit.exposedTotal = 4
      unit.minAlt = 1.5
      steerTo(unit, unit.position.x, floorY + 1.6, unit.position.z, 3, 10, dt)
      unit.velocity.x *= Math.exp(-3 * dt)
      unit.velocity.z *= Math.exp(-3 * dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 1, 4)
      if (unit.stateTimer <= 0) {
        unit.state = unit.phase === 1 ? 'orbit' : unit.phase === 2 ? 'sweep' : 'frenzy'
        unit.minAlt = unit.def.minAlt
        unit.exposed = unit.phase === 3 ? 999 : 0
        unit.attackTimer = 1.4
      }
      return
    }

    if (unit.phase === 1) {
      unit.arenaAngle += 0.32 * dt
      const tx = Math.sin(unit.arenaAngle) * 11.5
      const tz = Math.cos(unit.arenaAngle) * 11.5
      steerTo(unit, tx, floorY + 6.1 + Math.sin(time * 0.7) * 0.7, tz, unit.def.speed, unit.def.accel, dt)
      updateFacing(unit, dt, px, py + 1.2, pz, 0.9, 4)
      if (unit.attackTimer <= 0) {
        unit.attackTimer = 2.6
        fireNeedles(unit, player, 5, 0.5, 7, 24)
      }
      if (unit.summonTimer <= 0) {
        unit.summonTimer = 14
        let alive = 0
        for (let i = 0; i < units.length; i++) if (units[i].alive && units[i].type === 'scout') alive++
        for (let i = alive; i < 3; i++) {
          spawn('scout', unit.position.x + (i - 1) * 2.4, unit.position.y + 1.5, unit.position.z, {})
        }
        audio?.playSpatialSfx('enemy_charge', unit.position, 0.9)
      }
      if (unit.wingHpL <= 0 || unit.wingHpR <= 0) {
        unit.state = 'fallen'
        unit.stateTimer = 4
        unit.exposed = 4
        unit.exposedTotal = 4
        unit.wingHpL = Math.round(260 * difficulty.boss)
        unit.wingHpR = Math.round(260 * difficulty.boss)
        audio?.playSpatialSfx('armor_break', unit.position, 1.0)
        onBossPhase?.(unit, 1.5)
      }
      return
    }

    if (unit.phase === 2) {
      unit.minAlt = 2.0
      if (unit.state === 'charge') {
        // Hover + charge the ground shockwave; the ruby core stays exposed for the whole window.
        unit.stateTimer -= dt
        unit.exposed = Math.max(0, unit.stateTimer)
        unit.exposedTotal = 3
        steerTo(unit, unit.position.x, floorY + 3.4, unit.position.z, 2, 10, dt)
        updateFacing(unit, dt, px, py + 1.2, pz, 1, 6)
        if (unit.stateTimer <= 0) {
          _v1.set(unit.position.x, floorY + 0.1, unit.position.z)
          if (vfx) {
            vfx.triggerEffect('SHK01', {
              variant: 'energy_refract',
              position: _v1,
              normal: UP,
              radius: 9,
              duration: 0.6,
              color: '#ff6a7a',
              secondaryColor: '#ffb347',
              hdrGain: 2.4,
              refraction: 1.2,
              dustCount: 14,
              trauma: 0.35
            })
            vfx.triggerEffect('SHK03', {
              variant: 'concrete_urban_wave',
              position: _v1,
              floorY,
              radius: 10,
              duration: 0.9,
              collarHeight: 0.9,
              dustColor: '#5d6c78',
              shadowColor: '#1c232a',
              lipColor: '#ffd9a8',
              emberColor: '#ff8a2a',
              dustOpacity: 0.6,
              pressureGain: 1.2,
              shardCount: 22,
              puffCount: 18,
              refraction: 0.9,
              trauma: 0.2
            })
          }
          audio?.playSpatialSfx('boss_sweep', unit.position, 1.0)
          if (dist < 9 && player.grounded) {
            onPlayerHit?.({ damage: 26 * difficulty.dmg, x: unit.position.x, y: unit.position.y, z: unit.position.z, kind: 'shockwave', unit })
          }
          unit.exposed = 0
          unit.state = 'sweep'
          unit.stateTimer = 1.4
          unit.attackTimer = 3.2
        }
        return
      }
      // sweep: hover, then charge across the arena at the player
      unit.stateTimer -= dt
      if (unit.stateTimer > 0) {
        steerTo(unit, unit.position.x, floorY + 2.4, unit.position.z, 2, 10, dt)
        updateFacing(unit, dt, px, py + 1.2, pz, 1, 6)
      } else {
        steerTo(unit, px, floorY + 2.3, pz, 12, unit.def.accel * 1.8, dt, 3)
        updateFacing(unit, dt, px, py + 1.2, pz, 0.25, 8)
        if (dist < 3.2) {
          onPlayerHit?.({ damage: 20 * difficulty.dmg, x: unit.position.x, y: unit.position.y, z: unit.position.z, kind: 'ram', unit })
          unit.state = 'charge'
          unit.stateTimer = 3
          unit.exposed = 3
          unit.exposedTotal = 3
        }
      }
      if (unit.attackTimer <= 0) {
        unit.attackTimer = 4.2
        for (let i = 0; i < 3; i++) fireShell(unit, player, 0.25 + i * 0.35, 1.25 + i * 0.2, 20)
      }
      return
    }

    // P3 frenzy: high-speed dives + chain arcs + warning domains; core permanently exposed.
    unit.coreExposed = true
    unit.exposed = 999
    unit.exposedTotal = 999
    unit.state = 'frenzy'
    unit.stateTimer -= dt
    if (unit.stateTimer <= 0) {
      unit.stateTimer = 2.4
      unit.diveTarget.set(px, py + 2.2, pz)
      audio?.playSpatialSfx('enemy_dive', unit.position, 1.0)
    }
    steerTo(unit, unit.diveTarget.x, unit.diveTarget.y, unit.diveTarget.z, 14, unit.def.accel * 2.2, dt, 2.2)
    updateFacing(unit, dt, px, py + 1.2, pz, 0.3, 9)
    if (dist < 3.4 && unit.attackTimer < 1.6) {
      unit.attackTimer = 2.2
      onPlayerHit?.({ damage: 22 * difficulty.dmg, x: unit.position.x, y: unit.position.y, z: unit.position.z, kind: 'ram', unit })
    }
    if (unit.attackTimer <= 0) {
      unit.attackTimer = 3.4
      _arcNodes[0].copy(unit.position)
      _arcNodes[1].set(px, py + 1.1, pz)
      vfx?.triggerEffect('BEM19', {
        variant: 'chain_jump',
        nodes: _arcNodes,
        duration: 0.6,
        jitterHz: 21,
        jitterAmp: 0.22,
        boltWidth: 0.1,
        branchCount: 3,
        jumpDelay: 0.03,
        sparkCount: 12,
        color: '#3ce0ff',
        coreColor: '#f0fcff',
        hdrGain: 3.2,
        trauma: 0.3
      })
      audio?.playSpatialSfx('arc_zap', unit.position, 0.95)
      if (dist < 16) {
        onPlayerHit?.({ damage: 12 * difficulty.dmg, x: unit.position.x, y: unit.position.y, z: unit.position.z, kind: 'arc', unit })
      }
      const gy = (collision ? collision.groundBelow(px, pz, py + 0.5) : floorY) + 0.05
      _v1.set(px, gy, pz)
      vfx?.triggerEffect('SCN04', {
        variant: 'aoe_circle_warn',
        position: _v1,
        normal: UP,
        radius: 4.5,
        duration: 1.6,
        color: '#ff3c5a',
        secondaryColor: '#ffb347',
        hdrGain: 2.5,
        detonateFlash: true
      })
      pendingBlasts.push({ t: 1.6, x: px, y: gy, z: pz, radius: 4.5, damage: 24 * difficulty.dmg })
    }
  }

  /* ------------------------------------------------------------------ update */

  function update(dt, player) {
    time += dt
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z

    for (let i = units.length - 1; i >= 0; i--) {
      const unit = units[i]
      if (!unit.alive) {
        units.splice(i, 1)
        continue
      }
      if (unit.lockTimer > 0) {
        unit.lockTimer -= dt
        unit.velocity.multiplyScalar(Math.exp(-10 * dt))
        updateFacing(unit, dt, px, py + 1.2, pz, 0.5, 2)
        continue
      }
      if (unit.exposed > 0 && !unit.isBoss) unit.exposed = Math.max(0, unit.exposed - dt)
      if (unit.type === 'scout') updateScout(unit, dt, player)
      else if (unit.type === 'hornet') updateHornet(unit, dt, player)
      else if (unit.type === 'mortar') updateMortar(unit, dt, player)
      else if (unit.type === 'brood') updateBrood(unit, dt, player)
      else updateQueen(unit, dt, player)
      unit.position.addScaledVector(unit.velocity, dt)
      constrain(unit)
    }

    for (let i = pendingBlasts.length - 1; i >= 0; i--) {
      const b = pendingBlasts[i]
      b.t -= dt
      if (b.t > 0) continue
      explodeAt(b.x, b.y, b.z, b.radius, 0, 'domain')
      const d = Math.hypot(px - b.x, py + 0.9 - b.y, pz - b.z)
      if (d < b.radius) onPlayerHit?.({ damage: b.damage, x: b.x, y: b.y, z: b.z, kind: 'domain', unit: null })
      pendingBlasts.splice(i, 1)
    }

    updateProjectiles(dt, player)
  }

  function updateProjectiles(dt, player) {
    const px = player.position.x
    const py = player.position.y
    const pz = player.position.z
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i]
      if (!p.active) continue
      p.life -= dt
      p.vy -= p.gravity * dt
      const stepX = p.vx * dt
      const stepY = p.vy * dt
      const stepZ = p.vz * dt
      const stepLen = Math.sqrt(stepX * stepX + stepY * stepY + stepZ * stepZ)

      if (p.reflected) {
        for (let u = 0; u < units.length; u++) {
          const unit = units[u]
          if (!unit.alive) continue
          const d = Math.hypot(unit.position.x - p.x, unit.position.y - p.y, unit.position.z - p.z)
          if (d < unit.radius + 0.3) {
            applyDamage(unit, p.damage, { fromX: p.x, fromY: p.y, fromZ: p.z, weaponId: 'blade', kind: 'reflect', pierce: true })
            deactivateProjectile(p)
            break
          }
        }
        if (!p.active) continue
      } else {
        const cy = Math.max(py + 0.2, Math.min(py + 1.8, p.y))
        const d = Math.hypot(px - p.x, cy - p.y, pz - p.z)
        if (d < 0.42 + p.radius) {
          if (p.splash > 0) explodeAt(p.x, Math.max(floorY, p.y - 0.3), p.z, p.splash, p.damage, 'shell')
          onPlayerHit?.({ damage: p.damage, x: p.x - p.vx, y: p.y - p.vy, z: p.z - p.vz, kind: p.kind, unit: null })
          deactivateProjectile(p)
          continue
        }
      }

      if (stepLen > 1e-5 && collision) {
        const hit = collision.raycast(p.x, p.y, p.z, stepX / stepLen, stepY / stepLen, stepZ / stepLen, stepLen)
        if (hit) {
          const hx = p.x + (stepX / stepLen) * hit.t
          const hy = p.y + (stepY / stepLen) * hit.t
          const hz = p.z + (stepZ / stepLen) * hit.t
          if (p.splash > 0) explodeAt(hx, Math.max(floorY, hy), hz, p.splash, p.damage, 'shell')
          else vfx?.onImpact({ position: _v1.set(hx, hy, hz), normal: _v2.set(hit.nx, hit.ny, hit.nz), surface: 'metal', crit: false, chain: false, scale: 0.5 })
          deactivateProjectile(p)
          continue
        }
      }

      p.x += stepX
      p.y += stepY
      p.z += stepZ
      if (p.life <= 0) {
        if (p.splash > 0) explodeAt(p.x, Math.max(floorY, p.y), p.z, p.splash, p.damage, 'shell')
        deactivateProjectile(p)
        continue
      }
      const mesh = p.mesh
      mesh.position.set(p.x, p.y, p.z)
      const len = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) || 1
      mesh.rotation.set(-Math.asin(Math.max(-1, Math.min(1, p.vy / len))), Math.atan2(p.vx, p.vz), 0)
    }
  }

  /* ------------------------------------------------------------------ lifecycle */

  function reset() {
    for (let i = units.length - 1; i >= 0; i--) {
      units[i].alive = false
      units[i].state = 'dead'
      units[i].group.removeFromParent()
    }
    units.length = 0
    for (let i = 0; i < projectiles.length; i++) deactivateProjectile(projectiles[i])
    pendingBlasts.length = 0
    bossRef = null
    time = 0
  }

  function dispose() {
    reset()
    root.removeFromParent()
    projectileRoot.removeFromParent()
    needleGeometry.dispose()
    shellGeometry.dispose()
    for (const key of Object.keys(projectileMaterials)) projectileMaterials[key].dispose()
  }

  return {
    enemies: units,
    projectiles,
    root,
    load,
    spawn,
    update,
    applyDamage,
    raycast,
    nearest,
    parryTarget,
    reflectProjectile,
    cancelStrike,
    weakWorld,
    aliveCount: () => {
      let n = 0
      for (let i = 0; i < units.length; i++) if (units[i].alive) n++
      return n
    },
    getBoss: () => (bossRef && bossRef.alive ? bossRef : null),
    setDifficulty(next) {
      difficulty = { hp: next?.hp ?? 1, dmg: next?.dmg ?? 1, boss: next?.boss ?? 1 }
    },
    queueBlast(t, x, y, z, radius, damage) {
      pendingBlasts.push({ t, x, y, z, radius, damage })
    },
    reset,
    dispose
  }
}
