/**
 * S04 · 题材气象与天体（纯标准 Three.js，零本地渲染 SDK）
 *
 * - 程序化 HalfFloat 等距柱状 HDR 天穹（PMREM IBL 源，反死黑）
 * - 可见天穹（暗红云层 + 行星辉光 + 等离子辉光 + 星点）
 * - 环星定位（由环面几何求法线，再对齐到目标法线）
 * - 发动机等离子柱（双层加法混合圆柱）+ 喷口辉光片
 * - 微光孢子（相机朝向实例化四边形，盒内 wrap 漂移，遮蔽区稀疏）
 * - 贴地尘雾（多层 fbm alpha，受等离子青光染色）
 *
 * 所有 FX 网格统一标记 prismShadow:false / quotaExclude:true，
 * 既不参与 CoverageProbe 裸地统计，也不参与材质配额统计。
 */

import * as THREE from 'three'

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return s;
}
`

const OUTPUT_GLSL = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`

function fxFlags() {
  return { prismShadow: false, prismContact: false, quotaExclude: true, noShoot: true }
}

/**
 * 程序化 HalfFloat 等距柱状 HDR 天穹：暗红渐变 + 北向暖色行星亮斑 + 北向青白等离子竖条。
 * 金属甲板朝北的反射因此不会死黑，且能映出行星暖光与等离子冷光。
 */
export function createHdrSkyEnvironment({
  width = 512,
  height = 256,
  planetDir = [0, 0.342, -0.94],
  plasmaDir = [0, 0.62, -0.78],
  gain = 1
} = {}) {
  const data = new Uint16Array(width * height * 4)
  const toHalf = THREE.DataUtils.toHalfFloat
  const pd = new THREE.Vector3(...planetDir).normalize()
  const pl = new THREE.Vector3(...plasmaDir).normalize()
  const d = new THREE.Vector3()
  for (let j = 0; j < height; j++) {
    const elev = ((j + 0.5) / height - 0.5) * Math.PI
    const cy = Math.sin(elev)
    const ch = Math.cos(elev)
    for (let i = 0; i < width; i++) {
      const ang = ((i + 0.5) / width - 0.5) * Math.PI * 2
      d.set(Math.cos(ang) * ch, cy, Math.sin(ang) * ch)
      const up = Math.max(0, d.y)
      const horizon = Math.exp(-up * 5.5)
      let r = 0.030 + 0.34 * horizon
      let g = 0.010 + 0.070 * horizon
      let b = 0.015 + 0.042 * horizon
      const dp = Math.max(0, d.dot(pd))
      const lobe = Math.pow(dp, 5) * 0.85 + Math.pow(dp, 40) * 2.0
      r += lobe * 1.0
      g += lobe * 0.50
      b += lobe * 0.24
      const dl = Math.max(0, d.dot(pl))
      const beam = Math.pow(dl, 22) * 1.5
      r += beam * 0.50
      g += beam * 0.92
      b += beam * 1.0
      if (d.y < 0) {
        const k = Math.min(1, -d.y / 0.22)
        const s = k * k * (3 - 2 * k)
        r = r * (1 - s) + 0.060 * s
        g = g * (1 - s) + 0.026 * s
        b = b * (1 - s) + 0.022 * s
      }
      const o = (j * width + i) * 4
      data[o] = toHalf(r * gain)
      data[o + 1] = toHalf(g * gain)
      data[o + 2] = toHalf(b * gain)
      data[o + 3] = toHalf(1)
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType)
  tex.name = 'hdr_sky_equirect'
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.LinearSRGBColorSpace
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

/** 可见天穹：暗红云层 + 行星/等离子辉光 + 星点，绘制在远平面（z = w）。 */
export function createSkyDome({ radius = 2200, planetDir, plasmaDir, theme = {} } = {}) {
  const geo = new THREE.SphereGeometry(radius, 48, 24)
  const mat = new THREE.ShaderMaterial({
    name: 'sky_dome',
    uniforms: {
      uTime: { value: 0 },
      uPlanetDir: { value: new THREE.Vector3(...planetDir).normalize() },
      uPlasmaDir: { value: new THREE.Vector3(...plasmaDir).normalize() },
      uZenith: { value: new THREE.Color(theme.zenith || '#190a0d') },
      uHorizon: { value: new THREE.Color(theme.horizon || '#8a2f1e') },
      uCloudDark: { value: new THREE.Color(theme.cloudDark || '#3a1012') },
      uCloudLit: { value: new THREE.Color(theme.cloudLit || '#c2402c') },
      uPlanetGlow: { value: new THREE.Color(theme.planetGlow || '#ffb27a') },
      uPlasmaGlow: { value: new THREE.Color(theme.plasma || '#8ff5ff') }
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPlanetDir;
      uniform vec3 uPlasmaDir;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uCloudDark;
      uniform vec3 uCloudLit;
      uniform vec3 uPlanetGlow;
      uniform vec3 uPlasmaGlow;
      varying vec3 vDir;
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uZenith, pow(up, 0.52));
        vec2 cp = d.xz / (up + 0.24);
        float n = fbm(cp * 0.8 + vec2(uTime * 0.004, 0.0));
        float n2 = fbm(cp * 2.05 - vec2(0.0, uTime * 0.006) + n * 1.4);
        float cloud = smoothstep(0.40, 0.76, n * 0.66 + n2 * 0.44);
        float lit = pow(max(dot(d, uPlanetDir), 0.0), 2.5);
        float rim = clamp(n2 * 1.25 - 0.12 + lit * 0.85, 0.0, 1.0);
        vec3 cloudCol = mix(uCloudDark, uCloudLit, rim);
        cloudCol += uPlanetGlow * lit * 0.55 * rim;
        col = mix(col, cloudCol, cloud * 0.88 * smoothstep(0.0, 0.16, d.y));
        float dp = max(dot(d, uPlanetDir), 0.0);
        col += uPlanetGlow * (pow(dp, 9.0) * 0.30 + pow(dp, 70.0) * 0.45);
        float dl = max(dot(d, uPlasmaDir), 0.0);
        col += uPlasmaGlow * pow(dl, 46.0) * 0.4;
        vec2 sp = d.xz / (up + 0.35) * 46.0;
        vec2 cell = floor(sp);
        float star = hash21(cell);
        float twinkle = 0.6 + 0.4 * sin(uTime * 1.7 + star * 40.0);
        float starMask = step(0.985, star) * smoothstep(0.35, 0.0, length(fract(sp) - 0.5));
        col += vec3(1.0, 0.86, 0.74) * starMask * twinkle * 0.55 * smoothstep(0.12, 0.5, d.y) * (1.0 - cloud * 0.8);
        col = mix(col, uHorizon * 0.22, smoothstep(0.0, -0.10, d.y));
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_GLSL}
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'sky_dome'
  mesh.frustumCulled = false
  mesh.renderOrder = -100
  mesh.userData = fxFlags()
  return mesh
}

/**
 * 环星定位：由环面几何求平面法线（保证 y > 0），再用 setFromUnitVectors 对齐到目标法线。
 * 目标法线使观察者位于环面之上（近侧环弧压在行星下半部之前），主轴右上倾斜。
 */
export function orientRingedPlanet(root, targetNormal) {
  let ringMesh = null
  root.traverse(n => {
    if (!n.isMesh || ringMesh) return
    const label = `${n.material?.name || ''} ${n.name || ''}`
    if (/ring/i.test(label)) ringMesh = n
  })
  if (!ringMesh) return null
  const pos = ringMesh.geometry.attributes.position
  const c = new THREE.Vector3()
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) c.add(v.fromBufferAttribute(pos, i))
  c.multiplyScalar(1 / Math.max(1, pos.count))
  let p1 = null
  let d1 = -1
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(c)
    const d = v.length()
    if (d > d1) {
      d1 = d
      p1 = v.clone()
    }
  }
  let p2 = null
  let best = 0
  const cr = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(c)
    cr.crossVectors(p1, v)
    if (cr.length() > best) {
      best = cr.length()
      p2 = v.clone()
    }
  }
  const n = new THREE.Vector3().crossVectors(p1, p2).normalize()
  if (n.y < 0) n.negate()
  const target = new THREE.Vector3(...targetNormal).normalize()
  const q = new THREE.Quaternion().setFromUnitVectors(n, target)
  root.quaternion.premultiply(q)
  return { ringNormal: n.toArray(), targetNormal: target.toArray() }
}

/** 发动机等离子柱：外层柔光柱 + 内层亮芯，均为加法混合、随时间向上流动。 */
export function createPlasmaColumn({
  base = [0, 20, -14.46],
  height = 30,
  radiusBottom = 0.95,
  radiusTop = 1.95,
  colorCore = '#e9fdff',
  colorEdge = '#3fb8ff',
  intensity = 2.4
} = {}) {
  const group = new THREE.Group()
  group.name = 'plasma_column'
  const make = (rb, rt, gain, speed) => {
    const geo = new THREE.CylinderGeometry(rt, rb, height, 40, 1, true)
    geo.translate(0, height / 2, 0)
    const mat = new THREE.ShaderMaterial({
      name: 'plasma_column',
      uniforms: {
        uTime: { value: 0 },
        uColorCore: { value: new THREE.Color(colorCore) },
        uColorEdge: { value: new THREE.Color(colorEdge) },
        uIntensity: { value: intensity * gain },
        uSpeed: { value: speed }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        varying float vY;
        void main() {
          vUv = uv;
          vY = position.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColorCore;
        uniform vec3 uColorEdge;
        uniform float uIntensity;
        uniform float uSpeed;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        varying float vY;
        ${NOISE_GLSL}
        void main() {
          float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
          float ang = vUv.x * 6.2831853;
          float streak = vnoise(vec2(ang * 5.0, vY * 0.34 - uTime * uSpeed)) * 0.6
            + vnoise(vec2(ang * 11.0 + 3.0, vY * 0.9 - uTime * uSpeed * 1.7)) * 0.4;
          float core = pow(facing, 2.1);
          float fade = smoothstep(0.0, 0.05, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
          float a = (0.32 + 0.68 * streak) * (0.22 + 0.78 * core) * fade;
          vec3 col = mix(uColorEdge, uColorCore, core * (0.55 + 0.45 * streak)) * uIntensity * a;
          gl_FragColor = vec4(col, 1.0);
          ${OUTPUT_GLSL}
        }
      `,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(base[0], base[1], base[2])
    mesh.frustumCulled = false
    mesh.renderOrder = 20
    mesh.userData = fxFlags()
    group.add(mesh)
    return mesh
  }
  const outer = make(radiusBottom, radiusTop, 1.0, 2.3)
  const inner = make(radiusBottom * 0.45, radiusTop * 0.42, 1.9, 3.4)
  group.userData.update = t => {
    outer.material.uniforms.uTime.value = t
    inner.material.uniforms.uTime.value = t
  }
  return group
}

/** 相机朝向辉光片（喷口 / 弱点 / 熔核）。 */
export function createGlowBillboard({ position = [0, 0, 0], radius = 3, color = '#8ff5ff', intensity = 3, falloff = 2.2 } = {}) {
  const geo = new THREE.PlaneGeometry(2, 2)
  const mat = new THREE.ShaderMaterial({
    name: 'glow_billboard',
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: intensity },
      uFalloff: { value: falloff },
      uRadius: { value: radius }
    },
    vertexShader: /* glsl */ `
      uniform float uRadius;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mv.xy += position.xy * uRadius;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uFalloff;
      varying vec2 vUv;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = pow(max(0.0, 1.0 - d), uFalloff);
        gl_FragColor = vec4(uColor * uIntensity * a, 1.0);
        ${OUTPUT_GLSL}
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.position.set(position[0], position[1], position[2])
  mesh.frustumCulled = false
  mesh.renderOrder = 25
  mesh.userData = fxFlags()
  return mesh
}

/** 微光孢子：实例化相机朝向四边形，盒内 wrap 漂移，遮蔽区（东栈桥）稀疏。 */
export function createSporeField({
  count = 9000,
  box = [46, 12, 46],
  color = '#ffc24d',
  sizeRange = [0.035, 0.11],
  bigRatio = 0.04,
  gain = 1.2,
  seed = 7
} = {}) {
  const base = new THREE.PlaneGeometry(1, 1)
  const geo = new THREE.InstancedBufferGeometry()
  geo.index = base.index
  geo.setAttribute('position', base.attributes.position)
  geo.setAttribute('uv', base.attributes.uv)
  const off = new Float32Array(count * 3)
  const sd = new Float32Array(count * 4)
  let s = seed
  const rnd = () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
  for (let i = 0; i < count; i++) {
    off[i * 3] = (rnd() - 0.5) * box[0]
    off[i * 3 + 1] = (rnd() - 0.5) * box[1]
    off[i * 3 + 2] = (rnd() - 0.5) * box[2]
    const big = rnd() < bigRatio
    sd[i * 4] = big ? 0.15 + rnd() * 0.13 : sizeRange[0] + rnd() * (sizeRange[1] - sizeRange[0])
    sd[i * 4 + 1] = rnd() * 6.2831853
    sd[i * 4 + 2] = 0.4 + rnd() * 1.2
    sd[i * 4 + 3] = 0.5 + rnd() * 0.95
  }
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 3))
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(sd, 4))
  geo.instanceCount = count
  const mat = new THREE.ShaderMaterial({
    name: 'spore_field',
    uniforms: {
      uTime: { value: 0 },
      uBox: { value: new THREE.Vector3(box[0], box[1], box[2]) },
      uColor: { value: new THREE.Color(color) },
      uGain: { value: gain }
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec4 aSeed;
      uniform float uTime;
      uniform vec3 uBox;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vUv = uv;
        float t = uTime * aSeed.z;
        vec3 drift = vec3(
          sin(t * 0.31 + aSeed.y) * 1.4 + t * 0.22,
          sin(t * 0.47 + aSeed.y * 1.7) * 0.6 + t * 0.05,
          cos(t * 0.27 + aSeed.y * 0.6) * 1.4
        );
        vec3 p = aOffset + drift;
        p = mod(p - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5 + cameraPosition;
        float dist = length(p - cameraPosition);
        float shelter = step(16.0, p.x) * step(p.x, 22.0) * step(-10.0, p.z) * step(p.z, 14.0) * step(p.y, 7.2);
        float fade = smoothstep(0.35, 1.7, dist) * (1.0 - smoothstep(24.0, 33.0, dist));
        vAlpha = aSeed.w * fade * mix(1.0, 0.16, shelter) * step(0.04, p.y);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        mv.xy += position.xy * aSeed.x;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uGain;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.0, d);
        a = a * a * (0.32 + 0.68 * smoothstep(0.55, 0.0, d));
        gl_FragColor = vec4(uColor * uGain * a * vAlpha, 1.0);
        ${OUTPUT_GLSL}
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'spore_field'
  mesh.frustumCulled = false
  mesh.renderOrder = 30
  mesh.userData = fxFlags()
  return mesh
}

/** 贴地尘雾：多层水平 fbm alpha 薄层，靠近发动机处染等离子青光。 */
export function createGroundDust({
  size = [50, 42],
  center = [0, 0],
  layers = [0.28, 0.62, 1.05],
  color = '#b8482c',
  cyan = '#58d8f5',
  alpha = 0.085,
  engineXZ = [0, -13.5]
} = {}) {
  const group = new THREE.Group()
  group.name = 'ground_dust'
  layers.forEach((y, i) => {
    const geo = new THREE.PlaneGeometry(size[0], size[1], 1, 1)
    geo.rotateX(-Math.PI / 2)
    const mat = new THREE.ShaderMaterial({
      name: 'ground_dust',
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(color) },
        uCyan: { value: new THREE.Color(cyan) },
        uAlpha: { value: alpha * (1 - i * 0.16) },
        uScale: { value: 0.11 + i * 0.045 },
        uSeed: { value: i * 13.7 },
        uEngine: { value: new THREE.Vector2(engineXZ[0], engineXZ[1]) }
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        uniform vec3 uCyan;
        uniform float uAlpha;
        uniform float uScale;
        uniform float uSeed;
        uniform vec2 uEngine;
        varying vec3 vWorld;
        ${NOISE_GLSL}
        void main() {
          vec2 p = vWorld.xz * uScale + vec2(uSeed);
          float n = fbm(p + vec2(uTime * 0.010, uTime * 0.006));
          float n2 = fbm(p * 2.4 - vec2(uTime * 0.016, 0.0) + 7.3);
          float a = smoothstep(0.30, 0.74, n * 0.68 + n2 * 0.42);
          vec2 edge = smoothstep(vec2(0.0), vec2(3.0), vec2(24.5 - abs(vWorld.x), 19.5 - abs(vWorld.z)));
          float dist = distance(cameraPosition, vWorld);
          float nearFade = smoothstep(0.8, 4.2, dist);
          float e = exp(-distance(vWorld.xz, uEngine) * 0.10);
          vec3 col = mix(uColor, uCyan, e * 0.55) * (0.72 + 0.55 * n2);
          gl_FragColor = vec4(col, a * uAlpha * edge.x * edge.y * nearFade);
          ${OUTPUT_GLSL}
        }
      `,
      transparent: true,
      depthWrite: false,
      fog: false
    })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(center[0], y, center[1])
    mesh.renderOrder = 10 + i
    mesh.userData = fxFlags()
    group.add(mesh)
  })
  group.userData.update = t => {
    for (const c of group.children) c.material.uniforms.uTime.value = t
  }
  return group
}

/** 环星本体：不受光自发光天体，带临边昏暗与地平线消光，避免像贴片。 */
export function createPlanetMaterial({ map, gain = 1.15, radius = 348 } = {}) {
  return new THREE.ShaderMaterial({
    name: 'ringed_planet_body',
    uniforms: {
      map: { value: map },
      uGain: { value: gain },
      uRadius: { value: radius }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vPos;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vPos = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float uGain;
      uniform float uRadius;
      varying vec2 vUv;
      varying vec3 vPos;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        float mu = max(dot(normalize(vNormalV), normalize(vViewDir)), 0.0);
        float limb = pow(mu, 0.45);
        float h = vPos.y / uRadius;
        float haze = 0.28 + 0.72 * smoothstep(-0.95, 0.05, h);
        vec3 col = texture2D(map, vUv).rgb * uGain * (0.34 + 0.66 * limb) * haze;
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_GLSL}
      }
    `,
    side: THREE.DoubleSide,
    fog: false
  })
}

/** 行星环：加法混合 + 内缘渐隐（收窄环带视宽，贴近概念图比例）。 */
export function createRingMaterial({ map, gain = 0.62, innerFade = [1.32, 1.62] } = {}) {
  return new THREE.ShaderMaterial({
    name: 'ringed_planet_rings',
    uniforms: {
      map: { value: map },
      uGain: { value: gain },
      uInner0: { value: innerFade[0] * 348 },
      uInner1: { value: innerFade[1] * 348 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vPos;
      void main() {
        vUv = uv;
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float uGain;
      uniform float uInner0;
      uniform float uInner1;
      varying vec2 vUv;
      varying vec3 vPos;
      void main() {
        float r = length(vPos.xz);
        float a = smoothstep(uInner0, uInner1, r);
        vec3 col = texture2D(map, vUv).rgb * uGain * a;
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_GLSL}
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false
  })
}
