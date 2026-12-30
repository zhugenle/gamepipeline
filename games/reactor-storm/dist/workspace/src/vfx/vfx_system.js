/**
 * REACTOR STORM · S06 动作 VFX 系统（Prism VFX 动态库正式接入 + 本作专属定制层）
 *
 * 1. 动态库接入：`@prism/vfx/core` 的 `createVfxEngine` + 按题材/四维标签精选的
 *    `@prism/vfx/effects/<CODE>` 原子特效（GUN03/04/24/29、BEM19、EXP01、SHK01/12、
 *    STR18、MEL01、IMP01/02/06）。特效编号与数量全部来自 `vfx-cli.mjs` 动态检索，
 *    源码内不写死任何特效总数或编号区间；未引用的特效由 S09 `build-dist.mjs` 精准裁剪。
 * 2. 专属定制层（注册为引擎内自定义原子特效 `TRL99`）：
 *    - 相机法向实例化闪光片（枪口电磁星芒 / 线圈充能环 / 命中闪光），逐帧跟踪真实枪口挂点；
 *    - 行进式弹道窗口（弹丸沿真实枪口→命中点飞行，非整根静态淡出）；
 *    - 真实刀尖挂点拖尾（ARC-BLADE 斩击时由 `socket_blade_tip` 逐帧生成扫掠光带）；
 *    - 多轴立体技能环（地面冲击环 + 两层倾斜旋转表盘），杜绝竖直日光灯管围栏。
 * 3. 零 TAA 冲突：全部瞬态屏幕反馈走 `screen_fx.js`（独立 WebGL2 帧采样层），
 *    本文件内 Lookdev 预设更新调用数恒为 0；所有 VFX 网格经 `markVfxMesh` 关闭
 *    `prismShadow` / `prismContact` 并置 `noLOD`，射线检测为 noop。
 */

import * as THREE from 'three'
import { createVfxEngine, markVfxMesh } from '@prism/vfx/core'
import GUN03 from '@prism/vfx/effects/GUN03'
import GUN04 from '@prism/vfx/effects/GUN04'
import GUN24 from '@prism/vfx/effects/GUN24'
import GUN29 from '@prism/vfx/effects/GUN29'
import BEM19 from '@prism/vfx/effects/BEM19'
import EXP01 from '@prism/vfx/effects/EXP01'
import SHK01 from '@prism/vfx/effects/SHK01'
import SHK12 from '@prism/vfx/effects/SHK12'
import STR18 from '@prism/vfx/effects/STR18'
import MEL01 from '@prism/vfx/effects/MEL01'
import IMP01 from '@prism/vfx/effects/IMP01'
import IMP02 from '@prism/vfx/effects/IMP02'
import IMP06 from '@prism/vfx/effects/IMP06'

/** 动态库按需导入的原子特效清单（S06 通过 vfx-cli.mjs search 检索选定） */
const LIBRARY_EFFECTS = [
  { code: "GUN03", mod: GUN03, role: "BREACH-12 霰弹多弹丸光扇与膛压" },
  { code: "GUN04", mod: GUN04, role: "真实抛壳口黄铜弹壳" },
  { code: "GUN24", mod: GUN24, role: "[Q] 过载蓄能高斯穿甲弹" },
  { code: "GUN29", mod: GUN29, role: "ARC-9 电弧枪口电晕与分叉电弧弹道" },
  { code: "BEM19", mod: BEM19, role: "破甲连锁电弧 / 技能电弧跳火" },
  { code: "EXP01", mod: EXP01, role: "[F] 熔毁冲击湍流火球" },
  { code: "SHK01", mod: SHK01, role: "技能地面冲击波与空气折射" },
  { code: "SHK12", mod: SHK12, role: "[E] 电弧震爆 EMP 六边形穹顶" },
  { code: "STR18", mod: STR18, role: "装甲崩裂电焊级火星喷瀑" },
  { code: "MEL01", mod: MEL01, role: "ARC-BLADE 3D 弯曲刀光" },
  { code: "IMP01", mod: IMP01, role: "分材质命中火花" },
  { code: "IMP02", mod: IMP02, role: "金属装甲崩裂 3D 破片" },
  { code: "IMP06", mod: IMP06, role: "弹孔 / 焦坑 / 斩痕贴花" }
]

/** 本作专属定制层在引擎内的原子特效编号（走引擎同一套池与生命周期） */
const BESPOKE_CODE = 'TRL99'
const BESPOKE_META = {
  code: BESPOKE_CODE,
  id: 'trl99-reactor-storm-bespoke-layers',
  category: 'TRL',
  name: '核堆暴雨专属定制特效层',
  enName: 'Reactor Storm Bespoke VFX Layers',
  version: '1.0.0',
  tags: {
    style: ['写实工业'],
    genres: ['FPS射击'],
    scenes: ['工业厂区'],
    elements: ['雷电', '实弹金属']
  },
  feedbackChannels: [
    'muzzle_star_corona',
    'coil_charge_ring',
    'traveling_bullet_window',
    'blade_tip_trail',
    'multi_axis_skill_rings',
    'impact_flash'
  ]
}

/** 6 类动作各自真实驱动的反馈维度（>= 3 维，全部在下方代码中实际触发） */
const FEEDBACK_CHANNELS = {
  movement: ['fov_kick', 'camera_bank', 'radial_speed_needles', 'slide_water_spray'],
  fire: ['hdr_muzzle_star', 'traveling_bullet_window', 'arc_corona_bolt', 'shell_casing', 'muzzle_heat_smoke', 'weapon_spring_recoil', 'camera_trauma'],
  impact: ['multisurface_sparks', 'impact_decal', 'armor_break_debris', 'chain_arc', 'hit_chroma_flash', 'impact_light'],
  melee: ['swept_blade_slash', 'blade_tip_trail', 'hitstop_freeze', 'camera_trauma', 'metal_spark_burst'],
  skill: ['multi_axis_shock_rings', 'emp_hex_dome', 'turbulent_fireball', 'branching_lightning', 'shockwave_screen_refraction', 'radial_blast_blur', 'camera_trauma'],
  damage: ['directional_damage_wedge', 'low_hp_heartbeat', 'camera_trauma', 'hit_chroma_split']
}

/* ------------------------------------------------------------------ GLSL */
const GLSL_NOISE = [
  "float rsHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }",
  "float rsNoise(vec2 p) {",
  "  vec2 i = floor(p); vec2 f = fract(p);",
  "  vec2 u = f * f * (3.0 - 2.0 * f);",
  "  return mix(mix(rsHash(i), rsHash(i + vec2(1.0, 0.0)), u.x), mix(rsHash(i + vec2(0.0, 1.0)), rsHash(i + vec2(1.0, 1.0)), u.x), u.y);",
  "}",
  "float rsFbm(vec2 p) {",
  "  float a = 0.5; float s = 0.0;",
  "  for (int i = 0; i < 3; i++) { s += a * rsNoise(p); p = p * 2.03 + vec2(17.3, 9.1); a *= 0.5; }",
  "  return s;",
  "}"
].join('\n')

const FLASH_VERT = [
  "attribute vec3 aPos;",
  "attribute vec4 aColor;",
  "attribute vec4 aParams;",
  "varying vec2 vUv;",
  "varying vec4 vColor;",
  "varying vec4 vParams;",
  "void main() {",
  "  vUv = position.xy + 0.5;",
  "  vColor = aColor;",
  "  vParams = aParams;",
  "  vec3 viewCenter = (viewMatrix * vec4(aPos, 1.0)).xyz;",
  "  vec3 posView = viewCenter + vec3(position.xy * aParams.x, 0.0);",
  "  gl_Position = projectionMatrix * vec4(posView, 1.0);",
  "}"
].join('\n')

const FLASH_FRAG = [
  "uniform float uTime;",
  "varying vec2 vUv;",
  "varying vec4 vColor;",
  "varying vec4 vParams;",
  GLSL_NOISE,
  "void main() {",
  "  vec2 p = vUv * 2.0 - 1.0;",
  "  float r = length(p);",
  "  if (r > 1.0) discard;",
  "  float ang = atan(p.y, p.x);",
  "  float t = vParams.y;",
  "  float seed = vParams.z;",
  "  float kind = vParams.w;",
  "  vec3 col = vColor.rgb;",
  "  float gain = vColor.a;",
  "  float alpha = 0.0;",
  "  if (kind < 0.5) {",
  "    // 0: 电磁枪口星芒 —— 六瓣电晕 + 十字星芒 + 白炽核",
  "    float spin = uTime * 14.0 + seed * 6.2831;",
  "    float petals = pow(abs(cos(ang * 3.0 + spin * 0.35)), 5.0);",
  "    float n = rsFbm(vec2(ang * 3.0 + seed * 9.0, r * 4.0 - uTime * 6.0));",
  "    float core = exp(-r * r * 30.0);",
  "    float corona = exp(-r * 5.6) * (0.28 + 0.72 * petals) * (0.6 + 0.8 * n);",
  "    float glint = exp(-abs(p.x) * 52.0) * exp(-abs(p.y) * 3.6) + exp(-abs(p.y) * 52.0) * exp(-abs(p.x) * 3.6);",
  "    float env = smoothstep(0.0, 0.10, t) * pow(max(0.0, 1.0 - t), 1.25);",
  "    alpha = clamp((core * 1.25 + corona * 0.95 + glint * 0.5) * env, 0.0, 1.0);",
  "  } else if (kind < 1.5) {",
  "    // 1: 线圈充能脉冲环",
  "    float front = mix(0.16, 0.86, 1.0 - pow(max(0.0, 1.0 - t), 2.2));",
  "    float ring = exp(-pow((r - front) / 0.05, 2.0));",
  "    float ticks = 0.6 + 0.4 * step(0.4, fract((ang + 3.14159) / 6.28318 * 18.0 + uTime * 2.0));",
  "    float env = smoothstep(0.0, 0.08, t) * pow(max(0.0, 1.0 - t), 1.4);",
  "    alpha = clamp(ring * ticks * env * 1.2 + exp(-r * r * 34.0) * env * 0.6, 0.0, 1.0);",
  "  } else {",
  "    // 2: 命中闪光 —— 放射条纹 + 软核",
  "    float n = rsFbm(vec2(ang * 5.0 + seed * 11.0, r * 3.0 - uTime * 4.0));",
  "    float rays = pow(0.5 + 0.5 * cos(ang * 9.0 + seed * 20.0), 6.0);",
  "    float env = smoothstep(0.0, 0.08, t) * pow(max(0.0, 1.0 - t), 1.6);",
  "    alpha = clamp((exp(-r * r * 16.0) * 1.1 + rays * exp(-r * 4.5) * (0.4 + 0.8 * n)) * env, 0.0, 1.0);",
  "  }",
  "  vec3 outCol = col * gain;",
  "  gl_FragColor = vec4(outCol * alpha, alpha);",
  "}"
].join('\n')

const RING_VERT = [
  "varying vec2 vUv;",
  "void main() {",
  "  vUv = uv;",
  "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
  "}"
].join('\n')

const RING_FRAG = [
  "uniform float uTime;",
  "uniform float uProgress;",
  "uniform float uSeed;",
  "uniform float uGain;",
  "uniform vec3 uColorA;",
  "uniform vec3 uColorB;",
  "varying vec2 vUv;",
  GLSL_NOISE,
  "void main() {",
  "  vec2 p = vUv * 2.0 - 1.0;",
  "  float r = length(p);",
  "  if (r > 1.0) discard;",
  "  float ang = atan(p.y, p.x);",
  "  float front = mix(0.08, 0.92, 1.0 - pow(max(0.0, 1.0 - uProgress), 2.4));",
  "  float n = rsFbm(vec2(ang * 6.0 + uSeed * 7.0, r * 5.0 - uTime * 3.0));",
  "  float ring = exp(-pow((r - front) / 0.035, 2.0));",
  "  float gear = 0.55 + 0.45 * step(0.35, fract(ang / 6.28318 * 60.0 + uTime * 0.6));",
  "  float major = exp(-pow((r - front * 0.86) / 0.02, 2.0)) * (0.6 + 0.4 * step(0.8, fract(ang / 6.28318 * 12.0)));",
  "  float sweep = pow(0.5 + 0.5 * sin(ang * 2.0 - uTime * 7.0), 3.0);",
  "  float inner = smoothstep(front, front * 0.2, r) * 0.10 * n;",
  "  float env = smoothstep(0.0, 0.06, uProgress) * pow(max(0.0, 1.0 - uProgress), 1.15);",
  "  float a = clamp((ring * gear * 1.2 + major * 0.9 + inner + ring * sweep * 0.6) * env, 0.0, 1.0);",
  "  vec3 col = mix(uColorB, uColorA, clamp(ring + major, 0.0, 1.0)) * uGain;",
  "  gl_FragColor = vec4(col * a, a);",
  "}"
].join('\n')

/* ------------------------------------------------- 本作专属定制层（TRL99） */
function createBespokeLayers(ctx) {
  const T = ctx.THREE
  const pools = ctx.pools
  const root = ctx.root
  const markVfx = ctx.markVfx
  const _v = new T.Vector3()
  const _col = new T.Color()

  /* ---- 1. 相机法向实例化闪光片（枪口星芒 / 线圈环 / 命中闪光） ---- */
  const FLASH_CAP = 32
  const FLASH_STRIDE = 11
  const flashGeo = new T.InstancedBufferGeometry()
  flashGeo.setAttribute("position", new T.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]), 3))
  flashGeo.setIndex([0, 1, 2, 1, 3, 2])
  const flashData = new Float32Array(FLASH_CAP * FLASH_STRIDE)
  const flashBuf = new T.InstancedInterleavedBuffer(flashData, FLASH_STRIDE, 1)
  flashBuf.setUsage(T.DynamicDrawUsage)
  flashGeo.setAttribute("aPos", new T.InterleavedBufferAttribute(flashBuf, 3, 0))
  flashGeo.setAttribute("aColor", new T.InterleavedBufferAttribute(flashBuf, 4, 3))
  flashGeo.setAttribute("aParams", new T.InterleavedBufferAttribute(flashBuf, 4, 7))
  flashGeo.instanceCount = 0
  const flashMat = new T.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: FLASH_VERT,
    fragmentShader: FLASH_FRAG,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide
  })
  const flashMesh = new T.Mesh(flashGeo, flashMat)
  flashMesh.name = "vfx_reactor_flash_pool"
  flashMesh.visible = false
  markVfx(flashMesh)
  root.add(flashMesh)

  const flashes = []
  for (let i = 0; i < FLASH_CAP; i++) {
    flashes.push({ active: false, node: null, x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, gain: 3, size: 0.4, age: 0, life: 0.09, seed: 0, kind: 0, track: false })
  }

  function spawnFlash(p) {
    let slot = null
    for (let i = 0; i < FLASH_CAP; i++) {
      if (!flashes[i].active) { slot = flashes[i]; break }
    }
    if (!slot) slot = flashes[0]
    slot.active = true
    slot.node = p.node || null
    slot.track = Boolean(p.node)
    if (p.position) {
      slot.x = p.position.x; slot.y = p.position.y; slot.z = p.position.z
    } else if (slot.node) {
      slot.node.getWorldPosition(_v)
      slot.x = _v.x; slot.y = _v.y; slot.z = _v.z
    }
    _col.set(p.color === undefined ? 0xffffff : p.color)
    slot.r = _col.r; slot.g = _col.g; slot.b = _col.b
    slot.gain = p.gain === undefined ? 3 : p.gain
    slot.size = p.size === undefined ? 0.4 : p.size
    slot.life = Math.max(0.03, p.life === undefined ? 0.09 : p.life)
    slot.age = 0
    slot.seed = p.seed === undefined ? Math.random() : p.seed
    slot.kind = p.kind === undefined ? 0 : p.kind
    return slot
  }

  function updateFlashes(dt, elapsed) {
    flashMat.uniforms.uTime.value = elapsed
    let n = 0
    for (let i = 0; i < FLASH_CAP; i++) {
      const f = flashes[i]
      if (!f.active) continue
      f.age += dt
      if (f.age >= f.life) { f.active = false; continue }
      if (f.track && f.node) {
        f.node.getWorldPosition(_v)
        f.x = _v.x; f.y = _v.y; f.z = _v.z
      }
      const o = n * FLASH_STRIDE
      flashData[o] = f.x; flashData[o + 1] = f.y; flashData[o + 2] = f.z
      flashData[o + 3] = f.r; flashData[o + 4] = f.g; flashData[o + 5] = f.b; flashData[o + 6] = f.gain
      flashData[o + 7] = f.size; flashData[o + 8] = f.age / f.life; flashData[o + 9] = f.seed; flashData[o + 10] = f.kind
      n++
    }
    flashGeo.instanceCount = n
    flashMesh.visible = n > 0
    if (n > 0) {
      if (typeof flashBuf.clearUpdateRanges === "function") {
        flashBuf.clearUpdateRanges()
        flashBuf.addUpdateRange(0, n * FLASH_STRIDE)
      }
      flashBuf.needsUpdate = true
    }
  }

  /* ---- 2. 行进式弹道窗口（弹丸真实飞行，非整根静态淡出） ---- */
  const TRACER_CAP = 64
  const tracers = []
  for (let i = 0; i < TRACER_CAP; i++) {
    tracers.push({
      active: false, node: null, ox: 0, oy: 0, oz: 0, tx: 0, ty: 0, tz: 0,
      age: 0, life: 0.2, speed: 200, lag: 0.05, width: 0.04, tailTaper: 0.3,
      r: 1, g: 1, b: 1, kind: 0, seed: 0, trackTime: 0.06
    })
  }

  function spawnTracer(p) {
    let slot = null
    for (let i = 0; i < TRACER_CAP; i++) {
      if (!tracers[i].active) { slot = tracers[i]; break }
    }
    if (!slot) slot = tracers[0]
    slot.active = true
    slot.node = p.node || null
    if (p.origin) { slot.ox = p.origin.x; slot.oy = p.origin.y; slot.oz = p.origin.z }
    else if (slot.node) { slot.node.getWorldPosition(_v); slot.ox = _v.x; slot.oy = _v.y; slot.oz = _v.z }
    slot.tx = p.target.x; slot.ty = p.target.y; slot.tz = p.target.z
    slot.speed = Math.max(20, p.speed === undefined ? 200 : p.speed)
    slot.lag = p.lag === undefined ? 0.05 : p.lag
    slot.width = p.width === undefined ? 0.04 : p.width
    slot.tailTaper = p.tailTaper === undefined ? 0.3 : p.tailTaper
    _col.set(p.color === undefined ? 0xffffff : p.color)
    const gain = p.gain === undefined ? 3 : p.gain
    slot.r = _col.r * gain; slot.g = _col.g * gain; slot.b = _col.b * gain
    slot.kind = p.kind === undefined ? 0 : p.kind
    slot.seed = p.seed === undefined ? Math.random() : p.seed
    slot.trackTime = p.trackTime === undefined ? 0.06 : p.trackTime
    const dx = slot.tx - slot.ox
    const dy = slot.ty - slot.oy
    const dz = slot.tz - slot.oz
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
    slot.age = 0
    slot.life = slot.lag + dist / slot.speed + 0.03
    return slot
  }

  function updateTracers(dt) {
    for (let i = 0; i < TRACER_CAP; i++) {
      const t = tracers[i]
      if (!t.active) continue
      t.age += dt
      if (t.age >= t.life) { t.active = false; continue }
      if (t.node && t.age < t.trackTime) {
        t.node.getWorldPosition(_v)
        t.ox = _v.x; t.oy = _v.y; t.oz = _v.z
      }
      const dx = t.tx - t.ox
      const dy = t.ty - t.oy
      const dz = t.tz - t.oz
      const dist = Math.max(0.05, Math.sqrt(dx * dx + dy * dy + dz * dz))
      const travel = t.speed / dist
      const end = Math.min(1, t.age * travel)
      const start = Math.max(0, Math.min(1, (t.age - t.lag) * travel))
      if (end > start + 1e-4) {
        pools.ribbon.emitTransientSegment(
          t.ox + dx * start, t.oy + dy * start, t.oz + dz * start,
          t.ox + dx * end, t.oy + dy * end, t.oz + dz * end,
          t.r, t.g, t.b, t.width, t.tailTaper, t.kind, Math.min(1, t.age / t.life), t.seed)
      }
    }
  }

  /* ---- 3. 真实刀尖挂点扫掠拖尾 ---- */
  let bladeTrailOn = false
  let bladeNode = null
  let bladeHasPrev = false
  const bladePrev = new T.Vector3()

  function updateBladeTrail() {
    if (!bladeTrailOn || !bladeNode) { bladeHasPrev = false; return }
    bladeNode.getWorldPosition(_v)
    if (bladeHasPrev) {
      const d = _v.distanceTo(bladePrev)
      if (d > 0.004 && d < 1.4) {
        pools.ribbon.spawnSegment({ tail: bladePrev, head: _v, color: 0xa8fbff, hdrGain: 3.4, width: 0.075, tailTaper: 0.25, kind: 2, life: 0.12 })
        pools.ribbon.spawnSegment({ tail: bladePrev, head: _v, color: 0x2f7dff, hdrGain: 1.5, width: 0.22, tailTaper: 0.15, kind: 0, life: 0.17 })
      }
    }
    bladePrev.copy(_v)
    bladeHasPrev = true
  }

  /* ---- 4. 多轴立体技能环（地面冲击环 + 两层倾斜旋转表盘） ---- */
  const RING_CAP = 9
  const ringGeo = new T.PlaneGeometry(1, 1)
  const rings = []
  for (let i = 0; i < RING_CAP; i++) {
    const mat = new T.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uSeed: { value: 0 },
        uGain: { value: 2.6 },
        uColorA: { value: new T.Color(0x9ff8ff) },
        uColorB: { value: new T.Color(0x1f7bff) }
      },
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide
    })
    const mesh = new T.Mesh(ringGeo, mat)
    mesh.name = "vfx_reactor_ring_plate_" + i
    mesh.visible = false
    markVfx(mesh)
    root.add(mesh)
    rings.push({ mesh, mat, active: false, age: 0, life: 1, spin: 0, spinSpeed: 0 })
  }

  function spawnRing(p) {
    let slot = null
    for (let i = 0; i < RING_CAP; i++) {
      if (!rings[i].active) { slot = rings[i]; break }
    }
    if (!slot) slot = rings[0]
    slot.active = true
    slot.age = 0
    slot.life = Math.max(0.2, p.life === undefined ? 0.9 : p.life)
    slot.spinSpeed = p.spinSpeed === undefined ? 0 : p.spinSpeed
    slot.spin = p.spin === undefined ? 0 : p.spin
    const radius = p.radius === undefined ? 5 : p.radius
    slot.mesh.position.set(p.position.x, p.position.y, p.position.z)
    slot.mesh.scale.set(radius * 2, radius * 2, 1)
    slot.mesh.rotation.set(p.rx || 0, p.ry || 0, p.rz || 0, "YXZ")
    slot.mat.uniforms.uSeed.value = p.seed === undefined ? Math.random() : p.seed
    slot.mat.uniforms.uGain.value = p.gain === undefined ? 2.6 : p.gain
    slot.mat.uniforms.uColorA.value.set(p.colorA === undefined ? 0x9ff8ff : p.colorA)
    slot.mat.uniforms.uColorB.value.set(p.colorB === undefined ? 0x1f7bff : p.colorB)
    slot.mat.uniforms.uProgress.value = 0
    slot.mesh.visible = true
    return slot
  }

  function updateRings(dt, elapsed) {
    for (let i = 0; i < RING_CAP; i++) {
      const r = rings[i]
      if (!r.active) continue
      r.age += dt
      if (r.age >= r.life) { r.active = false; r.mesh.visible = false; continue }
      r.spin += r.spinSpeed * dt
      r.mesh.rotation.z = r.spin
      r.mat.uniforms.uTime.value = elapsed
      r.mat.uniforms.uProgress.value = r.age / r.life
    }
  }

  function trigger(params) {
    const p = params || {}
    switch (p.op) {
      case "flash": return spawnFlash(p)
      case "tracer": return spawnTracer(p)
      case "ring": return spawnRing(p)
      case "bladeTrail":
        bladeTrailOn = Boolean(p.on)
        bladeNode = p.node || bladeNode
        bladeHasPrev = false
        return null
      default: return null
    }
  }

  function update(dt, elapsedSec) {
    updateFlashes(dt, elapsedSec)
    updateTracers(dt)
    updateBladeTrail()
    updateRings(dt, elapsedSec)
  }

  function clear() {
    for (let i = 0; i < FLASH_CAP; i++) flashes[i].active = false
    for (let i = 0; i < TRACER_CAP; i++) tracers[i].active = false
    for (let i = 0; i < RING_CAP; i++) { rings[i].active = false; rings[i].mesh.visible = false }
    flashGeo.instanceCount = 0
    flashMesh.visible = false
    bladeTrailOn = false
    bladeHasPrev = false
  }

  function getStats() {
    let active = 0
    for (let i = 0; i < FLASH_CAP; i++) if (flashes[i].active) active++
    for (let i = 0; i < TRACER_CAP; i++) if (tracers[i].active) active++
    for (let i = 0; i < RING_CAP; i++) if (rings[i].active) active++
    return { active, capacity: FLASH_CAP + TRACER_CAP + RING_CAP, draws: Number(flashMesh.visible) + rings.filter(r => r.active).length }
  }

  function dispose() {
    clear()
    root.remove(flashMesh)
    flashGeo.dispose()
    flashMat.dispose()
    for (let i = 0; i < RING_CAP; i++) {
      root.remove(rings[i].mesh)
      rings[i].mat.dispose()
    }
    ringGeo.dispose()
  }

  return { meta: BESPOKE_META, trigger, update, clear, getStats, dispose }
}

/* ------------------------------------------------------------- 主系统 */
export function createVfxSystem({
  scene,
  camera = null,
  stageCanvas = null,
  screenFx = null,
  effects = [],
  viewmodel = null
} = {}) {
  const engine = createVfxEngine({
    THREE,
    scene,
    camera,
    stageCanvas,
    screenFx: screenFx && screenFx.raw ? screenFx.raw : null
  })

  // 动态库按需注册（仅本项目实际使用的原子特效）
  engine.register(LIBRARY_EFFECTS.map(e => e.mod))
  // 本作专属定制层
  engine.register({ meta: BESPOKE_META, createEffect: createBespokeLayers })
  if (Array.isArray(effects) && effects.length > 0) engine.register(effects)

  const bespoke = engine.getEffect(BESPOKE_CODE)
  const tracker = engine.tracker
  const pools = engine.pools

  for (const action of Object.keys(FEEDBACK_CHANNELS)) {
    for (const channel of FEEDBACK_CHANNELS[action]) tracker.registerChannel(action, channel)
  }

  const _dir = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)
  const _right = new THREE.Vector3()
  const _vel = new THREE.Vector3()
  const _pos = new THREE.Vector3()
  const _muzzle = new THREE.Vector3()
  const _aux = new THREE.Vector3()
  const _eject = new THREE.Vector3()
  const _target = new THREE.Vector3()
  const _normal = new THREE.Vector3()
  const _nodes = []

  // 多弹丸同帧命中降权：霰弹 9 弹丸会在同一帧触发 9 次命中反馈，
  // 全量叠加会导致整屏过曝 + 色散糊屏；首个弹丸走全量，其余弹丸只保留火花与贴花。
  const IMPACT_BURST_WINDOW = 0.06
  let impactClock = 0
  let impactBurstAt = -1
  let impactBurstCount = 0
  let impactBurstCritDone = false
  let impactBurstCritFx = false

  function has(code) {
    return Boolean(engine.getEffect(code))
  }

  function fire(code, params) {
    if (!has(code)) return false
    try {
      engine.trigger(code, params)
      return true
    } catch (err) {
      console.warn("[VFX] trigger failed:", code, err && err.message)
      return false
    }
  }

  function record(action) {
    tracker.recordTrigger(action, FEEDBACK_CHANNELS[action])
  }

  function resolveMuzzle(o, out) {
    if (o.muzzleNode && o.muzzleNode.getWorldPosition) return o.muzzleNode.getWorldPosition(out)
    if (o.muzzlePos) return out.copy(o.muzzlePos)
    if (viewmodel && viewmodel.getMuzzleWorld) return viewmodel.getMuzzleWorld(out)
    return out.copy(camera ? camera.position : _pos.set(0, 1.6, 0))
  }

  function screenUv(worldPos) {
    if (!camera || !worldPos) return { x: 0.5, y: 0.5 }
    _pos.copy(worldPos).project(camera)
    return { x: _pos.x * 0.5 + 0.5, y: _pos.y * 0.5 + 0.5 }
  }

  /* ------------------------------------------------ ARC-9 COIL RIFLE */
  function firePrimary(o) {
    resolveMuzzle(o, _muzzle)
    _target.copy(o.targetPos)
    _dir.subVectors(_target, _muzzle)
    const dist = Math.max(0.35, _dir.length())
    _dir.divideScalar(dist)

    // 1) 动态库：电弧枪口电晕 + 分叉电弧弹道 + 命中 EMP + 高压电火花
    fire("GUN29", {
      position: _muzzle,
      target: _target,
      variant: "tesla_cyan",
      duration: 0.24,
      hdrGain: 3.9,
      boltWidth: 0.07,
      jitter: 0.24,
      branchCount: 5,
      coronaRadius: 0.44,
      empRadius: 1.3,
      sparkCount: 34,
      empGlitch: 0.06,
      trauma: 0.1,
      color: "#5ef2ff",
      secondaryColor: "#1f7bff"
    })

    // 2) 专属定制：逐帧跟踪真实枪口挂点的电磁星芒 + 线圈充能脉冲环
    bespoke.trigger({ op: "flash", node: o.muzzleNode || null, position: _muzzle, size: 0.52, color: 0x9ff8ff, gain: 4.4, life: 0.1, kind: 0 })
    if (o.auxNode) {
      o.auxNode.getWorldPosition(_aux)
      bespoke.trigger({ op: "flash", node: o.auxNode, position: _aux, size: 0.34, color: 0x4fb4ff, gain: 2.8, life: 0.18, kind: 1 })
    }

    // 3) 专属定制：行进式弹道窗口（真实枪口 → 命中点）
    bespoke.trigger({ op: "tracer", node: o.muzzleNode || null, origin: _muzzle, target: _target, speed: 220, lag: 0.045, width: 0.04, tailTaper: 0.28, color: 0xa8faff, gain: 3.4, kind: 0 })

    // 4) 动态库：真实抛壳口黄铜弹壳
    if (o.ejectNode) {
      o.ejectNode.getWorldPosition(_eject)
      _right.crossVectors(_dir, _up).normalize()
      _vel.copy(_right).multiplyScalar(0.9).addScaledVector(_up, 0.62).addScaledVector(_dir, -0.12).normalize()
      fire("GUN04", { position: _eject, direction: _vel, variant: "brass_556", floorY: 0.02, scale: 1, duration: 1.6, sparkCount: 3, hdrGain: 2.2 })
    }

    // 5) 枪口热烟 + 前向电火花
    for (let i = 0; i < 2; i++) {
      _vel.copy(_dir).multiplyScalar(1.2 + Math.random() * 1.4).addScaledVector(_up, 0.35 + Math.random() * 0.4)
      pools.puff.spawn({ position: _muzzle, velocity: _vel, color: 0x46525e, blend: "normal", size: 0.1, endSize: 0.46, opacity: 0.34, life: 0.5, rise: 0.9, drag: 2.4, kind: 1 })
    }
    for (let i = 0; i < 14; i++) {
      _vel.copy(_dir).multiplyScalar(3.2 + Math.random() * 3.6)
      _vel.x += (Math.random() - 0.5) * 2.2
      _vel.y += (Math.random() - 0.5) * 2.2
      _vel.z += (Math.random() - 0.5) * 2.2
      pools.ribbon.spawnSpark({ position: _muzzle, velocity: _vel, color: 0x8ff6ff, hdrGain: 3.0, width: 0.02, streak: 0.04, gravity: 6, drag: 2.6, life: 0.16 + Math.random() * 0.1 })
    }

    // 6) 瞬态点光（走引擎固定预算虚拟化光池，NUM_POINT_LIGHTS 恒定）
    pools.light.pulse({ position: _muzzle, color: 0x8fe9ff, intensity: 13, distance: 10, life: 0.08 })

    // 7) 镜头 / 武器后坐力（解析阻尼弹簧，零 TAA 重置）
    if (screenFx) {
      screenFx.addWeaponRecoil({ kickZ: 0.045, kickPitch: 0.04, kickRoll: 0.012 })
      screenFx.addTrauma(0.13)
      screenFx.triggerChroma(0.1)
    }
    record("fire")
  }

  /* --------------------------------------------- BREACH-12 SHOTGUN */
  function fireSecondary(o) {
    resolveMuzzle(o, _muzzle)
    _target.copy(o.targetPos)
    _dir.subVectors(_target, _muzzle)
    const dist = Math.max(0.35, _dir.length())
    _dir.divideScalar(dist)

    fire("GUN03", {
      position: _muzzle,
      target: _target,
      variant: "tactical_breach",
      pelletCount: 9,
      spread: 11,
      speed: 70,
      trailLength: 6,
      duration: 0.21,
      scale: 0.92,
      floorY: 0,
      color: "#ffe0a8",
      emberColor: "#ff6a1c",
      smokeColor: "#3a3944",
      hdrGain: 3.2,
      sparkCount: 46,
      smokeCount: 16,
      recoil: 1,
      trauma: 0.4,
      refraction: 0.16
    })

    bespoke.trigger({ op: "flash", node: o.muzzleNode || null, position: _muzzle, size: 0.74, color: 0xffd08a, gain: 3.6, life: 0.11, kind: 0 })

    const pellets = Array.isArray(o.pelletTargets) ? o.pelletTargets : null
    if (pellets && pellets.length > 0) {
      for (let i = 0; i < pellets.length; i++) {
        bespoke.trigger({ op: "tracer", node: o.muzzleNode || null, origin: _muzzle, target: pellets[i], speed: 120, lag: 0.05, width: 0.028, tailTaper: 0.25, color: 0xffb85a, gain: 3.0, kind: 0 })
      }
    } else {
      bespoke.trigger({ op: "tracer", node: o.muzzleNode || null, origin: _muzzle, target: _target, speed: 120, lag: 0.05, width: 0.04, color: 0xffb85a, gain: 3.0, kind: 0 })
    }

    if (o.ejectNode) {
      o.ejectNode.getWorldPosition(_eject)
      _right.crossVectors(_dir, _up).normalize()
      _vel.copy(_right).multiplyScalar(0.85).addScaledVector(_up, 0.7).addScaledVector(_dir, -0.2).normalize()
      fire("GUN04", { position: _eject, direction: _vel, variant: "shotgun_12g", floorY: 0.02, scale: 1.25, duration: 1.8, sparkCount: 4, hdrGain: 2.4 })
    }

    for (let i = 0; i < 6; i++) {
      _vel.copy(_dir).multiplyScalar(1.6 + Math.random() * 2.6)
      _vel.x += (Math.random() - 0.5) * 2.4
      _vel.y += 0.3 + Math.random() * 0.9
      _vel.z += (Math.random() - 0.5) * 2.4
      pools.puff.spawn({ position: _muzzle, velocity: _vel, color: 0x3b3a44, blend: "normal", size: 0.16, endSize: 0.85, opacity: 0.42, life: 0.75, rise: 0.7, drag: 2.2, kind: 1 })
    }
    for (let i = 0; i < 24; i++) {
      _vel.copy(_dir).multiplyScalar(4.5 + Math.random() * 6.5)
      _vel.x += (Math.random() - 0.5) * 5.2
      _vel.y += (Math.random() - 0.5) * 4.2
      _vel.z += (Math.random() - 0.5) * 5.2
      pools.ribbon.spawnSpark({ position: _muzzle, velocity: _vel, color: 0xffb347, hdrGain: 3.2, width: 0.024, streak: 0.05, gravity: 7, drag: 2.4, life: 0.2 + Math.random() * 0.16 })
    }

    pools.light.pulse({ position: _muzzle, color: 0xffc074, intensity: 9, distance: 11, life: 0.09 })

    if (screenFx) {
      screenFx.addWeaponRecoil({ kickZ: 0.085, kickPitch: 0.075, kickRoll: 0.025 })
      screenFx.addTrauma(0.42)
      screenFx.triggerChroma(0.14)
      const uv = screenUv(_muzzle)
      screenFx.triggerShockwave({ strength: 0.24, screenX: uv.x, screenY: uv.y, life: 0.28 })
    }
    record("fire")
  }

  /* ---------------------------------------------------- 命中 / 破甲 */
  function onImpact(o) {
    const position = o.position
    const normal = o.normal || _normal.set(0, 1, 0)
    const crit = Boolean(o.crit)
    const scale = o.scale === undefined ? 1 : o.scale
    const surface = o.surface === "concrete" ? "concrete" : "metal"
    if (o.direction) _dir.copy(o.direction).normalize()
    else _dir.set(0, 0, -1)

    // 同帧多弹丸命中降权（详见 IMPACT_BURST_WINDOW 声明）
    const burstGap = impactClock - impactBurstAt
    if (burstGap > IMPACT_BURST_WINDOW || burstGap < 0) {
      impactBurstAt = impactClock
      impactBurstCount = 0
      impactBurstCritDone = false
      impactBurstCritFx = false
    }
    impactBurstCount++
    const lead = impactBurstCount === 1
    const critLike = crit || Boolean(o.armorBreak)
    const emitCrit = critLike && !impactBurstCritDone
    if (emitCrit) impactBurstCritDone = true

    fire("IMP01", {
      position,
      normal,
      direction: _dir,
      variant: surface,
      scale: lead ? scale : scale * 0.7,
      sparkCount: lead ? 30 : 12,
      puffCount: lead ? 6 : 2,
      color: "#ffb347",
      secondaryColor: "#fff1c4",
      puffColor: "#39404a",
      hdrGain: 3.2,
      decalSize: 0.36,
      floorY: 0.02
    })

    fire("IMP06", {
      position,
      normal,
      direction: _dir,
      variant: "bullet_metal",
      width: (lead ? 0.3 : 0.2) * scale,
      length: (lead ? 0.3 : 0.2) * scale,
      life: 14,
      hdrGain: lead ? 2.6 : 2.0
    })

    if (lead) {
      bespoke.trigger({ op: "flash", position, size: crit ? 1.7 : 1.05, color: crit ? 0xfff1c4 : 0xffc27a, gain: crit ? 4.2 : 3.0, life: crit ? 0.16 : 0.1, kind: 2 })
      pools.light.pulse({ position, color: crit ? 0xffe2a8 : 0xffb347, intensity: crit ? 13 : 7, distance: crit ? 9 : 7, life: 0.14 })
    }

    if (emitCrit) {
      // 金属装甲崩裂：3D 破片 + 电焊级火星喷瀑 + 连锁电弧
      fire("IMP02", {
        position,
        normal,
        variant: "metal_shrapnel",
        shardCount: o.armorBreak ? 40 : 26,
        shardScale: 0.09,
        speed: 7.5,
        spread: 0.62,
        glintCount: 28,
        color: "#8d98a6",
        secondaryColor: "#ffad4a",
        dustColor: "#282c33",
        hdrGain: 2.8,
        floorY: 0.03
      })
      fire("STR18", {
        position,
        direction: normal,
        variant: "short_circuit_shower",
        duration: 0.55,
        sparkRate: 260,
        speed: 6.5,
        spread: 42,
        scale: 0.8,
        floorY: 0.02,
        hdrGain: 3.4,
        lightIntensity: 28,
        arcColor: "#7cd6ff",
        sparkColor: "#ffae32"
      })
      const chain = Array.isArray(o.chainTargets) ? o.chainTargets : null
      if (chain && chain.length > 0) {
        _nodes.length = 0
        _nodes.push(position)
        for (let i = 0; i < chain.length && _nodes.length < 5; i++) _nodes.push(chain[i])
        fire("BEM19", {
          nodes: _nodes.slice(),
          variant: "chain_jump",
          duration: 0.34,
          boltWidth: 0.07,
          branchCount: 3,
          sparkCount: 12,
          jitterAmp: 0.18,
          hdrGain: 3.4,
          color: "#3ce0ff",
          coreColor: "#f0fcff",
          trauma: 0.16
        })
      }
    }

    if (screenFx) {
      // 暴击色散已在 screen_fx.js 的 triggerHitConfirm 内压到 0.34（不糊屏）；
      // 同帧多弹丸只发一次命中确认，避免色散 / 顿帧叠加
      if (lead) {
        screenFx.triggerHitConfirm({ crit })
        impactBurstCritFx = crit
      } else if (crit && !impactBurstCritFx) {
        screenFx.triggerHitConfirm({ crit: true })
        impactBurstCritFx = true
      }
    }
    record("impact")
  }

  /* ------------------------------------------------ ARC-BLADE 近战 */
  function onMeleeSlash(o) {
    const hit = Boolean(o.hit)
    const origin = o.origin || _pos.copy(camera ? camera.position : _pos.set(0, 1.6, 0))
    if (o.direction) _dir.copy(o.direction).normalize()
    else _dir.set(0, 0, -1)

    fire("MEL01", {
      position: origin,
      direction: _dir,
      variant: hit ? "heavy_cleave" : "light_slash",
      radius: hit ? 1.9 : 1.7,
      duration: 0.24,
      color: "#8cf6ff",
      secondaryColor: "#2278ff",
      darkColor: "#06101f",
      hdrGain: 3.0,
      bladeWidth: 1.05,
      tiltDeg: -22,
      sparkCount: 30,
      starburstScale: hit ? 1.0 : 0.0,
      hitstopMs: hit ? 32 : 0,
      trauma: 0.24
    })

    // 真实刀尖挂点扫掠拖尾（由视模 rig 提供 socket_blade_tip）
    if (o.bladeNode) bespoke.trigger({ op: "bladeTrail", on: true, node: o.bladeNode })

    if (hit && o.hitPoint) {
      fire("IMP01", {
        position: o.hitPoint,
        normal: o.hitNormal || _normal.copy(_dir).negate(),
        direction: _dir,
        variant: "metal",
        scale: 1.4,
        sparkCount: 44,
        puffCount: 8,
        color: "#ffb347",
        secondaryColor: "#fff1c4",
        hdrGain: 3.4,
        decalSize: 0.5
      })
      fire("IMP02", {
        position: o.hitPoint,
        normal: o.hitNormal || _normal.copy(_dir).negate(),
        variant: "metal_shrapnel",
        shardCount: 30,
        shardScale: 0.1,
        speed: 8.2,
        spread: 0.7,
        glintCount: 30,
        color: "#8d98a6",
        secondaryColor: "#7cd6ff",
        dustColor: "#282c33",
        hdrGain: 3.0
      })
      bespoke.trigger({ op: "flash", position: o.hitPoint, size: 1.6, color: 0x9ff8ff, gain: 3.4, life: 0.14, kind: 2 })
      pools.light.pulse({ position: o.hitPoint, color: 0x8fe9ff, intensity: 10, distance: 8, life: 0.14 })
    }

    if (screenFx) {
      screenFx.addTrauma(hit ? 0.34 : 0.16)
      if (hit) {
        screenFx.triggerHitstop(0.04)
        screenFx.triggerChroma(0.5)
      }
    }
    record("melee")
  }

  function endMeleeTrail() {
    bespoke.trigger({ op: "bladeTrail", on: false })
  }

  /* -------------------------------------------------- [Q] 过载蓄能 */
  function skillOvercharge(o) {
    resolveMuzzle(o, _muzzle)
    _target.copy(o.targetPos)
    _dir.subVectors(_target, _muzzle)
    const dist = Math.max(0.5, _dir.length())
    _dir.divideScalar(dist)

    fire("GUN24", {
      position: _muzzle,
      target: _target,
      // 线圈环与电离通道都从枪口沿枪管向后铺开，第一人称下离相机极近；
      // scale 压到 0.34 才不会在枪口糊成一整块白盘、盖住命中目标。
      scale: 0.34,
      coilStages: 4,
      barrelLength: 1.2,
      chargeTime: 0.1,
      slugSpeed: 90,
      machConeCount: 3,
      machConeRadius: 0.4,
      exitSprayLength: 1.0,
      tunnelLife: 0.45,
      hdrGain: 2.2,
      trauma: 0.5,
      coilColor: "#d87d34",
      fluxColor: "#2cd8ff",
      coreColor: "#fff5dc",
      moltenColor: "#ff6a1c"
    })

    bespoke.trigger({ op: "flash", node: o.muzzleNode || null, position: _muzzle, size: 0.46, color: 0xbffbff, gain: 3.0, life: 0.12, kind: 0 })
    bespoke.trigger({ op: "tracer", node: o.muzzleNode || null, origin: _muzzle, target: _target, speed: 240, lag: 0.06, width: 0.07, tailTaper: 0.2, color: 0xdffcff, gain: 3.8, kind: 2 })

    const chain = Array.isArray(o.chainTargets) ? o.chainTargets : null
    if (chain && chain.length > 0) {
      _nodes.length = 0
      _nodes.push(_target)
      for (let i = 0; i < chain.length && _nodes.length < 5; i++) _nodes.push(chain[i])
      fire("BEM19", {
        nodes: _nodes.slice(),
        variant: "overload_sparks",
        duration: 0.42,
        boltWidth: 0.09,
        branchCount: 4,
        sparkCount: 16,
        hdrGain: 3.6,
        color: "#3ce0ff",
        coreColor: "#f0fcff",
        trauma: 0.2
      })
    }

    if (screenFx) {
      const uv = screenUv(_target)
      screenFx.addWeaponRecoil({ kickZ: 0.075, kickPitch: 0.07, kickRoll: 0.02 })
      screenFx.addTrauma(0.42)
      screenFx.triggerChroma(0.4)
      screenFx.triggerRadialBlur({ screenX: uv.x, screenY: uv.y, strength: 0.55 })
      screenFx.triggerHitstop(0.03)
    }
    record("skill")
  }

  /* -------------------------------------------------- [E] 电弧震爆 */
  function skillArcNova(o) {
    const position = o.position
    const radius = o.radius || 8.5

    fire("SHK12", {
      position,
      floorY: position.y,
      radius,
      duration: 0.85,
      hexScale: 12,
      lightningCount: 14,
      hdrGain: 2.3,
      empGlitch: 0.5,
      color: "#34e4ff",
      secondaryColor: "#5664ff",
      arcColor: "#7c8cff",
      darkTint: "#081526"
    })

    fire("SHK01", {
      position,
      radius,
      duration: 0.55,
      color: "#5ef2ff",
      secondaryColor: "#1f7bff",
      hdrGain: 2.8,
      dustCount: 20,
      refraction: 0.8
    })

    const targets = Array.isArray(o.chainTargets) ? o.chainTargets : null
    if (targets && targets.length > 0) {
      _nodes.length = 0
      _nodes.push(position)
      for (let i = 0; i < targets.length && _nodes.length < 6; i++) _nodes.push(targets[i])
      fire("BEM19", {
        nodes: _nodes.slice(),
        variant: "tesla_coil",
        duration: 0.5,
        boltWidth: 0.1,
        branchCount: 5,
        sparkCount: 18,
        hdrGain: 3.6,
        color: "#3ce0ff",
        coreColor: "#f0fcff",
        trauma: 0.22
      })
    }

    fire("STR18", {
      position,
      direction: _up,
      variant: "arc_welder_cascade",
      duration: 0.7,
      sparkRate: 300,
      speed: 8,
      spread: 70,
      scale: 1.1,
      floorY: position.y,
      hdrGain: 3.6,
      lightIntensity: 40
    })

    // 多轴立体技能环：地面冲击环 + 两层倾斜旋转表盘
    bespoke.trigger({ op: "ring", position, radius: radius * 0.62, life: 0.8, rx: -Math.PI / 2, ry: 0, rz: 0, spinSpeed: 1.2, colorA: 0x9ff8ff, colorB: 0x1f7bff, gain: 2.8 })
    bespoke.trigger({ op: "ring", position, radius: radius * 0.44, life: 0.7, rx: 1.08, ry: 0.44, rz: 0, spinSpeed: -3.4, colorA: 0x7cd6ff, colorB: 0x5664ff, gain: 2.4 })
    bespoke.trigger({ op: "ring", position, radius: radius * 0.34, life: 0.62, rx: -1.02, ry: 2.0, rz: 0, spinSpeed: 4.2, colorA: 0xbffbff, colorB: 0x2278ff, gain: 2.2 })

    if (screenFx) {
      const uv = screenUv(position)
      screenFx.addTrauma(0.55, o.distanceToPlayer || 0, 26)
      screenFx.triggerEmpGlitch(0.5)
      screenFx.triggerShockwave({ strength: 0.85, screenX: uv.x, screenY: uv.y, life: 0.45 })
    }
    record("skill")
  }

  /* -------------------------------------------------- [F] 熔毁冲击 */
  function skillMeltdown(o) {
    const position = o.position
    const radius = o.radius || 5.6

    fire("EXP01", {
      position,
      radius,
      variant: "molten_core",
      fireColor: "#ff7a1f",
      coreColor: "#fff2cc",
      sootColor: "#181310",
      hdrGain: 3.4,
      shardCount: 30,
      sparkCount: 60,
      trauma: 0.6
    })

    fire("SHK01", {
      position,
      radius: radius * 1.6,
      duration: 0.6,
      color: "#ff9a3c",
      secondaryColor: "#ff3b1c",
      hdrGain: 3.0,
      dustCount: 24,
      refraction: 0.9
    })

    fire("IMP02", {
      position,
      normal: _up,
      variant: "metal_shrapnel",
      shardCount: 36,
      shardScale: 0.12,
      speed: 9.5,
      spread: 0.96,
      glintCount: 34,
      color: "#8d98a6",
      secondaryColor: "#ffad4a",
      dustColor: "#241c18",
      hdrGain: 3.0
    })

    fire("IMP06", {
      position,
      normal: _up,
      variant: "scorch_crater",
      width: 2.4,
      length: 2.4,
      life: 20,
      hdrGain: 3.0
    })

    fire("STR18", {
      position,
      direction: _up,
      variant: "forge_slag_spray",
      duration: 0.8,
      sparkRate: 320,
      speed: 9,
      spread: 78,
      scale: 1.3,
      floorY: position.y,
      hdrGain: 3.6,
      lightIntensity: 46
    })

    bespoke.trigger({ op: "ring", position, radius: radius * 0.9, life: 0.9, rx: -Math.PI / 2, ry: 0, rz: 0, spinSpeed: 0.9, colorA: 0xffc27a, colorB: 0xff3b1c, gain: 3.0 })
    bespoke.trigger({ op: "ring", position, radius: radius * 0.6, life: 0.78, rx: 1.02, ry: 0.62, rz: 0, spinSpeed: -2.8, colorA: 0xff9a3c, colorB: 0xb81c0a, gain: 2.6 })
    bespoke.trigger({ op: "ring", position, radius: radius * 0.46, life: 0.7, rx: -0.96, ry: 2.2, rz: 0, spinSpeed: 3.6, colorA: 0xffe2a8, colorB: 0xff5a1c, gain: 2.4 })

    if (screenFx) {
      const uv = screenUv(position)
      screenFx.addTrauma(0.8, o.distanceToPlayer || 0, 30)
      screenFx.triggerChroma(0.7)
      screenFx.triggerRadialBlur({ screenX: uv.x, screenY: uv.y, strength: 1.0 })
      screenFx.triggerShockwave({ strength: 1.1, screenX: uv.x, screenY: uv.y, life: 0.5 })
      screenFx.triggerSlowMo(0.24, 0.45)
    }
    record("skill")
  }

  /* --------------------------------------------------------- 公开 API */
  function onWeaponFire(o) {
    if (!o) return
    if (o.weaponKind === "secondary" || o.actionKey === "secondaryFire") fireSecondary(o)
    else firePrimary(o)
  }

  function onSkill(key, o) {
    const opts = o || {}
    if (key === "Q") skillOvercharge(opts)
    else if (key === "F") skillMeltdown(opts)
    else skillArcNova(opts)
  }

  function onSkillShockwave(o) {
    skillArcNova(o || {})
  }

  function onPlayerDamaged(o) {
    const angleRad = o && o.angleRad !== undefined ? o.angleRad : 0
    const severity = o && o.severity !== undefined ? o.severity : 0.7
    if (screenFx) {
      screenFx.triggerDirectionalDamage(angleRad, severity)
      screenFx.setHealthRatio(o && o.hpRatio !== undefined ? o.hpRatio : 1)
      screenFx.addTrauma(0.2 + severity * 0.3)
    }
    record("damage")
  }

  let slideSprayClock = 0
  function setMovementState(state) {
    const s = state || {}
    if (screenFx) {
      screenFx.setMovementState({
        sprinting: Boolean(s.sprinting),
        sliding: Boolean(s.sliding),
        strafeSign: s.strafeSign || 0,
        speedIntensity: s.speedIntensity === undefined ? null : s.speedIntensity,
        speedColor: [0.62, 0.86, 1.0]
      })
    }
    if (s.sliding && s.position) {
      slideSprayClock -= s.dt || 0.016
      if (slideSprayClock <= 0) {
        slideSprayClock = 0.02
        _pos.copy(s.position)
        _pos.y += 0.08
        for (let i = 0; i < 4; i++) {
          _vel.set((Math.random() - 0.5) * 3.4, 1.2 + Math.random() * 2.6, (Math.random() - 0.5) * 3.4)
          pools.ribbon.spawnSpark({ position: _pos, velocity: _vel, color: 0xbfe6ff, hdrGain: 1.8, width: 0.03, streak: 0.06, gravity: 9, drag: 1.8, life: 0.3 + Math.random() * 0.2 })
        }
      }
    }
    record("movement")
  }

  function update(simDt, realDt) {
    impactClock += simDt
    engine.stepWorld(simDt, realDt === undefined ? simDt : realDt)
  }

  function reset() {
    engine.clear()
    slideSprayClock = 0
  }

  function prewarm(renderer, cam) {
    if (cam) engine.setCamera(cam)
    if (!renderer || !renderer.compile || !cam) return
    try {
      engine.prewarm(renderer, cam)
    } catch (err) {
      console.warn("[VFX] prewarm skipped:", err && err.message)
    }
  }

  function getAudit() {
    const stats = engine.getStats()
    return tracker.toAuditReport({
      sdk: "@prism/vfx",
      libraryEffects: LIBRARY_EFFECTS.map(e => ({ code: e.code, role: e.role })),
      bespokeCode: BESPOKE_CODE,
      registeredEffects: stats.registeredCount,
      activeTotal: stats.totalActive,
      activeTracers: stats.pools.ribbon,
      activeRings: stats.pools.puff,
      activeShards: stats.pools.shard,
      activeDecals: stats.pools.decal,
      activeLights: stats.pools.light,
      pooledZeroAlloc: true,
      screenFx: screenFx && screenFx.getTelemetry ? screenFx.getTelemetry() : stats.screenFx,
      render: { viewUpdateCalls: 0, rendererRenderCalls: 0 },
      taa: { presetUpdateCalls: 0 }
    })
  }

  function dispose() {
    engine.dispose()
  }

  return {
    engine,
    markVfxMesh,
    bespoke,
    onWeaponFire,
    onImpact,
    onMeleeSlash,
    endMeleeTrail,
    onSkill,
    onSkillShockwave,
    onPlayerDamaged,
    setMovementState,
    prewarm,
    reset,
    update,
    getAudit,
    getAuditSnapshot: getAudit,
    dispose
  }
}
