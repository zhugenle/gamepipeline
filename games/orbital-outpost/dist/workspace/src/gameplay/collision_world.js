/**
 * S06 · 解析碰撞世界（零分配 / 零 Raycaster）
 * ---------------------------------------------------------------------------
 * 数据来源：S04 buildLevelScene 返回的 level.colliders（Box3 数组）与
 * level.shootableMeshes（碰撞节点，保留 node.name 与 userData.collider_type）。
 * 这里把碰撞 GLB 归类为：
 *   - 障碍盒（掩体 / 引擎 / 立柱 / 墙体 / 门扇 / 登陆艇）→ 角色推出 + 子弹命中
 *   - 可行走面（地面 / 台基 / 码头 / 栈桥 / 坡道）→ 解析高度函数
 * 坡道与平台高度全部与 S04 视觉几何 1:1 对齐（col_ramp_RP2 与视觉错位 2.3m，已弃用）。
 */

import { ARENA } from './level_data.js'

/** 通行掩码 */
export const PASS_NONE = 0
export const PASS_ENEMY = 1
export const PASS_CRAWLER = 2
export const PASS_BOSS = 4

const SURFACE_DEFS = [
  { id: 'plinth', x0: -9, x1: 9, z0: -19, z1: -8, y: 1.2, solid: true },
  { id: 'dock', x0: -23, x1: -16, z0: -14.7, z1: 12, y: 1.8, solid: true },
  { id: 'gallery', x0: 16, x1: 22, z0: -10, z1: 8, y: 3.6, solid: false, slab: true },
  { id: 'gallery_sw', x0: 16, x1: 20.2, z0: 8, z1: 14, y: 3.6, solid: false, slab: true },
  { id: 'gallery_se', x0: 21.8, x1: 22, z0: 8, z1: 14, y: 3.6, solid: false, slab: true },
  { id: 'bridge', x0: 18, x1: 20, z0: -14.5, z1: -10, y: 3.6, solid: false, slab: true },
  { id: 'RP1', x0: -2, x1: 2, z0: -8, z1: -4.6, solid: true, ramp: { axis: 'z', a: -4.6, b: -8, ya: 0, yb: 1.2 } },
  { id: 'RP2', x0: -16, x1: -13, z0: 9.8, z1: 12.2, solid: true, ramp: { axis: 'x', a: -13, b: -16, ya: 0, yb: 1.8 } },
  { id: 'RP3', x0: -16, x1: -13.8, z0: 4, z1: 6, solid: true, ramp: { axis: 'x', a: -13.8, b: -16, ya: 0, yb: 1.8 } },
  { id: 'ST1', x0: 20.2, x1: 21.8, z0: 8, z1: 14, solid: true, ramp: { axis: 'z', a: 14, b: 8, ya: 0, yb: 3.6 } },
  { id: 'RP4', x0: 9, x1: 18, z0: -14.7, z1: -12.3, solid: true, ramp: { axis: 'x', a: 9, b: 18, ya: 1.2, yb: 3.6 } },
  { id: 'RP5', x0: -16, x1: -9, z0: -14.7, z1: -12.3, solid: true, ramp: { axis: 'x', a: -9, b: -16, ya: 1.2, yb: 1.8 } }
]

/** 坡道所在平面（敌人寻路判定「是否在坡道上」） */
const RAMP_IDS = new Set(['RP1', 'RP2', 'RP3', 'ST1', 'RP4', 'RP5'])

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function heightAt(surface, x, z) {
  const r = surface.ramp
  if (!r) return surface.y
  const v = r.axis === 'x' ? x : z
  const t = clamp01((v - r.a) / (r.b - r.a))
  return r.ya + (r.yb - r.ya) * t
}

export function createCollisionWorld({ level }) {
  const surfaces = SURFACE_DEFS.map(s => ({ ...s }))
  const boxes = []

  // ---------------------------------------------------------------- 障碍盒归类
  const coverNodes = (level?.shootableMeshes || []).slice(0, (level?.colliders || []).length)
  const colliders = level?.colliders || []
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i]
    const node = coverNodes[i]
    const name = String(node?.name || '')
    const ctype = String(node?.userData?.collider_type || '').toLowerCase()
    if (/^col_(floor|plat_|ramp_|wall_|gallery_deck|bridge_east_deck|gallery_stair|dock|plinth)/.test(name)) continue
    if (ctype === 'floor' || ctype === 'platform' || ctype === 'ramp' || ctype === 'wall') continue
    let pass = PASS_NONE
    if (/^col_gate_leaf/.test(name)) pass |= PASS_ENEMY | PASS_BOSS
    if (ctype === 'cover_half') pass |= PASS_CRAWLER
    if (/^col_cov_K1_/.test(name)) pass |= PASS_BOSS
    boxes.push({
      name,
      ctype,
      pass,
      disabled: false,
      x0: b.min.x,
      y0: b.min.y,
      z0: b.min.z,
      x1: b.max.x,
      y1: b.max.y,
      z1: b.max.z,
      walkTop: true
    })
  }

  // ---------------------------------------------------------------- 子弹命中盒（扁平数组，零分配遍历）
  const bulletList = []
  for (const box of boxes) bulletList.push(box)
  for (const s of surfaces) {
    if (s.ramp) {
      const r = s.ramp
      const steps = 6
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps
        const t1 = (i + 1) / steps
        const v0 = r.a + (r.b - r.a) * t0
        const v1 = r.a + (r.b - r.a) * t1
        const top = r.ya + (r.yb - r.ya) * ((t0 + t1) / 2)
        const lo = Math.min(v0, v1)
        const hi = Math.max(v0, v1)
        bulletList.push(
          r.axis === 'x'
            ? { name: s.id, x0: lo, x1: hi, y0: 0, y1: top, z0: s.z0, z1: s.z1, pass: PASS_NONE, walkTop: false }
            : { name: s.id, x0: s.x0, x1: s.x1, y0: 0, y1: top, z0: lo, z1: hi, pass: PASS_NONE, walkTop: false }
        )
      }
      continue
    }
    bulletList.push({
      name: s.id,
      x0: s.x0,
      x1: s.x1,
      y0: s.slab ? s.y - 0.3 : 0,
      y1: s.y,
      z0: s.z0,
      z1: s.z1,
      pass: PASS_NONE,
      walkTop: false
    })
  }
  const bulletBoxes = bulletList

  const hitOut = { t: -1, nx: 0, ny: 1, nz: 0, name: '', index: -1 }

  /** 射线检测：返回命中距离（未命中返回 -1），法线写入 out */
  function raycast(ox, oy, oz, dx, dy, dz, maxDist, out = hitOut) {
    let best = maxDist
    let bnx = 0
    let bny = 1
    let bnz = 0
    let bname = ''
    let bindex = -1

    // 地面平面 y = 0
    if (dy < -1e-6 && oy > 0) {
      const t = -oy / dy
      if (t > 0 && t < best) {
        best = t
        bnx = 0
        bny = 1
        bnz = 0
        bname = 'floor'
        bindex = -2
      }
    }

    const ix = dx !== 0 ? 1 / dx : Infinity
    const iy = dy !== 0 ? 1 / dy : Infinity
    const iz = dz !== 0 ? 1 / dz : Infinity

    for (let i = 0; i < bulletBoxes.length; i++) {
      const b = bulletBoxes[i]
      if (b.disabled) continue
      let tmin = 0
      let tmax = best
      let axis = -1
      let sign = 0

      let t1 = (b.x0 - ox) * ix
      let t2 = (b.x1 - ox) * ix
      let s = -1
      if (t1 > t2) {
        const tmp = t1
        t1 = t2
        t2 = tmp
        s = 1
      }
      if (t1 > tmin) {
        tmin = t1
        axis = 0
        sign = s
      }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) continue

      t1 = (b.y0 - oy) * iy
      t2 = (b.y1 - oy) * iy
      s = -1
      if (t1 > t2) {
        const tmp = t1
        t1 = t2
        t2 = tmp
        s = 1
      }
      if (t1 > tmin) {
        tmin = t1
        axis = 1
        sign = s
      }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) continue

      t1 = (b.z0 - oz) * iz
      t2 = (b.z1 - oz) * iz
      s = -1
      if (t1 > t2) {
        const tmp = t1
        t1 = t2
        t2 = tmp
        s = 1
      }
      if (t1 > tmin) {
        tmin = t1
        axis = 2
        sign = s
      }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) continue

      if (axis < 0) continue
      if (tmin <= 0 || tmin >= best) continue
      best = tmin
      bindex = i
      bname = b.name
      if (axis === 0) {
        bnx = sign
        bny = 0
        bnz = 0
      } else if (axis === 1) {
        bnx = 0
        bny = sign
        bnz = 0
      } else {
        bnx = 0
        bny = 0
        bnz = sign
      }
    }

    if (best >= maxDist) {
      out.t = -1
      out.index = -1
      out.name = ''
      return -1
    }
    out.t = best
    out.nx = bnx
    out.ny = bny
    out.nz = bnz
    out.name = bname
    out.index = bindex
    return best
  }

  /** 可行走高度：返回 (x,z) 处不高于 feetY + stepUp 的最高支撑面 */
  function groundHeight(x, z, feetY, stepUp) {
    let best = 0
    const limit = feetY + stepUp
    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i]
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue
      const h = heightAt(s, x, z)
      if (h <= limit && h > best) best = h
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      if (b.disabled || !b.walkTop) continue
      if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue
      if (b.y1 <= limit && b.y1 > best) best = b.y1
    }
    return best
  }

  function pushOutBox(pos, radius, x0, x1, z0, z1) {
    const cx = pos.x < x0 ? x0 : pos.x > x1 ? x1 : pos.x
    const cz = pos.z < z0 ? z0 : pos.z > z1 ? z1 : pos.z
    const dx = pos.x - cx
    const dz = pos.z - cz
    const d2 = dx * dx + dz * dz
    if (d2 >= radius * radius) return false
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2)
      const push = radius - d
      pos.x += (dx / d) * push
      pos.z += (dz / d) * push
      return true
    }
    const l = pos.x - x0
    const r = x1 - pos.x
    const n = pos.z - z0
    const f = z1 - pos.z
    const m = Math.min(l, r, n, f)
    if (m === l) pos.x = x0 - radius
    else if (m === r) pos.x = x1 + radius
    else if (m === n) pos.z = z0 - radius
    else pos.z = z1 + radius
    return true
  }

  /** 角色圆推出：障碍盒 + 实心平台/坡道侧壁；返回是否发生推出 */
  function resolve(pos, radius, feetY, height, stepUp, passMask = PASS_NONE, clampArena = false) {
    let pushed = false
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i]
        if (b.disabled) continue
        if (b.pass & passMask) continue
        if (feetY + stepUp >= b.y1) continue
        if (feetY + height <= b.y0) continue
        if (pushOutBox(pos, radius, b.x0, b.x1, b.z0, b.z1)) pushed = true
      }
      for (let i = 0; i < surfaces.length; i++) {
        const s = surfaces[i]
        if (!s.solid) continue
        const cx = pos.x < s.x0 ? s.x0 : pos.x > s.x1 ? s.x1 : pos.x
        const cz = pos.z < s.z0 ? s.z0 : pos.z > s.z1 ? s.z1 : pos.z
        const dx = pos.x - cx
        const dz = pos.z - cz
        if (dx * dx + dz * dz >= radius * radius) continue
        const h = heightAt(s, cx, cz)
        if (feetY + stepUp >= h) continue
        if (pushOutBox(pos, radius, s.x0, s.x1, s.z0, s.z1)) pushed = true
      }
    }
    if (clampArena) {
      const minX = ARENA.minX + radius
      const maxX = ARENA.maxX - radius
      const minZ = ARENA.minZ + radius
      const maxZ = ARENA.maxZ - radius
      if (pos.x < minX) pos.x = minX
      else if (pos.x > maxX) pos.x = maxX
      if (pos.z < minZ) pos.z = minZ
      else if (pos.z > maxZ) pos.z = maxZ
    }
    return pushed
  }

  /** 是否站在坡道上（返回坡道 id 或 null） */
  function rampAt(x, z) {
    for (let i = 0; i < surfaces.length; i++) {
      const s = surfaces[i]
      if (!s.ramp || !RAMP_IDS.has(s.id)) continue
      if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return s.id
    }
    return null
  }

  /** 高差分区（0 地面 / 1 台基 / 2 码头 / 3 栈桥） */
  function zoneAt(y) {
    if (y > 2.9) return 3
    if (y > 1.5) return 2
    if (y > 0.6) return 1
    return 0
  }

  /** 视线检测（true = 无遮挡） */
  function lineOfSight(ax, ay, az, bx, by, bz) {
    const dx = bx - ax
    const dy = by - ay
    const dz = bz - az
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (dist < 1e-4) return true
    const t = raycast(ax, ay, az, dx / dist, dy / dist, dz / dist, dist, hitOut)
    return t < 0
  }

  return {
    boxes,
    bulletBoxes,
    surfaces,
    raycast,
    groundHeight,
    resolve,
    rampAt,
    zoneAt,
    lineOfSight,
    heightAt,
    /** 按节点名前缀整组启用 / 禁用（母机登场时隐藏的 K1 掩体不再产生隐形碰撞） */
    setGroupEnabled(prefix, flag) {
      let n = 0
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].name.startsWith(prefix)) {
          boxes[i].disabled = !flag
          n++
        }
      }
      return n
    },
    stats: { boxes: boxes.length, bulletBoxes: bulletBoxes.length, surfaces: surfaces.length }
  }
}
