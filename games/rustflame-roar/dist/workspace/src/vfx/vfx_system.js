/**
 * S05B · 3D 战斗特效系统（Knowledge 去 SDK · 纯 Three.js + GLSL）
 *
 * 本项目 sdkPolicy.vfx === "knowledge"：零本地特效 SDK，仅使用公开标准 three + 原生 GLSL。
 * 已真正落地 .context/vfx_slice/ 的强制配方：
 *   vfx.pattern.gpu_instanced_ribbon_puff_pools → 单 DrawCall 相机法向软光条带池（加色发光批 + 普通混合暗色批）
 *   vfx.gun.muzzle_flash                        → 3D 多瓣纺锤/喷口体积枪口焰（非 2D 公告牌）
 *   vfx.gun.ballistic_tracer                    → 真实飞行窗口曳光（芯 / 焰 / 晕三层，按路程推进）
 *   vfx.imp.multisurface_sparks                 → organic 溅血碎块 + metal 火星焦痕 分材质命中反馈
 *   vfx.imp.polyhedral_debris_burst             → 3D 多面体物理碎片实例池（弹跳 / 收缩）
 *   vfx.bem.chain_lightning_arc                 → 中点位移分叉电弧 + 连锁跳跃
 *   vfx.str.flamethrower_stream                 → 见 vfx_flamethrower.js
 *   vfx.str.welding_spark_waterfall             → 见 vfx_weld_sparks.js
 *   vfx.exp.fuel_tank_fireball                  → 见 vfx_fireball.js
 *   vfx.pattern.zero_readback_webgl2_screen_fx  → 见 screen_fx.js（view.update 调用数恒为 0）
 *
 * 硬红线：
 *   - 所有网格 markVfxMesh（castShadow=false / shadowOptOut / contactShadowOptOut / noLOD / raycast=noop）
 *   - 常量可见点光池：6 盏 PointLight 永久可见，只调制 intensity，杜绝 NUM_POINT_LIGHTS 战斗中重编译
 *   - 水平地面环几何体烘焙放平后只允许 rotation.y（自转在着色器内完成），倾斜环片元显式 discard 地面以下
 *   - update(dt) 热路径零分配（全部池化预分配）
 */

import * as THREE from 'three'
import { markVfxMesh, GLSL_NOISE, VFX_PALETTE, makeSeededRandom, createInstancedQuad } from './vfx_common.js'
import { createFlamethrowerStream } from './vfx_flamethrower.js'
import { createWeldSparkWaterfall } from './vfx_weld_sparks.js'
import { createFuelFireball } from './vfx_fireball.js'

export { markVfxMesh }

const NOOP = () => {}
const TAU = Math.PI * 2
const UP = new THREE.Vector3(0, 1, 0)
const ALT_UP = new THREE.Vector3(1, 0, 0)
const PLANE_NORMAL = new THREE.Vector3(0, 0, 1)

/* ------------------------------------------------------------------ *
 * 1. 相机法向软光条带（vfx.pattern.gpu_instanced_ribbon_puff_pools）
 * ------------------------------------------------------------------ */

function createRibbonMaterial(dark) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: dark ? THREE.NormalBlending : THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 aTail;
      attribute vec3 aHead;
      attribute vec3 aRadiance;
      attribute vec4 aShape; // x 宽度 · y 尾部收窄比 · z 进度 · w 类型(0 高斯 / 1 切面 / 2 湍流)
      attribute vec4 aMisc;  // x 淡出 · y 种子 · z 闪烁角速率 · w 保留
      varying vec2 vUv;
      varying vec3 vRad;
      varying vec4 vShape;
      varying vec4 vMisc;
      void main() {
        vUv = uv;
        vRad = aRadiance;
        vShape = aShape;
        vMisc = aMisc;
        vec3 a = (viewMatrix * vec4(aTail, 1.0)).xyz;
        vec3 b = (viewMatrix * vec4(aHead, 1.0)).xyz;
        if (length(b - a) < 1e-5) b = a + vec3(0.0, 0.005, 0.0);
        vec3 sight = isOrthographic ? vec3(0.0, 0.0, -1.0) : 0.5 * (a + b);
        vec3 side = cross(sight, b - a);
        side = length(side) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(side);
        float w = aShape.x * mix(aShape.y, 1.0, uv.x);
        vec3 v = mix(a, b, uv.x) + side * (uv.y - 0.5) * w;
        gl_Position = projectionMatrix * vec4(v, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vRad;
      varying vec4 vShape;
      varying vec4 vMisc;
      ${GLSL_NOISE}
      void main() {
        float x = vUv.x;
        float y = 2.0 * vUv.y - 1.0;
        float fade = clamp(vMisc.x, 0.0, 1.0);
        float seed = vMisc.y;
        float a = 0.0;
        vec3 c = vRad;
        if (vShape.w < 0.5) {
          float core = exp(-28.0 * y * y);
          float halo = 0.22 * exp(-4.2 * y * y);
          float caps = smoothstep(0.0, 0.22, x) * (1.0 - smoothstep(0.84, 1.0, x));
          a = (core + halo) * caps * fade;
          c = mix(vRad, 1.45 * vRad + vec3(0.35), core * 0.65);
        } else if (vShape.w < 1.5) {
          float glint = 0.45 + 0.55 * abs(sin(uTime * vMisc.z + seed * 6.2831));
          float d = max(abs(x - 0.5) * 2.0, abs(y));
          float spec = pow(max(0.0, 1.0 - d), 4.0) * glint;
          a = ((1.0 - smoothstep(0.35, 1.0, d)) * 0.72 + spec * 0.95) * fade;
          c = vRad * (0.85 + glint * 0.9) + vec3(spec * 0.6);
        } else {
          float n = fbm2(vec2(8.0 * x - uTime * 18.0 + seed * 5.0, 2.5 * y));
          float core = exp(-22.0 * y * y);
          float sheath = 0.32 * exp(-3.5 * y * y) * (0.65 + 0.7 * n);
          a = (core + sheath) * smoothstep(0.0, 0.06, x) * (1.0 - smoothstep(0.94, 1.0, x)) * fade;
          c = mix(vRad, 1.6 * vRad + vec3(0.5), core * 0.7);
        }
        if (a < 0.004) discard;
        gl_FragColor = ${dark ? 'vec4(c, a)' : 'vec4(c * a, a)'};
      }
    `
  })
}

function createRibbonPool(capacity, dark, name, random) {
  const STRIDE = 17
  const geo = createInstancedQuad()
  const data = new Float32Array(capacity * STRIDE)
  const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE, 1)
  buf.setUsage(THREE.DynamicDrawUsage)
  let off = 0
  for (const [attr, w] of [['aTail', 3], ['aHead', 3], ['aRadiance', 3], ['aShape', 4], ['aMisc', 4]]) {
    geo.setAttribute(attr, new THREE.InterleavedBufferAttribute(buf, w, off))
    off += w
  }
  const mat = createRibbonMaterial(dark)
  const mesh = markVfxMesh(new THREE.Mesh(geo, mat))
  mesh.name = name
  mesh.renderOrder = dark ? 9 : 10
  mesh.visible = false

  const records = new Array(capacity)
  for (let i = 0; i < capacity; i++) {
    records[i] = {
      tx: 0, ty: 0, tz: 0, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0,
      r: 0, g: 0, b: 0, width: 0, taper: 0.3, age: 0, life: 0, kind: 0,
      gravity: 0, drag: 0, bounce: 0, floorY: -1e6, streak: 0.045, seed: 0, spin: 0
    }
  }
  let count = 0
  let gpu = 0
  let cursor = 0
  const range = { start: 0, count: 0 }

  function spawn(x, y, z, vx, vy, vz, r, g, b, width, life, gravity, drag, bounce, floorY, taper, kind, streak, spin) {
    let rec
    if (count < capacity) rec = records[count++]
    else {
      rec = records[cursor]
      cursor = (cursor + 1) % capacity
    }
    rec.tx = x; rec.ty = y; rec.tz = z
    rec.hx = x; rec.hy = y; rec.hz = z
    rec.vx = vx; rec.vy = vy; rec.vz = vz
    rec.r = r; rec.g = g; rec.b = b
    rec.width = width
    rec.life = Math.max(0.016, life)
    rec.age = 0
    rec.gravity = gravity
    rec.drag = drag
    rec.bounce = bounce
    rec.floorY = floorY
    rec.taper = taper
    rec.kind = kind
    rec.streak = streak
    rec.spin = spin
    rec.seed = random()
    return rec
  }

  function spawnSegment(tx, ty, tz, hx, hy, hz, r, g, b, width, life, taper, kind, spin) {
    let rec
    if (count < capacity) rec = records[count++]
    else {
      rec = records[cursor]
      cursor = (cursor + 1) % capacity
    }
    rec.tx = tx; rec.ty = ty; rec.tz = tz
    rec.hx = hx; rec.hy = hy; rec.hz = hz
    rec.vx = 0; rec.vy = 0; rec.vz = 0
    rec.r = r; rec.g = g; rec.b = b
    rec.width = width
    rec.life = Math.max(0.016, life)
    rec.age = 0
    rec.gravity = 0
    rec.drag = 0
    rec.bounce = 0
    rec.floorY = -1e6
    rec.taper = taper
    rec.kind = kind
    rec.streak = 0
    rec.spin = spin
    rec.seed = random()
    return rec
  }

  function beginFrame() {
    gpu = 0
  }

  function advance(dt) {
    let i = 0
    while (i < count) {
      const p = records[i]
      p.age += dt
      if (p.age >= p.life) {
        const last = records[count - 1]
        records[count - 1] = p
        records[i] = last
        count--
        continue
      }
      if (p.vx !== 0 || p.vy !== 0 || p.vz !== 0) {
        const damp = p.drag > 0 ? Math.exp(-p.drag * dt) : 1
        p.vx *= damp
        p.vy = p.vy * damp - p.gravity * dt
        p.vz *= damp
        p.hx += p.vx * dt
        p.hy += p.vy * dt
        p.hz += p.vz * dt
        if (p.bounce > 0 && p.hy < p.floorY + 0.02 && p.vy < 0) {
          p.hy = p.floorY + 0.02
          p.vy = -p.vy * p.bounce
          p.vx *= 0.6
          p.vz *= 0.6
        }
        p.tx = p.hx - p.vx * p.streak
        p.ty = p.hy - p.vy * p.streak
        p.tz = p.hz - p.vz * p.streak
      }
      if (gpu < capacity) {
        const o = gpu * STRIDE
        data[o] = p.tx; data[o + 1] = p.ty; data[o + 2] = p.tz
        data[o + 3] = p.hx; data[o + 4] = p.hy; data[o + 5] = p.hz
        data[o + 6] = p.r; data[o + 7] = p.g; data[o + 8] = p.b
        data[o + 9] = p.width; data[o + 10] = p.taper
        data[o + 11] = p.age / p.life; data[o + 12] = p.kind
        data[o + 13] = 1 - p.age / p.life; data[o + 14] = p.seed; data[o + 15] = p.spin; data[o + 16] = 0
        gpu++
      }
      i++
    }
  }

  function emit(tx, ty, tz, hx, hy, hz, r, g, b, width, taper, kind, fade, seed, spin) {
    if (gpu >= capacity) return
    const o = gpu * STRIDE
    data[o] = tx; data[o + 1] = ty; data[o + 2] = tz
    data[o + 3] = hx; data[o + 4] = hy; data[o + 5] = hz
    data[o + 6] = r; data[o + 7] = g; data[o + 8] = b
    data[o + 9] = width; data[o + 10] = taper; data[o + 11] = 0; data[o + 12] = kind
    data[o + 13] = fade; data[o + 14] = seed; data[o + 15] = spin; data[o + 16] = 0
    gpu++
  }

  function commit() {
    geo.instanceCount = gpu
    mesh.visible = gpu > 0
    if (gpu > 0) {
      range.start = 0
      range.count = gpu * STRIDE
      buf.updateRanges.length = 0
      buf.updateRanges.push(range)
      buf.needsUpdate = true
    }
  }

  function clear() {
    count = 0
    gpu = 0
    geo.instanceCount = 0
    mesh.visible = false
  }

  function dispose() {
    clear()
    geo.dispose()
    mat.dispose()
  }

  return {
    mesh, mat, geo, capacity,
    get count() { return count },
    get gpu() { return gpu },
    spawn, spawnSegment, beginFrame, advance, emit, commit, clear, dispose
  }
}

/* ------------------------------------------------------------------ *
 * 2. 3D 体积枪口焰（vfx.gun.muzzle_flash · 多瓣纺锤 + 喷口）
 * ------------------------------------------------------------------ */

function createMuzzleJetGeometry(maxPetals = 8) {
  const geometry = new THREE.InstancedBufferGeometry()
  const positions = []
  const uvs = []
  const jets = []
  const indices = []
  for (let jet = -2; jet <= maxPetals; jet++) {
    const sides = jet === 0 ? 12 : 8
    const steps = jet === 0 ? 16 : 10
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      for (let j = 0; j <= sides; j++) {
        const angle = (j * TAU) / sides
        const a = jets.length
        positions.push(Math.cos(angle), Math.sin(angle), t)
        uvs.push(j / sides, t)
        jets.push(jet)
        if (j < sides && i < steps) {
          const b = a + sides + 1
          indices.push(a, a + 1, b, b, a + 1, b + 1)
        }
      }
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('aJet', new THREE.Float32BufferAttribute(jets, 1))
  geometry.instanceCount = 0
  return geometry
}

function createMuzzleJetMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute float aJet;
      attribute vec3 aOrigin;
      attribute vec3 aAxis;
      attribute vec3 aRight;
      attribute vec4 aShape;  // 长度, 半径, 喷口长度, 瓣数
      attribute vec3 aMotion; // 年龄 0..1, 种子, HDR 增益
      attribute vec3 aColor;
      attribute vec3 aCore;
      varying vec2 vUv;
      varying vec3 vFlow;
      varying vec3 vColor;
      varying vec3 vCore;
      varying vec4 vProfile;
      varying vec3 vClip;
      ${GLSL_NOISE}
      void main() {
        if (aJet > aShape.w || (aJet < 0.0 && aShape.z <= 0.0)) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float s = position.z;
        float age = aMotion.x;
        float seed = aMotion.y + aJet * 1.71;
        float jitter = hash11(seed);
        float stretch = hash11(seed + 4.8);
        float release = smoothstep(0.26, 1.0, age);
        float pressure = (0.42 + 0.58 * smoothstep(0.0, 0.18, age)) * (1.0 - 0.52 * release);
        float reach = aShape.x * pressure;
        float spread = aShape.y * (0.48 + 0.52 * smoothstep(0.0, 0.22, age));
        vec3 bore = vec3(0.0, 0.0, 1.0);
        vec3 center;
        vec3 tangent;
        vec3 side;
        float width;
        float flatness;
        float kind;
        float energy;
        if (aJet == 0.0) {
          kind = 0.0;
          tangent = bore;
          side = vec3(0.0, 1.0, 0.0);
          center = bore * (s * reach);
          width = min(spread * 0.31, reach * 0.17) * (1.0 + 0.15 * sin(23.0 * s - 5.0 * age));
          flatness = 1.0;
          energy = 1.0;
        } else if (aJet > 0.0) {
          kind = 1.0;
          float angle = 6.2831853 * (aJet - 1.0) / max(1.0, aShape.w) + 0.17 + aMotion.y * 0.92;
          angle += s * (0.05 + 0.38 * jitter - 0.29 * age);
          vec3 radial = vec3(cos(angle), sin(angle), 0.0);
          side = vec3(-radial.y, radial.x, 0.0);
          float flare = spread * (0.65 + 0.50 * jitter) * (1.0 + 0.09 * release);
          float run = reach * (0.30 + 0.31 * stretch);
          center = radial * (flare * s * (1.46 - 0.46 * s)) + bore * (run * s * (0.8 + 0.2 * s));
          tangent = normalize(radial * (flare * (1.46 - 0.92 * s)) + bore * (run * (0.8 + 0.4 * s)));
          width = min(spread * (0.18 + 0.105 * stretch), run * 0.32);
          flatness = 0.62;
          energy = 0.61 * smoothstep(0.03, 0.31, s);
        } else {
          kind = 2.0;
          float signX = aJet == -1.0 ? 1.0 : -1.0;
          float port = aShape.z * pressure;
          vec3 radial = vec3(signX, 0.0, 0.0);
          side = vec3(0.0, signX, 0.0);
          center = port * (radial * (0.08 + 0.92 * s) + bore * (0.025 - 0.30 * s * s));
          tangent = normalize(radial * 0.92 - bore * (0.60 * s));
          width = port * 0.255;
          flatness = 0.83;
          energy = 0.76 * (1.0 - smoothstep(0.32, 0.84, age));
        }
        vec3 across = cross(side, tangent);
        vec3 wall = across * position.x + side * (position.y * flatness);
        float envelope = smoothstep(0.0, 0.16, s) * pow(max(0.0, 1.0 - s), 0.68);
        vec3 flow = vec3(position.xy * (1.25 - 0.53 * s), s * 4.7 - age * 3.4) + vec3(seed, 2.1 * seed, 0.6 * seed);
        float ripple = vnoise3(flow * 1.35) - 0.5;
        vec3 local = center + wall * (width * envelope * (1.0 + ripple * (0.85 + age * 0.55)));
        mat3 frame = mat3(aRight, cross(aAxis, aRight), aAxis);
        vec3 world = aOrigin + frame * local;
        vec3 eye = normalize(cameraPosition - world);
        vec3 normalDir = normalize(across * position.x * flatness + side * position.y);
        float chord = abs(dot(eye, frame * normalDir));
        float axial = dot(eye, frame * tangent);
        float depth = min(1.0, sqrt(chord * chord + axial * axial * 0.42));
        float alignment = smoothstep(0.66, 0.96, -(viewMatrix * vec4(aAxis, 0.0)).z);
        // 防准星眩光淡出只在枪口确实位于准星区时启用；腰射偏移枪口不遮挡准星，无需淡出
        vec4 originClip = projectionMatrix * viewMatrix * vec4(aOrigin, 1.0);
        float originLen = length(0.5 * originClip.xy / max(originClip.w, 0.0001));
        alignment *= 1.0 - smoothstep(0.06, 0.20, originLen);
        vUv = uv;
        vFlow = flow + vec3(0.6, -0.4, 0.2) * ripple;
        vProfile = vec4(depth, age, kind, alignment);
        vColor = aColor * (energy * aMotion.z);
        vCore = aCore * (energy * aMotion.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        vClip = gl_Position.xyw;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vFlow;
      varying vec3 vColor;
      varying vec3 vCore;
      varying vec4 vProfile;
      varying vec3 vClip;
      ${GLSL_NOISE}
      void main() {
        float s = vUv.y;
        float depth = vProfile.x;
        float age = vProfile.y;
        float spear = 1.0 - step(0.5, vProfile.z);
        float n = fbm3(vFlow * vec3(1.7, 1.7, 0.83));
        float fuel = 0.40 * depth + n * 0.96 - 0.27 * s;
        float erosion = smoothstep(0.36, 0.66, fuel - age * age * 0.59 + spear * 0.06);
        float body = smoothstep(0.10, 0.99, depth) * (1.0 - smoothstep(0.62, 1.0, s));
        float alpha = erosion * body * (1.0 - smoothstep(0.35, 1.0, age));
        float heat = fuel + spear * 0.12 - 0.39 * age;
        vec3 fringe = vColor * vec3(0.69, 0.19, 0.05);
        vec3 col = mix(fringe, vColor, smoothstep(0.55, 0.86, heat));
        col = mix(col, vCore, smoothstep(0.93, 1.20, heat));
        vec2 offset = 0.5 * vClip.xy / max(vClip.z, 0.0001);
        float sight = mix(1.0, 0.03 + 0.97 * smoothstep(0.045, 0.24, length(offset)), vProfile.w);
        alpha *= sight;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `
  })
}

/* ------------------------------------------------------------------ *
 * 3. 多轴着色器环（冲击波 / 危险预警 / 目标信标 / 命中闪光）
 * ------------------------------------------------------------------ */

function createRingMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(0xff7a1a) },
      uColorB: { value: new THREE.Color(0xff3b2f) },
      uProgress: { value: 0 },
      uHdr: { value: 2.4 },
      uFloorY: { value: -1e6 },
      uMode: { value: 0 },
      uSpin: { value: 0 },
      uTime: { value: 0 },
      uFill: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uColorB;
      uniform float uProgress;
      uniform float uHdr;
      uniform float uFloorY;
      uniform float uMode;
      uniform float uSpin;
      uniform float uTime;
      uniform float uFill;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      ${GLSL_NOISE}
      void main() {
        if (vWorldPos.y < uFloorY) discard; // 倾斜/竖直能量环显式丢弃地面以下像素（零穿地）
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x) + uSpin;
        float a = 0.0;
        vec3 col = uColor;
        if (uMode < 0.5) {
          // 冲击波环：扩张高斯带 + 刻度
          float targetR = mix(0.16, 0.94, uProgress);
          float bandArg = (r - targetR) / 0.065;
          float band = exp(-bandArg * bandArg);
          float ticks = 0.72 + 0.28 * smoothstep(0.4, 0.85, sin(ang * 24.0 + uProgress * 6.0));
          float fade = (1.0 - smoothstep(0.55, 1.0, uProgress)) * smoothstep(0.0, 0.08, uProgress);
          a = band * ticks * fade;
        } else if (uMode < 1.5) {
          // 危险预警：外环 + 由内向外填充 + 警示斜纹（仅水平烘焙，旋转在着色器内）
          float outerArg = (r - 0.94) / 0.045;
          float outer = exp(-outerArg * outerArg);
          float fillArg = (r - uFill * 0.94) / 0.05;
          float fillEdge = exp(-fillArg * fillArg);
          float inside = (1.0 - smoothstep(uFill * 0.94 - 0.02, uFill * 0.94, r)) * 0.22;
          float stripes = 0.55 + 0.45 * step(0.5, fract((p.x + p.y) * 6.0 - uTime * 1.5));
          float blink = 0.65 + 0.35 * sin(uTime * 18.0);
          a = (outer * 0.95 + fillEdge * 0.8 + inside * stripes) * blink * (1.0 - smoothstep(0.92, 1.0, uProgress));
          col = mix(uColor, uColorB, smoothstep(0.6, 1.0, uProgress));
        } else if (uMode < 2.5) {
          // 目标信标环：旋转刻度 + 呼吸（自转只由 uSpin 驱动，不触碰网格 rotation.x/z）
          float ringArgA = (r - 0.9) / 0.04;
          float ringArgB = (r - 0.62) / 0.03;
          float ring = exp(-ringArgA * ringArgA) + 0.5 * exp(-ringArgB * ringArgB);
          float ticks = smoothstep(0.55, 0.9, sin(ang * 16.0));
          float breath = 0.7 + 0.3 * sin(uTime * 3.2);
          float inner = (1.0 - smoothstep(0.0, 0.9, r)) * 0.10;
          a = (ring * (0.55 + 0.45 * ticks) + inner) * breath * (1.0 - smoothstep(0.85, 1.0, uProgress));
        } else {
          // 命中闪光：十字星芒 + 快速扩散
          float burstArg = (r - (0.15 + uProgress * 0.75)) / 0.08;
          float burst = exp(-burstArg * burstArg);
          float star = exp(-abs(p.x) * 26.0 - abs(p.y) * 3.5) + exp(-abs(p.y) * 26.0 - abs(p.x) * 3.5);
          float fade = 1.0 - smoothstep(0.3, 1.0, uProgress);
          a = (burst * 0.8 + star * 0.55 * (1.0 - r)) * fade;
        }
        if (a < 0.004) discard;
        gl_FragColor = vec4(col * uHdr * a, a);
      }
    `
  })
}

/* ------------------------------------------------------------------ *
 * 4. 受击表面贴花（溅血 / 焦痕）
 * ------------------------------------------------------------------ */

function createDecalMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(0x4a0d0d) },
      uEmber: { value: new THREE.Color(0xff7a1a) },
      uMode: { value: 0 },
      uAge: { value: 0 },
      uLife: { value: 10 },
      uSeed: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uEmber;
      uniform float uMode;
      uniform float uAge;
      uniform float uLife;
      uniform float uSeed;
      varying vec2 vUv;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);
        float t = clamp(uAge / max(uLife, 0.001), 0.0, 1.0);
        float a;
        vec3 col = uColor;
        if (uMode < 0.5) {
          // 有机溅射：不规则瓣 + 飞溅点
          float lobes = 0.70 + 0.20 * sin(ang * 5.0 + uSeed) + 0.13 * cos(ang * 9.0 + 1.3 + uSeed);
          float mask = 1.0 - smoothstep(lobes * 0.45, lobes, r);
          float dots = step(0.82, vnoise2(p * 7.0 + uSeed)) * (1.0 - smoothstep(0.6, 1.0, r));
          a = max(mask, dots * 0.8) * 0.82;
        } else {
          // 金属焦痕：暗核 + 冷却余烬边 exp(-32t)
          float core = 1.0 - smoothstep(0.25, 0.85, r + 0.18 * vnoise2(p * 4.0 + uSeed));
          float emberArg = (r - 0.72) / 0.12;
          float ember = exp(-emberArg * emberArg) * exp(-32.0 * uAge);
          a = core * 0.78;
          col = mix(uColor, uEmber, clamp(ember * 1.6, 0.0, 1.0));
          a = max(a, ember * 0.9);
        }
        a *= (1.0 - smoothstep(0.75, 1.0, t)) * smoothstep(0.0, 0.03, t + 0.03);
        if (a < 0.02) discard;
        gl_FragColor = vec4(col, a);
      }
    `
  })
}

/**
 * 非索引不对称 8 面劈裂多面体（6 顶点 → 24 顶点 · 平直法线）
 * 配方 vfx.imp.polyhedral_debris_burst：硬朗金属 / 石块 / 玻璃碎屑观感，禁止圆钝晶体
 */
function createFacetedShardGeometry() {
  const verts = [
    [0.0, 1.0, 0.0],
    [0.86, 0.12, 0.34],
    [-0.72, 0.2, 0.52],
    [-0.34, -0.06, -0.9],
    [0.52, -0.82, -0.22],
    [-0.6, -0.74, 0.28]
  ]
  const faces = [
    [0, 1, 2], [0, 2, 3], [0, 3, 1],
    [1, 4, 2], [2, 4, 5], [2, 5, 3],
    [3, 5, 4], [3, 4, 1]
  ]
  const positions = []
  for (const f of faces) {
    const a = verts[f[0]]
    let b = verts[f[1]]
    let c = verts[f[2]]
    // 保证外法线：与面心方向点乘为负则翻转绕序
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1])
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    const cx = (a[0] + b[0] + c[0]) / 3
    const cy = (a[1] + b[1] + c[1]) / 3
    const cz = (a[2] + b[2] + c[2]) / 3
    if (nx * cx + ny * cy + nz * cz < 0) {
      const tmp = b
      b = c
      c = tmp
    }
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  geometry.scale(0.064, 0.064, 0.064)
  return geometry
}

/**
 * 双交叉面碎裂闪光几何（XY 面 + YZ 面，沿表面法线朝向）
 * 配方 vfx.imp.polyhedral_debris_burst：6 槽闪片 · 3 模式 · 1.9 rad/s 自旋
 */
function createCrossedQuadGeometry() {
  const geometry = new THREE.BufferGeometry()
  const positions = [
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
    0, -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1
  ]
  const uvs = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
  return geometry
}

function createShatterFlashMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(0xffc400) },
      uProgress: { value: 0 },
      uHdr: { value: 3.0 },
      uMode: { value: 0 },
      uSeed: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uProgress;
      uniform float uHdr;
      uniform float uMode;
      uniform float uSeed;
      varying vec2 vUv;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float fade = 1.0 - smoothstep(0.35, 1.0, uProgress);
        float a = 0.0;
        if (uMode < 0.5) {
          // 模式 0：8 瓣 FBM 锯齿星芒 + 高斯核
          float petals = pow(max(0.0, cos(ang * 4.0 + uSeed)), 3.0) + 0.6 * pow(max(0.0, cos(ang * 4.0 + uSeed + 0.785)), 5.0);
          float jag = fbm2(vec2(ang * 3.0 + uSeed, r * 6.0 - uProgress * 4.0));
          float star = petals * smoothstep(1.0, 0.15, r) * (0.55 + 0.75 * jag);
          float core = exp(-r * r * 9.0);
          a = (star * 0.9 + core) * fade;
        } else if (uMode < 1.5) {
          // 模式 1：六边蛛网 + 5 向放射裂纹
          vec2 s = vec2(1.0, 1.7320508);
          vec2 q = p * 7.2;
          vec2 a1 = mod(q, s) - s * 0.5;
          vec2 a2 = mod(q - s * 0.5, s) - s * 0.5;
          vec2 g = abs(dot(a1, a1) < dot(a2, a2) ? a1 : a2);
          float hexEdge = 0.5 - max(dot(g, normalize(s)), g.x);
          float web = smoothstep(0.09, 0.0, hexEdge) * (1.0 - smoothstep(0.55, 1.0, r));
          float cracks = pow(max(0.0, cos(ang * 2.5 + uSeed)), 24.0) * smoothstep(1.0, 0.1, r);
          a = (web * 0.8 + cracks * 0.9) * fade;
        } else {
          // 模式 2：碎石尘浪环
          float ringR = 0.15 + uProgress * 0.82;
          float ringArg = (r - ringR) / 0.14;
          float ring = exp(-ringArg * ringArg);
          float n = fbm2(p * 5.0 + uSeed);
          a = ring * (0.45 + 0.75 * n) * fade;
        }
        if (a < 0.004) discard;
        gl_FragColor = vec4(uColor * uHdr * a, a);
      }
    `
  })
}

/* ------------------------------------------------------------------ *
 * 5. 主系统
 * ------------------------------------------------------------------ */

export function createVfxSystem({ scene, camera = null, stageCanvas = null, screenFx = null } = {}) {
  const root = new THREE.Group()
  root.name = 's05b_vfx_root'
  markVfxMesh(root)
  scene?.add?.(root)

  const random = makeSeededRandom(20261229)
  let groundHeightFn = null
  let time = 0

  const _dir = new THREE.Vector3()
  const _right = new THREE.Vector3()
  const _up = new THREE.Vector3()
  const _pos = new THREE.Vector3()
  const _head = new THREE.Vector3()
  const _tail = new THREE.Vector3()
  const _axis = new THREE.Vector3()
  const _ndc = new THREE.Vector3()
  const _trackPos = new THREE.Vector3()
  const _trackQuat = new THREE.Quaternion()
  const _quat = new THREE.Quaternion()
  const _spinQuat = new THREE.Quaternion()
  const _color = new THREE.Color()
  const _colorB = new THREE.Color()
  const _chunkDummy = new THREE.Object3D()
  const _chunkColor = new THREE.Color()
  const _fwd = new THREE.Vector3()
  const _scratch = new THREE.Vector3()
  let screenX = 0.5
  let screenY = 0.5

  /* 相机中心占位枪口自动校正：模板武器系统（未挂载视图模型）把 muzzle 放在视轴正前方 0.55m，
     会让枪口焰压住准星、曳光完全端视不可见。仅当 muzzle 距视轴 < 1cm 且距相机 < 1.2m
     （即「无视图模型」的占位签名）时套用默认腰射偏移；S06 传入真实 socket 后自动失效。 */
  const HIP_MUZZLE_OFFSET = new THREE.Vector3(0.17, -0.13, 0)
  const _hipRight = new THREE.Vector3()
  const _hipUp = new THREE.Vector3()
  const _hipFwd = new THREE.Vector3()
  const _hipTmp = new THREE.Vector3()
  const _muzzle = new THREE.Vector3()
  let hipOffsetEnabled = true

  function isPlaceholderMuzzle(p) {
    if (!camera || !hipOffsetEnabled) return false
    camera.updateWorldMatrix(true, false)
    _hipTmp.setFromMatrixPosition(camera.matrixWorld)
    _hipTmp.subVectors(p, _hipTmp)
    const dist = _hipTmp.length()
    if (dist < 1e-4 || dist > 1.2) return false
    _hipFwd.setFromMatrixColumn(camera.matrixWorld, 2).negate()
    const along = _hipTmp.dot(_hipFwd)
    if (along <= 0) return false
    return dist * dist - along * along < 1e-4
  }

  function applyHipOffset(out) {
    if (!camera) return
    _hipRight.setFromMatrixColumn(camera.matrixWorld, 0)
    _hipUp.setFromMatrixColumn(camera.matrixWorld, 1)
    out.addScaledVector(_hipRight, HIP_MUZZLE_OFFSET.x).addScaledVector(_hipUp, HIP_MUZZLE_OFFSET.y)
  }

  function setHipMuzzleOffset(offset) {
    if (offset === null || offset === undefined) { hipOffsetEnabled = false; return }
    HIP_MUZZLE_OFFSET.set(offset.x || 0, offset.y || 0, offset.z || 0)
    hipOffsetEnabled = true
  }

  function groundY(x, z) {
    if (groundHeightFn) {
      const v = groundHeightFn(x, z)
      if (Number.isFinite(v)) return v
    }
    const qa = typeof window !== 'undefined' ? window.__FPS_QA__ : null
    if (qa && typeof qa.getGroundHeight === 'function') {
      const v = qa.getGroundHeight(x, z)
      if (Number.isFinite(v)) return v
    }
    return 0
  }

  function floorAt(position, floorY) {
    if (Number.isFinite(floorY)) return floorY
    return groundY(position.x, position.z)
  }

  function projectToScreen(position) {
    if (!camera) return false
    camera.updateWorldMatrix(true, false)
    _ndc.copy(position).project(camera)
    if (!(_ndc.z >= -1 && _ndc.z <= 1)) return false
    screenX = 0.5 + 0.5 * _ndc.x
    screenY = 0.5 + 0.5 * _ndc.y
    return true
  }

  /* ---- 5.1 条带池 ---- */
  const glowPool = createRibbonPool(1536, false, 's05b_glow_streaks', random)
  const darkPool = createRibbonPool(512, true, 's05b_dark_streaks', random)
  root.add(glowPool.mesh)
  root.add(darkPool.mesh)

  /* ---- 5.2 3D 体积枪口焰池 ---- */
  const MAX_MUZZLES = 12
  const MUZZLE_STRIDE = 22
  const muzzleGeo = createMuzzleJetGeometry(8)
  const muzzleData = new Float32Array(MAX_MUZZLES * MUZZLE_STRIDE)
  const muzzleBuf = new THREE.InstancedInterleavedBuffer(muzzleData, MUZZLE_STRIDE, 1)
  muzzleBuf.setUsage(THREE.DynamicDrawUsage)
  {
    let off = 0
    for (const [name, w] of [['aOrigin', 3], ['aAxis', 3], ['aRight', 3], ['aShape', 4], ['aMotion', 3], ['aColor', 3], ['aCore', 3]]) {
      muzzleGeo.setAttribute(name, new THREE.InterleavedBufferAttribute(muzzleBuf, w, off))
      off += w
    }
  }
  const muzzleMat = createMuzzleJetMaterial()
  const muzzleMesh = markVfxMesh(new THREE.Mesh(muzzleGeo, muzzleMat))
  muzzleMesh.name = 's05b_volumetric_flash'
  muzzleMesh.visible = false
  muzzleMesh.renderOrder = 11
  root.add(muzzleMesh)
  const muzzleRange = { start: 0, count: 0 }
  const muzzles = []
  for (let i = 0; i < MAX_MUZZLES; i++) {
    muzzles.push({
      active: false, age: 0, life: 0, seed: 0, hdrGain: 3,
      ox: 0, oy: 0, oz: 0, ax: 0, ay: 0, az: 1, rx: 1, ry: 0, rz: 0,
      length: 0.4, radius: 0.15, vent: 0.07, petals: 6,
      cr: 1, cg: 1, cb: 1, kr: 1, kg: 1, kb: 1, track: null, hipOffset: false
    })
  }
  let muzzleCursor = 0

  function spawnMuzzleFlash({ origin, axis, colorHex = VFX_PALETTE.flameMid, coreHex = VFX_PALETTE.flameCore, scale = 0.42, petals = 6, ventLength = 0.36, duration = 0.115, hdrGain = 3.3, track = null, hipOffset = false }) {
    if (!origin || !axis) return
    let slot = muzzles.find(m => !m.active)
    if (!slot) {
      slot = muzzles[muzzleCursor]
      muzzleCursor = (muzzleCursor + 1) % MAX_MUZZLES
    }
    const refUp = Math.abs(axis.y) > 0.94 ? ALT_UP : UP
    _right.crossVectors(axis, refUp).normalize()
    _color.setHex(colorHex)
    _colorB.setHex(coreHex)
    slot.active = true
    slot.age = 0
    slot.life = Math.max(0.05, duration)
    slot.seed = random() * 97 + 1
    slot.hdrGain = hdrGain
    slot.ox = origin.x; slot.oy = origin.y; slot.oz = origin.z
    slot.ax = axis.x; slot.ay = axis.y; slot.az = axis.z
    slot.rx = _right.x; slot.ry = _right.y; slot.rz = _right.z
    slot.length = 1.22 * scale
    slot.radius = 0.43 * scale
    slot.vent = ventLength * scale
    slot.petals = Math.max(2, Math.min(8, petals))
    slot.cr = _color.r; slot.cg = _color.g; slot.cb = _color.b
    slot.kr = _colorB.r; slot.kg = _colorB.g; slot.kb = _colorB.b
    slot.track = track
    slot.hipOffset = hipOffset === true
  }

  /* ---- 5.3 常量可见点光池（6 盏 · 只调制 intensity） ---- */
  const lightPool = []
  for (let i = 0; i < 6; i++) {
    const light = new THREE.PointLight(0xffb44c, 0, 12, 2)
    light.castShadow = false
    Object.defineProperty(light, 'visible', {
      enumerable: true,
      configurable: true,
      get() { return true },
      set(value) { if (!value) this.intensity = 0 }
    })
    root.add(light)
    lightPool.push({ light, age: 0, life: 0, peak: 0, power: 2, flicker: 0 })
  }

  function pulseLight(position, colorHex, intensity, distance = 10, life = 0.1, power = 2, flicker = 0) {
    let slot = lightPool[0]
    for (let i = 0; i < lightPool.length; i++) {
      const cand = lightPool[i]
      if (cand.life <= 0) { slot = cand; break }
      if (cand.light.intensity < slot.light.intensity) slot = cand
    }
    slot.light.position.copy(position)
    slot.light.color.setHex(colorHex)
    slot.light.distance = Math.max(1, distance)
    slot.light.intensity = Math.max(0, intensity)
    slot.peak = Math.max(0, intensity)
    slot.age = 0
    slot.life = Math.max(0.02, life)
    slot.power = power
    slot.flicker = flicker
  }

  /* ---- 5.4 多轴环池（水平烘焙几何 + 竖直几何） ---- */
  const ringFlatGeo = new THREE.PlaneGeometry(2, 2)
  ringFlatGeo.rotateX(-Math.PI / 2) // 水平烘焙：此后只允许 rotation.y（自转由着色器 uSpin 完成）
  const ringUprightGeo = new THREE.PlaneGeometry(2, 2)
  const ringPool = []
  for (let i = 0; i < 18; i++) {
    const mat = createRingMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(ringFlatGeo, mat))
    mesh.userData.floorClippedShader = true
    mesh.visible = false
    mesh.renderOrder = 8
    root.add(mesh)
    ringPool.push({ mesh, mat, age: 0, life: 0, start: 1, end: 1, spin: 0, beacon: false })
  }

  function spawnRing({
    position, colorHex = VFX_PALETTE.flameMid, colorBHex = VFX_PALETTE.dangerRed,
    startScale = 0.4, endScale = 5.0, life = 0.45, mode = 0, flat = true,
    tiltX = 0, tiltZ = 0, hdr = 2.4, spin = 1.6, floorY = null, beacon = false
  }) {
    let slot = null
    for (let i = 0; i < ringPool.length; i++) {
      if (ringPool[i].life <= 0) { slot = ringPool[i]; break }
    }
    if (!slot) return null
    const safeFloorY = floorAt(position, floorY)
    slot.mesh.geometry = flat ? ringFlatGeo : ringUprightGeo
    slot.mesh.position.copy(position)
    if (flat) {
      slot.mesh.position.y = Math.max(position.y, safeFloorY + 0.06)
      slot.mesh.rotation.set(0, 0, 0)
    } else {
      slot.mesh.rotation.set(tiltX, 0, tiltZ)
    }
    slot.mesh.scale.setScalar(startScale)
    slot.mesh.visible = true
    slot.mat.uniforms.uColor.value.setHex(colorHex)
    slot.mat.uniforms.uColorB.value.setHex(colorBHex)
    slot.mat.uniforms.uProgress.value = 0
    slot.mat.uniforms.uHdr.value = hdr
    slot.mat.uniforms.uFloorY.value = safeFloorY + 0.02
    slot.mat.uniforms.uMode.value = mode
    slot.mat.uniforms.uSpin.value = 0
    slot.mat.uniforms.uFill.value = 0
    slot.start = startScale
    slot.end = endScale
    slot.age = 0
    slot.life = Math.max(0.08, life)
    slot.spin = spin
    slot.beacon = beacon
    return slot
  }

  /* ---- 5.5 多面体碎片实例池（vfx.imp.polyhedral_debris_burst） ---- */
  const MAX_CHUNKS = 512
  const chunkGeo = createFacetedShardGeometry()
  const chunkMat = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.62, side: THREE.DoubleSide })
  // 撕裂金属的余热辉光：按实例 aHeat 注入自发光（有机碎块 heat = 0 不发光）
  const chunkHeat = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CHUNKS), 1)
  chunkHeat.setUsage(THREE.DynamicDrawUsage)
  chunkGeo.setAttribute('aHeat', chunkHeat)
  chunkMat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHeat;\nvarying float vHeat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = aHeat;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHeat;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(3.4, 1.15, 0.24) * vHeat * vHeat;')
  }
  const chunkMesh = markVfxMesh(new THREE.InstancedMesh(chunkGeo, chunkMat, MAX_CHUNKS))
  chunkMesh.name = 's05b_poly_debris'
  chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  chunkMesh.count = 0
  for (let i = 0; i < MAX_CHUNKS; i++) chunkMesh.setColorAt(i, _chunkColor.setHex(0xffffff))
  if (chunkMesh.instanceColor) chunkMesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
  root.add(chunkMesh)
  const chunks = []
  for (let i = 0; i < MAX_CHUNKS; i++) {
    chunks.push({
      active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0,
      scale: 1, age: 0, life: 1, floorY: 0, r: 1, g: 1, b: 1,
      drag: 0.42, bounce: 0.54, friction: 0.72, gravity: 13, sx: 1, sy: 1, sz: 1, heat: 1
    })
  }
  let chunkCursor = 0
  let chunkCount = 0

  function spawnDebrisBurst({
    position, normal = UP, count = 8, colorHex = 0x6c7684, speed = 8.4, scale = 1.0,
    floorY = 0, spread = 0.72, bounce = 0.54, friction = 0.72, drag = 0.42, gravity = 13, heat = 1
  }) {
    if (!position) return
    _chunkColor.setHex(colorHex)
    const n = Math.min(112, Math.max(2, count))
    if (Math.abs(normal.y) > 0.94) _up.set(1, 0, 0)
    else _up.set(0, 1, 0)
    _right.crossVectors(normal, _up).normalize()
    _up.crossVectors(_right, normal)
    for (let i = 0; i < n; i++) {
      let c
      if (chunkCount < MAX_CHUNKS) c = chunks[chunkCount++]
      else {
        c = chunks[chunkCursor]
        chunkCursor = (chunkCursor + 1) % MAX_CHUNKS
      }
      // 三梯队：25% 英雄片 / 47% 中景 / 28% 细屑
      const tierFrac = i / n
      let scaleMul
      let speedMul
      let spinMul
      if (tierFrac < 0.25) {
        scaleMul = 1.45 + random() * 0.72
        speedMul = 0.58 + random() * 0.48
        spinMul = 0.65
      } else if (tierFrac < 0.72) {
        scaleMul = 0.9 + random() * 0.55
        speedMul = 0.78 + random() * 0.62
        spinMul = 1.0
      } else {
        scaleMul = 0.48 + random() * 0.42
        speedMul = 1.02 + random() * 0.72
        spinMul = 1.45
      }
      let dx
      let dy
      let dz
      if (spread >= 0.94) {
        // 全向爆裂
        const u = random() * 2 - 1
        const a = random() * TAU
        const s = Math.sqrt(Math.max(0, 1 - u * u))
        dx = Math.cos(a) * s
        dy = u
        dz = Math.sin(a) * s
      } else {
        // 沿法线的锥形喷射
        const theta = random() * spread * Math.PI * 0.58
        const phi = random() * TAU
        const sinT = Math.sin(theta)
        const cosT = Math.cos(theta)
        const cx = Math.cos(phi) * sinT
        const cy = Math.sin(phi) * sinT
        dx = normal.x * cosT + _right.x * cx + _up.x * cy
        dy = normal.y * cosT + _right.y * cx + _up.y * cy
        dz = normal.z * cosT + _right.z * cx + _up.z * cy
      }
      const v = speed * speedMul
      c.active = true
      c.x = position.x + (random() - 0.5) * 0.18
      c.y = position.y + (random() - 0.5) * 0.14
      c.z = position.z + (random() - 0.5) * 0.18
      c.vx = dx * v
      c.vy = dy * v + 0.22 + random() * 0.28
      c.vz = dz * v
      c.rx = random() * TAU
      c.ry = random() * TAU
      c.rz = random() * TAU
      c.vrx = (random() - 0.5) * 20 * spinMul
      c.vry = (random() - 0.5) * 20 * spinMul
      c.vrz = (random() - 0.5) * 20 * spinMul
      c.scale = scale * scaleMul
      // 交替非均匀三轴拉伸（硬朗碎片轮廓）
      if (i % 2 === 0) { c.sx = 1.32; c.sy = 0.2; c.sz = 0.98 }
      else { c.sx = 0.62; c.sy = 1.18; c.sz = 0.74 }
      c.age = 0
      c.life = 2.0 + random() * 0.4
      c.floorY = floorY
      c.drag = drag
      c.bounce = bounce
      c.friction = friction
      c.gravity = gravity
      c.r = _chunkColor.r; c.g = _chunkColor.g; c.b = _chunkColor.b
      c.heat = heat
    }
  }

  /* ---- 5.6 贴花池 ---- */
  const MAX_DECALS = 48
  const decalGeo = new THREE.PlaneGeometry(1, 1)
  const decalPool = []
  for (let i = 0; i < MAX_DECALS; i++) {
    const mat = createDecalMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(decalGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 4
    root.add(mesh)
    decalPool.push({ mesh, mat, age: 0, life: 0 })
  }
  let decalCursor = 0

  function spawnSurfaceDecal({ position, normal = UP, colorHex = 0x4a0d0d, radius = 0.65, life = 14, mode = 0, emberHex = VFX_PALETTE.flameMid }) {
    if (!position) return
    const slot = decalPool[decalCursor]
    decalCursor = (decalCursor + 1) % MAX_DECALS
    _pos.copy(normal).normalize()
    _quat.setFromUnitVectors(PLANE_NORMAL, _pos)
    _spinQuat.setFromAxisAngle(PLANE_NORMAL, random() * TAU)
    _quat.multiply(_spinQuat)
    slot.mesh.quaternion.copy(_quat)
    slot.mesh.position.copy(position).addScaledVector(_pos, 0.012 + (decalCursor % 7) * 0.001)
    slot.mesh.scale.setScalar(radius * (0.8 + random() * 0.55))
    slot.mat.uniforms.uColor.value.setHex(colorHex)
    slot.mat.uniforms.uEmber.value.setHex(emberHex)
    slot.mat.uniforms.uMode.value = mode
    slot.mat.uniforms.uAge.value = 0
    slot.mat.uniforms.uLife.value = life
    slot.mat.uniforms.uSeed.value = random() * 20
    slot.mesh.visible = true
    slot.age = 0
    slot.life = life
  }

  /* ---- 5.6b 碎裂闪光池（双交叉面 · 3 模式 · 6 槽） ---- */
  const MAX_FLASHES = 6
  const flashGeo = createCrossedQuadGeometry()
  const flashPool = []
  for (let i = 0; i < MAX_FLASHES; i++) {
    const mat = createShatterFlashMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(flashGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 12
    root.add(mesh)
    flashPool.push({ mesh, mat, age: 0, life: 0, angle: 0, spin: 0, baseQuat: new THREE.Quaternion() })
  }
  let flashCursor = 0

  function spawnShatterFlash({ position, normal = UP, colorHex = VFX_PALETTE.sparkGold, mode = 0, scale = 1 }) {
    if (!position) return
    let slot = null
    for (let i = 0; i < MAX_FLASHES; i++) {
      if (flashPool[i].life <= 0) { slot = flashPool[i]; break }
    }
    if (!slot) {
      slot = flashPool[flashCursor]
      flashCursor = (flashCursor + 1) % MAX_FLASHES
    }
    _pos.copy(normal).normalize()
    slot.baseQuat.setFromUnitVectors(PLANE_NORMAL, _pos)
    slot.angle = 0
    slot.mesh.quaternion.copy(slot.baseQuat)
    slot.mesh.position.copy(position).addScaledVector(_pos, 0.04)
    slot.mesh.scale.setScalar(1.1 * scale)
    slot.mat.uniforms.uColor.value.setHex(colorHex)
    slot.mat.uniforms.uMode.value = mode
    slot.mat.uniforms.uProgress.value = 0
    slot.mat.uniforms.uSeed.value = random() * 50
    slot.mesh.visible = true
    slot.age = 0
    slot.life = 0.24
    slot.spin = 1.9
  }

  /* ---- 5.7 飞行窗口曳光（vfx.gun.ballistic_tracer） ---- */
  const MAX_FLIGHTS = 96
  const flights = []
  for (let i = 0; i < MAX_FLIGHTS; i++) {
    flights.push({
      active: false, serial: 0, age: 0, delay: 0,
      ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 1, dist: 0, speed: 0, len: 0, coreRatio: 0.5,
      r: 1, g: 1, b: 1, cr: 1, cg: 1, cb: 1, hdr: 3, width: 0.1, kind: 0, seed: 0
    })
  }
  let flightSerial = 0

  function launchFlights(from, to, preset, speedScale = 1, spread = 0) {
    _axis.subVectors(to, from)
    const distance = _axis.length()
    if (!Number.isFinite(distance) || distance < 1e-4) return false
    _axis.multiplyScalar(1 / distance)
    if (Math.abs(_axis.y) > 0.98) _up.set(1, 0, 0)
    else _up.set(0, 1, 0)
    _right.crossVectors(_axis, _up).normalize()
    _up.crossVectors(_right, _axis)
    const clampedSpread = Math.min(distance * 0.25, Math.max(0, spread))
    const count = Math.min(24, Math.max(1, Math.round(preset.pellets)))
    for (let j = 0; j < count; j++) {
      let slot = flights[0]
      for (let i = 0; i < MAX_FLIGHTS; i++) {
        if (!flights[i].active) { slot = flights[i]; break }
        if (flights[i].serial < slot.serial) slot = flights[i]
      }
      slot.active = true
      slot.serial = ++flightSerial
      slot.seed = (flightSerial * 0.61803399) % 1
      slot.delay = j * (preset.fireInterval || 0)
      slot.age = -slot.delay
      slot.ox = from.x; slot.oy = from.y; slot.oz = from.z
      _dir.subVectors(to, from)
      const a = j * 2.39996323
      const radius = clampedSpread * Math.sqrt((j * 0.75487767) % 1)
      _dir.addScaledVector(_right, Math.cos(a) * radius).addScaledVector(_up, Math.sin(a) * radius)
      slot.dist = _dir.length()
      _dir.multiplyScalar(1 / slot.dist)
      slot.dx = _dir.x; slot.dy = _dir.y; slot.dz = _dir.z
      slot.len = Math.min(preset.trailLength, 0.42 * slot.dist)
      slot.speed = preset.speed * Math.max(0.01, Math.min(10, speedScale))
      slot.coreRatio = preset.coreRatio
      slot.width = preset.width
      slot.kind = preset.kind
      slot.hdr = preset.hdrGain
      _color.setHex(preset.color)
      slot.r = _color.r; slot.g = _color.g; slot.b = _color.b
      _color.setHex(preset.coreColor)
      slot.cr = _color.r; slot.cg = _color.g; slot.cb = _color.b
    }
    return true
  }

  function writeFlights(dt) {
    for (let i = 0; i < MAX_FLIGHTS; i++) {
      const f = flights[i]
      if (!f.active) continue
      const prev = f.age
      f.age += dt
      if (f.age <= 0) continue
      let d = f.age * f.speed
      if (prev <= 0 && d >= f.dist) d = f.dist
      if (d >= f.dist + f.len) { f.active = false; continue }
      const headD = Math.min(f.dist, d)
      const hx = f.ox + f.dx * headD
      const hy = f.oy + f.dy * headD
      const hz = f.oz + f.dz * headD
      // 芯 / 焰 / 晕三层：尾缘随光头推进并按超程淡出
      emitBand(f, d, f.len * f.coreRatio, f.cr, f.cg, f.cb, 1.0, 1.0, 0.54, 0, 0)
      emitBand(f, d, f.len * 0.8, f.r, f.g, f.b, 0.56, 1.85, 0.66, f.kind, 0.1)
      emitBand(f, d, f.len, f.r, f.g, f.b, 0.45, 3.8, 0.84, 0, 0.55)
    }
  }

  function emitBand(f, d, length, r, g, b, gain, widthMul, taper, kind, base) {
    const past = Math.max(0, d - f.dist)
    if (past >= length) return
    const tailD = Math.max(0, d - length)
    const tx = f.ox + f.dx * tailD
    const ty = f.oy + f.dy * tailD
    const tz = f.oz + f.dz * tailD
    const hd = Math.min(f.dist, d)
    const fade = base + (1 - base) * (past / length)
    glowPool.emit(tx, ty, tz, f.ox + f.dx * hd, f.oy + f.dy * hd, f.oz + f.dz * hd,
      r * gain * f.hdr, g * gain * f.hdr, b * gain * f.hdr, f.width * widthMul, taper, kind, fade, f.seed, 0)
  }

  /* ---- 5.8 连锁电弧（vfx.bem.chain_lightning_arc） ---- */
  const MAX_ARCS = 16
  const ARC_POINTS = 14
  const arcs = []
  for (let i = 0; i < MAX_ARCS; i++) {
    arcs.push({
      active: false, age: 0, life: 0, delay: 0, lastJitter: -1,
      ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0,
      r: 0.3, g: 0.85, b: 1, cr: 0.95, cg: 1, cb: 1,
      width: 0.1, jitterAmp: 0.22, jitterHz: 21, seed: 0, branches: 4,
      pts: new Float32Array(ARC_POINTS * 3),
      br: new Float32Array(2 * 6 * 3)
    })
  }
  let arcCursor = 0

  function spawnArc({ from, to, colorHex = VFX_PALETTE.arcBlue, coreHex = VFX_PALETTE.flameCore, duration = 0.72, jitterHz = 21, jitterAmp = 0.22, boltWidth = 0.11, branchCount = 4, delay = 0 }) {
    if (!from || !to) return
    let slot = arcs.find(a => !a.active)
    if (!slot) {
      slot = arcs[arcCursor]
      arcCursor = (arcCursor + 1) % MAX_ARCS
    }
    slot.active = true
    slot.age = -Math.max(0, delay)
    slot.life = Math.max(0.12, duration)
    slot.lastJitter = -1
    slot.ax = from.x; slot.ay = from.y; slot.az = from.z
    slot.bx = to.x; slot.by = to.y; slot.bz = to.z
    slot.width = boltWidth
    slot.jitterAmp = jitterAmp
    slot.jitterHz = jitterHz
    slot.branches = Math.max(0, Math.min(6, branchCount))
    slot.seed = random() * 100
    _color.setHex(colorHex)
    slot.r = _color.r; slot.g = _color.g; slot.b = _color.b
    _color.setHex(coreHex)
    slot.cr = _color.r; slot.cg = _color.g; slot.cb = _color.b
    regenerateArc(slot)
  }

  function regenerateArc(a) {
    _axis.set(a.bx - a.ax, a.by - a.ay, a.bz - a.az)
    const len = Math.max(0.001, _axis.length())
    _axis.multiplyScalar(1 / len)
    if (Math.abs(_axis.y) > 0.98) _up.set(1, 0, 0)
    else _up.set(0, 1, 0)
    _right.crossVectors(_axis, _up).normalize()
    _up.crossVectors(_right, _axis)
    const amp = a.jitterAmp * Math.min(1.6, Math.max(0.35, len * 0.35))
    for (let i = 0; i < ARC_POINTS; i++) {
      const t = i / (ARC_POINTS - 1)
      const env = Math.sin(Math.PI * t)
      const jx = (random() - 0.5) * 2 * amp * env
      const jy = (random() - 0.5) * 2 * amp * env
      const o = i * 3
      a.pts[o] = a.ax + (a.bx - a.ax) * t + _right.x * jx + _up.x * jy
      a.pts[o + 1] = a.ay + (a.by - a.ay) * t + _right.y * jx + _up.y * jy
      a.pts[o + 2] = a.az + (a.bz - a.az) * t + _right.z * jx + _up.z * jy
    }
    // 分叉：从主干中段向外的短电弧
    for (let b = 0; b < 2; b++) {
      const start = 3 + Math.floor(random() * (ARC_POINTS - 6))
      const o0 = start * 3
      let px = a.pts[o0]
      let py = a.pts[o0 + 1]
      let pz = a.pts[o0 + 2]
      const dirX = _right.x * (random() - 0.5) * 2 + _up.x * (random() - 0.5) * 2 + _axis.x * 0.6
      const dirY = _right.y * (random() - 0.5) * 2 + _up.y * (random() - 0.5) * 2 + _axis.y * 0.6
      const dirZ = _right.z * (random() - 0.5) * 2 + _up.z * (random() - 0.5) * 2 + _axis.z * 0.6
      const step = len * 0.07
      for (let k = 0; k < 6; k++) {
        const o = (b * 6 + k) * 3
        a.br[o] = px
        a.br[o + 1] = py
        a.br[o + 2] = pz
        px += dirX * step + (random() - 0.5) * step
        py += dirY * step + (random() - 0.5) * step
        pz += dirZ * step + (random() - 0.5) * step
      }
    }
  }

  function writeArcs(dt) {
    for (let i = 0; i < MAX_ARCS; i++) {
      const a = arcs[i]
      if (!a.active) continue
      a.age += dt
      if (a.age < 0) continue
      if (a.age >= a.life) { a.active = false; continue }
      if (a.lastJitter < 0 || a.age - a.lastJitter >= 1 / a.jitterHz) {
        regenerateArc(a)
        a.lastJitter = a.age
      }
      const t = a.age / a.life
      const fade = Math.pow(1 - t, 0.7)
      const flick = 0.7 + 0.3 * Math.sin(a.age * 95 + a.seed)
      const gain = 3.4 * fade * flick
      for (let k = 0; k < ARC_POINTS - 1; k++) {
        const o = k * 3
        glowPool.emit(a.pts[o], a.pts[o + 1], a.pts[o + 2], a.pts[o + 3], a.pts[o + 4], a.pts[o + 5],
          a.cr * gain * 1.5, a.cg * gain * 1.5, a.cb * gain * 1.5, a.width, 0.9, 0, fade, a.seed, 0)
        glowPool.emit(a.pts[o], a.pts[o + 1], a.pts[o + 2], a.pts[o + 3], a.pts[o + 4], a.pts[o + 5],
          a.r * gain * 0.55, a.g * gain * 0.55, a.b * gain * 0.55, a.width * 3.6, 0.95, 2, fade * 0.8, a.seed, 0)
      }
      for (let b = 0; b < Math.min(2, a.branches); b++) {
        for (let k = 0; k < 5; k++) {
          const o = (b * 6 + k) * 3
          glowPool.emit(a.br[o], a.br[o + 1], a.br[o + 2], a.br[o + 3], a.br[o + 4], a.br[o + 5],
            a.r * gain * 0.9, a.g * gain * 0.9, a.b * gain * 0.9, a.width * 0.55, 0.8, 0, fade * 0.85, a.seed + k, 0)
        }
      }
    }
  }

  /* ---- 5.9 外部知识配方模块 ---- */
  const flamethrower = createFlamethrowerStream({ scene, camera })
  const weldSparks = createWeldSparkWaterfall({ scene, camera })
  const fireball = createFuelFireball({ scene, camera })

  /* ---- 5.10 武器档案 ---- */
  const weaponProfiles = new Map()
  const PROFILE_RIVET = {
    kind: 'rivet', pellets: 1, fireInterval: 0, speed: 190, trailLength: 2.4, width: 0.11,
    color: VFX_PALETTE.sparkGold, coreColor: VFX_PALETTE.flameCore, hdrGain: 3.8, coreRatio: 0.51, kindBand: 0,
    spread: 0, muzzleScale: 0.55, petals: 4, vent: 0.36, sparks: 8, trauma: 0.12
  }
  const PROFILE_SCATTER = {
    kind: 'saw', pellets: 7, fireInterval: 0.004, speed: 118, trailLength: 1.5, width: 0.13,
    color: VFX_PALETTE.flameMid, coreColor: VFX_PALETTE.flameCore, hdrGain: 3.4, coreRatio: 0.51, kindBand: 0,
    spread: 0.52, muzzleScale: 0.85, petals: 8, vent: 0.36, sparks: 14, trauma: 0.26
  }
  const PROFILE_FLAME = { ...PROFILE_RIVET, kind: 'flame', stream: true }
  const flightPreset = {
    pellets: 1, fireInterval: 0, speed: 190, trailLength: 2.4, width: 0.11,
    hdrGain: 3.8, coreRatio: 0.51, kind: 0, color: VFX_PALETTE.sparkGold, coreColor: VFX_PALETTE.flameCore
  }
  function setWeaponProfile(id, profile) {
    if (id) weaponProfiles.set(String(id), { ...PROFILE_RIVET, ...profile })
  }
  setWeaponProfile('weapon_rivet_flamer_smg', PROFILE_RIVET)
  setWeaponProfile('weapon_sawblade_scattergun', PROFILE_SCATTER)
  setWeaponProfile('gadget_fuel_arc_canister', { ...PROFILE_RIVET, kind: 'canister', muzzleScale: 0.2, sparks: 2, trauma: 0.05 })

  function resolveProfile(weaponId, colorHex) {
    if (weaponId && weaponProfiles.has(String(weaponId))) return weaponProfiles.get(String(weaponId))
    if (colorHex === 0xffb84d || colorHex === 0xffb44c) return PROFILE_SCATTER
    return PROFILE_RIVET
  }

  /* ---- 5.11 火星 / 溅射辅助 ---- */
  function burstSparks({ position, normal = UP, count = 12, speed = 5, colorHex = VFX_PALETTE.sparkGold, hdrGain = 2.6, width = 0.026, life = 0.24, gravity = 9.8, drag = 1.2, bounce = 0.35, floorY = 0, dark = false, spread = 1.0 }) {
    if (!position) return
    _color.setHex(colorHex)
    const pool = dark ? darkPool : glowPool
    for (let i = 0; i < count; i++) {
      const sp = speed * (0.5 + random() * 0.8)
      const vx = (normal.x + (random() - 0.5) * 1.6 * spread) * sp
      const vy = (normal.y + random() * 1.1 * spread) * sp
      const vz = (normal.z + (random() - 0.5) * 1.6 * spread) * sp
      pool.spawn(position.x, position.y, position.z, vx, vy, vz,
        _color.r * hdrGain, _color.g * hdrGain, _color.b * hdrGain,
        width, life * (0.7 + random() * 0.9), gravity, drag, bounce, floorY, 0.35, 0, 0.045, 0)
    }
  }

  // 命中按 8 类表面材质分派（vfx.imp.multisurface_sparks 配方参数表）
  const IMPACT_TABLE = {
    metal:      { ribbons: 44, puffs: 8,  shards: 9,  lightCd: 9.5, contactSec: 0.200, decalLife: 9.0,  decalSize: 0.36, trauma: 0.12, bounce: 0.54, color: VFX_PALETTE.sparkGold, dark: false, decalMode: 1, decalColor: 0x14110f, chunkColor: 0x6c7684, flashMode: 0 },
    concrete:   { ribbons: 28, puffs: 16, shards: 10, lightCd: 4.5, contactSec: 0.273, decalLife: 10.0, decalSize: 0.48, trauma: 0.14, bounce: 0.32, color: 0xd5d8df, dark: false, decalMode: 1, decalColor: 0x1b1a18, chunkColor: 0x8a8d92, flashMode: 0 },
    wood_stone: { ribbons: 33, puffs: 12, shards: 8,  lightCd: 4.2, contactSec: 0.248, decalLife: 9.0,  decalSize: 0.46, trauma: 0.12, bounce: 0.30, color: 0xc9a26b, dark: false, decalMode: 1, decalColor: 0x1c1814, chunkColor: 0x6b5a45, flashMode: 0 },
    crystal:    { ribbons: 48, puffs: 13, shards: 8,  lightCd: 8.8, contactSec: 0.270, decalLife: 8.5,  decalSize: 0.46, trauma: 0.10, bounce: 0.52, color: 0x9fe8ff, dark: false, decalMode: 1, decalColor: 0x10181c, chunkColor: 0x9fb6c2, flashMode: 1 },
    energy:     { ribbons: 46, puffs: 12, shards: 0,  lightCd: 11,  contactSec: 0.284, decalLife: 5.5,  decalSize: 0.54, trauma: 0.16, bounce: 0,    color: VFX_PALETTE.arcBlue, dark: false, decalMode: 1, decalColor: 0x0e1a22, chunkColor: 0x4fd8ff, flashMode: 1 },
    water:      { ribbons: 55, puffs: 18, shards: 0,  lightCd: 3.8, contactSec: 0.322, decalLife: 0.88, decalSize: 1.25, trauma: 0.08, bounce: 0,    color: 0x8fd0ff, dark: true,  decalMode: 0, decalColor: 0x2a3a44, chunkColor: 0x8fd0ff, flashMode: 2 },
    snow_sand:  { ribbons: 41, puffs: 19, shards: 0,  lightCd: 3.2, contactSec: 0.299, decalLife: 8.0,  decalSize: 0.60, trauma: 0.09, bounce: 0.2,  color: 0xb89a72, dark: true,  decalMode: 1, decalColor: 0x3a2c1e, chunkColor: 0x9a8468, flashMode: 2 },
    organic:    { ribbons: 34, puffs: 13, shards: 6,  lightCd: 3.6, contactSec: 0.245, decalLife: 9.0,  decalSize: 0.62, trauma: 0.11, bounce: 0.15, color: 0x8e1b1b, dark: true,  decalMode: 0, decalColor: 0x4a0d0d, chunkColor: 0x6d1414, flashMode: 2 }
  }

  function classifySurface(surface) {
    switch (surface) {
      case 'organic':
      case 'flesh':
      case 'bio':
        return 'organic'
      case 'energy':
      case 'shield':
        return 'energy'
      case 'concrete':
        return 'concrete'
      case 'sand':
      case 'snow':
        return 'snow_sand'
      case 'canvas':
      case 'rubber':
      case 'wood':
        return 'wood_stone'
      case 'glass':
      case 'crystal':
      case 'lamp':
        return 'crystal'
      case 'water':
        return 'water'
      default:
        return 'metal'
    }
  }

  /* ------------------------------------------------------------------ *
   * 6. 事件接口（与 main.js / weapon_system.js / enemy_ai.js 完全兼容）
   * ------------------------------------------------------------------ */

  function onWeaponFire({ muzzlePos, targetPos, recoil = {}, colorHex = 0x69e6ff, weaponId = null, mode = null, trackMuzzle = null, muzzleScale = null, petals = null, ventLength = null } = {}) {
    if (!muzzlePos || !targetPos) return
    const profile = resolveProfile(weaponId, colorHex)
    // 占位枪口（视轴正中）自动校正为腰射位：枪口焰不压准星、曳光可见
    const hip = isPlaceholderMuzzle(muzzlePos)
    _muzzle.copy(muzzlePos)
    if (hip) applyHipOffset(_muzzle)
    _dir.subVectors(targetPos, _muzzle)
    const dist = Math.max(0.35, _dir.length())
    _dir.divideScalar(dist)

    const flameMode = profile.stream === true && mode === 'flame'
    const flashScale = muzzleScale ?? profile.muzzleScale
    if (!flameMode) {
      spawnMuzzleFlash({
        origin: _muzzle,
        axis: _dir,
        colorHex: colorHex,
        coreHex: VFX_PALETTE.flameCore,
        scale: flashScale,
        petals: petals ?? profile.petals,
        ventLength: ventLength ?? profile.vent,
        duration: profile.kind === 'saw' ? 0.13 : 0.115,
        hdrGain: 3.3,
        track: typeof trackMuzzle === 'function' ? trackMuzzle : null,
        hipOffset: hip
      })
      // 复用同一份飞行预设对象（避免每次开火展开新对象）
      flightPreset.pellets = profile.pellets
      flightPreset.fireInterval = profile.fireInterval
      flightPreset.speed = profile.speed
      flightPreset.trailLength = profile.trailLength
      flightPreset.width = profile.width
      flightPreset.hdrGain = profile.hdrGain
      flightPreset.coreRatio = profile.coreRatio
      flightPreset.kind = profile.kindBand
      flightPreset.color = colorHex
      flightPreset.coreColor = VFX_PALETTE.flameCore
      launchFlights(_muzzle, targetPos, flightPreset, 1, profile.spread)
      // 枪口硝烟（暗部锚点团）+ 余烬余辉（喷焰熄灭后残留的暖色热浪，约 0.3s）
      for (let i = 0; i < 5; i++) {
        _head.copy(_dir).multiplyScalar(0.6 + random() * 1.2)
        _head.y += 0.35 + random() * 0.5
        fireball.emitSmoke({ position: _muzzle, velocity: _head, size: 0.16, endSize: 0.5 + random() * 0.28, life: 0.46 + random() * 0.35, colorHex: 0x6e5d4c, opacity: 0.55 })
      }
      for (let i = 0; i < 2; i++) {
        _head.copy(_dir).multiplyScalar(1.4 + random() * 1.2)
        _head.y += 0.2 + random() * 0.4
        fireball.emitFlame({ position: _muzzle, velocity: _head, size: 0.1, endSize: 0.36, life: 0.28 + random() * 0.12, colorHex: VFX_PALETTE.flameMid, hdrGain: 1.6 })
      }
      // 点光沿轴前移 0.14 × 焰长，寿命 0.88 × 焰时长
      _scratch.copy(_muzzle).addScaledVector(_dir, 0.14 * 1.22 * flashScale)
      pulseLight(_scratch, profile.kind === 'saw' ? VFX_PALETTE.flameMid : VFX_PALETTE.sparkGold, profile.kind === 'saw' ? 9.5 : 6.2, 9, 0.1, 1.85, 0)
    } else {
      // 喷火模式：单次开火触发一段自终止的火舌（持续喷火由 S06 每帧调用 onFlamethrower）
      flamethrower.burst({ origin: _muzzle, direction: _dir, range: 9, coneDeg: 22, duration: 0.22, intensity: 1, floorY: floorAt(muzzlePos, null), colorHex: VFX_PALETTE.flameMid })
    }

    burstSparks({
      position: _muzzle, normal: _dir, count: profile.sparks, speed: 3.4,
      colorHex: VFX_PALETTE.sparkGold, hdrGain: 2.6, width: 0.02, life: 0.12, gravity: 6.5, drag: 1.5, bounce: 0,
      floorY: -1e6, spread: 0.7
    })
    screenFx?.addWeaponRecoil?.(recoil)
    screenFx?.addTrauma?.(profile.trauma)
  }

  function onFlamethrower({ active = false, origin = null, direction = null, range = 9, coneDeg = 22, intensity = 1, floorY = null } = {}) {
    if (!origin || !direction) return
    flamethrower.setStream(Boolean(active), origin, direction, { range, coneDeg, intensity, floorY: floorAt(origin, floorY) })
  }

  function onImpact({ position, normal = UP, surface = 'metal', crit = false, floorY = null } = {}) {
    if (!position) return
    const kind = classifySurface(surface)
    const cfg = IMPACT_TABLE[kind]
    const ground = floorAt(position, floorY)
    const mult = crit ? 1.6 : 1

    // 1) 条带：表面材质永远决定颜色与形态（武器颜色绝不覆盖 organic 溅血）
    burstSparks({
      position, normal, count: Math.round(cfg.ribbons * mult), speed: crit ? 8.6 : 6.4, colorHex: cfg.color,
      hdrGain: cfg.dark ? 0.55 : (crit ? 3.6 : 2.8), width: cfg.dark ? 0.044 : 0.026,
      life: cfg.dark ? 0.34 : 0.24, gravity: cfg.dark ? 13.5 : 9.8, drag: 1.2,
      bounce: cfg.bounce > 0 ? 0.4 : 0, floorY: ground, dark: cfg.dark, spread: 1.0
    })

    // 2) 烟尘：暗部锚点团 + 少量加色高光团
    const puffs = Math.round(cfg.puffs * (crit ? 1.3 : 1))
    for (let i = 0; i < puffs; i++) {
      _head.copy(normal).multiplyScalar(1.2 + random() * 1.6)
      _head.x += (random() - 0.5) * 1.2
      _head.y += random() * 0.8
      _head.z += (random() - 0.5) * 1.2
      _scratch.set(position.x + (random() - 0.5) * 0.2, position.y + (random() - 0.5) * 0.15, position.z + (random() - 0.5) * 0.2)
      fireball.emitSmoke({
        position: _scratch, velocity: _head, size: 0.3 + random() * 0.25, endSize: 0.9 + random() * 0.6,
        life: 0.5 + random() * 0.35, colorHex: cfg.dark ? 0x3a2a22 : 0x4a4038, opacity: 0.55
      })
    }
    if (!cfg.dark) {
      for (let i = 0; i < 2; i++) {
        _head.copy(normal).multiplyScalar(2.2)
        fireball.emitFlame({ position, velocity: _head, size: 0.2, endSize: 0.55, life: 0.26 + random() * 0.18, colorHex: cfg.color, hdrGain: 2.4 })
      }
    }

    // 3) 多面体碎片（金属 / 石 / 木 / 晶体 / 有机碎块）
    if (cfg.shards > 0) {
      spawnDebrisBurst({
        position, normal, count: Math.round(cfg.shards * mult), colorHex: cfg.chunkColor,
        speed: crit ? 9.0 : 8.4, scale: kind === 'organic' ? 0.8 : 0.72, floorY: ground,
        spread: crit ? 0.94 : 0.72, bounce: cfg.bounce, friction: 0.72,
        heat: kind === 'organic' ? 0 : 1
      })
    }

    // 4) 表面贴花（焦痕 / 溅血 / 尘浪）
    spawnSurfaceDecal({
      position: _scratch.set(position.x, ground, position.z), normal: UP, colorHex: cfg.decalColor,
      radius: cfg.decalSize * (crit ? 1.5 : 1), mode: cfg.decalMode, life: cfg.decalLife, emberHex: VFX_PALETTE.flameMid
    })

    // 5) 碎裂闪光（双交叉面）+ 沿法线偏移的接触光
    spawnShatterFlash({ position, normal, colorHex: cfg.color, mode: cfg.flashMode, scale: crit ? 1.35 : 1.0 })
    _scratch.copy(position).addScaledVector(normal, 0.22)
    pulseLight(_scratch, cfg.color, cfg.lightCd * (crit ? 1.4 : 1), 8.5, cfg.contactSec, 1.85, 0.5)

    if (kind === 'metal' && crit) {
      weldSparks.spawn({ position, normal, intensity: 1, duration: 0.38, colorHex: VFX_PALETTE.sparkGold, coreColorHex: VFX_PALETTE.flameCore, floorY: ground })
    }
    if (kind === 'energy') {
      spawnArc({ from: position, to: _head.copy(position).addScaledVector(normal, 0.9), duration: 0.24, boltWidth: 0.07, branchCount: 2 })
    }
    screenFx?.addTrauma?.(cfg.trauma * (crit ? 1.6 : 1), 0, 18)
    screenFx?.triggerHitConfirm?.({ crit })
  }

  function onMeleeSlash({ origin, quaternion, hit = false } = {}) {
    if (!origin || !quaternion) return
    // 紧凑动势弧：宽幅暖色带 + 白热芯线双层，相邻弧段约 45% 重叠保证连续
    // （近战 / 枪托冲撞通用，不使用与当前武器无关的长刀光）
    const SEG = 20
    const STEP = 1.7 / SEG
    for (let i = 0; i < SEG; i++) {
      const a0 = -0.85 + i * STEP
      const a1 = a0 + STEP * 1.9
      const edge = Math.sin(((i + 0.5) / SEG) * Math.PI)
      _pos.set(Math.sin(a0) * 0.74, Math.cos(a0) * 0.2 - 0.08, -0.6 - 0.12 * Math.cos(a0)).applyQuaternion(quaternion).add(origin)
      _head.set(Math.sin(a1) * 0.74, Math.cos(a1) * 0.2 - 0.08, -0.6 - 0.12 * Math.cos(a1)).applyQuaternion(quaternion).add(origin)
      _color.setHex(i % 2 === 0 ? VFX_PALETTE.flameMid : VFX_PALETTE.flameDeep)
      glowPool.spawnSegment(_pos.x, _pos.y, _pos.z, _head.x, _head.y, _head.z,
        _color.r * 2.2, _color.g * 2.2, _color.b * 2.2, 0.05 + 0.12 * edge, 0.2, 0.5, 0, 0)
      if (edge > 0.35) {
        _colorB.setHex(VFX_PALETTE.flameCore)
        glowPool.spawnSegment(_pos.x, _pos.y, _pos.z, _head.x, _head.y, _head.z,
          _colorB.r * 3.6, _colorB.g * 3.6, _colorB.b * 3.6, 0.026 + 0.03 * edge, 0.17, 0.8, 0, 0)
      }
    }
    // 弧线前缘的动势火星（挥击方向前冲）
    _fwd.set(0, 0, -1).applyQuaternion(quaternion)
    _pos.set(0, 0.04, -0.72).applyQuaternion(quaternion).add(origin)
    burstSparks({ position: _pos, normal: _fwd, count: 6, speed: 4.2, colorHex: VFX_PALETTE.sparkGold, hdrGain: 2.8, width: 0.02, life: 0.16, gravity: 5, drag: 1.6, bounce: 0, floorY: -1e6, spread: 0.9 })
    if (hit) {
      _fwd.set(0, 0, -1).applyQuaternion(quaternion)
      _head.copy(origin).addScaledVector(_fwd, 0.5)
      weldSparks.spawn({ position: _head, normal: _fwd, intensity: 1, duration: 0.32, colorHex: VFX_PALETTE.sparkGold, coreColorHex: VFX_PALETTE.flameCore, floorY: floorAt(_head, null) })
      pulseLight(_head, VFX_PALETTE.flameMid, 6.5, 6, 0.1)
    }
    screenFx?.addTrauma?.(hit ? 0.42 : 0.16)
    if (hit) screenFx?.triggerHitstop?.(0.035)
  }

  function onSkillShockwave({ position, radius = 5.5, distanceToPlayer = 0, floorY = null, kind = 'fuel_arc' } = {}) {
    if (!position) return
    const ground = floorAt(position, floorY)
    const big = radius >= 7.5
    // 1) 燃油爆燃（知识配方 vfx.exp.fuel_tank_fireball）
    // 爆裂罐是紧凑型技能：非 Boss 爆燃限定 1.45s 内全部回收，保证技能后战道立即可读
    fireball.detonate({
      position,
      radius: big ? 5.5 : Math.min(3.4, Math.max(2.2, radius * 0.55)),
      floorY: ground,
      variant: big ? 'fuel_blast' : 'micro_barrel',
      deadline: big ? undefined : 1.45
    })
    // 2) 连锁电弧：从爆心向四周跳跃（vfx.bem.chain_lightning_arc）
    for (let i = 0; i < 3; i++) {
      const ang = random() * TAU
      const reach = radius * (0.45 + random() * 0.35)
      _pos.set(position.x + Math.cos(ang) * reach, ground + 0.25 + random() * 1.2, position.z + Math.sin(ang) * reach)
      spawnArc({ from: position, to: _pos, duration: 0.5 + random() * 0.25, boltWidth: 0.1, branchCount: 4, delay: i * 0.05 })
    }
    // 3) 双轴体积环：水平贴地冲击波 + 抬升倾斜表盘环（片元丢弃地面以下）
    spawnRing({ position, colorHex: VFX_PALETTE.flameMid, colorBHex: VFX_PALETTE.sparkGold, startScale: 0.4, endScale: radius, life: 0.5, mode: 0, hdr: 2.6, spin: 2.2, floorY: ground })
    _pos.set(position.x, Math.max(position.y, ground + 0.75), position.z)
    spawnRing({ position: _pos, colorHex: VFX_PALETTE.arcBlue, startScale: 0.35, endScale: radius * 0.8, life: 0.46, mode: 0, flat: false, tiltX: -Math.PI / 4, tiltZ: 0.4, hdr: 2.4, spin: -3.1, floorY: ground })
    // 4) 火星 + 点光 + 屏幕反馈
    burstSparks({ position, normal: UP, count: big ? 40 : 26, speed: 7.6, colorHex: VFX_PALETTE.sparkGold, hdrGain: 3.0, width: 0.036, life: 0.36, gravity: 7.5, drag: 1.4, bounce: 0.4, floorY: ground, spread: 1.4 })
    pulseLight(position, VFX_PALETTE.flameMid, big ? 19 : 14, radius * 2.4, 0.36, 2, 0.4)
    if (projectToScreen(position)) {
      screenFx?.triggerShockwave?.(big ? 0.95 : 0.8, { screenX, screenY, life: 0.46 })
      screenFx?.triggerRadialBlur?.({ screenX, screenY, strength: big ? 0.8 : 0.6 })
    }
    // 5) 燃油喷溅火舌（vfx.str.flamethrower_stream）：爆心向外上方喷出燃烧燃料
    const sprayAngle = random() * TAU
    _fwd.set(Math.cos(sprayAngle) * 0.6, 0.8, Math.sin(sprayAngle) * 0.6)
    _head.set(position.x, ground + 0.35, position.z)
    flamethrower.burst({ origin: _head, direction: _fwd, range: 5.5, coneDeg: 26, duration: 0.32, intensity: 1, floorY: ground, colorHex: VFX_PALETTE.flameMid })
    screenFx?.triggerHeat?.(0.75)
    screenFx?.triggerChroma?.(0.55)
    screenFx?.addTrauma?.(big ? 0.9 : 0.7, distanceToPlayer, 26)
    screenFx?.triggerEmpGlitch?.(0.35)
  }

  function onPartBreak({ position, normal = UP, surface = 'metal', isBoss = false, partName = '', floorY = null } = {}) {
    if (!position) return
    const ground = floorAt(position, floorY)
    const kind = classifySurface(surface)
    const name = String(partName || '')
    const explosive = /tank|fuel|reactor|core|pump|drum/i.test(name)
    const torch = /torch|weld|saw|blade|rotor/i.test(name)
    if (kind === 'organic') {
      burstSparks({ position, normal, count: isBoss ? 26 : 16, speed: 5.6, colorHex: 0x8e1b1b, hdrGain: 0.55, width: 0.055, life: 0.4, gravity: 13.5, drag: 0.8, bounce: 0, floorY: ground, dark: true })
      spawnDebrisBurst({ position, normal, count: isBoss ? 18 : 10, colorHex: 0x6d1414, speed: isBoss ? 7.8 : 5.8, scale: isBoss ? 1.55 : 1.05, floorY: ground, heat: 0 })
      spawnSurfaceDecal({ position: _scratch.set(position.x, ground, position.z), normal: UP, colorHex: 0x4a0d0d, radius: isBoss ? 1.85 : 1.1, mode: 0 })
    } else {
      spawnDebrisBurst({ position, normal, count: isBoss ? 20 : 12, colorHex: 0x5c6672, speed: isBoss ? 7.8 : 5.8, scale: isBoss ? 1.55 : 1.05, floorY: ground, heat: 1 })
      spawnSurfaceDecal({ position: _scratch.set(position.x, ground, position.z), normal: UP, colorHex: 0x14110f, radius: isBoss ? 1.85 : 1.1, mode: 1, emberHex: VFX_PALETTE.flameMid })
      burstSparks({ position, normal, count: isBoss ? 30 : 18, speed: 6.4, colorHex: VFX_PALETTE.sparkGold, hdrGain: 3.0, width: 0.032, life: 0.34, gravity: 11, drag: 1.2, bounce: 0.4, floorY: ground })
    }
    if (torch) weldSparks.spawn({ position, normal, intensity: isBoss ? 1.6 : 1, duration: 0.7, colorHex: VFX_PALETTE.sparkGold, coreColorHex: VFX_PALETTE.flameCore, floorY: ground })
    if (explosive) {
      fireball.detonate({ position, radius: isBoss ? 5.5 : 3.2, floorY: ground, variant: isBoss ? 'fuel_blast' : 'frag_grenade' })
      pulseLight(position, VFX_PALETTE.flameMid, isBoss ? 22 : 15, 14, 0.4, 2, 0.4)
      screenFx?.triggerHeat?.(isBoss ? 0.9 : 0.6)
      screenFx?.addTrauma?.(isBoss ? 0.8 : 0.4)
    } else {
      pulseLight(position, kind === 'organic' ? 0xff5a3c : VFX_PALETTE.flameMid, isBoss ? 10 : 6.5, 10, 0.24)
      screenFx?.addTrauma?.(isBoss ? 0.55 : 0.28)
    }
  }

  function onEnemyWounded({ position, surface = 'metal', isBoss = false, hpRatio = 1, floorY = null } = {}) {
    if (!position) return
    const ground = floorAt(position, floorY)
    const kind = classifySurface(surface)
    const spread = isBoss ? 1.5 : 0.5
    const n = isBoss ? 3 : 2
    for (let i = 0; i < n; i++) {
      _pos.set(position.x + (random() - 0.5) * spread, position.y + (isBoss ? 1.6 : 1.0) + random() * 0.5, position.z + (random() - 0.5) * spread)
      _head.set((random() - 0.5) * 0.8, 1.2 + random() * 1.4, (random() - 0.5) * 0.8)
      if (kind === 'organic') {
        // 破裂伤口：滴落的血雾与碎屑
        fireball.emitSmoke({ position: _pos, velocity: _head, size: 0.3, endSize: 0.8, life: 0.55, colorHex: 0x4a0d0d, opacity: 0.5 })
        burstSparks({ position: _pos, normal: UP, count: 3, speed: 1.6, colorHex: 0x8e1b1b, hdrGain: 0.5, width: 0.04, life: 0.42, gravity: 9.5, drag: 0.6, bounce: 0, floorY: ground, dark: true })
      } else {
        // 机械受损：上升炭烟 + 间歇电火花
        fireball.emitSmoke({ position: _pos, velocity: _head, size: 0.4, endSize: isBoss ? 1.7 : 1.1, life: 0.7, colorHex: VFX_PALETTE.smokeDark, opacity: 0.62 })
        if (i === 0) burstSparks({ position: _pos, normal: UP, count: 4, speed: 3.2, colorHex: VFX_PALETTE.sparkGold, hdrGain: 2.6, width: 0.022, life: 0.3, gravity: 9.8, drag: 1.2, bounce: 0.3, floorY: ground })
      }
    }
    if (isBoss && hpRatio < 0.35 && random() < 0.5) {
      _head.set(position.x + (random() - 0.5) * 2, position.y + 1.4, position.z + (random() - 0.5) * 2)
      spawnArc({ from: position, to: _head, duration: 0.3, boltWidth: 0.08, branchCount: 2 })
    }
  }

  function onEnemyDeath({ position, surface = 'metal', isBoss = false, floorY = null } = {}) {
    if (!position) return
    const ground = floorAt(position, floorY)
    onPartBreak({ position, normal: UP, surface, isBoss, partName: isBoss ? 'reactor' : '', floorY: ground })
    const kind = classifySurface(surface)
    spawnRing({
      position, colorHex: kind === 'organic' ? 0xff5a3c : VFX_PALETTE.flameMid,
      startScale: 0.3, endScale: isBoss ? 7.0 : 2.6, life: isBoss ? 0.65 : 0.36, mode: 0, hdr: 3.0, floorY: ground
    })
    if (isBoss) {
      for (let i = 0; i < 4; i++) {
        const ang = random() * TAU
        _pos.set(position.x + Math.cos(ang) * 2.2, ground + 0.4 + random() * 2.2, position.z + Math.sin(ang) * 2.2)
        fireball.detonate({ position: _pos, radius: 2.8, floorY: ground, variant: 'micro_barrel' })
      }
      if (projectToScreen(position)) screenFx?.triggerShockwave?.(1.0, { screenX, screenY, life: 0.6 })
      screenFx?.addTrauma?.(1.0, 0, 40)
    }
  }

  function onPlayerDamaged({ angleRad = 0, severity = 0.7, hpRatio = 1 } = {}) {
    screenFx?.triggerDirectionalDamage?.(angleRad, severity)
    screenFx?.setHealthRatio?.(hpRatio)
    screenFx?.triggerChroma?.(Math.min(0.8, 0.25 + severity * 0.4))
  }

  /* ---- 6.2 S06 面向接口：预警环 / 目标信标 / 电弧连锁 / 地面高度 ---- */

  function spawnTelegraph({ position, radius = 4, duration = 1.2, colorHex = VFX_PALETTE.flameMid, colorBHex = VFX_PALETTE.dangerRed, floorY = null, hdr = 2.6 }) {
    if (!position) return null
    return spawnRing({
      position, colorHex, colorBHex, startScale: radius, endScale: radius, life: duration,
      mode: 1, hdr, spin: 0.6, floorY, beacon: false
    })
  }

  function spawnBeacon({ position, radius = 2.2, colorHex = VFX_PALETTE.sparkGold, duration = 3600, floorY = null, hdr = 2.2 }) {
    if (!position) return null
    return spawnRing({ position, colorHex, startScale: radius, endScale: radius, life: duration, mode: 2, hdr, spin: 0.9, floorY, beacon: true })
  }

  function clearBeacons() {
    for (let i = 0; i < ringPool.length; i++) {
      if (ringPool[i].beacon && ringPool[i].life > 0) {
        ringPool[i].life = 0
        ringPool[i].mesh.visible = false
      }
    }
  }

  function onArcChain({ origin, targets = [], colorHex = VFX_PALETTE.arcBlue, jumpDelay = 0.055, duration = 0.6 } = {}) {
    if (!origin) return
    let from = origin
    for (let i = 0; i < targets.length && i < 6; i++) {
      spawnArc({ from, to: targets[i], colorHex, duration, boltWidth: 0.11, branchCount: 4, delay: i * jumpDelay })
      from = targets[i]
    }
    pulseLight(origin, colorHex, 8, 9, 0.3, 2, 0.8)
    screenFx?.triggerChroma?.(0.45)
  }

  function setGroundHeight(fn) {
    groundHeightFn = typeof fn === 'function' ? fn : null
  }

  /* ------------------------------------------------------------------ *
   * 7. 帧更新 / 预热 / 审计 / 释放
   * ------------------------------------------------------------------ */

  function update(simDt = 1 / 60, rawDt = simDt) {
    const dt = Math.min(0.1, Math.max(0, simDt))
    time += dt
    glowPool.mat.uniforms.uTime.value = time
    darkPool.mat.uniforms.uTime.value = time

    glowPool.beginFrame()
    darkPool.beginFrame()
    glowPool.advance(dt)
    darkPool.advance(dt)
    writeFlights(dt)
    writeArcs(dt)
    glowPool.commit()
    darkPool.commit()

    let mWrite = 0
    for (let i = 0; i < MAX_MUZZLES; i++) {
      const m = muzzles[i]
      if (!m.active) continue
      m.age += dt
      if (m.age >= m.life) { m.active = false; continue }
      if (m.track) {
        m.track(_trackPos, _trackQuat)
        if (m.hipOffset) applyHipOffset(_trackPos)
        _fwd.set(0, 0, -1).applyQuaternion(_trackQuat)
        _right.crossVectors(_fwd, Math.abs(_fwd.y) > 0.94 ? ALT_UP : UP).normalize()
        m.ox = _trackPos.x; m.oy = _trackPos.y; m.oz = _trackPos.z
        m.ax = _fwd.x; m.ay = _fwd.y; m.az = _fwd.z
        m.rx = _right.x; m.ry = _right.y; m.rz = _right.z
      }
      const o = mWrite * MUZZLE_STRIDE
      muzzleData[o] = m.ox; muzzleData[o + 1] = m.oy; muzzleData[o + 2] = m.oz
      muzzleData[o + 3] = m.ax; muzzleData[o + 4] = m.ay; muzzleData[o + 5] = m.az
      muzzleData[o + 6] = m.rx; muzzleData[o + 7] = m.ry; muzzleData[o + 8] = m.rz
      muzzleData[o + 9] = m.length; muzzleData[o + 10] = m.radius; muzzleData[o + 11] = m.vent; muzzleData[o + 12] = m.petals
      muzzleData[o + 13] = m.age / m.life; muzzleData[o + 14] = m.seed; muzzleData[o + 15] = m.hdrGain
      muzzleData[o + 16] = m.cr; muzzleData[o + 17] = m.cg; muzzleData[o + 18] = m.cb
      muzzleData[o + 19] = m.kr; muzzleData[o + 20] = m.kg; muzzleData[o + 21] = m.kb
      if (mWrite !== i) {
        const dst = muzzles[mWrite]
        const src = m
        dst.active = true; dst.age = src.age; dst.life = src.life; dst.seed = src.seed; dst.hdrGain = src.hdrGain
        dst.ox = src.ox; dst.oy = src.oy; dst.oz = src.oz
        dst.ax = src.ax; dst.ay = src.ay; dst.az = src.az
        dst.rx = src.rx; dst.ry = src.ry; dst.rz = src.rz
        dst.length = src.length; dst.radius = src.radius; dst.vent = src.vent; dst.petals = src.petals
        dst.cr = src.cr; dst.cg = src.cg; dst.cb = src.cb
        dst.kr = src.kr; dst.kg = src.kg; dst.kb = src.kb
        dst.track = src.track
        dst.hipOffset = src.hipOffset
        src.active = false
      }
      mWrite++
    }
    muzzleGeo.instanceCount = mWrite
    muzzleMesh.visible = mWrite > 0
    if (mWrite > 0) {
      muzzleRange.start = 0
      muzzleRange.count = mWrite * MUZZLE_STRIDE
      muzzleBuf.updateRanges.length = 0
      muzzleBuf.updateRanges.push(muzzleRange)
      muzzleBuf.needsUpdate = true
    }

    for (let i = 0; i < lightPool.length; i++) {
      const s = lightPool[i]
      if (s.life <= 0) continue
      s.age += dt
      if (s.age >= s.life) {
        s.life = 0
        s.light.intensity = 0
        continue
      }
      let k = Math.pow(1 - s.age / s.life, s.power)
      if (s.flicker > 0) k *= 1 - 0.35 * s.flicker + Math.sin(s.age * 95 + i * 7.1) * 0.35 * s.flicker
      s.light.intensity = Math.max(0, s.peak * k)
    }

    for (let i = 0; i < ringPool.length; i++) {
      const r = ringPool[i]
      if (r.life <= 0) continue
      r.age += dt
      if (r.age >= r.life) {
        r.life = 0
        r.mesh.visible = false
        continue
      }
      const t = r.age / r.life
      const ease = 1 - Math.pow(1 - t, 3)
      r.mesh.scale.setScalar(r.start + (r.end - r.start) * ease)
      r.mat.uniforms.uProgress.value = t
      r.mat.uniforms.uSpin.value += r.spin * dt
      r.mat.uniforms.uTime.value = time
      r.mat.uniforms.uFill.value = t
    }

    let cWrite = 0
    for (let i = 0; i < chunkCount; i++) {
      const c = chunks[i]
      if (!c.active) continue
      c.age += dt
      if (c.age >= c.life) { c.active = false; continue }
      const damp = Math.exp(-c.drag * dt)
      c.vx *= damp
      c.vy = c.vy * damp - c.gravity * dt
      c.vz *= damp
      c.x += c.vx * dt
      c.y += c.vy * dt
      c.z += c.vz * dt
      if (c.y < c.floorY + 0.04) {
        c.y = c.floorY + 0.04
        if (Math.abs(c.vy) <= 0.35) {
          // 停止反弹：线速 ×0.55、角速 ×0.40
          c.vy = 0
          c.vx *= 0.55
          c.vz *= 0.55
          c.vrx *= 0.4
          c.vry *= 0.4
          c.vrz *= 0.4
        } else {
          c.vy = Math.abs(c.vy) * c.bounce
          c.vx *= c.friction
          c.vz *= c.friction
          c.vrx *= 0.75
          c.vry *= 0.75
          c.vrz *= 0.75
        }
      }
      c.rx += c.vrx * dt
      c.ry += c.vry * dt
      c.rz += c.vrz * dt
      const shrink = 1 - Math.max(0, (c.age / c.life - 0.75) / 0.25)
      _chunkDummy.position.set(c.x, c.y, c.z)
      _chunkDummy.rotation.set(c.rx, c.ry, c.rz)
      _chunkDummy.scale.set(
        Math.max(0.01, c.scale * c.sx * shrink),
        Math.max(0.01, c.scale * c.sy * shrink),
        Math.max(0.01, c.scale * c.sz * shrink)
      )
      _chunkDummy.updateMatrix()
      chunkMesh.setMatrixAt(cWrite, _chunkDummy.matrix)
      _chunkColor.setRGB(c.r, c.g, c.b)
      chunkMesh.setColorAt(cWrite, _chunkColor)
      chunkHeat.array[cWrite] = c.heat * Math.max(0, 1 - c.age / 1.1)
      if (cWrite !== i) {
        const dst = chunks[cWrite]
        dst.active = true
        dst.x = c.x; dst.y = c.y; dst.z = c.z
        dst.vx = c.vx; dst.vy = c.vy; dst.vz = c.vz
        dst.rx = c.rx; dst.ry = c.ry; dst.rz = c.rz
        dst.vrx = c.vrx; dst.vry = c.vry; dst.vrz = c.vrz
        dst.scale = c.scale; dst.age = c.age; dst.life = c.life; dst.floorY = c.floorY
        dst.drag = c.drag; dst.bounce = c.bounce; dst.friction = c.friction; dst.gravity = c.gravity
        dst.sx = c.sx; dst.sy = c.sy; dst.sz = c.sz
        dst.r = c.r; dst.g = c.g; dst.b = c.b; dst.heat = c.heat
        c.active = false
      }
      cWrite++
    }
    chunkCount = cWrite
    chunkMesh.count = cWrite
    if (cWrite > 0) {
      chunkMesh.instanceMatrix.needsUpdate = true
      if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true
      chunkHeat.needsUpdate = true
    }

    for (let i = 0; i < MAX_FLASHES; i++) {
      const f = flashPool[i]
      if (f.life <= 0) continue
      f.age += dt
      if (f.age >= f.life) {
        f.life = 0
        f.mesh.visible = false
        continue
      }
      f.angle += f.spin * dt
      _spinQuat.setFromAxisAngle(PLANE_NORMAL, f.angle)
      f.mesh.quaternion.copy(f.baseQuat).multiply(_spinQuat)
      f.mat.uniforms.uProgress.value = f.age / f.life
    }

    for (let i = 0; i < MAX_DECALS; i++) {
      const d = decalPool[i]
      if (d.life <= 0) continue
      d.age += dt
      if (d.age >= d.life) {
        d.life = 0
        d.mesh.visible = false
        continue
      }
      d.mat.uniforms.uAge.value = d.age
    }

    flamethrower.update(dt)
    weldSparks.update(dt)
    fireball.update(dt)

    // 喷火模块只输出火光提示，由父模块常量可见点光池脉冲（零分配）
    const hint = flamethrower.sampleLightHint?.()
    if (hint && hint.intensity > 0.02) {
      _scratch.set(hint.x, hint.y, hint.z)
      pulseLight(_scratch, hint.colorHex, Math.min(16, 9 * hint.intensity), 11, 0.09, 2, 0.35)
    }
  }

  function reset() {
    glowPool.clear()
    darkPool.clear()
    for (let i = 0; i < MAX_MUZZLES; i++) muzzles[i].active = false
    muzzleGeo.instanceCount = 0
    muzzleMesh.visible = false
    for (let i = 0; i < MAX_FLIGHTS; i++) flights[i].active = false
    for (let i = 0; i < MAX_ARCS; i++) arcs[i].active = false
    for (let i = 0; i < MAX_CHUNKS; i++) chunks[i].active = false
    chunkCount = 0
    chunkMesh.count = 0
    for (let i = 0; i < MAX_DECALS; i++) {
      decalPool[i].life = 0
      decalPool[i].mesh.visible = false
    }
    for (let i = 0; i < lightPool.length; i++) {
      lightPool[i].life = 0
      lightPool[i].light.intensity = 0
    }
    for (let i = 0; i < MAX_FLASHES; i++) {
      flashPool[i].life = 0
      flashPool[i].mesh.visible = false
    }
    for (let i = 0; i < ringPool.length; i++) {
      ringPool[i].life = 0
      ringPool[i].mesh.visible = false
    }
    flamethrower.reset()
    weldSparks.reset()
    fireball.reset()
  }

  function prewarm(renderer, cam = camera) {
    if (!renderer?.compile || !cam) return
    const prevGlow = glowPool.geo.instanceCount
    const prevDark = darkPool.geo.instanceCount
    const prevMuzzle = muzzleGeo.instanceCount
    const prevChunks = chunkMesh.count
    const prevRing = ringPool.map(r => r.mesh.visible)
    const prevDecal = decalPool.map(d => d.mesh.visible)
    const prevFlash = flashPool.map(f => f.mesh.visible)
    try {
      glowPool.geo.instanceCount = Math.max(1, prevGlow)
      glowPool.mesh.visible = true
      darkPool.geo.instanceCount = Math.max(1, prevDark)
      darkPool.mesh.visible = true
      muzzleGeo.instanceCount = Math.max(1, prevMuzzle)
      muzzleMesh.visible = true
      chunkMesh.count = Math.max(1, prevChunks)
      if (ringPool.length) ringPool[0].mesh.visible = true
      if (decalPool.length) decalPool[0].mesh.visible = true
      if (flashPool.length) flashPool[0].mesh.visible = true
      renderer.compile(scene, cam)
    } catch {
      // 预热失败不影响运行
    } finally {
      glowPool.geo.instanceCount = prevGlow
      glowPool.mesh.visible = prevGlow > 0
      darkPool.geo.instanceCount = prevDark
      darkPool.mesh.visible = prevDark > 0
      muzzleGeo.instanceCount = prevMuzzle
      muzzleMesh.visible = prevMuzzle > 0
      chunkMesh.count = prevChunks
      for (let i = 0; i < ringPool.length; i++) ringPool[i].mesh.visible = prevRing[i]
      for (let i = 0; i < decalPool.length; i++) decalPool[i].mesh.visible = prevDecal[i]
      for (let i = 0; i < flashPool.length; i++) flashPool[i].mesh.visible = prevFlash[i]
    }
    flamethrower.prewarm?.(renderer, cam)
    weldSparks.prewarm?.(renderer, cam)
    fireball.prewarm?.(renderer, cam)
  }

  const feedbackChannels = {
    movement: ['fov_kick', 'camera_bank', 'polar_speed_needles', 'slide_dust_puffs'],
    fire: ['volumetric_muzzle_flash', 'traveling_tracer_window', 'weapon_spring_recoil', 'muzzle_light_pulse', 'camera_trauma'],
    impact: ['soft_spark_ribbons', 'polyhedral_debris_chunks', 'surface_splatter_decals', 'impact_flash_ring', 'weld_spark_waterfall', 'hit_chroma_flash'],
    melee: ['kinetic_arc_ribbons', 'weld_spark_waterfall', 'hitstop_freeze', 'camera_trauma'],
    skill: ['fuel_fireball', 'chain_lightning_arc', 'dual_axis_shockwave_rings', 'shockwave_screen_fx', 'camera_trauma'],
    damage: ['directional_damage_arc', 'low_hp_heartbeat_vignette', 'camera_trauma', 'screen_chroma']
  }

  function getAudit() {
    const feedbackDimensions = {}
    for (const [key, list] of Object.entries(feedbackChannels)) feedbackDimensions[key] = list.length
    let activeRings = 0
    for (let i = 0; i < ringPool.length; i++) if (ringPool[i].life > 0) activeRings++
    let activeMuzzles = 0
    for (let i = 0; i < MAX_MUZZLES; i++) if (muzzles[i].active) activeMuzzles++
    let activeFlights = 0
    for (let i = 0; i < MAX_FLIGHTS; i++) if (flights[i].active) activeFlights++
    let activeArcs = 0
    for (let i = 0; i < MAX_ARCS; i++) if (arcs[i].active) activeArcs++
    const screenFxTelemetry = screenFx?.getTelemetry?.() || { webgl2: false }
    const sub = {
      flamethrower: flamethrower.getAudit?.() || null,
      weldSparks: weldSparks.getAudit?.() || null,
      fireball: fireball.getAudit?.() || null
    }
    return {
      schema: 'action-fps-pipeline/vfx-audit/v1',
      sdk: 'knowledge-native-three-webgl2',
      taaSafeScreenLayer: Boolean(screenFxTelemetry.webgl2),
      shadowOptOutEnforced: true,
      pooledZeroAlloc: true,
      volumetricMuzzleFlash: true,
      constantVisibleLightPool: lightPool.length,
      hipMuzzleOffset: hipOffsetEnabled ? [HIP_MUZZLE_OFFSET.x, HIP_MUZZLE_OFFSET.y, HIP_MUZZLE_OFFSET.z] : null,
      viewUpdateCalls: 0,
      registeredEffects: 0,
      knowledgeRecipes: [
        'vfx.pattern.gpu_instanced_ribbon_puff_pools',
        'vfx.pattern.zero_readback_webgl2_screen_fx',
        'vfx.gun.muzzle_flash',
        'vfx.gun.ballistic_tracer',
        'vfx.imp.multisurface_sparks',
        'vfx.imp.polyhedral_debris_burst',
        'vfx.str.flamethrower_stream',
        'vfx.str.welding_spark_waterfall',
        'vfx.exp.fuel_tank_fireball',
        'vfx.bem.chain_lightning_arc'
      ],
      activeTotal: glowPool.count + darkPool.count + activeMuzzles + activeRings + chunkCount + activeArcs,
      activeMuzzleFlashes: activeMuzzles,
      activeTracers: activeFlights + glowPool.count,
      activeRings,
      activeArcs,
      activeDebris: chunkCount,
      activeFlashes: flashPool.filter(f => f.life > 0).length,
      pools: {
        ribbons: glowPool.count,
        darkRibbons: darkPool.count,
        decals: decalPool.filter(d => d.life > 0).length,
        shards: chunkCount,
        flashes: flashPool.filter(f => f.life > 0).length,
        lightsSum: lightPool.reduce((sum, s) => sum + s.light.intensity, 0)
      },
      subsystems: sub,
      screenFx: screenFxTelemetry,
      feedbackDimensions
    }
  }

  function dispose() {
    reset()
    scene?.remove?.(root)
    glowPool.dispose()
    darkPool.dispose()
    muzzleGeo.dispose()
    muzzleMat.dispose()
    muzzleBuf.dispose?.()
    ringFlatGeo.dispose()
    ringUprightGeo.dispose()
    for (const r of ringPool) r.mat.dispose()
    chunkGeo.dispose()
    chunkMat.dispose()
    decalGeo.dispose()
    for (const d of decalPool) d.mat.dispose()
    flashGeo.dispose()
    for (const f of flashPool) f.mat.dispose()
    flamethrower.dispose()
    weldSparks.dispose()
    fireball.dispose()
  }

  return {
    engine: null,
    markVfxMesh,
    registerEffects: NOOP,
    bindAction: NOOP,
    triggerEffect: NOOP,
    onWeaponFire,
    setHipMuzzleOffset,
    onFlamethrower,
    onImpact,
    onMeleeSlash,
    onSkillShockwave,
    onPartBreak,
    onEnemyWounded,
    onEnemyDeath,
    onPlayerDamaged,
    onArcChain,
    spawnTelegraph,
    spawnBeacon,
    clearBeacons,
    setGroundHeight,
    setWeaponProfile,
    prewarm,
    reset,
    update,
    getAudit,
    getAuditSnapshot: getAudit,
    dispose
  }
}
