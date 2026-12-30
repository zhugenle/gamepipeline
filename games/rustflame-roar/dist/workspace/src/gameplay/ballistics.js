/**
 * Projectile & Hazard Ballistics (S06 · 锈焰轰鸣)
 *
 * - 锯片弹：真实弹道 + 最多 N 次弹跳寻敌（每次衰减）+ 破盾 / 穿甲标记
 * - 爆裂罐：抛物线 + 引信 / 触地引爆 → 径向伤害 + 电弧连锁 + 火池
 * - 敌方抛雷：下坠 + 地面预警环 + 径向伤害（仅玩家）
 * - 敌方曳光：纯视觉弹道（不参与伤害判定，伤害在 AI 侧完成视线校验后结算）
 * - 火池：贴地平面燃烧面片（PlaneGeometry，非环形，零穿地）+ 周期伤害
 *
 * 全部对象池化（零逐帧分配），特效网格统一 castShadow=false + shadow/LOD opt-out。
 */

import * as THREE from 'three'

const UP = new THREE.Vector3(0, 1, 0)
const GRAVITY = 19.6
const MAX_SAWS = 6
const MAX_CANISTERS = 3
const MAX_BOMBS = 6
const MAX_TRACERS = 10
const MAX_POOLS = 6
const POOL_TICK_SEC = 0.25
const CANISTER_ASSET = 'assets/models/hero/gadget_fuel_arc_canister.glb'

const POOL_VERT = 'varying vec2 vUv;\nvoid main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'
const POOL_FRAG = [
  'uniform float uTime;',
  'uniform float uAlpha;',
  'uniform vec3 uColorA;',
  'uniform vec3 uColorB;',
  'varying vec2 vUv;',
  'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float noise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  float a = hash(i); float b = hash(i + vec2(1.0, 0.0)); float c = hash(i + vec2(0.0, 1.0)); float d = hash(i + vec2(1.0, 1.0));',
  '  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }',
  'float fbm(vec2 p){ float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }',
  'void main(){',
  '  vec2 c = vUv - 0.5;',
  '  float r = length(c) * 2.0;',
  '  if (r > 1.0) discard;',
  '  float n = fbm(c * 7.0 + vec2(0.0, -uTime * 1.6));',
  '  float edge = smoothstep(1.0, 0.35, r);',
  '  float flame = smoothstep(0.30, 0.85, n * edge + edge * 0.35);',
  '  vec3 col = mix(uColorB, uColorA, flame);',
  '  gl_FragColor = vec4(col * (0.55 + flame * 1.6), flame * uAlpha * edge);',
  '}'
].join('\n')

function tagFxMesh(mesh) {
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false
  mesh.userData = {
    ...(mesh.userData || {}),
    prismShadow: false,
    prismContact: false,
    shadowOptOut: true,
    contactShadowOptOut: true,
    noLOD: true,
    isProjectile: true
  }
}

function findAncestorData(obj, key) {
  let cur = obj
  while (cur) {
    if (cur.userData && cur.userData[key] !== undefined) return cur.userData[key]
    cur = cur.parent
  }
  return undefined
}

function isTargetActive(obj) {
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

export function createBallistics({
  scene = null,
  loader = null,
  vfx = null,
  audio = null,
  screenFx = null,
  getTargets = () => [],
  getSeekTargets = () => [],
  getGroundHeight = () => 0,
  getPlayerPosition = () => null,
  onHit = null,
  radialDamage = null,
  onArcChain = null,
  onPoolTick = null
} = {}) {
  const root = new THREE.Group()
  root.name = 'ballistics_root'
  if (scene) scene.add(root)

  const raycaster = new THREE.Raycaster()
  const _from = new THREE.Vector3()
  const _to = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  const _normal = new THREE.Vector3()
  const _seek = new THREE.Vector3()
  const _tmp = new THREE.Vector3()
  const _quat = new THREE.Quaternion()
  const normalMat = new THREE.Matrix3()

  const sawGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.02, 20)
  const sawMat = new THREE.MeshStandardMaterial({
    color: 0x3a3f46,
    metalness: 0.92,
    roughness: 0.32,
    emissive: 0xff6a1a,
    emissiveIntensity: 1.6
  })
  const bombGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.34, 12)
  const bombMat = new THREE.MeshStandardMaterial({
    color: 0x2a2622,
    metalness: 0.8,
    roughness: 0.45,
    emissive: 0xff2a12,
    emissiveIntensity: 0.9
  })
  const tracerGeo = new THREE.CylinderGeometry(0.022, 0.022, 1, 6)
  const poolGeo = new THREE.PlaneGeometry(1, 1)

  const saws = []
  for (let i = 0; i < MAX_SAWS; i++) {
    const mesh = new THREE.Mesh(sawGeo, sawMat)
    mesh.name = 'saw_projectile_' + i
    tagFxMesh(mesh)
    mesh.visible = false
    root.add(mesh)
    saws.push({
      active: false, mesh, pos: mesh.position, dir: new THREE.Vector3(0, 0, -1),
      speed: 58, damage: 120, bouncesLeft: 0, decay: 0.65, seekRadius: 4,
      shieldMult: 3, armorPierce: true, rangeLeft: 60, weaponId: '', colorHex: 0xff8a2a,
      spin: 0, lastEnemyId: null, chain: 0
    })
  }

  const canisters = []
  const bombs = []
  const tracers = []
  const pools = []

  const tracerMats = []
  for (let i = 0; i < MAX_TRACERS; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
    tracerMats.push(mat)
    const mesh = new THREE.Mesh(tracerGeo, mat)
    mesh.name = 'enemy_tracer_' + i
    tagFxMesh(mesh)
    mesh.visible = false
    root.add(mesh)
    tracers.push({ active: false, mesh, mat, from: new THREE.Vector3(), to: new THREE.Vector3(), life: 0, dur: 0.1 })
  }

  for (let i = 0; i < MAX_POOLS; i++) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 1 },
        uColorA: { value: new THREE.Color(0xffc46a) },
        uColorB: { value: new THREE.Color(0xff4a12) }
      },
      vertexShader: POOL_VERT,
      fragmentShader: POOL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    })
    const mesh = new THREE.Mesh(poolGeo, mat)
    mesh.name = 'fire_pool_scorch_' + i
    tagFxMesh(mesh)
    mesh.rotation.x = -Math.PI / 2
    mesh.visible = false
    root.add(mesh)
    pools.push({ active: false, mesh, mat, pos: new THREE.Vector3(), radiusM: 3, life: 0, total: 1, dps: 20, source: 'player', tick: 0 })
  }

  let time = 0
  let ready = false

  async function init() {
    for (let i = 0; i < MAX_CANISTERS; i++) {
      let mesh = null
      if (loader && typeof loader.instantiateGlb === 'function') {
        try {
          const inst = await loader.instantiateGlb(CANISTER_ASSET, { defaultSurface: 'metal' })
          mesh = inst.root
          mesh.traverse(node => { if (node.isMesh) tagFxMesh(node) })
        } catch {
          mesh = null
        }
      }
      if (!mesh) {
        mesh = new THREE.Mesh(bombGeo, bombMat)
        tagFxMesh(mesh)
      }
      mesh.name = 'canister_projectile_' + i
      mesh.visible = false
      root.add(mesh)
      canisters.push({
        active: false, mesh, pos: mesh.position, vel: new THREE.Vector3(), fuse: 0.8,
        radiusM: 5.5, damageCenter: 180, damageEdge: 60, arcChain: null, firePool: null,
        bossTankMult: 2.5, weaponId: '', colorHex: 0x6fd6ff, spinAxis: new THREE.Vector3(1, 0, 0), life: 0
      })
    }
    for (let i = 0; i < MAX_BOMBS; i++) {
      const mesh = new THREE.Mesh(bombGeo, bombMat)
      mesh.name = 'enemy_bomb_' + i
      tagFxMesh(mesh)
      mesh.visible = false
      root.add(mesh)
      bombs.push({ active: false, mesh, pos: mesh.position, vel: new THREE.Vector3(), target: new THREE.Vector3(), damage: 55, radiusM: 3.5, life: 0 })
    }
    ready = true
  }

  function playerDistance(pos) {
    const p = getPlayerPosition ? getPlayerPosition() : null
    return p ? p.distanceTo(pos) : 12
  }

  function pickSeekTarget(point, excludeId, radius, outId) {
    const list = getSeekTargets ? getSeekTargets() : []
    let best = null
    let bestDist = radius
    let bestId = null
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      if (!item || !item.position) continue
      if (excludeId && item.id === excludeId) continue
      const d = item.position.distanceTo(point)
      if (d <= bestDist) {
        bestDist = d
        best = item.position
        bestId = item.id
      }
    }
    if (best) {
      _seek.copy(best)
      if (outId) outId.id = bestId
      return true
    }
    return false
  }

  function deactivate(slot) {
    slot.active = false
    slot.mesh.visible = false
  }

  function spawnProjectile(payload = {}) {
    if (!ready) return null
    if (payload.kind === 'saw') {
      const slot = saws.find(s => !s.active) || saws[0]
      slot.active = true
      slot.mesh.visible = true
      slot.pos.copy(payload.origin)
      slot.dir.copy(payload.direction).normalize()
      slot.speed = Number(payload.speedMps) || 58
      slot.damage = Number(payload.damage) || 120
      slot.bouncesLeft = Number(payload.bounces) || 0
      slot.decay = Number(payload.bounceDamageDecay) || 0.65
      slot.seekRadius = Number(payload.bounceSeekRadiusM) || 4
      slot.shieldMult = Number(payload.shieldDamageMult) || 1
      slot.armorPierce = Boolean(payload.armorPierce)
      slot.rangeLeft = Number(payload.rangeM) || 60
      slot.weaponId = payload.weaponId || ''
      slot.colorHex = payload.colorHex || 0xff8a2a
      slot.spin = 0
      slot.lastEnemyId = null
      slot.chain = 0
      slot.mesh.quaternion.setFromUnitVectors(UP, slot.dir)
      return slot
    }
    if (payload.kind === 'canister') {
      const slot = canisters.find(c => !c.active) || canisters[0]
      slot.active = true
      slot.mesh.visible = true
      slot.pos.copy(payload.origin)
      slot.vel.copy(payload.velocity)
      slot.fuse = Number(payload.fuseSec) || 0.8
      slot.radiusM = Number(payload.radiusM) || 5.5
      slot.damageCenter = Number(payload.damageCenter) || 180
      slot.damageEdge = Number(payload.damageEdge) || 60
      slot.arcChain = payload.arcChain || null
      slot.firePool = payload.firePool || null
      slot.bossTankMult = Number(payload.bossTankMult) || 1
      slot.weaponId = payload.weaponId || ''
      slot.colorHex = payload.colorHex || 0x6fd6ff
      slot.life = 0
      audio?.playSpatialSfx?.('canister_fuse', slot.pos, 0.6)
      return slot
    }
    return null
  }

  function spawnBomb({ origin, target, damage = 55, radiusM = 3.5, fallSec = 0.9 } = {}) {
    if (!ready || !origin || !target) return null
    const slot = bombs.find(b => !b.active) || bombs[0]
    slot.active = true
    slot.mesh.visible = true
    slot.pos.copy(origin)
    slot.target.copy(target)
    slot.damage = damage
    slot.radiusM = radiusM
    slot.life = Math.max(0.6, fallSec + 1.2)
    const t = Math.max(0.45, fallSec)
    slot.vel.set(
      (target.x - origin.x) / t,
      (target.y + 0.12 - origin.y) / t + 0.5 * GRAVITY * t,
      (target.z - origin.z) / t
    )
    const floorY = Math.max(0, Number(getGroundHeight(target.x, target.z)) || 0)
    vfx?.spawnTelegraph?.({
      position: _tmp.set(target.x, Math.max(target.y, floorY) + 0.02, target.z),
      radius: radiusM,
      duration: t,
      colorHex: 0xff7a2a,
      colorBHex: 0xff2a1a,
      floorY,
      hdr: 2.6
    })
    return slot
  }

  function spawnTracer(from, to, colorHex = 0xffb347, dur = 0.09) {
    if (!ready || !from || !to) return null
    const slot = tracers.find(t => !t.active) || tracers[0]
    slot.active = true
    slot.mesh.visible = true
    slot.from.copy(from)
    slot.to.copy(to)
    slot.dur = Math.max(0.04, dur)
    slot.life = slot.dur
    slot.mat.color.setHex(colorHex)
    slot.mat.opacity = 0.9
    const len = Math.max(0.05, slot.from.distanceTo(slot.to))
    slot.mesh.position.copy(slot.from).add(slot.to).multiplyScalar(0.5)
    _dir.subVectors(slot.to, slot.from).normalize()
    slot.mesh.quaternion.setFromUnitVectors(UP, _dir)
    slot.mesh.scale.set(1, len, 1)
    return slot
  }

  function spawnFirePool({ position, radiusM = 3.2, durationSec = 6, dps = 20, source = 'player', floorY = null } = {}) {
    if (!ready || !position) return null
    const slot = pools.find(p => !p.active) || pools[0]
    slot.active = true
    slot.mesh.visible = true
    slot.pos.copy(position)
    const ground = Number.isFinite(floorY) ? floorY : Math.max(0, Number(getGroundHeight(position.x, position.z)) || 0)
    slot.mesh.position.set(position.x, Math.max(position.y - 0.14, ground) + 0.04, position.z)
    slot.mesh.scale.set(radiusM * 2, radiusM * 2, 1)
    slot.radiusM = radiusM
    slot.total = durationSec
    slot.life = durationSec
    slot.dps = dps
    slot.source = source
    slot.tick = 0
    slot.mat.uniforms.uAlpha.value = 1
    slot.mat.uniforms.uColorA.value.setHex(source === 'player' ? 0xffc46a : 0xff8a5a)
    slot.mat.uniforms.uColorB.value.setHex(source === 'player' ? 0xff4a12 : 0xb81a0a)
    return slot
  }

  function detonateCanister(slot, pos) {
    const floorY = Math.max(0, Number(getGroundHeight(pos.x, pos.z)) || 0)
    const dist = playerDistance(pos)
    vfx?.onSkillShockwave?.({ position: pos, radius: slot.radiusM, distanceToPlayer: dist, floorY })
    vfx?.onImpact?.({ position: pos, normal: UP, surface: 'metal', crit: true, floorY })
    audio?.playExplosion?.(pos, 1.0)
    audio?.playSpatialSfx?.('canister_detonate', pos, 1.0)
    screenFx?.addTrauma?.(0.55, dist, 34)
    screenFx?.triggerShockwave?.(0.75)
    radialDamage?.({
      position: pos,
      radius: slot.radiusM,
      damageCenter: slot.damageCenter,
      damageEdge: slot.damageEdge,
      source: 'player',
      weaponId: slot.weaponId,
      kind: 'canister',
      bossTankMult: slot.bossTankMult
    })
    if (slot.arcChain) {
      const chain = []
      const seen = new Set()
      const list = getSeekTargets ? getSeekTargets() : []
      const maxTargets = Number(slot.arcChain.targets) || 3
      const range = Number(slot.arcChain.rangeM) || 6
      for (let n = 0; n < maxTargets; n++) {
        let best = null
        let bestDist = range
        for (let i = 0; i < list.length; i++) {
          const item = list[i]
          if (!item || !item.position || seen.has(item.id)) continue
          const d = item.position.distanceTo(pos)
          if (d <= bestDist) {
            bestDist = d
            best = item
          }
        }
        if (!best) break
        seen.add(best.id)
        chain.push({ id: best.id, position: best.position.clone() })
      }
      if (chain.length > 0) {
        audio?.playSpatialSfx?.('arc_chain', pos, 0.9)
        onArcChain?.({
          origin: pos.clone(),
          targets: chain,
          damage: slot.arcChain.damage,
          stunSec: slot.arcChain.stunSec,
          colorHex: slot.colorHex
        })
      }
    }
    if (slot.firePool) {
      spawnFirePool({
        position: pos,
        radiusM: slot.firePool.radiusM,
        durationSec: slot.firePool.durationSec,
        dps: slot.firePool.dps,
        source: 'player',
        floorY
      })
      audio?.playSpatialSfx?.('fire_pool_ignite', pos, 0.8)
    }
  }

  function explodeBomb(slot) {
    const pos = _tmp.copy(slot.pos)
    const floorY = Math.max(0, Number(getGroundHeight(pos.x, pos.z)) || 0)
    const dist = playerDistance(pos)
    vfx?.onSkillShockwave?.({ position: pos, radius: slot.radiusM, distanceToPlayer: dist, floorY })
    vfx?.onImpact?.({ position: pos, normal: UP, surface: 'metal', crit: false, floorY })
    audio?.playExplosion?.(pos, 0.9)
    screenFx?.addTrauma?.(0.4, dist, 26)
    radialDamage?.({
      position: pos,
      radius: slot.radiusM,
      damageCenter: slot.damage,
      damageEdge: Math.round(slot.damage * 0.4),
      source: 'enemy',
      weaponId: 'enemy_bomb',
      kind: 'bomb'
    })
  }

  function stepSaw(slot, dt) {
    const stepLen = slot.speed * dt
    _from.copy(slot.pos)
    _dir.copy(slot.dir)
    raycaster.set(_from, _dir)
    raycaster.near = 0
    raycaster.far = stepLen
    const hits = raycaster.intersectObjects(getTargets(), true)
    let hit = null
    for (let i = 0; i < hits.length; i++) {
      if (hits[i]?.object && isTargetActive(hits[i].object)) {
        hit = hits[i]
        break
      }
    }
    slot.spin += dt * 46
    if (!hit) {
      slot.pos.addScaledVector(_dir, stepLen)
      slot.rangeLeft -= stepLen
      if (slot.rangeLeft <= 0) deactivate(slot)
      return
    }

    const surface = findAncestorData(hit.object, 'surface') || 'metal'
    const enemyId = findAncestorData(hit.object, 'enemyId') || null
    const partName = findAncestorData(hit.object, 'partName') || null
    const partRole = findAncestorData(hit.object, 'partRole') || null
    const objectiveId = findAncestorData(hit.object, 'objectiveId') || null
    if (hit.face?.normal && hit.object?.matrixWorld) {
      normalMat.getNormalMatrix(hit.object.matrixWorld)
      _normal.copy(hit.face.normal).applyMatrix3(normalMat).normalize()
    } else {
      _normal.copy(_dir).multiplyScalar(-1)
    }
    vfx?.onImpact?.({ position: hit.point, normal: _normal, surface, crit: false, floorY: getGroundHeight(hit.point.x, hit.point.z) })
    audio?.playImpact?.(surface, hit.point, 0.75)
    onHit?.({
      object: hit.object,
      instanceId: hit.instanceId ?? null,
      enemyId,
      partName,
      partRole,
      objectiveId,
      point: hit.point,
      normal: _normal,
      direction: _dir,
      damage: slot.damage,
      crit: false,
      surface,
      weaponId: slot.weaponId,
      kind: 'saw',
      shieldDamageMult: slot.shieldMult,
      armorPierce: slot.armorPierce
    })

    if (slot.bouncesLeft <= 0) {
      deactivate(slot)
      return
    }
    slot.bouncesLeft -= 1
    slot.chain += 1
    slot.damage = Math.max(1, slot.damage * slot.decay)
    const idHolder = { id: null }
    if (pickSeekTarget(hit.point, enemyId, slot.seekRadius, idHolder)) {
      _seek.sub(hit.point)
      if (_seek.lengthSq() > 0.04) {
        slot.dir.copy(_seek).normalize()
        slot.dir.y = Math.max(slot.dir.y, 0.04)
        slot.dir.normalize()
      } else {
        slot.dir.copy(_dir).reflect(_normal).normalize()
      }
    } else {
      slot.dir.copy(_dir).reflect(_normal).normalize()
    }
    if (slot.dir.y < 0.05) {
      slot.dir.y = 0.05
      slot.dir.normalize()
    }
    slot.pos.copy(hit.point).addScaledVector(slot.dir, 0.08)
    slot.mesh.quaternion.setFromUnitVectors(UP, slot.dir)
    audio?.playSpatialSfx?.('saw_ricochet', hit.point, 0.7)
  }

  function stepCanister(slot, dt) {
    slot.fuse -= dt
    slot.life += dt
    slot.vel.y -= GRAVITY * dt
    _from.copy(slot.pos)
    _to.copy(_from).addScaledVector(slot.vel, dt)
    const len = _from.distanceTo(_to)
    let hit = null
    if (len > 1e-4) {
      _dir.subVectors(_to, _from).divideScalar(len)
      raycaster.set(_from, _dir)
      raycaster.near = 0
      raycaster.far = len
      const hits = raycaster.intersectObjects(getTargets(), true)
      for (let i = 0; i < hits.length; i++) {
        if (hits[i]?.object && isTargetActive(hits[i].object)) {
          hit = hits[i]
          break
        }
      }
    }
    const groundY = Math.max(0, Number(getGroundHeight(_to.x, _to.z)) || 0)
    if (hit) {
      slot.pos.copy(hit.point)
      detonateCanister(slot, slot.pos)
      deactivate(slot)
      return
    }
    if (_to.y <= groundY + 0.14) {
      _to.y = groundY + 0.14
      slot.pos.copy(_to)
      detonateCanister(slot, slot.pos)
      deactivate(slot)
      return
    }
    if (slot.fuse <= 0) {
      slot.pos.copy(_to)
      detonateCanister(slot, slot.pos)
      deactivate(slot)
      return
    }
    slot.pos.copy(_to)
    slot.mesh.rotation.x += dt * 9
    slot.mesh.rotation.z += dt * 4
  }

  function stepBomb(slot, dt) {
    slot.life -= dt
    slot.vel.y -= GRAVITY * dt
    slot.pos.addScaledVector(slot.vel, dt)
    slot.mesh.rotation.x += dt * 6
    if (slot.pos.y <= slot.target.y + 0.12 || slot.life <= 0) {
      slot.pos.y = Math.max(slot.pos.y, slot.target.y + 0.12)
      explodeBomb(slot)
      deactivate(slot)
    }
  }

  function update(dt) {
    if (!ready) return
    time += dt
    for (let i = 0; i < saws.length; i++) if (saws[i].active) stepSaw(saws[i], dt)
    for (let i = 0; i < canisters.length; i++) if (canisters[i].active) stepCanister(canisters[i], dt)
    for (let i = 0; i < bombs.length; i++) if (bombs[i].active) stepBomb(bombs[i], dt)
    for (let i = 0; i < tracers.length; i++) {
      const t = tracers[i]
      if (!t.active) continue
      t.life -= dt
      if (t.life <= 0) {
        deactivate(t)
        continue
      }
      t.mat.opacity = Math.max(0, 0.9 * (t.life / t.dur))
    }
    for (let i = 0; i < pools.length; i++) {
      const p = pools[i]
      if (!p.active) continue
      p.life -= dt
      if (p.life <= 0) {
        deactivate(p)
        continue
      }
      p.mat.uniforms.uTime.value = time
      p.mat.uniforms.uAlpha.value = Math.min(1, p.life / Math.min(1.2, p.total))
      p.tick -= dt
      if (p.tick <= 0) {
        p.tick = POOL_TICK_SEC
        onPoolTick?.({ position: p.pos, radiusM: p.radiusM, dps: p.dps, tickSec: POOL_TICK_SEC, source: p.source })
      }
    }
    void _quat
  }

  function reset() {
    for (let i = 0; i < saws.length; i++) deactivate(saws[i])
    for (let i = 0; i < canisters.length; i++) deactivate(canisters[i])
    for (let i = 0; i < bombs.length; i++) deactivate(bombs[i])
    for (let i = 0; i < tracers.length; i++) deactivate(tracers[i])
    for (let i = 0; i < pools.length; i++) deactivate(pools[i])
  }

  function dispose() {
    reset()
    if (root.parent) root.parent.remove(root)
  }

  return {
    init,
    isReady: () => ready,
    spawnProjectile,
    spawnBomb,
    spawnTracer,
    spawnFirePool,
    update,
    reset,
    dispose,
    getAudit: () => ({
      saws: saws.filter(s => s.active).length,
      canisters: canisters.filter(c => c.active).length,
      bombs: bombs.filter(b => b.active).length,
      tracers: tracers.filter(t => t.active).length,
      firePools: pools.filter(p => p.active).length
    })
  }
}
