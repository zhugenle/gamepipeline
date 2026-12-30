/**
 * S08 导航与地面高度解析（零射线、零分配）
 *
 * 关卡层只导出 colliders（XZ 圆柱推挤）与 walkMeshes（射线 step-up），没有 navmesh。
 * 这里用 design/level_layout.json 的平台 / 坡道 / 路线航点烘成一张小型路点图：
 *   - surfaceHeight(x, z, yHint)：解析式可行走面高度（平台矩形 + 坡道线性插值），替代每帧射线
 *   - findPath(fromId, toId)：A*（节点 <= 40，开火 / 寻路时才调用，不在每帧热路径）
 *   - SPAWNS / AIR_SLOTS：敌人出生点与焊蜂悬停攻击位
 * 敌人行走时仍会用 level.colliders 做局部推挤 + 侧移脱困，避免穿过掩体。
 */

import { LAYOUT } from '../scene/level_layout_data.js'

export const PLATFORMS = [
  { id: 'floor', minX: -22, maxX: 22, minZ: -26, maxZ: 26, y: 0 },
  { id: 'service', minX: -7, maxX: 7, minZ: 0, maxZ: 9, y: 1.2 },
  { id: 'control', minX: -10, maxX: 10, minZ: 16, maxZ: 26, y: 4.5 },
  { id: 'east', minX: 13, maxX: 18, minZ: -16, maxZ: 20, y: 3.6 },
  { id: 'west', minX: -20, maxX: -15, minZ: -18, maxZ: 20, y: 3.0 }
]

export const DECK = { minX: -10, maxX: 10, minZ: 16, maxZ: 26, y: 4.5 }

function toRampRect(r) {
  const sx = r.start[0]
  const sy = r.start[1]
  const sz = r.start[2]
  const ex = r.end[0]
  const ey = r.end[1]
  const ez = r.end[2]
  const hw = r.width / 2
  if (Math.abs(sx - ex) < 1e-6) {
    return {
      id: r.id,
      axis: 'z',
      minX: sx - hw,
      maxX: sx + hw,
      minZ: Math.min(sz, ez),
      maxZ: Math.max(sz, ez),
      a0: sz,
      a1: ez,
      y0: sy,
      y1: ey
    }
  }
  return {
    id: r.id,
    axis: 'x',
    minX: Math.min(sx, ex),
    maxX: Math.max(sx, ex),
    minZ: sz - hw,
    maxZ: sz + hw,
    a0: sx,
    a1: ex,
    y0: sy,
    y1: ey
  }
}

export const RAMPS = LAYOUT.ramps.map(toRampRect)

/** 解析式地面高度：返回不高于 yHint + stepUp 的最高可行走面 */
export function surfaceHeight(x, z, yHint, stepUp) {
  const limit = yHint + (stepUp === undefined ? 0.6 : stepUp)
  let best = -Infinity
  for (let i = 0; i < PLATFORMS.length; i++) {
    const p = PLATFORMS[i]
    if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue
    if (p.y <= limit && p.y > best) best = p.y
  }
  for (let i = 0; i < RAMPS.length; i++) {
    const r = RAMPS[i]
    if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue
    const a = r.axis === 'z' ? z : x
    let t = (a - r.a0) / (r.a1 - r.a0)
    if (t < 0) t = 0
    else if (t > 1) t = 1
    const y = r.y0 + (r.y1 - r.y0) * t
    if (y <= limit && y > best) best = y
  }
  return best === -Infinity ? LAYOUT.floor : best
}

export function isOnDeck(x, y, z) {
  return y > DECK.y - 0.6 && x >= DECK.minX && x <= DECK.maxX && z >= DECK.minZ && z <= DECK.maxZ
}

export function surfaceIdAt(x, y, z) {
  if (isOnDeck(x, y, z)) return 'control'
  for (let i = 1; i < PLATFORMS.length; i++) {
    const p = PLATFORMS[i]
    if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ && Math.abs(y - p.y) < 0.4) return p.id
  }
  return 'floor'
}

/** 路点（米制，y 为该点站立高度）。命名沿用 design/level_layout.json#routes 的语义 */
export const NAV_NODES = {
  gate: [0, 0, -24.5],
  gn_w: [-8, 0, -22],
  gn_e: [8, 0, -22],
  c1: [4, 0, -19],
  c2: [12, 0, -10],
  c2b: [14, 0, -6],
  c3: [11, 0, -1],
  c3b: [13.5, 0, 3.5],
  c4: [10.5, 0, 4.5],
  s_e: [7, 1.2, 4.5],
  s_c: [0, 1.2, 4.5],
  s_s: [0, 1.2, 8],
  s_w: [-7, 1.2, 4.5],
  c4w: [-10.5, 0, 4.5],
  deck_n: [0, 4.5, 16.4],
  deck_c: [0, 4.5, 19.5],
  deck_w: [-9.6, 4.5, 19],
  deck_e: [9.6, 4.5, 19],
  deck_sw: [-6, 4.5, 20],
  deck_se: [6, 4.5, 20],
  w_hatch: [-19.5, 0, -15],
  w1: [-19, 0, -20],
  w2: [-17.5, 0, -24],
  w3: [-17.5, 3, -18],
  w4a: [-15.8, 3, -8],
  w4b: [-15.8, 3, 2],
  w4c: [-15.8, 3, 12],
  w5: [-17.5, 3, 19],
  w_floor: [-17, 0, -2],
  e_bay: [15.5, 0, -25],
  e1: [15.5, 3.6, -16],
  e2a: [13.7, 3.6, -6],
  e2b: [13.7, 3.6, 4],
  e2c: [13.7, 3.6, 12],
  e3: [15.5, 3.6, 19]
}

const NAV_EDGES = [
  ['gate', 'gn_w'],
  ['gate', 'gn_e'],
  ['gate', 'c1'],
  ['gate', 'w2'],
  ['gate', 'e_bay'],
  ['gn_w', 'w1'],
  ['w1', 'w2'],
  ['w1', 'w_hatch'],
  ['w_hatch', 'w_floor'],
  ['w_floor', 'c4w'],
  ['c4w', 's_w'],
  ['s_w', 's_c'],
  ['s_c', 's_s'],
  ['s_c', 's_e'],
  ['s_e', 'c4'],
  ['c4', 'c3b'],
  ['c3b', 'c3'],
  ['c3', 'c2b'],
  ['c2b', 'c2'],
  ['c2', 'c1'],
  ['c1', 'gn_e'],
  ['gn_e', 'c2'],
  ['s_s', 'deck_n'],
  ['deck_n', 'deck_c'],
  ['deck_c', 'deck_sw'],
  ['deck_c', 'deck_se'],
  ['deck_sw', 'deck_w'],
  ['deck_se', 'deck_e'],
  ['w2', 'w3'],
  ['w3', 'w4a'],
  ['w4a', 'w4b'],
  ['w4b', 'w4c'],
  ['w4c', 'w5'],
  ['w5', 'deck_w'],
  ['e_bay', 'e1'],
  ['e1', 'e2a'],
  ['e2a', 'e2b'],
  ['e2b', 'e2c'],
  ['e2c', 'e3'],
  ['e3', 'deck_e']
]

const ADJACENCY = (() => {
  const map = {}
  for (const id of Object.keys(NAV_NODES)) map[id] = []
  for (const [a, b] of NAV_EDGES) {
    map[a].push(b)
    map[b].push(a)
  }
  return map
})()

export const NAV_IDS = Object.keys(NAV_NODES)

export const DECK_NODE_IDS = ['deck_n', 'deck_c', 'deck_sw', 'deck_se', 'deck_w', 'deck_e']

function dist3(a, b) {
  const dx = a[0] - b[0]
  const dy = a[1] - b[1]
  const dz = a[2] - b[2]
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

/** 最近的图节点（水平距离为主，高度差加权，避免把地面敌人吸到上层走道节点） */
export function nearestNodeId(x, y, z, restrictToDeck) {
  let bestId = null
  let bestScore = Infinity
  const ids = restrictToDeck ? DECK_NODE_IDS : NAV_IDS
  for (let i = 0; i < ids.length; i++) {
    const n = NAV_NODES[ids[i]]
    const dx = n[0] - x
    const dz = n[2] - z
    const dy = Math.abs(n[1] - y)
    const score = Math.sqrt(dx * dx + dz * dz) + dy * 2.5
    if (score < bestScore) {
      bestScore = score
      bestId = ids[i]
    }
  }
  return bestId
}

/** A* 最短路（节点数很小，寻路只在出生 / 玩家大幅移动 / 脱困时调用） */
export function findPath(fromId, toId) {
  if (!fromId || !toId) return []
  if (fromId === toId) return [fromId]
  const open = [fromId]
  const cameFrom = {}
  const gScore = {}
  const fScore = {}
  for (const id of NAV_IDS) {
    gScore[id] = Infinity
    fScore[id] = Infinity
  }
  gScore[fromId] = 0
  fScore[fromId] = dist3(NAV_NODES[fromId], NAV_NODES[toId])
  const closed = {}
  while (open.length > 0) {
    let bestIdx = 0
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestIdx]]) bestIdx = i
    }
    const current = open[bestIdx]
    if (current === toId) {
      const path = [current]
      let cur = current
      while (cameFrom[cur]) {
        cur = cameFrom[cur]
        path.unshift(cur)
      }
      return path
    }
    open.splice(bestIdx, 1)
    closed[current] = true
    const neighbors = ADJACENCY[current] || []
    for (let i = 0; i < neighbors.length; i++) {
      const nb = neighbors[i]
      if (closed[nb]) continue
      const tentative = gScore[current] + dist3(NAV_NODES[current], NAV_NODES[nb])
      if (tentative < gScore[nb]) {
        cameFrom[nb] = current
        gScore[nb] = tentative
        fScore[nb] = tentative + dist3(NAV_NODES[nb], NAV_NODES[toId])
        if (open.indexOf(nb) === -1) open.push(nb)
      }
    }
  }
  return [fromId]
}

export const SPAWNS = {
  north_gate: { node: 'gate', position: [0, 0, -24.5] },
  west_hatch: { node: 'w_hatch', position: [-19.5, 0, -15] },
  east_bay: { node: 'e_bay', position: [15.5, 0, -25] },
  crane_air: { node: null, position: [0, 12.5, -12] }
}

/** 焊蜂悬停攻击位（平台北缘外侧上空，6m 火焰锥够得到平台） */
export const AIR_SLOTS = [
  [-5, 7.2, 14.6],
  [5, 7.2, 14.6],
  [0, 7.8, 14.2],
  [-8.5, 7.8, 15.2],
  [8.5, 7.8, 15.2],
  [0, 6.6, 14.8],
  [-3, 8.8, 12.6],
  [3, 8.8, 12.6]
]

/** 焊蜂空中进场航点（绕开排气立管 x∈[-1.4,1.4] / z∈[-5.4,-2.6]） */
export const AIR_APPROACH = {
  west: [-7, 12, -4],
  east: [7, 12, -4],
  mid: [0, 11, 6]
}
