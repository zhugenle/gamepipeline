/**
 * S05B · 独立 WebGL2 零回读屏幕反馈层（vfx.pattern.zero_readback_webgl2_screen_fx）
 *
 * - 独立 #combat-screen-fx WebGL2 上下文（透明 · 预乘 alpha · 无深度），绝不退化回 Canvas 2D
 * - 仅在「径向模糊 / 色散 / 冲击波折射 / 热浪 / 低血去饱和」激活时才 texSubImage2D 直采 #stage（GPU→GPU，零 CPU 回读）
 * - view.update(...) 调用数恒为 0（TAA 历史 100% 保持）
 * - 中心 30% 瞄准区恒清零（smoothstep(0.15, 0.24, dist)）
 * - 废土朋克配色：危险红 #FF3B2F / 目标黄 #FFC400 / 焊弧蓝 #4FD8FF / 喷火橙 #FF7A1A
 */

const VS_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`

const FS_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uStage;
uniform float uHasFrame;
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uBlastCenter;
uniform float uRadialBlur;
uniform float uChroma;
uniform vec4 uWave[4];     // xy 震源(y 向上) · z 半径 · w 强度
uniform float uSpeed;
uniform float uLowHp;
uniform float uHitFlash;
uniform float uEmpGlitch;
uniform float uHeat;
uniform vec4 uDmgArc;      // x 方位角 · y 透明度 · z 严重度 · w 保留

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec2 uv = vUv;
  vec2 centered = uv - 0.5;
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 aspectVec = vec2(centered.x * aspect, centered.y);
  float dist = length(centered);

  // 中心 30% 瞄准保护区：恒清零
  float aimMask = smoothstep(0.15, 0.24, dist);

  vec4 outColor = vec4(0.0);

  float waveSum = uWave[0].w + uWave[1].w + uWave[2].w + uWave[3].w;
  float needSample = step(0.001, uHasFrame) * step(0.001, uRadialBlur + uChroma + waveSum + uEmpGlitch + uHeat + uLowHp);

  if (needSample > 0.5 && aimMask > 0.001) {
    vec2 sampleUv = vec2(uv.x, 1.0 - uv.y);

    // 1. 冲击波折射透镜（最多 4 道独立波前）
    for (int i = 0; i < 4; i++) {
      vec4 w = uWave[i];
      if (w.w > 0.001) {
        vec2 waveCenter = vec2(w.x, 1.0 - w.y);
        vec2 toWave = sampleUv - waveCenter;
        float wDist = length(vec2(toWave.x * aspect, toWave.y));
        float bandArg = (wDist - w.z) / 0.055;
        float band = exp(-bandArg * bandArg);
        vec2 dir = wDist > 1e-4 ? toWave / wDist : vec2(0.0);
        sampleUv -= dir * band * w.w * 0.034 * aimMask;
      }
    }

    // 2. 热浪折射（钻塔焰光 / 喷火 / 爆炸余热）
    if (uHeat > 0.001) {
      float nx = vnoise(vec2(uv.x * 38.0, uv.y * 16.0 - uTime * 2.4)) - 0.5;
      float ny = vnoise(vec2(uv.x * 31.0 + 7.0, uv.y * 14.0 - uTime * 2.9)) - 0.5;
      sampleUv += vec2(nx * 0.006, ny * 0.004) * uHeat * aimMask;
    }

    // 3. 电磁干扰扫描线抖动
    if (uEmpGlitch > 0.001) {
      float row = floor(uv.y * 90.0);
      float jit = (hash11(row + floor(uTime * 24.0)) - 0.5) * 0.016 * uEmpGlitch * aimMask;
      sampleUv.x = clamp(sampleUv.x + jit, 0.001, 0.999);
    }

    // 4. 5 抽头径向爆炸模糊
    vec2 blastUv = vec2(uBlastCenter.x, 1.0 - uBlastCenter.y);
    vec2 pull = (blastUv - sampleUv) * uRadialBlur * 0.045 * aimMask;
    vec3 col = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float fi = float(i) * 0.25;
      col += textureLod(uStage, clamp(sampleUv + pull * fi, 0.001, 0.999), 0.0).rgb;
    }
    col *= 0.2;

    // 5. 向外径向像素色散（真像素取样，非色条）
    float chromaAmt = (uChroma * 0.014 + uEmpGlitch * 0.01) * aimMask * smoothstep(0.16, 0.65, dist);
    if (chromaAmt > 0.0004) {
      vec2 dir = dist > 1e-4 ? normalize(centered) : vec2(0.0);
      vec2 off = vec2(dir.x, -dir.y) * chromaAmt;
      col.r = textureLod(uStage, clamp(sampleUv + off, 0.001, 0.999), 0.0).r;
      col.b = textureLod(uStage, clamp(sampleUv - off, 0.001, 0.999), 0.0).b;
    }

    // 6. 低血去饱和（保留暗部层次）
    if (uLowHp > 0.001) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, vec3(lum), clamp(uLowHp * 0.55, 0.0, 0.7));
    }

    float blendAlpha = clamp((uRadialBlur * 0.72 + uChroma * 0.68 + waveSum * 0.85 + uEmpGlitch * 0.55 + uHeat * 0.5 + uLowHp * 0.6) * aimMask, 0.0, 0.94);
    outColor = vec4(col * blendAlpha, blendAlpha);
  }

  // 7. 极坐标速度针（冲刺 / 滑铲 · 220 条错位泳道 · 沙尘暖色）
  if (uSpeed > 0.01 && aimMask > 0.001) {
    float ang = atan(aspectVec.y, aspectVec.x);
    float lane = floor((ang + 3.14159265) / 6.2831853 * 220.0);
    float rnd = hash11(lane * 1.37);
    float phase = fract(uTime * (2.4 + rnd * 2.0) + rnd);
    float rNorm = length(aspectVec);
    float radialMask = smoothstep(0.32 + rnd * 0.14, 0.78, rNorm);
    float angFrac = fract((ang + 3.14159265) / 6.2831853 * 220.0);
    float needle = smoothstep(0.42, 0.5, angFrac) * (1.0 - smoothstep(0.5, 0.58, angFrac));
    float streak = needle * radialMask * smoothstep(0.15, 0.6, phase) * uSpeed * 0.36 * aimMask;
    vec3 speedTint = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.62, 0.28), rnd);
    outColor.rgb += speedTint * streak;
    outColor.a = clamp(outColor.a + streak * 0.8, 0.0, 0.95);
  }

  // 8. 方向受击楔形弧（倒角金属弧 + 刻度 + 箭头 · 危险红 #FF3B2F）
  if (uDmgArc.y > 0.01 && aimMask > 0.001) {
    float bear = atan(aspectVec.x, aspectVec.y); // 0 = 正上，顺时针为正
    float diff = abs(atan(sin(bear - uDmgArc.x), cos(bear - uDmgArc.x)));
    float rNorm = length(aspectVec);
    float ring = smoothstep(0.24, 0.255, rNorm) * (1.0 - smoothstep(0.31, 0.33, rNorm));
    float wedge = (1.0 - smoothstep(0.18, 0.42, diff)) * ring;
    float edgeHighlight = smoothstep(0.245, 0.258, rNorm) * (1.0 - smoothstep(0.262, 0.275, rNorm)) * (1.0 - smoothstep(0.14, 0.34, diff));
    float ticks = step(0.45, fract(diff * 16.0));
    float chevron = smoothstep(0.30, 0.335, rNorm) * (1.0 - smoothstep(0.34, 0.37, rNorm)) * (1.0 - smoothstep(0.05, 0.16, diff));
    float alpha = (wedge * (0.62 + 0.16 * ticks) + edgeHighlight * 0.55 + chevron * 0.5) * uDmgArc.y;
    vec3 dmgColor = mix(vec3(1.0, 0.23, 0.18), vec3(1.0, 0.62, 0.42), max(edgeHighlight, chevron));
    outColor.rgb += dmgColor * alpha;
    outColor.a = clamp(outColor.a + alpha, 0.0, 0.96);
  }

  // 9. 低血双搏心跳暗角
  if (uLowHp > 0.01 && aimMask > 0.001) {
    float beatCycle = fract(uTime * 1.25);
    float beatA = (beatCycle - 0.12) / 0.06;
    float beatB = (beatCycle - 0.30) / 0.07;
    float pulse = exp(-beatA * beatA) + 0.65 * exp(-beatB * beatB);
    float vig = smoothstep(0.26, 0.72, dist) * uLowHp * (0.34 + 0.22 * pulse);
    outColor.rgb += vec3(0.45, 0.04, 0.06) * vig;
    outColor.a = clamp(outColor.a + vig * 0.85, 0.0, 0.92);
  }

  // 10. 命中确认边缘金光（目标黄 #FFC400）
  if (uHitFlash > 0.01 && aimMask > 0.001) {
    float edge = smoothstep(0.42, 0.78, dist) * uHitFlash * 0.18;
    outColor.rgb += vec3(1.0, 0.77, 0.0) * edge;
    outColor.a = clamp(outColor.a + edge, 0.0, 0.92);
  }

  // NaN/Inf 保险丝：任何分支产生的非法值都不得写入屏幕层（否则会变成大面积纯黑块）
  {
    uvec3 nanExp = floatBitsToUint(outColor.rgb) & uvec3(0x7f800000u);
    if (any(equal(nanExp, uvec3(0x7f800000u)))) outColor.rgb = vec3(0.0);
    if ((floatBitsToUint(outColor.a) & 0x7f800000u) == 0x7f800000u) outColor.a = 0.0;
  }
  fragColor = outColor;
}
`

function compileShader(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error'
    gl.deleteShader(sh)
    throw new Error(`S05B ScreenFX shader compile error: ${log}`)
  }
  return sh
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC)
  const prog = gl.createProgram()
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown link error'
    gl.deleteProgram(prog)
    throw new Error(`S05B ScreenFX program link error: ${log}`)
  }
  return prog
}

function stepDampedSpring(state, dt, omega = 24, zeta = 0.78) {
  if (dt <= 0) return
  const b = omega * zeta
  const wd = omega * Math.sqrt(Math.max(0.01, 1 - zeta * zeta))
  const e = Math.exp(-b * dt)
  const c = Math.cos(wd * dt)
  const s = Math.sin(wd * dt)
  const x0 = state.x
  const v0 = state.v
  state.x = e * (x0 * c + ((v0 + b * x0) / wd) * s)
  state.v = e * (v0 * c - ((b * v0 + omega * omega * x0) / wd) * s)
  if (Math.abs(state.x) < 1e-5 && Math.abs(state.v) < 1e-5) {
    state.x = 0
    state.v = 0
  }
}

export function createScreenFx({ canvas, stageCanvas = null, baseFov = 78 } = {}) {
  let gl = null
  let initError = null
  if (!canvas || typeof canvas.getContext !== 'function') {
    initError = 'Missing or invalid WebGL2 canvas element'
  } else {
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false
      })
      if (!gl) initError = 'WebGL2 context creation returned null'
    } catch (err) {
      initError = String(err?.message || err || 'WebGL2 context creation failed')
      gl = null
    }
  }

  let program = null
  let vao = null
  let stageTex = null
  let texW = 0
  let texH = 0
  let locs = null

  if (gl) {
    try {
      program = createProgram(gl)
      vao = gl.createVertexArray()
      stageTex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, stageTex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      locs = {
        uStage: gl.getUniformLocation(program, 'uStage'),
        uHasFrame: gl.getUniformLocation(program, 'uHasFrame'),
        uTime: gl.getUniformLocation(program, 'uTime'),
        uResolution: gl.getUniformLocation(program, 'uResolution'),
        uBlastCenter: gl.getUniformLocation(program, 'uBlastCenter'),
        uRadialBlur: gl.getUniformLocation(program, 'uRadialBlur'),
        uChroma: gl.getUniformLocation(program, 'uChroma'),
        uWave: gl.getUniformLocation(program, 'uWave[0]'),
        uSpeed: gl.getUniformLocation(program, 'uSpeed'),
        uLowHp: gl.getUniformLocation(program, 'uLowHp'),
        uHitFlash: gl.getUniformLocation(program, 'uHitFlash'),
        uEmpGlitch: gl.getUniformLocation(program, 'uEmpGlitch'),
        uHeat: gl.getUniformLocation(program, 'uHeat'),
        uDmgArc: gl.getUniformLocation(program, 'uDmgArc')
      }
    } catch (err) {
      console.warn('[S05B ScreenFX] WebGL2 init fallback:', err)
      initError = String(err?.message || err || 'WebGL2 shader program initialization failed')
      if (stageTex) gl.deleteTexture(stageTex)
      if (vao) gl.deleteVertexArray(vao)
      if (program) gl.deleteProgram(program)
      stageTex = null
      vao = null
      program = null
    }
  }

  let time = 0
  let trauma = 0
  let hitstopLeft = 0
  let slowMoLeft = 0
  let slowMoScale = 1
  let radialBlur = 0
  let blastCenterX = 0.5
  let blastCenterY = 0.5
  let chroma = 0
  let empGlitch = 0
  let hitFlash = 0
  let heat = 0
  let healthRatio = 1
  let speedIntensity = 0
  const waves = [
    { active: false, x: 0.5, y: 0.5, age: 0, life: 0.42, strength: 0 },
    { active: false, x: 0.5, y: 0.5, age: 0, life: 0.42, strength: 0 },
    { active: false, x: 0.5, y: 0.5, age: 0, life: 0.42, strength: 0 },
    { active: false, x: 0.5, y: 0.5, age: 0, life: 0.42, strength: 0 }
  ]
  const waveUniform = new Float32Array(16)
  const dmgArc = { angleRad: 0, alpha: 0, severity: 0 }

  const recoilPitch = { x: 0, v: 0 }
  const recoilRoll = { x: 0, v: 0 }
  const recoilZ = { x: 0, v: 0 }
  let strafeRoll = 0
  let strafeTarget = 0
  const cameraOffset = { pitch: 0, yaw: 0, roll: 0, posX: 0, posY: 0, posZ: 0, fov: baseFov, fovDelta: 0, weaponZ: 0 }
  const weaponRecoil = { pitch: 0, roll: 0, z: 0 }

  function addTrauma(amount = 0.2, distance = 0, falloffRadius = 24) {
    const atten = distance > 0 ? Math.max(0, 1 - distance / Math.max(1, falloffRadius)) : 1
    trauma = Math.min(1, trauma + Math.max(0, amount) * atten)
  }

  function addWeaponRecoil({ pitch, roll, kickPitch, kickRoll, kickZ = 0.055 } = {}) {
    const effPitch = Number.isFinite(kickPitch) ? kickPitch : Number.isFinite(pitch) ? pitch : 0.025
    const effRoll = Number.isFinite(kickRoll) ? kickRoll : Number.isFinite(roll) ? roll : 0.012
    recoilPitch.v += effPitch * 14
    recoilRoll.v += (Math.random() < 0.5 ? -1 : 1) * effRoll * 14
    recoilZ.v += kickZ * 16
  }

  function triggerHitstop(durationSec = 0.032) {
    hitstopLeft = Math.max(hitstopLeft, Math.min(0.05, Math.max(0, durationSec)))
  }

  function triggerSlowMo(durationSec = 0.35, scale = 0.35) {
    slowMoLeft = Math.max(slowMoLeft, Math.max(0, Number(durationSec) || 0))
    slowMoScale = Math.max(0.15, Math.min(1, Number(scale) || 0.35))
  }

  function triggerHitConfirm({ crit = false } = {}) {
    hitFlash = Math.min(1, Math.max(hitFlash, crit ? 0.95 : 0.45))
    if (crit) {
      chroma = Math.min(1, Math.max(chroma, 0.62))
      triggerHitstop(0.03)
    }
  }

  function triggerShockwaveLens({ screenX = 0.5, screenY = 0.5, strength = 0.85, life = 0.42 } = {}) {
    let slot = waves.find(w => !w.active)
    if (!slot) slot = waves.reduce((a, b) => (a.age > b.age ? a : b))
    slot.active = true
    slot.x = screenX
    slot.y = screenY
    slot.age = 0
    slot.life = Math.max(0.12, life)
    slot.strength = Math.min(1, strength)
  }

  function triggerRadialBlur({ screenX = 0.5, screenY = 0.5, strength = 0.6 } = {}) {
    blastCenterX = screenX
    blastCenterY = screenY
    radialBlur = Math.min(1, Math.max(radialBlur, strength))
  }

  function triggerShockwave(strength = 0.85, { screenX = 0.5, screenY = 0.5, life = 0.42 } = {}) {
    triggerShockwaveLens({ screenX, screenY, strength, life })
    triggerRadialBlur({ screenX, screenY, strength: strength * 0.55 })
  }

  function triggerChroma(amount = 0.65) {
    chroma = Math.min(1, Math.max(chroma, amount))
  }

  function triggerEmpGlitch(amount = 0.7) {
    empGlitch = Math.min(1, Math.max(empGlitch, amount))
    triggerShockwave(amount * 0.75)
  }

  function triggerHeat(amount = 0.6) {
    heat = Math.min(1, Math.max(heat, amount))
  }

  function setHeat(amount = 0) {
    heat = Math.max(0, Math.min(1, Number(amount) || 0))
  }

  function triggerDirectionalDamage(angleRad = 0, severity = 0.7) {
    dmgArc.angleRad = angleRad
    dmgArc.alpha = Math.min(1, Math.max(dmgArc.alpha, 0.55 + severity * 0.45))
    dmgArc.severity = Math.min(1, Math.max(0.2, severity))
    addTrauma(0.24 * severity)
  }

  function setMovementState(state = {}) {
    const target = state?.sliding ? 1.0 : state?.sprinting ? 0.58 : 0.0
    speedIntensity += (target - speedIntensity) * 0.25
    strafeTarget = Number.isFinite(state?.strafeSign) ? Math.max(-1, Math.min(1, state.strafeSign)) : 0
  }

  function setHealthRatio(ratio = 1) {
    healthRatio = Math.max(0, Math.min(1, Number(ratio) || 0))
  }

  function triggerStatusOverlay(kind, strength = 0.5) {
    if (kind === 'emp' || kind === 'glitch') triggerEmpGlitch(strength)
    else if (kind === 'chroma') triggerChroma(strength)
    else if (kind === 'blur') triggerRadialBlur({ strength })
    else if (kind === 'heat') triggerHeat(strength)
  }

  function step(rawDt = 1 / 60) {
    const dt = Math.min(0.1, Math.max(0, rawDt))
    time += dt

    let simScale = 1
    if (hitstopLeft > 0) {
      hitstopLeft = Math.max(0, hitstopLeft - dt)
      simScale = 0
    } else if (slowMoLeft > 0) {
      slowMoLeft = Math.max(0, slowMoLeft - dt)
      simScale = slowMoScale
    }

    trauma = Math.max(0, trauma - dt * 1.45)
    radialBlur = Math.max(0, radialBlur - dt * 2.4)
    chroma = Math.max(0, chroma - dt * 2.8)
    empGlitch = Math.max(0, empGlitch - dt * 2.1)
    hitFlash = Math.max(0, hitFlash - dt * 4.5)
    heat = Math.max(0, heat - dt * 1.2)
    dmgArc.alpha = Math.max(0, dmgArc.alpha - dt * 1.35)

    for (let i = 0; i < waves.length; i++) {
      const w = waves[i]
      if (!w.active) continue
      w.age += dt
      if (w.age >= w.life) {
        w.active = false
        w.strength = 0
      }
    }

    stepDampedSpring(recoilPitch, dt, 26, 0.76)
    stepDampedSpring(recoilRoll, dt, 22, 0.8)
    stepDampedSpring(recoilZ, dt, 28, 0.78)
    strafeRoll += (-strafeTarget * 0.022 - strafeRoll) * Math.min(1, dt * 10)

    const shake = trauma * trauma
    cameraOffset.pitch = recoilPitch.x + Math.sin(time * 47.3) * 0.018 * shake
    cameraOffset.yaw = Math.cos(time * 53.1) * 0.016 * shake
    cameraOffset.roll = recoilRoll.x + strafeRoll + Math.sin(time * 39.7) * 0.022 * shake
    cameraOffset.posX = Math.sin(time * 43.7) * 0.014 * shake
    cameraOffset.posY = Math.cos(time * 51.3) * 0.012 * shake
    cameraOffset.posZ = 0
    cameraOffset.fovDelta = speedIntensity * 5.5 + radialBlur * 2.5
    cameraOffset.fov = baseFov + cameraOffset.fovDelta
    cameraOffset.weaponZ = recoilZ.x
    weaponRecoil.pitch = recoilPitch.x
    weaponRecoil.roll = recoilRoll.x
    weaponRecoil.z = recoilZ.x

    return { simScale, baseFov, cameraOffset, weaponRecoil }
  }

  function renderOverlay(width, height, sourceCanvas = stageCanvas) {
    if (!gl || !program || !canvas) return
    const w = Math.max(2, Math.round(width || canvas.clientWidth || 1280))
    const h = Math.max(2, Math.round(height || canvas.clientHeight || 720))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl.viewport(0, 0, w, h)

    const lowHpIntensity = healthRatio < 0.35 ? (0.35 - healthRatio) / 0.35 : 0
    let waveSum = 0
    for (let i = 0; i < waves.length; i++) {
      const wv = waves[i]
      const o = i * 4
      if (wv.active) {
        const t = wv.age / Math.max(0.01, wv.life)
        waveUniform[o] = wv.x
        waveUniform[o + 1] = wv.y
        waveUniform[o + 2] = 0.04 + t * 0.72
        waveUniform[o + 3] = wv.strength * (1 - t)
        waveSum += waveUniform[o + 3]
      } else {
        waveUniform[o] = 0.5
        waveUniform[o + 1] = 0.5
        waveUniform[o + 2] = 0
        waveUniform[o + 3] = 0
      }
    }
    const needSample = radialBlur > 0.002 || chroma > 0.002 || waveSum > 0.002 || empGlitch > 0.002 || heat > 0.002 || lowHpIntensity > 0.01
    const anyActive = needSample || speedIntensity > 0.01 || dmgArc.alpha > 0.01 || hitFlash > 0.01

    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (!anyActive) return

    let hasFrame = 0
    if (needSample && sourceCanvas && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, stageTex)
      if (texW !== sourceCanvas.width || texH !== sourceCanvas.height) {
        texW = sourceCanvas.width
        texH = sourceCanvas.height
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas)
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas)
      }
      hasFrame = 1
    }

    gl.useProgram(program)
    gl.bindVertexArray(vao)
    gl.uniform1i(locs.uStage, 0)
    gl.uniform1f(locs.uHasFrame, hasFrame)
    gl.uniform1f(locs.uTime, time)
    gl.uniform2f(locs.uResolution, w, h)
    gl.uniform2f(locs.uBlastCenter, blastCenterX, blastCenterY)
    gl.uniform1f(locs.uRadialBlur, radialBlur)
    gl.uniform1f(locs.uChroma, chroma)
    gl.uniform4fv(locs.uWave, waveUniform)
    gl.uniform1f(locs.uSpeed, speedIntensity)
    gl.uniform1f(locs.uLowHp, lowHpIntensity)
    gl.uniform1f(locs.uHitFlash, hitFlash)
    gl.uniform1f(locs.uEmpGlitch, empGlitch)
    gl.uniform1f(locs.uHeat, heat)
    gl.uniform4f(locs.uDmgArc, dmgArc.angleRad, dmgArc.alpha, dmgArc.severity, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function prewarm(srcCanvas = stageCanvas) {
    if (!canvas) return
    const w = Math.max(2, Math.round(canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280)))
    const h = Math.max(2, Math.round(canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720)))
    renderOverlay(w, h, srcCanvas)
  }

  function reset() {
    trauma = 0
    hitstopLeft = 0
    slowMoLeft = 0
    radialBlur = 0
    chroma = 0
    empGlitch = 0
    hitFlash = 0
    heat = 0
    speedIntensity = 0
    healthRatio = 1
    for (const w of waves) {
      w.active = false
      w.strength = 0
    }
    dmgArc.alpha = 0
    recoilPitch.x = recoilPitch.v = 0
    recoilRoll.x = recoilRoll.v = 0
    recoilZ.x = recoilZ.v = 0
    if (gl) {
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
  }

  function getTelemetry() {
    let activeWaves = 0
    for (const w of waves) if (w.active) activeWaves++
    return {
      sdk: 'knowledge-native-webgl2',
      webgl2: Boolean(gl && program),
      initError,
      activeWaves,
      activeArcs: dmgArc.alpha > 0.01 ? 1 : 0,
      trauma: Number(trauma.toFixed(3)),
      heat: Number(heat.toFixed(3))
    }
  }

  function dispose() {
    if (!gl) return
    if (stageTex) gl.deleteTexture(stageTex)
    if (vao) gl.deleteVertexArray(vao)
    if (program) gl.deleteProgram(program)
    stageTex = null
    vao = null
    program = null
  }

  const api = {
    addTrauma,
    addWeaponRecoil,
    triggerHitstop,
    triggerSlowMo,
    triggerHitConfirm,
    triggerShockwave,
    triggerShockwaveLens,
    triggerRadialBlur,
    triggerChroma,
    triggerDirectionalDamage,
    setMovementState,
    setHealthRatio,
    triggerEmpGlitch,
    triggerHeat,
    setHeat,
    triggerStatusOverlay,
    prewarm,
    reset,
    step,
    renderOverlay,
    getTelemetry,
    dispose
  }
  api.raw = api
  return api
}
