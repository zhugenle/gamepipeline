/**
 * ISO-RING 07 // S05B 独立 WebGL2 零回读屏幕反馈层（Knowledge 去 SDK · 原生自研）
 *
 * - 独立透明 WebGL2 上下文挂载于 #combat-screen-fx（z-index 2 · pointer-events: none）
 * - preserveDrawingBuffer: false + sampleScale 1.0：仅在需要像素位移/去饱和时按需 GPU 直拷 #stage，
 *   空闲帧零纹理上传、零 2D 画布回读
 * - 零 TAA 重置：本模块不调用任何渲染预设更新接口
 * - 中心 30% 瞄准净空区（smoothstep(0.15, 0.24, dist)）始终清零
 * - 通道：径向爆破模糊 / 像素级 RGB 色散 / 冲击波折射透镜 / 低血去饱和心跳暗角 /
 *   题材化受击方向楔形弧（含酸液变体）/ 极坐标速度针 / 酸液暴露边缘染色 / 追踪脉冲扫描弧 / 命中确认边缘辉光
 * - 解析阻尼弹簧后坐 + 6-DOF 创伤震动 + 25–45ms 顿帧（视觉时钟不停）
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
uniform vec4 uWave;       // xy = 震源（y 自底向上）, z = 半径, w = 强度
uniform float uSpeed;     // 0..1 冲刺 / 滑铲强度
uniform float uLowHp;     // 0..1 低血强度
uniform float uHitFlash;  // 0..1 命中确认
uniform float uEmpGlitch; // 0..1 电磁干扰
uniform vec4 uDmgArc;     // x = 方位角, y = 透明度, z = 严重度, w = 酸液变体
uniform float uAcid;      // 0..1 酸液暴露
uniform vec3 uPing;       // x = 进度, y = 强度
uniform float uDesat;     // 0..1 低血去饱和

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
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

  // 中心 30% 瞄准净空区
  float aimMask = smoothstep(0.15, 0.24, dist);

  vec4 outColor = vec4(0.0);

  // 1. 真像素采样层：径向爆破模糊 / RGB 色散 / 冲击波折射 / 低血去饱和
  float needSample = step(0.001, uHasFrame) * step(0.001, uRadialBlur + uChroma + uWave.w + uEmpGlitch + uDesat);
  if (needSample > 0.5 && aimMask > 0.001) {
    vec2 sampleUv = vec2(uv.x, 1.0 - uv.y);

    if (uWave.w > 0.001) {
      vec2 waveCenter = vec2(uWave.x, 1.0 - uWave.y);
      vec2 toWave = sampleUv - waveCenter;
      float wDist = length(vec2(toWave.x * aspect, toWave.y));
      float band = exp(-pow((wDist - uWave.z) / 0.055, 2.0));
      vec2 dir = wDist > 1e-4 ? toWave / wDist : vec2(0.0);
      sampleUv -= dir * band * uWave.w * 0.034 * aimMask;
    }

    if (uEmpGlitch > 0.001) {
      float row = floor(uv.y * 90.0);
      float jit = (hash11(row + floor(uTime * 24.0)) - 0.5) * 0.016 * uEmpGlitch * aimMask;
      sampleUv.x = clamp(sampleUv.x + jit, 0.001, 0.999);
    }

    vec2 blastUv = vec2(uBlastCenter.x, 1.0 - uBlastCenter.y);
    vec2 pull = (blastUv - sampleUv) * uRadialBlur * 0.045 * aimMask;
    vec3 col = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float fi = float(i) * 0.25;
      col += textureLod(uStage, clamp(sampleUv + pull * fi, 0.001, 0.999), 0.0).rgb;
    }
    col *= 0.2;

    float chromaAmt = (uChroma * 0.014 + uEmpGlitch * 0.01) * aimMask * smoothstep(0.16, 0.65, dist);
    if (chromaAmt > 0.0004) {
      vec2 dir = dist > 1e-4 ? normalize(centered) : vec2(0.0);
      vec2 off = vec2(dir.x, -dir.y) * chromaAmt;
      col.r = textureLod(uStage, clamp(sampleUv + off, 0.001, 0.999), 0.0).r;
      col.b = textureLod(uStage, clamp(sampleUv - off, 0.001, 0.999), 0.0).b;
    }

    // 低血去饱和 + 冷青压暗
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(luma), uDesat * 0.82);
    col = mix(col, col * vec3(1.06, 0.93, 0.93), uDesat * 0.5);

    float blendAlpha = clamp((uRadialBlur * 0.72 + uChroma * 0.68 + uWave.w * 0.85 + uEmpGlitch * 0.55 + uDesat * 0.9) * aimMask, 0.0, 0.92);
    outColor = vec4(col * blendAlpha, blendAlpha);
  }

  // 2. 极坐标速度针（冲刺 / 滑铲）· 冷青为主 + 琥珀点缀
  if (uSpeed > 0.01 && aimMask > 0.001) {
    float ang = atan(aspectVec.y, aspectVec.x);
    float laneF = (ang + 3.14159265) / 6.2831853 * 200.0;
    float lane = floor(laneF);
    float rnd = hash11(lane * 1.37);
    float phase = fract(uTime * (2.4 + rnd * 2.0) + rnd);
    float rNorm = length(aspectVec);
    float radialMask = smoothstep(0.32 + rnd * 0.14, 0.78, rNorm);
    float angFrac = fract(laneF);
    float needle = smoothstep(0.40, 0.5, angFrac) * (1.0 - smoothstep(0.5, 0.60, angFrac));
    float streak = needle * radialMask * smoothstep(0.15, 0.6, phase) * uSpeed * 0.36 * aimMask;
    vec3 speedTint = mix(vec3(0.72, 0.94, 1.0), vec3(1.0, 0.70, 0.23), step(0.86, rnd));
    outColor.rgb += speedTint * streak;
    outColor.a = clamp(outColor.a + streak * 0.8, 0.0, 0.95);
  }

  // 3. 题材化受击方向楔形弧（斜面高光 + 刻度 · 酸液变体）
  if (uDmgArc.y > 0.01 && aimMask > 0.001) {
    float bear = atan(aspectVec.x, aspectVec.y);
    float diff = abs(atan(sin(bear - uDmgArc.x), cos(bear - uDmgArc.x)));
    float rNorm = length(aspectVec);
    float ring = smoothstep(0.24, 0.255, rNorm) * (1.0 - smoothstep(0.31, 0.33, rNorm));
    float wedge = (1.0 - smoothstep(0.18, 0.42, diff)) * ring;
    float edgeHighlight = smoothstep(0.245, 0.258, rNorm) * (1.0 - smoothstep(0.262, 0.275, rNorm)) * (1.0 - smoothstep(0.14, 0.34, diff));
    float ticks = step(0.45, fract(diff * 16.0));
    float alpha = (wedge * (0.62 + 0.16 * ticks) + edgeHighlight * 0.55) * uDmgArc.y;
    vec3 baseCol = mix(vec3(0.902, 0.078, 0.208), vec3(0.486, 1.0, 0.353), uDmgArc.w);
    vec3 hiCol = mix(vec3(1.0, 0.58, 0.38), vec3(0.85, 1.0, 0.75), uDmgArc.w);
    vec3 dmgColor = mix(baseCol, hiCol, edgeHighlight);
    outColor.rgb += dmgColor * alpha;
    outColor.a = clamp(outColor.a + alpha, 0.0, 0.96);
  }

  // 4. 酸液暴露边缘染色（#7CFF5A · 边缘滴落纹理）
  if (uAcid > 0.01 && aimMask > 0.001) {
    float n = noise2(uv * vec2(9.0 * aspect, 9.0) + vec2(uTime * 0.6, -uTime * 0.4));
    float edge = smoothstep(0.30, 0.78, dist + (n - 0.5) * 0.16);
    float drip = smoothstep(0.55, 1.0, abs(centered.x) * 1.4) * (0.5 + 0.5 * sin(uv.y * 40.0 + uTime * 3.0 + n * 6.0));
    float a = (edge * 0.55 + drip * 0.12) * uAcid * aimMask;
    outColor.rgb += vec3(0.486, 1.0, 0.353) * a;
    outColor.a = clamp(outColor.a + a, 0.0, 0.95);
  }

  // 5. 追踪脉冲扫描弧（复古运动追踪雷达语言）
  if (uPing.y > 0.01 && aimMask > 0.001) {
    float pr = 0.16 + uPing.x * 0.62;
    float band = exp(-pow((dist - pr) / 0.012, 2.0));
    float ang = atan(aspectVec.x, aspectVec.y);
    float dashes = 0.55 + 0.45 * step(0.5, fract(ang * 8.0 / 6.2831853 * 6.0 + uTime * 0.8));
    float a = band * dashes * uPing.y * 0.5 * aimMask;
    outColor.rgb += vec3(0.224, 0.902, 0.847) * a;
    outColor.a = clamp(outColor.a + a, 0.0, 0.95);
  }

  // 6. 低血双拍心跳暗角
  if (uLowHp > 0.01 && aimMask > 0.001) {
    float beatCycle = fract(uTime * 1.25);
    float pulse = exp(-pow((beatCycle - 0.12) / 0.06, 2.0)) + 0.65 * exp(-pow((beatCycle - 0.30) / 0.07, 2.0));
    float vig = smoothstep(0.26, 0.72, dist) * uLowHp * (0.34 + 0.22 * pulse);
    outColor.rgb += vec3(0.45, 0.04, 0.06) * vig;
    outColor.a = clamp(outColor.a + vig * 0.85, 0.0, 0.92);
  }

  // 7. 命中确认边缘辉光
  if (uHitFlash > 0.01 && aimMask > 0.001) {
    float edge = smoothstep(0.42, 0.78, dist) * uHitFlash * 0.18;
    outColor.rgb += vec3(1.0, 0.88, 0.62) * edge;
    outColor.a = clamp(outColor.a + edge, 0.0, 0.92);
  }

  fragColor = outColor;
}
`

const SCREEN_FX_CHANNELS = [
  'radial_blast_blur',
  'rgb_chroma_split',
  'shockwave_refraction',
  'low_hp_desat_vignette',
  'directional_wedge',
  'polar_speed_needles',
  'acid_edge_tint',
  'tracker_ping_arc',
  'hit_confirm_glint',
  'emp_glitch'
]

function compileShader(gl, type, src) {
  const sh = gl.createShader(type)
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error'
    gl.deleteShader(sh)
    throw new Error(`ScreenFX shader compile error: ${log}`)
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
    throw new Error(`ScreenFX program link error: ${log}`)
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
        uWave: gl.getUniformLocation(program, 'uWave'),
        uSpeed: gl.getUniformLocation(program, 'uSpeed'),
        uLowHp: gl.getUniformLocation(program, 'uLowHp'),
        uHitFlash: gl.getUniformLocation(program, 'uHitFlash'),
        uEmpGlitch: gl.getUniformLocation(program, 'uEmpGlitch'),
        uDmgArc: gl.getUniformLocation(program, 'uDmgArc'),
        uAcid: gl.getUniformLocation(program, 'uAcid'),
        uPing: gl.getUniformLocation(program, 'uPing'),
        uDesat: gl.getUniformLocation(program, 'uDesat')
      }
    } catch (err) {
      console.warn('[ScreenFX] WebGL2 init fallback:', err)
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
  let healthRatio = 1
  let speedIntensity = 0
  let acid = 0
  let acidTarget = 0
  const wave = { active: false, x: 0.5, y: 0.5, age: 0, life: 0.42, strength: 0 }
  const ping = { active: false, age: 0, life: 0.6, strength: 0 }
  const dmgArc = { angleRad: 0, alpha: 0, severity: 0, acid: 0 }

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
    wave.active = true
    wave.x = screenX
    wave.y = screenY
    wave.age = 0
    wave.life = Math.max(0.12, life)
    wave.strength = Math.min(1, strength)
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

  function triggerDirectionalDamage(angleRad = 0, severity = 0.7, acidHit = false) {
    dmgArc.angleRad = angleRad
    dmgArc.alpha = Math.min(1, Math.max(dmgArc.alpha, 0.55 + severity * 0.45))
    dmgArc.severity = Math.min(1, Math.max(0.2, severity))
    dmgArc.acid = acidHit ? 1 : 0
    addTrauma(0.24 * severity)
  }

  function triggerAcidSplash(amount = 0.6) {
    acid = Math.min(1, Math.max(acid, amount))
  }

  function setAcidExposure(amount = 0) {
    acidTarget = Math.max(0, Math.min(1, Number(amount) || 0))
  }

  function triggerTrackerPing(strength = 0.8, life = 0.6) {
    ping.active = true
    ping.age = 0
    ping.life = Math.max(0.15, life)
    ping.strength = Math.min(1, Math.max(0, strength))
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
    else if (kind === 'acid') triggerAcidSplash(strength)
    else if (kind === 'ping') triggerTrackerPing(strength)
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
    dmgArc.alpha = Math.max(0, dmgArc.alpha - dt * 1.35)
    acidTarget = Math.max(0, acidTarget - dt * 0.25)
    acid = Math.max(acidTarget, acid - dt * 0.6)

    if (wave.active) {
      wave.age += dt
      if (wave.age >= wave.life) {
        wave.active = false
        wave.strength = 0
      }
    }
    if (ping.active) {
      ping.age += dt
      if (ping.age >= ping.life) ping.active = false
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
    const waveT = wave.active ? wave.age / Math.max(0.01, wave.life) : 1
    const waveRadius = wave.active ? 0.04 + waveT * 0.72 : 0
    const waveStrength = wave.active ? wave.strength * (1 - waveT) : 0
    const pingT = ping.active ? ping.age / Math.max(0.01, ping.life) : 1
    const pingStrength = ping.active ? ping.strength * (1 - pingT * 0.6) : 0
    const needSample = radialBlur > 0.002 || chroma > 0.002 || waveStrength > 0.002 || empGlitch > 0.002 || lowHpIntensity > 0.002
    const anyActive = needSample || speedIntensity > 0.01 || dmgArc.alpha > 0.01 || hitFlash > 0.01 || acid > 0.01 || pingStrength > 0.01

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
    gl.uniform4f(locs.uWave, wave.x, wave.y, waveRadius, waveStrength)
    gl.uniform1f(locs.uSpeed, speedIntensity)
    gl.uniform1f(locs.uLowHp, lowHpIntensity)
    gl.uniform1f(locs.uHitFlash, hitFlash)
    gl.uniform1f(locs.uEmpGlitch, empGlitch)
    gl.uniform4f(locs.uDmgArc, dmgArc.angleRad, dmgArc.alpha, dmgArc.severity, dmgArc.acid)
    gl.uniform1f(locs.uAcid, acid)
    gl.uniform3f(locs.uPing, pingT, pingStrength, 0)
    gl.uniform1f(locs.uDesat, lowHpIntensity)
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
    speedIntensity = 0
    healthRatio = 1
    acid = 0
    acidTarget = 0
    wave.active = false
    wave.strength = 0
    ping.active = false
    ping.strength = 0
    dmgArc.alpha = 0
    dmgArc.acid = 0
    recoilPitch.x = recoilPitch.v = 0
    recoilRoll.x = recoilRoll.v = 0
    recoilZ.x = recoilZ.v = 0
    if (gl) {
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
  }

  function getTelemetry() {
    return {
      sdk: 'knowledge-native-webgl2',
      shaderType: 'webgl2-fullscreen-triangle-frame-sampling',
      webgl2: Boolean(gl && program),
      initError,
      preserveDrawingBuffer: false,
      sampleScale: 1,
      viewUpdateCalls: 0,
      channels: SCREEN_FX_CHANNELS,
      activeWaves: wave.active ? 1 : 0,
      activeArcs: dmgArc.alpha > 0.01 ? 1 : 0,
      activePing: ping.active ? 1 : 0,
      acid: Number(acid.toFixed(3)),
      trauma: Number(trauma.toFixed(3))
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
    triggerAcidSplash,
    setAcidExposure,
    triggerTrackerPing,
    setMovementState,
    setHealthRatio,
    triggerEmpGlitch,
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
