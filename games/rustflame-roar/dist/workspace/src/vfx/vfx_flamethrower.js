/**
 * S05B · 火焰喷射器持续翻滚火流（Flamethrower Rolling Fire Stream）
 *
 * 知识配方来源：
 *   .context/vfx_slice/vfx__str__flamethrower_stream/recipe-three-webgl2.md（mandatory vfx.str.flamethrower_stream）
 *   .context/vfx_slice/vfx__pattern__gpu_instanced_ribbon_puff_pools/recipe-three-webgl2.md（条带 / 烟团 GPU 实例化原语）
 *
 * 共享底座（必须复用，禁止重复造轮子）：
 *   ./vfx_common.js → markVfxMesh / GLSL_NOISE / VFX_PALETTE / makeSeededRandom / createInstancedQuad
 *
 * 四大世界通道（每个通道单 DrawCall）：
 *   1. rolling_fbm_fire     翻滚体积火流（喷口引燃锥 + 三瓣卷流火团 + 地面余火舌）  NormalBlending   renderOrder 11
 *   2. soot_contrast_plume  暗色烟炱对比幕（衬托前景火芯）                          NormalBlending   renderOrder 10
 *   3. ribbon_embers        相机法向高斯软光火星条带（禁 BoxGeometry + MeshBasicMaterial） AdditiveBlending renderOrder 14
 *   4. ground_scorch        地面焦痕 + 冷却余烬环贴花                              NormalBlending   renderOrder 4
 *
 * 硬性约束：
 *   - 零本地特效 SDK（不 import / 不读取任何未启用的本地私有特效库与包名）
 *   - 零灯光（PointLight / SpotLight / DirectionalLight 一律不创建；父模块持有常显点光池，
 *     本模块只通过 getAudit().lightHint 输出火光位置 / 强度提示供父模块脉冲）
 *   - 零屏幕特效（不 import screen_fx.js）
 *   - GLSL1 风格（attribute / varying / gl_FragColor，不设置 glslVersion）
 *   - 材质：transparent: true, depthWrite: false, depthTest: true, toneMapped: false
 *   - 所有 Mesh / Group 经 markVfxMesh(...)
 *   - update(dt) 热路径零分配（不 new Vector3 / Matrix4 / Color / 数组 / 对象）
 *   - 禁用 Math.random（统一 makeSeededRandom，保证连拍可复现）
 */

import * as THREE from 'three'
import {
  markVfxMesh,
  GLSL_NOISE,
  VFX_PALETTE,
  makeSeededRandom,
  createInstancedQuad
} from './vfx_common.js'

const TAU = Math.PI * 2
const clamp = THREE.MathUtils.clamp
const smoothstep = THREE.MathUtils.smoothstep

/* ── 池容量（硬上限；超出时回收最旧槽位） ───────────────────────────── */
const MAX_STREAMS = 8 // 1 条玩家持续流 + 7 条敌方 / Boss 爆喷（超出时回收最旧的一条）
const PARCELS = 12 // 每束火流同时在飞的燃料团数
const PATCHES = 8 // 每束火流的地面余火槽位
const MAX_BURSTS = MAX_STREAMS - 1

const FIRE_STRIDE = 26 // center3 axis3 shape4 heat3 core3 fire3 deep3 edge3 clearance1
const MAX_FIRE = MAX_STREAMS * (1 + PARCELS * 3 + PATCHES * 2)
const SOOT_STRIDE = 13 // pos3 color3 params4 style3
const MAX_SOOT = 384
const RIBBON_STRIDE = 16 // tail3 head3 color3 shape3 extra4
const MAX_RIBBONS = 1024
const DECAL_STRIDE = 19 // pos3 right3 fwd3 color3 ember3 params4
const MAX_DECALS = 128

const FIRE_ORDER = 11
const SOOT_ORDER = 10
const RIBBON_ORDER = 14
const DECAL_ORDER = 4

/* ── 本作火流配色（焰心 → 焰中 → 焰底 → 末端暗红 / 炭黑） ─────────── */
const CORE_HEX = VFX_PALETTE.flameCore // #FFF3C4 焰心（线性 HDR 热核）
const MID_HEX = VFX_PALETTE.flameMid // #FF7A1A 焰中
const DEEP_HEX = VFX_PALETTE.flameDeep // #C2260E 焰底
const EDGE_HEX = 0x2b0f0a // 末端暗红 / 炭黑
const SOOT_HEX = VFX_PALETTE.smokeDark // 浓烟
const EMBER_HEX = VFX_PALETTE.sparkGold // 火星
const HDR_GAIN = 3.0 // 热核线性辐亮度 = core_lin(≈1.0) × 3.0 > 1.5（交给后期 bloom）

/* ══════════════════════════════════════════════════════════════════════
 * 着色器
 * ══════════════════════════════════════════════════════════════════════ */

/** 通道一：翻滚 FBM 体积火流 */
const FIRE_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aAxis;
attribute vec4 aShape;   // radius, seed, roll, taper
attribute vec3 aHeat;    // heat, alpha, turbulence
attribute vec3 aCore;
attribute vec3 aFire;
attribute vec3 aDeep;
attribute vec3 aEdge;
attribute float aClearance;

varying vec2 vUv;
varying float vHeight;
varying vec4 vFlow;
varying vec3 vHeat;
varying vec3 vCore;
varying vec3 vFire;
varying vec3 vDeep;
varying vec3 vEdge;

void main() {
  vec3 center = (viewMatrix * vec4(aCenter, 1.0)).xyz;
  vec3 axis = mat3(viewMatrix) * aAxis;

  // 把 3D 速度轴透视投影到公告板平面：侧视拉伸、正对喷口保持圆形
  vec2 dv = axis.xy + center.xy * (axis.z / max(0.1, -center.z));
  float span = length(dv);
  vec2 along = span > 0.0001 ? dv / span : vec2(1.0, 0.0);
  vec2 across = vec2(-along.y, along.x);

  float radius = aShape.x;
  float major = max(radius, span);
  vec2 offset = along * (position.x * 2.0 * major) + across * (position.y * 2.0 * radius);
  center.xy += offset;

  // 精确的每片元离地高度（viewMatrix[1].xy 为世界 Y 轴在视图空间的 xy 分量）
  vHeight = (aClearance + dot(viewMatrix[1].xy, offset)) / radius;
  vUv = uv;
  vFlow = vec4(aShape.yz, aShape.w * min(1.0, span / radius), min(2.6, major / radius));
  vHeat = aHeat;
  vCore = aCore;
  vFire = aFire;
  vDeep = aDeep;
  vEdge = aEdge;
  gl_Position = projectionMatrix * vec4(center, 1.0);
}
`

const FIRE_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vHeight;
varying vec4 vFlow;
varying vec3 vHeat;
varying vec3 vCore;
varying vec3 vFire;
varying vec3 vDeep;
varying vec3 vEdge;

${GLSL_NOISE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float seed = vFlow.x;
  float roll = vFlow.y;
  float taper = vFlow.z;
  float strength = vHeat.z;

  p.y /= max(0.22, 1.0 + taper * p.x - 0.35 * abs(taper));
  float r2 = dot(p, p);
  // 绝不穿到地面以下
  if (r2 > 1.0 || vHeight < 0.0) discard;

  float depth = sqrt(1.0 - r2);

  // 2D 大涡流先卷动火焰表面，3D FBM 褶皱再侵蚀出空洞（侵蚀而非整体淡出）
  vec2 q = vec2(p.x * (0.85 + 0.36 * vFlow.w), p.y);
  q.x -= roll * 0.58 + depth * 0.26;
  q.y += 0.22 * strength * sin(3.4 * p.x - roll + seed * 31.0);
  q += vec2(11.9, 7.3) * seed;

  float eddy = fbm2(q * 1.65 + vec2(0.0, 0.25 * roll)) - 0.47;
  vec3 warped = vec3(q * vec2(3.2, 4.0), depth * 1.15 + roll * 0.52);
  warped += vec3(2.7, -3.6, 1.7) * eddy * strength;
  float fold = fbm3(warped) - 0.47;

  float fire = (0.62 * eddy + 1.12 * fold) * (0.38 + 0.62 * strength);
  float density = 0.62 - r2 + fire + 0.25 * (vHeat.x - 0.65);
  float heat = vHeat.x - 1.04 * r2 + 1.48 * fire;

  // 体积感来自密度壳层（被噪声侵蚀），而不是整块 alpha 淡出
  float shell = smoothstep(-0.16, 0.16, density);
  float rim = 1.0 - smoothstep(0.60, 1.0, r2);
  float contact = smoothstep(0.0, 0.29, vHeight + 0.19 * fire);
  float alpha = (0.09 + 0.91 * shell) * rim * contact * vHeat.y;

  // 四段色温：末端暗红/炭黑 → 焰底 → 焰中 → 焰心（HDR）
  vec3 col = mix(vEdge, vDeep, smoothstep(-0.05, 0.34, heat));
  col = mix(col, vFire, smoothstep(0.30, 0.80, heat));
  float hot = smoothstep(0.74, 1.26, heat);
  col = mix(col, vCore, hot * hot);

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`

/** 通道二：暗色烟炱对比幕 */
const SOOT_VERT = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aColor;
attribute vec4 aParams; // size, rot, age, opacity
attribute vec3 aStyle;  // seed, turb, hotCore

varying vec2 vUv;
varying vec3 vColor;
varying vec4 vParams;
varying vec3 vStyle;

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

const SOOT_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec4 vParams;
varying vec3 vStyle;

${GLSL_NOISE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float age = vParams.z;
  float opacity = vParams.w;
  float seed = vStyle.x;
  float turb = vStyle.y;
  float hotCore = vStyle.z;

  vec2 warpUv = p * 1.9 + vec2(seed * 7.3, -age * 1.8 - seed * 3.1);
  float n1 = fbm2(warpUv);
  float n2 = fbm2(warpUv * 1.7 + vec2(n1 * 1.35, -n1 * 1.1));

  float radial = 1.0 - smoothstep(0.18, 0.98, r + (n2 - 0.5) * 0.45 * turb);
  float erode = smoothstep(age * 0.88 - 0.08, age * 0.88 + 0.34, n2 * 0.85 + (1.0 - r) * 0.45);
  float fadeIn = smoothstep(0.0, 0.08, age);
  float fadeOut = 1.0 - smoothstep(0.55, 1.0, age);
  float alpha = radial * erode * fadeIn * fadeOut * opacity;

  float shade = 0.45 + 0.55 * clamp(0.55 + p.y * 0.35 + (n1 - 0.5) * 0.6, 0.0, 1.0);
  float emberGlow = hotCore * max(0.0, 1.0 - age * 2.2) * (1.0 - r) * n2;
  vec3 col = vColor * shade + vec3(1.6, 0.55, 0.14) * emberGlow;

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`

/** 通道三：相机法向高斯软光条带（火星） */
const RIBBON_VERT = /* glsl */ `
attribute vec3 aTail;
attribute vec3 aHead;
attribute vec3 aColor;
attribute vec3 aShape; // width, tailTaper, -
attribute vec4 aExtra; // age01, seed, -, -

varying vec2 vUv;
varying vec3 vColor;
varying vec4 vExtra;

void main() {
  vUv = uv;
  vColor = aColor;
  vExtra = aExtra;

  vec3 va = (viewMatrix * vec4(aTail, 1.0)).xyz;
  vec3 vb = (viewMatrix * vec4(aHead, 1.0)).xyz;
  vec3 seg = vb - va;
  if (length(seg) < 1e-5) {
    vb = va + vec3(0.0, 0.005, 0.0);
    seg = vb - va;
  }
  vec3 mid = (va + vb) * 0.5;
  vec3 ortho = cross(mid, seg);
  vec3 side = length(ortho) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(ortho);

  float width = aShape.x * mix(aShape.y, 1.0, uv.x);
  vec3 posView = mix(va, vb, uv.x) + side * ((uv.y - 0.5) * width);
  gl_Position = projectionMatrix * vec4(posView, 1.0);
}
`

const RIBBON_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec4 vExtra;

void main() {
  float x = vUv.x;
  float y = (vUv.y - 0.5) * 2.0;
  float fade = clamp(1.0 - vExtra.x, 0.0, 1.0);

  float core = exp(-y * y * 28.0);
  float halo = 0.22 * exp(-y * y * 4.2);
  float along = smoothstep(0.0, 0.22, x) * (1.0 - smoothstep(0.84, 1.0, x));
  float alpha = (core + halo) * along * fade;
  if (alpha < 0.004) discard;

  vec3 col = mix(vColor, vColor * 1.45 + vec3(0.35), core * 0.65);
  gl_FragColor = vec4(col, alpha);
}
`

/** 通道四：地面焦痕与冷却余烬环 */
const DECAL_VERT = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aRight;
attribute vec3 aFwd;
attribute vec3 aColor;
attribute vec3 aEmber;
attribute vec4 aParams; // age01, opacity, -, seed

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vEmber;
varying vec4 vParams;

void main() {
  vUv = uv;
  vColor = aColor;
  vEmber = aEmber;
  vParams = aParams;

  vec3 worldPos = aPos + aRight * position.x + aFwd * position.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`

const DECAL_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vEmber;
varying vec4 vParams;

${GLSL_NOISE}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float age = vParams.x;
  float opacity = vParams.y;
  float seed = vParams.w;

  float fadeOut = 1.0 - smoothstep(0.72, 1.0, age);
  float n = fbm2(p * 4.5 + vec2(seed * 17.3, seed * 9.1));
  float ang = atan(p.y, p.x);
  float rays = 0.65 + 0.35 * vnoise2(vec2(ang * 3.5 + seed * 10.0, r * 2.2));
  float soot = 1.0 - smoothstep(0.15, 0.98, r / rays + (n - 0.5) * 0.28);
  float emberArg = (r - 0.38) / 0.16;
  float emberBand = exp(-emberArg * emberArg) * (0.45 + 0.85 * n);
  float hotCenter = (1.0 - smoothstep(0.0, 0.35, r)) * 0.8;
  float cool = exp(-age * 6.5);

  float alpha = soot * opacity * fadeOut;
  vec3 col = vColor * (0.35 + 0.45 * n) + vEmber * (emberBand + hotCenter) * cool * 2.4;

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`

/* ══════════════════════════════════════════════════════════════════════
 * 工具
 * ══════════════════════════════════════════════════════════════════════ */

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback
}

/** 只上传活跃前缀（零额外分配；兼容没有 update range API 的旧版本） */
function uploadPrefix(buffer, floatCount) {
  if (typeof buffer.clearUpdateRanges === 'function') {
    buffer.clearUpdateRanges()
    if (floatCount > 0) buffer.addUpdateRange(0, floatCount)
  }
  if (floatCount > 0) buffer.needsUpdate = true
}

function makeMaterial(vertexShader, fragmentShader, blending, extra = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
    blending,
    side: THREE.DoubleSide,
    ...extra
  })
}

/* ══════════════════════════════════════════════════════════════════════
 * 通道一：翻滚 FBM 体积火流池
 * ══════════════════════════════════════════════════════════════════════ */

function createFireLayer(root, capacity) {
  const geo = createInstancedQuad()
  const data = new Float32Array(capacity * FIRE_STRIDE)
  const buffer = new THREE.InstancedInterleavedBuffer(data, FIRE_STRIDE, 1)
  buffer.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aCenter', new THREE.InterleavedBufferAttribute(buffer, 3, 0))
  geo.setAttribute('aAxis', new THREE.InterleavedBufferAttribute(buffer, 3, 3))
  geo.setAttribute('aShape', new THREE.InterleavedBufferAttribute(buffer, 4, 6))
  geo.setAttribute('aHeat', new THREE.InterleavedBufferAttribute(buffer, 3, 10))
  geo.setAttribute('aCore', new THREE.InterleavedBufferAttribute(buffer, 3, 13))
  geo.setAttribute('aFire', new THREE.InterleavedBufferAttribute(buffer, 3, 16))
  geo.setAttribute('aDeep', new THREE.InterleavedBufferAttribute(buffer, 3, 19))
  geo.setAttribute('aEdge', new THREE.InterleavedBufferAttribute(buffer, 3, 22))
  geo.setAttribute('aClearance', new THREE.InterleavedBufferAttribute(buffer, 1, 25))
  geo.instanceCount = 0

  const mat = makeMaterial(FIRE_VERT, FIRE_FRAG, THREE.NormalBlending, { side: THREE.FrontSide })
  const mesh = markVfxMesh(new THREE.Mesh(geo, mat))
  mesh.name = 'vfx_flamethrower_rolling_fire'
  mesh.renderOrder = FIRE_ORDER
  mesh.visible = false
  root.add(mesh)

  let count = 0
  let recycle = 0

  function begin() {
    count = 0
    recycle = 0
  }

  /**
   * 压入一枚火团。
   * 颜色以数值传入（避免热路径取 THREE.Color），alpha < 0.004 直接丢弃。
   */
  function push(cx, cy, cz, ax, ay, az, halfLength, radius, seed, roll, taper, heat, alpha, col) {
    if (alpha < 0.004 || radius <= 0) return
    let slot
    if (count < capacity) slot = count++
    else slot = recycle++ % capacity // 超出容量：回收最旧槽位
    const o = slot * FIRE_STRIDE
    data[o] = cx
    data[o + 1] = cy
    data[o + 2] = cz
    data[o + 3] = ax * halfLength
    data[o + 4] = ay * halfLength
    data[o + 5] = az * halfLength
    data[o + 6] = radius
    data[o + 7] = seed
    data[o + 8] = roll
    data[o + 9] = taper
    data[o + 10] = heat
    data[o + 11] = alpha
    data[o + 12] = col.turb
    data[o + 13] = col.cr
    data[o + 14] = col.cg
    data[o + 15] = col.cb
    data[o + 16] = col.fr
    data[o + 17] = col.fg
    data[o + 18] = col.fb
    data[o + 19] = col.dr
    data[o + 20] = col.dg
    data[o + 21] = col.db
    data[o + 22] = col.er
    data[o + 23] = col.eg
    data[o + 24] = col.eb
    data[o + 25] = cy - col.floorY
  }

  function commit() {
    geo.instanceCount = count
    mesh.visible = count > 0
    uploadPrefix(buffer, count * FIRE_STRIDE)
  }

  function clear() {
    count = 0
    recycle = 0
    geo.instanceCount = 0
    mesh.visible = false
  }

  function dispose() {
    clear()
    root.remove(mesh)
    geo.dispose()
    mat.dispose()
  }

  return {
    begin,
    push,
    commit,
    clear,
    dispose,
    get count() {
      return count
    }
  }
}

/* ══════════════════════════════════════════════════════════════════════
 * 通道二：暗色烟炱对比幕池
 * ══════════════════════════════════════════════════════════════════════ */

function createSootPool(root, capacity) {
  const geo = createInstancedQuad()
  const data = new Float32Array(capacity * SOOT_STRIDE)
  const buffer = new THREE.InstancedInterleavedBuffer(data, SOOT_STRIDE, 1)
  buffer.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(buffer, 3, 0))
  geo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(buffer, 3, 3))
  geo.setAttribute('aParams', new THREE.InterleavedBufferAttribute(buffer, 4, 6))
  geo.setAttribute('aStyle', new THREE.InterleavedBufferAttribute(buffer, 3, 10))
  geo.instanceCount = 0

  const mat = makeMaterial(SOOT_VERT, SOOT_FRAG, THREE.NormalBlending)
  const mesh = markVfxMesh(new THREE.Mesh(geo, mat))
  mesh.name = 'vfx_flamethrower_soot_plume'
  mesh.renderOrder = SOOT_ORDER
  mesh.visible = false
  root.add(mesh)

  const rows = Array.from({ length: capacity }, () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    r: 0.1, g: 0.1, b: 0.1,
    size0: 0.5, size1: 1.5, rot: 0, rotSpeed: 0,
    opacity: 0.78, rise: 1.0, drag: 1.65,
    age: 0, life: 1.0, seed: 0, turb: 1, hotCore: 0
  }))
  let count = 0

  function spawn(px, py, pz, vx, vy, vz, r, g, b, size0, size1, rise, life, turb, hotCore, rot, seed) {
    let s
    if (count < capacity) {
      s = rows[count++]
    } else {
      // 池满：回收最旧的一团
      let oldest = 0
      for (let i = 1; i < count; i++) if (rows[i].age > rows[oldest].age) oldest = i
      s = rows[oldest]
    }
    s.x = px
    s.y = py
    s.z = pz
    s.vx = vx
    s.vy = vy
    s.vz = vz
    s.r = r
    s.g = g
    s.b = b
    s.size0 = size0
    s.size1 = size1
    s.rot = rot
    s.rotSpeed = (seed - 0.5) * 1.4
    s.opacity = 0.78
    s.rise = rise
    s.drag = 1.65
    s.age = 0
    s.life = Math.max(0.05, life)
    s.seed = seed
    s.turb = turb
    s.hotCore = hotCore
  }

  function update(dt) {
    let n = 0
    for (let i = count - 1; i >= 0; i--) {
      const s = rows[i]
      s.age += dt
      if (s.age >= s.life) {
        rows[i] = rows[--count]
        rows[count] = s
        continue
      }
      const damp = Math.exp(-s.drag * dt)
      s.vx *= damp
      s.vy = (s.vy + s.rise * dt) * damp
      s.vz *= damp
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.z += s.vz * dt
      s.rot += s.rotSpeed * dt

      const t = s.age / s.life
      const ease = 1 - (1 - t) * (1 - t)
      const o = n++ * SOOT_STRIDE
      data[o] = s.x
      data[o + 1] = s.y
      data[o + 2] = s.z
      data[o + 3] = s.r
      data[o + 4] = s.g
      data[o + 5] = s.b
      data[o + 6] = s.size0 + (s.size1 - s.size0) * ease
      data[o + 7] = s.rot
      data[o + 8] = t
      data[o + 9] = s.opacity
      data[o + 10] = s.seed
      data[o + 11] = s.turb
      data[o + 12] = s.hotCore
    }
    geo.instanceCount = n
    mesh.visible = n > 0
    uploadPrefix(buffer, n * SOOT_STRIDE)
  }

  function clear() {
    count = 0
    geo.instanceCount = 0
    mesh.visible = false
  }

  function dispose() {
    clear()
    root.remove(mesh)
    geo.dispose()
    mat.dispose()
  }

  return {
    spawn,
    update,
    clear,
    dispose,
    get count() {
      return count
    }
  }
}

/* ══════════════════════════════════════════════════════════════════════
 * 通道三：相机法向高斯软光火星条带池
 * ══════════════════════════════════════════════════════════════════════ */

function createRibbonPool(root, capacity) {
  const geo = createInstancedQuad()
  const data = new Float32Array(capacity * RIBBON_STRIDE)
  const buffer = new THREE.InstancedInterleavedBuffer(data, RIBBON_STRIDE, 1)
  buffer.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aTail', new THREE.InterleavedBufferAttribute(buffer, 3, 0))
  geo.setAttribute('aHead', new THREE.InterleavedBufferAttribute(buffer, 3, 3))
  geo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(buffer, 3, 6))
  geo.setAttribute('aShape', new THREE.InterleavedBufferAttribute(buffer, 3, 9))
  geo.setAttribute('aExtra', new THREE.InterleavedBufferAttribute(buffer, 4, 12))
  geo.instanceCount = 0

  const mat = makeMaterial(RIBBON_VERT, RIBBON_FRAG, THREE.AdditiveBlending)
  const mesh = markVfxMesh(new THREE.Mesh(geo, mat))
  mesh.name = 'vfx_flamethrower_ribbon_embers'
  mesh.renderOrder = RIBBON_ORDER
  mesh.visible = false
  root.add(mesh)

  const rows = Array.from({ length: capacity }, () => ({
    x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0,
    vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1,
    width: 0.05, tailTaper: 0.22, streak: 0.04,
    gravity: 8.4, drag: 1.85, bounce: 0.32, floorY: 0.015,
    age: 0, life: 0.4, seed: 0
  }))
  let count = 0

  function spawn(px, py, pz, vx, vy, vz, r, g, b, width, streak, life, floorY, seed) {
    let p
    if (count < capacity) {
      p = rows[count++]
    } else {
      let oldest = 0
      for (let i = 1; i < count; i++) if (rows[i].age > rows[oldest].age) oldest = i
      p = rows[oldest]
    }
    p.x = px
    p.y = py
    p.z = pz
    p.px = px - vx * 0.016
    p.py = py - vy * 0.016
    p.pz = pz - vz * 0.016
    p.vx = vx
    p.vy = vy
    p.vz = vz
    p.r = r
    p.g = g
    p.b = b
    p.width = width
    p.tailTaper = 0.22
    p.streak = streak
    p.gravity = 8.4
    p.drag = 1.85
    p.bounce = 0.32
    p.floorY = floorY
    p.age = 0
    p.life = Math.max(0.03, life)
    p.seed = seed
  }

  function update(dt) {
    let n = 0
    for (let i = count - 1; i >= 0; i--) {
      const p = rows[i]
      p.age += dt
      if (p.age >= p.life) {
        rows[i] = rows[--count]
        rows[count] = p
        continue
      }
      const damp = Math.exp(-p.drag * dt)
      p.vx *= damp
      p.vy = (p.vy - p.gravity * dt) * damp
      p.vz *= damp
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.z += p.vz * dt
      if (p.bounce > 0 && p.y < p.floorY) {
        p.y = p.floorY
        p.vy = Math.abs(p.vy) * p.bounce
        p.vx *= 0.72
        p.vz *= 0.72
      }
      p.px = p.x - p.vx * p.streak
      p.py = p.y - p.vy * p.streak
      p.pz = p.z - p.vz * p.streak

      const o = n++ * RIBBON_STRIDE
      data[o] = p.px
      data[o + 1] = p.py
      data[o + 2] = p.pz
      data[o + 3] = p.x
      data[o + 4] = p.y
      data[o + 5] = p.z
      data[o + 6] = p.r
      data[o + 7] = p.g
      data[o + 8] = p.b
      data[o + 9] = p.width
      data[o + 10] = p.tailTaper
      data[o + 11] = 0
      data[o + 12] = p.age / p.life
      data[o + 13] = p.seed
      data[o + 14] = 0
      data[o + 15] = 0
    }
    geo.instanceCount = n
    mesh.visible = n > 0
    uploadPrefix(buffer, n * RIBBON_STRIDE)
  }

  function clear() {
    count = 0
    geo.instanceCount = 0
    mesh.visible = false
  }

  function dispose() {
    clear()
    root.remove(mesh)
    geo.dispose()
    mat.dispose()
  }

  return {
    spawn,
    update,
    clear,
    dispose,
    get count() {
      return count
    }
  }
}

/* ══════════════════════════════════════════════════════════════════════
 * 通道四：地面焦痕与冷却余烬贴花池
 * ══════════════════════════════════════════════════════════════════════ */

function createDecalPool(root, capacity) {
  const geo = createInstancedQuad()
  const data = new Float32Array(capacity * DECAL_STRIDE)
  const buffer = new THREE.InstancedInterleavedBuffer(data, DECAL_STRIDE, 1)
  buffer.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(buffer, 3, 0))
  geo.setAttribute('aRight', new THREE.InterleavedBufferAttribute(buffer, 3, 3))
  geo.setAttribute('aFwd', new THREE.InterleavedBufferAttribute(buffer, 3, 6))
  geo.setAttribute('aColor', new THREE.InterleavedBufferAttribute(buffer, 3, 9))
  geo.setAttribute('aEmber', new THREE.InterleavedBufferAttribute(buffer, 3, 12))
  geo.setAttribute('aParams', new THREE.InterleavedBufferAttribute(buffer, 4, 15))
  geo.instanceCount = 0

  const mat = makeMaterial(DECAL_VERT, DECAL_FRAG, THREE.NormalBlending, {
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })
  const mesh = markVfxMesh(new THREE.Mesh(geo, mat))
  mesh.name = 'vfx_flamethrower_ground_scorch'
  mesh.renderOrder = DECAL_ORDER
  mesh.visible = false
  root.add(mesh)

  const rows = Array.from({ length: capacity }, () => ({
    px: 0, py: 0, pz: 0,
    rx: 1, ry: 0, rz: 0,
    fx: 0, fy: 0, fz: 1,
    cr: 0.1, cg: 0.1, cb: 0.1,
    er: 1, eg: 0.4, eb: 0.1,
    opacity: 0.91, seed: 0.5, age: 0, life: 2.0
  }))
  let count = 0

  function spawn(px, py, pz, rx, ry, rz, fx, fy, fz, cr, cg, cb, er, eg, eb, life, seed) {
    let s
    if (count < capacity) {
      s = rows[count++]
    } else {
      let oldest = 0
      for (let i = 1; i < count; i++) if (rows[i].age > rows[oldest].age) oldest = i
      s = rows[oldest]
    }
    s.px = px
    s.py = py + 0.012
    s.pz = pz
    s.rx = rx
    s.ry = ry
    s.rz = rz
    s.fx = fx
    s.fy = fy
    s.fz = fz
    s.cr = cr
    s.cg = cg
    s.cb = cb
    s.er = er
    s.eg = eg
    s.eb = eb
    s.opacity = 0.91
    s.seed = seed
    s.age = 0
    s.life = Math.max(0.1, life)
  }

  function update(dt) {
    let n = 0
    for (let i = count - 1; i >= 0; i--) {
      const s = rows[i]
      s.age += dt
      if (s.age >= s.life) {
        rows[i] = rows[--count]
        rows[count] = s
        continue
      }
      const o = n++ * DECAL_STRIDE
      data[o] = s.px
      data[o + 1] = s.py
      data[o + 2] = s.pz
      data[o + 3] = s.rx
      data[o + 4] = s.ry
      data[o + 5] = s.rz
      data[o + 6] = s.fx
      data[o + 7] = s.fy
      data[o + 8] = s.fz
      data[o + 9] = s.cr
      data[o + 10] = s.cg
      data[o + 11] = s.cb
      data[o + 12] = s.er
      data[o + 13] = s.eg
      data[o + 14] = s.eb
      data[o + 15] = s.age / s.life
      data[o + 16] = s.opacity
      data[o + 17] = 1
      data[o + 18] = s.seed
    }
    geo.instanceCount = n
    mesh.visible = n > 0
    uploadPrefix(buffer, n * DECAL_STRIDE)
  }

  function clear() {
    count = 0
    geo.instanceCount = 0
    mesh.visible = false
  }

  function dispose() {
    clear()
    root.remove(mesh)
    geo.dispose()
    mat.dispose()
  }

  return {
    spawn,
    update,
    clear,
    dispose,
    get count() {
      return count
    }
  }
}

/* ══════════════════════════════════════════════════════════════════════
 * 火流束状态
 * ══════════════════════════════════════════════════════════════════════ */

function createStreamState(kind) {
  return {
    kind, // 'live' | 'burst'
    active: false,
    serial: 0,
    time: 0, // 绝对模拟时间（用于燃料团寿命）
    emitTime: 0, // 本次点燃窗口内的喷射时间
    releases: 0, // 本次点燃窗口内已释放的燃料团数
    emitting: false,
    ignite: 0, // 喷口引燃锥强度 0..1
    igniteStart: 0, // 本次点火的发射时刻（喷口锥从 0 重新张满）
    duration: 0.7,
    range: 9,
    coneDeg: 22,
    coneNorm: 1,
    intensity: 1,
    floorY: 0,
    speed: 18,
    flight: 0.5,
    interval: 0.5 / PARCELS,
    radius0: 1.4,
    turbulence: 1,
    burnLife: 1.0,
    smokeRate: 22,
    sparkRate: 90,
    phase: 0,
    origin: new THREE.Vector3(),
    direction: new THREE.Vector3(0, 0, -1),
    lateral: new THREE.Vector3(1, 0, 0),
    vertical: new THREE.Vector3(0, 1, 0),
    // 线性颜色（core/fire/deep/edge），热路径零分配
    cr: 1, cg: 1, cb: 1,
    fr: 1, fg: 1, fb: 1,
    dr: 1, dg: 1, db: 1,
    er: 1, eg: 1, eb: 1,
    sr: 1, sg: 1, sb: 1,
    emr: 1, emg: 1, emb: 1,
    // 复用列（供 fire.push 使用的颜色包）
    col: {
      turb: 1, floorY: 0,
      cr: 1, cg: 1, cb: 1,
      fr: 1, fg: 1, fb: 1,
      dr: 1, dg: 1, db: 1,
      er: 1, eg: 1, eb: 1
    },
    parcels: Array.from({ length: PARCELS }, () => ({
      alive: false,
      drawn: false,
      releasedAt: 0,
      t: 0,
      seed: 0,
      phase: 0,
      radius: 0,
      ox: 0, oy: 0, oz: 0,
      dx: 0, dy: 0, dz: -1,
      lx: 1, ly: 0, lz: 0,
      vx: 0, vy: 1, vz: 0,
      cx: 0, cy: 0, cz: 0
    })),
    patches: Array.from({ length: PATCHES }, () => ({
      active: false,
      age: 0,
      size: 0,
      seed: 0,
      x: 0, y: 0, z: 0
    })),
    nextBurn: 0,
    burnCursor: 0,
    smokeDebt: 0,
    sparkDebt: 0,
    lightX: 0,
    lightY: 0,
    lightZ: 0,
    lightPower: 0
  }
}

/* ══════════════════════════════════════════════════════════════════════
 * 主控制器
 * ══════════════════════════════════════════════════════════════════════ */

export function createFlamethrowerStream({ scene, camera = null, seed = 11 } = {}) {
  const group = markVfxMesh(new THREE.Group())
  group.name = 'vfx_flamethrower_stream_root'
  scene?.add?.(group)

  const rand = makeSeededRandom(seed)
  const clock = { value: 0 }

  const fire = createFireLayer(group, MAX_FIRE)
  const soot = createSootPool(group, MAX_SOOT)
  const ribbons = createRibbonPool(group, MAX_RIBBONS)
  const decals = createDecalPool(group, MAX_DECALS)

  const streams = Array.from({ length: MAX_STREAMS }, (_, i) => createStreamState(i === 0 ? 'live' : 'burst'))
  const live = streams[0]

  let serial = 0
  let disposed = false

  /* ── 颜色配置（只在开火 / 爆喷时执行，非热路径） ───────────────── */

  const _c = new THREE.Color()
  const _c2 = new THREE.Color()

  function configureColors(s, colorHex) {
    _c.setHex(Number.isFinite(colorHex) ? colorHex : MID_HEX)
    _c2.setHex(CORE_HEX)
    // 焰心（线性 × HDR 增益，热核辐亮度 > 1.5）
    s.cr = _c2.r * HDR_GAIN
    s.cg = _c2.g * HDR_GAIN
    s.cb = _c2.b * HDR_GAIN
    // 焰中
    s.fr = _c.r * HDR_GAIN
    s.fg = _c.g * HDR_GAIN
    s.fb = _c.b * HDR_GAIN
    // 焰底（深火，不加 HDR 增益以免爆白）
    _c2.setHex(DEEP_HEX)
    s.dr = _c2.r
    s.dg = _c2.g
    s.db = _c2.b
    // 末端暗红 / 炭黑
    _c2.setHex(EDGE_HEX)
    s.er = _c2.r
    s.eg = _c2.g
    s.eb = _c2.b
    // 浓烟
    _c2.setHex(SOOT_HEX)
    s.sr = _c2.r
    s.sg = _c2.g
    s.sb = _c2.b
    // 火星条带：主色取熔火，少量金黄火星（比焰心低一档，避免过曝白像素红线）
    s.emr = s.fr * 0.62
    s.emg = s.fg * 0.62
    s.emb = s.fb * 0.62
    s.col.cr = s.cr
    s.col.cg = s.cg
    s.col.cb = s.cb
    s.col.fr = s.fr
    s.col.fg = s.fg
    s.col.fb = s.fb
    s.col.dr = s.dr
    s.col.dg = s.dg
    s.col.db = s.db
    s.col.er = s.er
    s.col.eg = s.eg
    s.col.eb = s.eb
    s.col.turb = s.turbulence
    s.col.floorY = s.floorY
  }

  function configureStream(s, { range, coneDeg, intensity, floorY, duration }) {
    s.range = clamp(range, 0.5, 20)
    s.coneDeg = clamp(coneDeg, 2, 60)
    s.coneNorm = clamp(s.coneDeg / 22, 0.4, 2.4)
    s.intensity = clamp(intensity, 0, 4)
    s.floorY = floorY
    s.duration = duration
    s.speed = clamp(s.range * 2.0, 9, 26)
    s.flight = s.range / s.speed
    s.interval = s.flight / PARCELS
    s.radius0 = clamp(s.range * 0.16 * s.coneNorm, 0.12, 3.2)
    s.turbulence = 1
    s.col.turb = s.turbulence
    s.col.floorY = s.floorY
  }

  const _up = new THREE.Vector3(0, 1, 0)
  const _altUp = new THREE.Vector3(1, 0, 0)

  function setDirection(s, direction) {
    if (!direction) return
    s.direction.set(direction.x, direction.y, direction.z)
    if (s.direction.lengthSq() < 1e-8) s.direction.set(0, 0, -1)
    else s.direction.normalize()
    s.lateral.crossVectors(s.direction, Math.abs(s.direction.y) > 0.98 ? _altUp : _up).normalize()
    s.vertical.crossVectors(s.lateral, s.direction)
  }

  function resetStream(s) {
    s.active = false
    s.emitting = false
    s.time = 0
    s.emitTime = 0
    s.releases = 0
    s.ignite = 0
    s.igniteStart = 0
    s.smokeDebt = 0
    s.sparkDebt = 0
    s.nextBurn = 0
    s.burnCursor = 0
    s.lightPower = 0
    for (let i = 0; i < PARCELS; i++) {
      s.parcels[i].alive = false
      s.parcels[i].drawn = false
    }
    for (let i = 0; i < PATCHES; i++) s.patches[i].active = false
  }

  /* ── 公开接口：玩家持续喷火 ─────────────────────────────────────── */

  /**
   * 每帧调用一次。origin / direction 立即拷贝数值，不保留引用。
   * opts = { range = 9, coneDeg = 22, intensity = 1, floorY = 0 }
   */
  function setStream(active, origin, direction, opts) {
    if (disposed) return
    if (!active) {
      live.emitting = false
      return
    }
    const o = opts || {}
    if (!live.active) {
      resetStream(live)
      live.active = true
      live.kind = 'live'
      live.serial = ++serial
      live.phase = (serial * 0.618034) % 1
      configureColors(live, MID_HEX)
    }
    if (!live.emitting) live.igniteStart = live.emitTime
    live.emitting = true
    configureStream(live, {
      range: finiteOr(o.range, 9),
      coneDeg: finiteOr(o.coneDeg, 22),
      intensity: finiteOr(o.intensity, 1),
      floorY: finiteOr(o.floorY, 0),
      duration: Infinity
    })
    if (origin) live.origin.set(origin.x, origin.y, origin.z)
    setDirection(live, direction)
  }

  /* ── 公开接口：一次性喷火（敌人焊枪 / Boss 炮塔） ─────────────── */

  /**
   * burst({ origin, direction, range = 5, coneDeg = 18, duration = 0.7,
   *         intensity = 1, floorY = 0, colorHex })
   * 内部在 duration 秒内持续喷，返回流束 id。
   */
  function burst(opts) {
    if (disposed) return -1
    const o = opts || {}
    let s = null
    for (let i = 1; i < streams.length; i++) {
      if (!streams[i].active) {
        s = streams[i]
        break
      }
    }
    if (!s) {
      // 无空位：回收最旧的一条爆喷
      s = streams[1]
      for (let i = 2; i < streams.length; i++) if (streams[i].serial < s.serial) s = streams[i]
    }
    resetStream(s)
    s.active = true
    s.kind = 'burst'
    s.serial = ++serial
    s.phase = (serial * 0.618034) % 1
    configureStream(s, {
      range: finiteOr(o.range, 5),
      coneDeg: finiteOr(o.coneDeg, 18),
      intensity: finiteOr(o.intensity, 1),
      floorY: finiteOr(o.floorY, 0),
      duration: clamp(finiteOr(o.duration, 0.7), 0.05, 10)
    })
    configureColors(s, Number.isFinite(o.colorHex) ? o.colorHex : MID_HEX)
    if (o.origin) s.origin.set(o.origin.x, o.origin.y, o.origin.z)
    setDirection(s, o.direction)
    s.igniteStart = 0
    s.emitting = true
    return s.serial
  }

  /* ── 燃料团 ─────────────────────────────────────────────────────── */

  function releaseParcel(s, index, releasedAt) {
    let p = null
    for (let i = 0; i < PARCELS; i++) {
      if (!s.parcels[i].alive) {
        p = s.parcels[i]
        break
      }
    }
    if (!p) {
      // 槽位全满：回收释放时刻最早的一团
      p = s.parcels[0]
      for (let i = 1; i < PARCELS; i++) {
        if (s.parcels[i].releasedAt < p.releasedAt) p = s.parcels[i]
      }
    }
    p.alive = true
    p.drawn = false
    p.releasedAt = releasedAt
    p.seed = (index * 0.75487767 + s.phase) % 1
    p.phase = index * 1.49 + s.phase * TAU
    p.ox = s.origin.x
    p.oy = s.origin.y
    p.oz = s.origin.z
    p.dx = s.direction.x
    p.dy = s.direction.y
    p.dz = s.direction.z
    p.lx = s.lateral.x
    p.ly = s.lateral.y
    p.lz = s.lateral.z
    p.vx = s.vertical.x
    p.vy = s.vertical.y
    p.vz = s.vertical.z
  }

  function advanceParcel(s, p) {
    const age = s.time - p.releasedAt
    const t = age / s.flight
    if (t >= 1) {
      p.alive = false
      return
    }
    p.t = t
    const travel = t * (1.32 - 0.32 * t) // 气动减速：初速 1.32× → 末端 1.0×
    const swirl = p.phase + t * 5.1
    p.radius =
      s.radius0 *
      (0.115 + 1.04 * travel) *
      (1 + 0.11 * s.turbulence * Math.sin(swirl + p.seed * 7))
    const drift = p.radius * s.turbulence * travel
    const cs = Math.cos(swirl) * drift * 0.34
    const sn = Math.sin(swirl) * drift * 0.28
    p.cx = p.ox + p.dx * (s.range * travel) + p.lx * cs + p.vx * sn
    p.cy = p.oy + p.dy * (s.range * travel) + p.ly * cs + p.vy * sn
    p.cz = p.oz + p.dz * (s.range * travel) + p.lz * cs + p.vz * sn
    // 热浮力上卷
    p.cy += s.radius0 * t * t * t * 0.84
    // 贴地时托在地面之上并沿地面继续爬行，绝不穿到地面以下
    const minY = s.floorY + 0.26 * p.radius
    if (p.cy < minY) p.cy = minY
  }

  function igniteGround(s, p) {
    const patch = s.patches[s.burnCursor]
    s.burnCursor = (s.burnCursor + 1) % PATCHES
    s.nextBurn = s.time + Math.max(0.16, s.burnLife / PATCHES)
    patch.active = true
    patch.age = 0
    patch.seed = p.seed
    patch.size = p.radius * (0.52 + 0.22 * p.seed)
    patch.x = p.cx + p.lx * ((p.seed - 0.5) * 1.55 * p.radius)
    patch.y = s.floorY
    patch.z = p.cz + p.lz * ((p.seed - 0.5) * 1.55 * p.radius)

    // 沿喷射方向铺开焦黑贴花（贴地平面：前进方向取水平投影，right ⟂ forward）
    const hlen = Math.hypot(p.dx, p.dz) || 1
    const hx = p.dx / hlen
    const hz = p.dz / hlen
    const len = patch.size * 4.6
    const wid = patch.size * 3.35
    decals.spawn(
      patch.x,
      patch.y,
      patch.z,
      hz * wid,
      0,
      -hx * wid,
      hx * len,
      0,
      hz * len,
      s.sr,
      s.sg,
      s.sb,
      s.fr * 0.85,
      s.fg * 0.85,
      s.fb * 0.85,
      s.burnLife * 1.15,
      p.seed
    )
  }

  /* ── 绘制 ───────────────────────────────────────────────────────── */

  function drawParcel(s, p) {
    const t = p.t
    const fade = smoothstep(t, 0, 0.065) * (1 - smoothstep(t, 0.68, 1))
    if (fade <= 0.004) return
    const roll = t * (2.6 + p.seed * 1.9)
    const twist = p.phase + t * 4.4
    const len = Math.min(s.range * t * 1.32, s.range * 0.121 + p.radius * 0.54)
    const heat = 1.16 - 0.69 * t + 0.08 * Math.sin(twist)
    const spread =
      p.radius * (0.56 + 0.46 * s.turbulence) * s.coneNorm * smoothstep(t, 0, 0.52)
    const cs = Math.cos(twist)
    const sn = Math.sin(twist)
    const sx = p.lx * cs + p.vx * sn
    const sy = p.ly * cs + p.vy * sn
    const sz = p.lz * cs + p.vz * sn
    const col = s.col

    // 1) 外翻卷瓣
    let ax = p.dx + sx * t * 0.62
    let ay = p.dy + sy * t * 0.62 + t * t * 0.65
    let az = p.dz + sz * t * 0.62
    let il = 1 / Math.max(1e-4, Math.sqrt(ax * ax + ay * ay + az * az))
    ax *= il
    ay *= il
    az *= il
    fire.push(
      p.cx + sx * spread * 0.78,
      p.cy + 0.42 * p.radius * t,
      p.cz + sz * spread * 0.78,
      ax, ay, az,
      len * 0.78,
      p.radius * 0.71,
      p.seed + 1.8,
      roll * 1.3,
      -0.24,
      heat - 0.16,
      fade * 0.89,
      col
    )

    // 2) 对侧剪切火舌
    ax = p.dx - sx * 0.25 * t
    ay = p.dy - sy * 0.25 * t + t * 0.57
    az = p.dz - sz * 0.25 * t
    il = 1 / Math.max(1e-4, Math.sqrt(ax * ax + ay * ay + az * az))
    ax *= il
    ay *= il
    az *= il
    fire.push(
      p.cx - sx * spread + p.dx * len * 0.2,
      p.cy + p.radius * t * t,
      p.cz - sz * spread + p.dz * len * 0.2,
      ax, ay, az,
      len * 0.83,
      p.radius * (0.22 + 0.22 * p.seed),
      p.seed + 3.6,
      roll,
      -0.45,
      heat - 0.06,
      fade * 0.86,
      col
    )

    // 3) 致密熔融主火球（最后绘制 → 最热最亮）
    fire.push(
      p.cx,
      p.cy,
      p.cz,
      p.dx, p.dy, p.dz,
      len,
      p.radius,
      p.seed,
      roll,
      0.36 - 0.5 * t,
      heat,
      fade * 0.96,
      col
    )
  }

  function drawGroundBurns(s, dt) {
    let newest = null
    for (let i = 0; i < PATCHES; i++) {
      const patch = s.patches[i]
      if (!patch.active) continue
      patch.age += dt
      if (patch.age >= s.burnLife) {
        patch.active = false
        continue
      }
      if (!newest || patch.age < newest.age) newest = patch
      const fuel = 1 - smoothstep(patch.age / s.burnLife, 0.12, 1)
      const height = patch.size * (0.34 + fuel * 0.66)
      for (let j = 0; j < 2; j++) {
        const seed = patch.seed + 0.5 * j
        const t = (seed + patch.age * 2.7) % 1
        const flick = Math.sin(t * Math.PI)
        const px = patch.x + (j - 0.5) * height * 0.64
        const pz = patch.z + height * Math.sin(seed * 22) * 0.38
        const py = patch.y + height * (0.25 + 0.66 * t)
        let ax = Math.sin(seed * 32 + t * 3) * 0.3
        let ay = 1
        let az = 0.18
        const il = 1 / Math.max(1e-4, Math.sqrt(ax * ax + ay * ay + az * az))
        ax *= il
        ay *= il
        az *= il
        fire.push(
          px, py, pz,
          ax, ay, az,
          height * (0.56 + 0.33 * t),
          height * 0.52,
          seed,
          t * 1.8,
          -0.61,
          0.64 + fuel * 0.28 - t * 0.35,
          fuel * flick,
          s.col
        )
      }
    }
    return newest
  }

  function drawNozzle(s) {
    if (s.ignite <= 0.001) return
    const burn = Math.max(0, s.emitTime - s.igniteStart)
    const reach = Math.min(0.095, (0.66 * burn) / s.flight) * s.range
    const pulse = 1 + 0.08 * Math.sin(s.emitTime * 57 + 7 * s.phase)
    fire.push(
      s.origin.x + s.direction.x * reach,
      s.origin.y + s.direction.y * reach,
      s.origin.z + s.direction.z * reach,
      s.direction.x, s.direction.y, s.direction.z,
      reach,
      s.radius0 * 0.245 * pulse,
      s.phase,
      s.emitTime * 11,
      0.82,
      1.29,
      s.ignite,
      s.col
    )
  }

  /* ── 火星 / 烟炱发射 ────────────────────────────────────────────── */

  function randomParcel(s) {
    let alive = 0
    for (let i = 0; i < PARCELS; i++) if (s.parcels[i].alive) alive++
    if (alive <= 0) return null
    let pick = Math.floor(rand() * alive)
    for (let i = 0; i < PARCELS; i++) {
      if (!s.parcels[i].alive) continue
      if (pick === 0) return s.parcels[i]
      pick--
    }
    return null
  }

  function emitSoot(s) {
    const p = randomParcel(s)
    if (!p) return
    const size = p.radius * (0.78 + rand() * 0.54)
    const jx = (rand() - 0.5) * size
    const jz = (rand() - 0.5) * size
    const jy = size * (0.46 + rand() * 0.44)
    const velY = Math.max(0, s.direction.y * s.range * 0.23) + size * (1.1 + rand())
    soot.spawn(
      p.cx + p.lx * jx + p.vx * jz,
      p.cy + jy,
      p.cz + p.lz * jx + p.vz * jz,
      s.direction.x * s.range * 0.23,
      velY,
      s.direction.z * s.range * 0.23,
      s.sr,
      s.sg,
      s.sb,
      size * 1.12,
      size * 2.85,
      size * 1.95,
      0.76 + rand() * 0.54,
      0.92 + s.turbulence * 0.34,
      0.18 * s.fr,
      rand() * TAU,
      rand()
    )
  }

  function emitEmber(s) {
    const p = randomParcel(s)
    if (!p) return
    const angle = rand() * TAU
    const cs = Math.cos(angle)
    const sn = Math.sin(angle)
    const sx = p.lx * cs + p.vx * sn
    const sy = p.ly * cs + p.vy * sn
    const sz = p.lz * cs + p.vz * sn
    const px = p.cx + sx * p.radius * (0.94 + rand() * 0.72)
    const pz = p.cz + sz * p.radius * (0.94 + rand() * 0.72)
    const py = Math.max(s.floorY + 0.025, p.cy + sy * p.radius * (0.94 + rand() * 0.72))
    const speed = s.speed * (0.25 + 0.58 * rand()) * (1 - p.t * 0.55)
    const spread = p.radius * (1.65 + rand() * 2.8)
    const gold = rand() < 0.18
    ribbons.spawn(
      px, py, pz,
      s.direction.x * speed + sx * spread,
      s.direction.y * speed + sy * spread + p.radius * (0.85 + 2.1 * rand()),
      s.direction.z * speed + sz * spread,
      gold ? s.emr * 1.25 : s.emr,
      gold ? s.emg * 1.05 : s.emg,
      gold ? s.emb * 0.55 : s.emb,
      (0.046 + rand() * 0.074) * Math.sqrt(Math.max(0.04, p.radius)),
      0.016 + rand() * 0.065,
      0.32 + rand() * 0.43,
      s.floorY + 0.015,
      rand()
    )
  }

  /* ── 单束火流推进 ───────────────────────────────────────────────── */

  function updateStream(s, dt) {
    s.time += dt

    if (s.emitting) {
      s.emitTime += dt
      const step = Math.floor(s.emitTime / s.interval)
      const maxReleases =
        s.kind === 'burst' ? Math.ceil(s.duration / s.interval) : Number.POSITIVE_INFINITY
      const target = Math.min(step, maxReleases)
      while (s.releases < target) {
        const idx = s.releases
        // 回填释放时刻，保证不同帧率下燃料团密度 / 头部推进完全一致
        releaseParcel(s, idx, s.time - (target - 1 - idx) * s.interval)
        s.releases++
      }
      if (s.kind === 'burst' && s.emitTime >= s.duration) s.emitting = false
    }

    // 喷口引燃锥：点火时快速张满（50 ms），熄火时自然收束（250 ms）
    if (s.emitting) {
      s.ignite = Math.min(1, s.ignite + dt / 0.05)
    } else if (s.ignite > 0) {
      s.ignite = Math.max(0, s.ignite - dt / 0.25)
    }

    for (let i = 0; i < PARCELS; i++) {
      const p = s.parcels[i]
      p.drawn = false
      if (!p.alive) continue
      advanceParcel(s, p)
      if (!p.alive) continue
      if (s.burnLife > 0 && s.time >= s.nextBurn && p.t > 0.35 && p.t < 0.55 + 0.4 * p.seed) {
        igniteGround(s, p)
      }
    }

    // 火星 / 烟炱发射（帧率无关的债务累积）
    const weight = s.emitting ? s.intensity : 0
    if (weight > 0) {
      s.smokeDebt += dt * s.smokeRate * weight
      s.sparkDebt += dt * s.sparkRate * weight
      while (s.smokeDebt >= 1) {
        s.smokeDebt -= 1
        emitSoot(s)
      }
      while (s.sparkDebt >= 1) {
        s.sparkDebt -= 1
        emitEmber(s)
      }
    }
  }

  /* ── 帧更新 ─────────────────────────────────────────────────────── */

  function update(dt) {
    if (disposed) return
    const step = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0))
    clock.value += step

    fire.begin()
    for (let i = 0; i < streams.length; i++) {
      const s = streams[i]
      if (!s.active) continue
      updateStream(s, step)

      // 地面余火（最冷，先画）
      drawGroundBurns(s, step)

      // 燃料团：先冷后热（按释放顺序绘制，最热的最后叠加）
      for (let a = 0; a < PARCELS; a++) {
        let best = -1
        for (let i = 0; i < PARCELS; i++) {
          const p = s.parcels[i]
          if (!p.alive || p.drawn) continue
          if (best === -1 || p.releasedAt < s.parcels[best].releasedAt) best = i
        }
        if (best === -1) break
        const p = s.parcels[best]
        p.drawn = true
        drawParcel(s, p)
      }

      // 喷口引燃锥（最热，最后绘制）
      drawNozzle(s)

      // 火光提示（供父模块点光池脉冲，本模块不创建任何灯光）
      let lx = s.origin.x + s.direction.x * s.range * 0.35
      let ly = s.origin.y + s.direction.y * s.range * 0.35
      let lz = s.origin.z + s.direction.z * s.range * 0.35
      let bestT = 99
      for (let i = 0; i < PARCELS; i++) {
        const p = s.parcels[i]
        if (!p.alive) continue
        const dev = Math.abs(p.t - 0.5)
        if (dev < bestT) {
          bestT = dev
          lx = p.cx
          ly = p.cy
          lz = p.cz
        }
      }
      // 地面余火仍在燃烧时维持 0.24x 柔和余光
      let burnPower = 0
      for (let i = 0; i < PATCHES; i++) {
        const patch = s.patches[i]
        if (!patch.active) continue
        const fuel = 1 - smoothstep(patch.age / s.burnLife, 0.12, 1)
        if (fuel > burnPower) {
          burnPower = fuel
          lx = patch.x
          ly = patch.y + patch.size * 0.4
          lz = patch.z
        }
      }
      s.lightX = lx
      s.lightY = ly
      s.lightZ = lz
      s.lightPower = s.emitting
        ? s.intensity * (1 + 0.12 * Math.sin(s.time * 76))
        : Math.max(s.ignite, burnPower) * 0.24

      // 火流彻底冷却后回收该束
      if (!s.emitting && s.ignite <= 0.001) {
        let alive = false
        for (let i = 0; i < PARCELS; i++) if (s.parcels[i].alive) alive = true
        for (let i = 0; i < PATCHES; i++) if (s.patches[i].active) alive = true
        if (!alive) {
          resetStream(s)
          continue
        }
      }
    }
    fire.commit()
    soot.update(step)
    ribbons.update(step)
    decals.update(step)
  }

  /* ── 预热（避免战斗中首次绘制时的着色器编译卡顿） ─────────────── */

  function prewarm(renderer, cam = camera) {
    if (disposed || !renderer?.compile || !cam) return
    const meshes = group.children.filter((c) => c.isMesh)
    const prevVisible = meshes.map((m) => m.visible)
    const prevCounts = meshes.map((m) => m.geometry.instanceCount)
    try {
      for (let i = 0; i < meshes.length; i++) {
        meshes[i].visible = true
        meshes[i].geometry.instanceCount = Math.max(1, prevCounts[i])
      }
      renderer.compile(scene, cam)
    } catch {
      // 忽略 WebGL 上下文之外的局部预热失败
    } finally {
      for (let i = 0; i < meshes.length; i++) {
        meshes[i].visible = prevVisible[i]
        meshes[i].geometry.instanceCount = prevCounts[i]
      }
    }
  }

  /* ── 清空 / 释放 ────────────────────────────────────────────────── */

  function reset() {
    if (disposed) return
    for (let i = 0; i < streams.length; i++) resetStream(streams[i])
    serial = 0
    fire.clear()
    soot.clear()
    ribbons.clear()
    decals.clear()
  }

  function dispose() {
    if (disposed) return
    reset()
    disposed = true
    fire.dispose()
    soot.dispose()
    ribbons.dispose()
    decals.dispose()
    scene?.remove?.(group)
  }

  /* ── 审计 ───────────────────────────────────────────────────────── */

  // 父模块点光池脉冲提示（零分配：复用同一个对象，逐帧可安全调用）
  const lightHint = { x: 0, y: 0, z: 0, intensity: 0, colorHex: MID_HEX }

  function sampleLightHint() {
    let lx = 0
    let ly = 0
    let lz = 0
    let lp = 0
    for (let i = 0; i < streams.length; i++) {
      const s = streams[i]
      if (!s.active) continue
      if (s.lightPower > lp) {
        lp = s.lightPower
        lx = s.lightX
        ly = s.lightY
        lz = s.lightZ
      }
    }
    lightHint.x = lx
    lightHint.y = ly
    lightHint.z = lz
    lightHint.intensity = lp
    return lightHint
  }

  function getAudit() {
    let bursts = 0
    let streamsActive = 0
    let lx = 0
    let ly = 0
    let lz = 0
    let lp = 0
    for (let i = 0; i < streams.length; i++) {
      const s = streams[i]
      if (!s.active) continue
      streamsActive++
      if (s.kind === 'burst') bursts++
      if (s.lightPower > lp) {
        lp = s.lightPower
        lx = s.lightX
        ly = s.lightY
        lz = s.lightZ
      }
    }
    const active = fire.count + soot.count + ribbons.count + decals.count
    return {
      active,
      bursts,
      zeroAlloc: true,
      streams: streamsActive,
      fire: fire.count,
      soot: soot.count,
      embers: ribbons.count,
      decals: decals.count,
      drawCalls: (fire.count > 0 ? 1 : 0) + (soot.count > 0 ? 1 : 0) + (ribbons.count > 0 ? 1 : 0) + (decals.count > 0 ? 1 : 0),
      // 父模块点光池脉冲提示（本模块绝不创建灯光）
      lightHint: sampleLightHint()
    }
  }

  return {
    group,
    setStream,
    burst,
    update,
    prewarm,
    reset,
    dispose,
    getAudit,
    sampleLightHint
  }
}

export default createFlamethrowerStream
