/**
 * S05B · 燃油罐爆燃火球（纯 Three.js · 零本地特效 SDK）
 *
 * 知识配方落地：
 *  - vfx.exp.fuel_tank_fireball（工业油罐爆燃滚腾黑烟火球）
 *  - vfx.pattern.gpu_instanced_ribbon_puff_pools（单 DrawCall 相机法向软光条带 + 浮力烟团池）
 *
 * 图层（4 个 GPU 实例化批次 + 1 个贴花批次）：
 *  1. shell  —— fbm 湍流火球外壳（二十面体顶点位移 + 片元侵蚀，焰心/焰中/焰底三段色阶）
 *  2. fire   —— 加色火舌 / 白热核心闪光（普通混合的反面对照锚点由 smoke 提供）
 *  3. smoke  —— 普通混合的深色炭烟（fbm 侵蚀独立于淡出，火舌熄灭后继续上升扩散）
 *  4. sparks —— 相机法向软光火星条带（重力 + 阻尼 + 触地反弹减速，绝不使用盒体几何 + 纯色材质）
 *  5. scars  —— 地面焦痕贴花（polygonOffset，冷却余烬边 exp(-32t)）
 *
 * 硬性约束：
 *  - 仅依赖公开标准 `three` 与本地 `vfx_common.js`；不引入任何本地私有特效 SDK 或 pipeline 内部库
 *  - 不创建任何灯光（点光由父模块常量可见点光池负责脉冲）
 *  - 不调用任何屏幕特效
 *  - update(dt) 热路径零分配（无 new Vector3/Matrix4/Color/数组/对象）
 *  - 禁用全局随机源，全部走 makeSeededRandom，保证连拍可复现
 */

import * as THREE from 'three'
import { markVfxMesh, GLSL_NOISE, VFX_PALETTE, makeSeededRandom } from './vfx_common.js'

const TAU = Math.PI * 2

/** 池容量上限（超出时回收最旧槽位，数组长度恒定） */
const LIMITS = Object.freeze({
  shell: 128,   // fbm 湍流火球外壳 + 白热核心闪光
  smoke: 512,   // 普通混合深色炭烟
  fire: 512,    // 加色火舌 / 白热核心
  sparks: 1024, // 相机法向火星条带
  scars: 16,    // 地面焦痕贴花
  blasts: 4     // 并发爆点
})

/** 爆点粒子回收上限：最后一次 detonate 后 2.42s 内 active 必须归零（硬性 ≤2.5s） */
const DEADLINE = 2.42
/** 外部 emit* 的寿命上限（同样保证 ≤2.5s 归零） */
const MAX_LIFE = 2.42

/** 四套爆燃变体（半径 / 时长 / 三段火色 / 炭烟色 / HDR 增益 / 火星数） */
const VARIANTS = Object.freeze({
  fuel_blast: {
    radius: 5.5, duration: 2.05,
    core: VFX_PALETTE.flameCore, fire: VFX_PALETTE.flameMid, deep: VFX_PALETTE.flameDeep,
    soot: VFX_PALETTE.smokeDark, gain: 2.6, sparkCount: 64
  },
  frag_grenade: {
    radius: 3.8, duration: 1.75,
    core: 0xffffff, fire: 0xff9e38, deep: VFX_PALETTE.flameDeep,
    soot: 0x24211e, gain: 2.4, sparkCount: 76
  },
  molten_core: {
    radius: 6.2, duration: 2.20,
    core: 0xffd166, fire: 0xff3814, deep: VFX_PALETTE.flameDeep,
    soot: 0x120c0c, gain: 2.8, sparkCount: 88
  },
  micro_barrel: {
    radius: 2.8, duration: 1.55,
    core: 0xffe9a8, fire: 0xff8822, deep: VFX_PALETTE.flameDeep,
    soot: 0x1c1714, gain: 2.2, sparkCount: 36
  }
})

/**
 * 火球外壳四档分层参数
 * [r0, r1, h0, h1, dh1, curl, size0, dsize0, size1, dsize1]（半径比例 / 高度比例）
 */
const TIERS = Object.freeze([
  [0.08, 0.18, 0.18, 1.10, 0.16, 0.08, 0.20, 0.06, 0.42, 0.12],
  [0.14, 0.44, 0.22, 0.94, 0.14, 0.22, 0.16, 0.06, 0.34, 0.10],
  [0.14, 0.30, 0.12, 0.64, 0.14, 0.14, 0.14, 0.05, 0.28, 0.09],
  [0.18, 0.56, 0.16, 0.78, 0.16, 0.28, 0.15, 0.05, 0.32, 0.11]
])

/** 四档火瓣的起始延迟（秒） */
const TIER_DELAY = Object.freeze([0, 0.065, 0.1, 0.135])

/* ───────────────────────── GLSL ───────────────────────── */

/** 烟团 / 火舌顶点着色器：视图平面旋转后按世界直径展开（局部坐标随团旋转，噪声不贴屏） */
const PUFF_VS = `
attribute vec3 aPos;
attribute vec3 aColor;
attribute vec3 aColor2;
attribute vec4 aParams;   // size, rot, age01, opacity
attribute vec4 aStyle;    // seed, turbulence, heat, kind

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vColor2;
varying vec4 vParams;
varying vec4 vStyle;

void main() {
  vUv = position.xy + 0.5;
  vColor = aColor;
  vColor2 = aColor2;
  vParams = aParams;
  vStyle = aStyle;

  float c = cos(aParams.y);
  float s = sin(aParams.y);
  vec2 xy = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * aParams.x;

  vec3 v = (viewMatrix * vec4(aPos, 1.0)).xyz + vec3(xy, 0.0);
  gl_Position = projectionMatrix * vec4(v, 1.0);
}
`

/**
 * 烟团 / 火舌片元着色器
 *  - uAdditive = 0：普通混合的深色炭烟（fbm 侵蚀独立于淡出）
 *  - uAdditive = 1：加色火舌（侵蚀驱动，焰心 → 焰中 → 焰底）
 *  - kind 0 = 湍流火叶，kind 1 = 软火舌，kind 2 = 白热核心闪光
 */
const PUFF_FS = GLSL_NOISE + `
uniform float uAdditive;

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vColor2;
varying vec4 vParams;
varying vec4 vStyle;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float t = vParams.z;
  float seed = vStyle.x;
  float turb = vStyle.y;
  float heat = vStyle.z;
  float kind = vStyle.w;

  vec2 q = p * 1.9 + vec2(seed * 7.3, -t * 1.8 - seed * 3.1);
  float n = fbm2(q);
  float m = fbm2(q * 1.7 + vec2(n * 1.35, -n * 1.1));

  float a;
  vec3 c;

  if (uAdditive > 0.5) {
    if (kind < 0.5) {
      // 湍流火叶：轮廓由 fbm 侵蚀打碎，而不是整体淡出
      float edge = 1.0 - smoothstep(0.16, 0.99, r + (m - 0.5) * 0.46 * turb);
      float erode = smoothstep(t * 0.92 - 0.10, t * 0.92 + 0.32, m * 0.85 + (1.0 - r) * 0.46);
      a = edge * erode * smoothstep(0.0, 0.07, t) * (1.0 - smoothstep(0.74, 1.0, t));
      if (a < 0.004) discard;
      float k = clamp((1.0 - r) * (0.45 + 0.95 * m) * (1.0 - t * 0.45), 0.0, 1.0);
      c = mix(vColor, vColor2, smoothstep(0.16, 0.86, k));
      c += vColor2 * heat * pow(max(0.0, 1.0 - r), 2.0) * (1.0 - t) * 0.85;
    } else if (kind < 1.5) {
      // 软火舌：噪声撕边的上升火舌（不是柔边圆盘）
      float edge = 1.0 - smoothstep(0.20, 0.98, r + (m - 0.5) * 0.58 * turb);
      float erode = smoothstep(0.30 + t * 0.52, 0.54 + t * 0.52, m * 0.92 + (1.0 - r) * 0.30);
      a = edge * erode * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.58, 1.0, t)) * vParams.w;
      if (a < 0.004) discard;
      float k = clamp((1.0 - r) * (0.40 + 0.90 * n), 0.0, 1.0);
      c = mix(vColor, vColor2, smoothstep(0.30, 0.92, k) * (1.0 - t * 0.40));
      c += vColor2 * heat * 0.16 * (1.0 - t) * (1.0 - r);
    } else {
      // 白热核心闪光：小而短，只做爆心的热核
      float core = pow(max(0.0, 1.0 - r), 2.4);
      float bite = smoothstep(0.30, 0.58, m);
      a = core * bite * (1.0 - smoothstep(0.18, 1.0, t)) * vParams.w;
      if (a < 0.004) discard;
      c = mix(vColor2, vec3(1.0), 0.30) * (0.9 + 1.7 * (1.0 - t));
    }
  } else {
    // 深色炭烟：普通混合，作为画面对比锚点，防止被火光洗白
    float edge = 1.0 - smoothstep(0.16, 0.99, r + (m - 0.5) * 0.64 * turb);
    float erode = smoothstep(t * 0.80 + 0.10, t * 0.80 + 0.52, m * 1.18 + (1.0 - r) * 0.20);
    a = edge * erode * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.55, 1.0, t)) * vParams.w;
    if (a < 0.004) discard;
    float shade = 0.45 + 0.55 * clamp(0.55 + p.y * 0.35 + (n - 0.5) * 0.6, 0.0, 1.0);
    float ember = heat * max(0.0, 1.0 - t * 2.2) * (1.0 - r) * m;
    // 逆光夕阳的暖色轮廓光：让深色炭烟在暗色背景前仍可读（随年龄衰减，老烟回归暗部）
    float rim = smoothstep(0.40, 0.95, r) * clamp(0.5 + p.y * 0.65, 0.0, 1.0);
    c = vColor * shade + vec3(1.6, 0.55, 0.14) * ember
      + vec3(0.52, 0.20, 0.06) * rim * (0.5 + 0.5 * m) * pow(max(1.0 - t, 0.0), 1.4);
  }

  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/** 火星条带顶点着色器：视线与线段叉乘展开为相机法向软光条带 */
const RIBBON_VS = `
attribute vec3 aTail;
attribute vec3 aHead;
attribute vec3 aColor;
attribute vec3 aShape;   // 全宽, 尾宽比, 类型
attribute vec4 aExtra;   // 年龄比, 角速率, 种子, 保留

varying vec2 vUv;
varying vec3 vColor;
varying vec3 vShape;
varying vec4 vExtra;

void main() {
  vUv = vec2(position.x, position.y + 0.5);
  vColor = aColor;
  vShape = aShape;
  vExtra = aExtra;

  vec3 a = (viewMatrix * vec4(aTail, 1.0)).xyz;
  vec3 b = (viewMatrix * vec4(aHead, 1.0)).xyz;
  if (length(b - a) < 1e-5) b = a + vec3(0.0, 0.005, 0.0);
  vec3 sight = isOrthographic ? vec3(0.0, 0.0, -1.0) : 0.5 * (a + b);
  vec3 side = cross(sight, b - a);
  side = length(side) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(side);

  float w = aShape.x * mix(aShape.y, 1.0, position.x);
  vec3 v = mix(a, b, position.x) + side * (position.y * w);
  gl_Position = projectionMatrix * vec4(v, 1.0);
}
`

/** 火星条带片元着色器：细亮芯 + 半透明晕边，加色合成 */
const RIBBON_FS = `
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vShape;
varying vec4 vExtra;

void main() {
  float x = vUv.x;
  float y = (vUv.y - 0.5) * 2.0;
  float fade = clamp(1.0 - vExtra.x, 0.0, 1.0);

  float core = exp(-y * y * 28.0);
  float halo = 0.22 * exp(-y * y * 4.2);
  float along = smoothstep(0.0, 0.22, x) * (1.0 - smoothstep(0.84, 1.0, x));
  float a = (core + halo) * along * fade;
  if (a < 0.004) discard;

  vec3 c = mix(vColor, vColor * 1.40 + vec3(0.18), core * 0.65);
  gl_FragColor = vec4(c * a, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`


/** 火球外壳顶点着色器：fbm3 顶点位移制造湍流轮廓，非均匀缩放下用伴随矩阵修正法线 */
const SHELL_VS = GLSL_NOISE + `
attribute vec4 aTone;   // 焰心 rgb, 年龄比
attribute vec4 aMid;    // 焰中 rgb, 种子
attribute vec4 aDeep;   // 焰底 rgb, 模式(0=火球外壳, 1=白热核心闪光)

uniform float uTime;

varying vec3 vObj;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vTone;
varying vec4 vMid;
varying vec4 vDeep;

void main() {
  vTone = aTone;
  vMid = aMid;
  vDeep = aDeep;

  float t = aTone.a;
  float seed = aMid.a;

  vec3 pos = position;
  vec3 np = position * 3.05 + vec3(seed * 9.0, -t * 4.2 - uTime * 1.15, seed * 5.0);
  float d1 = fbm3(np) - 0.47;
  float d2 = fbm3(np * 2.45 + vec3(d1 * 1.6)) - 0.47;
  float d3 = fbm3(np * 5.10 + vec3(d2 * 1.2)) - 0.47;
  pos += normal * ((d1 * 0.30 + d2 * 0.20 + d3 * 0.09) * (0.85 + 0.35 * t));

  vObj = pos;

  mat4 M = modelMatrix * instanceMatrix;
  vec4 wp = M * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  mat3 m3 = mat3(M);
  mat3 adj = mat3(cross(m3[1], m3[2]), cross(m3[2], m3[0]), cross(m3[0], m3[1]));
  vWorldNormal = normalize(adj * normal);

  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

/** 火球外壳片元着色器：fbm 侵蚀决定透明度（不是整体淡出），热区驱动焰心→焰中→焰底色阶 */
const SHELL_FS = GLSL_NOISE + `
uniform float uTime;

varying vec3 vObj;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vTone;
varying vec4 vMid;
varying vec4 vDeep;

void main() {
  float t = vTone.a;
  float seed = vMid.a;
  float mode = vDeep.a;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fres = pow(max(0.0, 1.0 - ndv), 2.0);

  vec3 p = vObj * 2.45 + vec3(seed * 6.0, -t * 4.8 - uTime * 0.9, seed * 8.0);
  float n1 = fbm3(p);
  float n2 = fbm3(p * 2.05 + vec3(n1 * 1.7));

  if (mode > 0.5) {
    // 白热核心闪光：面向相机处最亮，边缘被 fbm 撕碎（杜绝多边形硬边白球）
    float n = fbm3(p * 2.35);
    float core = pow(ndv, 1.55);
    float bite = smoothstep(0.34, 0.60, n);
    float a = bite * (1.0 - smoothstep(0.10, 1.0, t)) * (0.08 + 0.40 * core);
    if (a < 0.004) discard;
    vec3 col = mix(vDeep.rgb, vTone.rgb, smoothstep(0.12, 0.92, core)) * (1.0 + 1.9 * core * (1.0 - t));
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  float lo = 0.30 + t * 0.50;
  float erode = smoothstep(lo, lo + 0.20, n2);
  if (erode < 0.02) discard;

  float cool = 1.0 - smoothstep(0.18, 0.92, t);
  float crack = smoothstep(0.46, 0.82, n2);
  float heat = clamp(
    crack * (0.95 * cool + 0.22) +
    (1.0 - ndv) * (0.45 * cool + 0.12) -
    fres * 0.30,
    0.0, 1.15
  );

  vec3 col = mix(vDeep.rgb, vMid.rgb, smoothstep(0.18, 0.58, heat));
  col = mix(col, vTone.rgb, smoothstep(0.82, 1.15, heat) * (1.0 - t * 0.5) * 0.55);
  col += vTone.rgb * fres * 0.08 * cool;

  float alpha = erode * (1.0 - smoothstep(0.82, 1.0, t)) * smoothstep(0.0, 0.05, t + 0.02)
    * (0.18 + 0.16 * ndv);
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/** 焦痕贴花顶点着色器（InstancedMesh：世界坐标由 instanceMatrix 决定） */
const SCAR_VS = `
attribute vec4 aAsh;   // 焦痕 rgb, 年龄比
attribute vec4 aRim;   // 余烬 rgb, 种子

varying vec4 vAsh;
varying vec4 vRim;
varying vec2 vPoint;

void main() {
  vPoint = uv * 2.0 - 1.0;
  vAsh = aAsh;
  vRim = aRim;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`

/** 焦痕贴花片元着色器：fbm 遮罩 + exp(-32t) 冷却余烬边 */
const SCAR_FS = GLSL_NOISE + `
varying vec4 vAsh;
varying vec4 vRim;
varying vec2 vPoint;

void main() {
  float t = vAsh.a;
  vec2 q = vec2(vPoint.x * 0.87 - vPoint.y * 0.49, vPoint.x * 0.49 + vPoint.y * 0.87);
  float n = fbm2(q * 6.2 + vec2(17.0 * hash11(vRim.a), 3.2));
  float d = length(vPoint) + (n - 0.5) * 0.29;
  float a = 0.94 * (1.0 - smoothstep(0.58, 0.90, d)) * (1.0 - smoothstep(0.80, 1.0, t));
  if (a < 0.004) discard;
  float rim = (d - 0.62) / 0.105;
  float glow = exp(-rim * rim - 32.0 * t) * smoothstep(0.36, 0.70, n) * 0.55;
  gl_FragColor = vec4(vAsh.rgb * (0.55 + n) + vRim.rgb * glow, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`


/* ───────────────────────── 运行时工具 ───────────────────────── */

/** 烟团 / 火舌实例步长（aPos3 + aColor3 + aColor2 3 + aParams4 + aStyle4） */
const PUFF_STRIDE = 17
/** 火星条带实例步长（aTail3 + aHead3 + aColor3 + aShape3 + aExtra4） */
const SPARK_STRIDE = 16

/**
 * 紧凑池：活跃槽位恒驻 rows[0..count)，过期即与末位交换（无分配、数组长度不变）。
 * 池满时 take() 回收 serial 最小的槽位（即最旧槽位）。
 */
function createPool(capacity, factory) {
  const rows = new Array(capacity)
  for (let i = 0; i < capacity; i++) rows[i] = factory(i)
  let count = 0
  let serial = 0
  return {
    rows,
    get count() { return count },
    take() {
      let idx
      if (count < capacity) {
        idx = count
        count++
      } else {
        idx = 0
        for (let i = 1; i < count; i++) if (rows[i].serial < rows[idx].serial) idx = i
      }
      const row = rows[idx]
      row.serial = ++serial
      row.age = 0
      row.active = true
      return row
    },
    drop(index) {
      const removed = rows[index]
      count--
      rows[index] = rows[count]
      rows[count] = removed
    },
    clear() {
      for (let i = 0; i < capacity; i++) rows[i].active = false
      count = 0
      serial = 0
    }
  }
}

/**
 * S05B · 燃油罐爆燃火球模块
 *
 * @param {object} options
 * @param {THREE.Scene} options.scene      宿主场景（模块自行 scene.add(group)）
 * @param {THREE.Camera} [options.camera]  预热用相机（世界层不依赖它）
 * @param {number} [options.seed]          确定性随机种子（默认 7）
 */
export function createFuelFireball({ scene, camera = null, seed = 7 } = {}) {
  if (!scene || typeof scene.add !== 'function') {
    throw new TypeError('createFuelFireball: scene is required')
  }

  const random = makeSeededRandom(Number.isFinite(seed) ? seed >>> 0 : 7)
  const rand = (lo, span) => lo + random() * span
  const clamp = (x, a, b) => (x < a ? a : (x > b ? b : x))
  const mix = (a, b, t) => a + (b - a) * t
  const ease = (t, p) => 1 - Math.pow(1 - t, p)

  /* 预分配暂存对象：update(dt) 热路径绝不 new */
  const UP = new THREE.Vector3(0, 1, 0)
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()
  const cTempA = new THREE.Color()
  const cTempB = new THREE.Color()
  const scratchPos = new THREE.Vector3()
  const scratchScale = new THREE.Vector3()
  const scratchQuat = new THREE.Quaternion()
  const scratchEuler = new THREE.Euler()
  const scratchMat = new THREE.Matrix4()

  let elapsed = 0
  let disposed = false

  /* ── 容器与共享 uniform ── */
  const group = new THREE.Group()
  group.name = 'vfx-fuel-fireball'
  markVfxMesh(group)
  scene.add(group)

  const timeUniform = { value: 0 }

  function makeMaterial(vertexShader, fragmentShader, additive, extraUniforms) {
    return new THREE.ShaderMaterial({
      uniforms: Object.assign({ uTime: timeUniform }, extraUniforms || {}),
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      premultipliedAlpha: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      toneMapped: false
    })
  }

  /* ── 批次 1：fbm 湍流火球外壳（白热核心闪光 + 滚动火球） ── */
  const shellMat = makeMaterial(SHELL_VS, SHELL_FS, true)
  const shellGeo = new THREE.IcosahedronGeometry(1, 3)
  const shellTone = new THREE.InstancedBufferAttribute(new Float32Array(4 * LIMITS.shell), 4)
  const shellMid = new THREE.InstancedBufferAttribute(new Float32Array(4 * LIMITS.shell), 4)
  const shellDeep = new THREE.InstancedBufferAttribute(new Float32Array(4 * LIMITS.shell), 4)
  shellTone.setUsage(THREE.DynamicDrawUsage)
  shellMid.setUsage(THREE.DynamicDrawUsage)
  shellDeep.setUsage(THREE.DynamicDrawUsage)
  shellGeo.setAttribute('aTone', shellTone)
  shellGeo.setAttribute('aMid', shellMid)
  shellGeo.setAttribute('aDeep', shellDeep)
  const shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, LIMITS.shell)
  shellMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  shellMesh.count = 0
  shellMesh.renderOrder = 9
  shellMesh.visible = false
  markVfxMesh(shellMesh)
  group.add(shellMesh)

  /* ── 批次 2：加色火舌 / 白热核心 ── */
  const fireMat = makeMaterial(PUFF_VS, PUFF_FS, true, { uAdditive: { value: 1 } })

  /* ── 批次 3：普通混合深色炭烟 ── */
  const smokeMat = makeMaterial(PUFF_VS, PUFF_FS, false, { uAdditive: { value: 0 } })

  /* ── 批次 4：相机法向火星条带 ── */
  const sparkMat = makeMaterial(RIBBON_VS, RIBBON_FS, true)

  /* ── 批次 5：地面焦痕贴花 ── */
  const scarMat = makeMaterial(SCAR_VS, SCAR_FS, false)
  scarMat.polygonOffset = true
  scarMat.polygonOffsetFactor = -1
  scarMat.polygonOffsetUnits = -1
  const scarGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const scarAsh = new THREE.InstancedBufferAttribute(new Float32Array(4 * LIMITS.scars), 4)
  const scarRim = new THREE.InstancedBufferAttribute(new Float32Array(4 * LIMITS.scars), 4)
  scarAsh.setUsage(THREE.DynamicDrawUsage)
  scarRim.setUsage(THREE.DynamicDrawUsage)
  scarGeo.setAttribute('aAsh', scarAsh)
  scarGeo.setAttribute('aRim', scarRim)
  const scarMesh = new THREE.InstancedMesh(scarGeo, scarMat, LIMITS.scars)
  scarMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scarMesh.count = 0
  scarMesh.renderOrder = 6
  scarMesh.visible = false
  markVfxMesh(scarMesh)
  group.add(scarMesh)

  /** 交错实例化四边形批次（单 DrawCall；只更新活跃前缀） */
  function makeQuadBatch(capacity, stride, layout, material, order, left) {
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      left, -0.5, 0, left + 1, -0.5, 0, left, 0.5, 0, left + 1, 0.5, 0
    ], 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
    geometry.setIndex([0, 1, 2, 1, 3, 2])
    const data = new Float32Array(capacity * stride)
    const buffer = new THREE.InstancedInterleavedBuffer(data, stride, 1)
    buffer.setUsage(THREE.DynamicDrawUsage)
    let offset = 0
    for (let i = 0; i < layout.length; i++) {
      geometry.setAttribute(layout[i][0], new THREE.InterleavedBufferAttribute(buffer, layout[i][1], offset))
      offset += layout[i][1]
    }
    geometry.instanceCount = 0
    const mesh = new THREE.Mesh(geometry, material)
    markVfxMesh(mesh)
    mesh.renderOrder = order
    mesh.visible = false
    group.add(mesh)
    const range = { start: 0, count: 0 }
    return {
      mesh,
      geometry,
      material,
      buffer,
      data,
      commit(n) {
        geometry.instanceCount = n
        mesh.visible = n > 0
        buffer.clearUpdateRanges()
        if (n > 0) {
          range.start = 0
          range.count = n * stride
          buffer.updateRanges.push(range)
          buffer.needsUpdate = true
        }
      },
      dispose() {
        geometry.dispose()
        material.dispose()
      }
    }
  }

  const smokeBatch = makeQuadBatch(LIMITS.smoke, PUFF_STRIDE, [
    ['aPos', 3], ['aColor', 3], ['aColor2', 3], ['aParams', 4], ['aStyle', 4]
  ], smokeMat, 10, -0.5)
  const fireBatch = makeQuadBatch(LIMITS.fire, PUFF_STRIDE, [
    ['aPos', 3], ['aColor', 3], ['aColor2', 3], ['aParams', 4], ['aStyle', 4]
  ], fireMat, 12, -0.5)
  const sparkBatch = makeQuadBatch(LIMITS.sparks, SPARK_STRIDE, [
    ['aTail', 3], ['aHead', 3], ['aColor', 3], ['aShape', 3], ['aExtra', 4]
  ], sparkMat, 13, 0)

  /* ── 池 ── */
  const shellPool = createPool(LIMITS.shell, () => ({
    active: false, serial: 0, age: 0, life: 0, delay: 0, mode: 0, floor: 0,
    origin: new THREE.Vector3(),
    tone: new THREE.Color(), mid: new THREE.Color(), deep: new THREE.Color(),
    seed: 0, angle: 0,
    r0: 0, r1: 0, h0: 0, h1: 0, curl: 0, size: 0, end: 0,
    rx: 0, ry: 0, rz: 0, ax: 0, ay: 0, az: 0
  }))
  const smokePool = createPool(LIMITS.smoke, () => ({
    active: false, serial: 0, age: 0, life: 0,
    pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    color: new THREE.Color(), color2: new THREE.Color(),
    size: 0, end: 0, rot: 0, spin: 0, opacity: 0.68,
    heat: 0, turb: 0.85, kind: 0, rise: 0.6, drag: 1.8, seed: 0
  }))
  const firePool = createPool(LIMITS.fire, () => ({
    active: false, serial: 0, age: 0, life: 0,
    pos: new THREE.Vector3(), vel: new THREE.Vector3(),
    color: new THREE.Color(), color2: new THREE.Color(),
    size: 0, end: 0, rot: 0, spin: 0, opacity: 0.92,
    heat: 0, turb: 0.85, kind: 1, rise: 1.1, drag: 2.2, seed: 0
  }))
  const sparkPool = createPool(LIMITS.sparks, () => ({
    active: false, serial: 0, age: 0, life: 0,
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), tail: new THREE.Vector3(),
    color: new THREE.Color(),
    width: 0, taper: 0.15, kind: 0, streak: 0.06,
    gravity: 11.5, drag: 1.45, bounce: 0.38, floor: 0, seed: 0
  }))
  const scarPool = createPool(LIMITS.scars, () => ({
    active: false, serial: 0, age: 0, life: 0,
    pos: new THREE.Vector3(), width: 0, seed: 0,
    ash: new THREE.Color(), rim: new THREE.Color()
  }))
  const blastPool = createPool(LIMITS.blasts, () => ({
    active: false, serial: 0, age: 0, life: 0, deadline: DEADLINE,
    origin: new THREE.Vector3(),
    core: new THREE.Color(), fire: new THREE.Color(), deep: new THREE.Color(), soot: new THREE.Color(),
    R: 0, D: 0, carry: 0, gain: 1, seed: 0
  }))

  /* ── 上传区间暂存（避免 addUpdateRange 每帧分配对象） ── */
  const shellMatrixRange = { start: 0, count: 0 }
  const shellToneRange = { start: 0, count: 0 }
  const shellMidRange = { start: 0, count: 0 }
  const shellDeepRange = { start: 0, count: 0 }
  const scarMatrixRange = { start: 0, count: 0 }
  const scarAshRange = { start: 0, count: 0 }
  const scarRimRange = { start: 0, count: 0 }

  function uploadAttr(attr, holder, count) {
    attr.clearUpdateRanges()
    if (count <= 0) return
    holder.start = 0
    holder.count = count
    attr.updateRanges.push(holder)
    attr.needsUpdate = true
  }

  /* ───────────────────────── 发射接口 ───────────────────────── */

  /** 通用烟团 / 火舌生成（立即拷贝 position / velocity） */
  function spawnPuff(pool, position, velocity, size, endSize, life, color, color2,
    opacity, heat, turb, kind, rise, drag) {
    const q = pool.take()
    q.active = true
    if (position) q.pos.set(position.x || 0, position.y || 0, position.z || 0)
    else q.pos.set(0, 0, 0)
    if (velocity) q.vel.set(velocity.x || 0, velocity.y || 0, velocity.z || 0)
    else q.vel.set(0, 0, 0)
    q.size = size
    q.end = endSize
    q.life = clamp(life, 0.05, MAX_LIFE)
    q.color.copy(color)
    q.color2.copy(color2)
    q.opacity = opacity
    q.heat = heat
    q.turb = turb
    q.kind = kind
    q.rise = rise
    q.drag = drag
    q.rot = random() * TAU
    q.spin = (random() - 0.5) * 1.4
    q.seed = random()
    return q
  }

  /**
   * 单个普通混合炭烟团（父模块可复用于受伤冒烟 / 死亡浓烟）
   * @param {object} opts
   * @param {THREE.Vector3} opts.position  立即拷贝
   * @param {THREE.Vector3} opts.velocity  立即拷贝
   */
  function emitSmoke(opts) {
    const o = opts || {}
    const c0 = cTempA.set(o.colorHex === undefined || o.colorHex === null ? VFX_PALETTE.smokeDark : o.colorHex)
    const c1 = cTempB.set(o.color2Hex === undefined || o.color2Hex === null ? VFX_PALETTE.smokeDark : o.color2Hex)
    return spawnPuff(
      smokePool,
      o.position,
      o.velocity,
      Number.isFinite(o.size) ? o.size : 0.5,
      Number.isFinite(o.endSize) ? o.endSize : 1.3,
      Number.isFinite(o.life) ? o.life : 0.8,
      c0, c1,
      Number.isFinite(o.opacity) ? o.opacity : 0.68,
      Number.isFinite(o.hotCore) ? o.hotCore : 0,
      Number.isFinite(o.turbulence) ? o.turbulence : 0.85,
      0,
      Number.isFinite(o.rise) ? o.rise : 0.6,
      Number.isFinite(o.drag) ? o.drag : 1.8
    )
  }

  /**
   * 单个加色火舌团
   * @param {object} opts 同 emitSmoke，另有 hdrGain（默认 2.6）
   */
  function emitFlame(opts) {
    const o = opts || {}
    const gain = Number.isFinite(o.hdrGain) ? o.hdrGain : 2.6
    const c0 = cTempA.set(o.colorHex === undefined || o.colorHex === null ? VFX_PALETTE.flameMid : o.colorHex).multiplyScalar(gain)
    const c1 = cTempB.set(o.color2Hex === undefined || o.color2Hex === null ? VFX_PALETTE.flameCore : o.color2Hex).multiplyScalar(gain)
    return spawnPuff(
      firePool,
      o.position,
      o.velocity,
      Number.isFinite(o.size) ? o.size : 0.4,
      Number.isFinite(o.endSize) ? o.endSize : 1.0,
      Number.isFinite(o.life) ? o.life : 0.4,
      c0, c1,
      Number.isFinite(o.opacity) ? o.opacity : 0.92,
      Number.isFinite(o.hotCore) ? o.hotCore : 0.8,
      Number.isFinite(o.turbulence) ? o.turbulence : 0.85,
      Number.isFinite(o.kind) ? o.kind : 1,
      Number.isFinite(o.rise) ? o.rise : 1.1,
      Number.isFinite(o.drag) ? o.drag : 2.2
    )
  }

  /**
   * 一次完整爆燃
   * @param {object} opts
   * @param {THREE.Vector3} [opts.position] 爆心（世界坐标）
   * @param {number} [opts.radius=5.5]      等效半径（米）
   * @param {number} [opts.floorY=0]        地面高度（贴花贴在其上）
   * @param {string} [opts.variant='fuel_blast'] fuel_blast | frag_grenade | molten_core | micro_barrel
   * @param {number} [opts.deadline=2.42]   本次爆燃全部粒子（外壳/火舌/炭烟/火星）的回收上限（秒）
   */
  function detonate(opts) {
    if (disposed) throw new Error('vfx_fireball: already disposed')
    const o = opts || {}
    const v = VARIANTS[o.variant] || VARIANTS.fuel_blast
    const R = clamp(Number.isFinite(o.radius) ? o.radius : v.radius, 1.5, 16)
    const D = clamp(Number.isFinite(o.duration) ? o.duration : v.duration, 1.0, 2.6)
    const DL = Number.isFinite(o.deadline) ? clamp(o.deadline, 0.6, DEADLINE) : DEADLINE
    const floor = Number.isFinite(o.floorY) ? o.floorY : 0
    const src = o.position
    const px = src && Number.isFinite(src.x) ? src.x : 0
    const py = src && Number.isFinite(src.y) ? src.y : 0
    const pz = src && Number.isFinite(src.z) ? src.z : 0

    /* 爆点记录（驱动后续补烟柱） */
    const b = blastPool.take()
    b.active = true
    b.age = 0
    b.life = D
    b.deadline = DL
    b.origin.set(px, py, pz)
    b.R = R
    b.D = D
    b.carry = 0
    b.gain = v.gain
    b.seed = random()
    b.core.set(v.core)
    b.fire.set(v.fire)
    b.deep.set(v.deep)
    b.soot.set(v.soot)

    /* ① 白热核心闪光：0.20R → 0.56R，0.26s */
    const flash = shellPool.take()
    flash.active = true
    flash.mode = 1
    flash.delay = 0
    flash.life = 0.26
    flash.origin.set(px, py + 0.05, pz)
    flash.size = R * 0.20
    flash.end = R * 0.56
    flash.seed = random()
    flash.tone.set(v.core).multiplyScalar(v.gain * 0.60)
    flash.mid.set(v.core).multiplyScalar(v.gain * 0.60)
    flash.deep.set(v.fire).multiplyScalar(v.gain * 0.45)

    /* ② fbm 湍流火球外壳（四档分层、错峰点燃） */
    const lobeCount = Math.max(4, Math.round(5 + 0.8 * R))
    for (let i = 0; i < lobeCount; i++) {
      const tier = i % 4
      const row = TIERS[tier]
      const f = shellPool.take()
      f.active = true
      f.mode = 0
      f.delay = TIER_DELAY[tier] + rand(0, 0.04)
      f.life = clamp(D * rand(0.84, 0.16), 0.12, DL - f.delay - 0.02)
      f.origin.set(px, py, pz)
      f.floor = floor
      f.seed = random()
      const tint = rand(0.8, 0.35)
      f.tone.set(v.core).multiplyScalar(v.gain * 0.30 * tint)
      f.mid.set(v.fire).multiplyScalar(v.gain * 0.46 * tint)
      f.deep.set(v.deep).multiplyScalar(v.gain * 0.34 * tint)
      f.angle = (i / lobeCount) * TAU + tier * 0.41 + rand(-0.13, 0.26)
      f.r0 = R * row[0]
      f.r1 = R * rand(row[1], 0.14)
      f.h0 = R * row[2]
      f.h1 = R * rand(row[3], row[4])
      f.curl = R * row[5]
      f.size = R * rand(row[6], row[7])
      f.end = R * rand(row[8], row[9])
      f.rx = random() * TAU
      f.ry = random() * TAU
      f.rz = random() * TAU
      f.ax = rand(-0.95, 1.9)
      f.ay = rand(-0.8, 1.6)
      f.az = rand(-0.95, 1.9)
    }

    /* ③ 加色火舌：焰心 → 焰中 → 焰底 */
    const flameCount = Math.max(4, Math.round(6 + 1.4 * R))
    cTempB.set(v.core).multiplyScalar(v.gain * 0.62)
    for (let i = 0; i < flameCount; i++) {
      const a = random() * TAU
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const rad = R * 0.30
      tmpA.set(px + ca * rad, py + 0.30 + random() * 0.40, pz + sa * rad)
      tmpB.set(ca * (1.5 + random() * R * 0.5), 1.6 + random() * 2.8, sa * (1.5 + random() * R * 0.5))
      cTempA.set(v.fire).multiplyScalar(v.gain * 0.55)
      spawnPuff(firePool, tmpA, tmpB,
        R * 0.16, R * 0.45,
        Math.min(0.34 + random() * 0.24, DL - 0.05),
        cTempA, cTempB, 0.58, 0.7, 0.85, 1, 1.1, 2.2)
    }

    /* ④ 白热核心火团（体积感补强，0.16–0.24s） */
    cTempA.set(v.core).multiplyScalar(v.gain * 0.75)
    cTempB.set(v.core).multiplyScalar(v.gain * 0.85)
    for (let i = 0; i < 3; i++) {
      tmpA.set(px, py + 0.20 + i * 0.12, pz)
      tmpB.set(0, 0.8, 0)
      spawnPuff(firePool, tmpA, tmpB,
        R * 0.22, R * 0.50,
        0.12 + i * 0.03,
        cTempA, cTempB, 0.80, 1.0, 0.5, 2, 0.4, 1.6)
    }

    /* ⑤ 深色炭烟（普通混合：画面对比锚点，火舌熄灭后继续上升扩散） */
    const smokeCount = Math.max(8, Math.round(13 + 2.6 * R))
    for (let i = 0; i < smokeCount; i++) {
      const a = random() * TAU
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const d = random() * R * 0.25
      tmpA.set(px + ca * d, py + 0.35 + random() * 0.65, pz + sa * d)
      const speed = 1.2 + random() * R * 0.55
      tmpB.set(ca * speed, 1.8 + random() * 3.4, sa * speed)
      cTempA.set(v.soot)
      cTempB.set(v.soot)
      spawnPuff(smokePool, tmpA, tmpB,
        R * (0.14 + random() * 0.12), R * (0.42 + random() * 0.26),
        Math.min(1.15 + random() * 0.75, DL - 0.05),
        cTempA, cTempB, 0.86, i % 4 === 0 ? 0.5 : 0.12, 0.85, 0, 1.65, 1.65)
    }

    /* ⑥ 火星条带：向外飞散 + 受阻减速（重力 / 阻尼 / 触地反弹） */
    const sparkCount = Math.min(120, Math.max(6, v.sparkCount | 0))
    for (let i = 0; i < sparkCount; i++) {
      const a = random() * TAU
      const e = 0.08 + random() * 1.05
      const sp = R * (1.75 + random() * 2.15)
      const s = sparkPool.take()
      s.active = true
      s.pos.set(px, floor + 0.36, pz)
      s.vel.set(
        Math.cos(a) * Math.cos(e) * sp,
        Math.sin(e) * sp + 2.0,
        Math.sin(a) * Math.cos(e) * sp
      )
      s.tail.copy(s.pos)
      s.color.set(i % 4 === 0 ? v.core : v.fire).multiplyScalar(v.gain * 0.90)
      s.width = R * 0.0075 * rand(0.8, 1.2)
      s.taper = 0.15
      s.kind = 0
      s.streak = 0.06
      s.gravity = 11.5
      s.drag = 1.45
      s.bounce = 0.38
      s.floor = floor + 0.02
      s.life = Math.min(0.38 + random() * 0.42, DL - 0.05)
      s.seed = random()
    }

    /* ⑦ 地面焦痕贴花：贴在 floorY + 0.025（不穿地），边缘余烬按 exp(-32t) 冷却 */
    const sc = scarPool.take()
    sc.active = true
    sc.pos.set(px, floor + 0.025, pz)
    sc.width = 1.24 * R
    sc.life = 12
    sc.seed = random()
    sc.ash.set(v.soot)
    sc.rim.set(v.fire)

    return { radius: R, duration: D, variant: o.variant || 'fuel_blast' }
  }

  /* ───────────────────────── 模拟推进 ───────────────────────── */

  /** 烟团 / 火舌：浮力 + 阻尼 + 自转（零分配） */
  function stepPuffs(pool, dt) {
    for (let i = pool.count - 1; i >= 0; i--) {
      const q = pool.rows[i]
      q.age += dt
      if (q.age >= q.life) {
        q.active = false
        pool.drop(i)
        continue
      }
      q.vel.y += q.rise * dt
      q.vel.multiplyScalar(Math.exp(-q.drag * dt))
      q.pos.addScaledVector(q.vel, dt)
      q.rot += q.spin * dt
    }
  }

  function step(dt) {
    elapsed += dt
    timeUniform.value = elapsed

    /* 爆点：前 0.5D 内持续补烟柱（炭烟在火舌熄灭后继续上升扩散） */
    for (let i = blastPool.count - 1; i >= 0; i--) {
      const b = blastPool.rows[i]
      b.age += dt
      if (b.age >= b.deadline) {
        b.active = false
        blastPool.drop(i)
        continue
      }
      if (b.age >= b.D * 0.5) continue
      b.carry += 15 * dt
      while (b.carry >= 1) {
        b.carry -= 1
        const a = random() * TAU
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const r = b.R * rand(0.08, 0.28)
        const h = b.R * (0.14 + 0.65 * (b.age / b.D) * random())
        tmpA.set(b.origin.x + ca * r, b.origin.y + 0.35 + h, b.origin.z + sa * r)
        tmpB.set(ca * rand(0.9, 1.4), rand(2.4, 2.8), sa * rand(0.9, 1.4))
        cTempA.set(b.soot)
        cTempB.set(b.soot)
        const life = Math.min(1.6, b.deadline - b.age)
        if (life < 0.08) continue
        spawnPuff(smokePool, tmpA, tmpB,
          b.R * rand(0.14, 0.07), b.R * rand(0.40, 0.20),
          life, cTempA, cTempB, 0.88,
          b.age / b.D < 0.42 ? 0.36 : 0.10, 0.85, 0, 1.65, 1.55)
      }
    }

    /* 火球外壳 */
    for (let i = shellPool.count - 1; i >= 0; i--) {
      const f = shellPool.rows[i]
      f.age += dt
      if (f.age >= f.delay + f.life) {
        f.active = false
        shellPool.drop(i)
      }
    }

    stepPuffs(smokePool, dt)
    stepPuffs(firePool, dt)

    /* 火星条带：重力 + 阻尼 + 触地反弹减速 */
    for (let i = sparkPool.count - 1; i >= 0; i--) {
      const s = sparkPool.rows[i]
      s.age += dt
      if (s.age >= s.life) {
        s.active = false
        sparkPool.drop(i)
        continue
      }
      s.vel.y -= s.gravity * dt
      s.vel.multiplyScalar(Math.exp(-s.drag * dt))
      s.pos.addScaledVector(s.vel, dt)
      if (s.pos.y < s.floor) {
        s.pos.y = s.floor
        s.vel.y = Math.abs(s.vel.y) * s.bounce
        s.vel.x *= 0.72
        s.vel.z *= 0.72
      }
      s.tail.copy(s.pos).addScaledVector(s.vel, -s.streak)
    }

    /* 焦痕贴花按寿命自然淡出 */
    for (let i = scarPool.count - 1; i >= 0; i--) {
      const sc = scarPool.rows[i]
      sc.age += dt
      if (sc.age >= sc.life) {
        sc.active = false
        scarPool.drop(i)
      }
    }
  }

  /* ───────────────────────── 批次提交 ───────────────────────── */

  function syncShell() {
    let n = 0
    for (let i = 0; i < shellPool.count; i++) {
      const f = shellPool.rows[i]
      if (f.age < f.delay) continue
      const local = f.age - f.delay
      const t = f.life > 0 ? Math.min(1, local / f.life) : 0
      if (f.mode > 0.5) {
        const size = mix(f.size, f.end, ease(t, 2.8))
        scratchPos.set(f.origin.x, f.origin.y + size * 0.44, f.origin.z)
        scratchQuat.setFromAxisAngle(UP, f.seed * TAU + t * 0.8)
        scratchScale.set(size, size * 0.78, size)
      } else {
        const ang = f.angle + t * 0.32
        const r = mix(f.r0, f.r1, ease(t, 1.95)) + Math.sin(Math.PI * t) * f.curl * 0.38
        const h = mix(f.h0, f.h1, ease(t, 2.35)) - Math.pow(t, 2.05) * f.curl
        const sz = mix(f.size, f.end, ease(t, 2.15))
        const cy = Math.max(f.origin.y + h, f.floor + 0.03 + sz * 0.88)
        scratchPos.set(f.origin.x + Math.cos(ang) * r, cy, f.origin.z + Math.sin(ang) * r)
        scratchEuler.set(f.rx + f.ax * local, f.ry + f.ay * local, f.rz + f.az * local)
        scratchQuat.setFromEuler(scratchEuler)
        scratchScale.set(sz, sz * 0.88, sz)
      }
      scratchMat.compose(scratchPos, scratchQuat, scratchScale)
      shellMesh.setMatrixAt(n, scratchMat)
      shellTone.setXYZW(n, f.tone.r, f.tone.g, f.tone.b, t)
      shellMid.setXYZW(n, f.mid.r, f.mid.g, f.mid.b, f.seed)
      shellDeep.setXYZW(n, f.deep.r, f.deep.g, f.deep.b, f.mode)
      n++
    }
    shellMesh.count = n
    shellMesh.visible = n > 0
    uploadAttr(shellMesh.instanceMatrix, shellMatrixRange, 16 * n)
    uploadAttr(shellTone, shellToneRange, 4 * n)
    uploadAttr(shellMid, shellMidRange, 4 * n)
    uploadAttr(shellDeep, shellDeepRange, 4 * n)
  }

  function syncPuffs(pool, batch) {
    const a = batch.data
    let n = 0
    for (let i = 0; i < pool.count; i++) {
      const q = pool.rows[i]
      const t = q.life > 0 ? Math.min(1, q.age / q.life) : 0
      const o = n * PUFF_STRIDE
      a[o] = q.pos.x
      a[o + 1] = q.pos.y
      a[o + 2] = q.pos.z
      a[o + 3] = q.color.r
      a[o + 4] = q.color.g
      a[o + 5] = q.color.b
      a[o + 6] = q.color2.r
      a[o + 7] = q.color2.g
      a[o + 8] = q.color2.b
      a[o + 9] = mix(q.size, q.end, ease(t, 2))
      a[o + 10] = q.rot
      a[o + 11] = t
      a[o + 12] = q.opacity
      a[o + 13] = q.seed
      a[o + 14] = q.turb
      a[o + 15] = q.heat
      a[o + 16] = q.kind
      n++
    }
    batch.commit(n)
  }

  function syncSparks() {
    const a = sparkBatch.data
    let n = 0
    for (let i = 0; i < sparkPool.count; i++) {
      const s = sparkPool.rows[i]
      const o = n * SPARK_STRIDE
      a[o] = s.tail.x
      a[o + 1] = s.tail.y
      a[o + 2] = s.tail.z
      a[o + 3] = s.pos.x
      a[o + 4] = s.pos.y
      a[o + 5] = s.pos.z
      a[o + 6] = s.color.r
      a[o + 7] = s.color.g
      a[o + 8] = s.color.b
      a[o + 9] = s.width
      a[o + 10] = s.taper
      a[o + 11] = s.kind
      a[o + 12] = s.life > 0 ? Math.min(1, s.age / s.life) : 0
      a[o + 13] = 12
      a[o + 14] = s.seed
      a[o + 15] = 0
      n++
    }
    sparkBatch.commit(n)
  }

  function syncScars() {
    let n = 0
    for (let i = 0; i < scarPool.count; i++) {
      const sc = scarPool.rows[i]
      scratchPos.copy(sc.pos)
      scratchQuat.setFromAxisAngle(UP, sc.seed * TAU)
      scratchScale.set(sc.width, 1, sc.width)
      scratchMat.compose(scratchPos, scratchQuat, scratchScale)
      scarMesh.setMatrixAt(n, scratchMat)
      const t = sc.life > 0 ? Math.min(1, sc.age / sc.life) : 0
      scarAsh.setXYZW(n, sc.ash.r, sc.ash.g, sc.ash.b, t)
      scarRim.setXYZW(n, sc.rim.r, sc.rim.g, sc.rim.b, sc.seed)
      n++
    }
    scarMesh.count = n
    scarMesh.visible = n > 0
    uploadAttr(scarMesh.instanceMatrix, scarMatrixRange, 16 * n)
    uploadAttr(scarAsh, scarAshRange, 4 * n)
    uploadAttr(scarRim, scarRimRange, 4 * n)
  }

  function sync() {
    syncShell()
    syncPuffs(smokePool, smokeBatch)
    syncPuffs(firePool, fireBatch)
    syncSparks()
    syncScars()
  }

  /* ───────────────────────── 公开 API ───────────────────────── */

  /**
   * 推进模拟并提交实例缓冲
   * @param {number} dt 秒（可为 0 = 顿帧，仅提交不推进）
   */
  function update(dt) {
    if (disposed) return
    if (!Number.isFinite(dt) || dt < 0) return
    let remaining = Math.min(dt, 0.5)
    while (remaining > 1e-6) {
      const h = Math.min(remaining, 1 / 120)
      step(h)
      remaining -= h
    }
    sync()
  }

  /** 可选预热：仅编译本模块的材质，避免干扰场景中其它未完成的材质 */
  function prewarm(renderer, cam) {
    if (disposed || !renderer || typeof renderer.compile !== 'function') return false
    const c = cam || camera
    if (!c) return false
    try {
      renderer.compile(group, c)
      return true
    } catch (err) {
      return false
    }
  }

  /** 立即清空所有活动实例与贴花 */
  function reset() {
    shellPool.clear()
    smokePool.clear()
    firePool.clear()
    sparkPool.clear()
    scarPool.clear()
    blastPool.clear()
    shellMesh.count = 0
    shellMesh.visible = false
    scarMesh.count = 0
    scarMesh.visible = false
    smokeBatch.commit(0)
    fireBatch.commit(0)
    sparkBatch.commit(0)
    elapsed = 0
    timeUniform.value = 0
  }

  /** 从场景移除并释放几何 / 材质 */
  function dispose() {
    if (disposed) return
    reset()
    disposed = true
    scene.remove(group)
    group.clear()
    shellGeo.dispose()
    shellMat.dispose()
    scarGeo.dispose()
    scarMat.dispose()
    smokeBatch.dispose()
    fireBatch.dispose()
    sparkBatch.dispose()
  }

  /**
   * 运行状态审计
   * @returns {{active:number, smoke:number, fire:number, sparks:number, decals:number, zeroAlloc:boolean}}
   */
  function getAudit() {
    const smoke = smokePool.count
    const fire = firePool.count + shellPool.count
    const sparks = sparkPool.count
    return {
      active: smoke + fire + sparks,
      smoke,
      fire,
      sparks,
      decals: scarPool.count,
      zeroAlloc: true
    }
  }

  return {
    group,
    detonate,
    emitSmoke,
    emitFlame,
    update,
    prewarm,
    reset,
    dispose,
    getAudit
  }
}

