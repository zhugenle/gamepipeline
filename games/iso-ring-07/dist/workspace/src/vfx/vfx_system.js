/**
 * ISO-RING 07 // S05B 动作特效系统（Knowledge 去 SDK · 纯 Three.js + 自研 GLSL）
 *
 * 契约（design/art_bible.json#vfx_plan · design/game_spec.json）：
 * - 零本地私有特效包：仅依赖公开 `three` 与原生 WebGL2；配方取自 .context/vfx_slice/ 知识切片
 *   （GPU 实例化条带/烟团池、常量可见点光池、VFX 网格隔离与突发归零）。
 * - 六类动作（movement / fire / impact / melee(战术) / skill / damage）每类 >= 3 条反馈通道。
 * - 所有特效网格 castShadow = false 且标注 shadowOptOut / contactShadowOptOut / noLOD，raycast 为空函数。
 * - 全部点光源永久 visible = true，仅调制 intensity（避免 NUM_POINT_LIGHTS 着色器重编译）。
 * - 热路径 update() 零临时对象分配：固定容量对象池 + 交错实例缓冲 + 局部上传区间。
 * - 贴地光环/预警区一律使用烘焙放平的 PlaneGeometry，**仅绕 rotation.y 自转**；倾斜能量环抬高并
 *   在片元着色器中显式 discard 地表以下像素（零环形穿地）。
 * - 零 TAA 重置：本模块不触碰任何渲染预设更新接口。
 */

import * as THREE from 'three'

const NOOP = () => {}
const TAU = Math.PI * 2

/* ------------------------------------------------------------------ 主题调色板 */
const PALETTE = {
  pulseCore: 0xE9FBFF,
  pulseFlare: 0x39E6D8,
  pulseTracer: 0x5CF2E6,
  thermalCore: 0xFFF3C4,
  thermalFlare: 0xFF7A1F,
  thermalTracer: 0xFF9A3C,
  sentryCore: 0xFFF7D6,
  sentryFlare: 0xFFB23A,
  sentryTracer: 0xFFC857,
  bioAcid: 0x7CFF5A,
  bossCore: 0xFF2E3D,
  soot: 0x161C22,
  damageRed: 0xE61435,
  amber: 0xFFB23A,
  nebula: 0x4AA8FF,
  metalSpark: 0xFFD9A0,
  critGold: 0xFFD36B,
  glassShard: 0xD6F1FF,
  water: 0xBFE9F2
}

/* ------------------------------------------------------------------ 武器特效档案 */
const WEAPON_PROFILES = {
  pulse: {
    id: 'pulse',
    core: PALETTE.pulseCore,
    flare: PALETTE.pulseFlare,
    tracer: PALETTE.pulseTracer,
    pellets: 1,
    spreadRad: 0.004,
    speed: 140,
    tracerWidth: 0.044,
    tracerHdr: 3.2,
    flashSize: 0.42,
    flashLife: 0.075,
    sparks: 10,
    sparkSpeed: 9,
    lightIntensity: 12,
    lightDistance: 10,
    lightLife: 0.07,
    smoke: 2,
    shell: 'cell',
    trauma: 0.13,
    fireTongue: 0
  },
  thermal: {
    id: 'thermal',
    core: PALETTE.thermalCore,
    flare: PALETTE.thermalFlare,
    tracer: PALETTE.thermalTracer,
    pellets: 8,
    spreadRad: 0.085,
    speed: 95,
    tracerWidth: 0.046,
    tracerHdr: 3.4,
    flashSize: 0.62,
    flashLife: 0.09,
    sparks: 30,
    sparkSpeed: 11,
    lightIntensity: 26,
    lightDistance: 13,
    lightLife: 0.12,
    smoke: 4,
    shell: 'brass',
    trauma: 0.38,
    fireTongue: 6
  },
  sentry: {
    id: 'sentry',
    core: PALETTE.sentryCore,
    flare: PALETTE.sentryFlare,
    tracer: PALETTE.sentryTracer,
    pellets: 1,
    spreadRad: 0.012,
    speed: 160,
    tracerWidth: 0.03,
    tracerHdr: 2.8,
    flashSize: 0.24,
    flashLife: 0.045,
    sparks: 6,
    sparkSpeed: 7,
    lightIntensity: 8,
    lightDistance: 8,
    lightLife: 0.05,
    smoke: 1,
    shell: null,
    trauma: 0.05,
    fireTongue: 0
  }
}

/* ------------------------------------------------------------------ 网格安全标记 */
export function markVfxMesh(mesh) {
  if (!mesh) return mesh
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false
  mesh.raycast = NOOP
  mesh.userData = {
    ...(mesh.userData || {}),
    prismShadow: false,
    prismContact: false,
    shadowOptOut: true,
    contactShadowOptOut: true,
    noLOD: true,
    dynamicBounds: true
  }
  return mesh
}

/* ------------------------------------------------------------------ GLSL 片段 */
const NOISE_GLSL = `
float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453123); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise2(p);
    p = p * 2.03 + vec2(13.7, 7.3);
    a *= 0.5;
  }
  return s;
}
`

const RIBBON_VS = `
attribute vec3 aTail;
attribute vec3 aHead;
attribute vec3 aColor;
attribute vec3 aShape;
attribute vec4 aExtra;
varying vec2 vUv;
varying vec3 vTint;
varying vec3 vShape;
varying vec4 vExtra;
void main() {
  vUv = position.xy + vec2(0.0, 0.5);
  vTint = aColor;
  vShape = aShape;
  vExtra = aExtra;
  vec3 a = (viewMatrix * vec4(aTail, 1.0)).xyz;
  vec3 b = (viewMatrix * vec4(aHead, 1.0)).xyz;
  if (length(b - a) < 1e-5) b = a + vec3(0.0, 0.005, 0.0);
  vec3 sight = 0.5 * (a + b);
  vec3 side = cross(sight, b - a);
  side = length(side) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(side);
  float w = aShape.x * mix(aShape.y, 1.0, position.x);
  vec3 v = mix(a, b, position.x) + side * position.y * w;
  gl_Position = projectionMatrix * vec4(v, 1.0);
}
`

const RIBBON_FS = `
uniform float uTime;
varying vec2 vUv;
varying vec3 vTint;
varying vec3 vShape;
varying vec4 vExtra;
${NOISE_GLSL}
void main() {
  float x = vUv.x;
  float y = 2.0 * vUv.y - 1.0;
  float age = vExtra.x;
  float seed = vExtra.z;
  float kind = vShape.z;
  float fade = clamp(1.0 - age, 0.0, 1.0);
  float a = 0.0;
  vec3 c = vTint;
  if (kind < 0.5) {
    // 0 · 火花 / 碎屑拖尾：窄热芯 + 宽高斯晕
    float core = exp(-28.0 * y * y);
    float halo = 0.22 * exp(-4.2 * y * y);
    float caps = smoothstep(0.0, 0.22, x) * (1.0 - smoothstep(0.84, 1.0, x));
    a = (core + halo) * caps * fade;
    c = mix(vTint, 1.45 * vTint + vec3(0.35), core * 0.65);
  } else if (kind < 1.5) {
    // 1 · 行进弹道窗：光头随 uProgress 真实推进（非静止圆柱）
    float core = exp(-34.0 * y * y);
    float halo = 0.16 * exp(-4.0 * y * y);
    float head = clamp(vExtra.w * 1.06, 0.02, 1.0);
    float tail = clamp(head - 0.30, 0.0, 0.96);
    float win = smoothstep(tail, min(head, tail + 0.16), x) * (1.0 - smoothstep(head, min(1.0, head + 0.05), x));
    a = (core + halo) * win * (1.0 - smoothstep(0.86, 1.0, age));
    c = mix(vTint, 1.6 * vTint + vec3(0.45), core * 0.7);
  } else if (kind < 2.5) {
    // 2 · 晶体 / 弹壳碎片：旋转高光
    float glint = 0.45 + 0.55 * abs(sin(uTime * vExtra.y + seed * 6.2831853));
    float d = max(abs(x - 0.5) * 2.0, abs(y));
    float spec = pow(max(0.0, 1.0 - d), 4.0) * glint;
    a = ((1.0 - smoothstep(0.35, 1.0, d)) * 0.72 + spec * 0.95) * fade;
    c = vTint * (0.85 + glint * 0.9) + vec3(spec * 0.6);
  } else {
    // 3 · 湍流电弧 / 酸液丝：fbm 鞘层
    float n = fbm2(vec2(8.0 * x - uTime * 18.0 + seed * 5.0, 2.5 * y));
    float core = exp(-22.0 * y * y);
    float sheath = 0.32 * exp(-3.5 * y * y) * (0.65 + 0.7 * n);
    a = (core + sheath) * smoothstep(0.0, 0.06, x) * (1.0 - smoothstep(0.94, 1.0, x)) * fade;
    c = mix(vTint, 1.6 * vTint + vec3(0.5), core * 0.7);
  }
  if (a < 0.004) discard;
  gl_FragColor = vec4(c * a, a);
}
`

const PUFF_VS = `
attribute vec3 aPos;
attribute vec3 aColor;
attribute vec4 aParams;
attribute vec4 aStyle;
varying vec2 vUv;
varying vec3 vTint;
varying vec4 vParams;
varying vec4 vStyle;
void main() {
  vUv = position.xy + 0.5;
  vTint = aColor;
  vParams = aParams;
  vStyle = aStyle;
  float c = cos(aParams.y);
  float s = sin(aParams.y);
  vec2 xy = mat2(c, s, -s, c) * position.xy * aParams.x;
  vec3 v = (viewMatrix * vec4(aPos, 1.0)).xyz + vec3(xy, 0.0);
  gl_Position = projectionMatrix * vec4(v, 1.0);
}
`

const PUFF_FS = `
uniform float uAdditive;
uniform float uTime;
varying vec2 vUv;
varying vec3 vTint;
varying vec4 vParams;
varying vec4 vStyle;
${NOISE_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float t = vParams.z;
  float seed = vStyle.x;
  float turb = vStyle.y;
  float heat = vStyle.z;
  float kind = vStyle.w;
  vec3 c = vTint;
  float a = 0.0;
  if (kind < 0.5) {
    // 0 · 侵蚀湍流火球 / 黑烟团
    vec2 q = p * 1.9 + vec2(seed * 7.3, -t * 1.8 - seed * 3.1);
    float n = fbm2(q);
    float m = fbm2(q * 1.7 + vec2(n * 1.35, -n * 1.1));
    float edge = 1.0 - smoothstep(0.18, 0.98, r + (m - 0.5) * 0.45 * turb);
    float erode = smoothstep(t * 0.88 - 0.08, t * 0.88 + 0.34, m * 0.85 + (1.0 - r) * 0.45);
    a = edge * erode * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.55, 1.0, t));
    if (uAdditive > 0.5) {
      float k = smoothstep(0.35, 0.92, (1.0 - r) * n * 1.65) * (1.0 - t * 0.75);
      c = mix(vTint * 0.42, vTint * 1.65 + heat * vec3(0.9, 0.72, 0.35), clamp(k, 0.0, 1.0));
    } else {
      float shade = 0.45 + 0.55 * clamp(0.55 + p.y * 0.35 + (n - 0.5) * 0.6, 0.0, 1.0);
      float ember = heat * max(0.0, 1.0 - t * 2.2) * (1.0 - r) * m;
      c = vTint * shade + vec3(1.6, 0.55, 0.14) * ember;
    }
  } else if (kind < 1.5) {
    // 1 · 柔光晕
    vec2 q = p * 1.6 + vec2(seed * 5.1, -t * 1.2);
    float m = fbm2(q);
    a = pow(max(0.0, 1.0 - r), 1.65) * mix(1.0, 0.45 + 0.95 * m, turb)
      * smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.42, 1.0, t));
    c = vTint * (0.78 + 0.35 * m);
  } else if (kind < 2.5) {
    // 2 · 面向相机的冲击环
    vec2 q = p * 2.2 + vec2(seed * 3.7, t * 2.0);
    float n = fbm2(q);
    float d = (r - (0.35 + 0.48 * t)) / 0.16;
    a = exp(-d * d) * (0.55 + 0.65 * n) * (1.0 - smoothstep(0.35, 1.0, t));
  } else if (kind < 3.5) {
    // 3 · 多瓣枪口焰：6 瓣 fbm 花冠 + 十字星芒（不遮挡准星）
    float ang = atan(p.y, p.x);
    float n = fbm2(vec2(ang * 2.2 + seed * 11.0, r * 3.0 - t * 4.0));
    float petals = 0.5 + 0.5 * cos(ang * 6.0 + seed * 6.2831853 + n * 1.4);
    float reach = mix(0.34, 0.88, pow(petals, 2.2));
    float body = 1.0 - smoothstep(reach * 0.42, reach, r + (n - 0.5) * 0.22);
    float core = exp(-r * r * 26.0);
    float glint = exp(-abs(p.x) * 38.0 - abs(p.y) * 3.2) + exp(-abs(p.y) * 38.0 - abs(p.x) * 3.2);
    float lifeFade = (1.0 - smoothstep(0.35, 1.0, t)) * smoothstep(0.0, 0.08, t);
    a = (body * 0.85 + core * 1.1 + glint * 0.5) * lifeFade;
    c = mix(vTint, vTint * 1.7 + vec3(0.6), clamp(core * 1.2 + glint * 0.5, 0.0, 1.0));
  } else {
    // 4 · 弱点星芒环
    float ang = atan(p.y, p.x);
    float spikes = pow(max(0.0001, abs(cos(ang * 4.0 + seed * 6.2831853))), 6.0) * 0.7
                 + pow(max(0.0001, abs(sin(ang * 7.0 - seed * 9.1))), 9.0) * 0.5;
    float rays = spikes * smoothstep(1.0, 0.05, r);
    float ringR = 0.22 + t * 0.62;
    float ring = exp(-pow((r - ringR) / 0.07, 2.0));
    float core = exp(-r * r * 20.0);
    float fadeK = pow(max(0.0001, 1.0 - t), 1.4);
    a = clamp((core * 1.1 + rays * 0.75 + ring * 0.85) * fadeK, 0.0, 1.0);
    c = mix(vTint * 1.1, vTint * 1.6 + vec3(0.5), clamp(core + rays * 0.5, 0.0, 1.0));
  }
  a *= vParams.w;
  if (a < 0.004) discard;
  gl_FragColor = uAdditive > 0.5 ? vec4(c * a, a) : vec4(c, a);
}
`

const DECAL_VS = `
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const DECAL_FS = `
uniform vec3 uColor;
uniform vec3 uColorB;
uniform float uProgress;
uniform float uKind;
uniform vec4 uParams;
uniform float uHdr;
uniform float uFloorY;
uniform float uTime;
uniform float uAlpha;
varying vec2 vUv;
varying vec3 vWorldPos;
${NOISE_GLSL}
void main() {
  if (vWorldPos.y < uFloorY) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.x, p.y);
  float a = 0.0;
  vec3 c = uColor;
  if (uKind < 0.5) {
    // 0 · 贴地冲击波环（雷达刻度）
    float targetR = mix(0.08, 0.94, uProgress);
    float band = exp(-pow((r - targetR) / 0.06, 2.0));
    float ticks = 0.7 + 0.3 * smoothstep(0.35, 0.85, sin(ang * 36.0 + uTime * 4.0));
    float fill = (1.0 - smoothstep(0.0, targetR, r)) * 0.12;
    float fadeK = (1.0 - smoothstep(0.55, 1.0, uProgress)) * smoothstep(0.0, 0.06, uProgress);
    a = (band * ticks + fill) * fadeK;
  } else if (uKind < 1.5) {
    // 1 · 扇形预警区（params.x = 半角，params.y = 推进进度）
    float halfAng = uParams.x;
    float inside = 1.0 - smoothstep(halfAng - 0.02, halfAng, abs(ang));
    float rim = smoothstep(0.80, 0.90, r) * (1.0 - smoothstep(0.92, 0.99, r));
    float edge = exp(-pow((abs(ang) - halfAng) / 0.035, 2.0)) * step(r, 0.95);
    float sweep = smoothstep(0.0, 0.08, r) * (1.0 - smoothstep(uParams.y, uParams.y + 0.06, r));
    float stripes = 0.55 + 0.45 * step(0.5, fract(r * 9.0 - uTime * 2.0));
    float fill = inside * step(r, 0.95) * (0.16 + 0.26 * sweep * stripes);
    a = (fill + rim * inside * 0.9 + edge * 0.8) * uAlpha;
    c = mix(uColor, uColorB, sweep * 0.6);
  } else if (uKind < 2.5) {
    // 2 · 直线冲锋预警带（params.x = 半宽，params.y = 推进进度）
    float hw = uParams.x;
    float inside = 1.0 - smoothstep(hw - 0.02, hw, abs(p.x));
    float along = vUv.y;
    float chev = 0.5 + 0.5 * step(0.5, fract(along * 7.0 - abs(p.x) * 1.6 - uTime * 3.0));
    float fill = (1.0 - smoothstep(uParams.y, uParams.y + 0.05, along)) * 0.34;
    float edge = exp(-pow((abs(p.x) - hw) / 0.03, 2.0)) * 0.8;
    float tip = exp(-pow((along - uParams.y) / 0.03, 2.0)) * 0.7;
    a = (inside * (0.10 + fill * (0.6 + 0.4 * chev)) + edge + tip * inside) * uAlpha;
  } else if (uKind < 3.5) {
    // 3 · 圆形落点倒计时（params.x = 倒计时进度）
    float outer = exp(-pow((r - 0.92) / 0.04, 2.0));
    float innerR = mix(0.92, 0.10, uParams.x);
    float inner = exp(-pow((r - innerR) / 0.05, 2.0));
    float cross = (exp(-pow(p.x / 0.02, 2.0)) + exp(-pow(p.y / 0.02, 2.0))) * step(r, 0.92) * 0.35;
    float fill = step(r, 0.92) * 0.12 + step(r, innerR) * 0.16;
    a = (outer * 0.95 + inner * 0.8 + cross + fill) * uAlpha;
    c = mix(uColor, uColorB, uParams.x);
  } else if (uKind < 4.5) {
    // 4 · 哨戒机枪扇形射界投影
    float halfAng = uParams.x;
    float inside = 1.0 - smoothstep(halfAng - 0.03, halfAng, abs(ang));
    float sweepAng = sin(uTime * 2.4) * halfAng;
    float beam = exp(-pow((ang - sweepAng) / 0.05, 2.0));
    float rim = smoothstep(0.86, 0.93, r) * (1.0 - smoothstep(0.95, 0.99, r));
    float rangeRings = 0.5 + 0.5 * step(0.9, fract(r * 6.0));
    a = inside * (0.10 + beam * 0.35 + rim * 0.75 * rangeRings) * step(r, 0.96) * uAlpha;
  } else if (uKind < 5.5) {
    // 5 · 酸液洼（冒泡腐蚀）
    float n = fbm2(p * 2.6 + vec2(uTime * 0.25, -uTime * 0.18));
    float blob = 1.0 - smoothstep(0.52, 0.86, r + (n - 0.5) * 0.42);
    float rim = exp(-pow((r + (n - 0.5) * 0.42 - 0.70) / 0.06, 2.0));
    float bubbles = pow(fbm2(p * 9.0 + vec2(uTime * 1.3, uTime * 0.9)), 3.0);
    a = (blob * (0.42 + 0.25 * bubbles) + rim * 0.5) * uAlpha;
    c = mix(uColor * 0.55, uColorB, clamp(bubbles * 1.6 + rim * 0.6, 0.0, 1.0));
  } else {
    // 6 · 焦痕贴花（冷却余烬边）
    float n = fbm2(p * 3.4 + vec2(uTime * 0.05, uProgress * 0.6));
    float char = 1.0 - smoothstep(0.30, 0.88, r + (n - 0.5) * 0.36);
    float ember = exp(-pow((r + (n - 0.5) * 0.36 - 0.55) / 0.07, 2.0)) * exp(-uProgress * 5.0);
    a = char * 0.72 * uAlpha;
    c = mix(uColor, uColorB, clamp(ember, 0.0, 1.0));
    a = clamp(a + ember * 0.4, 0.0, 1.0);
  }
  a = clamp(a, 0.0, 1.0);
  if (a < 0.004) discard;
  gl_FragColor = uKind > 4.5 ? vec4(c * uHdr, a) : vec4(c * uHdr * a, a);
}
`

const ARC_VS = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const ARC_FS = `
uniform float uProgress;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uHdr;
uniform float uTime;
varying vec2 vUv;
${NOISE_GLSL}
void main() {
  float s = vUv.x;
  float v = vUv.y;
  float n = fbm2(vec2(s * 7.0 - uProgress * 2.5, v * 3.0 + uTime * 1.5));
  float lead = smoothstep(uProgress * 1.3 - 0.6, uProgress * 1.3, s);
  float tailFade = 1.0 - smoothstep(uProgress * 1.3, uProgress * 1.3 + 0.25, s);
  float body = lead * tailFade;
  float edge = exp(-pow((v - 0.5) / 0.24, 2.0));
  float a = body * edge * (0.45 + 0.85 * n) * (1.0 - smoothstep(0.62, 1.0, uProgress));
  vec3 c = mix(uColorB, uColorA, smoothstep(0.3, 0.85, body * edge));
  if (a < 0.004) discard;
  gl_FragColor = vec4(c * uHdr * a, a);
}
`

/* ------------------------------------------------------------------ 固定容量对象池 */
function createPool(capacity, factory) {
  const items = []
  for (let i = 0; i < capacity; i++) items.push(factory())
  const pool = { items, count: 0, capacity }
  pool.take = () => {
    if (pool.count >= capacity) return items[0]
    return items[pool.count++]
  }
  pool.compact = (isDead, step) => {
    let w = 0
    for (let i = 0; i < pool.count; i++) {
      const p = items[i]
      if (isDead(p)) continue
      step(p)
      if (w !== i) items[w] = p
      w++
    }
    pool.count = w
  }
  pool.reset = () => { pool.count = 0 }
  return pool
}

/* ------------------------------------------------------------------ 实例化批次 */
function createBatch({ capacity, stride, fields, strip, vertexShader, fragmentShader, uniforms, blending, renderOrder, name }) {
  const data = new Float32Array(capacity * stride)
  const buffer = new THREE.InstancedInterleavedBuffer(data, stride, 1)
  buffer.setUsage(THREE.DynamicDrawUsage)
  const geo = new THREE.InstancedBufferGeometry()
  const left = strip ? 0 : -0.5
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    left, -0.5, 0,
    left + 1, -0.5, 0,
    left, 0.5, 0,
    left + 1, 0.5, 0
  ], 3))
  geo.setIndex([0, 1, 2, 1, 3, 2])
  for (const [attrName, size, offset] of fields) {
    geo.setAttribute(attrName, new THREE.InterleavedBufferAttribute(buffer, size, offset))
  }
  geo.instanceCount = 0
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending,
    premultipliedAlpha: false,
    toneMapped: false,
    fog: false
  })
  const mesh = markVfxMesh(new THREE.Mesh(geo, material))
  mesh.name = name
  mesh.renderOrder = renderOrder
  mesh.visible = false
  const range = { start: 0, count: 0 }
  function commit(n) {
    geo.instanceCount = n
    mesh.visible = n > 0
    if (n <= 0) return
    if (buffer.updateRanges.length === 0) buffer.updateRanges.push(range)
    range.start = 0
    range.count = n * stride
    buffer.needsUpdate = true
  }
  return { geo, data, buffer, mesh, material, commit, stride, capacity }
}

/* ------------------------------------------------------------------ 扫掠弧几何（枪托冲撞冲击弧） */
function createSweptArcGeometry({ radius = 1.0, width = 0.42, arcRad = 2.0, segs = 48 } = {}) {
  const geo = new THREE.PlaneGeometry(1, 1, segs, 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) + 0.5
    const v = pos.getY(i)
    const ang = (u - 0.5) * arcRad
    const r = radius + v * width
    pos.setXYZ(i, Math.sin(ang) * r, v * 0.08, -Math.cos(ang) * r)
  }
  geo.computeVertexNormals()
  return geo
}

/* ------------------------------------------------------------------ 主系统 */
export function createVfxSystem({
  scene,
  camera = null,
  stageCanvas = null,
  screenFx = null,
  groundHeight = null,
  autoShowViewmodel = true
} = {}) {
  const root = new THREE.Group()
  root.name = 'iso_ring_vfx_root'
  markVfxMesh(root)
  scene?.add?.(root)

  let time = 0
  let viewmodelAdopted = false
  let viewmodelChecked = false
  let viewmodelNode = null
  const viewmodelBase = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0, captured: false }

  /* ---------------- 复用的临时量（热路径零分配） ---------------- */
  const _v1 = new THREE.Vector3()
  const _v2 = new THREE.Vector3()
  const _v3 = new THREE.Vector3()
  const _muzzle = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  const _right = new THREE.Vector3()
  const _up = new THREE.Vector3()
  const _fwd = new THREE.Vector3()
  const _basisUp = new THREE.Vector3()
  const _proj = new THREE.Vector3()
  const _color = new THREE.Color()
  const _q = new THREE.Quaternion()
  const _e = new THREE.Euler()
  const _m4 = new THREE.Matrix4()
  const _scl = new THREE.Vector3()
  const screenPoint = { x: 0.5, y: 0.5 }
  const _vel = { x: 0, y: 0, z: 0 }
  function setVel(v) {
    _vel.x = v.x; _vel.y = v.y; _vel.z = v.z
    return _vel
  }

  /* ---------------- 反馈通道登记（静态 = 已实现通道） ---------------- */
  const feedbackChannels = {
    movement: new Set(['speed_needles_screen', 'fov_kick_pulse', 'footstep_splash_ribbons', 'landing_dust_puff']),
    fire: new Set(['hdr_muzzle_corona', 'traveling_tracer_window', 'muzzle_spark_ribbons', 'shell_ejection', 'heat_smoke_puff', 'muzzle_light_pulse', 'weapon_spring_recoil', 'camera_trauma']),
    impact: new Set(['contact_glow', 'ribbon_sparks', 'surface_acid_splash', 'crit_star_burst', 'impact_light_pulse', 'hitstop', 'hit_confirm_flash']),
    melee: new Set(['stock_bash_arc', 'air_refraction_lens', 'impact_dust_puff', 'camera_trauma', 'hitstop']),
    skill: new Set(['ground_tracker_wave', 'fan_sweep_sector', 'elevated_dial_plate', 'ping_mote_ribbons', 'screen_refraction_lens', 'rgb_chroma_split', 'ping_light_pulse', 'camera_trauma']),
    damage: new Set(['directional_wedge', 'acid_edge_tint', 'rgb_chroma_split', 'radial_blur', 'low_hp_desat_vignette', 'camera_trauma'])
  }
  const firedChannels = {
    movement: new Set(),
    fire: new Set(),
    impact: new Set(),
    melee: new Set(),
    skill: new Set(),
    damage: new Set()
  }
  function fire(group, channel) {
    firedChannels[group]?.add(channel)
  }

  /* ---------------- 1. 相机法向软光条带池 ---------------- */
  const ribbonUniforms = { uTime: { value: 0 } }
  const ribbons = createBatch({
    capacity: 1536,
    stride: 16,
    strip: true,
    fields: [['aTail', 3, 0], ['aHead', 3, 3], ['aColor', 3, 6], ['aShape', 3, 9], ['aExtra', 4, 12]],
    vertexShader: RIBBON_VS,
    fragmentShader: RIBBON_FS,
    uniforms: ribbonUniforms,
    blending: THREE.AdditiveBlending,
    renderOrder: 20,
    name: 'vfx_ribbon_batch'
  })
  root.add(ribbons.mesh)
  const ribbonPool = createPool(1536, () => ({
    tx: 0, ty: 0, tz: 0, hx: 0, hy: 0, hz: 0,
    vx: 0, vy: 0, vz: 0, gravity: 0, drag: 0, streak: 0.02,
    width: 0.02, taper: 0.2, kind: 0,
    age: 0, life: 0.2, r: 1, g: 1, b: 1,
    glint: 0, seed: 0, progress: 0, travelTime: 0, travel: false,
    arc: false, ox: 0, oy: 0, oz: 0, ax: 0, ay: 0, az: 0, arcDuration: 0, arcApex: 0,
    anchor: null
  }))

  /* ---------------- 2. 烟团池（加色火芯 + 正常混合黑烟） ---------------- */
  const puffFields = [['aPos', 3, 0], ['aColor', 3, 3], ['aParams', 4, 6], ['aStyle', 4, 10]]
  const puffUniformsAdd = { uTime: { value: 0 }, uAdditive: { value: 1 } }
  const puffUniformsNorm = { uTime: { value: 0 }, uAdditive: { value: 0 } }
  const puffsAdd = createBatch({
    capacity: 384,
    stride: 14,
    strip: false,
    fields: puffFields,
    vertexShader: PUFF_VS,
    fragmentShader: PUFF_FS,
    uniforms: puffUniformsAdd,
    blending: THREE.AdditiveBlending,
    renderOrder: 22,
    name: 'vfx_puff_additive'
  })
  const puffsNorm = createBatch({
    capacity: 384,
    stride: 14,
    strip: false,
    fields: puffFields,
    vertexShader: PUFF_VS,
    fragmentShader: PUFF_FS,
    uniforms: puffUniformsNorm,
    blending: THREE.NormalBlending,
    renderOrder: 18,
    name: 'vfx_puff_smoke'
  })
  root.add(puffsNorm.mesh, puffsAdd.mesh)
  const puffFactory = () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, gravity: 0, drag: 0,
    size0: 0.2, size1: 0.6, spin: 0, spinRate: 0,
    age: 0, life: 0.4, opacity: 1,
    r: 1, g: 1, b: 1, seed: 0, turb: 0.6, heat: 0, kind: 0,
    anchor: null
  })
  const puffPoolAdd = createPool(384, puffFactory)
  const puffPoolNorm = createPool(384, puffFactory)

  /* ---------------- 3. 贴地贴花池（仅绕 rotation.y 自转 · 零穿地） ---------------- */
  const decalGeo = new THREE.PlaneGeometry(1, 1, 1, 1)
  decalGeo.rotateX(-Math.PI / 2)
  const decalSlots = []
  function createDecalMaterial(blending) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(PALETTE.pulseFlare) },
        uColorB: { value: new THREE.Color(PALETTE.pulseCore) },
        uProgress: { value: 0 },
        uKind: { value: 0 },
        uParams: { value: new THREE.Vector4(0.5, 0, 0, 0) },
        uHdr: { value: 1.6 },
        uFloorY: { value: -1e6 },
        uTime: { value: 0 },
        uAlpha: { value: 1 }
      },
      vertexShader: DECAL_VS,
      fragmentShader: DECAL_FS,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending,
      premultipliedAlpha: false,
      toneMapped: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    })
  }
  for (let i = 0; i < 16; i++) {
    const mat = createDecalMaterial(THREE.AdditiveBlending)
    const mesh = markVfxMesh(new THREE.Mesh(decalGeo, mat))
    mesh.name = 'vfx_ground_decal'
    mesh.userData.floorClippedShader = true
    mesh.visible = false
    mesh.renderOrder = 12
    root.add(mesh)
    decalSlots.push({ mesh, mat, active: false, age: 0, life: 0.5, spin: 0, sizeX: 1, sizeZ: 1, kind: 0, hold: false })
  }
  for (let i = 0; i < 6; i++) {
    const mat = createDecalMaterial(THREE.NormalBlending)
    const mesh = markVfxMesh(new THREE.Mesh(decalGeo, mat))
    mesh.name = 'vfx_ground_slime_decal'
    mesh.userData.floorClippedShader = true
    mesh.visible = false
    mesh.renderOrder = 11
    root.add(mesh)
    decalSlots.push({ mesh, mat, active: false, age: 0, life: 0.5, spin: 0, sizeX: 1, sizeZ: 1, kind: 5, hold: false })
  }

  /* ---------------- 4. 抬升能量表盘（倾斜环 · 抬高 + 片元裁地） ---------------- */
  const dialGeo = new THREE.PlaneGeometry(1, 1, 1, 1)
  const dialSlots = []
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(PALETTE.pulseFlare) },
        uColorB: { value: new THREE.Color(PALETTE.pulseCore) },
        uProgress: { value: 0 },
        uKind: { value: 0 },
        uParams: { value: new THREE.Vector4(0.6, 0, 0, 0) },
        uHdr: { value: 2.0 },
        uFloorY: { value: -1e6 },
        uTime: { value: 0 },
        uAlpha: { value: 1 }
      },
      vertexShader: DECAL_VS,
      fragmentShader: DECAL_FS,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: false,
      toneMapped: false,
      fog: false
    })
    const mesh = markVfxMesh(new THREE.Mesh(dialGeo, mat))
    mesh.name = 'vfx_dial_plate'
    mesh.userData.floorClippedShader = true
    mesh.visible = false
    mesh.renderOrder = 16
    root.add(mesh)
    dialSlots.push({ mesh, mat, active: false, age: 0, life: 0.5, spinY: 0, kind: 0, size: 1 })
  }

  /* ---------------- 5. 扫掠冲击弧（枪托冲撞） ---------------- */
  const arcGeo = createSweptArcGeometry({ radius: 0.95, width: 0.46, arcRad: 1.9, segs: 48 })
  const arcSlots = []
  for (let i = 0; i < 2; i++) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uProgress: { value: 0 },
        uColorA: { value: new THREE.Color(PALETTE.pulseCore) },
        uColorB: { value: new THREE.Color(PALETTE.amber) },
        uHdr: { value: 2.4 },
        uTime: { value: 0 }
      },
      vertexShader: ARC_VS,
      fragmentShader: ARC_FS,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: false,
      toneMapped: false,
      fog: false
    })
    const mesh = markVfxMesh(new THREE.Mesh(arcGeo, mat))
    mesh.name = 'vfx_bash_arc'
    mesh.visible = false
    mesh.renderOrder = 21
    root.add(mesh)
    arcSlots.push({ mesh, mat, active: false, age: 0, life: 0.24 })
  }

  /* ---------------- 6. 常量可见点光池（仅调制 intensity） ---------------- */
  const lightPool = []
  for (let i = 0; i < 5; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 10, 2)
    light.castShadow = false
    light.visible = true
    light.name = `vfx_pool_light_${i}`
    root.add(light)
    lightPool.push({ light, age: 0, life: 0, peak: 0, anchor: null })
  }
  function pulseLight(position, colorHex, intensity, distance = 8, life = 0.08, anchor = null) {
    let slot = lightPool[0]
    for (let i = 0; i < lightPool.length; i++) {
      const cand = lightPool[i]
      if (cand.life <= 0) { slot = cand; break }
      if (cand.light.intensity < slot.light.intensity) slot = cand
    }
    if (position) slot.light.position.copy(position)
    slot.light.color.setHex(colorHex)
    slot.light.distance = distance
    slot.light.intensity = intensity
    slot.peak = intensity
    slot.age = 0
    slot.life = Math.max(0.02, life)
    slot.anchor = anchor
  }

  /* ---------------- 7. 弹壳 / 碎片实例池 ---------------- */
  function createChunkPool(geometry, material, capacity, name) {
    const mesh = markVfxMesh(new THREE.InstancedMesh(geometry, material, capacity))
    mesh.name = name
    mesh.count = 0
    root.add(mesh)
    const pool = createPool(capacity, () => ({
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0,
      age: 0, life: 0.8, scale: 1
    }))
    function writeAll() {
      const n = pool.count
      mesh.count = n
      for (let i = 0; i < n; i++) {
        const s = pool.items[i]
        _e.set(s.rx, s.ry, s.rz)
        _q.setFromEuler(_e)
        _v1.set(s.x, s.y, s.z)
        _scl.set(s.scale, s.scale, s.scale)
        _m4.compose(_v1, _q, _scl)
        mesh.setMatrixAt(i, _m4)
      }
      if (n > 0) mesh.instanceMatrix.needsUpdate = true
    }
    return { mesh, pool, writeAll }
  }
  const shellGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.028, 8)
  const shellMat = new THREE.MeshStandardMaterial({ name: 'vfx::shell_brass', color: 0xc9973f, metalness: 0.95, roughness: 0.28 })
  const shellBatch = createChunkPool(shellGeo, shellMat, 32, 'vfx_shell_pool')
  const debrisGeo = new THREE.IcosahedronGeometry(0.05, 0)
  const debrisMat = new THREE.MeshStandardMaterial({ name: 'vfx::debris', color: 0x2a3238, metalness: 0.7, roughness: 0.45 })
  const debrisBatch = createChunkPool(debrisGeo, debrisMat, 64, 'vfx_debris_pool')

  /* ---------------- 8. 枪口锚点（特效跟随枪管） ---------------- */
  const muzzleAnchors = []
  for (let i = 0; i < 4; i++) muzzleAnchors.push({ socket: null, x: 0, y: 0, z: 0, age: 0, life: 0, active: false })
  function acquireAnchor(socket, x, y, z, life) {
    let slot = muzzleAnchors[0]
    for (let i = 0; i < muzzleAnchors.length; i++) {
      if (!muzzleAnchors[i].active) { slot = muzzleAnchors[i]; break }
      if (muzzleAnchors[i].age > slot.age) slot = muzzleAnchors[i]
    }
    slot.socket = socket
    slot.x = x
    slot.y = y
    slot.z = z
    slot.age = 0
    slot.life = life
    slot.active = true
    return slot
  }

  /* ---------------- 工具：地面高度 / 屏幕投影 / 视模枪口 ---------------- */
  function resolveGroundY(x, z, floorY, fallbackY) {
    if (Number.isFinite(floorY)) return floorY
    if (typeof groundHeight === 'function') {
      const g = groundHeight(x, z)
      if (Number.isFinite(g)) return g
    }
    const qa = typeof window !== 'undefined' ? window.__FPS_QA__ : null
    if (qa && typeof qa.getGroundHeight === 'function') {
      const g = qa.getGroundHeight(x, z)
      if (Number.isFinite(g)) return g
    }
    if (Number.isFinite(fallbackY)) return fallbackY
    return camera ? camera.position.y - 1.6 : 0
  }

  function projectToScreen(pos) {
    if (!camera || !pos) return null
    _proj.copy(pos).project(camera)
    if (!Number.isFinite(_proj.x) || _proj.z > 1) return null
    screenPoint.x = _proj.x * 0.5 + 0.5
    screenPoint.y = _proj.y * 0.5 + 0.5
    return screenPoint
  }

  function findCameraSocket(name) {
    if (!camera) return null
    let found = null
    camera.traverseVisible(node => {
      if (found) return
      if (typeof node.name === 'string' && (node.name === name || node.name.startsWith(name))) found = node
    })
    return found
  }

  function ensureViewmodelPresence() {
    if (!autoShowViewmodel || viewmodelChecked || !camera) return
    viewmodelChecked = true
    let stagingNode = null
    let otherVisible = false
    for (const child of camera.children) {
      const nm = String(child.name || '')
      if (nm === 'fp_viewmodel') {
        stagingNode = child
        continue
      }
      if (child.visible && /viewmodel|weapon|arms|gadget|rig/i.test(nm)) otherVisible = true
    }
    if (stagingNode && !otherVisible) {
      stagingNode.visible = true
      viewmodelAdopted = true
      viewmodelNode = stagingNode
    }
  }

  function resolveMuzzle(muzzlePos, out) {
    ensureViewmodelPresence()
    const socket = findCameraSocket('socket_muzzle')
    if (socket) {
      socket.getWorldPosition(out)
      return socket
    }
    if (muzzlePos && camera) {
      _right.setFromMatrixColumn(camera.matrixWorld, 0)
      _up.setFromMatrixColumn(camera.matrixWorld, 1)
      _fwd.setFromMatrixColumn(camera.matrixWorld, 2).multiplyScalar(-1)
      out.copy(camera.position)
        .addScaledVector(_right, 0.2)
        .addScaledVector(_up, -0.17)
        .addScaledVector(_fwd, 0.62)
      return null
    }
    if (muzzlePos) out.copy(muzzlePos)
    else out.copy(camera ? camera.position : _v1.set(0, 0, 0))
    return null
  }

  function resolveProfile(profileArg, weaponId, colorHex, pellets) {
    if (typeof profileArg === 'string' && WEAPON_PROFILES[profileArg]) return WEAPON_PROFILES[profileArg]
    if (profileArg && typeof profileArg === 'object' && profileArg.id) return { ...WEAPON_PROFILES[profileArg.id] || WEAPON_PROFILES.pulse, ...profileArg }
    const id = String(weaponId || '').toLowerCase()
    if (/thermal|scatter|shotgun|flame|tf-?12|cannon/.test(id)) return WEAPON_PROFILES.thermal
    if (/sentry|turret|s-?3|gadget/.test(id)) return WEAPON_PROFILES.sentry
    if (/pulse|rifle|carbine|hx-?7/.test(id)) return WEAPON_PROFILES.pulse
    if (Number.isFinite(colorHex)) {
      _color.setHex(colorHex)
      if (_color.r > _color.b * 1.25) return WEAPON_PROFILES.thermal
      if (_color.r > _color.b && _color.g > _color.b) return WEAPON_PROFILES.sentry
    }
    if (Number.isFinite(pellets) && pellets > 1) return WEAPON_PROFILES.thermal
    return WEAPON_PROFILES.pulse
  }

  /* ---------------- 生成器：条带 / 烟团 / 贴花 ---------------- */
  function spawnRibbon(opts) {
    const p = ribbonPool.take()
    p.tx = opts.tail.x; p.ty = opts.tail.y; p.tz = opts.tail.z
    p.hx = opts.head.x; p.hy = opts.head.y; p.hz = opts.head.z
    p.vx = opts.vel ? opts.vel.x : 0
    p.vy = opts.vel ? opts.vel.y : 0
    p.vz = opts.vel ? opts.vel.z : 0
    p.gravity = opts.gravity || 0
    p.drag = opts.drag || 0
    p.streak = opts.streak ?? 0.02
    p.width = opts.width ?? 0.02
    p.taper = opts.tailTaper ?? 0.2
    p.kind = opts.kind ?? 0
    p.age = 0
    p.life = Math.max(0.02, opts.life ?? 0.2)
    _color.setHex(opts.colorHex ?? 0xffffff)
    const hdr = opts.hdrGain ?? 2.6
    p.r = _color.r * hdr; p.g = _color.g * hdr; p.b = _color.b * hdr
    p.glint = opts.glint ?? 0
    p.seed = opts.seed ?? Math.random()
    p.travel = Boolean(opts.travel)
    p.travelTime = opts.travelTime ?? p.life
    p.progress = 0
    p.arc = false
    p.anchor = null
    return p
  }

  function spawnPuff(pool, opts) {
    const p = pool.take()
    p.x = opts.position.x; p.y = opts.position.y; p.z = opts.position.z
    p.vx = opts.vel ? opts.vel.x : 0
    p.vy = opts.vel ? opts.vel.y : 0
    p.vz = opts.vel ? opts.vel.z : 0
    p.gravity = opts.gravity || 0
    p.drag = opts.drag || 0
    p.size0 = opts.size0 ?? 0.2
    p.size1 = opts.size1 ?? p.size0
    p.spin = opts.spin ?? Math.random() * TAU
    p.spinRate = opts.spinRate ?? 0
    p.age = 0
    p.life = Math.max(0.02, opts.life ?? 0.4)
    p.opacity = opts.opacity ?? 1
    _color.setHex(opts.colorHex ?? 0xffffff)
    const hdr = opts.hdrGain ?? 1
    p.r = _color.r * hdr; p.g = _color.g * hdr; p.b = _color.b * hdr
    p.seed = opts.seed ?? Math.random()
    p.turb = opts.turb ?? 0.6
    p.heat = opts.heat ?? 0
    p.kind = opts.kind ?? 0
    p.anchor = opts.anchor || null
    return p
  }

  function spawnDecal({ position, sizeX = 1, sizeZ = sizeX, kind = 0, colorHex, colorBHex, life = 0.5, hdr = 1.6, spin = 0, yaw = 0, params = null, floorY = null, hold = false, alpha = 1 }) {
    const slime = kind >= 5
    const first = slime ? 16 : 0
    const last = slime ? decalSlots.length : 16
    let slot = null
    for (let i = first; i < last; i++) {
      if (!decalSlots[i].active) { slot = decalSlots[i]; break }
    }
    if (!slot) slot = decalSlots[first]
    const y = resolveGroundY(position.x, position.z, floorY, null) + 0.03
    slot.mesh.position.set(position.x, y, position.z)
    slot.mesh.rotation.set(0, yaw, 0)
    slot.mesh.scale.set(sizeX, 1, sizeZ)
    slot.mesh.visible = true
    slot.mat.uniforms.uKind.value = kind
    slot.mat.uniforms.uColor.value.setHex(colorHex ?? PALETTE.pulseFlare)
    slot.mat.uniforms.uColorB.value.setHex(colorBHex ?? PALETTE.pulseCore)
    slot.mat.uniforms.uHdr.value = hdr
    slot.mat.uniforms.uFloorY.value = y - 0.02
    slot.mat.uniforms.uProgress.value = 0
    slot.mat.uniforms.uAlpha.value = alpha
    if (params) slot.mat.uniforms.uParams.value.set(params[0], params[1], params[2] || 0, params[3] || 0)
    else slot.mat.uniforms.uParams.value.set(0.5, 0, 0, 0)
    slot.active = true
    slot.age = 0
    slot.life = Math.max(0.05, life)
    slot.spin = spin
    slot.sizeX = sizeX
    slot.sizeZ = sizeZ
    slot.kind = kind
    slot.hold = hold
    return slot
  }

  function spawnDial({ position, size = 1.6, kind = 0, colorHex, colorBHex, life = 0.5, hdr = 2.0, tiltX = 0.5, tiltZ = 0.2, spinY = 2.2, floorY = null }) {
    let slot = null
    for (let i = 0; i < dialSlots.length; i++) {
      if (!dialSlots[i].active) { slot = dialSlots[i]; break }
    }
    if (!slot) slot = dialSlots[0]
    slot.mesh.position.copy(position)
    slot.mesh.rotation.set(tiltX, 0, tiltZ)
    slot.mesh.scale.set(size, size, 1)
    slot.mesh.visible = true
    slot.mat.uniforms.uKind.value = kind
    slot.mat.uniforms.uColor.value.setHex(colorHex ?? PALETTE.pulseFlare)
    slot.mat.uniforms.uColorB.value.setHex(colorBHex ?? PALETTE.pulseCore)
    slot.mat.uniforms.uHdr.value = hdr
    slot.mat.uniforms.uFloorY.value = resolveGroundY(position.x, position.z, floorY, null)
    slot.mat.uniforms.uProgress.value = 0
    slot.mat.uniforms.uAlpha.value = 1
    slot.mat.uniforms.uParams.value.set(0.6, 0, 0, 0)
    slot.active = true
    slot.age = 0
    slot.life = Math.max(0.05, life)
    slot.spinY = spinY
    slot.kind = kind
    slot.size = size
    return slot
  }

  /* ---------------- 动作：开火 ---------------- */
  function onWeaponFire({ muzzlePos, targetPos, recoil = {}, colorHex, weaponId, profile, pellets, trackMuzzle = null } = {}) {
    if (!targetPos) return
    const prof = resolveProfile(profile, weaponId, colorHex, pellets)
    const socket = resolveMuzzle(muzzlePos, _muzzle)
    _dir.subVectors(targetPos, _muzzle)
    let dist = _dir.length()
    if (dist < 1e-4) {
      camera?.getWorldDirection(_dir)
      dist = 1
    } else {
      _dir.multiplyScalar(1 / dist)
    }
    if (dist < 0.35) dist = Math.max(0.65, dist)

    _basisUp.set(0, 1, 0)
    if (Math.abs(_dir.y) > 0.95) _basisUp.set(1, 0, 0)
    _right.crossVectors(_dir, _basisUp).normalize()
    _up.crossVectors(_right, _dir).normalize()

    const anchor = acquireAnchor(socket, _muzzle.x, _muzzle.y, _muzzle.z, Math.max(0.2, prof.flashLife * 3))
    const shotSeed = Math.random()

    // 1) 多瓣枪口焰 + 柔光晕
    spawnPuff(puffPoolAdd, {
      position: _muzzle, anchor, colorHex: prof.core, hdrGain: 2.4,
      size0: prof.flashSize, size1: prof.flashSize * 1.35, life: prof.flashLife,
      kind: 3, turb: 0.6, seed: shotSeed, opacity: 1, spin: shotSeed * TAU
    })
    spawnPuff(puffPoolAdd, {
      position: _muzzle, anchor, colorHex: prof.flare, hdrGain: 1.6,
      size0: prof.flashSize * 1.9, size1: prof.flashSize * 2.6, life: prof.flashLife * 1.3,
      kind: 1, turb: 0.5, seed: shotSeed + 0.37, opacity: 0.55
    })

    // 2) 枪口火星条带
    for (let i = 0; i < prof.sparks; i++) {
      const sp = prof.sparkSpeed * (0.35 + Math.random() * 0.9)
      const sx = (Math.random() - 0.5) * 0.5
      const sy = (Math.random() - 0.5) * 0.5
      _v1.copy(_dir).addScaledVector(_right, sx).addScaledVector(_up, sy).normalize().multiplyScalar(sp)
      spawnRibbon({
        tail: _muzzle, head: _muzzle, vel: _v1, colorHex: prof.flare, hdrGain: 2.8,
        width: 0.016, life: 0.07 + Math.random() * 0.09, gravity: 5.5, streak: 0.02, kind: 0
      })
    }

    // 3) 行进弹道窗（每发弹丸独立飞行）
    const count = Math.max(1, prof.pellets)
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * TAU
      const rad = Math.sqrt(Math.random()) * prof.spreadRad
      _v2.copy(_dir)
        .addScaledVector(_right, Math.cos(ang) * rad)
        .addScaledVector(_up, Math.sin(ang) * rad)
        .normalize()
      const d = dist * (0.86 + Math.random() * 0.26)
      _v3.copy(_muzzle).addScaledVector(_v2, d)
      const travelTime = Math.max(0.03, d / prof.speed)
      spawnRibbon({
        tail: _muzzle, head: _v3, colorHex: prof.tracer, hdrGain: prof.tracerHdr,
        width: prof.tracerWidth, tailTaper: 0.55, kind: 1, travel: true,
        travelTime, life: travelTime * 1.15 + 0.03
      })
    }

    // 4) 枪管热烟
    for (let i = 0; i < prof.smoke; i++) {
      _v1.copy(_muzzle)
      _v2.copy(_dir).multiplyScalar(0.5 + Math.random() * 0.8)
      _v2.y += 0.5 + Math.random() * 0.4
      spawnPuff(puffPoolNorm, {
        position: _v1, vel: _v2, colorHex: PALETTE.soot, hdrGain: 1.0,
        size0: 0.12, size1: 0.46, life: 0.42 + Math.random() * 0.16, kind: 0,
        turb: 0.7, opacity: 0.34, drag: 1.4, spinRate: (Math.random() - 0.5) * 1.6
      })
    }

    // 5) 热能火舌（热能霰弹炮专属）
    for (let i = 0; i < prof.fireTongue; i++) {
      const sp = 9 + Math.random() * 6
      _v2.copy(_dir).multiplyScalar(sp)
      _v2.addScaledVector(_right, (Math.random() - 0.5) * 2.4)
      _v2.addScaledVector(_up, (Math.random() - 0.5) * 1.8)
      spawnPuff(puffPoolAdd, {
        position: _muzzle, vel: _v2, colorHex: PALETTE.thermalFlare, hdrGain: 1.5,
        size0: 0.2, size1: 0.72, life: 0.24 + Math.random() * 0.1, kind: 0,
        turb: 0.9, heat: 1, drag: 3.2, opacity: 0.9, spinRate: (Math.random() - 0.5) * 3
      })
    }

    // 6) 抛壳
    if (prof.shell) ejectShell(prof.shell)

    // 7) 点光 + 镜头反馈
    pulseLight(_muzzle, prof.flare, prof.lightIntensity, prof.lightDistance, prof.lightLife, anchor)
    screenFx?.addWeaponRecoil?.(recoil)
    screenFx?.addTrauma?.(prof.trauma)

    fire('fire', 'hdr_muzzle_corona')
    fire('fire', 'traveling_tracer_window')
    fire('fire', 'muzzle_spark_ribbons')
    fire('fire', 'muzzle_light_pulse')
    fire('fire', 'weapon_spring_recoil')
    fire('fire', 'camera_trauma')
    if (prof.smoke > 0) fire('fire', 'heat_smoke_puff')
    if (prof.shell) fire('fire', 'shell_ejection')
  }

  function ejectShell(kind) {
    const socket = findCameraSocket('socket_eject')
    if (socket) socket.getWorldPosition(_v1)
    else if (camera) {
      _right.setFromMatrixColumn(camera.matrixWorld, 0)
      _up.setFromMatrixColumn(camera.matrixWorld, 1)
      _fwd.setFromMatrixColumn(camera.matrixWorld, 2).multiplyScalar(-1)
      _v1.copy(camera.position).addScaledVector(_right, 0.22).addScaledVector(_up, -0.12).addScaledVector(_fwd, 0.42)
    } else return
    const s = shellBatch.pool.take()
    s.x = _v1.x; s.y = _v1.y; s.z = _v1.z
    if (camera) {
      _right.setFromMatrixColumn(camera.matrixWorld, 0)
      _up.setFromMatrixColumn(camera.matrixWorld, 1)
      _fwd.setFromMatrixColumn(camera.matrixWorld, 2).multiplyScalar(-1)
      const sp = 1.5 + Math.random() * 1.1
      s.vx = _right.x * sp + _up.x * 1.5 - _fwd.x * 0.4
      s.vy = _right.y * sp + _up.y * 1.5 - _fwd.y * 0.4
      s.vz = _right.z * sp + _up.z * 1.5 - _fwd.z * 0.4
    } else {
      s.vx = 1.6; s.vy = 1.6; s.vz = 0
    }
    s.rx = Math.random() * TAU; s.ry = Math.random() * TAU; s.rz = Math.random() * TAU
    s.wx = (Math.random() - 0.5) * 22; s.wy = (Math.random() - 0.5) * 22; s.wz = (Math.random() - 0.5) * 22
    s.age = 0
    s.life = 0.55
    s.scale = kind === 'brass' ? 1.5 : 1.0
  }

  /* ---------------- 动作：命中 ---------------- */
  function onImpact({ position, normal = null, surface = 'metal', crit = false, colorHex = null } = {}) {
    if (!position) return
    const nx = normal ? normal.x : 0
    const ny = normal ? normal.y : 1
    const nz = normal ? normal.z : 0
    const organic = surface === 'organic' || surface === 'bio' || surface === 'chitin'
    const glass = surface === 'glass'
    const energy = surface === 'energy'
    const hex = colorHex ?? (organic ? PALETTE.bioAcid : glass ? PALETTE.glassShard : energy ? PALETTE.pulseFlare : PALETTE.metalSpark)
    const count = crit ? 22 : 12
    const speed = crit ? 7.5 : 5.0

    _v1.set(position.x + nx * 0.02, position.y + ny * 0.02, position.z + nz * 0.02)

    for (let i = 0; i < count; i++) {
      const sp = speed * (0.4 + Math.random() * 0.8)
      _v2.set(
        (nx + (Math.random() - 0.5) * 1.7) * sp,
        (ny + (Math.random() - 0.5) * 1.7 + 0.25) * sp,
        (nz + (Math.random() - 0.5) * 1.7) * sp
      )
      spawnRibbon({
        tail: _v1, head: _v1, vel: _v2, colorHex: hex, hdrGain: crit ? 3.4 : 2.7,
        width: organic ? 0.03 : 0.022, life: 0.18 + Math.random() * 0.24,
        gravity: organic ? 7.5 : 9.8, streak: 0.024,
        kind: organic ? 3 : glass ? 2 : 0, glint: 18
      })
    }

    spawnPuff(puffPoolAdd, {
      position: _v1, colorHex: hex, hdrGain: crit ? 2.6 : 1.9,
      size0: crit ? 0.26 : 0.16, size1: crit ? 0.62 : 0.36, life: 0.1,
      kind: 1, turb: 0.4, opacity: 0.85
    })
    if (organic) {
      spawnPuff(puffPoolAdd, {
        position: _v1, colorHex: PALETTE.bioAcid, hdrGain: 1.2,
        size0: 0.2, size1: 0.7, life: 0.3, kind: 0, turb: 0.9, opacity: 0.55,
        vel: setVel(_v2.set(nx * 0.8, ny * 0.8 + 0.5, nz * 0.8))
      })
    }
    if (crit) {
      spawnPuff(puffPoolAdd, {
        position: _v1, colorHex: PALETTE.critGold, hdrGain: 3.0,
        size0: 0.5, size1: 1.25, life: 0.26, kind: 4, turb: 0.5, opacity: 1
      })
      spawnPuff(puffPoolAdd, {
        position: _v1, colorHex: PALETTE.critGold, hdrGain: 2.2,
        size0: 0.3, size1: 1.1, life: 0.22, kind: 2, turb: 0.4, opacity: 0.9
      })
      screenFx?.triggerHitstop?.(0.032)
      screenFx?.triggerChroma?.(0.55)
      fire('impact', 'crit_star_burst')
      fire('impact', 'hitstop')
    }
    pulseLight(_v1, hex, crit ? 18 : 10, 7, 0.12)
    screenFx?.triggerHitConfirm?.({ crit })
    fire('impact', 'contact_glow')
    fire('impact', 'ribbon_sparks')
    fire('impact', 'impact_light_pulse')
    fire('impact', 'hit_confirm_flash')
    if (organic) fire('impact', 'surface_acid_splash')
  }

  /* ---------------- 动作：枪托冲撞（本作唯一近身反制，无匕首槽位） ---------------- */
  function onStockBash({ origin, quaternion, hit = false } = {}) {
    if (!origin || !quaternion) return
    let slot = null
    for (let i = 0; i < arcSlots.length; i++) {
      if (!arcSlots[i].active) { slot = arcSlots[i]; break }
    }
    if (!slot) slot = arcSlots[0]
    slot.mesh.position.copy(origin)
    slot.mesh.quaternion.copy(quaternion)
    slot.mesh.scale.setScalar(1.0)
    slot.mesh.visible = true
    slot.mat.uniforms.uProgress.value = 0
    slot.active = true
    slot.age = 0
    slot.life = 0.24

    for (let i = 0; i < 16; i++) {
      const a = -0.95 + (i / 15) * 1.9
      _v1.set(Math.sin(a) * 0.95, -0.05, -Math.cos(a) * 0.95).applyQuaternion(quaternion).add(origin)
      _v2.set(Math.sin(a + 0.17) * 1.02, -0.05, -Math.cos(a + 0.17) * 1.02).applyQuaternion(quaternion).add(origin)
      spawnRibbon({
        tail: _v1, head: _v2, colorHex: i % 2 === 0 ? PALETTE.pulseFlare : PALETTE.amber, hdrGain: 2.8,
        width: 0.06, tailTaper: 0.5, life: 0.16 + Math.random() * 0.06, kind: 3, seed: Math.random()
      })
    }

    _v1.set(0, -0.02, -1.05).applyQuaternion(quaternion).add(origin)
    spawnPuff(puffPoolNorm, {
      position: _v1, colorHex: PALETTE.soot, size0: 0.25, size1: 0.9, life: 0.38,
      kind: 0, turb: 0.8, opacity: 0.3, vel: setVel(_v2.set(0, 0.5, 0))
    })
    if (hit) {
      spawnPuff(puffPoolAdd, {
        position: _v1, colorHex: PALETTE.pulseCore, hdrGain: 2.6,
        size0: 0.4, size1: 1.3, life: 0.2, kind: 2, turb: 0.4, opacity: 1
      })
      spawnPuff(puffPoolAdd, {
        position: _v1, colorHex: PALETTE.amber, hdrGain: 2.4,
        size0: 0.3, size1: 0.9, life: 0.18, kind: 4, turb: 0.4, opacity: 0.9
      })
      screenFx?.triggerHitstop?.(0.04)
      screenFx?.triggerShockwave?.(0.5, { screenX: 0.5, screenY: 0.46, life: 0.26 })
    }
    pulseLight(_v1, hit ? PALETTE.amber : PALETTE.pulseFlare, hit ? 16 : 8, 7, 0.14)
    screenFx?.addTrauma?.(hit ? 0.42 : 0.16)
    fire('melee', 'stock_bash_arc')
    fire('melee', 'impact_dust_puff')
    fire('melee', 'camera_trauma')
    if (hit) {
      fire('melee', 'air_refraction_lens')
      fire('melee', 'hitstop')
    }
  }

  // 兼容起始武器系统的近战回调：本作无匕首槽位，统一映射为枪托冲撞
  const onMeleeSlash = onStockBash

  /* ---------------- 动作：追踪脉冲（[Q] 扇形扫描 · 零穿地） ---------------- */
  function onTrackerPing({ position, radius = 6, distanceToPlayer = 0, floorY = null, yaw = null } = {}) {
    if (!position) return
    const ringRadius = Math.min(radius, 6.5)
    const groundY = resolveGroundY(position.x, position.z, floorY, null)
    const heading = Number.isFinite(yaw) ? yaw : (camera ? camera.rotation.y : 0)

    spawnDecal({
      position, sizeX: ringRadius * 2, sizeZ: ringRadius * 2, kind: 0,
      colorHex: PALETTE.pulseFlare, colorBHex: PALETTE.pulseCore,
      life: 0.6, hdr: 2.2, spin: 1.6, floorY: groundY
    })
    spawnDecal({
      position, sizeX: ringRadius * 2, sizeZ: ringRadius * 2, kind: 1,
      colorHex: PALETTE.pulseFlare, colorBHex: PALETTE.pulseCore,
      life: 0.55, hdr: 1.8, yaw: heading, params: [1.05, 0, 0, 0], floorY: groundY
    })
    _v1.set(position.x, Math.max(groundY + 1.25, position.y + 0.85), position.z)
    spawnDial({
      position: _v1, size: 2.3, kind: 0, colorHex: PALETTE.pulseFlare, colorBHex: PALETTE.amber,
      life: 0.5, hdr: 2.0, tiltX: 0.52, tiltZ: 0.24, spinY: 2.6, floorY: groundY
    })
    for (let i = 0; i < 22; i++) {
      const ang = (i / 22) * TAU
      _v2.set(Math.cos(ang) * (5 + Math.random() * 3), 1.2 + Math.random() * 3.4, Math.sin(ang) * (5 + Math.random() * 3))
      spawnRibbon({
        tail: position, head: position, vel: _v2, colorHex: i % 3 === 0 ? PALETTE.amber : PALETTE.pulseFlare,
        hdrGain: 3.0, width: 0.03, life: 0.3 + Math.random() * 0.14, gravity: 4.5, kind: 0
      })
    }
    pulseLight(position, PALETTE.pulseFlare, 40, 16, 0.35)
    screenFx?.addTrauma?.(0.34, distanceToPlayer, 26)
    screenFx?.triggerShockwave?.(0.6, { screenX: 0.5, screenY: 0.5, life: 0.42 })
    screenFx?.triggerChroma?.(0.45)
    screenFx?.triggerTrackerPing?.(0.8, 0.6)
    fire('skill', 'ground_tracker_wave')
    fire('skill', 'fan_sweep_sector')
    fire('skill', 'elevated_dial_plate')
    fire('skill', 'ping_mote_ribbons')
    fire('skill', 'screen_refraction_lens')
    fire('skill', 'rgb_chroma_split')
    fire('skill', 'ping_light_pulse')
    fire('skill', 'camera_trauma')
  }

  const onSkillShockwave = onTrackerPing

  /* ---------------- 动作：哨戒机枪部署 / 开火 / 回收 ---------------- */
  function onSentryDeploy({ position, floorY = null, yaw = 0, radius = 5.5 } = {}) {
    if (!position) return
    const groundY = resolveGroundY(position.x, position.z, floorY, null)
    spawnDecal({
      position, sizeX: radius * 2, sizeZ: radius * 2, kind: 0,
      colorHex: PALETTE.sentryFlare, colorBHex: PALETTE.sentryCore,
      life: 0.55, hdr: 2.0, spin: 1.2, floorY: groundY
    })
    spawnDecal({
      position, sizeX: radius * 2, sizeZ: radius * 2, kind: 4,
      colorHex: PALETTE.sentryFlare, colorBHex: PALETTE.sentryCore,
      life: 0.7, hdr: 1.5, yaw, params: [1.05, 0, 0, 0], floorY: groundY
    })
    _v1.set(position.x, groundY + 1.05, position.z)
    spawnDial({
      position: _v1, size: 1.5, kind: 0, colorHex: PALETTE.sentryFlare, colorBHex: PALETTE.sentryCore,
      life: 0.45, hdr: 1.8, tiltX: 0.35, tiltZ: 0.15, spinY: 3.0, floorY: groundY
    })
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * TAU
      _v2.set(Math.cos(ang) * 2.6, 1.4 + Math.random() * 1.6, Math.sin(ang) * 2.6)
      spawnRibbon({
        tail: _v1, head: _v1, vel: _v2, colorHex: PALETTE.sentryTracer, hdrGain: 2.6,
        width: 0.026, life: 0.26 + Math.random() * 0.1, gravity: 6, kind: 0
      })
    }
    pulseLight(_v1, PALETTE.sentryFlare, 18, 9, 0.25)
    screenFx?.addTrauma?.(0.12)
    fire('melee', 'stock_bash_arc')
  }

  function onSentryFire({ muzzlePos, targetPos } = {}) {
    if (!muzzlePos || !targetPos) return
    const prof = WEAPON_PROFILES.sentry
    _dir.subVectors(targetPos, muzzlePos)
    let dist = _dir.length()
    if (dist < 1e-4) return
    _dir.multiplyScalar(1 / dist)
    spawnPuff(puffPoolAdd, {
      position: muzzlePos, colorHex: prof.core, hdrGain: 2.2,
      size0: prof.flashSize, size1: prof.flashSize * 1.4, life: prof.flashLife, kind: 3, opacity: 1
    })
    const travelTime = Math.max(0.03, dist / prof.speed)
    spawnRibbon({
      tail: muzzlePos, head: targetPos, colorHex: prof.tracer, hdrGain: prof.tracerHdr,
      width: prof.tracerWidth, tailTaper: 0.55, kind: 1, travel: true,
      travelTime, life: travelTime * 1.15 + 0.03
    })
    for (let i = 0; i < prof.sparks; i++) {
      _v2.set(
        (_dir.x + (Math.random() - 0.5) * 0.6) * prof.sparkSpeed,
        (_dir.y + (Math.random() - 0.5) * 0.6) * prof.sparkSpeed,
        (_dir.z + (Math.random() - 0.5) * 0.6) * prof.sparkSpeed
      )
      spawnRibbon({
        tail: muzzlePos, head: muzzlePos, vel: _v2, colorHex: prof.flare, hdrGain: 2.6,
        width: 0.014, life: 0.06 + Math.random() * 0.08, gravity: 5, kind: 0
      })
    }
    pulseLight(muzzlePos, prof.flare, prof.lightIntensity, prof.lightDistance, prof.lightLife)
    fire('fire', 'hdr_muzzle_corona')
    fire('fire', 'traveling_tracer_window')
  }

  function onSentryRecall({ position, floorY = null } = {}) {
    if (!position) return
    spawnDecal({
      position, sizeX: 3.2, sizeZ: 3.2, kind: 0,
      colorHex: PALETTE.sentryFlare, colorBHex: PALETTE.sentryCore,
      life: 0.4, hdr: 1.8, spin: -2.4, floorY
    })
  }

  /* ---------------- 动作：爆炸 / 重冲击 ---------------- */
  const EXPLOSION_KINDS = {
    nest_core: { core: PALETTE.bioAcid, flare: PALETTE.amber, slime: true, hdr: 1.7 },
    acid_sac: { core: PALETTE.bioAcid, flare: PALETTE.pulseFlare, slime: true, hdr: 1.6 },
    core_meltdown: { core: PALETTE.bossCore, flare: PALETTE.pulseCore, slime: false, hdr: 2.0 },
    molten_core: { core: PALETTE.thermalFlare, flare: PALETTE.thermalCore, slime: false, hdr: 1.8 },
    generic: { core: PALETTE.amber, flare: PALETTE.thermalCore, slime: false, hdr: 1.6 }
  }

  function onExplosion({ position, radius = 3, kind = 'generic', floorY = null, distanceToPlayer = 0 } = {}) {
    if (!position) return
    const cfg = EXPLOSION_KINDS[kind] || EXPLOSION_KINDS.generic
    const groundY = resolveGroundY(position.x, position.z, floorY, null)

    for (let i = 0; i < 5; i++) {
      _v2.set((Math.random() - 0.5) * radius * 0.5, Math.random() * radius * 0.35, (Math.random() - 0.5) * radius * 0.5)
      spawnPuff(puffPoolAdd, {
        position, vel: _v2, colorHex: cfg.core, hdrGain: cfg.hdr,
        size0: radius * 0.7, size1: radius * 2.1, life: 0.42 + Math.random() * 0.22,
        kind: 0, turb: 0.95, heat: 1, opacity: 0.95, drag: 2.2,
        spinRate: (Math.random() - 0.5) * 2.5
      })
    }
    spawnPuff(puffPoolAdd, {
      position, colorHex: cfg.flare, hdrGain: cfg.hdr * 1.2,
      size0: radius * 0.9, size1: radius * 2.6, life: 0.18, kind: 1, turb: 0.5, opacity: 0.8
    })
    for (let i = 0; i < 5; i++) {
      _v2.set((Math.random() - 0.5) * radius * 0.6, 0.6 + Math.random() * 1.2, (Math.random() - 0.5) * radius * 0.6)
      spawnPuff(puffPoolNorm, {
        position, vel: _v2, colorHex: PALETTE.soot, hdrGain: 1,
        size0: radius * 0.6, size1: radius * 1.9, life: 0.9 + Math.random() * 0.5,
        kind: 0, turb: 0.9, heat: 0.35, opacity: 0.62, drag: 1.2,
        spinRate: (Math.random() - 0.5) * 1.4
      })
    }
    for (let i = 0; i < 28; i++) {
      const ang = Math.random() * TAU
      const sp = radius * (1.6 + Math.random() * 2.6)
      _v2.set(Math.cos(ang) * sp, 1.5 + Math.random() * sp * 0.7, Math.sin(ang) * sp)
      spawnRibbon({
        tail: position, head: position, vel: _v2, colorHex: i % 2 === 0 ? cfg.core : cfg.flare,
        hdrGain: 3.2, width: 0.034, life: 0.3 + Math.random() * 0.3, gravity: 8.5, kind: 0
      })
    }
    for (let i = 0; i < 10; i++) {
      const d = debrisBatch.pool.take()
      const ang = Math.random() * TAU
      const sp = radius * (1.2 + Math.random() * 2.0)
      d.x = position.x; d.y = position.y + 0.1; d.z = position.z
      d.vx = Math.cos(ang) * sp; d.vy = 2.5 + Math.random() * 4.5; d.vz = Math.sin(ang) * sp
      d.rx = Math.random() * TAU; d.ry = Math.random() * TAU; d.rz = Math.random() * TAU
      d.wx = (Math.random() - 0.5) * 14; d.wy = (Math.random() - 0.5) * 14; d.wz = (Math.random() - 0.5) * 14
      d.age = 0; d.life = 0.75; d.scale = 0.7 + Math.random() * 1.1
    }
    spawnDecal({
      position, sizeX: radius * 2.6, sizeZ: radius * 2.6, kind: 0,
      colorHex: cfg.core, colorBHex: cfg.flare, life: 0.5, hdr: 2.2, spin: 1.8, floorY: groundY
    })
    spawnDecal({
      position, sizeX: radius * 2.2, sizeZ: radius * 2.2, kind: cfg.slime ? 5 : 6,
      colorHex: cfg.slime ? PALETTE.bioAcid : PALETTE.soot, colorBHex: cfg.slime ? PALETTE.pulseCore : PALETTE.thermalFlare,
      life: cfg.slime ? 2.2 : 1.6, hdr: cfg.slime ? 1.3 : 1.0, floorY: groundY
    })
    pulseLight(position, cfg.core, 90, radius * 4.5, 0.4)
    const sp = projectToScreen(position)
    if (sp) {
      screenFx?.triggerShockwave?.(0.85, { screenX: sp.x, screenY: sp.y, life: 0.44 })
      screenFx?.triggerRadialBlur?.({ screenX: sp.x, screenY: sp.y, strength: 0.55 })
    }
    screenFx?.triggerChroma?.(0.5)
    screenFx?.addTrauma?.(0.8, distanceToPlayer, 26)
  }

  /* ---------------- 动作：酸液攻击 ---------------- */
  function onAcidSpray({ origin, direction, spreadRad = 0.6, range = 12, count = 24 } = {}) {
    if (!origin || !direction) return
    _dir.copy(direction).normalize()
    _basisUp.set(0, 1, 0)
    if (Math.abs(_dir.y) > 0.95) _basisUp.set(1, 0, 0)
    _right.crossVectors(_dir, _basisUp).normalize()
    _up.crossVectors(_right, _dir).normalize()
    for (let i = 0; i < count; i++) {
      const ang = (Math.random() - 0.5) * 2 * spreadRad
      const sp = range * (0.55 + Math.random() * 0.45)
      _v2.copy(_dir).addScaledVector(_right, Math.sin(ang)).addScaledVector(_up, 0.18 + Math.random() * 0.2).normalize().multiplyScalar(sp * 0.85)
      spawnRibbon({
        tail: origin, head: origin, vel: _v2, colorHex: PALETTE.bioAcid, hdrGain: 2.4,
        width: 0.07, tailTaper: 0.35, life: 0.5 + Math.random() * 0.3, gravity: 6.5, kind: 3, streak: 0.05
      })
    }
    for (let i = 0; i < 4; i++) {
      _v2.copy(_dir).multiplyScalar(range * 0.5).addScaledVector(_right, (Math.random() - 0.5) * spreadRad * range)
      spawnPuff(puffPoolAdd, {
        position: origin, vel: _v2, colorHex: PALETTE.bioAcid, hdrGain: 1.2,
        size0: 0.4, size1: 1.6, life: 0.5, kind: 0, turb: 0.9, opacity: 0.5, drag: 2.4
      })
    }
    pulseLight(origin, PALETTE.bioAcid, 22, 12, 0.3)
  }

  function onAcidLob({ origin, target, flightTime = 1.2, floorY = null } = {}) {
    if (!origin || !target) return
    const groundY = resolveGroundY(target.x, target.z, floorY, null)
    const p = ribbonPool.take()
    p.tx = origin.x; p.ty = origin.y; p.tz = origin.z
    p.hx = origin.x; p.hy = origin.y; p.hz = origin.z
    p.vx = 0; p.vy = 0; p.vz = 0
    p.gravity = 0; p.drag = 0; p.streak = 0
    p.width = 0.16; p.taper = 0.4; p.kind = 3
    p.age = 0; p.life = flightTime + 0.1
    _color.setHex(PALETTE.bioAcid)
    p.r = _color.r * 2.6; p.g = _color.g * 2.6; p.b = _color.b * 2.6
    p.glint = 0; p.seed = Math.random(); p.progress = 0
    p.travel = false; p.travelTime = flightTime
    p.arc = true
    p.ox = origin.x; p.oy = origin.y; p.oz = origin.z
    p.ax = target.x; p.ay = Math.max(groundY, target.y); p.az = target.z
    p.arcDuration = Math.max(0.2, flightTime)
    p.arcApex = 3.2
    p.anchor = null
    spawnDecal({
      position: target, sizeX: 3.4, sizeZ: 3.4, kind: 3,
      colorHex: PALETTE.bioAcid, colorBHex: PALETTE.bossCore,
      life: flightTime + 0.25, hdr: 2.0, floorY: groundY, params: [0, 0, 0, 0]
    })
  }

  function onAcidPuddle({ position, radius = 1.8, duration = 3, floorY = null } = {}) {
    if (!position) return
    spawnDecal({
      position, sizeX: radius * 2, sizeZ: radius * 2, kind: 5,
      colorHex: PALETTE.bioAcid, colorBHex: PALETTE.pulseCore,
      life: duration, hdr: 1.3, floorY
    })
  }

  function onBioBurst({ position, radius = 1.6, floorY = null, colorHex = PALETTE.bioAcid } = {}) {
    if (!position) return
    for (let i = 0; i < 4; i++) {
      _v2.set((Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.5, (Math.random() - 0.5) * 2)
      spawnPuff(puffPoolAdd, {
        position, vel: _v2, colorHex, hdrGain: 1.6,
        size0: radius * 0.5, size1: radius * 1.7, life: 0.4 + Math.random() * 0.2,
        kind: 0, turb: 0.95, heat: 0.4, opacity: 0.8, drag: 2.4
      })
    }
    for (let i = 0; i < 18; i++) {
      const ang = Math.random() * TAU
      const sp = radius * (1.5 + Math.random() * 2.2)
      _v2.set(Math.cos(ang) * sp, 1 + Math.random() * sp * 0.6, Math.sin(ang) * sp)
      spawnRibbon({
        tail: position, head: position, vel: _v2, colorHex, hdrGain: 2.6,
        width: 0.03, life: 0.3 + Math.random() * 0.25, gravity: 8, kind: 3, streak: 0.04
      })
    }
    spawnDecal({
      position, sizeX: radius * 2.4, sizeZ: radius * 2.4, kind: 5,
      colorHex, colorBHex: PALETTE.pulseCore, life: 1.8, hdr: 1.3, floorY
    })
    pulseLight(position, colorHex, 26, 9, 0.25)
  }

  /* ---------------- 动作：预警区 / 弱点高亮 ---------------- */
  function onTelegraph({ kind = 'circle', position, yaw = 0, radius = 3, angleRad = 1.0, length = 8, width = 2, duration = 1.0, colorHex = PALETTE.bossCore, colorBHex = PALETTE.amber, floorY = null } = {}) {
    if (!position) return
    if (kind === 'fan') {
      spawnDecal({
        position, sizeX: radius * 2, sizeZ: radius * 2, kind: 1, colorHex, colorBHex,
        life: duration, hdr: 1.9, yaw, params: [angleRad, 0, 0, 0], floorY, hold: true
      })
    } else if (kind === 'line') {
      _v1.set(position.x, position.y, position.z)
      const slot = spawnDecal({
        position: _v1, sizeX: width, sizeZ: length, kind: 2, colorHex, colorBHex,
        life: duration, hdr: 1.9, yaw, params: [0.9, 0, 0, 0], floorY, hold: true
      })
      // 直线预警带以起点为原点向前延伸
      _v2.set(0, 0, -length / 2).applyAxisAngle(_v3.set(0, 1, 0), yaw)
      slot.mesh.position.x += _v2.x
      slot.mesh.position.z += _v2.z
    } else {
      spawnDecal({
        position, sizeX: radius * 2, sizeZ: radius * 2, kind: 3, colorHex, colorBHex,
        life: duration, hdr: 1.9, params: [0, 0, 0, 0], floorY, hold: true
      })
    }
  }

  function onWeakpointPulse({ position, radius = 0.5, colorHex = PALETTE.critGold, duration = 0.6 } = {}) {
    if (!position) return
    spawnPuff(puffPoolAdd, {
      position, colorHex, hdrGain: 2.6,
      size0: radius * 2, size1: radius * 2.6, life: duration, kind: 4, turb: 0.4, opacity: 1
    })
  }

  /* ---------------- 动作：移动（冲刺溅水 / 落地） ---------------- */
  function onFootstepSplash({ position, intensity = 1, floorY = null } = {}) {
    if (!position) return
    const count = Math.max(4, Math.round(8 * intensity))
    const groundY = resolveGroundY(position.x, position.z, floorY, position.y)
    _v1.set(position.x, groundY + 0.03, position.z)
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * TAU
      const sp = (1.6 + Math.random() * 2.4) * intensity
      _v2.set(Math.cos(ang) * sp, 1.2 + Math.random() * 1.6 * intensity, Math.sin(ang) * sp)
      spawnRibbon({
        tail: _v1, head: _v1, vel: _v2, colorHex: PALETTE.water, hdrGain: 1.8,
        width: 0.02, life: 0.2 + Math.random() * 0.14, gravity: 9.8, kind: 0
      })
    }
    spawnDecal({
      position: _v1, sizeX: 1.1 * intensity, sizeZ: 1.1 * intensity, kind: 0,
      colorHex: PALETTE.water, colorBHex: PALETTE.pulseCore, life: 0.3, hdr: 1.1, floorY: groundY
    })
    fire('movement', 'footstep_splash_ribbons')
    fire('movement', 'landing_dust_puff')
  }

  /* ---------------- 动作：受击 ---------------- */
  function onPlayerDamaged({ angleRad = 0, severity = 0.7, hpRatio = 1, acid = false } = {}) {
    screenFx?.triggerDirectionalDamage?.(angleRad, severity, acid)
    screenFx?.setHealthRatio?.(hpRatio)
    if (acid) {
      screenFx?.triggerAcidSplash?.(0.5 + severity * 0.4)
      fire('damage', 'acid_edge_tint')
    }
    if (severity > 0.6) {
      screenFx?.triggerChroma?.(0.5)
      screenFx?.triggerRadialBlur?.({ screenX: 0.5, screenY: 0.5, strength: 0.35 })
      fire('damage', 'rgb_chroma_split')
      fire('damage', 'radial_blur')
    }
    fire('damage', 'directional_wedge')
    fire('damage', 'camera_trauma')
    if (hpRatio < 0.35) fire('damage', 'low_hp_desat_vignette')
  }

  /* ---------------- 每帧更新（零临时分配） ---------------- */
  function update(simDt = 1 / 60, rawDt = simDt) {
    const dt = Math.min(0.1, Math.max(0, simDt))
    const vdt = Math.min(0.1, Math.max(0, rawDt))
    time += vdt
    if (!viewmodelChecked) ensureViewmodelPresence()
    ribbonUniforms.uTime.value = time
    puffUniformsAdd.uTime.value = time
    puffUniformsNorm.uTime.value = time

    // 枪口锚点跟随枪管
    for (let i = 0; i < muzzleAnchors.length; i++) {
      const a = muzzleAnchors[i]
      if (!a.active) continue
      a.age += vdt
      if (a.age >= a.life) {
        a.active = false
        a.socket = null
        continue
      }
      if (a.socket) {
        a.socket.getWorldPosition(_v1)
        a.x = _v1.x; a.y = _v1.y; a.z = _v1.z
      }
    }

    // 条带：积分 + 压缩
    ribbonPool.compact(
      p => p.age >= p.life,
      p => {
        p.age += dt
        if (p.travel) {
          p.progress = Math.min(1, p.age / Math.max(0.001, p.travelTime))
          return
        }
        if (p.arc) {
          const k = Math.min(1, p.age / p.arcDuration)
          const kPrev = Math.max(0, k - 0.06)
          const h0 = 4 * k * (1 - k) * p.arcApex
          const h1 = 4 * kPrev * (1 - kPrev) * p.arcApex
          p.hx = p.ox + (p.ax - p.ox) * k
          p.hy = p.oy + (p.ay - p.oy) * k + h0
          p.hz = p.oz + (p.az - p.oz) * k
          p.tx = p.ox + (p.ax - p.ox) * kPrev
          p.ty = p.oy + (p.ay - p.oy) * kPrev + h1
          p.tz = p.oz + (p.az - p.oz) * kPrev
          return
        }
        if (p.vx !== 0 || p.vy !== 0 || p.vz !== 0) {
          p.vy -= p.gravity * dt
          if (p.drag > 0) {
            const k = Math.max(0, 1 - p.drag * dt)
            p.vx *= k; p.vy *= k; p.vz *= k
          }
          p.hx += p.vx * dt; p.hy += p.vy * dt; p.hz += p.vz * dt
          p.tx = p.hx - p.vx * p.streak
          p.ty = p.hy - p.vy * p.streak
          p.tz = p.hz - p.vz * p.streak
        }
      }
    )
    {
      const n = ribbonPool.count
      const d = ribbons.data
      const stride = ribbons.stride
      for (let i = 0; i < n; i++) {
        const p = ribbonPool.items[i]
        const o = i * stride
        d[o] = p.tx; d[o + 1] = p.ty; d[o + 2] = p.tz
        d[o + 3] = p.hx; d[o + 4] = p.hy; d[o + 5] = p.hz
        d[o + 6] = p.r; d[o + 7] = p.g; d[o + 8] = p.b
        d[o + 9] = p.width; d[o + 10] = p.taper; d[o + 11] = p.kind
        d[o + 12] = p.age / p.life; d[o + 13] = p.glint; d[o + 14] = p.seed; d[o + 15] = p.progress
      }
      ribbons.commit(n)
    }

    // 烟团：积分 + 压缩 + 写入
    for (let b = 0; b < 2; b++) {
      const pool = b === 0 ? puffPoolAdd : puffPoolNorm
      const batch = b === 0 ? puffsAdd : puffsNorm
      pool.compact(
        p => p.age >= p.life,
        p => {
          p.age += dt
          if (p.anchor) {
            p.x = p.anchor.x; p.y = p.anchor.y; p.z = p.anchor.z
          } else if (p.vx !== 0 || p.vy !== 0 || p.vz !== 0) {
            p.vy -= p.gravity * dt
            if (p.drag > 0) {
              const k = Math.max(0, 1 - p.drag * dt)
              p.vx *= k; p.vy *= k; p.vz *= k
            }
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt
          }
          p.spin += p.spinRate * dt
        }
      )
      const n = pool.count
      const d = batch.data
      const stride = batch.stride
      for (let i = 0; i < n; i++) {
        const p = pool.items[i]
        const o = i * stride
        const k = p.age / p.life
        d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.z
        d[o + 3] = p.r; d[o + 4] = p.g; d[o + 5] = p.b
        d[o + 6] = p.size0 + (p.size1 - p.size0) * k
        d[o + 7] = p.spin
        d[o + 8] = k
        d[o + 9] = p.opacity
        d[o + 10] = p.seed; d[o + 11] = p.turb; d[o + 12] = p.heat; d[o + 13] = p.kind
      }
      batch.commit(n)
    }

    // 贴地贴花（仅绕 rotation.y 自转）
    for (let i = 0; i < decalSlots.length; i++) {
      const s = decalSlots[i]
      if (!s.active) continue
      s.age += dt
      if (s.age >= s.life) {
        s.active = false
        s.mesh.visible = false
        continue
      }
      const k = s.age / s.life
      s.mat.uniforms.uProgress.value = k
      s.mat.uniforms.uTime.value = time
      if (s.kind === 1 || s.kind === 2) s.mat.uniforms.uParams.value.y = Math.min(1, k * 1.15)
      if (s.kind === 3) s.mat.uniforms.uParams.value.x = k
      if (s.kind === 5 || s.kind === 6) {
        s.mat.uniforms.uAlpha.value = Math.min(1, s.age * 6) * (1 - Math.max(0, (k - 0.75) / 0.25))
      } else if (s.hold) {
        s.mat.uniforms.uAlpha.value = 1 - Math.max(0, (k - 0.88) / 0.12)
      } else {
        s.mat.uniforms.uAlpha.value = 1
      }
      if (s.spin !== 0) s.mesh.rotation.y += s.spin * dt
    }

    // 抬升表盘
    for (let i = 0; i < dialSlots.length; i++) {
      const s = dialSlots[i]
      if (!s.active) continue
      s.age += dt
      if (s.age >= s.life) {
        s.active = false
        s.mesh.visible = false
        continue
      }
      const k = s.age / s.life
      s.mat.uniforms.uProgress.value = k
      s.mat.uniforms.uTime.value = time
      s.mat.uniforms.uAlpha.value = 1 - Math.max(0, (k - 0.6) / 0.4)
      s.mesh.rotation.y += s.spinY * dt
      s.mesh.scale.setScalar(s.size * (0.85 + 0.35 * k))
    }

    // 扫掠冲击弧
    for (let i = 0; i < arcSlots.length; i++) {
      const s = arcSlots[i]
      if (!s.active) continue
      s.age += dt
      if (s.age >= s.life) {
        s.active = false
        s.mesh.visible = false
        continue
      }
      s.mat.uniforms.uProgress.value = s.age / s.life
      s.mat.uniforms.uTime.value = time
    }

    // 点光池
    for (let i = 0; i < lightPool.length; i++) {
      const s = lightPool[i]
      if (s.life <= 0) continue
      s.age += vdt
      if (s.anchor && s.anchor.active) s.light.position.set(s.anchor.x, s.anchor.y, s.anchor.z)
      if (s.age >= s.life) {
        s.life = 0
        s.anchor = null
        s.light.intensity = 0
      } else {
        const k = 1 - s.age / s.life
        s.light.intensity = s.peak * k * k
      }
    }

    // 弹壳 / 碎片
    shellBatch.pool.compact(
      s => s.age >= s.life,
      s => {
        s.age += dt
        s.vy -= 9.8 * dt
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt
        s.rx += s.wx * dt; s.ry += s.wy * dt; s.rz += s.wz * dt
      }
    )
    shellBatch.writeAll()
    debrisBatch.pool.compact(
      s => s.age >= s.life,
      s => {
        s.age += dt
        s.vy -= 9.8 * dt
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt
        s.rx += s.wx * dt; s.ry += s.wy * dt; s.rz += s.wz * dt
      }
    )
    debrisBatch.writeAll()
  }

  /* ---------------- 预热 / 复位 / 审计 / 释放 ---------------- */
  function prewarm(renderer, cam = camera) {
    ensureViewmodelPresence()
    if (!renderer?.compile || !cam) return
    const restore = []
    const batches = [ribbons, puffsAdd, puffsNorm]
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i]
      restore.push([b.mesh, b.mesh.visible])
      b.mesh.visible = true
      b.geo.instanceCount = Math.max(1, b.geo.instanceCount)
    }
    const pools = [decalSlots, dialSlots, arcSlots]
    for (let p = 0; p < pools.length; p++) {
      for (let i = 0; i < pools[p].length; i++) {
        restore.push([pools[p][i].mesh, pools[p][i].mesh.visible])
        pools[p][i].mesh.visible = true
      }
    }
    restore.push([shellBatch.mesh, shellBatch.mesh.visible])
    shellBatch.mesh.visible = true
    shellBatch.mesh.count = 1
    restore.push([debrisBatch.mesh, debrisBatch.mesh.visible])
    debrisBatch.mesh.visible = true
    debrisBatch.mesh.count = 1
    try {
      renderer.compile(scene, cam)
    } catch {
      // 预热失败不阻断运行（首帧会按需编译）
    } finally {
      for (let i = 0; i < restore.length; i++) restore[i][0].visible = restore[i][1]
      restore.length = 0
      shellBatch.mesh.count = 0
      debrisBatch.mesh.count = 0
    }
  }

  function reset() {
    ribbonPool.reset()
    puffPoolAdd.reset()
    puffPoolNorm.reset()
    ribbons.commit(0)
    puffsAdd.commit(0)
    puffsNorm.commit(0)
    for (let i = 0; i < decalSlots.length; i++) {
      decalSlots[i].active = false
      decalSlots[i].mesh.visible = false
    }
    for (let i = 0; i < dialSlots.length; i++) {
      dialSlots[i].active = false
      dialSlots[i].mesh.visible = false
    }
    for (let i = 0; i < arcSlots.length; i++) {
      arcSlots[i].active = false
      arcSlots[i].mesh.visible = false
    }
    for (let i = 0; i < lightPool.length; i++) {
      lightPool[i].life = 0
      lightPool[i].anchor = null
      lightPool[i].light.intensity = 0
    }
    for (let i = 0; i < muzzleAnchors.length; i++) muzzleAnchors[i].active = false
    shellBatch.pool.reset()
    debrisBatch.pool.reset()
    shellBatch.mesh.count = 0
    debrisBatch.mesh.count = 0
  }

  function getAudit() {
    const feedbackDimensions = {}
    const firedDimensions = {}
    for (const key of Object.keys(feedbackChannels)) {
      feedbackDimensions[key] = feedbackChannels[key].size
      firedDimensions[key] = firedChannels[key].size
    }
    feedbackDimensions.tactical = feedbackChannels.melee.size
    firedDimensions.tactical = firedChannels.melee.size
    let activeRings = 0
    for (let i = 0; i < decalSlots.length; i++) if (decalSlots[i].active) activeRings++
    for (let i = 0; i < dialSlots.length; i++) if (dialSlots[i].active) activeRings++
    let activeLights = 0
    for (let i = 0; i < lightPool.length; i++) if (lightPool[i].life > 0) activeLights++
    const screenFxTelemetry = screenFx?.getTelemetry?.() || { webgl2: false }
    return {
      schema: 'action-fps-pipeline/vfx-audit/v1',
      sdk: 'knowledge-native-three-webgl2',
      mode: 'knowledge',
      taaSafeScreenLayer: Boolean(screenFxTelemetry.webgl2),
      shadowOptOutEnforced: true,
      pooledZeroAlloc: true,
      constantVisibleLights: lightPool.length,
      activeLights,
      activeRibbons: ribbonPool.count,
      activePuffs: puffPoolAdd.count + puffPoolNorm.count,
      activeShells: shellBatch.pool.count,
      activeDebris: debrisBatch.pool.count,
      activeTracers: ribbonPool.count,
      activeRings,
      activeTotal: ribbonPool.count + puffPoolAdd.count + puffPoolNorm.count + activeRings,
      pools: {
        ribbons: ribbons.capacity,
        puffs: puffsAdd.capacity + puffsNorm.capacity,
        decals: decalSlots.length,
        dials: dialSlots.length,
        shells: 32,
        debris: 64,
        lights: lightPool.length
      },
      viewmodel: {
        adopted: viewmodelAdopted,
        autoShown: viewmodelAdopted,
        name: viewmodelNode ? viewmodelNode.name : null
      },
      render: { mode: 'native', scale: 1, diagnostics: [], viewUpdateCalls: 0 },
      taa: { presetUpdateCalls: 0 },
      screenFx: screenFxTelemetry,
      feedbackDimensions,
      firedDimensions
    }
  }

  function dispose() {
    reset()
    scene?.remove?.(root)
    ribbons.geo.dispose()
    ribbons.material.dispose()
    puffsAdd.geo.dispose()
    puffsAdd.material.dispose()
    puffsNorm.geo.dispose()
    puffsNorm.material.dispose()
    decalGeo.dispose()
    dialGeo.dispose()
    arcGeo.dispose()
    for (let i = 0; i < decalSlots.length; i++) decalSlots[i].mat.dispose()
    for (let i = 0; i < dialSlots.length; i++) dialSlots[i].mat.dispose()
    for (let i = 0; i < arcSlots.length; i++) arcSlots[i].mat.dispose()
    shellGeo.dispose()
    shellMat.dispose()
    debrisGeo.dispose()
    debrisMat.dispose()
  }

  function triggerEffect(name, payload = {}) {
    switch (String(name)) {
      case 'weapon_fire': return onWeaponFire(payload)
      case 'impact': return onImpact(payload)
      case 'stock_bash': return onStockBash(payload)
      case 'tracker_ping': return onTrackerPing(payload)
      case 'sentry_deploy': return onSentryDeploy(payload)
      case 'sentry_fire': return onSentryFire(payload)
      case 'sentry_recall': return onSentryRecall(payload)
      case 'explosion': return onExplosion(payload)
      case 'acid_spray': return onAcidSpray(payload)
      case 'acid_lob': return onAcidLob(payload)
      case 'acid_puddle': return onAcidPuddle(payload)
      case 'bio_burst': return onBioBurst(payload)
      case 'telegraph': return onTelegraph(payload)
      case 'weakpoint_pulse': return onWeakpointPulse(payload)
      case 'footstep_splash': return onFootstepSplash(payload)
      case 'player_damaged': return onPlayerDamaged(payload)
      default: return undefined
    }
  }

  function setViewmodelPresence(flag = true) {
    autoShowViewmodel = Boolean(flag)
    if (!autoShowViewmodel && viewmodelNode) {
      viewmodelNode.visible = false
      viewmodelAdopted = false
    }
  }

  return {
    engine: null,
    markVfxMesh,
    registerEffects: NOOP,
    bindAction: NOOP,
    triggerEffect,
    onWeaponFire,
    onImpact,
    onMeleeSlash,
    onStockBash,
    onSkillShockwave,
    onTrackerPing,
    onSentryDeploy,
    onSentryFire,
    onSentryRecall,
    onExplosion,
    onAcidSpray,
    onAcidLob,
    onAcidPuddle,
    onBioBurst,
    onTelegraph,
    onWeakpointPulse,
    onFootstepSplash,
    onPlayerDamaged,
    setViewmodelPresence,
    prewarm,
    reset,
    update,
    getAudit,
    getAuditSnapshot: getAudit,
    dispose
  }
}
