/**
 * S05B · 工业电焊 / 角磨砂轮 密集火星喷瀑（vfx.str.welding_spark_waterfall）
 *
 * 纯 Three.js + 原生 GLSL（WebGL2，Three 自动升级）零 SDK 实现：
 * - 共享底座复用：markVfxMesh / GLSL_NOISE / VFX_PALETTE / makeSeededRandom
 * - 单 DrawCall 视角自适应高斯柔光条带池（火星 / 金属碎星 / 冷蓝微电弧共用一批）
 * - 绝不出现硬边方块 + 纯色塑料棍火花（全部走相机法向柔光条带）
 * - 零灯光（本模块只出网格与粒子，实时光照由父模块点光池负责）
 * - 零屏幕特效（不接入任何屏幕特效模块）
 * - update(dt) 热路径零堆分配；禁止使用全局随机源（全部走确定性伪随机）
 *
 * 世界反馈通道（4 个网格 / 最多 4 DrawCall）：
 *   1. weld_arc_core      焊点白热核心闪光（线性 HDR > 2）+ 冷蓝电晕 + 6 射线星芒 + 熔池弯月
 *   2. weld_spark_ribbons 三段色温抛物线火星瀑布（白热 → 金黄 #FFC400 → 暗红）
 *   3. weld_floor_flash   地面二次溅射冲击微闪环（贴地 +18 mm，杜绝 Z-fighting）
 *   4. weld_ozone_fume    冷灰臭氧焊烟（NormalBlending 暗部反差锚点）
 */

import * as THREE from 'three'
import {
  markVfxMesh,
  GLSL_NOISE,
  VFX_PALETTE,
  makeSeededRandom,
  createInstancedQuad
} from './vfx_common.js'

const RIBBON_CAPACITY = 1536
const FLASH_CAPACITY = 96
const FUME_CAPACITY = 96
const EMITTER_CAPACITY = 4
const TRANSIENT_CAPACITY = 64
const MAX_IMPACTS = 64

const RIBBON_STRIDE = 16 // tail(3) head(3) color(3) shape(4) extra(3)
const ARC_STRIDE = 14 // pos(4) state(4) coreCol(3) arcCol(3)
const FLASH_STRIDE = 11 // pos(4) state(4) color(3)
const FUME_STRIDE = 14 // pos(3) color(3) params(4) style(4)

const TAU = Math.PI * 2
const TEARDOWN_BUDGET = 2.4 // 停止触发后必须在此秒数内全部归零

/* ------------------------------------------------------------------ *
 * GLSL：相机法向柔光条带（火星 / 碎星 / 微电弧三合一）
 * ------------------------------------------------------------------ */

const SPARK_RIBBON_VERT = /* glsl */ `
attribute vec3 aTail;
attribute vec3 aHead;
attribute vec3 aColor;
attribute vec4 aShape; // width, tailTaper, kind, tier
attribute vec3 aExtra; // lifeFrac, hdrGain, seed

varying vec2 vUv;
varying vec3 vColor;
varying vec4 vShape;
varying vec3 vExtra;

void main() {
  vUv = uv;
  vColor = aColor;
  vShape = aShape;
  vExtra = aExtra;

  vec3 va = (viewMatrix * vec4(aTail, 1.0)).xyz;
  vec3 vb = (viewMatrix * vec4(aHead, 1.0)).xyz;
  vec3 seg = vb - va;
  if (length(seg) < 1e-5) {
    vb = va + vec3(0.0, 0.004, 0.0);
    seg = vb - va;
  }
  vec3 mid = (va + vb) * 0.5;
  vec3 ortho = cross(mid, seg);
  vec3 side = length(ortho) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(ortho);

  float width = aShape.x * mix(aShape.y, 1.0, vUv.x);
  vec3 posView = mix(va, vb, vUv.x) + side * ((vUv.y - 0.5) * width);
  gl_Position = projectionMatrix * vec4(posView, 1.0);
}
`

const SPARK_RIBBON_FRAG = /* glsl */ `
uniform float uTime;

varying vec2 vUv;
varying vec3 vColor;
varying vec4 vShape;
varying vec3 vExtra;

${GLSL_NOISE}

const vec3 C_WHITE = vec3(1.0, 0.965, 0.90);
const vec3 C_GOLD = vec3(1.0, 0.769, 0.0);
const vec3 C_EMBER = vec3(0.38, 0.062, 0.022);
const vec3 C_ARC = vec3(0.31, 0.847, 1.0);

void main() {
  float along = vUv.x;
  float across = (vUv.y - 0.5) * 2.0;
  float lifeFrac = clamp(vExtra.x, 0.0, 1.0);
  float kind = vShape.z;
  float tier = vShape.w;
  float hdrGain = vExtra.y;
  float seed = vExtra.z;
  float heat = 1.0 - lifeFrac;

  float alpha = 0.0;
  vec3 col = vColor;

  if (kind < 0.5) {
    // 三段色温冷却：白热 → 金黄 → 暗红（沿拖尾再分一次梯度，绝非整条同时淡出）
    vec3 hot = mix(vColor, C_WHITE, 0.55 * pow(max(heat, 0.0), 2.4));
    vec3 mid = (tier > 2.5) ? C_ARC : mix(vColor, C_GOLD, 0.78);
    vec3 body = mix(hot, mid, smoothstep(0.05, 0.34, lifeFrac));
    vec3 cold = (tier > 2.5)
      ? mix(body, C_ARC * 0.28, smoothstep(0.34, 0.90, lifeFrac))
      : mix(body, C_EMBER, smoothstep(0.34, 0.92, lifeFrac));
    vec3 tailCol = cold * 0.30;
    vec3 headCol = mix(cold, C_WHITE, 0.38 * heat);
    col = mix(tailCol, headCol, smoothstep(0.0, 0.88, along));

    float core = exp(-across * across * 30.0);
    float halo = 0.20 * exp(-across * across * 4.2);
    float alongFade = smoothstep(0.0, 0.26, along);
    float lifeDim = smoothstep(1.0, 0.90, lifeFrac);
    alpha = clamp((core + halo * 0.55) * alongFade * lifeDim, 0.0, 1.0);
  } else if (kind < 1.5) {
    // 高速自旋多面体金属反光碎星
    float ang = uTime * (9.0 + 26.0 * seed) + seed * 6.2831853;
    float glint = 0.42 + 0.58 * abs(sin(ang));
    float diamond = max(abs(along - 0.5) * 2.0, abs(across));
    float body = smoothstep(1.0, 0.32, diamond);
    float spec = pow(max(0.0, 1.0 - diamond), 4.0) * glint;
    vec3 hot = mix(vColor, C_WHITE, 0.5 * pow(max(heat, 0.0), 2.0));
    col = mix(hot * 0.38, hot, smoothstep(0.0, 0.62, along)) * (0.85 + glint * 0.85) + vec3(spec * 0.55);
    alpha = clamp((body * 0.55 + spec * 0.85) * (1.0 - smoothstep(0.86, 1.0, lifeFrac)), 0.0, 1.0);
  } else {
    // 冷蓝焊弧微电弧：4 阶 FBM 湍流折线段
    float n = fbm2(vec2(along * 8.0 - uTime * 18.0 + seed * 5.0, across * 2.5));
    float core = exp(-across * across * 22.0);
    float sheath = 0.32 * exp(-across * across * 3.5) * (0.60 + 0.75 * n);
    float caps = smoothstep(0.0, 0.07, along) * smoothstep(1.0, 0.93, along);
    alpha = clamp((core + sheath) * caps * (1.0 - smoothstep(0.70, 1.0, lifeFrac)), 0.0, 1.0);
    col = mix(C_ARC, vec3(1.0), core * 0.65) * (0.70 + 0.60 * n);
  }

  col *= hdrGain;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`

/* ------------------------------------------------------------------ *
 * GLSL：焊点白热核心闪光（针尖高斯 + FBM 电离电晕 + 6 射线星芒 + 熔池弯月）
 * ------------------------------------------------------------------ */

const ARC_CORE_VERT = /* glsl */ `
attribute vec4 aPos; // xyz, radius
attribute vec4 aState; // sputter, hdrGain, seed, age
attribute vec3 aCoreCol; // 白热核心色
attribute vec3 aArcCol; // 冷蓝焊弧色

varying vec2 vUv;
varying vec4 vState;
varying vec3 vCoreCol;
varying vec3 vArcCol;

void main() {
  vUv = uv;
  vState = aState;
  vCoreCol = aCoreCol;
  vArcCol = aArcCol;
  vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
  mv.xy += (uv * 2.0 - 1.0) * aPos.w;
  gl_Position = projectionMatrix * mv;
}
`

const ARC_CORE_FRAG = /* glsl */ `
uniform float uTime;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vCoreCol;
varying vec3 vArcCol;

${GLSL_NOISE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float sputter = vState.x;
  float gain = vState.y;
  float seed = vState.z;
  float age = vState.w;

  float pinpoint = exp(-r * r * 72.0);
  float innerGlow = exp(-r * r * 14.0);
  float outerHalo = exp(-r * r * 4.6) * 0.34;

  float ang = atan(p.y, p.x + 1e-5);
  float plasma = fbm2(vec2(ang * 3.0 + seed * 19.0, r * 6.5 - age * 26.0));
  float corona = smoothstep(0.55, 0.04, r) * (0.45 + 0.85 * plasma) * 0.55;

  float horiz = exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 3.4);
  float vert = exp(-abs(p.x) * 32.0) * exp(-abs(p.y) * 5.2) * 0.65;
  vec2 d1 = mat2(0.5, -0.866, 0.866, 0.5) * p;
  vec2 d2 = mat2(0.5, 0.866, -0.866, 0.5) * p;
  float diag = (exp(-abs(d1.y) * 34.0) * exp(-abs(d1.x) * 5.8)
    + exp(-abs(d2.y) * 34.0) * exp(-abs(d2.x) * 5.8)) * 0.45;
  float flare = (horiz + vert + diag) * (0.55 + 0.45 * sputter);

  vec2 mp = p - vec2(0.0, -0.10);
  float molten = exp(-dot(mp, mp) * 18.0) * 0.55;

  float intensity = (pinpoint * 1.5 + innerGlow * 0.75 + outerHalo + corona + flare) * sputter;
  vec3 hot = mix(vCoreCol, vec3(1.0), clamp(pinpoint * 1.2, 0.0, 1.0));
  vec3 haloCol = mix(vArcCol, hot, clamp(pinpoint * 1.1 + molten * 0.55, 0.0, 1.0));
  vec3 col = haloCol * intensity * gain + vCoreCol * molten * (0.80 + 0.45 * sputter) * gain * 0.62;
  float alpha = clamp((pinpoint + innerGlow * 0.8 + outerHalo + flare * 0.85 + molten * 0.55)
    * (0.32 + 0.68 * sputter), 0.0, 1.0);
  alpha *= 1.0 - smoothstep(0.76, 1.0, r);

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`

/* ------------------------------------------------------------------ *
 * GLSL：地面二次溅射冲击微闪环（水平贴地 +18 mm，无 Z-fighting / 无地面裁切）
 * ------------------------------------------------------------------ */

const FLOOR_FLASH_VERT = /* glsl */ `
attribute vec4 aPos; // xyz, radius
attribute vec4 aState; // frac, gain, seed, 0
attribute vec3 aColor;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vColor;

void main() {
  vUv = uv;
  vState = aState;
  vColor = aColor;
  vec3 world = aPos.xyz + vec3(position.x * 2.0 * aPos.w, 0.018, position.y * 2.0 * aPos.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`

const FLOOR_FLASH_FRAG = /* glsl */ `
uniform float uTime;

varying vec2 vUv;
varying vec4 vState;
varying vec3 vColor;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float t = vState.x;
  float fade = (1.0 - t) * (1.0 - t);
  float core = exp(-r * r * 14.0);
  float dr = (r - (0.22 + t * 0.65)) / 0.14;
  float ring = exp(-dr * dr) * 0.55;
  float alpha = (core + ring) * fade * (1.0 - smoothstep(0.75, 1.0, r));
  vec3 col = mix(vColor, vec3(1.0, 0.96, 0.84), core * 0.65) * vState.y * 0.72;

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * alpha, alpha);
}
`

/* ------------------------------------------------------------------ *
 * GLSL：冷灰臭氧焊烟（NormalBlending，暗部反差锚点）
 * ------------------------------------------------------------------ */

const OZONE_FUME_VERT = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aColor;
attribute vec4 aParams; // size, rot, ageFrac, opacity
attribute vec4 aStyle; // seed, turb, 0, 0

varying vec2 vUv;
varying vec3 vColor;
varying vec4 vParams;
varying vec4 vStyle;

void main() {
  vUv = uv;
  vColor = aColor;
  vParams = aParams;
  vStyle = aStyle;

  float size = aParams.x;
  float rot = aParams.y;
  float c = cos(rot);
  float s = sin(rot);
  vec2 rotated = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * size;
  vec3 viewCenter = (viewMatrix * vec4(aPos, 1.0)).xyz;
  vec3 posView = viewCenter + vec3(rotated.x, rotated.y, 0.0);
  gl_Position = projectionMatrix * vec4(posView, 1.0);
}
`

const OZONE_FUME_FRAG = /* glsl */ `
uniform float uTime;

varying vec2 vUv;
varying vec3 vColor;
varying vec4 vParams;
varying vec4 vStyle;

${GLSL_NOISE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float age = vParams.z;
  float opacity = vParams.w;
  float seed = vStyle.x;
  float turb = vStyle.y;

  vec2 warpUv = p * 1.9 + vec2(seed * 7.3, -age * 1.8 - seed * 3.1);
  float n1 = fbm2(warpUv);
  float n2 = fbm2(warpUv * 1.7 + vec2(n1 * 1.35, -n1 * 1.1));

  float radial = pow(max(0.0, 1.0 - r), 1.65);
  float wisp = mix(1.0, 0.45 + 0.95 * n2, turb);
  float fadeIn = smoothstep(0.0, 0.12, age);
  float fadeOut = 1.0 - smoothstep(0.42, 1.0, age);
  float alpha = radial * wisp * fadeIn * fadeOut * opacity;
  vec3 col = vColor * (0.78 + 0.35 * n1);

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`

/* ------------------------------------------------------------------ *
 * 工具
 * ------------------------------------------------------------------ */

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v)
}

// 每个缓冲各自复用一个区间对象：避免 three 的 addUpdateRange 每帧 new 一个 {start,count}，
// 且互不串扰（共享同一个对象会导致其它缓冲的上传长度被写坏）。
const RIBBON_RANGE = { start: 0, count: 0 }
const ARC_RANGE = { start: 0, count: 0 }
const FLASH_RANGE = { start: 0, count: 0 }
const FUME_RANGE = { start: 0, count: 0 }

function uploadRange(buffer, range, count, stride) {
  const n = count * stride
  if (n <= 0) return
  const ranges = buffer.updateRanges
  if (Array.isArray(ranges)) {
    ranges.length = 0
    range.start = 0
    range.count = n
    ranges.push(range)
  } else if (typeof buffer.clearUpdateRanges === 'function' && typeof buffer.addUpdateRange === 'function') {
    buffer.clearUpdateRanges()
    buffer.addUpdateRange(0, n)
  }
  buffer.needsUpdate = true
}

/* ------------------------------------------------------------------ *
 * 主模块
 * ------------------------------------------------------------------ */

export function createWeldSparkWaterfall({ scene, camera = null, seed = 5 } = {}) {
  const rand = makeSeededRandom(seed)
  const group = new THREE.Group()
  group.name = 'vfx_weld_spark_waterfall'
  markVfxMesh(group)
  scene?.add?.(group)

  const _col = new THREE.Color()
  const _fumeBase = new THREE.Color(VFX_PALETTE.smokeDark)
  const _fumeMix = new THREE.Color(VFX_PALETTE.chromeSteel)
  _fumeBase.lerp(_fumeMix, 0.42)
  const FUME_R = _fumeBase.r
  const FUME_G = _fumeBase.g
  const FUME_B = _fumeBase.b

  const arcR = new THREE.Color(VFX_PALETTE.arcBlue)

  /* ---------------- 1. 火星条带池（单 DrawCall） ---------------- */
  const ribbonGeo = createInstancedQuad()
  const ribbonData = new Float32Array(RIBBON_CAPACITY * RIBBON_STRIDE)
  const ribbonBuf = new THREE.InstancedInterleavedBuffer(ribbonData, RIBBON_STRIDE, 1)
  ribbonBuf.setUsage(THREE.DynamicDrawUsage)
  ribbonGeo.setAttribute('aTail', new THREE.InterleavedBufferAttribute(ribbonBuf, 3, 0))
  ribbonGeo.setAttribute('aHead', new THREE.InterleavedBufferAttribute(ribbonBuf, 3, 3))
  ribbonGeo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(ribbonBuf, 3, 6))
  ribbonGeo.setAttribute('aShape', new THREE.InterleavedBufferAttribute(ribbonBuf, 4, 9))
  ribbonGeo.setAttribute('aExtra', new THREE.InterleavedBufferAttribute(ribbonBuf, 3, 13))
  ribbonGeo.instanceCount = 0

  const ribbonMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: SPARK_RIBBON_VERT,
    fragmentShader: SPARK_RIBBON_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  })

  const ribbonMesh = markVfxMesh(new THREE.Mesh(ribbonGeo, ribbonMat))
  ribbonMesh.name = 'weld_spark_ribbons'
  ribbonMesh.renderOrder = 12
  ribbonMesh.visible = false
  group.add(ribbonMesh)

  /* ---------------- 2. 焊点白热核心（单 DrawCall） ---------------- */
  const arcGeo = createInstancedQuad()
  const arcData = new Float32Array(EMITTER_CAPACITY * ARC_STRIDE)
  const arcBuf = new THREE.InstancedInterleavedBuffer(arcData, ARC_STRIDE, 1)
  arcBuf.setUsage(THREE.DynamicDrawUsage)
  arcGeo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(arcBuf, 4, 0))
  arcGeo.setAttribute('aState', new THREE.InterleavedBufferAttribute(arcBuf, 4, 4))
  arcGeo.setAttribute('aCoreCol', new THREE.InterleavedBufferAttribute(arcBuf, 3, 8))
  arcGeo.setAttribute('aArcCol', new THREE.InterleavedBufferAttribute(arcBuf, 3, 11))
  arcGeo.instanceCount = 0

  const arcMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: ARC_CORE_VERT,
    fragmentShader: ARC_CORE_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  })

  const arcMesh = markVfxMesh(new THREE.Mesh(arcGeo, arcMat))
  arcMesh.name = 'weld_arc_core'
  arcMesh.renderOrder = 14
  arcMesh.visible = false
  group.add(arcMesh)

  /* ---------------- 3. 地面冲击微闪环（单 DrawCall） ---------------- */
  const flashGeo = createInstancedQuad()
  const flashData = new Float32Array(FLASH_CAPACITY * FLASH_STRIDE)
  const flashBuf = new THREE.InstancedInterleavedBuffer(flashData, FLASH_STRIDE, 1)
  flashBuf.setUsage(THREE.DynamicDrawUsage)
  flashGeo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(flashBuf, 4, 0))
  flashGeo.setAttribute('aState', new THREE.InterleavedBufferAttribute(flashBuf, 4, 4))
  flashGeo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(flashBuf, 3, 8))
  flashGeo.instanceCount = 0

  const flashMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: FLOOR_FLASH_VERT,
    fragmentShader: FLOOR_FLASH_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  })

  const flashMesh = markVfxMesh(new THREE.Mesh(flashGeo, flashMat))
  flashMesh.name = 'weld_floor_flash'
  flashMesh.renderOrder = 11
  flashMesh.visible = false
  group.add(flashMesh)

  /* ---------------- 4. 臭氧焊烟（单 DrawCall） ---------------- */
  const fumeGeo = createInstancedQuad()
  const fumeData = new Float32Array(FUME_CAPACITY * FUME_STRIDE)
  const fumeBuf = new THREE.InstancedInterleavedBuffer(fumeData, FUME_STRIDE, 1)
  fumeBuf.setUsage(THREE.DynamicDrawUsage)
  fumeGeo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(fumeBuf, 3, 0))
  fumeGeo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(fumeBuf, 3, 3))
  fumeGeo.setAttribute('aParams', new THREE.InterleavedBufferAttribute(fumeBuf, 4, 6))
  fumeGeo.setAttribute('aStyle', new THREE.InterleavedBufferAttribute(fumeBuf, 4, 10))
  fumeGeo.instanceCount = 0

  const fumeMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: OZONE_FUME_VERT,
    fragmentShader: OZONE_FUME_FRAG,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  })

  const fumeMesh = markVfxMesh(new THREE.Mesh(fumeGeo, fumeMat))
  fumeMesh.name = 'weld_ozone_fume'
  fumeMesh.renderOrder = 10
  fumeMesh.visible = false
  group.add(fumeMesh)

  /* ---------------- 火花粒子池（零分配） ---------------- */
  const particles = new Array(RIBBON_CAPACITY)
  const freeStack = new Int32Array(RIBBON_CAPACITY)
  const activeIdx = new Int32Array(RIBBON_CAPACITY)
  let freeTop = RIBBON_CAPACITY
  let activeCount = 0
  let birthCounter = 0

  for (let i = 0; i < RIBBON_CAPACITY; i++) {
    particles[i] = {
      index: i,
      active: false,
      birth: 0,
      x: 0, y: 0, z: 0,
      px: 0, py: 0, pz: 0,
      vx: 0, vy: 0, vz: 0,
      r: 1, g: 1, b: 1,
      sr: 1, sg: 0.77, sb: 0,
      ar: 0.31, ag: 0.85, ab: 1,
      width: 0.02,
      tailTaper: 0.08,
      kind: 0,
      tier: 1,
      streak: 0.05,
      gravity: 12.5,
      drag: 0.9,
      bounce: 0.56,
      floorY: 0.014,
      age: 0,
      life: 0.6,
      maxLife: 0.9,
      tailLife: 0.3,
      isMaster: false,
      seed: 0,
      gain: 3.0,
      bounces: 0
    }
    freeStack[i] = RIBBON_CAPACITY - 1 - i
    activeIdx[i] = -1
  }

  /* 瞬态微电弧（每帧写入，帧末并入同一条带批次） */
  const transientData = new Float32Array(TRANSIENT_CAPACITY * RIBBON_STRIDE)
  let transientCount = 0

  /* 地面冲击事件缓冲（粒子循环内只记录，循环外统一结算，避免重入） */
  const impactEvents = new Float32Array(MAX_IMPACTS * 12)
  let impactCount = 0

  /* 闪环池 */
  const flashes = new Array(FLASH_CAPACITY)
  for (let i = 0; i < FLASH_CAPACITY; i++) {
    flashes[i] = {
      active: false, x: 0, y: 0, z: 0,
      rad: 0.12, age: 0, life: 0.14, seed: 0,
      r: 1, g: 0.77, b: 0, gain: 3
    }
  }
  let flashCursor = 0

  /* 焊烟池 */
  const fumes = new Array(FUME_CAPACITY)
  for (let i = 0; i < FUME_CAPACITY; i++) {
    fumes[i] = {
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0, life: 0.8, size0: 0.2,
      rot: 0, rotSpeed: 0, seed: 0, turb: 0.85, opacity: 0.24
    }
  }
  let fumeCursor = 0

  /* 焊点发射器槽 */
  const emitters = new Array(EMITTER_CAPACITY)
  for (let i = 0; i < EMITTER_CAPACITY; i++) {
    emitters[i] = {
      active: false,
      serial: 0,
      age: 0,
      duration: 0.6,
      intensity: 1,
      ox: 0, oy: 1.2, oz: 0,
      dx: 0, dy: 1, dz: 0,
      sx: 1, sy: 0, sz: 0,
      lx: 0, ly: 1, lz: 0,
      spreadRad: 0.56,
      fanFlatness: 0.15,
      speed: 6.2,
      sparkRate: 250,
      bounce: 0.58,
      sputterRate: 0.8,
      hdrGain: 3.6,
      arcSize: 0.56,
      floorY: 0,
      seed: 0,
      lifeMax: 0.9,
      tailLife: 0.3,
      coreR: 1, coreG: 0.95, coreB: 0.77,
      sparkR: 1, sparkG: 0.77, sparkB: 0,
      arcColR: arcR.r, arcColG: arcR.g, arcColB: arcR.b,
      sparkDebt: 0,
      fumeDebt: 0,
      arcDebt: 0
    }
  }
  let serial = 0
  let elapsed = 0

  /* ---------------- 内部工具 ---------------- */

  function allocParticle() {
    if (freeTop > 0) {
      const idx = freeStack[--freeTop]
      const p = particles[idx]
      p.active = true
      p.birth = ++birthCounter
      activeIdx[activeCount++] = idx
      return p
    }
    // 池满：回收最旧槽位（原地复用，仍在活跃表中）
    let best = 0
    let bestBirth = Infinity
    for (let i = 0; i < activeCount; i++) {
      const p = particles[activeIdx[i]]
      if (p.birth < bestBirth) {
        bestBirth = p.birth
        best = i
      }
    }
    const p = particles[activeIdx[best]]
    p.active = true
    p.birth = ++birthCounter
    return p
  }

  function killParticleAt(listIndex) {
    const p = particles[activeIdx[listIndex]]
    p.active = false
    const last = activeCount - 1
    activeIdx[listIndex] = activeIdx[last]
    activeIdx[last] = -1
    activeCount = last
    if (freeTop < RIBBON_CAPACITY) freeStack[freeTop++] = p.index
  }

  function pickEmitter() {
    let e = null
    for (let i = 0; i < EMITTER_CAPACITY; i++) {
      if (!emitters[i].active) {
        e = emitters[i]
        break
      }
      if (!e || emitters[i].serial < e.serial) e = emitters[i]
    }
    return e
  }

  function computeSputter(e, t) {
    const env = Math.min(1, t / 0.03) * (t < e.duration ? 1 : Math.max(0, 1 - (t - e.duration) / 0.08))
    if (env <= 0.001) return 0
    const burst = 0.5 + 0.5 * Math.sin(t * 21.0 + e.seed * 14.0) * Math.cos(t * 47.0 + e.seed * 9.0)
    const buzz = 0.5 + 0.5 * Math.sin(t * 143.0 + Math.sin(t * 37.0) * 3.2)
    const raw = 0.28 + 0.72 * (burst * 0.55 + buzz * 0.45)
    return env * (1 - e.sputterRate * 0.72 + e.sputterRate * 0.72 * raw)
  }

  function sampleLaunch(e, out) {
    const a = rand() * TAU
    const cone = Math.sqrt(rand()) * e.spreadRad
    const lateral = Math.cos(a) * (1 - e.fanFlatness * 0.86)
    const vertical = Math.sin(a)
    let sx = e.sx * lateral + e.lx * vertical
    let sy = e.sy * lateral + e.ly * vertical
    let sz = e.sz * lateral + e.lz * vertical
    const sLen = Math.sqrt(sx * sx + sy * sy + sz * sz)
    const k = sLen > 1e-5 ? Math.sin(cone) / sLen : 0
    const cs = Math.cos(cone)
    let dx = e.dx * cs + sx * k
    let dy = e.dy * cs + sy * k
    let dz = e.dz * cs + sz * k
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1
    dx /= dl; dy /= dl; dz /= dl
    const spd = e.speed * (0.48 + rand() * 0.78)
    out.vx = dx * spd
    out.vy = dy * spd + (rand() - 0.35) * e.speed * 0.22
    out.vz = dz * spd
  }

  function emitSpark(e) {
    const p = allocParticle()
    p.x = e.ox + (rand() - 0.5) * 0.05
    p.y = e.oy + (rand() - 0.5) * 0.05
    p.z = e.oz + (rand() - 0.5) * 0.05
    sampleLaunch(e, p)

    const tierRoll = rand()
    let gain
    if (tierRoll < 0.18) {
      p.tier = 0
      gain = e.hdrGain * 1.28
      p.width = 0.015 + rand() * 0.014
      p.r = e.coreR; p.g = e.coreG; p.b = e.coreB
    } else if (tierRoll < 0.74) {
      p.tier = 1
      gain = e.hdrGain
      p.width = 0.018 + rand() * 0.018
      p.r = e.sparkR; p.g = e.sparkG; p.b = e.sparkB
    } else if (tierRoll < 0.97) {
      p.tier = 2
      gain = e.hdrGain * 0.82
      p.width = 0.022 + rand() * 0.022
      p.r = e.sparkR * 0.78 + 0.22
      p.g = e.sparkG * 0.52
      p.b = e.sparkB * 0.36 + 0.12
    } else {
      // 少量冷蓝焊弧火星（焊弧环境光感）
      p.tier = 3
      gain = e.hdrGain * 1.05
      p.width = 0.014 + rand() * 0.012
      p.r = e.arcColR; p.g = e.arcColG; p.b = e.arcColB
    }

    p.gain = gain * (0.92 + rand() * 0.22)
    p.kind = 0
    p.tailTaper = 0.08
    p.streak = 0.036 + rand() * 0.044
    p.gravity = 11.5 + rand() * 3.4
    p.drag = 0.65 + rand() * 0.65
    p.bounce = e.bounce * (0.75 + rand() * 0.4)
    p.floorY = e.floorY + 0.014
    p.age = 0
    p.maxLife = e.lifeMax
    p.life = e.lifeMax * (0.55 + rand() * 0.45)
    p.tailLife = e.tailLife
    // 追踪主火星：只有它触地时才产生二次溅射（杜绝溅射递归爆炸）
    p.isMaster = rand() < 0.15
    p.seed = rand()
    p.bounces = 0
    p.sr = e.sparkR; p.sg = e.sparkG; p.sb = e.sparkB
    p.ar = e.arcColR; p.ag = e.arcColG; p.ab = e.arcColB
  }

  function emitMicroArc(e) {
    if (transientCount + 3 > TRANSIENT_CAPACITY) return
    const reach = 0.26 + rand() * 0.5
    const elev = (rand() - 0.5) * 1.6
    let ax = Math.cos(rand() * TAU)
    let ay = elev
    let az = Math.sin(rand() * TAU)
    const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1
    ax /= al; ay /= al; az /= al
    const seed = rand()
    const gain = e.hdrGain * 1.1
    let px = e.ox
    let py = e.oy
    let pz = e.oz
    for (let k = 1; k <= 3; k++) {
      const frac = k / 3
      let hx = e.ox + ax * reach * frac
      let hy = e.oy + ay * reach * frac
      let hz = e.oz + az * reach * frac
      hx += (rand() - 0.5) * reach * 0.34
      hy += (rand() - 0.5) * reach * 0.34
      hz += (rand() - 0.5) * reach * 0.34
      const o = transientCount * RIBBON_STRIDE
      transientData[o] = px; transientData[o + 1] = py; transientData[o + 2] = pz
      transientData[o + 3] = hx; transientData[o + 4] = hy; transientData[o + 5] = hz
      transientData[o + 6] = e.arcColR; transientData[o + 7] = e.arcColG; transientData[o + 8] = e.arcColB
      transientData[o + 9] = (0.016 + (1 - frac) * 0.022); transientData[o + 10] = 0.55
      transientData[o + 11] = 2; transientData[o + 12] = 3
      transientData[o + 13] = 0.12; transientData[o + 14] = gain; transientData[o + 15] = seed
      transientCount++
      px = hx; py = hy; pz = hz
    }
  }

  function emitFume(e) {
    let slot = null
    for (let i = 0; i < FUME_CAPACITY; i++) {
      const idx = (fumeCursor + i) % FUME_CAPACITY
      if (!fumes[idx].active) {
        slot = fumes[idx]
        fumeCursor = (idx + 1) % FUME_CAPACITY
        break
      }
    }
    if (!slot) {
      slot = fumes[fumeCursor]
      fumeCursor = (fumeCursor + 1) % FUME_CAPACITY
    }
    slot.active = true
    slot.x = e.ox + (rand() - 0.5) * 0.18
    slot.y = e.oy + 0.06
    slot.z = e.oz + (rand() - 0.5) * 0.18
    slot.vx = (rand() - 0.5) * 0.45
    slot.vy = 0.75 + rand() * 0.85
    slot.vz = (rand() - 0.5) * 0.45
    slot.age = 0
    slot.life = e.tailLife * (0.6 + rand() * 0.4)
    slot.size0 = 0.18 + rand() * 0.18
    slot.rot = rand() * TAU
    slot.rotSpeed = (rand() - 0.5) * 1.4
    slot.seed = rand()
    slot.turb = 0.85
    slot.opacity = 0.22
  }

  function spawnFlash(x, y, z, rad, life, r, g, b, gain, seed) {
    let slot = null
    for (let i = 0; i < FLASH_CAPACITY; i++) {
      const idx = (flashCursor + i) % FLASH_CAPACITY
      if (!flashes[idx].active) {
        slot = flashes[idx]
        flashCursor = (idx + 1) % FLASH_CAPACITY
        break
      }
    }
    if (!slot) {
      slot = flashes[flashCursor]
      flashCursor = (flashCursor + 1) % FLASH_CAPACITY
    }
    slot.active = true
    slot.x = x
    slot.y = y
    slot.z = z
    slot.rad = rad
    slot.age = 0
    slot.life = life
    slot.seed = seed
    slot.r = r; slot.g = g; slot.b = b
    slot.gain = gain
  }

  function spawnSplash(o) {
    const x = impactEvents[o]
    const y = impactEvents[o + 1]
    const z = impactEvents[o + 2]
    const ivx = impactEvents[o + 3]
    const ivy = impactEvents[o + 4]
    const ivz = impactEvents[o + 5]
    const impactSpeed = impactEvents[o + 6]
    const r = impactEvents[o + 7]
    const g = impactEvents[o + 8]
    const b = impactEvents[o + 9]
    const gain = impactEvents[o + 10]
    const tailLife = impactEvents[o + 11]

    spawnFlash(x, y, z, 0.08 + rand() * 0.11, Math.min(0.18, tailLife), r, g, b, gain * 0.9, rand())

    const count = 2 + Math.floor(rand() * 3)
    for (let k = 0; k < count; k++) {
      const q = allocParticle()
      const ang = rand() * TAU
      const outSpd = impactSpeed * (0.28 + rand() * 0.48)
      q.x = x
      q.y = y + 0.02
      q.z = z
      q.vx = ivx * 0.35 + Math.cos(ang) * outSpd
      q.vy = Math.abs(ivy) * (0.35 + rand() * 0.65)
      q.vz = ivz * 0.35 + Math.sin(ang) * outSpd
      const isGlint = k === 0 && rand() < 0.42
      q.kind = isGlint ? 1 : 0
      q.tier = isGlint ? 0 : 2
      if (isGlint) {
        q.r = r; q.g = g; q.b = b
        q.gain = gain * 1.35
        q.width = 0.030
      } else {
        q.r = r * 0.85 + 0.15
        q.g = g * 0.58
        q.b = b * 0.40 + 0.08
        q.gain = gain * 1.15
        q.width = 0.011 + rand() * 0.013
      }
      q.tailTaper = 0.06
      q.streak = isGlint ? 0.016 : (0.024 + rand() * 0.032)
      q.gravity = 13.5
      q.drag = 1.15
      q.bounce = 0.42
      q.floorY = y + 0.012
      q.age = 0
      q.maxLife = tailLife
      q.life = tailLife * (0.45 + rand() * 0.55)
      q.tailLife = tailLife
      q.isMaster = false
      q.seed = rand()
      q.bounces = 0
      q.sr = r; q.sg = g; q.sb = b
    }
  }

  /* ---------------- 对外接口 ---------------- */

  function spawn(opts = {}) {
    const o = opts || {}
    const e = pickEmitter()

    const pos = o.position
    if (pos && typeof pos.x === 'number') {
      e.ox = pos.x
      e.oy = pos.y
      e.oz = pos.z
    } else {
      e.ox = 0
      e.oy = 1.2
      e.oz = 0
    }

    const nrm = o.normal
    let nx = 0
    let ny = 1
    let nz = 0
    if (nrm && typeof nrm.x === 'number') {
      nx = nrm.x; ny = nrm.y; nz = nrm.z
    }
    const nlen = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (nlen < 1e-5) {
      nx = 0; ny = 1; nz = 0
    } else {
      nx /= nlen; ny /= nlen; nz /= nlen
    }
    e.dx = nx; e.dy = ny; e.dz = nz

    // 正交基 side / lift
    let sx, sy, sz
    if (Math.abs(ny) < 0.96) {
      sx = -nz; sy = 0; sz = nx
    } else {
      sx = 0; sy = nz; sz = -ny
    }
    const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1
    sx /= slen; sy /= slen; sz /= slen
    e.sx = sx; e.sy = sy; e.sz = sz
    e.lx = sy * nz - sz * ny
    e.ly = sz * nx - sx * nz
    e.lz = sx * ny - sy * nx

    const intensity = clamp(Number(o.intensity) || 1, 0.05, 4)
    const duration = clamp(Number(o.duration) || 0.6, 0.08, 2.2)
    const spread = clamp(Number(o.spread) || 1, 0.15, 3)
    const floorY = Number.isFinite(Number(o.floorY)) ? Number(o.floorY) : 0

    e.active = true
    e.serial = ++serial
    e.age = 0
    e.intensity = intensity
    e.duration = duration
    e.floorY = floorY
    e.seed = (e.serial * 0.618034) % 1
    e.spreadRad = clamp(32 * spread, 6, 85) * (Math.PI / 180)
    e.fanFlatness = 0.15
    e.speed = clamp(6.2 * (0.8 + 0.25 * intensity), 1.5, 24)
    e.sparkRate = clamp(250 * intensity, 10, 420)
    e.bounce = 0.58
    e.sputterRate = 0.8
    e.hdrGain = clamp(3.6 * (0.85 + 0.2 * intensity), 1.5, 5.2)
    e.arcSize = 0.56 * (0.72 + 0.3 * intensity)

    // 归零预算：duration + lifeMax + tailLife <= TEARDOWN_BUDGET
    e.lifeMax = clamp(TEARDOWN_BUDGET - duration, 0.18, 0.95)
    e.tailLife = clamp(TEARDOWN_BUDGET - duration - e.lifeMax, 0.08, 0.35)

    if (o.colorHex !== undefined && o.colorHex !== null) _col.set(o.colorHex)
    else _col.setHex(VFX_PALETTE.sparkGold)
    e.sparkR = _col.r; e.sparkG = _col.g; e.sparkB = _col.b

    if (o.coreColorHex !== undefined && o.coreColorHex !== null) _col.set(o.coreColorHex)
    else _col.setHex(VFX_PALETTE.flameCore)
    e.coreR = _col.r; e.coreG = _col.g; e.coreB = _col.b

    e.arcColR = arcR.r; e.arcColG = arcR.g; e.arcColB = arcR.b

    // 起弧即倾泻一小簇火星
    e.sparkDebt = 16 * intensity
    e.fumeDebt = 0
    e.arcDebt = 0

    const burst = Math.floor(e.sparkDebt)
    e.sparkDebt -= burst
    for (let i = 0; i < burst; i++) emitSpark(e)

    return e
  }

  function update(dt) {
    const step = Math.min(Math.max(dt, 0), 0.1)
    elapsed += step
    ribbonMat.uniforms.uTime.value = elapsed
    arcMat.uniforms.uTime.value = elapsed
    flashMat.uniforms.uTime.value = elapsed
    fumeMat.uniforms.uTime.value = elapsed

    impactCount = 0
    transientCount = 0

    /* --- 1. 发射器推进 --- */
    let arcCount = 0
    for (let i = 0; i < EMITTER_CAPACITY; i++) {
      const e = emitters[i]
      if (!e.active) continue
      e.age += dt
      const sputter = computeSputter(e, e.age)
      const arcing = e.age < e.duration + 0.08

      if (arcing && sputter > 0.02) {
        const o = arcCount * ARC_STRIDE
        arcData[o] = e.ox; arcData[o + 1] = e.oy; arcData[o + 2] = e.oz
        arcData[o + 3] = e.arcSize * (0.72 + 0.42 * sputter)
        arcData[o + 4] = sputter
        arcData[o + 5] = e.hdrGain
        arcData[o + 6] = e.seed
        arcData[o + 7] = e.age
        arcData[o + 8] = e.coreR; arcData[o + 9] = e.coreG; arcData[o + 10] = e.coreB
        arcData[o + 11] = e.arcColR; arcData[o + 12] = e.arcColG; arcData[o + 13] = e.arcColB
        arcCount++

        e.arcDebt += step * (2 + 6 * sputter) * e.intensity
        while (e.arcDebt >= 1) {
          emitMicroArc(e)
          e.arcDebt -= 1
        }

        if (e.age < e.duration) {
          const boost = 0.55 + 0.75 * sputter
          e.sparkDebt += step * e.sparkRate * boost
          while (e.sparkDebt >= 1) {
            emitSpark(e)
            e.sparkDebt -= 1
          }
          e.fumeDebt += step * 11 * e.intensity
          while (e.fumeDebt >= 1) {
            emitFume(e)
            e.fumeDebt -= 1
          }
        }
      }

      if (!arcing) e.active = false
    }

    /* --- 2. 火花物理推进 --- */
    let writeIdx = 0
    const n = activeCount
    for (let i = n - 1; i >= 0; i--) {
      if (i >= activeCount) continue
      const p = particles[activeIdx[i]]
      p.age += step
      if (p.age >= p.life) {
        killParticleAt(i)
        continue
      }

      const damp = Math.exp(-p.drag * step)
      p.vx *= damp
      p.vy = (p.vy - p.gravity * step) * damp
      p.vz *= damp
      p.x += p.vx * step
      p.y += p.vy * step
      p.z += p.vz * step

      if (p.y < p.floorY) {
        p.y = p.floorY
        if (p.bounces === 0) {
          p.bounces = 1
          const impactSpeed = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz)
          p.vy = Math.abs(p.vy) * p.bounce
          p.vx *= 0.72
          p.vz *= 0.72
          if (p.isMaster && impactCount < MAX_IMPACTS) {
            const o = impactCount * 12
            impactEvents[o] = p.x
            impactEvents[o + 1] = p.floorY
            impactEvents[o + 2] = p.z
            impactEvents[o + 3] = p.vx
            impactEvents[o + 4] = p.vy
            impactEvents[o + 5] = p.vz
            impactEvents[o + 6] = impactSpeed
            impactEvents[o + 7] = p.sr
            impactEvents[o + 8] = p.sg
            impactEvents[o + 9] = p.sb
            impactEvents[o + 10] = p.gain
            impactEvents[o + 11] = p.tailLife
            impactCount++
          }
        } else {
          // 第二次触地：能量耗尽，火星熄灭
          killParticleAt(i)
          continue
        }
      }

      // 拖尾长度随速度变化（tail = head - v * streak）
      p.px = p.x - p.vx * p.streak
      p.py = p.y - p.vy * p.streak
      p.pz = p.z - p.vz * p.streak

      const o = writeIdx * RIBBON_STRIDE
      ribbonData[o] = p.px; ribbonData[o + 1] = p.py; ribbonData[o + 2] = p.pz
      ribbonData[o + 3] = p.x; ribbonData[o + 4] = p.y; ribbonData[o + 5] = p.z
      ribbonData[o + 6] = p.r; ribbonData[o + 7] = p.g; ribbonData[o + 8] = p.b
      ribbonData[o + 9] = p.width; ribbonData[o + 10] = p.tailTaper
      ribbonData[o + 11] = p.kind; ribbonData[o + 12] = p.tier
      ribbonData[o + 13] = p.age / p.life
      ribbonData[o + 14] = p.gain
      ribbonData[o + 15] = p.seed
      writeIdx++
    }

    /* --- 3. 结算地面二次溅射（循环外，避免重入） --- */
    for (let i = 0; i < impactCount; i++) spawnSplash(i * 12)

    /* --- 4. 闪环池 --- */
    let flashCount = 0
    for (let i = 0; i < FLASH_CAPACITY; i++) {
      const f = flashes[i]
      if (!f.active) continue
      f.age += step
      if (f.age >= f.life) {
        f.active = false
        continue
      }
      const o = flashCount * FLASH_STRIDE
      flashData[o] = f.x; flashData[o + 1] = f.y; flashData[o + 2] = f.z; flashData[o + 3] = f.rad
      flashData[o + 4] = f.age / f.life
      flashData[o + 5] = f.gain
      flashData[o + 6] = f.seed
      flashData[o + 7] = 0
      flashData[o + 8] = f.r; flashData[o + 9] = f.g; flashData[o + 10] = f.b
      flashCount++
    }

    /* --- 5. 焊烟池 --- */
    let fumeCount = 0
    for (let i = 0; i < FUME_CAPACITY; i++) {
      const f = fumes[i]
      if (!f.active) continue
      f.age += step
      if (f.age >= f.life) {
        f.active = false
        continue
      }
      const damp = Math.exp(-1.5 * step)
      f.vx *= damp; f.vy *= damp; f.vz *= damp
      f.x += f.vx * step; f.y += f.vy * step; f.z += f.vz * step
      f.rot += f.rotSpeed * step
      const ageFrac = f.age / f.life
      const o = fumeCount * FUME_STRIDE
      fumeData[o] = f.x; fumeData[o + 1] = f.y; fumeData[o + 2] = f.z
      fumeData[o + 3] = FUME_R; fumeData[o + 4] = FUME_G; fumeData[o + 5] = FUME_B
      fumeData[o + 6] = f.size0 * (1 + 2.1 * ageFrac)
      fumeData[o + 7] = f.rot
      fumeData[o + 8] = ageFrac
      fumeData[o + 9] = f.opacity
      fumeData[o + 10] = f.seed
      fumeData[o + 11] = f.turb
      fumeData[o + 12] = 0
      fumeData[o + 13] = 0
      fumeCount++
    }

    /* --- 6. 瞬态微电弧并入同一条带批次 --- */
    const room = Math.max(0, RIBBON_CAPACITY - writeIdx)
    const copy = Math.min(transientCount, room)
    if (copy > 0) {
      const dst = writeIdx * RIBBON_STRIDE
      const len = copy * RIBBON_STRIDE
      for (let k = 0; k < len; k++) ribbonData[dst + k] = transientData[k]
    }
    const total = writeIdx + copy

    ribbonGeo.instanceCount = total
    ribbonMesh.visible = total > 0
    if (total > 0) uploadRange(ribbonBuf, RIBBON_RANGE, total, RIBBON_STRIDE)

    arcGeo.instanceCount = arcCount
    arcMesh.visible = arcCount > 0
    if (arcCount > 0) uploadRange(arcBuf, ARC_RANGE, arcCount, ARC_STRIDE)

    flashGeo.instanceCount = flashCount
    flashMesh.visible = flashCount > 0
    if (flashCount > 0) uploadRange(flashBuf, FLASH_RANGE, flashCount, FLASH_STRIDE)

    fumeGeo.instanceCount = fumeCount
    fumeMesh.visible = fumeCount > 0
    if (fumeCount > 0) uploadRange(fumeBuf, FUME_RANGE, fumeCount, FUME_STRIDE)
  }

  function prewarm(renderer, cam) {
    if (!renderer) return
    const c = cam || camera
    if (!c) return
    const meshes = [ribbonMesh, arcMesh, flashMesh, fumeMesh]
    const prev = [meshes[0].visible, meshes[1].visible, meshes[2].visible, meshes[3].visible]
    for (let i = 0; i < meshes.length; i++) meshes[i].visible = true
    try {
      if (typeof c.updateMatrixWorld === 'function') c.updateMatrixWorld()
      renderer.compile(group, c)
    } catch (err) {
      // 预热失败不应影响运行时表现
    }
    for (let i = 0; i < meshes.length; i++) meshes[i].visible = prev[i]
  }

  function reset() {
    for (let i = 0; i < RIBBON_CAPACITY; i++) {
      particles[i].active = false
      freeStack[i] = RIBBON_CAPACITY - 1 - i
      activeIdx[i] = -1
    }
    freeTop = RIBBON_CAPACITY
    activeCount = 0
    transientCount = 0
    impactCount = 0
    for (let i = 0; i < EMITTER_CAPACITY; i++) emitters[i].active = false
    for (let i = 0; i < FLASH_CAPACITY; i++) flashes[i].active = false
    for (let i = 0; i < FUME_CAPACITY; i++) fumes[i].active = false
    flashCursor = 0
    fumeCursor = 0
    serial = 0

    ribbonGeo.instanceCount = 0
    arcGeo.instanceCount = 0
    flashGeo.instanceCount = 0
    fumeGeo.instanceCount = 0
    ribbonMesh.visible = false
    arcMesh.visible = false
    flashMesh.visible = false
    fumeMesh.visible = false
  }

  function dispose() {
    reset()
    // 兼容标准场景与自定义场景容器：两条路径都尝试，three 的 remove 幂等
    try { group.parent?.remove?.(group) } catch (err) { /* ignore */ }
    try { scene?.remove?.(group) } catch (err) { /* ignore */ }
    ribbonGeo.dispose()
    ribbonMat.dispose()
    arcGeo.dispose()
    arcMat.dispose()
    flashGeo.dispose()
    flashMat.dispose()
    fumeGeo.dispose()
    fumeMat.dispose()
  }

  function getAudit() {
    let emitterCount = 0
    for (let i = 0; i < EMITTER_CAPACITY; i++) if (emitters[i].active) emitterCount++
    let flashCount = 0
    for (let i = 0; i < FLASH_CAPACITY; i++) if (flashes[i].active) flashCount++
    let fumeCount = 0
    for (let i = 0; i < FUME_CAPACITY; i++) if (fumes[i].active) fumeCount++
    return {
      active: activeCount,
      emitters: emitterCount,
      zeroAlloc: true,
      flashes: flashCount,
      fumes: fumeCount,
      draws: (ribbonMesh.visible ? 1 : 0) + (arcMesh.visible ? 1 : 0)
        + (flashMesh.visible ? 1 : 0) + (fumeMesh.visible ? 1 : 0),
      capacity: RIBBON_CAPACITY
    }
  }

  return {
    group,
    spawn,
    update,
    prewarm,
    reset,
    dispose,
    getAudit
  }
}
