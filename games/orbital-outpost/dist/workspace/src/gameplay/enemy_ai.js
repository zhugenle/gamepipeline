/**
 * S06 · 敌人 AI 行为树（钻探蛛 / 测绘无人机 / 采掘重甲 / 深岩母机）
 * ---------------------------------------------------------------------------
 * - 模板复用 S04 已摆好的 staged_swarm / staged_boss（含弱点球与辉光），clone(true) 共享几何与材质
 * - 命中判定为解析射线（局部 AABB + 弱点球），不 Raycast 高模，零每帧分配
 * - 地面单位用「高差分区 + 坡道门户」寻路；无人机环绕；母机死守闸门突破口
 */

import * as THREE from 'three'
import { ENEMIES, ENTRIES, PORTALS, ENGINE } from './level_data.js'
import { PASS_NONE, PASS_ENEMY, PASS_CRAWLER, PASS_BOSS } from './collision_world.js'

const MAX_ENEMIES = 28
const MAX_HITS = 24

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function lerpAngle(a, b, t) {
  let d = b - a
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return a + d * t
}

/** 预计算「分区 → 分区」的第一跳门户 */
function buildHopTable() {
  const adj = [[], [], [], []]
  for (const p of PORTALS) {
    adj[p.low].push({ portal: p, to: p.high, myEnd: p.a, otherEnd: p.b })
    adj[p.high].push({ portal: p, to: p.low, myEnd: p.b, otherEnd: p.a })
  }
  const table = []
  for (let from = 0; from < 4; from++) {
    table[from] = []
    for (let to = 0; to < 4; to++) {
      if (from === to) {
        table[from][to] = null
        continue
      }
      const first = [null, null, null, null]
      const seen = [false, false, false, false]
      seen[from] = true
      const queue = [from]
      while (queue.length) {
        const z = queue.shift()
        for (const edge of adj[z]) {
          if (seen[edge.to]) continue
          seen[edge.to] = true
          first[edge.to] = z === from ? edge : first[z]
          queue.push(edge.to)
        }
      }
      table[from][to] = first[to]
    }
  }
  return table
}

export function createEnemyManager({
  scene,
  world,
  vfx,
  audio,
  projectiles,
  worldFx,
  getPlayer,
  onPlayerDamaged = () => {},
  onEngineDamaged = () => {},
  onEnemyKilled = () => {},
  onBossPhase = () => {},
  onBossKilled = () => {},
  onBossSummon = () => {},
  onMarkPlayer = () => {}
}) {
  const HOP = buildHopTable()
  const root = new THREE.Group()
  root.name = 's06_enemies'
  scene.add(root)

  // ---------------------------------------------------------------- 模板
  const templates = {}
  for (const groupName of ['staged_swarm', 'staged_boss']) {
    const group = scene.getObjectByName(groupName)
    if (!group) continue
    for (const child of group.children) {
      const kind = String(child.name || '').replace(/^staged_/, '')
      if (ENEMIES[kind] && !templates[kind]) templates[kind] = child
    }
  }
  const pools = { crawler: [], drone: [], hauler: [], boss: [] }

  function acquireMesh(kind) {
    const pool = pools[kind]
    if (pool && pool.length) {
      const m = pool.pop()
      m.visible = true
      return m
    }
    const tpl = templates[kind]
    if (!tpl) return null
    const clone = tpl.clone(true)
    clone.position.set(0, 0, 0)
    clone.rotation.set(0, 0, 0)
    clone.scale.setScalar(1)
    clone.traverse(n => {
      if (!n.isMesh) return
      n.castShadow = true
      n.receiveShadow = true
    })
    root.add(clone)
    return clone
  }

  // ---------------------------------------------------------------- 单位池
  const units = []
  for (let i = 0; i < MAX_ENEMIES; i++) {
    units.push({
      id: '',
      kind: 'crawler',
      spec: ENEMIES.crawler,
      alive: false,
      mesh: null,
      hp: 0,
      maxHp: 0,
      x: 0, y: 0, z: 0, yaw: 0,
      state: 'advance',
      stateT: 0,
      target: 'engine',
      hop: null,
      hopStage: 0,
      stuckT: 0,
      sideT: 0,
      sideSign: 1,
      stun: 0,
      slow: 1,
      slowT: 0,
      exposed: 0,
      marks: 0,
      markT: 0,
      attackCd: 0,
      windup: 0,
      windupKind: '',
      engineCd: 0,
      hitFlash: 0,
      hover: 3.4,
      orbit: 0,
      orbitDir: 1,
      burstLeft: 0,
      burstT: 0,
      stepT: 0,
      canister: null,
      armorMelted: 0,
      // boss
      phase: 0,
      phaseHp: 0,
      towers: null,
      slamCd: 0,
      barrageCd: 0,
      beamCd: 0,
      beamT: 0,
      beamYaw: 0,
      summonCd: 0,
      pendingSlam: null,
      vx: 0,
      vz: 0,
      dying: 0,
      deathT: 0
    })
  }

  const hits = []
  for (let i = 0; i < MAX_HITS; i++) {
    hits.push({ unit: null, t: -1, part: 'body', weak: null, tower: -1, mult: 1, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 })
  }
  const probe = { unit: null, t: -1, part: 'body', weak: null, tower: -1, mult: 1, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 }
  let aliveCount = 0
  let bossUnit = null
  let idSeq = 0
  const tmpPos = { x: 0, y: 0, z: 0 }
  const tmpVel = { x: 0, y: 0, z: 0 }

  function spawn(kind, entryName = 'E_south', opts = {}) {
    const spec = ENEMIES[kind]
    if (!spec || !templates[kind]) return null
    let u = null
    for (let i = 0; i < MAX_ENEMIES; i++) {
      if (!units[i].alive && units[i].dying <= 0) {
        u = units[i]
        break
      }
    }
    if (!u) return null
    const entry = ENTRIES[entryName] || ENTRIES.E_south
    const mesh = acquireMesh(kind)
    if (!mesh) return null

    u.id = kind + '_' + (++idSeq)
    u.kind = kind
    u.spec = spec
    u.alive = true
    u.mesh = mesh
    u.maxHp = spec.hp
    u.hp = spec.hp
    const jitter = opts.jitter ?? (spec.flying ? 2.5 : 1.6)
    u.x = (opts.x ?? entry.pos[0]) + (Math.random() - 0.5) * 2 * jitter
    u.y = opts.y ?? entry.pos[1]
    u.z = (opts.z ?? entry.pos[2]) + (Math.random() - 0.5) * (entry.air ? 3 : 0.6)
    u.yaw = Math.atan2(entry.dir[0], entry.dir[2])
    u.state = 'advance'
    u.stateT = 0
    u.target = 'engine'
    u.hop = null
    u.hopStage = 0
    u.stuckT = 0
    u.sideT = 0
    u.stun = 0
    u.slow = 1
    u.slowT = 0
    u.exposed = 0
    u.marks = 0
    u.markT = 0
    u.attackCd = 1 + Math.random() * 1.5
    u.windup = 0
    u.windupKind = ''
    u.engineCd = 0.6
    u.hitFlash = 0
    u.hover = spec.flying ? spec.hoverMin + Math.random() * (spec.hoverMax - spec.hoverMin) : 0
    u.orbit = Math.random() * 6.2831853
    u.orbitDir = Math.random() < 0.5 ? -1 : 1
    u.burstLeft = 0
    u.burstT = 0
    u.stepT = 0
    u.armorMelted = 0
    u.dying = 0
    u.deathT = 0
    u.vx = 0
    u.vz = 0
    u.pendingSlam = null
    u.canister = kind === 'hauler' ? [130, 130] : null

    if (kind === 'boss') {
      u.phase = 0
      u.phaseHp = spec.phases[0].hp
      u.towers = [
        { hp: spec.towerHp, alive: true },
        { hp: spec.towerHp, alive: true },
        { hp: spec.towerHp, alive: true }
      ]
      u.slamCd = 4
      u.barrageCd = 6
      u.beamCd = 8
      u.beamT = 0
      u.summonCd = 14
      u.x = 0
      u.y = 0
      u.z = 18.2
      u.yaw = Math.PI
      bossUnit = u
    }

    mesh.position.set(u.x, u.y, u.z)
    mesh.rotation.set(0, u.yaw, 0)
    mesh.scale.setScalar(1)
    mesh.visible = true
    aliveCount++
    return u
  }

  function releaseUnit(u) {
    if (u.mesh) {
      u.mesh.visible = false
      pools[u.kind].push(u.mesh)
      u.mesh = null
    }
    u.alive = false
    u.dying = 0
    if (u === bossUnit) bossUnit = null
  }

  // ---------------------------------------------------------------- 命中检测
  function testUnit(u, ox, oy, oz, dx, dy, dz, maxDist, out) {
    const spec = u.spec
    // 粗筛：包围球
    const cx = u.x
    const cy = u.y + spec.height * 0.5
    const cz = u.z
    const br = Math.max(spec.radius, spec.height) + 0.6
    const lx = cx - ox
    const ly = cy - oy
    const lz = cz - oz
    const along = lx * dx + ly * dy + lz * dz
    if (along < -br || along > maxDist + br) return false
    const px = lx - dx * along
    const py = ly - dy * along
    const pz = lz - dz * along
    if (px * px + py * py + pz * pz > br * br) return false

    // 世界 → 局部（仅绕 Y 旋转）
    const cos = Math.cos(u.yaw)
    const sin = Math.sin(u.yaw)
    const rx = ox - u.x
    const ry = oy - u.y
    const rz = oz - u.z
    const lox = rx * cos - rz * sin
    const loz = rx * sin + rz * cos
    const ldx = dx * cos - dz * sin
    const ldz = dx * sin + dz * cos

    let bestT = Infinity
    let bestPart = 'body'
    let bestWeak = null
    let bestTower = -1
    let bnx = 0
    let bny = 1
    let bnz = 0

    const vols = spec.volumes
    for (let i = 0; i < vols.length; i++) {
      const v = vols[i]
      if (v.tower !== undefined) {
        const tw = u.towers ? u.towers[v.tower] : null
        if (!tw || !tw.alive) continue
      }
      let tmin = 0
      let tmax = maxDist
      let axis = -1
      let sign = 0
      const ix = ldx !== 0 ? 1 / ldx : Infinity
      const iy = dy !== 0 ? 1 / dy : Infinity
      const iz = ldz !== 0 ? 1 / ldz : Infinity
      let t1 = (v.x0 - lox) * ix
      let t2 = (v.x1 - lox) * ix
      let s = -1
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1 }
      if (t1 > tmin) { tmin = t1; axis = 0; sign = s }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) continue
      t1 = (v.y0 - ry) * iy
      t2 = (v.y1 - ry) * iy
      s = -1
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1 }
      if (t1 > tmin) { tmin = t1; axis = 1; sign = s }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) continue
      t1 = (v.z0 - loz) * iz
      t2 = (v.z1 - loz) * iz
      s = -1
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1 }
      if (t1 > tmin) { tmin = t1; axis = 2; sign = s }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) continue
      if (axis < 0 || tmin <= 0) continue
      if (tmin < bestT) {
        bestT = tmin
        bestPart = v.tower !== undefined ? 'tower' : 'body'
        bestTower = v.tower !== undefined ? v.tower : -1
        bestWeak = null
        if (axis === 0) { bnx = sign * cos; bny = 0; bnz = -sign * sin }
        else if (axis === 1) { bnx = 0; bny = sign; bnz = 0 }
        else { bnx = sign * sin; bny = 0; bnz = sign * cos }
      }
    }

    const weakList = spec.weak
    const weakActive = u.kind !== 'boss' || u.phase >= 1
    if (weakActive) {
      for (let i = 0; i < weakList.length; i++) {
        const w = weakList[i]
        if (u.kind === 'hauler' && u.canister) {
          if (w.part === 'canister_l' && u.canister[0] <= 0) continue
          if (w.part === 'canister_r' && u.canister[1] <= 0) continue
        }
        const wx = lox - w.x
        const wy = ry - w.y
        const wz = loz - w.z
        const b = wx * ldx + wy * dy + wz * ldz
        const c = wx * wx + wy * wy + wz * wz - w.r * w.r
        const disc = b * b - c
        if (disc < 0) continue
        const sq = Math.sqrt(disc)
        let t = -b - sq
        if (t <= 0) t = -b + sq
        if (t <= 0 || t > maxDist) continue
        if (t < bestT) {
          bestT = t
          bestPart = 'weak'
          bestWeak = w
          bestTower = -1
          bnx = ldx * cos + ldz * sin
          bny = dy
          bnz = -ldx * sin + ldz * cos
        } else if (bestT !== Infinity && t <= bestT + spec.weakPenetration) {
          // 弱点位于机体包围盒内侧：命中点保持在机体表面，但按弱点结算
          bestPart = 'weak'
          bestWeak = w
          bestTower = -1
        }
      }
    }

    if (bestT === Infinity || bestT > maxDist) return false
    out.unit = u
    out.t = bestT
    out.part = bestPart
    out.weak = bestWeak
    out.tower = bestTower
    out.mult = bestPart === 'weak' ? bestWeak.mult : 1
    out.x = ox + dx * bestT
    out.y = oy + dy * bestT
    out.z = oz + dz * bestT
    out.nx = bnx
    out.ny = bny
    out.nz = bnz
    return true
  }

  function copyHit(dst, src) {
    dst.unit = src.unit
    dst.t = src.t
    dst.part = src.part
    dst.weak = src.weak
    dst.tower = src.tower
    dst.mult = src.mult
    dst.x = src.x
    dst.y = src.y
    dst.z = src.z
    dst.nx = src.nx
    dst.ny = src.ny
    dst.nz = src.nz
  }

  /** 收集射线上的敌人命中（wantAll = 贯穿弹）；返回命中数量，结果写入 outList */
  function raycast(ox, oy, oz, dx, dy, dz, maxDist, outList, wantAll = false) {
    let count = 0
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const u = units[i]
      if (!u.alive || u.dying > 0) continue
      if (!testUnit(u, ox, oy, oz, dx, dy, dz, maxDist, probe)) continue
      if (wantAll) {
        if (count >= MAX_HITS) break
        copyHit(hits[count], probe)
        count++
      } else if (count === 0 || probe.t < hits[0].t) {
        copyHit(hits[0], probe)
        count = 1
      }
    }
    for (let i = 0; i < count; i++) outList[i] = hits[i]
    return count
  }

  // ---------------------------------------------------------------- 伤害
  function killUnit(u, info) {
    if (!u.alive) return
    u.alive = false
    aliveCount = Math.max(0, aliveCount - 1)
    const px = u.x
    const py = u.y + u.spec.height * 0.4
    const pz = u.z
    tmpPos.x = px
    tmpPos.y = u.y
    tmpPos.z = pz
    const p = getPlayer()
    const dist = p ? Math.hypot(px - p.pos.x, pz - p.pos.z) : 10
    if (u.kind === 'boss') {
      u.dying = 2.6
      u.deathT = 0
      projectiles?.setBeam?.({ active: false })
      audio?.playAt?.('boss_roar', tmpPos)
      return
    }
    vfx?.onEnemyDestroyed?.({ position: { x: px, y: py, z: pz }, radius: u.kind === 'hauler' ? 2.4 : 1.3, distanceToPlayer: dist })
    audio?.playAt?.('kill_confirm', tmpPos)
    if (u.marks > 0) {
      vfx?.onExplosion?.({ position: { x: px, y: u.y, z: pz }, radius: 1.8, distanceToPlayer: dist })
      damageRadius(px, u.y, pz, 3, 24, { source: 'melt' })
    }
    onEnemyKilled(u, info)
    releaseUnit(u)
  }

  function applyDamage(u, amount, info = {}) {
    if (!u.alive || u.dying > 0 || amount <= 0) return 0
    const spec = u.spec
    let dmg = amount
    if (u.kind === 'boss') {
      const phase = spec.phases[u.phase]
      if (info.part === 'tower' && info.tower >= 0 && u.towers) {
        const tw = u.towers[info.tower]
        if (tw.alive) {
          tw.hp -= dmg
          u.phaseHp -= dmg
          if (tw.hp <= 0) {
            tw.alive = false
            tw.hp = 0
            const v = spec.volumes.find(vol => vol.tower === info.tower)
            if (v) {
              tmpPos.x = u.x + (v.x0 + v.x1) * 0.5 * Math.cos(u.yaw) + (v.z0 + v.z1) * 0.5 * Math.sin(u.yaw)
              tmpPos.y = u.y + (v.y0 + v.y1) * 0.5
              tmpPos.z = u.z - (v.x0 + v.x1) * 0.5 * Math.sin(u.yaw) + (v.z0 + v.z1) * 0.5 * Math.cos(u.yaw)
              vfx?.onExplosion?.({ position: { x: tmpPos.x, y: tmpPos.y, z: tmpPos.z }, radius: 2.2, distanceToPlayer: 8 })
              audio?.playAt?.('boss_phase', tmpPos)
            }
          }
        }
      } else if (info.part === 'weak') {
        dmg *= spec.weakMult
        u.phaseHp -= dmg
      } else {
        dmg *= phase.hullMult
        u.phaseHp -= dmg
      }
      u.hitFlash = 0.12
      if (u.phaseHp <= 0 || (u.phase === 0 && u.towers && u.towers.every(t => !t.alive))) {
        advanceBossPhase(u)
      }
      return dmg
    }

    if (u.kind === 'hauler') {
      const front = info.dirX !== undefined && info.dirX * Math.sin(u.yaw) + info.dirZ * Math.cos(u.yaw) < -0.25
      if (info.part === 'weak' && info.weak) {
        dmg *= info.weak.mult
        if (u.canister && info.weak.part === 'canister_l' && u.canister[0] > 0) {
          u.canister[0] -= dmg
          if (u.canister[0] <= 0) {
            u.stun = Math.max(u.stun, spec.overheatStun)
            vfx?.onExplosion?.({ position: { x: u.x, y: u.y + 2.3, z: u.z }, radius: 1.6, distanceToPlayer: 6 })
          }
        } else if (u.canister && info.weak.part === 'canister_r' && u.canister[1] > 0) {
          u.canister[1] -= dmg
          if (u.canister[1] <= 0) {
            u.stun = Math.max(u.stun, spec.overheatStun)
            vfx?.onExplosion?.({ position: { x: u.x, y: u.y + 2.3, z: u.z }, radius: 1.6, distanceToPlayer: 6 })
          }
        }
      } else if (u.exposed > 0) {
        dmg *= spec.weakMult
      } else if (u.armorMelted <= 0 && front) {
        dmg *= 1 - spec.frontArmor
      }
    } else if (info.part === 'weak') {
      dmg *= info.weak ? info.weak.mult : spec.weakMult
    } else if (u.exposed > 0) {
      dmg *= spec.weakMult
    }

    u.hp -= dmg
    u.hitFlash = 0.12
    if (u.hp <= 0) {
      u.hp = 0
      killUnit(u, info)
    }
    return dmg
  }

  function advanceBossPhase(u) {
    const spec = u.spec
    if (u.phase >= spec.phases.length - 1) {
      u.phaseHp = 0
      killUnit(u, { source: 'boss' })
      return
    }
    u.phase += 1
    u.phaseHp = spec.phases[u.phase].hp
    u.stun = 1.2
    u.slamCd = 2.5
    u.barrageCd = 3.5
    u.beamCd = 5
    u.summonCd = 6
    tmpPos.x = u.x
    tmpPos.y = u.y + 3
    tmpPos.z = u.z
    vfx?.onSkillShockwave?.({ position: { x: u.x, y: u.y, z: u.z }, radius: 10, distanceToPlayer: 12 })
    audio?.playAt?.('boss_phase', tmpPos)
    onBossPhase(u, u.phase)
  }

  function damageRadius(x, y, z, radius, damage, info = {}) {
    let count = 0
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const u = units[i]
      if (!u.alive || u.dying > 0) continue
      const dx = u.x - x
      const dz = u.z - z
      const dy = u.y + u.spec.height * 0.5 - y
      const r = radius + u.spec.radius * 0.6
      if (dx * dx + dz * dz > r * r || Math.abs(dy) > radius + u.spec.height) continue
      applyDamage(u, damage, info)
      count++
    }
    return count
  }

  function stunRadius(x, y, z, radius, duration) {
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const u = units[i]
      if (!u.alive || u.dying > 0) continue
      const dx = u.x - x
      const dz = u.z - z
      if (dx * dx + dz * dz > radius * radius) continue
      if (u.kind === 'boss') u.stun = Math.max(u.stun, duration * 0.35)
      else u.stun = Math.max(u.stun, duration)
    }
  }

  function slowRadius(x, y, z, radius, factor, duration) {
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const u = units[i]
      if (!u.alive || u.dying > 0) continue
      const dx = u.x - x
      const dz = u.z - z
      if (dx * dx + dz * dz > radius * radius) continue
      u.slow = Math.min(u.slow, factor)
      u.slowT = Math.max(u.slowT, duration)
    }
  }

  // ---------------------------------------------------------------- 移动
  function enginePoint(out, x) {
    out.x = clamp(x, -3, 3)
    out.z = -7.4
    return out
  }

  function atEngine(u) {
    const ex = clamp(u.x, -3, 3)
    const dx = u.x - ex
    const dz = u.z + 7.4
    return dx * dx + dz * dz < 1.7 * 1.7
  }

  function moveToward(u, tx, tz, speed, dt, passMask) {
    let dx = tx - u.x
    let dz = tz - u.z
    const d = Math.hypot(dx, dz)
    if (d < 1e-3) return 0
    dx /= d
    dz /= d
    if (u.sideT > 0) {
      u.sideT -= dt
      const sx = -dz * u.sideSign
      const sz = dx * u.sideSign
      dx = dx * 0.35 + sx
      dz = dz * 0.35 + sz
      const n = Math.hypot(dx, dz)
      dx /= n
      dz /= n
    }
    const step = Math.min(d, speed * dt)
    const before = Math.hypot(tx - u.x, tz - u.z)
    u.x += dx * step
    u.z += dz * step
    const pushed = world.resolve(u, u.spec.radius, u.y, u.spec.height, 0.6, passMask, false)
    const after = Math.hypot(tx - u.x, tz - u.z)
    if (pushed && after > before - step * 0.3) {
      u.stuckT += dt
      if (u.stuckT > 0.35) {
        u.stuckT = 0
        u.sideT = 0.7
        u.sideSign = Math.random() < 0.5 ? -1 : 1
      }
    } else {
      u.stuckT = Math.max(0, u.stuckT - dt)
    }
    u.yaw = lerpAngle(u.yaw, Math.atan2(dx, dz), Math.min(1, dt * 9))
    const gy = world.groundHeight(u.x, u.z, u.y, 0.6)
    u.y += (gy - u.y) * Math.min(1, dt * 14)
    return after
  }

  /** 地面单位朝目标点寻路（分区 + 坡道门户） */
  function pathTo(u, tx, ty, tz, speed, dt, passMask) {
    const zone = world.zoneAt(u.y)
    const targetZone = world.zoneAt(ty)
    const onRamp = world.rampAt(u.x, u.z)
    if (zone === targetZone && !onRamp) {
      u.hop = null
      u.hopStage = 0
      return moveToward(u, tx, tz, speed, dt, passMask)
    }
    if (!u.hop || (u.hopStage === 0 && u.hop.portal.low !== zone && u.hop.portal.high !== zone)) {
      u.hop = HOP[zone][targetZone]
      u.hopStage = 0
    }
    if (!u.hop) return moveToward(u, tx, tz, speed, dt, passMask)
    const end = u.hopStage === 0 ? u.hop.myEnd : u.hop.otherEnd
    const remain = moveToward(u, end[0], end[2], speed, dt, passMask)
    if (remain < 0.7) {
      if (u.hopStage === 0) u.hopStage = 1
      else {
        u.hop = null
        u.hopStage = 0
      }
    }
    return remain
  }

  // ---------------------------------------------------------------- 攻击
  function damagePlayer(u, damage, kind) {
    const p = getPlayer()
    if (!p) return
    if (p.invulnerable) return
    const dx = u.x - p.pos.x
    const dz = u.z - p.pos.z
    const fwdX = -Math.sin(p.yaw)
    const fwdZ = -Math.cos(p.yaw)
    const rightX = Math.cos(p.yaw)
    const rightZ = -Math.sin(p.yaw)
    const f = dx * fwdX + dz * fwdZ
    const r = dx * rightX + dz * rightZ
    onPlayerDamaged({ damage, angleRad: Math.atan2(r, f), severity: clamp(damage / 40, 0.25, 1), source: kind, unit: u })
  }

  function firePulse(u, p) {
    const spec = u.spec
    const ox = u.x
    const oy = u.y + 0.22
    const oz = u.z
    const dist = Math.hypot(p.pos.x - ox, p.pos.y + 1.0 - oy, p.pos.z - oz)
    const lead = dist / spec.projectileSpeed
    const tx = p.pos.x + p.vel.x * lead
    const ty = p.pos.y + 1.0
    const tz = p.pos.z + p.vel.z * lead
    let dx = tx - ox
    let dy = ty - oy
    let dz = tz - oz
    const len = Math.max(0.001, Math.hypot(dx, dy, dz))
    dx /= len
    dy /= len
    dz /= len
    projectiles?.spawn('pulse', ox + dx * 0.7, oy + dy * 0.7, oz + dz * 0.7, dx * spec.projectileSpeed, dy * spec.projectileSpeed, dz * spec.projectileSpeed, {
      damage: spec.burstDamage,
      life: 2.4,
      radius: 0.13,
      stretch: 2.6
    })
    tmpPos.x = ox
    tmpPos.y = oy
    tmpPos.z = oz
    audio?.playAt?.('drone_pulse', tmpPos)
  }

  function fireLob(u, p) {
    const spec = u.spec
    const ox = u.x
    const oy = u.y + 2.3
    const oz = u.z
    const tx = p.pos.x
    const tz = p.pos.z
    const ty = p.pos.y + 0.2
    const dist = Math.hypot(tx - ox, tz - oz)
    const g = 14
    const t = clamp(dist / 16, 0.9, 2.2)
    const vx = (tx - ox) / t
    const vz = (tz - oz) / t
    const vy = (ty - oy + 0.5 * g * t * t) / t
    projectiles?.spawn('lob', ox, oy, oz, vx, vy, vz, { damage: spec.lobDamage, splash: spec.lobSplash, gravity: g, life: 5, radius: 0.24, stretch: 1.6 })
    tmpPos.x = ox
    tmpPos.y = oy
    tmpPos.z = oz
    audio?.playAt?.('hauler_lob', tmpPos)
  }

  function fireBarrage(u, targetX, targetY, targetZ, atPlayer) {
    const spec = u.spec
    const ox = u.x
    const oy = u.y + 3.2
    const oz = u.z - 3.6
    const base = Math.atan2(targetX - ox, targetZ - oz)
    const dist = Math.hypot(targetX - ox, targetZ - oz)
    for (let i = 0; i < spec.barrageCount; i++) {
      const a = base + (i / (spec.barrageCount - 1) - 0.5) * 0.5
      const sp = 20 + Math.random() * 4
      const dx = Math.sin(a)
      const dz = Math.cos(a)
      const t = clamp(dist / sp, 0.5, 2.4)
      const g = 6
      const vy = (targetY - oy + 0.5 * g * t * t) / t
      projectiles?.spawn('barrage', ox, oy, oz, dx * sp, vy, dz * sp, {
        damage: atPlayer ? spec.barrageDamage : spec.engineDamage / spec.barrageCount,
        splash: atPlayer ? 1.8 : 1.2,
        gravity: g,
        life: 4.5,
        radius: 0.22,
        stretch: 1.8,
        engine: !atPlayer
      })
    }
    tmpPos.x = ox
    tmpPos.y = oy
    tmpPos.z = oz
    audio?.playAt?.('hauler_lob', tmpPos)
  }

  // ---------------------------------------------------------------- 帧更新
  function update(dt) {
    const p = getPlayer()
    if (!p) return
    const px = p.pos.x
    const py = p.pos.y
    const pz = p.pos.z

    for (let i = 0; i < MAX_ENEMIES; i++) {
      const u = units[i]
      if (u.dying > 0) {
        u.dying -= dt
        u.deathT += dt
        if (Math.random() < dt * 5) {
          vfx?.onExplosion?.({
            position: { x: u.x + (Math.random() - 0.5) * 6, y: u.y + 1 + Math.random() * 4, z: u.z + (Math.random() - 0.5) * 6 },
            radius: 1.8 + Math.random() * 1.6,
            distanceToPlayer: 10
          })
        }
        if (u.dying <= 0) {
          vfx?.onEnemyDestroyed?.({ position: { x: u.x, y: u.y + 2.5, z: u.z }, radius: 5, distanceToPlayer: 10 })
          audio?.playAt?.('boss_roar', tmpPos)
          onBossKilled(u)
          releaseUnit(u)
        }
        continue
      }
      if (!u.alive) continue
      const spec = u.spec

      // 熔痕 DoT
      if (u.marks > 0) {
        u.markT -= dt
        applyDamage(u, 6 * u.marks * dt, { source: 'melt', silent: true })
        if (!u.alive) continue
        if (u.markT <= 0) u.marks = 0
      }
      if (u.slowT > 0) {
        u.slowT -= dt
        if (u.slowT <= 0) u.slow = 1
      }
      if (u.exposed > 0) u.exposed -= dt
      if (u.armorMelted > 0) u.armorMelted -= dt
      if (u.hitFlash > 0) u.hitFlash -= dt

      if (u.stun > 0) {
        u.stun -= dt
        u.windup = 0
        if (u.mesh) {
          u.mesh.position.set(u.x, u.y + (spec.flying ? -0.25 : 0), u.z)
          u.mesh.rotation.set(0, u.yaw, spec.flying ? Math.sin(u.stun * 30) * 0.12 : 0)
        }
        continue
      }

      const speed = spec.speed * u.slow
      const dpx = px - u.x
      const dpz = pz - u.z
      const distP = Math.hypot(dpx, dpz)

      if (u.kind === 'crawler') {
        // ---- 目标选择（带迟滞）
        enginePoint(tmpPos, u.x)
        const distE = Math.hypot(tmpPos.x - u.x, tmpPos.z - u.z)
        if (u.target === 'player') {
          if (distP > 16 && distE < distP) u.target = 'engine'
        } else if (distP < 7) {
          u.target = 'player'
        }

        if (u.windup > 0) {
          u.windup -= dt
          if (u.windup <= 0) {
            if (u.windupKind === 'leap') {
              u.state = 'leap'
              u.stateT = 0.26
              const len = Math.max(0.001, distP)
              u.vx = (dpx / len) * 13
              u.vz = (dpz / len) * 13
            } else if (u.windupKind === 'bite') {
              if (u.target === 'player' && distP < spec.biteRange + 0.5) {
                damagePlayer(u, spec.biteDamage, 'bite')
                tmpPos.x = u.x
                tmpPos.y = u.y
                tmpPos.z = u.z
                audio?.playAt?.('crawler_drill_bite', tmpPos)
              }
              u.attackCd = spec.biteInterval
            } else if (u.windupKind === 'engine') {
              onEngineDamaged(spec.engineDamage, u)
              u.engineCd = spec.engineInterval
            }
          }
        } else if (u.state === 'leap') {
          u.stateT -= dt
          u.x += u.vx * dt
          u.z += u.vz * dt
          world.resolve(u, spec.radius, u.y, spec.height, 0.6, PASS_CRAWLER, false)
          if (distP < 1.35 && Math.abs(py - u.y) < 1.6) {
            damagePlayer(u, spec.biteDamage, 'leap')
            u.state = 'advance'
            u.attackCd = spec.biteInterval
          } else if (u.stateT <= 0) {
            u.state = 'advance'
            u.attackCd = 0.5
          }
        } else {
          u.attackCd -= dt
          u.engineCd -= dt
          if (u.target === 'player') {
            if (distP < spec.leapRange && Math.abs(py - u.y) < 1.3 && u.attackCd <= 0) {
              u.windup = spec.leapWindup
              u.windupKind = 'leap'
            } else if (distP < spec.biteRange && Math.abs(py - u.y) < 1.4 && u.attackCd <= 0) {
              u.windup = 0.22
              u.windupKind = 'bite'
            } else {
              pathTo(u, px, py, pz, speed, dt, PASS_CRAWLER)
            }
          } else if (atEngine(u)) {
            if (u.engineCd <= 0) {
              u.windup = 0.25
              u.windupKind = 'engine'
            }
            u.yaw = lerpAngle(u.yaw, Math.PI, Math.min(1, dt * 6))
          } else {
            pathTo(u, tmpPos.x, 0, tmpPos.z, speed, dt, PASS_CRAWLER)
          }
        }
      } else if (u.kind === 'drone') {
        u.attackCd -= dt
        u.orbit += u.orbitDir * dt * 0.55
        const orbitR = 9.5
        const tx = clamp(px + Math.cos(u.orbit) * orbitR, -21.5, 21.5)
        const tz = clamp(pz + Math.sin(u.orbit) * orbitR, -17.5, 17.5)
        const groundY = world.groundHeight(u.x, u.z, u.y, 0)
        const ty = Math.max(groundY + spec.hoverMin, py + u.hover)
        const ddx = tx - u.x
        const ddy = ty - u.y
        const ddz = tz - u.z
        const dl = Math.hypot(ddx, ddy, ddz)
        if (dl > 0.05) {
          const step = Math.min(dl, speed * dt)
          u.x += (ddx / dl) * step
          u.y += (ddy / dl) * step
          u.z += (ddz / dl) * step
        }
        world.resolve(u, spec.radius, u.y, spec.height, -1, PASS_NONE, false)
        u.y = clamp(u.y, groundY + 1.2, 9)
        u.yaw = lerpAngle(u.yaw, Math.atan2(dpx, dpz), Math.min(1, dt * 8))

        if (u.burstLeft > 0) {
          u.burstT -= dt
          if (u.burstT <= 0) {
            firePulse(u, p)
            u.burstLeft--
            u.burstT = spec.burstGap
            if (u.burstLeft === 0) {
              u.attackCd = spec.interval
              onMarkPlayer(spec.markBonus, spec.markTime)
            }
          }
        } else if (u.attackCd <= 0 && distP < spec.range && Math.abs(py + 1 - u.y) < 12) {
          if (world.lineOfSight(u.x, u.y + 0.2, u.z, px, py + 1.2, pz)) {
            u.burstLeft = spec.burst
            u.burstT = 0
          } else {
            u.attackCd = 0.6
          }
        }
      } else if (u.kind === 'hauler') {
        u.attackCd -= dt
        u.engineCd -= dt
        enginePoint(tmpPos, u.x)
        if (u.windup > 0) {
          u.windup -= dt
          if (u.windup <= 0) {
            if (u.windupKind === 'hammer') {
              if (distP < spec.hammerRange + 0.6 && Math.abs(py - u.y) < 2.2) {
                damagePlayer(u, spec.hammerDamage, 'hammer')
                tmpPos.x = u.x
                tmpPos.y = u.y
                tmpPos.z = u.z
                audio?.playAt?.('hauler_hammer', tmpPos)
              }
              u.attackCd = spec.hammerInterval
            } else if (u.windupKind === 'engine') {
              onEngineDamaged(spec.engineDamage, u)
              u.engineCd = spec.engineInterval
              tmpPos.x = u.x
              tmpPos.y = u.y
              tmpPos.z = u.z
              audio?.playAt?.('hauler_hammer', tmpPos)
            }
          }
        } else if (distP < spec.hammerRange && Math.abs(py - u.y) < 2.2) {
          u.yaw = lerpAngle(u.yaw, Math.atan2(dpx, dpz), Math.min(1, dt * 5))
          if (u.attackCd <= 0) {
            u.windup = 0.5
            u.windupKind = 'hammer'
          }
        } else if (atEngine(u)) {
          u.yaw = lerpAngle(u.yaw, Math.PI, Math.min(1, dt * 5))
          if (u.engineCd <= 0) {
            u.windup = 0.5
            u.windupKind = 'engine'
          }
        } else {
          pathTo(u, tmpPos.x, 0, tmpPos.z, speed, dt, PASS_ENEMY)
          u.stepT -= dt
          if (u.stepT <= 0) {
            u.stepT = 1.1
            tmpPos.x = u.x
            tmpPos.y = u.y
            tmpPos.z = u.z
            audio?.playAt?.('hauler_step', tmpPos)
          }
          if (u.attackCd <= 0 && distP < spec.lobRange && distP > 5) {
            u.attackCd = spec.lobInterval
            fireLob(u, p)
          }
        }
      } else if (u.kind === 'boss') {
        updateBoss(u, p, dt, distP)
      }

      if (u.mesh) {
        u.mesh.position.set(u.x, u.y, u.z)
        u.mesh.rotation.set(0, u.yaw, 0)
        const pulse = u.hitFlash > 0 ? 1 + u.hitFlash * 0.35 : 1
        u.mesh.scale.setScalar(pulse)
      }
    }

    // ---- 单位间分离（地面单位）
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const a = units[i]
      if (!a.alive || a.spec.flying || a.kind === 'boss') continue
      for (let j = i + 1; j < MAX_ENEMIES; j++) {
        const b = units[j]
        if (!b.alive || b.spec.flying || b.kind === 'boss') continue
        const dx = b.x - a.x
        const dz = b.z - a.z
        const min = a.spec.radius + b.spec.radius
        const d2 = dx * dx + dz * dz
        if (d2 >= min * min || d2 < 1e-6) continue
        const d = Math.sqrt(d2)
        const push = (min - d) * 0.5
        a.x -= (dx / d) * push
        a.z -= (dz / d) * push
        b.x += (dx / d) * push
        b.z += (dz / d) * push
      }
    }
  }

  function updateBoss(u, p, dt, distP) {
    const spec = u.spec
    const rate = u.phase === 2 ? 1.4 : 1
    u.slamCd -= dt * rate
    u.barrageCd -= dt * rate
    u.beamCd -= dt * rate
    u.summonCd -= dt
    u.yaw = lerpAngle(u.yaw, Math.PI, Math.min(1, dt * 2))

    // 钻地冲击波（1.1s 预警圈）
    if (u.slamCd <= 0) {
      u.slamCd = spec.slamInterval
      const nearPlayer = distP < 16
      const cx = nearPlayer ? p.pos.x : 0
      const cz = nearPlayer ? p.pos.z : -8.6
      const cy = nearPlayer ? p.pos.y : 0
      worldFx?.spawnWarningRing?.(cx, cy, cz, spec.slamRadius, spec.slamTelegraph)
      u.pendingSlam = { x: cx, y: cy, z: cz, t: spec.slamTelegraph, atPlayer: nearPlayer }
      tmpPos.x = u.x
      tmpPos.y = u.y + 2
      tmpPos.z = u.z
      audio?.playAt?.('boss_roar', tmpPos)
    }
    if (u.pendingSlam) {
      u.pendingSlam.t -= dt
      if (u.pendingSlam.t <= 0) {
        const s = u.pendingSlam
        u.pendingSlam = null
        vfx?.onSkillShockwave?.({ position: { x: s.x, y: s.y, z: s.z }, radius: spec.slamRadius, distanceToPlayer: Math.hypot(s.x - p.pos.x, s.z - p.pos.z) })
        tmpPos.x = s.x
        tmpPos.y = s.y
        tmpPos.z = s.z
        audio?.playAt?.('boss_slam', tmpPos)
        if (s.atPlayer) {
          const d = Math.hypot(s.x - p.pos.x, s.z - p.pos.z)
          if (d < spec.slamRadius && !p.invulnerable) {
            damagePlayer(u, spec.slamDamage * (1 - 0.5 * (d / spec.slamRadius)), 'slam')
          }
        } else {
          onEngineDamaged(spec.engineDamage, u)
        }
      }
    }

    // 抛射弹幕（默认轰击引擎，玩家贴近时转向玩家）
    if (u.barrageCd <= 0) {
      u.barrageCd = spec.barrageInterval
      if (distP < 11) fireBarrage(u, p.pos.x, p.pos.y + 0.6, p.pos.z, true)
      else fireBarrage(u, 0, 1.4, -9.6, false)
    }

    // 切割激光束（P2 起）
    if (u.phase >= 1) {
      if (u.beamT > 0) {
        u.beamT -= dt
        const k = 1 - u.beamT / spec.beamSweep
        const yaw = u.beamYaw + (k - 0.5) * 0.9
        const ox = u.x
        const oy = u.y + 2.9
        const oz = u.z - 3.6
        const dx = Math.sin(yaw)
        const dz = Math.cos(yaw)
        const dy = (p.pos.y + 1.0 - oy) / Math.max(4, Math.hypot(p.pos.x - ox, p.pos.z - oz))
        const len = Math.sqrt(1 + dy * dy)
        projectiles?.setBeam?.({
          active: true,
          ox, oy, oz,
          dx: dx / len, dy: dy / len, dz: dz / len,
          length: 42,
          dps: spec.beamDps,
          width: 0.22
        })
        if (u.beamT <= 0) projectiles?.setBeam?.({ active: false })
      } else if (u.beamCd <= 0) {
        u.beamCd = spec.beamInterval
        u.beamT = spec.beamSweep
        u.beamYaw = Math.atan2(p.pos.x - u.x, p.pos.z - (u.z - 3.6))
        tmpPos.x = u.x
        tmpPos.y = u.y + 3
        tmpPos.z = u.z
        audio?.playAt?.('boss_beam', tmpPos)
      }
    }

    // 召唤（P2 起）
    if (u.phase >= 1 && u.summonCd <= 0) {
      u.summonCd = spec.summonInterval
      if (aliveCount < spec.summonCap) {
        for (let i = 0; i < spec.summonCrawlers; i++) spawn('crawler', 'E_south', { jitter: 2.6 })
        for (let i = 0; i < spec.summonDrones; i++) spawn('drone', 'E_air_s', { jitter: 3 })
        onBossSummon(u)
      }
    }
  }

  function reset() {
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const u = units[i]
      if (u.mesh) releaseUnit(u)
      u.alive = false
      u.dying = 0
    }
    aliveCount = 0
    bossUnit = null
    projectiles?.setBeam?.({ active: false })
  }

  return {
    spawn,
    update,
    raycast,
    applyDamage,
    damageRadius,
    stunRadius,
    slowRadius,
    reset,
    units,
    get aliveCount() { return aliveCount },
    getBoss: () => bossUnit,
    /** Boss HUD 状态（总剩余血量 = 当前阶段 + 后续阶段） */
    getBossStatus(out) {
      const u = bossUnit
      if (!u || (!u.alive && u.dying <= 0)) {
        out.visible = false
        out.hp = 0
        out.maxHp = ENEMIES.boss.hp
        out.phase = 1
        out.name = ENEMIES.boss.label
        return out
      }
      let total = Math.max(0, u.phaseHp)
      for (let i = u.phase + 1; i < u.spec.phases.length; i++) total += u.spec.phases[i].hp
      out.visible = true
      out.hp = total
      out.maxHp = u.spec.hp
      out.phase = u.phase + 1
      out.name = u.spec.label
      return out
    },
    listEnemies() {
      const out = []
      for (let i = 0; i < MAX_ENEMIES; i++) {
        const u = units[i]
        if (!u.alive) continue
        out.push({ id: u.id, archetype: u.kind, isBoss: u.kind === 'boss', hp: u.hp, maxHp: u.maxHp, x: u.x, y: u.y, z: u.z, state: u.state, phase: u.phase })
      }
      return out
    },
    killAll() {
      for (let i = 0; i < MAX_ENEMIES; i++) {
        const u = units[i]
        if (u.alive) killUnit(u, { source: 'debug' })
      }
      return true
    },
    /** 弹反查询：范围内且处于攻击前摇（剩余 ≤ window）的敌人 */
    findParryTarget(x, y, z, range, window) {
      let best = null
      let bestD = Infinity
      for (let i = 0; i < MAX_ENEMIES; i++) {
        const u = units[i]
        if (!u.alive || u.dying > 0 || u.windup <= 0 || u.windup > window) continue
        if (u.windupKind !== 'bite' && u.windupKind !== 'leap' && u.windupKind !== 'hammer') continue
        const d = Math.hypot(u.x - x, u.z - z)
        if (d < range + u.spec.radius && Math.abs(u.y - y) < 2.4 && d < bestD) {
          best = u
          bestD = d
        }
      }
      return best
    },
    /** 近战范围查询 */
    findMeleeTargets(x, y, z, range, out) {
      let n = 0
      for (let i = 0; i < MAX_ENEMIES; i++) {
        const u = units[i]
        if (!u.alive || u.dying > 0) continue
        const d = Math.hypot(u.x - x, u.z - z)
        if (d < range + u.spec.radius && Math.abs(u.y + u.spec.height * 0.5 - (y + 1)) < 2.6) out[n++] = u
      }
      return n
    },
    addMark(u, stacks, time) {
      u.marks = Math.min(3, u.marks + stacks)
      u.markT = Math.max(u.markT, time)
    },
    dispose() {
      reset()
      scene.remove(root)
    }
  }
}
