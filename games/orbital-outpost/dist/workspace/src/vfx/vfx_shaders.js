/**
 * 环星前哨 · S05B 零本地 VFX SDK 自研着色器与几何工厂（纯标准 Three.js + 原生 GLSL）
 *
 * 全部材质遵循：
 * - 加法混合池输出 `vec4(hdrColor, alpha)`（SRC_ALPHA / ONE），HDR 峰值 > 1.5 交给场景 Bloom
 * - 正常混合池（黑烟 / 焦痕）输出 `vec4(color, alpha)`，为加法火焰提供对比锚点
 * - 零 `view.update(` 调用、零 Canvas 2D 退化、零 @prism/vfx 依赖
 * - 题材配色：玩家 / 引擎 = 青白等离子；敌人弱点 = 橙红；孢子 = 琥珀微光
 */
import * as THREE from 'three'

export const NOISE_GLSL = /* glsl */ `
float vfxHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vfxNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = vfxHash21(i);
  float b = vfxHash21(i + vec2(1.0, 0.0));
  float c = vfxHash21(i + vec2(0.0, 1.0));
  float d = vfxHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float vfxFbm3(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    v += amp * vfxNoise2D(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}
`

const QUAD_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

/**
 * 相机朝向实例化闪光 / 枪口焰 / 冲击星芒池（单 DrawCall）
 * aParams = (size, progress, style, rotation)
 * style 0 = 磁轨枪口收敛日冕（6 瓣 fbm + 十字微光）
 * style 1 = 等离子霰弹扇面（沿枪口轴向拉伸的锥形条纹）
 * style 2 = 命中星芒
 * style 3 = 弹反八芒星爆
 * style 4 = 柔和辉光（EMP 诺瓦 / 熔核脉冲）
 */
export function createFlashMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_flash_billboards',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 aCenter;
      attribute vec3 aAxis;
      attribute vec3 aColor;
      attribute vec4 aParams;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec3 vParams;
      void main() {
        vUv = uv;
        vColor = aColor;
        vParams = aParams.yzw;
        float size = aParams.x;
        float style = aParams.z;
        vec2 q = position.xy;
        vec4 mv = viewMatrix * vec4(aCenter, 1.0);
        vec3 pos;
        if (style > 0.5 && style < 1.5) {
          // 轴向广告牌：扇面沿 3D 射击轴向（视图空间）向屏幕内延伸，宽度垂直于轴向与视线。
          // 不能用屏幕空间投影方向 normalize(ax.xy)：第一人称射击轴几乎与视线平行，
          // 其 xy 分量会被枪口横向偏移主导，让 0.57m 长的扇面横躺在屏幕上（实测 dir=(-0.994,0.113)）。
          vec3 ax = (viewMatrix * vec4(aAxis, 0.0)).xyz;
          ax = length(ax) > 1e-4 ? normalize(ax) : vec3(0.0, 0.0, -1.0);
          vec3 toCam = normalize(-mv.xyz);
          vec3 side = cross(ax, toCam);
          side = length(side) > 1e-4 ? normalize(side) : vec3(1.0, 0.0, 0.0);
          pos = mv.xyz + ax * ((q.y + 0.5) * size * 1.9) + side * (q.x * size);
        } else {
          float c = cos(aParams.w);
          float s = sin(aParams.w);
          pos = mv.xyz + vec3(q.x * c - q.y * s, q.x * s + q.y * c, 0.0) * size;
        }
        gl_Position = projectionMatrix * vec4(pos, 1.0);
        if (style < 1.5) {
          // 枪口焰（style 0/1）：只把深度沿视线往相机方向推 45%，屏幕位置完全不变。
          // 第一人称枪口位于枪身前端面中心（实测 socket_muzzle 正好在 bbox min z 上），
          // 从相机看必然被枪身自身几何遮挡，不做深度偏移就整片不可见。
          vec4 near = projectionMatrix * vec4(pos * 0.55, 1.0);
          gl_Position.z = near.z / near.w * gl_Position.w;
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec3 vParams;
      ${NOISE_GLSL}
      void main() {
        float prog = vParams.x;
        float style = vParams.y;
        float seed = vParams.z;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = 0.0;
        vec3 col = vColor;
        if (style < 0.5) {
          float ang = atan(p.y, p.x);
          float petals = pow(abs(cos(ang * 3.0 + seed)), 5.0);
          float n = vfxFbm3(p * 2.6 + vec2(seed * 3.1, 0.0));
          float corona = exp(-r * r * 9.0) * (0.32 + petals * (0.45 + n));
          // 十字微光：臂长收敛到闪光半径内，避免随机旋转后在手臂/枪身上拉出一道斜向光带
          float glint = exp(-abs(p.x) * 34.0) * exp(-abs(p.y) * 5.5) + exp(-abs(p.y) * 34.0) * exp(-abs(p.x) * 5.5);
          a = (corona * 0.85 + glint * 0.34) * (1.0 - smoothstep(0.72, 1.0, r));
        } else if (style < 1.5) {
          float across = p.x;
          float along = vUv.y;
          float spread = mix(0.16, 0.94, along);
          float lanes = vfxFbm3(vec2(across * 5.0, along * 2.6 - uTime * 9.0));
          float body = exp(-pow(across / spread, 2.0) * 3.2) * (1.0 - along);
          float streak = smoothstep(0.32, 0.78, lanes);
          a = body * (0.28 + 0.95 * streak) * smoothstep(0.0, 0.06, along) * (1.0 - smoothstep(0.55, 1.0, along));
          col = mix(col, vec3(1.0, 0.56, 0.18) * max(1.2, length(col)), smoothstep(0.12, 0.85, along) * 0.85);
        } else if (style < 2.5) {
          float star = exp(-r * r * 16.0);
          float spikes = exp(-abs(p.x) * 22.0) * exp(-abs(p.y) * 2.4) + exp(-abs(p.y) * 22.0) * exp(-abs(p.x) * 2.4);
          a = (star * 0.9 + spikes * 0.55) * (1.0 - smoothstep(0.7, 1.0, r));
        } else if (style < 3.5) {
          float ang = atan(p.y, p.x);
          float star = pow(abs(cos(ang * 4.0)), 18.0) * exp(-r * 3.4);
          float core = exp(-r * r * 26.0);
          float ring = exp(-pow((r - 0.62) / 0.06, 2.0)) * 0.6;
          a = (star * 1.1 + core * 0.9 + ring) * (1.0 - smoothstep(0.75, 1.0, r));
        } else {
          a = exp(-r * r * 5.0) * (1.0 - smoothstep(0.6, 1.0, r));
        }
        a *= 1.0 - smoothstep(0.5, 1.0, prog);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `
  })
}

/**
 * 多轴立体技能环 / 共振表盘（严禁竖直日光灯管围栏）
 * style 0 = 贴地冲击环（外缘亮环 + 拖尾噪声 + 刻度）
 * style 1 = 旋转共振表盘（60 齿齿轮 + 12 主刻度 + 扫描高光）
 */
export function createRingMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_ring_plate',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x8ff5ff) },
      uColor2: { value: new THREE.Color(0xff7a2a) },
      uProgress: { value: 0 },
      uHdr: { value: 2.2 },
      uStyle: { value: 0 },
      uSpin: { value: 0 },
      uSeed: { value: 0 }
    },
    vertexShader: QUAD_VS,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uColor2;
      uniform float uProgress;
      uniform float uHdr;
      uniform float uStyle;
      uniform float uSpin;
      uniform float uSeed;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);
        vec2 ring = vec2(cos(ang), sin(ang));
        float fade = smoothstep(0.0, 0.05, uProgress) * (1.0 - smoothstep(0.5, 1.0, uProgress));
        float a = 0.0;
        vec3 col = uColor;
        if (uStyle < 0.5) {
          float n = vfxFbm3(ring * 2.6 + vec2(uSeed, r * 3.0 - uTime * 1.6));
          float rim = exp(-pow((r - 0.88) / 0.05, 2.0));
          float trail = (1.0 - smoothstep(0.25, 0.88, r)) * smoothstep(0.05, 0.3, r) * 0.28;
          float ticks = 0.72 + 0.28 * smoothstep(0.35, 0.8, sin(ang * 24.0 + uSpin));
          a = (rim * ticks * (0.7 + 0.6 * n) + trail * (0.4 + n)) * fade;
          col = mix(uColor, uColor2, smoothstep(0.6, 1.0, r) * 0.3);
        } else {
          float teeth = smoothstep(0.28, 0.42, abs(fract(ang / 6.2831853 * 60.0 + uSpin * 0.04) - 0.5) * 2.0);
          float gear = exp(-pow((r - 0.84) / 0.035, 2.0)) * (0.35 + 0.65 * teeth);
          float inner = exp(-pow((r - 0.58) / 0.03, 2.0));
          float majors = exp(-pow((r - 0.70) / 0.045, 2.0)) * step(0.9, abs(cos(ang * 6.0 + uSpin * 0.25)));
          float sweepPhase = fract(ang / 6.2831853 - uSpin * 0.1 + uSeed);
          float sweep = exp(-pow((sweepPhase - 0.5) / 0.06, 2.0)) * exp(-pow((r - 0.7) / 0.16, 2.0));
          float n = vfxFbm3(ring * 3.2 + vec2(uSeed * 2.0, uTime * 0.9));
          a = (gear * 0.9 + inner * 0.6 + majors * 0.8 + sweep * 0.7 * (0.5 + n)) * fade;
          col = mix(uColor, uColor2, clamp(majors * 0.6 + sweep * 0.35, 0.0, 1.0));
        }
        if (a < 0.004) discard;
        gl_FragColor = vec4(col * uHdr, a);
      }
    `
  })
}

/**
 * fbm 湍流火球（暗红余烬边 -> 熔橙主体 -> 白热核，随时间侵蚀而非整片淡出）
 */
export function createFireballMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_fireball',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uAge: { value: 0 },
      uSeed: { value: 0 },
      uHdr: { value: 2.4 },
      uEdge: { value: new THREE.Color(0x7a1408) },
      uBody: { value: new THREE.Color(0xff6a1e) },
      uCore: { value: new THREE.Color(0xfff0c8) }
    },
    vertexShader: QUAD_VS,
    fragmentShader: /* glsl */ `
      uniform float uAge;
      uniform float uSeed;
      uniform float uHdr;
      uniform vec3 uEdge;
      uniform vec3 uBody;
      uniform vec3 uCore;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float n = vfxFbm3(p * 2.4 + vec2(uSeed, -uAge * 2.6));
        float n2 = vfxFbm3(p * 5.0 + vec2(uSeed * 2.0, uAge * 1.8));
        float radial = 1.0 - smoothstep(0.12, 0.96, r + (n - 0.5) * 0.42);
        float erosion = smoothstep(uAge * 0.95, uAge * 0.95 + 0.26, radial * (0.62 + 0.55 * n));
        float coreMask = smoothstep(0.42, 0.86, radial * (0.5 + 0.7 * n2)) * (1.0 - uAge);
        vec3 col = mix(uEdge, uBody, smoothstep(0.15, 0.62, radial * (0.6 + 0.6 * n)));
        col = mix(col, uCore * uHdr, coreMask);
        float alpha = erosion * (1.0 - smoothstep(0.72, 1.0, uAge)) * (1.0 - smoothstep(0.82, 1.0, r));
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `
  })
}

/**
 * 正常混合深色黑烟 / 烟尘板（对比锚点，避免加法火焰把地面洗成粉白）
 */
export function createSootMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_soot_plate',
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uAge: { value: 0 },
      uSeed: { value: 0 },
      uAlpha: { value: 0.72 },
      uColor: { value: new THREE.Color(0x140d0c) },
      uEmber: { value: new THREE.Color(0xff5a1e) }
    },
    vertexShader: QUAD_VS,
    fragmentShader: /* glsl */ `
      uniform float uAge;
      uniform float uSeed;
      uniform float uAlpha;
      uniform vec3 uColor;
      uniform vec3 uEmber;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float n = vfxFbm3(p * 1.9 + vec2(uSeed, uAge * 1.2));
        float body = 1.0 - smoothstep(0.22, 0.98, r + (n - 0.5) * 0.5);
        float erode = smoothstep(uAge * 0.85, uAge * 0.85 + 0.35, body * (0.6 + 0.6 * n));
        float a = erode * (1.0 - smoothstep(0.68, 1.0, uAge)) * (1.0 - smoothstep(0.8, 1.0, r)) * uAlpha;
        vec3 col = uColor * (0.7 + 0.6 * n) + uEmber * exp(-uAge * 6.0) * smoothstep(0.2, 0.9, body) * 0.32;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }
    `
  })
}

/**
 * 地面 / 墙面焦痕贴花（polygonOffset 防 z-fighting + 冷却余烬环 exp(-5t)）
 */
export function createDecalMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_scorch_decal',
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uAge: { value: 0 },
      uSeed: { value: 0 },
      uChar: { value: new THREE.Color(0x0b0807) },
      uEmber: { value: new THREE.Color(0xff6a22) }
    },
    vertexShader: QUAD_VS,
    fragmentShader: /* glsl */ `
      uniform float uAge;
      uniform float uSeed;
      uniform vec3 uChar;
      uniform vec3 uEmber;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);
        float n = vfxFbm3(vec2(cos(ang), sin(ang)) * 2.2 + uSeed);
        float edge = 0.52 + 0.36 * n;
        float charMask = 1.0 - smoothstep(edge * 0.45, edge, r);
        float rim = exp(-pow((r - edge * 0.85) / 0.07, 2.0));
        float ember = rim * exp(-uAge * 5.0) + charMask * exp(-uAge * 9.0) * 0.4 * n;
        vec3 col = uChar * charMask + uEmber * ember * 2.2;
        float a = (charMask * 0.72 + rim * 0.35) * (1.0 - smoothstep(0.6, 1.0, uAge)) * (1.0 - smoothstep(0.86, 1.0, r));
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }
    `
  })
}

/**
 * 近战挥砍扫掠弧（弯曲条带几何 + 双色 fbm 刃缘 / 刃芯 + 齿状闪光）
 */
export function createSlashMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_slash_arc',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uProgress: { value: 0 },
      uSeed: { value: 0 },
      uHdr: { value: 2.6 },
      uCore: { value: new THREE.Color(0xe8fdff) },
      uEdge: { value: new THREE.Color(0x2f9bff) }
    },
    vertexShader: QUAD_VS,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform float uSeed;
      uniform float uHdr;
      uniform vec3 uCore;
      uniform vec3 uEdge;
      varying vec2 vUv;
      ${NOISE_GLSL}
      void main() {
        float along = vUv.x;
        float across = vUv.y;
        float head = clamp(uProgress * 1.7, 0.0, 1.25);
        float window = smoothstep(head - 0.9, head - 0.18, along) * (1.0 - smoothstep(head, head + 0.08, along));
        float n = vfxFbm3(vec2(along * 9.0 - uProgress * 5.0, across * 2.0) + uSeed);
        float edgeLine = exp(-pow((across - 0.86) / 0.07, 2.0));
        float body = exp(-pow((across - 0.5) / 0.28, 2.0)) * (0.35 + 0.65 * n);
        float teeth = step(0.55, fract(along * 26.0 + n)) * exp(-pow((across - 0.9) / 0.05, 2.0));
        float a = (edgeLine * 1.2 + body * 0.55 + teeth * 0.6) * window;
        vec3 col = mix(uEdge, uCore * uHdr, clamp(edgeLine + teeth, 0.0, 1.0));
        a *= 1.0 - smoothstep(0.75, 1.0, uProgress);
        if (a < 0.006) discard;
        gl_FragColor = vec4(col, a);
      }
    `
  })
}

/**
 * 弯曲扫掠弧几何（沿 -Z 前方展开的弧形条带，uv.x = 扫掠进度，uv.y = 内外刃）
 */
export function createSweptArcGeometry({ radius = 1.0, width = 0.36, arcRad = 2.2, segs = 64, tilt = 0.0 } = {}) {
  const geo = new THREE.PlaneGeometry(1, 1, segs, 3)
  const pos = geo.attributes.position
  const uv = geo.attributes.uv
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i)
    const v = uv.getY(i)
    const ang = (u - 0.5) * arcRad
    const r = radius + (v - 0.5) * width
    pos.setXYZ(i, Math.sin(ang) * r, (v - 0.5) * 0.05 + Math.sin(ang) * tilt, -Math.cos(ang) * r)
  }
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return geo
}

export function createUnitQuad() {
  const geo = new THREE.PlaneGeometry(2, 2, 1, 1)
  return geo
}
