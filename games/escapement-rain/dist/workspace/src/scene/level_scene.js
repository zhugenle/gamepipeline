/**
 * S04 · Three-Layer Scene Assembler (Macro / Meso / Micro) + Lookdev Mode C Bindings
 *
 * Visual ground truth: concept/master_keyframe.png, concept/env_locations_board.png,
 * concept/lighting_mood_sheet.png and concept/env_arena_cutaway_ref.png.
 *
 * - Macro : circular watch-case ring (20 faceted case panels + pilasters), shattered crystal dome,
 *           crown gate, Roman-numeral enamel dial arc, giant leaning gears, hanging chains,
 *           tourbillon landmark, gear platforms, mainspring rib arches and the fallen-hand ramp.
 * - Meso  : composite cover clusters (primary cover + angled accents + lamp/beacon + floor trim),
 *           the central dais rings and the inlaid cardinal walkways.
 * - Micro : true-scale fastener debris (<= 1.2x), radial conduits, drainage rings, verdigris fronds
 *           and the authored wet-map puddles.
 *
 * Lighting / weather (S04 redlines):
 * - HalfFloat HDR scene.environment (cold aperture peaks + warm brass bands) so high-metal parts never
 *   crush to black, plus a 3-tier attenuated THREE.PointLight rig (hero / lane / lamp).
 * - Night storm preset without climate.sun, real 3D rain streaks + lightning + falling crystal shards.
 *
 * Every rigid mesh carries `userData.layer` (`bare_floor` | `macro` | `cover` | `detail` | `viewmodel`)
 * so the Render Core coverage probe can measure bare-floor pixels per golden shot.
 */

import * as THREE from 'three'
import { createStaticCells } from '@prism/lookdev'
import { createAssetLoader } from './asset_loader.js'
import { createWetTextures } from '../render/lookdev_setup.js'

const DEG = Math.PI / 180
const CELL_SIZE = 28

/** Circular watch case: 20 faceted panels whose chord equals the 8.88 m panel width. */
export const CASE_RADIUS = 28.4
const WALL_COUNT = 20
const WALL_HEIGHT = 15.5

/** S03 refined GLB assets (relative to `assets/models/`). */
export const LEVEL_ASSET_FILES = {
  wall: 'arch/arch_watch_case_wall.glb',
  dome: 'arch/arch_broken_crystal_dome.glb',
  gate: 'arch/arch_crown_gate.glb',
  bridge: 'arch/arch_fallen_hand_bridge.glb',
  floor: 'arch/arch_floor_plate_grate.glb',
  platform: 'arch/arch_giant_gear_platform.glb',
  rib: 'arch/arch_mainspring_rib_arch.glb',
  pillar: 'arch/arch_bearing_pillar.glb',
  coverFull: 'props/prop_enamel_full_cover.glb',
  coverPrism: 'props/prop_prism_cover_cluster.glb',
  lamp: 'props/prop_steam_lamp.glb',
  beacon: 'props/prop_escapement_beacon.glb',
  fasteners: 'props/prop_micro_fasteners_pack.glb',
  landmark: 'hero/hero_landmark_tourbillon_carriage.glb'
}

/** Actor / viewmodel assets used by the S04 golden shots (G02 / G03 / G06 / G08). */
export const ACTOR_ASSET_FILES = {
  weapon: 'hero/weapon_primary.glb',
  // S05 主页 3D 武器展示：副武器与近战刃同样来自 S03 精修 GLB（只读挂载，不进入 S04 机位）。
  weaponSecondary: 'hero/weapon_secondary.glb',
  weaponMelee: 'hero/weapon_melee.glb',
  arms: 'hero/player_arms.glb',
  queen: 'hero/enemy_queen_boss.glb',
  wasp: 'hero/enemy_scout_wasp.glb',
  hornet: 'hero/enemy_aegis_hornet.glb'
}

/** S01 asset_id -> local asset key. */
const ASSET_ID_MAP = {
  arch_watch_case_wall: 'wall',
  arch_broken_crystal_dome: 'dome',
  arch_crown_gate: 'gate',
  arch_fallen_hand_bridge: 'bridge',
  arch_floor_plate_grate: 'floor',
  arch_giant_gear_platform: 'platform',
  arch_mainspring_rib_arch: 'rib',
  arch_bearing_pillar: 'pillar',
  prop_enamel_full_cover: 'coverFull',
  prop_prism_cover_cluster: 'coverPrism',
  prop_steam_lamp: 'lamp',
  prop_escapement_beacon: 'beacon',
  prop_micro_fasteners_pack: 'fasteners',
  hero_landmark_tourbillon_carriage: 'landmark'
}

/**
 * Shared PBR slots: every arch GLB embeds its own copy of the same Poly Haven set, so the first
 * material of a slot becomes the canonical one and the duplicates are dropped. Procedural macro
 * parts (gears, chains, dais rings) reuse these very materials, so the extra geometry costs zero
 * additional texture samplers.
 */
const SHARED_SLOTS = new Set([
  'brushed_brass',
  'blued_steel',
  'oxidized_bronze',
  'gloss_enamel',
  'chrome_spindle',
  'ruby_bearing',
  'copper_conduit',
  'faceted_crystal',
  'emerald_lens'
])

/** Measured model constants (S03 refinery output, metres). */
const WALL = { width: 8.88, height: WALL_HEIGHT }
const FLOOR = { tile: 8, deckY: 0.3 }
const PLATFORM = { deckRadius: 6.064, height: 2.045 }
const BRIDGE = { lowY: 1.21, lowZ: -9.3, highY: 5.32, highZ: 7.74, width: 4.2 }
const PILLAR = { height: 8.16 }

/**
 * S03 runtime_orientation_notes (assets/asset_audit.json): compensation rotation.y that normalises
 * every actor to the glTF/three.js "forward = -Z" convention. Runtime yaw = facingYaw + compensation.
 */
const MODEL_YAW_OFFSET = {
  weapon_primary: 0,
  enemy_queen_boss: Math.PI,
  enemy_scout_wasp: -1.570796,
  enemy_aegis_hornet: -2.0071
}

/** S03 explicit grip / muzzle coordinates (socket nodes are unreliable on non-Z models). */
const WEAPON_SOCKETS = {
  muzzle: [0, 0.179, -0.43],
  eject: [0.069, 0.168, -0.069],
  grip_l: [-0.021, 0.07, -0.155],
  grip_r: [0, 0.07, 0.241]
}
const ARM_GRIPS = {
  grip_l: [-0.078, 0.029, -0.032],
  grip_r: [0, 0.029, 0.049]
}

/**
 * Three-tier local light rig. Tier 1 keeps the tourbillon brighter than the outer case walls,
 * tier 2 traces the combat lanes, tier 3 sits right beside the warm lamp props.
 */
const LOCAL_LIGHTS = [
  { tier: 'hero', position: [0, 17.5, 0], color: '#a8dcff', intensity: 200, range: 36 },
  { tier: 'hero', position: [0, 5.4, 0], color: '#ffae4a', intensity: 220, range: 22 },
  { tier: 'lane', position: [14, 4.4, 12], color: '#84d4ff', intensity: 66, range: 15 },
  { tier: 'lane', position: [-14, 4.4, -12], color: '#84d4ff', intensity: 66, range: 15 },
  { tier: 'lane', position: [0, 4.6, -21.5], color: '#ff4a5c', intensity: 60, range: 16 },
  { tier: 'lane', position: [0, 3.6, 21.5], color: '#ffc27a', intensity: 62, range: 14 },
  { tier: 'lane', position: [-16, 5.2, 12], color: '#ffb668', intensity: 120, range: 18 },
  { tier: 'lane', position: [16, 5.2, -12], color: '#ffb668', intensity: 120, range: 18 }
]

/**
 * S04 composite dressing on top of the S01 cover clusters: every entry is one vignette
 * (lamp / beacon / angled cover). Entries that would collide with an authored cluster item are
 * skipped automatically, so the design layout always wins.
 */
const S04_FILL = [
  { asset: 'lamp', at: [7.6, 19.4], yaw: 0, light: 44 },
  { asset: 'lamp', at: [-8.4, 19.6], yaw: 0, light: 44 },
  { asset: 'lamp', at: [11.2, 8.4], yaw: 0, light: 40 },
  { asset: 'lamp', at: [-11.4, 9.6], yaw: 0, light: 40 },
  { asset: 'lamp', at: [9.4, -9.2], yaw: 0, light: 40 },
  { asset: 'lamp', at: [-9.6, -9.8], yaw: 0, light: 40 },
  { asset: 'lamp', at: [-7.2, -21.2], yaw: 0, light: 38 },
  { asset: 'lamp', at: [7.4, -21.6], yaw: 0, light: 38 },
  { asset: 'lamp', at: [22.6, 3.8], yaw: 0, light: 36 },
  { asset: 'lamp', at: [-22.8, -4.6], yaw: 0, light: 36 },
  { asset: 'lamp', at: [16.2, 16.8], yaw: 0, light: 36 },
  { asset: 'lamp', at: [-16.6, 17.2], yaw: 0, light: 36 },
  { asset: 'coverPrism', at: [6.4, 6.2], yaw: 30 },
  { asset: 'coverPrism', at: [-6.2, -1.4], yaw: -40 },
  { asset: 'coverFull', at: [-12.6, 16.6], yaw: 30 },
  { asset: 'coverPrism', at: [12.2, 18.4], yaw: -20 },
  { asset: 'coverFull', at: [12.8, -11.6], yaw: 20 },
  { asset: 'coverPrism', at: [-12.4, -12.6], yaw: -30 },
  { asset: 'beacon', at: [16.6, -6.4], yaw: 60 },
  { asset: 'beacon', at: [-16.4, 8.8], yaw: 30 },
  // 交火通道补密度（G03 东走廊 / G04 西平台下 / G08 西北）：全部偏离机位主视线 >= 2.6 m，
  // 不遮挡焦点主体（G03 侦察蜂、G08 折光链目标），把最紧的裸地占比压出安全余量。
  { asset: 'coverPrism', at: [4.2, -4.5], yaw: 20 },
  { asset: 'coverFull', at: [11.2, -5.5], yaw: -15 },
  { asset: 'lamp', at: [11.2, 2.0], yaw: 0, light: 34 },
  { asset: 'coverPrism', at: [-19.0, -3.5], yaw: -30 },
  { asset: 'coverFull', at: [-12.5, 6.5], yaw: 25 }
]

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function trs(px, py, pz, rotationYDeg = 0, sx = 1, sy = sx, sz = sx) {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotationYDeg * DEG)
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz))
}

/** Full rotation matrix from an explicit basis (used for chains and leaning gears). */
function basisMatrix(position, xAxis, yAxis, zAxis, scale = 1) {
  const m = new THREE.Matrix4()
  m.makeBasis(xAxis.clone().normalize(), yAxis.clone().normalize(), zAxis.clone().normalize())
  m.scale(new THREE.Vector3(scale, scale, scale))
  m.setPosition(position)
  return m
}

/** Maps the fallen-hand model so its low deck tip lands on `start` and its high tip on `end`. */
function rampMatrix(start, end, width) {
  const dx = end[0] - start[0]
  const dz = end[2] - start[2]
  const length = Math.hypot(dx, dz)
  const rise = end[1] - start[1]
  const theta = Math.atan2(dx / length, dz / length)
  const run = BRIDGE.highZ - BRIDGE.lowZ
  const climb = BRIDGE.highY - BRIDGE.lowY
  return new THREE.Matrix4()
    .makeTranslation(start[0], start[1], start[2])
    .multiply(new THREE.Matrix4().makeRotationY(theta))
    .multiply(new THREE.Matrix4().makeScale(width / BRIDGE.width, rise / climb, length / run))
    .multiply(new THREE.Matrix4().makeTranslation(0, -BRIDGE.lowY, -BRIDGE.lowZ))
}

function finishGeometry(geometry) {
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  const extent = geometry.boundingBox.getSize(new THREE.Vector3())
  geometry.userData.detailShape = [extent.x, extent.y, extent.z, 0]
  return geometry
}

/** Procedural spur gear with beveled teeth, hub bore and spoke windows (metres, UV in metres). */
function makeGearGeometry({ teeth = 28, outerR = 5, rootR = 4.35, hubR = 1.1, rim = 0.75, thickness = 0.55, spokes = 6 } = {}) {
  const shape = new THREE.Shape()
  const step = (Math.PI * 2) / teeth
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step
    const pts = [
      [rootR, a0],
      [rootR, a0 + step * 0.18],
      [outerR, a0 + step * 0.32],
      [outerR, a0 + step * 0.68],
      [rootR, a0 + step * 0.82]
    ]
    pts.forEach(([r, a], k) => {
      const x = Math.cos(a) * r
      const y = Math.sin(a) * r
      if (i === 0 && k === 0) shape.moveTo(x, y)
      else shape.lineTo(x, y)
    })
  }
  shape.closePath()
  const bore = new THREE.Path()
  bore.absarc(0, 0, hubR * 0.42, 0, Math.PI * 2, true)
  shape.holes.push(bore)
  const innerR = rootR - rim
  for (let s = 0; s < spokes; s++) {
    const a0 = (s / spokes) * Math.PI * 2 + 0.14
    const a1 = ((s + 1) / spokes) * Math.PI * 2 - 0.14
    const hole = new THREE.Path()
    hole.absarc(0, 0, innerR, a0, a1, false)
    hole.absarc(0, 0, hubR, a1, a0, true)
    hole.closePath()
    shape.holes.push(hole)
  }
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 2,
    curveSegments: 18
  })
  geometry.translate(0, 0, -thickness / 2)
  return finishGeometry(geometry)
}

/** Annular band in the XY plane with normalised (u along the arc, v across the band) UVs. */
function makeArcBandGeometry({ radius, width, thickness, start, end, segments = 64 }) {
  const r0 = radius - width / 2
  const shape = new THREE.Shape()
  shape.absarc(0, 0, radius + width / 2, start, end, false)
  shape.absarc(0, 0, r0, end, start, true)
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 1,
    curveSegments: segments
  })
  geometry.translate(0, 0, -thickness / 2)
  const position = geometry.attributes.position
  const uv = geometry.attributes.uv
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const y = position.getY(i)
    const angle = Math.atan2(y, x)
    const t = THREE.MathUtils.clamp((angle - start) / (end - start), 0, 1)
    uv.setXY(i, t, THREE.MathUtils.clamp((Math.hypot(x, y) - r0) / width, 0, 1))
  }
  uv.needsUpdate = true
  return finishGeometry(geometry)
}

/** Flat ring with a raised lip, used for the dais rings and the drainage channels. */
function makeRingGeometry({ innerR, outerR, height = 0.12, segments = 72 }) {
  const shape = new THREE.Shape()
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false)
  const hole = new THREE.Path()
  hole.absarc(0, 0, innerR, 0, Math.PI * 2, true)
  shape.holes.push(hole)
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: segments
  })
  geometry.rotateX(-Math.PI / 2)
  return finishGeometry(geometry)
}

/** Sloped deck slab (walkable ramp) with bevelled edges, built along +Z and centred on the origin. */
function makeRampDeckGeometry(length, width, thickness = 0.22) {
  const shape = new THREE.Shape()
  const half = width / 2
  shape.moveTo(-half, 0)
  shape.lineTo(half, 0)
  shape.lineTo(half, thickness)
  shape.lineTo(-half, thickness)
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: 1
  })
  geometry.translate(0, -thickness, -length / 2)
  return finishGeometry(geometry)
}

/** Catenary chain of torus links between two anchors. */
function chainTransforms(from, to, sag, linkLength = 0.3) {
  const a = new THREE.Vector3(...from)
  const b = new THREE.Vector3(...to)
  const span = a.distanceTo(b)
  const count = Math.max(8, Math.round((span * 1.12) / linkLength))
  const out = []
  const tangent = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  const side = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const point = new THREE.Vector3()
  for (let i = 0; i <= count; i++) {
    const t = i / count
    point.lerpVectors(a, b, t)
    point.y -= sag * 4 * t * (1 - t)
    tangent.subVectors(b, a)
    tangent.y -= sag * 4 * (1 - 2 * t)
    tangent.normalize()
    side.crossVectors(tangent, up).normalize()
    normal.crossVectors(side, tangent).normalize()
    // Alternate the link plane by 90 degrees so the chain reads as interlocked links.
    const roll = i % 2 === 0 ? 0 : Math.PI / 2
    const xAxis = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(normal, Math.sin(roll))
    const zAxis = side.clone().multiplyScalar(-Math.sin(roll)).addScaledVector(normal, Math.cos(roll))
    out.push(basisMatrix(point, xAxis, tangent, zAxis, 1))
  }
  return out
}

/** Enamel dial texture: Roman numerals, gold trim and hairline cracks (no external image). */
function createDialTexture(numerals) {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height)
  gradient.addColorStop(0, '#f4f1e6')
  gradient.addColorStop(0.5, '#e9e4d6')
  gradient.addColorStop(1, '#d2ccbb')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const rand = mulberry32(4471)
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(60,52,40,${0.02 + rand() * 0.05})`
    ctx.fillRect(rand() * canvas.width, rand() * canvas.height, 2 + rand() * 5, 1 + rand() * 2)
  }
  ctx.fillStyle = '#b08a3c'
  ctx.fillRect(0, 0, canvas.width, 14)
  ctx.fillRect(0, canvas.height - 14, canvas.width, 14)
  ctx.fillStyle = '#7b5c22'
  ctx.fillRect(0, 14, canvas.width, 4)
  ctx.fillRect(0, canvas.height - 18, canvas.width, 4)
  ctx.strokeStyle = '#1c1a17'
  ctx.lineWidth = 3
  for (let i = 0; i <= 120; i++) {
    const x = (i / 120) * canvas.width
    ctx.beginPath()
    ctx.moveTo(x, 26)
    ctx.lineTo(x, i % 10 === 0 ? 54 : 40)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x, canvas.height - 26)
    ctx.lineTo(x, canvas.height - (i % 10 === 0 ? 54 : 40))
    ctx.stroke()
  }
  ctx.fillStyle = '#14110d'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '700 168px "Times New Roman", "Songti SC", serif'
  numerals.forEach((label, i) => {
    const x = ((i + 0.5) / numerals.length) * canvas.width
    ctx.fillText(label, x, canvas.height / 2 + 4)
    if (i > 0) {
      ctx.strokeStyle = 'rgba(20,17,13,0.55)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x - canvas.width / numerals.length / 2, 60)
      ctx.lineTo(x - canvas.width / numerals.length / 2, canvas.height - 60)
      ctx.stroke()
    }
  })
  ctx.strokeStyle = 'rgba(40,34,26,0.55)'
  ctx.lineWidth = 2
  for (let c = 0; c < 9; c++) {
    let x = rand() * canvas.width
    let y = rand() * canvas.height
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let s = 0; s < 7; s++) {
      x += (rand() - 0.5) * 120
      y += (rand() - 0.5) * 90
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 16
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  return texture
}

/**
 * Procedural HalfFloat HDR storm environment: cold shattered-aperture peaks overhead (so curved
 * brass / steel catch crisp sky streaks), warm brass + lamp bounce bands around the horizon (so
 * shadow sides stay sculpted instead of crushing to black) and a wet-deck floor lobe below.
 */
function createStormEnvironment({ width = 256, height = 128, gain = 1.5 } = {}) {
  const data = new Uint16Array(width * height * 4)
  const toHalf = THREE.DataUtils.toHalfFloat
  const hotSpots = [
    { azimuth: -1.9, elevation: 0.95, radius: 0.16, gain: 14 },
    { azimuth: 2.4, elevation: 1.05, radius: 0.13, gain: 11 }
  ]
  for (let y = 0; y < height; y++) {
    const elevation = ((y + 0.5) / height - 0.5) * Math.PI
    const dy = Math.sin(elevation)
    const cosE = Math.cos(elevation)
    for (let x = 0; x < width; x++) {
      const azimuth = ((x + 0.5) / width - 0.5) * Math.PI * 2
      const dx = Math.cos(azimuth) * cosE
      const dz = Math.sin(azimuth) * cosE
      const aperture = Math.pow(Math.max(0, dy), 6)
      const sky = Math.max(0, dy)
      const cold = 1.2 + 13 * aperture + 1.5 * sky
      let r = cold * 0.66
      let g = cold * 0.85
      let b = cold * 1.0
      const horizon = Math.exp(-Math.pow((dy - 0.05) / 0.2, 2))
      const warm = horizon * (3.4 + 2.2 * (0.5 + 0.5 * Math.sin(azimuth * 3)))
      r += warm * 1.0
      g += warm * 0.7
      b += warm * 0.34
      const ground = Math.max(0, -dy)
      r += ground * 0.42
      g += ground * 0.6
      b += ground * 0.78
      for (const spot of hotSpots) {
        const d = Math.hypot(
          dx - Math.cos(spot.azimuth) * Math.cos(spot.elevation),
          dy - Math.sin(spot.elevation),
          dz - Math.sin(spot.azimuth) * Math.cos(spot.elevation)
        )
        const k = Math.exp(-Math.pow(d / spot.radius, 2)) * spot.gain
        r += k * 0.75
        g += k * 0.9
        b += k * 1.0
      }
      const o = (y * width + x) * 4
      data[o] = toHalf(Math.min(r * gain, 90))
      data[o + 1] = toHalf(Math.min(g * gain, 90))
      data[o + 2] = toHalf(Math.min(b * gain, 90))
      data[o + 3] = toHalf(1)
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

/** Single-draw velocity-stretched rain streaks (additive, no depth write, no shadows). */
function createStormRain({ count = 11000, radius = 31, height = 24 } = {}) {
  const geometry = new THREE.BufferGeometry()
  const seeds = new Float32Array(count * 4 * 4)
  const corners = new Float32Array(count * 4 * 2)
  const index = new Uint32Array(count * 6)
  const rand = mulberry32(7731)
  for (let i = 0; i < count; i++) {
    const angle = rand() * Math.PI * 2
    const r = Math.sqrt(rand()) * radius
    const x = Math.cos(angle) * r
    const z = Math.sin(angle) * r
    const phase = rand()
    const speed = 0.75 + rand() * 0.5
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 4
      seeds[o] = x
      seeds[o + 1] = z
      seeds[o + 2] = phase
      seeds[o + 3] = speed
      corners[(i * 4 + v) * 2] = v % 2 === 0 ? -1 : 1
      corners[(i * 4 + v) * 2 + 1] = v < 2 ? 0 : 1
    }
    const b = i * 4
    index.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6)
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3))
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
  geometry.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0.6, 0.82, 1.0) },
      uWind: { value: new THREE.Vector2(0.22, 0.07) },
      uLength: { value: 1.4 },
      uWidth: { value: 0.011 },
      uTop: { value: height },
      uHeight: { value: height }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec4 aSeed;
      attribute vec2 aCorner;
      uniform float uTime, uLength, uWidth, uTop, uHeight;
      uniform vec2 uWind;
      varying vec2 vCorner;
      varying float vFade;
      varying float vGain;
      void main() {
        vCorner = aCorner;
        vec3 fall = normalize(vec3(uWind.x, -1.0, uWind.y));
        float t = fract(aSeed.z + uTime * aSeed.w * 0.62);
        vec3 base = vec3(aSeed.x, uTop - t * uHeight, aSeed.y);
        vec3 world = base + fall * (aCorner.y * uLength * (0.7 + aSeed.w * 0.6));
        vec3 toCam = cameraPosition - world;
        float dist = length(toCam);
        vec3 side = normalize(cross(fall, toCam));
        world += side * aCorner.x * uWidth * (1.0 + dist * 0.03);
        // Never draw streaks across the lens: the veil starts 2.2 m out and thins with distance.
        vFade = smoothstep(2.2, 7.0, dist) * (1.0 - smoothstep(26.0, 40.0, dist));
        // Only a quarter of the streaks catch the lamps; the rest stay a faint veil.
        vGain = 0.4 + 0.6 * step(0.75, fract(aSeed.z * 7.31 + aSeed.w * 3.17));
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vCorner;
      varying float vFade;
      varying float vGain;
      void main() {
        // 1-|x| 在丝带边缘会因插值浮点误差略小于 0：pow(负数) = NaN，且负值加法混合会把 HDR 缓冲
        // 减成负数，经 TAA / bloom 降采样后扩散成纯黑方块。两处都必须钳制到 0。
        float a = pow(max(0.0, 1.0 - abs(vCorner.x)), 1.6) * smoothstep(0.0, 0.3, vCorner.y) * max(0.0, 1.0 - vCorner.y * 0.6);
        gl_FragColor = vec4(max(vec3(0.0), uColor * a * vFade * vGain * 0.42), 1.0);
      }`
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'weather::storm_rain'
  mesh.frustumCulled = false
  mesh.userData.prismShadow = false
  mesh.userData.prismContact = false
  mesh.userData.noLOD = true
  return {
    mesh,
    update(time) {
      material.uniforms.uTime.value = time
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}

/** Additive billboards: lamp glow halos, rising steam plumes and HDR flare stars (one draw call). */
function createBillboards(spots, { size = 1.6, color = [1, 0.72, 0.36], gain = 1.6, rise = 0, life = 0, star = 0 } = {}) {
  const count = spots.length
  const geometry = new THREE.BufferGeometry()
  const seeds = new Float32Array(count * 4 * 4)
  const corners = new Float32Array(count * 4 * 2)
  const index = new Uint32Array(count * 6)
  spots.forEach((spot, i) => {
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 4
      seeds[o] = spot[0]
      seeds[o + 1] = spot[1]
      seeds[o + 2] = spot[2]
      seeds[o + 3] = spot[3] ?? i / count
      corners[(i * 4 + v) * 2] = v % 2 === 0 ? -1 : 1
      corners[(i * 4 + v) * 2 + 1] = v < 2 ? -1 : 1
    }
    const b = i * 4
    index.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6)
  })
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3))
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4))
  geometry.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color[0], color[1], color[2]) },
      uGain: { value: gain },
      uSize: { value: size },
      uRise: { value: rise },
      uLife: { value: life },
      uStar: { value: star }
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec4 aSeed;
      attribute vec2 aCorner;
      uniform float uTime, uSize, uRise, uLife;
      varying vec2 vCorner;
      varying float vAge;
      void main() {
        vCorner = aCorner;
        float age = uLife > 0.0 ? fract(aSeed.w + uTime / uLife) : 0.0;
        vAge = age;
        vec3 base = aSeed.xyz + vec3(sin(uTime * 0.7 + aSeed.w * 40.0) * 0.12 * age, uRise * age, cos(uTime * 0.5 + aSeed.w * 31.0) * 0.12 * age);
        float size = uSize * (uLife > 0.0 ? (0.45 + age * 1.35) : 1.0);
        vec4 view = viewMatrix * vec4(base, 1.0);
        view.xy += aCorner * size;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uGain, uLife, uStar;
      varying vec2 vCorner;
      varying float vAge;
      void main() {
        float d = length(vCorner);
        float soft = pow(max(0.0, 1.0 - d), 2.2);
        float rays = pow(max(0.0, 1.0 - abs(vCorner.x) * 7.0), 2.0) * pow(max(0.0, 1.0 - abs(vCorner.y)), 1.6)
          + pow(max(0.0, 1.0 - abs(vCorner.y) * 7.0), 2.0) * pow(max(0.0, 1.0 - abs(vCorner.x)), 1.6);
        float a = mix(soft, soft * 0.55 + rays * 0.85, uStar);
        float lifeFade = uLife > 0.0 ? smoothstep(0.0, 0.12, vAge) * (1.0 - vAge) : 1.0;
        gl_FragColor = vec4(max(vec3(0.0), uColor * uGain * a * lifeFade), 1.0);
      }`
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'fx::billboards'
  mesh.frustumCulled = false
  mesh.userData.prismShadow = false
  mesh.userData.prismContact = false
  mesh.userData.noLOD = true
  return {
    mesh,
    update(time) {
      material.uniforms.uTime.value = time
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}

/** Frozen lightning bolts seen through the shattered dome (additive HDR ribbons). */
function createLightning(seed = 91) {
  const rand = mulberry32(seed)
  const positions = []
  const indices = []
  const bolts = [
    { from: [-9, 34, -16], to: [-3, 15, -9] },
    { from: [11, 36, -12], to: [5, 16, -4] },
    { from: [-2, 38, 12], to: [3, 17, 6] }
  ]
  for (const bolt of bolts) {
    const a = new THREE.Vector3(...bolt.from)
    const b = new THREE.Vector3(...bolt.to)
    const steps = 16
    const points = []
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const p = a.clone().lerp(b, t)
      const jitter = Math.sin(t * Math.PI) * 2.4
      p.x += (rand() - 0.5) * jitter
      p.z += (rand() - 0.5) * jitter
      points.push(p)
    }
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i]
      const p1 = points[i + 1]
      const dir = p1.clone().sub(p0).normalize()
      const toCenter = new THREE.Vector3(0, 12, 0).sub(p0).normalize()
      const side = dir.clone().cross(toCenter).normalize().multiplyScalar(0.05 + rand() * 0.05)
      const base = positions.length / 3
      positions.push(p0.x - side.x, p0.y - side.y, p0.z - side.z)
      positions.push(p0.x + side.x, p0.y + side.y, p0.z + side.z)
      positions.push(p1.x - side.x, p1.y - side.y, p1.z - side.z)
      positions.push(p1.x + side.x, p1.y + side.y, p1.z + side.z)
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.72, 0.88, 1.0).multiplyScalar(3.2),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'weather::lightning'
  mesh.userData.prismShadow = false
  mesh.userData.prismContact = false
  mesh.userData.noLOD = true
  return {
    mesh,
    update() {},
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}

/**
 * Camera-facing soft ribbon batch (muzzle beam, pellet fan, sparks). One draw call, additive HDR,
 * zero texture samplers — never BoxGeometry sparks.
 */
function createRibbonBatch(segments, cameraPosition) {
  const count = segments.length
  const positions = new Float32Array(count * 4 * 3)
  const corners = new Float32Array(count * 4 * 2)
  const colors = new Float32Array(count * 4 * 4)
  const index = new Uint32Array(count * 6)
  const dir = new THREE.Vector3()
  const toCam = new THREE.Vector3()
  const side = new THREE.Vector3()
  const mid = new THREE.Vector3()
  segments.forEach((seg, i) => {
    dir.subVectors(seg.head, seg.tail)
    mid.addVectors(seg.tail, seg.head).multiplyScalar(0.5)
    toCam.subVectors(cameraPosition, mid)
    side.crossVectors(dir, toCam).normalize().multiplyScalar(seg.width * 0.5)
    const taper = seg.taper ?? 0.35
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 3
      const base = v < 2 ? seg.tail : seg.head
      const s = v % 2 === 0 ? -1 : 1
      positions[o] = base.x + side.x * s
      positions[o + 1] = base.y + side.y * s
      positions[o + 2] = base.z + side.z * s
      const c = (i * 4 + v) * 2
      corners[c] = s
      corners[c + 1] = v < 2 ? 0 : 1
      const col = (i * 4 + v) * 4
      colors[col] = seg.color[0]
      colors[col + 1] = seg.color[1]
      colors[col + 2] = seg.color[2]
      colors[col + 3] = seg.gain * (v < 2 ? taper : 1)
    }
    const b = i * 4
    index.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2))
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 4))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec2 aCorner;
      attribute vec4 aColor;
      varying vec2 vCorner;
      varying vec4 vColor;
      void main() {
        vCorner = aCorner;
        vColor = aColor;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec2 vCorner;
      varying vec4 vColor;
      void main() {
        float across = max(0.0, 1.0 - abs(vCorner.x));
        float a = across * across * smoothstep(0.0, 0.08, vCorner.y);
        gl_FragColor = vec4(max(vec3(0.0), vColor.rgb * vColor.a * a), 1.0);
      }`
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'fx::ribbon_batch'
  mesh.frustumCulled = false
  mesh.userData.prismShadow = false
  mesh.userData.prismContact = false
  mesh.userData.noLOD = true
  return {
    mesh,
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}

/** Coverage-probe identifier: only the bare deck counts as `bare_floor`. */
export function identifySceneLayer(mesh) {
  return mesh?.userData?.layer ?? null
}

/**
 * Computes visible-surface-area-weighted Specular (>= 70%) & Metallic (>= 40%) ratios.
 */
export function computeMaterialQuotas(scene, { specularRoughnessMax = 0.55, metallicMin = 0.5 } = {}) {
  let totalArea = 0
  let specularArea = 0
  let metallicArea = 0
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const cross = new THREE.Vector3()
  const instMat = new THREE.Matrix4()
  const instScale = new THREE.Vector3()
  const dummyPos = new THREE.Vector3()
  const dummyQuat = new THREE.Quaternion()

  scene.updateMatrixWorld(true)
  scene.traverse(node => {
    if (!node.isMesh || !node.visible || node.userData?.prismShadow === false) return
    const geo = node.geometry
    const pos = geo?.attributes?.position
    if (!pos) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    const mat = mats[0]
    if (!mat || !mat.isMeshStandardMaterial) return

    let meshArea = 0
    const idx = geo.index
    const triCount = idx ? idx.count : pos.count
    for (let i = 0; i < triCount; i += 3) {
      const i0 = idx ? idx.getX(i) : i
      const i1 = idx ? idx.getX(i + 1) : i + 1
      const i2 = idx ? idx.getX(i + 2) : i + 2
      a.fromBufferAttribute(pos, i0).applyMatrix4(node.matrixWorld)
      b.fromBufferAttribute(pos, i1).applyMatrix4(node.matrixWorld)
      c.fromBufferAttribute(pos, i2).applyMatrix4(node.matrixWorld)
      ab.subVectors(b, a)
      ac.subVectors(c, a)
      meshArea += cross.crossVectors(ab, ac).length() * 0.5
    }

    let area = meshArea
    if (node.isInstancedMesh && node.count > 0) {
      let scaleSum = 0
      for (let k = 0; k < node.count; k++) {
        node.getMatrixAt(k, instMat)
        instMat.decompose(dummyPos, dummyQuat, instScale)
        const s = (Math.abs(instScale.x) + Math.abs(instScale.y) + Math.abs(instScale.z)) / 3
        scaleSum += s * s
      }
      area = meshArea * scaleSum
    }

    totalArea += area
    if (Number(mat.roughness ?? 1) <= specularRoughnessMax || Boolean(mat.roughnessMap)) {
      specularArea += area
    }
    if (Number(mat.metalness ?? 0) >= metallicMin) {
      metallicArea += area
    }
  })

  return {
    totalArea: Number(totalArea.toFixed(2)),
    specularRatio: totalArea > 0 ? Number((specularArea / totalArea).toFixed(4)) : 0,
    metallicRatio: totalArea > 0 ? Number((metallicArea / totalArea).toFixed(4)) : 0
  }
}

/** Copies the triangles whose centroid satisfies `keep` into a new geometry (viewmodel arms). */
function subsetGeometry(geometry, keep) {
  const src = geometry.index ? geometry.toNonIndexed() : geometry
  const pos = src.attributes.position
  const picked = []
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3
    if (keep(cx)) picked.push(i)
  }
  const out = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries(src.attributes)) {
    const itemSize = attribute.itemSize
    const array = new Float32Array(picked.length * 3 * itemSize)
    picked.forEach((tri, n) => {
      for (let v = 0; v < 3; v++) {
        for (let k = 0; k < itemSize; k++) {
          array[(n * 3 + v) * itemSize + k] = attribute.array[(tri + v) * itemSize + k]
        }
      }
    })
    out.setAttribute(name, new THREE.BufferAttribute(array, itemSize))
  }
  return finishGeometry(out)
}

/**
 * Builds the three-layer combat level and returns
 * `{ scene, bindings, colliders, walkMeshes, shootableMeshes, stats, actors, createViewmodel,
 * attachViewmodel, stageShot, suspendForCoverage, passes, getMaterialQuotas, dispose }`.
 */
export async function buildLevelScene({
  layout = {},
  assetBase = 'assets/models/',
  assetIds = Object.keys(LEVEL_ASSET_FILES),
  actors = false
} = {}) {
  const scene = new THREE.Scene()
  scene.name = 'fps-level'
  const bounds = layout.bounds || [-28, -28, 28, 28]
  const floorY = Number.isFinite(layout.floor) ? layout.floor : 0
  const [x0, z0, x1, z1] = bounds
  const spanX = x1 - x0
  const spanZ = z1 - z0
  const centerX = (x0 + x1) * 0.5
  const centerZ = (z0 + z1) * 0.5
  const disposables = []
  const colliders = []
  // 射击专用有向碰撞盒（掩体 / 立柱 / 灯具 / 陀飞轮 / 闸门）。角色移动仍只用 colliders。
  const shotBoxes = []
  const walkMeshes = []
  const shootableMeshes = []

  // ---------------------------------------------------------------- asset load
  const loader = createAssetLoader()
  const canonical = new Map()
  const canonicalMaterial = material => {
    const slot = String(material?.name || '').split('::')[1]
    if (!slot || !SHARED_SLOTS.has(slot)) return material
    let shared = canonical.get(slot)
    if (!shared) {
      shared = material
      canonical.set(slot, material)
    }
    return shared
  }
  const prepareMaterial = material => {
    if (!material) return material
    // Transmission would force an extra opaque pass on every Render Core capture
    // (shadow / reflection / probe); the crystal reads as glossy faceted quartz instead.
    if (material.isMeshPhysicalMaterial && material.transmission > 0) {
      material.transmission = 0
      material.thickness = 0
      material.transparent = false
      material.opacity = 1
    }
    // Chrome spindles mirror the cold aperture lobe and read as blown-out white blocks.
    // A darker steel albedo keeps them as machined steel instead of paper-white cubes.
    if (String(material.name || '').endsWith('::chrome_spindle')) {
      material.color.setRGB(0.08, 0.1, 0.13)
      material.roughness = 0.34
    }
    // Blue enamel is the outer case background: keep it deep navy so the tourbillon, the gate
    // and the combat lanes stay the brightest things in frame (lighting hierarchy).
    if (String(material.name || '').endsWith('::gloss_enamel')) {
      material.color.setRGB(0.52, 0.55, 0.64)
    }
    if (String(material.name || '').endsWith('::ruby_bearing')) {
      material.color.setRGB(0.25, 0.012, 0.035)
      material.roughness = 0.18
      material.emissive.setRGB(0.533, 0.0195, 0.065)
      material.emissiveIntensity = 0.3
    }
    return material
  }

  const assets = new Map()
  const loadAsset = async (id, file) => {
    const gltf = await loader.loadGlb(assetBase + file)
    gltf.scene.updateMatrixWorld(true)
    const parts = []
    const sockets = {}
    gltf.scene.traverse(node => {
      if (node.isMesh) {
        const geometry = node.geometry
        if (!node.matrixWorld.equals(new THREE.Matrix4())) geometry.applyMatrix4(node.matrixWorld)
        if (!geometry.boundingBox) geometry.computeBoundingBox()
        const extent = geometry.boundingBox.getSize(new THREE.Vector3())
        geometry.userData.detailShape = [extent.x, extent.y, extent.z, 0]
        parts.push({ geometry, material: prepareMaterial(canonicalMaterial(node.material)) })
      } else if (node.name && node.name.startsWith('socket_')) {
        sockets[node.name] = node.getWorldPosition(new THREE.Vector3())
      }
    })
    assets.set(id, { id, parts, sockets })
  }
  await Promise.all([
    ...assetIds.map(id => (LEVEL_ASSET_FILES[id] ? loadAsset(id, LEVEL_ASSET_FILES[id]) : Promise.resolve())),
    ...(actors ? Object.entries(ACTOR_ASSET_FILES).map(([id, file]) => loadAsset(id, file)) : [])
  ])

  const slotMaterial = (slot, fallback) => canonical.get(slot) ?? fallback
  const crystalMaterial = canonical.get('faceted_crystal')
  if (crystalMaterial) {
    crystalMaterial.color.setRGB(0.1, 0.3, 0.46)
    crystalMaterial.metalness = 0.55
    crystalMaterial.roughness = 0.12
    crystalMaterial.emissive.setRGB(0.02, 0.09, 0.16)
    crystalMaterial.emissiveIntensity = 1
  }

  // Dome panes are large flat facets: a dedicated darker glass keeps them from mirroring the
  // aperture lobe as flat white sheets, while the deck crystals keep the full gloss.
  const domeCrystal = crystalMaterial ? crystalMaterial.clone() : null
  if (domeCrystal) {
    domeCrystal.name = 'level::dome_crystal'
    domeCrystal.color.set('#68a8d8')
    domeCrystal.metalness = 0.3
    domeCrystal.roughness = 0.08
    domeCrystal.transparent = true
    domeCrystal.opacity = 0.31
    domeCrystal.depthWrite = false
    domeCrystal.emissive.setRGB(0.02, 0.07, 0.12)
    domeCrystal.emissiveIntensity = 0.6
    disposables.push(domeCrystal)
  }

  const layerGroup = new THREE.Group()
  layerGroup.name = 'level-layers'
  scene.add(layerGroup)

  const tagMesh = (mesh, layer, extra = {}) => {
    mesh.userData.layer = layer
    mesh.userData.prismContact = layer !== 'viewmodel'
    Object.assign(mesh.userData, extra)
    if (layer !== 'viewmodel') shootableMeshes.push(mesh)
  }

  const instanced = (assetOrId, transforms, layer, extra = {}) => {
    const asset = typeof assetOrId === 'string' ? assets.get(assetOrId) : assetOrId
    const assetId = asset ? asset.id : 'custom'
    if (!asset || !transforms.length) return null
    const group = new THREE.Group()
    group.name = 'inst::' + assetId
    for (const part of asset.parts) {
      const cells = createStaticCells(part.geometry, part.material, transforms, CELL_SIZE)
      for (const cell of cells.cells) tagMesh(cell, layer, extra)
      group.add(cells.group)
      disposables.push(cells)
    }
    layerGroup.add(group)
    return group
  }

  const placed = (assetId, matrix, layer, extra = {}) => {
    const asset = assets.get(assetId)
    if (!asset) return null
    const group = new THREE.Group()
    group.name = 'obj::' + assetId
    group.applyMatrix4(matrix)
    for (const part of asset.parts) {
      const mesh = new THREE.Mesh(part.geometry, part.material)
      tagMesh(mesh, layer, extra)
      group.add(mesh)
    }
    layerGroup.add(group)
    return group
  }

  const procedural = (geometry, material, layer, extra = {}) => {
    const mesh = new THREE.Mesh(geometry, material)
    tagMesh(mesh, layer, extra)
    layerGroup.add(mesh)
    disposables.push(geometry)
    return mesh
  }

  const proceduralCells = (geometry, material, transforms, layer, extra = {}) => {
    if (!transforms.length) return null
    const cells = createStaticCells(geometry, material, transforms, CELL_SIZE)
    for (const cell of cells.cells) tagMesh(cell, layer, extra)
    layerGroup.add(cells.group)
    disposables.push(cells, geometry)
    return cells.group
  }

  /**
   * Registers a yaw-oriented shooting box for a placed asset so bullets stop on the cover itself
   * instead of flying through to the far case wall.
   */
  const addShotBox = (assetId, matrix, surface = 'metal', shrink = 0.94) => {
    const asset = assets.get(assetId)
    if (!asset) return
    const local = new THREE.Box3()
    for (const part of asset.parts) {
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox()
      local.union(part.geometry.boundingBox)
    }
    if (local.isEmpty()) return
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    matrix.decompose(pos, quat, scl)
    const yaw = new THREE.Euler().setFromQuaternion(quat, 'YXZ').y
    const c = local.getCenter(new THREE.Vector3()).multiply(scl)
    const h = local.getSize(new THREE.Vector3()).multiply(scl).multiplyScalar(0.5 * shrink)
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    shotBoxes.push({
      cx: pos.x + c.x * cos + c.z * sin,
      cy: pos.y + c.y,
      cz: pos.z - c.x * sin + c.z * cos,
      hx: h.x,
      hy: h.y,
      hz: h.z,
      cos,
      sin,
      surface
    })
  }

  // ---------------------------------------------------------------- macro layer
  const groundMeshes = []
  const floorTransforms = []
  const tiles = Math.round(spanX / FLOOR.tile)
  for (let ix = 0; ix < tiles; ix++) {
    for (let iz = 0; iz < Math.round(spanZ / FLOOR.tile); iz++) {
      floorTransforms.push(
        trs(x0 + FLOOR.tile * 0.5 + ix * FLOOR.tile, floorY - FLOOR.deckY, z0 + FLOOR.tile * 0.5 + iz * FLOOR.tile)
      )
    }
  }
  const floorGroup = instanced('floor', floorTransforms, 'bare_floor', { walk: true })
  floorGroup?.traverse(node => {
    if (node.isMesh) {
      node.geometry.userData.walk = true
      groundMeshes.push(node)
      walkMeshes.push(node)
    }
  })

  // Circular watch case: 20 faceted panels whose chord matches the panel width, so the ring
  // closes without gaps and every bay faces the centre.
  const wallTransforms = []
  const pilasterTransforms = []
  for (let i = 0; i < WALL_COUNT; i++) {
    const a = (i / WALL_COUNT) * Math.PI * 2
    const px = centerX + Math.cos(a) * CASE_RADIUS
    const pz = centerZ + Math.sin(a) * CASE_RADIUS
    const yaw = Math.atan2(-Math.cos(a), -Math.sin(a)) / DEG
    wallTransforms.push(trs(px, floorY, pz, yaw))
    if (i % 2 === 1) {
      const b = a + Math.PI / WALL_COUNT
      pilasterTransforms.push(
        trs(centerX + Math.cos(b) * (CASE_RADIUS - 1.1), floorY, centerZ + Math.sin(b) * (CASE_RADIUS - 1.1),
          Math.atan2(-Math.cos(b), -Math.sin(b)) / DEG, 1.55)
      )
    }
  }
  instanced('wall', wallTransforms, 'macro')
  instanced('pillar', pilasterTransforms, 'macro')

  const wallTop = floorY + WALL.height
  const domeAsset = assets.get('dome')
  if (domeAsset) {
    const domeGroup = new THREE.Group()
    domeGroup.name = 'obj::dome'
    domeGroup.applyMatrix4(trs(centerX, wallTop - 0.3, centerZ))
    for (const part of domeAsset.parts) {
      const matName = String(part.material && part.material.name || '')
      const isCrystal = matName.endsWith('faceted_crystal')
      // The dome ribs are seen from below at a grazing angle, so polished brass mirrors the storm
      // aperture and reads as white bands. Oxidized bronze keeps the ribs as dark structure.
      const isBrass = matName.endsWith('brushed_brass')
      const domeBronze = canonical.get('oxidized_bronze')
      const material = isCrystal && domeCrystal
        ? domeCrystal
        : (isBrass && domeBronze ? domeBronze : part.material)
      const mesh = new THREE.Mesh(part.geometry, material)
      // Glass panes must not block the storm light or write into the depth prepass.
      tagMesh(mesh, 'macro', isCrystal && domeCrystal ? { prismShadow: false } : {})
      domeGroup.add(mesh)
    }
    layerGroup.add(domeGroup)
  }

  const gate = (layout.landmarks || []).find(l => l.asset_id === 'arch_crown_gate')
  placed('gate', trs(gate?.position?.[0] ?? 0, floorY, (gate?.position?.[2] ?? -26) - 1.1, 0), 'macro')
  const landmarkSpec = (layout.landmarks || []).find(l => l.asset_id === 'hero_landmark_tourbillon_carriage')
  const landmarkScale = Number.isFinite(landmarkSpec?.asset_scale) ? landmarkSpec.asset_scale : 1
  placed('landmark', trs(landmarkSpec?.position?.[0] ?? 0, floorY, landmarkSpec?.position?.[2] ?? 0, 0, landmarkScale), 'macro')

  // Roman-numeral enamel dial arc standing behind the tourbillon (blueprint: VIII ... XII ... III).
  const dialNumerals = ['VIII', 'IX', 'X', 'XII', 'I', 'II', 'III']
  const dialTexture = createDialTexture(dialNumerals)
  const dialMaterial = new THREE.MeshStandardMaterial({
    name: 'level::enamel_dial',
    map: dialTexture,
    // Aged enamel: dimmed so the arc frames the queen reveal instead of outshining the hero.
    color: new THREE.Color(0.28, 0.3, 0.35),
    roughness: 0.34,
    metalness: 0.3
  })
  disposables.push(dialTexture, dialMaterial)
  const dialStart = 28 * DEG
  const dialEnd = 152 * DEG
  const dialRadius = 16
  const dialGeometry = makeArcBandGeometry({ radius: dialRadius, width: 3.6, thickness: 0.5, start: dialStart, end: dialEnd })
  const dial = procedural(dialGeometry, dialMaterial, 'macro')
  // The arc springs from the north case wall just in front of the crown gate: it frames the
  // queen reveal and never slices through the north-west high platform (P3).
  dial.position.set(centerX, floorY - 6.2, centerZ - 24.5)
  dial.rotation.set(-0.08, 0, 0)
  const brass = slotMaterial('brushed_brass')
  const steel = slotMaterial('blued_steel')
  const bronze = slotMaterial('oxidized_bronze')
  const copper = slotMaterial('copper_conduit')
  const crystal = slotMaterial('faceted_crystal')
  const trimGeometry = finishGeometry(new THREE.TorusGeometry(dialRadius + 1.88, 0.16, 8, 72, dialEnd - dialStart))
  const trimInner = finishGeometry(new THREE.TorusGeometry(dialRadius - 1.88, 0.16, 8, 72, dialEnd - dialStart))
  for (const geometry of [trimGeometry, trimInner]) {
    const trim = procedural(geometry, brass, 'macro')
    trim.position.copy(dial.position)
    trim.rotation.copy(dial.rotation)
    trim.rotation.z += dialStart
  }

  // Broken dial fragments lying on the deck (blueprint: fallen VIII / II enamel plates).
  const fragmentGeometry = makeArcBandGeometry({ radius: 9, width: 2.6, thickness: 0.34, start: 0, end: 0.62 })
  fragmentGeometry.rotateX(-Math.PI / 2)
  fragmentGeometry.computeBoundingBox()
  finishGeometry(fragmentGeometry)
  const fragmentTransforms = [
    trs(-9.4, floorY + 0.36, 6.4, 42, 1, 1, 1),
    trs(10.6, floorY + 0.3, -4.2, -68, 1, 1, 1),
    trs(4.6, floorY + 0.32, 15.6, 128, 0.9, 0.9, 0.9)
  ]
  proceduralCells(fragmentGeometry, dialMaterial, fragmentTransforms, 'cover')

  // Giant gears: three leaning against the case, two mounted high on the wall.
  const bigGear = makeGearGeometry({ teeth: 34, outerR: 5.6, rootR: 4.9, hubR: 1.3, rim: 0.9, thickness: 0.7, spokes: 6 })
  const midGear = makeGearGeometry({ teeth: 22, outerR: 3.2, rootR: 2.75, hubR: 0.8, rim: 0.6, thickness: 0.5, spokes: 5 })
  const gearTransforms = []
  const leanGear = (angleDeg, radius, tiltDeg, y, scale, yawOffset = 0) => {
    const a = angleDeg * DEG
    const position = new THREE.Vector3(centerX + Math.cos(a) * radius, floorY + y, centerZ + Math.sin(a) * radius)
    const inward = new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a))
    const tangent = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a))
    const tilt = tiltDeg * DEG
    const normal = inward.clone().multiplyScalar(Math.cos(tilt)).add(new THREE.Vector3(0, Math.sin(tilt), 0)).normalize()
    const xAxis = tangent.clone().applyAxisAngle(normal, yawOffset * DEG)
    const yAxis = new THREE.Vector3().crossVectors(normal, xAxis).normalize()
    gearTransforms.push({ matrix: basisMatrix(position, xAxis, yAxis, normal, scale), big: scale >= 1 })
  }
  leanGear(-18, 24.6, 16, 5.2, 1)
  leanGear(196, 24.4, 14, 5.0, 1)
  leanGear(118, 23.6, 22, 4.4, 0.86)
  leanGear(52, 25.6, 74, 9.2, 0.9)
  leanGear(158, 25.8, 76, 9.6, 0.8)
  proceduralCells(bigGear, bronze, gearTransforms.filter(g => g.big).map(g => g.matrix), 'macro')
  proceduralCells(midGear, brass, gearTransforms.filter(g => !g.big).map(g => g.matrix), 'macro')

  // Hanging chains from the dome ring down to the case and across the aperture.
  const linkGeometry = finishGeometry(new THREE.TorusGeometry(0.2, 0.052, 6, 14))
  const chainMatrices = []
  const chainSpecs = [
    [[-12, 19.4, -6], [-25.5, 11.5, -12], 2.6],
    [[12, 19.4, -6], [25.5, 11.5, -12], 2.8],
    [[-10, 19.4, 9], [-24.5, 12, 14], 2.4],
    [[10, 19.4, 9], [24.5, 12, 14], 2.6],
    [[-6, 19.6, -11], [6, 19.6, 11], 3.4],
    [[6, 19.6, -11], [-6, 19.6, 11], 3.2],
    [[0, 19.8, 0], [0, 9.6, 0.5], 0.4]
  ]
  for (const [from, to, sag] of chainSpecs) chainMatrices.push(...chainTransforms(from, to, sag))
  proceduralCells(linkGeometry, steel, chainMatrices, 'detail')

  // Gear platforms (P1..P4) with sculpted supports.
  const platformTransforms = []
  const supportTransforms = []
  const layoutPillars = (layout.cover_clusters || []).flatMap(cluster =>
    (cluster.items || []).filter(item => item.asset_id === 'arch_bearing_pillar')
  )
  for (const platform of layout.platforms || []) {
    const scale = platform.size[0] / (PLATFORM.deckRadius * 2)
    platformTransforms.push(trs(platform.center[0], platform.deck_y - PLATFORM.height * scale, platform.center[2], 0, scale))
    const inside = layoutPillars.filter(
      item =>
        Math.abs(item.position[0] - platform.center[0]) <= platform.size[0] / 2 &&
        Math.abs(item.position[2] - platform.center[2]) <= platform.size[2] / 2
    ).length
    if (inside >= 4) continue
    const r = platform.size[0] * 0.36
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      supportTransforms.push(
        trs(platform.center[0] + sx * r, floorY, platform.center[2] + sz * r, 45,
          0.62, (platform.deck_y - 0.05) / PILLAR.height, 0.62)
      )
    }
    colliders.push(
      new THREE.Box3(
        new THREE.Vector3(platform.center[0] - platform.size[0] / 2, platform.deck_y - 1.2, platform.center[2] - platform.size[2] / 2),
        new THREE.Vector3(platform.center[0] + platform.size[0] / 2, platform.deck_y, platform.center[2] + platform.size[2] / 2)
      )
    )
  }
  const platformGroup = instanced('platform', platformTransforms, 'cover')
  platformGroup?.traverse(node => {
    if (node.isMesh) walkMeshes.push(node)
  })
  instanced('pillar', supportTransforms, 'cover')
  for (const matrix of supportTransforms) addShotBox('pillar', matrix, 'metal', 0.82)

  // Mainspring rib arches. The GLB is 10.7 m wide on X, so the 10.7 m span always runs along X and
  // the arch stands across the lane (matching the S01 occluder boxes occ_arch_main_s / _n).
  const archTransforms = (layout.macro_layer?.overhead || [])
    .filter(entry => entry.asset_id === 'arch_mainspring_rib_arch' && entry.variant === 'gateway_arch')
    .map(entry => trs(entry.position[0], floorY, entry.position[2], 0, 1.0))
  if (archTransforms.length) instanced('rib', archTransforms, 'macro')

  // Ramps: the fallen minute hand (RP1) and the two mainspring walkable ramps (RP2 / RP3).
  const railGeometry = finishGeometry(new THREE.CylinderGeometry(0.05, 0.05, 1, 10, 1))
  railGeometry.rotateX(Math.PI / 2)
  const postGeometry = finishGeometry(new THREE.CylinderGeometry(0.045, 0.055, 1, 8, 1))
  for (const ramp of layout.ramps || []) {
    if (ramp.asset_id === 'arch_fallen_hand_bridge') {
      const group = placed('bridge', rampMatrix(ramp.start, ramp.end, ramp.width_m || 3), 'cover')
      group?.traverse(node => {
        if (node.isMesh) walkMeshes.push(node)
      })
      continue
    }
    if (ramp.variant !== 'walkable_ramp') continue
    const s = new THREE.Vector3(...ramp.start)
    const e = new THREE.Vector3(...ramp.end)
    const mid = s.clone().add(e).multiplyScalar(0.5)
    const dir = e.clone().sub(s).normalize()
    const length = s.distanceTo(e)
    const width = ramp.width_m || 2.3
    const base = new THREE.Matrix4()
      .makeTranslation(mid.x, mid.y, mid.z)
      .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(dir.x, dir.z)))
      .multiply(new THREE.Matrix4().makeRotationX(-Math.asin(dir.y)))
    const deck = procedural(makeRampDeckGeometry(length, width, 0.24), brass ?? steel, 'cover')
    deck.applyMatrix4(base)
    walkMeshes.push(deck)
    for (const side of [-1, 1]) {
      const rail = procedural(railGeometry.clone(), steel ?? brass, 'detail')
      rail.applyMatrix4(base.clone().multiply(new THREE.Matrix4().makeTranslation(side * (width / 2 - 0.08), 0.96, 0)).multiply(new THREE.Matrix4().makeScale(1, 1, length)))
      const posts = Math.max(3, Math.round(length / 1.3))
      for (let p = 0; p <= posts; p++) {
        const z = -length / 2 + (p / posts) * length
        const post = procedural(postGeometry.clone(), steel ?? brass, 'detail')
        post.applyMatrix4(base.clone().multiply(new THREE.Matrix4().makeTranslation(side * (width / 2 - 0.08), 0.48, z)).multiply(new THREE.Matrix4().makeScale(1, 0.96, 1)))
      }
    }
  }
  disposables.push(railGeometry, postGeometry)

  // ---------------------------------------------------------------- meso layer
  const bucket = new Map()
  const placedItems = []
  const SHOT_SHRINK = { pillar: 0.82, lamp: 0.72, coverFull: 0.94, coverPrism: 0.94, beacon: 0.94 }
  const push = (assetId, matrix, x, z) => {
    if (!assets.has(assetId)) return
    if (!bucket.has(assetId)) bucket.set(assetId, [])
    bucket.get(assetId).push(matrix)
    placedItems.push([x, z])
    if (SHOT_SHRINK[assetId]) addShotBox(assetId, matrix, 'metal', SHOT_SHRINK[assetId])
  }
  const deckByFootprint = (x, z) =>
    (layout.platforms || []).find(
      p => Math.abs(x - p.center[0]) <= p.size[0] / 2 && Math.abs(z - p.center[2]) <= p.size[2] / 2
    )
  // The circular case keeps everything inside CASE_RADIUS - 2.7 m; authored corner clusters that
  // would poke through the ring are dropped instead of clipping the wall.
  const insideCase = (x, z) => Math.hypot(x - centerX, z - centerZ) <= CASE_RADIUS - 2.7

  const lampSpots = []
  for (const cluster of layout.cover_clusters || []) {
    for (const item of cluster.items || []) {
      const assetId = ASSET_ID_MAP[item.asset_id]
      if (!assetId || assetId === 'fasteners') continue
      const [px, py, pz] = item.position
      if (!insideCase(px, pz)) continue
      // The south sight axis must stay open so the tourbillon reads as the hero,
      // and the north axis stays open for the crown gate / queen reveal.
      if (assetId === 'lamp' && Math.abs(px) < 1.5 && pz > 8) continue
      if (assetId !== 'pillar' && Math.abs(px) < 1.2 && pz < -8 && pz > -22) continue
      if (assetId === 'pillar') {
        const deck = deckByFootprint(px, pz)
        const height = deck ? deck.deck_y - 0.05 : item.target_height_m || 4.5
        push('pillar', trs(px, floorY, pz, item.rotation_y || 0, 0.7, height / PILLAR.height, 0.7), px, pz)
      } else {
        push(assetId, trs(px, floorY, pz, item.rotation_y || 0), px, pz)
        if (assetId === 'lamp') lampSpots.push([px, pz, 40])
      }
    }
  }
  for (const fill of S04_FILL) {
    const [fx, fz] = fill.at
    if (!insideCase(fx, fz)) continue
    if (placedItems.some(([x, z]) => Math.hypot(x - fx, z - fz) < 2.4)) continue
    push(fill.asset, trs(fx, floorY, fz, fill.yaw || 0), fx, fz)
    if (fill.asset === 'lamp') lampSpots.push([fx, fz, fill.light || 30])
  }
  for (const [assetId, transforms] of bucket) instanced(assetId, transforms, 'cover')

  // Central dais: concentric inlaid rings around the tourbillon plus drainage rings.
  const daisRings = [
    { innerR: 4.9, outerR: 5.7, height: 0.22, material: brass },
    { innerR: 7.4, outerR: 8.2, height: 0.1, material: steel },
    { innerR: 10.6, outerR: 11.1, height: 0.07, material: bronze },
    { innerR: 14.8, outerR: 15.3, height: 0.07, material: copper },
    { innerR: 20.2, outerR: 20.8, height: 0.08, material: brass }
  ]
  for (const ring of daisRings) {
    const geometry = makeRingGeometry(ring)
    const mesh = procedural(geometry, ring.material, 'detail')
    mesh.position.set(centerX, floorY + 0.02, centerZ)
    groundMeshes.push(mesh)
    walkMeshes.push(mesh)
  }

  // Inlaid walkways: raised floor plates along the four cardinal axes (blueprint filigree paths).
  const walkwayTransforms = []
  for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    for (let r = 12.5; r <= 23.5; r += 5.4) {
      walkwayTransforms.push(trs(centerX + dx * r, floorY - FLOOR.deckY + 0.07, centerZ + dz * r, dx ? 90 : 0, 0.66))
    }
  }
  const walkwayGroup = instanced('floor', walkwayTransforms, 'detail')
  walkwayGroup?.traverse(node => {
    if (node.isMesh) {
      groundMeshes.push(node)
      walkMeshes.push(node)
    }
  })

  // Radial conduits (drainage / steam lines) that break up the deck between the rings.
  const conduitGeometry = finishGeometry(new THREE.CylinderGeometry(0.075, 0.075, 1, 10, 1))
  conduitGeometry.rotateZ(Math.PI / 2)
  const conduitTransforms = []
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.26
    const mid = 17.6
    const position = new THREE.Vector3(centerX + Math.cos(a) * mid, floorY + 0.19, centerZ + Math.sin(a) * mid)
    const xAxis = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    const yAxis = new THREE.Vector3(0, 1, 0)
    const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis)
    const matrix = basisMatrix(position, xAxis, yAxis, zAxis, 1)
    matrix.scale(new THREE.Vector3(11.5, 1, 1))
    conduitTransforms.push(matrix)
  }
  proceduralCells(conduitGeometry, bronze ?? copper, conduitTransforms, 'detail')

  // ---------------------------------------------------------------- micro layer
  const rand = mulberry32(90417)
  const fastenerTransforms = []
  const scatterTrueScale = (cx, cz, radius, count) => {
    for (let i = 0; i < count; i++) {
      const angle = rand() * Math.PI * 2
      const r = Math.sqrt(rand()) * radius
      const scale = 0.85 + rand() * 0.35
      fastenerTransforms.push(trs(cx + Math.cos(angle) * r, floorY + 0.16, cz + Math.sin(angle) * r, rand() * 360, scale))
    }
  }
  for (const cluster of layout.cover_clusters || []) scatterTrueScale(cluster.center[0], cluster.center[2], 3.2, 5)
  for (const fill of S04_FILL) scatterTrueScale(fill.at[0], fill.at[1], 2.2, 4)
  scatterTrueScale(0, 0, 24, 40)
  instanced('fasteners', fastenerTransforms, 'detail')

  // Verdigris moss fronds growing out of the wet deck seams. D04 wind is a mandatory effect
  // and only animates receivers that carry a growth tag, so the micro layer needs real fronds.
  const mossPositions = []
  const mossUvs = []
  const mossIndices = []
  const pushBlade = (ox, oy, oz, yaw, lean, height, width) => {
    const base = mossPositions.length / 3
    const segments = 3
    const dirX = Math.cos(yaw)
    const dirZ = Math.sin(yaw)
    for (let s = 0; s <= segments; s++) {
      const t = s / segments
      const half = width * (1 - t * 0.85)
      const bend = lean * t * t
      const cx = ox + dirX * bend
      const cz = oz + dirZ * bend
      mossPositions.push(cx - dirZ * half, oy + height * t, cz + dirX * half)
      mossPositions.push(cx + dirZ * half, oy + height * t, cz - dirX * half)
      mossUvs.push(0, t, 1, t)
      if (s < segments) {
        const a = base + s * 2
        mossIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
  }
  const mossSpots = []
  for (let i = 0; i < 64; i++) {
    const angle = rand() * Math.PI * 2
    const radius = 5.5 + rand() * 19
    mossSpots.push([centerX + Math.cos(angle) * radius, centerZ + Math.sin(angle) * radius])
  }
  for (const [mx, mz] of mossSpots) {
    const blades = 4 + Math.floor(rand() * 4)
    for (let b = 0; b < blades; b++) {
      pushBlade(
        mx + (rand() - 0.5) * 0.35,
        floorY + 0.18,
        mz + (rand() - 0.5) * 0.35,
        rand() * Math.PI * 2,
        0.05 + rand() * 0.16,
        0.16 + rand() * 0.24,
        0.016 + rand() * 0.014
      )
    }
  }
  const mossGeometry = new THREE.BufferGeometry()
  mossGeometry.setAttribute('position', new THREE.Float32BufferAttribute(mossPositions, 3))
  mossGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(mossUvs, 2))
  mossGeometry.setIndex(mossIndices)
  mossGeometry.computeVertexNormals()
  finishGeometry(mossGeometry)
  mossGeometry.userData.growth = 'blade'
  const mossMaterial = new THREE.MeshStandardMaterial({
    name: 'level::verdigris_moss',
    color: 0x3d6b5b,
    metalness: 0.58,
    roughness: 0.42,
    side: THREE.DoubleSide
  })
  mossMaterial.userData.surface = 'metal'
  const mossMesh = new THREE.Mesh(mossGeometry, mossMaterial)
  mossMesh.name = 'micro::verdigris_moss'
  tagMesh(mossMesh, 'detail')
  layerGroup.add(mossMesh)
  disposables.push(mossGeometry, mossMaterial)

  // Suspended crystal shards falling through the aperture (static, true scale).
  const shardGeometry = finishGeometry(new THREE.OctahedronGeometry(1, 0))
  const shardTransforms = []
  const keepOut = [
    [0, 1.65, 23.5], [0, 1.65, 18.8], [9, 1.65, 6], [-11.5, 1.65, -1.5],
    [18, 8.85, -8.5], [-2.2, 1.65, -14.2], [5.2, 1.35, 2.2], [-6.5, 1.65, 8.5]
  ]
  for (let i = 0; i < 160; i++) {
    const angle = rand() * Math.PI * 2
    const radius = 4 + rand() * 21
    const y = floorY + 4.2 + rand() * 13
    const scale = 0.16 + rand() * 0.5
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 6.28, rand() * 6.28, rand() * 6.28))
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(centerX + Math.cos(angle) * radius, y, centerZ + Math.sin(angle) * radius),
      q,
      new THREE.Vector3(scale * 0.55, scale * 1.5, scale * 0.55)
    )
    const sx = centerX + Math.cos(angle) * radius
    const sz = centerZ + Math.sin(angle) * radius
    if (keepOut.some(spot => Math.hypot(sx - spot[0], sz - spot[2]) < 7.5 && y < spot[1] + 7)) continue
    shardTransforms.push(matrix)
  }
  if (crystal) proceduralCells(shardGeometry, crystal, shardTransforms, 'detail')
  else disposables.push(shardGeometry)

  // ---------------------------------------------------------------- weather + lights
  const dynamics = new THREE.Group()
  dynamics.name = 'level-dynamics'
  scene.add(dynamics)

  const stormRain = createStormRain()
  const lightning = createLightning()
  dynamics.add(stormRain.mesh, lightning.mesh)

  const glowSpots = lampSpots.map(([x, z], i) => [x, floorY + 2.45, z, i / lampSpots.length])
  const lampGlow = createBillboards(glowSpots, { size: 0.95, color: [1.0, 0.62, 0.24], gain: 2.4 })
  const steamSpots = []
  for (const [x, z] of lampSpots) {
    for (let s = 0; s < 7; s++) steamSpots.push([x, floorY + 2.9, z, rand()])
  }
  const steam = createBillboards(steamSpots, { size: 1.25, color: [0.62, 0.72, 0.82], gain: 0.34, rise: 3.4, life: 3.6 })
  dynamics.add(lampGlow.mesh, steam.mesh)
  disposables.push(stormRain, lightning, lampGlow, steam)

  const lightRig = []
  for (const spec of LOCAL_LIGHTS) {
    const light = new THREE.PointLight(spec.color, spec.intensity, spec.range, 2)
    light.position.set(spec.position[0], floorY + spec.position[1], spec.position[2])
    light.name = 'light::' + spec.tier
    scene.add(light)
    lightRig.push(light)
  }
  for (const [x, z, intensity] of lampSpots.slice(0, 10)) {
    const light = new THREE.PointLight('#ffb066', intensity, 11, 2)
    light.position.set(x, floorY + 2.5, z)
    light.name = 'light::lamp'
    scene.add(light)
    lightRig.push(light)
  }
  // 常驻枪口焰光源（intensity 调制，绝不切换 visible，避免 NUM_POINT_LIGHTS 运行时重编译）
  const muzzleLight = new THREE.PointLight('#ffb45e', 0, 9, 2)
  muzzleLight.name = 'light::muzzle'
  muzzleLight.position.set(centerX, floorY + 1.6, centerZ + 8)
  scene.add(muzzleLight)
  lightRig.push(muzzleLight)
  // 命中点补光：开火定格时照亮被折光链命中的机械蜂；平时 intensity = 0 但保持 visible，
  // 避免运行时切换 visible 触发 NUM_POINT_LIGHTS 重编译。
  const impactLight = new THREE.PointLight('#9fe8ff', 0, 8, 2)
  impactLight.name = 'light::impact'
  impactLight.position.set(centerX, floorY + 2.2, centerZ)
  scene.add(impactLight)
  lightRig.push(impactLight)

  // HDR image-based lighting: the night preset scales scene.environmentIntensity by 0.085, so the
  // authored radiance is pre-boosted to land on the intended effective IBL strength.
  const environment = createStormEnvironment({ gain: 1.5 })
  scene.environment = environment
  scene.environmentIntensity = 2.8
  disposables.push(environment)

  // ---------------------------------------------------------------- actors (S04 golden shots)
  /** Yaw that points a "-Z forward" model from (fx, fz) towards (tx, tz). */
  const yawTowards = (fx, fz, tx, tz) => Math.atan2(-(tx - fx), -(tz - fz))
  let actorStage = null
  if (actors) {
    const root = new THREE.Group()
    root.name = 'actors'
    dynamics.add(root)
    const makeActor = (assetId, position, scale, faceX, faceZ, layer = 'cover') => {
      const asset = assets.get(assetId)
      const group = new THREE.Group()
      group.name = 'actor::' + assetId
      for (const part of asset.parts) {
        const mesh = new THREE.Mesh(part.geometry, part.material)
        tagMesh(mesh, layer)
        group.add(mesh)
      }
      group.position.set(position[0], position[1], position[2])
      group.scale.setScalar(scale)
      // S03 朝向补偿：模型原始前向归一化到 -Z，再叠加朝向玩家的偏航
      group.rotation.y = yawTowards(position[0], position[2], faceX, faceZ) + (MODEL_YAW_OFFSET[assetId] ?? 0)
      root.add(group)
      return group
    }
    // 表冠闸门前的机械蜂后：S03 补偿 rotation.y = PI（模型头朝 +Z），叠加朝南偏航 PI 后正面面向玩家。
    // 模型原点在腹底（高 1.58 m × 翼展 3.09 m），scale 2.6 后悬停于闸门前 5.6 m、离地 2.2 m，
    // 让 G06 的 9 m 机位把整只蜂后放进画面中段而不是顶到画框上沿。
    const bossScale = 2.6
    const bossPosition = [0, floorY + 2.2, -21.5]
    const boss = makeActor('queen', bossPosition, bossScale, centerX, centerZ)
    // 猩红轮廓光放在蜂后背后上方（真正打轮廓，不再糊住正面），冷白主光从左前方勾出黄铜与红宝石。
    const bossRim = new THREE.PointLight('#ff3355', 44, 15, 2)
    bossRim.name = 'light::boss_rim'
    bossRim.position.set(0, floorY + 7.6, -24.4)
    root.add(bossRim)
    const bossKey = new THREE.PointLight('#bfe6ff', 40, 14, 2)
    bossKey.name = 'light::boss_key'
    bossKey.position.set(-3.6, floorY + 5.4, -18.2)
    root.add(bossKey)
    const coreGlow = createBillboards([[0, floorY + 2.2 + 0.9147 * bossScale, -21.5 + 0.35, 0]], {
      size: 0.5,
      color: [1.0, 0.14, 0.2],
      gain: 1.5,
      star: 0
    })
    root.add(coreGlow.mesh)
    disposables.push(coreGlow)
    // 蜂巢裂口猩红辉光：贴在表冠闸门门洞上的大面积柔光（G06 主色 / G03 远景点缀），单 DrawCall。
    const hiveGlow = createBillboards([[0, floorY + 5.2, -26.6, 0]], { size: 3.4, color: [1.0, 0.1, 0.16], gain: 1.15, star: 0 })
    root.add(hiveGlow.mesh)
    disposables.push(hiveGlow)
    const swarmSpecs = [
      // G08 的 actors[0] / actors[1] 按 design/golden_shots.json 必须是侦察蜂（文图一致），故前两位固定 wasp。
      { asset: 'wasp', at: [7.6, 2.4, -1.6], scale: 1.25 },
      { asset: 'wasp', at: [4.6, 3.1, -3.4], scale: 1.1 },
      { asset: 'hornet', at: [-3.4, 2.6, 3.2], scale: 1.15 },
      { asset: 'wasp', at: [-6.4, 4.4, -11.8], scale: 1.2 },
      { asset: 'hornet', at: [5.8, 4.8, -14.2], scale: 1.15 },
      { asset: 'hornet', at: [0.6, 6.6, 6.4], scale: 1.2 },
      { asset: 'wasp', at: [-2.4, 5.4, -19.6], scale: 1.3 },
      { asset: 'hornet', at: [2.8, 6.2, -20.4], scale: 1.2 }
    ]
    const swarm = swarmSpecs.map(spec => {
      const group = makeActor(spec.asset, spec.at, spec.scale, centerX, centerZ + 12)
      return { asset: spec.asset, group, home: spec.at, homeYaw: group.rotation.y }
    })
    actorStage = { root, boss, swarm }
  }

  // ---------------------------------------------------------------- first-person viewmodel
  /**
   * S06: three real S03 first-person viewmodels (primary / secondary / melee) with explicit
   * socket coordinates taken from `assets/asset_audit.json -> runtime_orientation_notes`
   * (socket nodes are unusable on the non-Z weapon_secondary / weapon_melee models).
   * `viewmodel.gun` stays the primary scattergun so the S04 golden shots (G02 / G08) are unchanged.
   */
  let viewmodel = null
  function createViewmodel() {
    const weapon = assets.get('weapon')
    const arms = assets.get('arms')
    if (!weapon || !arms) return null
    const root = new THREE.Group()
    root.name = 'viewmodel'

    const addParts = (target, asset) => {
      for (const part of asset.parts) {
        const mesh = new THREE.Mesh(part.geometry, part.material)
        tagMesh(mesh, 'viewmodel')
        target.add(mesh)
      }
    }

    /** Mounts one gauntlet at an explicit holder-space grip point (never a heuristic socket). */
    const mountHand = (target, sign, gripKey, holderPoint, yawDeg, pitchDeg, offset, scale = 1.7) => {
      const grip = ARM_GRIPS[gripKey]
      const geometry = subsetGeometry(arms.parts[0].geometry, cx => cx * sign > 0)
      geometry.translate(-grip[0], -grip[1], -grip[2])
      const mesh = new THREE.Mesh(geometry, arms.parts[0].material)
      tagMesh(mesh, 'viewmodel')
      const holder = new THREE.Group()
      holder.add(mesh)
      holder.position.copy(holderPoint)
      holder.position.x += offset[0]
      holder.position.y += offset[1]
      holder.position.z += offset[2]
      holder.rotation.set(pitchDeg * DEG, yawDeg * DEG, 0, 'YXZ')
      holder.scale.setScalar(scale)
      target.add(holder)
      disposables.push(geometry)
    }

    /* ---- slot 0 · primary 「折光」 prism scattergun (long axis Z, forward = -Z, compensation 0) */
    const gun = new THREE.Group()
    gun.name = 'viewmodel::prism'
    addParts(gun, weapon)
    mountHand(gun, -1, 'grip_l', weapon.sockets['socket_grip_l'] || new THREE.Vector3(...WEAPON_SOCKETS.grip_l), 90, 18, [-0.02, -0.035, 0.0])
    mountHand(gun, 1, 'grip_r', weapon.sockets['socket_grip_r'] || new THREE.Vector3(...WEAPON_SOCKETS.grip_r), -90, 24, [0.02, -0.035, 0.0])
    // Framed like the blueprint: muzzle just right of the crosshair, both gauntlets in frame.
    gun.position.set(0.25, -0.33, -0.74)
    gun.rotation.set(0.02, 0.13, 0.04)
    gun.scale.setScalar(1.15)
    root.add(gun)

    /* ---- slot 1 · secondary 「擒纵」 hairspring nailer (long axis X, forward = +X, compensation +PI/2) */
    const nailerAsset = assets.get('weaponSecondary')
    const nailer = new THREE.Group()
    nailer.name = 'viewmodel::nailer'
    if (nailerAsset) {
      const inner = new THREE.Group()
      inner.rotation.y = Math.PI / 2
      addParts(inner, nailerAsset)
      nailer.add(inner)
      // No gauntlets here: the arms asset is calibrated for the primary grip sockets only.
    }
    nailer.position.set(0.26, -0.25, -0.8)
    nailer.rotation.set(0.03, 0.14, 0.03)
    nailer.scale.setScalar(1.35)
    root.add(nailer)

    /* ---- slot 2 · melee 「棘爪」 crystal escapement fork blade (long axis X, forward = -X, compensation -PI/2) */
    const meleeAsset = assets.get('weaponMelee')
    const blade = new THREE.Group()
    blade.name = 'viewmodel::blade'
    if (meleeAsset) {
      const inner = new THREE.Group()
      inner.rotation.y = -Math.PI / 2
      addParts(inner, meleeAsset)
      blade.add(inner)
      // No gauntlets here: the arms asset is calibrated for the primary grip sockets only.
    }
    blade.position.set(0.24, -0.19, -0.58)
    blade.rotation.set(0.3, 0.22, -0.32)
    blade.scale.setScalar(1.25)
    root.add(blade)

    const slots = [
      {
        id: 'prism',
        holder: gun,
        muzzle: new THREE.Vector3(...WEAPON_SOCKETS.muzzle),
        eject: new THREE.Vector3(...WEAPON_SOCKETS.eject),
        base: null,
        tip: null,
        swing: false
      },
      {
        id: 'nailer',
        holder: nailer,
        // S03 explicit coordinates: muzzle_local [0.36, 0.068, 0] -> holder space after +PI/2
        muzzle: new THREE.Vector3(0, 0.068, -0.36),
        eject: new THREE.Vector3(0.019, 0.105, -0.15),
        base: null,
        tip: null,
        swing: false
      },
      {
        id: 'blade',
        holder: blade,
        // S03 explicit coordinates: blade_tip_local [-0.215, 0.042, 0] -> holder space after -PI/2
        muzzle: new THREE.Vector3(0, 0.042, -0.215),
        eject: null,
        base: new THREE.Vector3(0, 0.042, 0.06),
        tip: new THREE.Vector3(0, 0.042, -0.215),
        swing: false
      }
    ]
    for (const slot of slots) {
      slot.rest = { position: slot.holder.position.clone(), rotation: slot.holder.rotation.clone() }
      slot.holder.visible = false
    }

    root.visible = false
    viewmodel = { root, gun, slots, active: 0, swingT: 0, swingDuration: 0.3 }
    setViewmodelWeapon(0)
    return root
  }

  function setViewmodelWeapon(index) {
    if (!viewmodel) return -1
    const i = Math.max(0, Math.min(viewmodel.slots.length - 1, index | 0))
    viewmodel.active = i
    for (let s = 0; s < viewmodel.slots.length; s++) viewmodel.slots[s].holder.visible = s === i
    return i
  }

  /** World-space muzzle / eject / blade socket of the currently active viewmodel slot. */
  function viewmodelSocket(kind, out) {
    if (!viewmodel || !out) return null
    const slot = viewmodel.slots[viewmodel.active]
    const local = slot[kind]
    if (!local) return null
    viewmodel.root.updateWorldMatrix(true, true)
    return out.copy(local).applyMatrix4(slot.holder.matrixWorld)
  }

  function playMeleeSwing() {
    if (!viewmodel) return false
    const slot = viewmodel.slots[viewmodel.active]
    if (!slot || slot.id !== 'blade') return false
    slot.swing = true
    viewmodel.swingT = 0
    return true
  }

  /** Applies the analytic recoil spring + melee swing to the active viewmodel holder (zero alloc). */
  function updateViewmodel(dt, recoil = null) {
    if (!viewmodel) return
    const slot = viewmodel.slots[viewmodel.active]
    const holder = slot.holder
    holder.position.copy(slot.rest.position)
    holder.rotation.copy(slot.rest.rotation)
    if (recoil) {
      holder.position.z += recoil.offsetZ
      holder.rotation.x += recoil.pitch
      holder.rotation.z += recoil.roll
    }
    if (slot.swing) {
      viewmodel.swingT += dt
      const t = Math.min(1, viewmodel.swingT / viewmodel.swingDuration)
      const k = t * t * (3 - 2 * t)
      holder.rotation.y += THREE.MathUtils.lerp(0.62, -1.02, k)
      holder.rotation.x += THREE.MathUtils.lerp(-0.3, 0.34, k)
      holder.position.x += THREE.MathUtils.lerp(0.2, -0.24, k)
      holder.position.z += THREE.MathUtils.lerp(0.06, -0.14, k)
      if (t >= 1) {
        slot.swing = false
        viewmodel.swingT = 0
      }
    }
  }

  function attachViewmodel(camera) {
    if (!camera) return null
    if (!viewmodel) createViewmodel()
    if (!viewmodel) return null
    if (viewmodel.root.parent !== camera) camera.add(viewmodel.root)
    return viewmodel.root
  }

  // ---------------------------------------------------------------- firing freeze-frame FX (G08)
  const fireGroup = new THREE.Group()
  fireGroup.name = 'fx::fire_freeze'
  fireGroup.visible = false
  dynamics.add(fireGroup)
  let fireDisposables = []

  function clearFireFx() {
    for (const item of fireDisposables) item.dispose?.()
    fireDisposables = []
    fireGroup.clear()
  }

  const prismSpots = []
  for (const [assetId, transforms] of bucket) {
    if (assetId !== 'coverPrism') continue
    for (const matrix of transforms) {
      const p = new THREE.Vector3().setFromMatrixPosition(matrix)
      prismSpots.push([p.x, p.z])
    }
  }

  /** Picks the prism cover that the muzzle -> target line passes closest to (refraction chain node). */
  function refractionPoint(muzzle, target) {
    if (!prismSpots.length) return null
    const axis = target.clone().sub(muzzle)
    const axisLenSq = axis.lengthSq()
    const foot = new THREE.Vector3()
    const probe = new THREE.Vector3()
    let best = null
    let bestPath = Infinity
    for (const [x, z] of prismSpots) {
      probe.set(x, floorY + 1.25, z)
      // 折射点必须贴近「枪口 -> 目标」连线（偏离 > 2.6 m 的棱镜会让光束折成看不懂的折线）
      const t = THREE.MathUtils.clamp(probe.clone().sub(muzzle).dot(axis) / axisLenSq, 0.08, 0.92)
      foot.copy(muzzle).addScaledVector(axis, t)
      if (foot.distanceTo(probe) > 2.6) continue
      const path = muzzle.distanceTo(probe) + probe.distanceTo(target)
      if (path < bestPath) {
        bestPath = path
        best = probe.clone()
      }
    }
    return best
  }

  function showFireFreeze({ muzzle, eject, target, prism, camera }) {
    clearFireFx()
    const camPos = camera.getWorldPosition(new THREE.Vector3())
    const segments = []
    const cyan = [0.36, 0.95, 1.0]
    const amber = [1.0, 0.72, 0.34]
    const dir = target.clone().sub(muzzle).normalize()
    // 折光链：枪口 -> 棱镜掩体（折射点）-> 机械蜂
    if (prism) {
      segments.push({ tail: muzzle.clone(), head: prism.clone(), width: 0.055, color: cyan, gain: 2.6, taper: 0.25 })
      segments.push({ tail: prism.clone(), head: target.clone(), width: 0.05, color: cyan, gain: 2.4, taper: 0.3 })
    } else {
      segments.push({ tail: muzzle.clone(), head: target.clone(), width: 0.055, color: cyan, gain: 2.5, taper: 0.25 })
    }
    // 8 弹丸光扇（收敛在枪口附近，不糊死准星）
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize()
    const lift = new THREE.Vector3().crossVectors(side, dir).normalize()
    for (let i = 0; i < 8; i++) {
      const t = (i / 7 - 0.5) * 2
      const spread = dir
        .clone()
        .addScaledVector(side, t * 0.16)
        .addScaledVector(lift, i % 2 ? 0.05 : -0.04)
        .normalize()
      const head = muzzle.clone().addScaledVector(spread, 1.5 + (i % 3) * 0.4)
      segments.push({ tail: muzzle.clone(), head, width: 0.02, color: amber, gain: 1.8, taper: 0.2 })
    }
    // 飞溅火花（枪口 + 命中点）
    const rnd = mulberry32(4411)
    for (let i = 0; i < 20; i++) {
      const atMuzzle = i < 8
      const origin = atMuzzle ? muzzle : target
      const v = new THREE.Vector3(rnd() - 0.5, rnd() - 0.2, rnd() - 0.5).normalize()
      // 枪口火花收敛在枪口附近，只有命中点火花才允许飞溅
      const len = atMuzzle ? 0.1 + rnd() * 0.22 : 0.22 + rnd() * 0.5
      segments.push({
        tail: origin.clone().addScaledVector(v, 0.05),
        head: origin.clone().addScaledVector(v, len),
        width: 0.014,
        color: i % 3 === 0 ? cyan : amber,
        gain: 2.2,
        taper: 0.9
      })
    }
    const batch = createRibbonBatch(segments, camPos)
    fireGroup.add(batch.mesh)
    fireDisposables.push(batch)
    // 枪口焰收敛在枪口（视空间半径 0.1 m），严禁超白星爆糊死准星与目标。
    const flash = createBillboards([[muzzle.x, muzzle.y, muzzle.z, 0]], { size: 0.1, color: [1.0, 0.74, 0.38], gain: 2.4, star: 1 })
    const hit = createBillboards([[target.x, target.y, target.z, 0]], { size: 0.28, color: [0.4, 0.95, 1.0], gain: 1.7, star: 1 })
    fireGroup.add(flash.mesh, hit.mesh)
    fireDisposables.push(flash, hit)
    // 抛壳：黄铜弹壳（真实尺度，仅标记为不投影 / 不参与覆盖探针）
    const shellGeometry = finishGeometry(new THREE.CylinderGeometry(0.016, 0.016, 0.06, 12))
    const shellMaterial = brass ?? new THREE.MeshStandardMaterial({ name: 'fx::brass_shell', color: 0xb8914a, metalness: 1, roughness: 0.24 })
    const ejectRight = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize()
    for (let i = 0; i < 3; i++) {
      const shell = new THREE.Mesh(shellGeometry, shellMaterial)
      shell.position
        .copy(eject)
        .addScaledVector(ejectRight, 0.06 + i * 0.09)
        .add(new THREE.Vector3(0, 0.03 + i * 0.05, 0))
      shell.rotation.set(0.6 + i * 0.5, 0.4 * i, 1.1 + i * 0.7)
      shell.userData.prismShadow = false
      shell.userData.prismContact = false
      shell.userData.noLOD = true
      fireGroup.add(shell)
    }
    fireDisposables.push(shellGeometry)
    fireGroup.visible = true
    // 枪口光放在枪口前方 0.45 m：照亮雨丝与地面，而不是把贴脸的黄铜枪身烤成一片暖黄。
    const fireDir = target.clone().sub(muzzle).normalize()
    muzzleLight.position.copy(muzzle).addScaledVector(fireDir, 0.45)
    muzzleLight.intensity = 14
    // 命中补光放在目标与相机之间，让被折光链命中的机械蜂正面可读。
    const toCam = camPos.clone().sub(target).normalize()
    impactLight.position.copy(target).addScaledVector(toCam, 0.9)
    impactLight.intensity = 58
  }

  /**
   * Stages one golden shot: viewmodel, hero actors and the firing freeze-frame.
   * The camera must already be posed by the caller.
   */
  function stageShot(shot = {}, camera = null) {
    const wantsViewmodel = shot.viewmodel === true
    if (viewmodel) {
      setViewmodelWeapon(0)
      viewmodel.root.visible = wantsViewmodel
    }
    const list = Array.isArray(shot.actors) ? shot.actors : []
    if (actorStage) {
      actorStage.swarm.forEach((entry, i) => {
        const spec = list[i]
        if (spec && Array.isArray(spec.position)) {
          entry.group.position.set(spec.position[0], spec.position[1], spec.position[2])
          const faceX = camera ? camera.position.x : centerX
          const faceZ = camera ? camera.position.z : centerZ
          entry.group.rotation.y = yawTowards(spec.position[0], spec.position[2], faceX, faceZ) + (MODEL_YAW_OFFSET[entry.asset] ?? 0)
        } else {
          entry.group.position.set(entry.home[0], entry.home[1], entry.home[2])
          entry.group.rotation.y = entry.homeYaw
        }
      })
    }
    if (shot.combat_state === 'primary_fire' && camera && viewmodel && wantsViewmodel) {
      camera.updateMatrixWorld(true)
      viewmodel.root.updateWorldMatrix(true, true)
      const muzzle = viewmodel.gun.localToWorld(new THREE.Vector3(...WEAPON_SOCKETS.muzzle))
      const eject = viewmodel.gun.localToWorld(new THREE.Vector3(...WEAPON_SOCKETS.eject))
      const target = list[0]?.position
        ? new THREE.Vector3(...list[0].position)
        : new THREE.Vector3(centerX, floorY + 2.2, centerZ)
      showFireFreeze({ muzzle, eject, target, prism: refractionPoint(muzzle, target), camera })
    } else {
      fireGroup.visible = false
      muzzleLight.intensity = 0
      impactLight.intensity = 0
    }
  }

  // ---------------------------------------------------------------- bindings
  const puddles = layout.wetMap?.puddles || []
  const deckFootprints = (layout.platforms || []).map(p => ({
    minX: p.center[0] - p.size[0] / 2,
    maxX: p.center[0] + p.size[0] / 2,
    minZ: p.center[2] - p.size[2] / 2,
    maxZ: p.center[2] + p.size[2] / 2
  }))
  const underDeck = (a, d) => deckFootprints.some(p => a >= p.minX && a <= p.maxX && d >= p.minZ && d <= p.maxZ)
  const wetTextures = createWetTextures(bounds, puddles, underDeck)
  disposables.push(wetTextures.surface, wetTextures.detail, wetTextures.fallback)

  const anchors = layout.light_anchors || []
  const emitterColors = ['#ffb347', '#ffcf7a', '#ffcf7a', '#ff4d5e']
  const emitterRadii = [0.85, 0.4, 0.4, 1.1]
  const emitterGains = [3.2, 1.8, 1.8, 2.4]
  const emitters = anchors.slice(0, 4).map((anchor, i) => ({
    center: new THREE.Vector3(...anchor.position),
    normal: i === 3 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, -1, 0),
    tint: new THREE.Color(emitterColors[i] || anchor.color || '#ffffff'),
    radius: emitterRadii[i] ?? 0.4,
    gain: emitterGains[i] ?? 1.5
  }))

  const occluderBoxes = (layout.occluders || []).map(
    o => new THREE.Box3(new THREE.Vector3(...o.min), new THREE.Vector3(...o.max))
  )
  // 中央陀飞轮与表冠闸门同样挡子弹（沿用 S01 遮挡盒尺寸），子弹不再穿透到 25m 外的表壳墙。
  for (const o of layout.occluders || []) {
    if (o.id !== 'occ_tourbillon' && o.id !== 'occ_crown_gate') continue
    shotBoxes.push({
      cx: (o.min[0] + o.max[0]) * 0.5,
      cy: (o.min[1] + o.max[1]) * 0.5,
      cz: (o.min[2] + o.max[2]) * 0.5,
      hx: (o.max[0] - o.min[0]) * 0.5,
      hy: (o.max[1] - o.min[1]) * 0.5,
      hz: (o.max[2] - o.min[2]) * 0.5,
      cos: 1,
      sin: 0,
      surface: 'metal'
    })
  }
  const blockers = occluderBoxes.slice(0, 4)

  const bindings = {
    bounds,
    floor: floorY,
    ground: groundMeshes,
    wetMap: {
      bounds: new THREE.Vector4(x0, z0, spanX, spanZ),
      height: floorY,
      surface: wetTextures.surface,
      detail: wetTextures.detail,
      fallback: wetTextures.fallback
    },
    catchment: {
      height: floorY,
      extent: new THREE.Vector4(x0, z0, spanX, spanZ),
      // The crystal dome is shattered: only the platform decks still shelter the deck below.
      roof: { minX: 0, minZ: 0, maxX: 0, maxZ: 0, height: floorY - 10 },
      onPlate: (a, d) => Math.hypot(a - centerX, d - centerZ) < CASE_RADIUS - 0.8,
      sheltered: underDeck
    },
    emitters,
    beams: {
      source: [centerX - 2, floorY + 26, centerZ - 5],
      aim: [centerX, floorY + 0.4, centerZ + 2],
      light: [0.62, 0.86, 1.0],
      haze: [0.24, 0.4, 0.62],
      bounds: [x0, z0, x1, z1],
      floor: floorY,
      field: [centerX, floorY + 9, centerZ],
      extent: [spanX, 18, spanZ]
    },
    spill: {
      origin: emitters[0]?.center.clone() ?? new THREE.Vector3(centerX, floorY + 6, centerZ),
      receivers: groundMeshes,
      blockers
    },
    lights: {
      lights: { center: new THREE.Vector3(centerX, floorY + 2, centerZ), span: Math.max(spanX, spanZ) },
      receivers: [
        {
          center: new THREE.Vector3(centerX, floorY, centerZ),
          normal: new THREE.Vector3(0, 1, 0),
          span: Math.max(spanX, spanZ),
          bias: 0.04,
          tolerance: 0.13
        },
        ...(layout.platforms || []).slice(0, 2).map(p => ({
          center: new THREE.Vector3(p.center[0], p.deck_y, p.center[2]),
          normal: new THREE.Vector3(0, 1, 0),
          span: p.size[0] * 2,
          bias: 0.04,
          tolerance: 0.13
        }))
      ]
    }
  }

  /** Extra render pass that advances the storm clocks; register it with `view.use(pass)`. */
  const passes = [
    {
      id: 'storm-weather',
      order: 10,
      render(frame, next) {
        stormRain.update(frame.time)
        lampGlow.update(frame.time)
        steam.update(frame.time)
        lightning.update(frame.time)
        next()
      }
    }
  ]

  scene.userData.lookdevPasses = passes

  function dispose() {
    clearFireFx()
    for (const item of disposables) item.dispose?.()
    for (const asset of assets.values()) {
      for (const part of asset.parts) {
        part.geometry.dispose?.()
      }
    }
    for (const material of canonical.values()) material.dispose?.()
  }

  const stats = {
    assets: assets.size,
    instancedGroups: layerGroup.children.length,
    fasteners: fastenerTransforms.length,
    groundMeshes: groundMeshes.length,
    fillClusters: S04_FILL.length,
    placedProps: placedItems.length,
    localLights: lightRig.length + (actors ? 2 : 0),
    chains: chainMatrices.length,
    shards: shardTransforms.length,
    rainQuads: 11000
  }

  return {
    scene,
    bindings,
    colliders,
    shotBoxes,
    walkMeshes,
    shootableMeshes,
    stats,
    actors: actorStage,
    createViewmodel,
    attachViewmodel,
    stageShot,
    /** S06: three-slot first-person viewmodel rig (real S03 GLBs + explicit socket coordinates). */
    getViewmodel: () => viewmodel,
    setViewmodelWeapon,
    viewmodelSocket,
    playMeleeSwing,
    updateViewmodel,
    /** S06: prism cover cluster [x, z] list used as refraction-chain nodes. */
    getPrismSpots: () => prismSpots.slice(),
    /** S08: raw refined asset (`{ id, parts, sockets }`) for gameplay actors / viewmodels. */
    getAsset: id => assets.get(id) || null,
    passes,
    getMaterialQuotas: () => computeMaterialQuotas(scene),
    dispose
  }
}
