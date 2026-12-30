/**
 * 环星前哨 · S05B 零本地 VFX SDK 自研 WebGL2 真像素采样战斗屏幕层
 *
 * - 独立 WebGL2 全屏三角（#combat-screen-fx，preserveDrawingBuffer: false + sampleScale 1.0 按需 GPU 拷贝）
 * - 严禁任何 Lookdev 预设重置调用（TAA 历史 100% 完好），零 Canvas 2D 退化
 * - 中心 30% 瞄准视野完全清零（smoothstep(0.15, 0.24) 环外才绘制）
 * - 6 大触感通道：5-tap 径向爆破模糊 / 像素级 RGB 色散 / 冲击波透镜折射 /
 *   低血去饱和双搏心跳暗角 / 军规斜纹精雕受击楔 / 200 车道极坐标速度针
 * - 解析阻尼弹簧后坐 + 6-DOF 创伤震动 + 25-45ms 顿帧，全部帧率无关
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
uniform vec4 uWave;
uniform float uSpeed;
uniform float uLowHp;
uniform float uHitFlash;
uniform float uHitCrit;
uniform float uEmpGlitch;
uniform vec4 uDmgArc;
uniform vec3 uSpeedTintA;
uniform vec3 uSpeedTintB;
uniform vec3 uDamageTint;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  vec2 uv = vUv;
  vec2 centered = uv - 0.5;
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 aspectVec = vec2(centered.x * aspect, centered.y);
  float dist = length(centered);

  float aimMask = smoothstep(0.15, 0.24, dist);
  vec4 outColor = vec4(0.0);

  float needSample = step(0.001, uHasFrame) * step(0.001, uRadialBlur + uChroma + uWave.w + uEmpGlitch + uLowHp);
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

    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(lum) * vec3(1.06, 0.9, 0.88), uLowHp * 0.74);

    float blendAlpha = clamp((uRadialBlur * 0.72 + uChroma * 0.68 + uWave.w * 0.85 + uEmpGlitch * 0.55 + uLowHp * 0.8) * aimMask, 0.0, 0.92);
    outColor = vec4(col * blendAlpha, blendAlpha);
  }

  if (uSpeed > 0.01 && aimMask > 0.001) {
    float ang = atan(aspectVec.y, aspectVec.x);
    float laneF = (ang + 3.14159265) / 6.2831853 * 200.0;
    float lane = floor(laneF);
    float rnd = hash11(lane * 1.37);
    float phase = fract(uTime * (2.2 + rnd * 2.4) + rnd * 7.0);
    float rNorm = length(aspectVec);
    float radialMask = smoothstep(0.30 + rnd * 0.16, 0.80, rNorm);
    float angFrac = fract(laneF);
    float needle = smoothstep(0.40, 0.5, angFrac) * (1.0 - smoothstep(0.5, 0.60, angFrac));
    float streak = needle * radialMask * smoothstep(0.15, 0.65, phase) * uSpeed * 0.4 * aimMask;
    vec3 tint = mix(uSpeedTintA, uSpeedTintB, hash11(lane * 3.11));
    outColor.rgb += tint * streak;
    outColor.a = clamp(outColor.a + streak * 0.8, 0.0, 0.95);
  }

  if (uDmgArc.y > 0.01 && aimMask > 0.001) {
    float bear = atan(aspectVec.x, aspectVec.y);
    float diff = abs(atan(sin(bear - uDmgArc.x), cos(bear - uDmgArc.x)));
    float rNorm = length(aspectVec);
    float band = smoothstep(0.255, 0.27, rNorm) * (1.0 - smoothstep(0.325, 0.345, rNorm));
    float wedge = (1.0 - smoothstep(0.16, 0.44, diff)) * band;
    float chev = step(0.5, fract(diff * 14.0 - rNorm * 22.0));
    float core = exp(-pow((rNorm - 0.30) / 0.03, 2.0)) * (1.0 - smoothstep(0.1, 0.34, diff));
    float rimOuter = exp(-pow((rNorm - 0.335) / 0.008, 2.0)) * (1.0 - smoothstep(0.14, 0.36, diff));
    float rimInner = exp(-pow((rNorm - 0.262) / 0.006, 2.0)) * (1.0 - smoothstep(0.14, 0.36, diff));
    float alpha = (wedge * (0.52 + 0.26 * chev) + core * 0.5 + (rimOuter + rimInner) * 0.6) * uDmgArc.y;
    vec3 dmgCol = mix(uDamageTint, vec3(1.0, 0.62, 0.36), clamp(core * 0.7 + (rimOuter + rimInner) * 0.5, 0.0, 1.0));
    outColor.rgb += dmgCol * alpha;
    outColor.a = clamp(outColor.a + alpha, 0.0, 0.96);
  }

  if (uLowHp > 0.01 && aimMask > 0.001) {
    float beatCycle = fract(uTime * 1.25);
    float pulse = exp(-pow((beatCycle - 0.12) / 0.06, 2.0)) + 0.65 * exp(-pow((beatCycle - 0.30) / 0.07, 2.0));
    float vig = smoothstep(0.24, 0.72, dist) * uLowHp * (0.34 + 0.24 * pulse);
    outColor.rgb += vec3(0.45, 0.04, 0.06) * vig;
    outColor.a = clamp(outColor.a + vig * 0.85, 0.0, 0.92);
  }

  if (uHitFlash > 0.01 && aimMask > 0.001) {
    float edge = smoothstep(0.40, 0.78, dist) * uHitFlash * 0.2;
    vec3 glint = mix(vec3(1.0, 0.86, 0.6), vec3(1.0, 0.45, 0.25), uHitCrit);
    outColor.rgb += glint * edge;
    outColor.a = clamp(outColor.a + edge, 0.0, 0.92);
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
    throw new Error(`Bespoke ScreenFX shader compile error: ${log}`)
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
    throw new Error(`Bespoke ScreenFX program link error: ${log}`)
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
  const gl =
    canvas && typeof canvas.getContext === 'function'
      ? canvas.getContext('webgl2', {
          alpha: true,
          antialias: false,
          depth: false,
          stencil: false,
          premultipliedAlpha: true,
          preserveDrawingBuffer: false
        })
      : null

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
        uHitCrit: gl.getUniformLocation(program, 'uHitCrit'),
        uEmpGlitch: gl.getUniformLocation(program, 'uEmpGlitch'),
        uDmgArc: gl.getUniformLocation(program, 'uDmgArc'),
        uSpeedTintA: gl.getUniformLocation(program, 'uSpeedTintA'),
        uSpeedTintB: gl.getUniformLocation(program, 'uSpeedTintB'),
        uDamageTint: gl.getUniformLocation(program, 'uDamageTint')
      }
    } catch (err) {
      console.warn('[Bespoke ScreenFX] WebGL2 init fallback:', err)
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
  let hitCrit = 0
  let healthRatio = 1
  let speedIntensity = 0
  let textureUploads = 0
  let wave = { active: false, x: 0.5, y: 0.5, age: 0, life: 0.42, strength: 0 }
  let dmgArc = { angleRad: 0, alpha: 0, severity: 0 }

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
    hitCrit = crit ? 1 : 0
    if (crit) {
      chroma = Math.min(1, Math.max(chroma, 0.62))
      triggerHitstop(0.03)
    }
  }

  function triggerShockwaveLens({ screenX = 0.5, screenY = 0.5, strength = 0.85, life = 0.42 } = {}) {
    wave = { active: true, x: screenX, y: screenY, age: 0, life: Math.max(0.12, life), strength: Math.min(1, strength) }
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

    if (wave.active) {
      wave.age += dt
      if (wave.age >= wave.life) {
        wave.active = false
        wave.strength = 0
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
    const waveT = wave.active ? wave.age / Math.max(0.01, wave.life) : 1
    const waveRadius = wave.active ? 0.04 + waveT * 0.72 : 0
    const waveStrength = wave.active ? wave.strength * (1 - waveT) : 0
    const needSample = radialBlur > 0.002 || chroma > 0.002 || waveStrength > 0.002 || empGlitch > 0.002 || lowHpIntensity > 0.01
    const anyActive = needSample || speedIntensity > 0.01 || dmgArc.alpha > 0.01 || lowHpIntensity > 0.01 || hitFlash > 0.01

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
      textureUploads++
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
    gl.uniform1f(locs.uHitCrit, hitCrit)
    gl.uniform1f(locs.uEmpGlitch, empGlitch)
    gl.uniform4f(locs.uDmgArc, dmgArc.angleRad, dmgArc.alpha, dmgArc.severity, 0)
    gl.uniform3f(locs.uSpeedTintA, 0.86, 0.94, 1.0)
    gl.uniform3f(locs.uSpeedTintB, 1.0, 0.74, 0.36)
    gl.uniform3f(locs.uDamageTint, 0.86, 0.13, 0.14)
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
    hitCrit = 0
    speedIntensity = 0
    healthRatio = 1
    wave.active = false
    wave.strength = 0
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
    const channels = []
    if (radialBlur > 0.002) channels.push('radial_blast_blur')
    if (chroma > 0.002) channels.push('pixel_chromatic_split')
    if (wave.active && wave.strength > 0.002) channels.push('shockwave_refraction')
    if (empGlitch > 0.002) channels.push('emp_scanline_glitch')
    if (speedIntensity > 0.01) channels.push('polar_speed_needles')
    if (dmgArc.alpha > 0.01) channels.push('directional_damage_wedge')
    if (healthRatio < 0.35) channels.push('low_hp_desaturation_heartbeat')
    if (hitFlash > 0.01) channels.push('hit_confirm_glint')
    return {
      sdk: 'bespoke-native-webgl2',
      webgl2: Boolean(gl && program),
      shader: 'fullscreen-triangle-webgl2',
      preserveDrawingBuffer: false,
      sampleScale: 1,
      centerClearZone: 0.3,
      activeChannels: channels,
      textureUploads,
      activeWaves: wave.active ? 1 : 0,
      activeArcs: dmgArc.alpha > 0.01 ? 1 : 0,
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
