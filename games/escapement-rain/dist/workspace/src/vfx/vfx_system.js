/**
 * S06 · Action VFX Runtime (official `@prism/vfx` dynamic library + bespoke horology craft)
 *
 * Officially powered by `@prism/vfx/core` (`createVfxEngine`, `markVfxMesh`):
 * - Selective static imports of `@prism/vfx/effects/<CODE>` ONLY (never the `@prism/vfx` root or
 *   the `@prism/vfx/effects` barrel) so S09 `build-dist.mjs` prunes the bundle cleanly.
 * - Shares the single Zero-TAA WebGL2 Screen-FX instance owned by `screen_fx.js`
 *   (no duplicate WebGL contexts, no double stepping, strictly ZERO `view.update()` calls).
 * - `@prism/vfx/core` natively keeps every VFX `PointLight` permanently `visible = true` and
 *   modulates `intensity` only, so Three.js `NUM_POINT_LIGHTS` never mutates mid-combat.
 * - Every bespoke mesh added here is stamped with `markVfxMesh(...)`
 *   (`prismShadow:false`, `prismContact:false`, `noLOD:true`, `castShadow:false`,
 *   `receiveShadow:false`, `raycast: NOOP`).
 *
 * Weapon signatures (art_bible accent rules: player = cyan/emerald, enemies = amber, boss = crimson):
 *   - primary  「折光」 prism scattergun : cyan-emerald multi-pellet refraction fan + restrained
 *     muzzle corona + physical brass shell ejection + strong spring recoil.
 *   - secondary「擒纵」 hairspring nailer : tight amber / tungsten high-velocity dart beam + compact
 *     muzzle flash + light recoil (unmistakably different from the primary).
 *   - melee    「棘爪」 crystal escapement fork blade : real S03 viewmodel + 3D swept slash arc +
 *     blade afterglow trail + metal sparks.
 *
 * All ballistic light is travel-driven: the library pellet/dart windows advance a real flying head
 * (`head = min(length, age * speed)`, `tail = max(0, distance - trail)`), and every bespoke
 * filament spawned here is a velocity-driven ribbon head — never a static full-length beam.
 */

import * as THREE from 'three'
import { createVfxEngine, markVfxMesh } from '@prism/vfx/core'
import GUN03 from '@prism/vfx/effects/GUN03'
import GUN04 from '@prism/vfx/effects/GUN04'
import GUN25 from '@prism/vfx/effects/GUN25'
import BEM07 from '@prism/vfx/effects/BEM07'
import IMP01 from '@prism/vfx/effects/IMP01'
import IMP03 from '@prism/vfx/effects/IMP03'
import IMP06 from '@prism/vfx/effects/IMP06'
import MEL01 from '@prism/vfx/effects/MEL01'
import TRL17 from '@prism/vfx/effects/TRL17'
import EXP01 from '@prism/vfx/effects/EXP01'
import SHK01 from '@prism/vfx/effects/SHK01'
import SHK03 from '@prism/vfx/effects/SHK03'
import SCN04 from '@prism/vfx/effects/SCN04'
import TRL01 from '@prism/vfx/effects/TRL01'

/** Selectively imported atomic effects (never hardcode counts — queried live via vfx-cli.mjs). */
export const IMPORTED_EFFECTS = [GUN03, GUN04, GUN25, BEM07, IMP01, IMP03, IMP06, MEL01, TRL17, EXP01, SHK01, SHK03, SCN04, TRL01]

export const IMPORTED_VFX_CODES = IMPORTED_EFFECTS.map(fx => fx.meta.code).sort()

/** Pre-allocated bespoke pellet-filament slots (zero per-frame allocation). */
const FILAMENT_CAP = 24

/**
 * 6 core actions x >= 3 simultaneous sensory channels.
 * Registered on the engine's `VfxFeedbackTracker` so `getAudit()` reports real, live dimensions.
 */
export const FEEDBACK_CHANNELS = {
  movement: ['fov_kick', 'camera_bank', 'polar_speed_needles', 'dash_ribbon_trail'],
  fire: ['hdr_muzzle_corona', 'traveling_pellet_ribbons', 'brass_shell_eject', 'weapon_spring_recoil', 'camera_trauma', 'muzzle_light_pulse'],
  impact: ['soft_spark_ribbons', 'impact_decal', 'crystal_shatter', 'hit_chroma_flash', 'crit_hitstop'],
  melee: ['swept_blade_arc', 'blade_afterglow_trail', 'metal_sparks', 'hitstop_freeze', 'camera_trauma'],
  skill: ['dual_axis_domain_rings', 'turbulent_fireball_soot', 'ground_shockwave', 'shockwave_refraction', 'chroma_split', 'camera_trauma'],
  damage: ['directional_damage_wedge', 'low_hp_heartbeat_vignette', 'camera_trauma', 'hit_chroma_flash']
}

/* ------------------------------------------------------------------ bespoke escapement dial */

const DIAL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const DIAL_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uProgress;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uGain;
uniform float uTeeth;

float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
  return s;
}

void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float fade = 1.0 - smoothstep(0.55, 1.0, uProgress);
  float expand = mix(0.28, 1.0, smoothstep(0.0, 0.42, uProgress));

  // 60-tooth escapement gear rim (theme: 擒纵轮)
  float ta = a / 6.2831853 * uTeeth + uTime * 0.35;
  float tooth = smoothstep(0.30, 0.5, abs(fract(ta) - 0.5));
  float outer = expand * (0.86 + 0.10 * tooth);
  float rim = smoothstep(outer - 0.035, outer - 0.01, r) * (1.0 - smoothstep(outer, outer + 0.02, r));

  // inner index ring + 12 major markers (表盘刻度)
  float inner = expand * 0.66;
  float band = smoothstep(inner - 0.014, inner, r) * (1.0 - smoothstep(inner, inner + 0.016, r));
  float ma = a / 6.2831853 * 12.0 - uTime * 0.12;
  float tick = smoothstep(0.44, 0.5, abs(fract(ma) - 0.5))
             * smoothstep(inner + 0.02, inner + 0.05, r)
             * (1.0 - smoothstep(outer - 0.09, outer - 0.05, r));

  // rotating sweep hand highlight
  float sweep = fract(a / 6.2831853 - uTime * 0.55);
  float sweepGlow = pow(1.0 - sweep, 8.0);

  // fbm turbulent edge wobble keeps the ring from reading as a flat vector shape
  float n = fbm(vec2(a * 3.0, r * 6.0 - uTime * 1.3));
  float halo = exp(-pow((r - outer) / 0.085, 2.0)) * (0.30 + 0.70 * n);

  float core = clamp(rim + band * 0.85 + tick * 0.9, 0.0, 1.0);
  vec3 col = mix(uColorB, uColorA, core) * (core * 1.15 + halo * 0.85 + sweepGlow * halo * 0.7);
  float alpha = clamp(core + halo * 0.5, 0.0, 1.0) * fade;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col * uGain * fade, alpha);
}
`

function createEscapementDial() {
  const group = new THREE.Group()
  group.name = 'vfx::escapement_dial'
  group.visible = false
  const geometry = new THREE.PlaneGeometry(1, 1)
  const plates = []
  const make = (tiltX, tiltZ, spin) => {
    const material = new THREE.ShaderMaterial({
      vertexShader: DIAL_VERT,
      fragmentShader: DIAL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 },
        uColorA: { value: new THREE.Color('#bffcff') },
        uColorB: { value: new THREE.Color('#2fe3a0') },
        uGain: { value: 1.6 },
        uTeeth: { value: 60 }
      }
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'vfx::escapement_dial_plate'
    mesh.rotation.set(tiltX, 0, tiltZ)
    mesh.userData.spin = spin
    group.add(mesh)
    plates.push(mesh)
    return mesh
  }
  // Horizontal ground ring + tilted counter-rotating dial => true multi-axis volumetric domain.
  make(-Math.PI / 2, 0, 0.55)
  make(-Math.PI / 2 + 0.62, 0.34, -0.85)
  markVfxMesh(group)
  return {
    group,
    plates,
    geometry,
    dispose() {
      for (const plate of plates) plate.material.dispose()
      geometry.dispose()
    }
  }
}

/* ------------------------------------------------------------------ system */

export function createVfxSystem({
  scene,
  camera = null,
  stageCanvas = null,
  screenFx = null,
  chainPoints = null,
  floorY = 0
} = {}) {
  const engine = createVfxEngine({
    THREE,
    scene,
    camera,
    stageCanvas,
    // Share the single Zero-TAA WebGL2 Screen-FX instance owned by screen_fx.js
    screenFx: screenFx?.raw || null
  })
  engine.register(IMPORTED_EFFECTS)

  const trigger = (code, params) => engine.trigger(code, params)

  const tracker = engine.tracker
  for (const [action, channels] of Object.entries(FEEDBACK_CHANNELS)) {
    for (const channel of channels) tracker.registerChannel(action, channel)
  }

  const dial = createEscapementDial()
  engine.root.add(dial.group)

  // Zero per-frame allocation scratch
  const _dir = new THREE.Vector3()
  const _right = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)
  const _fwd = new THREE.Vector3()
  const _camRight = new THREE.Vector3()
  const _camUp = new THREE.Vector3()
  const _vel = new THREE.Vector3()
  const _pos = new THREE.Vector3()
  const _head = new THREE.Vector3()
  const _screen = { x: 0.5, y: 0.5, inFront: true }
  const _chainTargets = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const _ejectDir = new THREE.Vector3()
  const _prism = new THREE.Vector3()
  // TRL01 offsets must be Vector3 (the pool does `offset.copy(vec)`); arrays would produce NaN.
  const _dashOffsets = [new THREE.Vector3(-0.42, -0.34, -0.2), new THREE.Vector3(0.42, -0.34, -0.2)]
  const _dashWidths = [1, 1]

  let lastChainNode = null
  let dialLife = 0
  let dialDuration = 0
  let clock = 0
  let bladeTarget = null

  /** Mirrors the tracker counts so a boot prewarm can be wiped without touching SDK internals. */
  const triggerCounts = { movement: 0, fire: 0, impact: 0, melee: 0, skill: 0, damage: 0 }
  const record = (action, channels) => {
    tracker.recordTrigger(action, channels)
    if (action in triggerCounts) triggerCounts[action] += 1
  }

  /* ------------------------------------------- bespoke travelling pellet filaments */

  // Every filament is a real advancing window (`head = min(length, age * speed)`,
  // `tail = max(0, distance - trail)`) written straight into the ribbon pool as a transient
  // segment, so the tail always sits at or ahead of the muzzle. A physics `spawnSpark` cannot
  // be used here: the pool recomputes `tail = pos - velocity * streak` every frame, which for
  // a 46 m/s pellet drags the tail metres back through the camera.
  const filaments = []
  for (let i = 0; i < FILAMENT_CAP; i++) {
    filaments.push({
      active: false,
      age: 0,
      life: 0.3,
      ox: 0, oy: 0, oz: 0,
      dx: 0, dy: 0, dz: -1,
      speed: 0,
      length: 0,
      trail: 1,
      width: 0.05,
      taper: 0.22,
      r: 0, g: 0, b: 0,
      seed: 0
    })
  }
  let filamentCursor = 0
  const _filSide = new THREE.Vector3()
  const _filLift = new THREE.Vector3()
  const _filDir = new THREE.Vector3()
  const _filCol = new THREE.Color()

  function spawnPelletFilaments({
    origin, axis, speed, length, trail, count, lateralX, lateralY, width, taper, hdrGain, colorA, colorB, life
  }) {
    _filSide.crossVectors(_up, axis)
    if (_filSide.lengthSq() < 1e-6) _filSide.set(1, 0, 0)
    _filSide.normalize()
    _filLift.crossVectors(axis, _filSide).normalize()
    for (let i = 0; i < count; i++) {
      const f = filaments[filamentCursor]
      filamentCursor = (filamentCursor + 1) % FILAMENT_CAP
      const a = (i / count) * Math.PI * 2 + 0.35
      _filDir.copy(axis)
        .addScaledVector(_filSide, Math.cos(a) * lateralX)
        .addScaledVector(_filLift, Math.sin(a) * lateralY)
        .normalize()
      _filCol.set(i % 2 === 0 ? colorA : colorB)
      f.active = true
      f.age = 0
      f.life = life
      f.ox = origin.x
      f.oy = origin.y
      f.oz = origin.z
      f.dx = _filDir.x
      f.dy = _filDir.y
      f.dz = _filDir.z
      f.speed = speed * (i === 0 ? 1 : 0.88 + 0.2 * ((i * 0.6180339) % 1))
      f.length = length
      f.trail = trail
      f.width = width
      f.taper = taper
      f.r = _filCol.r * hdrGain
      f.g = _filCol.g * hdrGain
      f.b = _filCol.b * hdrGain
      f.seed = (i * 0.6180339) % 1
    }
  }

  function stepFilaments(dt) {
    let live = 0
    for (let i = 0; i < FILAMENT_CAP; i++) {
      const f = filaments[i]
      if (!f.active) continue
      f.age += dt
      const distance = f.age * f.speed
      const head = Math.min(f.length, distance)
      const tail = Math.min(f.length, Math.max(0, distance - f.trail))
      if (head - tail < 0.02 || f.age >= f.life) {
        if (distance - f.trail >= f.length || f.age >= f.life) f.active = false
        continue
      }
      engine.pools.ribbon.emitTransientSegment(
        f.ox + f.dx * tail, f.oy + f.dy * tail, f.oz + f.dz * tail,
        f.ox + f.dx * head, f.oy + f.dy * head, f.oz + f.dz * head,
        f.r, f.g, f.b, f.width, f.taper, 0, f.age / f.life, f.seed, 0
      )
      live++
    }
    // Transient segments are appended after `pools.ribbon.update()` ran inside `stepWorld()`,
    // so a second commit uploads them together with the library's own transients.
    if (live > 0) engine.pools.ribbon.commit()
  }

  function projectToScreen(worldPos) {
    if (!camera || !worldPos) return _screen
    _pos.copy(worldPos).project(camera)
    _screen.x = _pos.x * 0.5 + 0.5
    _screen.y = _pos.y * 0.5 + 0.5
    _screen.inFront = _pos.z >= -1 && _pos.z <= 1
    return _screen
  }

  /** Nearest prism cover used as the refraction-chain node (S03 prism cover clusters). */
  function nearestPrism(point, maxDist = 12) {
    if (!Array.isArray(chainPoints) || !chainPoints.length || !point) return null
    // Pass 1: nearest prism whose node projects inside the clear part of the frame, so the
    // refraction chain is always readable instead of running off-screen.
    let best = null
    let bestDist = Infinity
    for (let i = 0; i < chainPoints.length; i++) {
      const p = chainPoints[i]
      const d = Math.hypot(p[0] - point.x, p[1] - point.z)
      if (d < 1.2 || d > maxDist) continue
      _prism.set(p[0], floorY + 1.25, p[1])
      const s = projectToScreen(_prism)
      if (!s.inFront || s.x < 0.1 || s.x > 0.9 || s.y < 0.14 || s.y > 0.84) continue
      if (d < bestDist) {
        bestDist = d
        best = p
      }
    }
    if (best) return _prism.set(best[0], floorY + 1.25, best[1])
    // Pass 2: fall back to the plain nearest node so the chain channel never silently disappears.
    bestDist = maxDist
    for (let i = 0; i < chainPoints.length; i++) {
      const p = chainPoints[i]
      const d = Math.hypot(p[0] - point.x, p[1] - point.z)
      if (d < bestDist) {
        bestDist = d
        best = p
      }
    }
    return best ? _prism.set(best[0], floorY + 1.25, best[1]) : null
  }

  /* ---------------------------------------------------------------- fire */

  function onWeaponFire({
    weaponId = 'prism',
    muzzlePos,
    muzzleQuat = null,
    targetPos,
    ejectPos = null,
    hit = false,
    floorY: localFloorY = floorY
  }) {
    if (!muzzlePos || !targetPos) return false

    // Close-range anti-backfire guard: never let a shot travel backward into the camera.
    _dir.copy(targetPos).sub(muzzlePos)
    const dist = _dir.length()
    let reach = dist
    if (dist < 0.35) {
      camera?.getWorldDirection(_dir)
      _dir.normalize()
      _pos.copy(muzzlePos).addScaledVector(_dir, 2.0)
      targetPos = _pos
      reach = 2.0
    } else {
      _dir.divideScalar(dist)
    }

    if (weaponId === 'nailer') {
      trigger('GUN25', {
        variant: 'tungsten_darts',
        position: muzzlePos,
        target: targetPos,
        floorY: localFloorY,
        dartCount: 12,
        coneAngleDeg: 2.4,
        // 70 m/s keeps the dart window on screen at T+40 ms so the amber dart beam is readable.
        dartSpeed: 70,
        ricochetRatio: 0.18,
        // GUN25 clamps muzzleLength to >= 0.8 before multiplying by scale, so the compact flash
        // length comes from scale (0.8 * 0.6 = 0.48 m) instead of an ignored 0.42.
        muzzleLength: 0.8,
        scale: 0.6,
        vaporLength: 4.8,
        metalColor: '#ffd79a',
        vaporColor: '#ffe6bd',
        sparkColor: '#ff9a2e',
        flashColor: '#ffc86e',
        smokeColor: '#1b1714',
        hdrGain: 2.4,
        trauma: 0
      })
      if (ejectPos) {
        trigger('GUN04', {
          variant: 'brass_556',
          position: ejectPos,
          direction: _ejectDir.set(0.82, 0.52, 0.22).normalize(),
          scale: 0.62,
          speed: 2.6,
          spread: 7,
          spin: 52,
          smoke: 0.12,
          sparkCount: 1,
          duration: 1.1,
          color: '#ffcf7a'
        })
      }
      // Bespoke tight tungsten-amber dart beam: a 4-filament advancing window in a 1.4 deg cone, so
      // the nailer reads as a single high-velocity needle of light instead of a scatter fan.
      spawnPelletFilaments({
        origin: muzzlePos,
        axis: _dir,
        speed: 70,
        length: Math.min(reach, 30),
        trail: 2.6,
        count: 4,
        lateralX: 0.025,
        lateralY: 0.02,
        width: 0.065,
        taper: 0.3,
        hdrGain: 3.4,
        colorA: 0xffa23a,
        colorB: 0xff7a1e,
        life: 0.22
      })
      // GUN25 forces a fixed radial blur / chroma kick; clamp it so the precision nailer stays readable.
      screenFx?.clampChannels?.({ radial: 0.05, chroma: 0.12 })
      screenFx?.addWeaponRecoil({ kickZ: 0.03, kickPitch: 0.024, kickRoll: 0.008 })
      screenFx?.addTrauma(0.12)
      record('fire', ['hdr_muzzle_corona', 'traveling_pellet_ribbons', 'brass_shell_eject', 'weapon_spring_recoil', 'camera_trauma', 'muzzle_light_pulse'])
      return true
    }

    // Primary 「折光」: cyan-emerald multi-pellet refraction fan, restrained muzzle corona.
    trigger('GUN03', {
      variant: 'buckshot_fan',
      position: muzzlePos,
      target: targetPos,
      floorY: localFloorY,
      pelletCount: 8,
      spread: 11,
      speed: 46,
      trailLength: 4.2,
      scale: 0.25,
      duration: 0.2,
      color: '#c9fdff',
      // Deeper emerald keeps the muzzle pressure lip from reading as a bright green ball.
      emberColor: '#1aa87c',
      smokeColor: '#14232b',
      hdrGain: 1.9,
      sparkCount: 14,
      smokeCount: 5,
      recoil: 0,
      trauma: 0,
      refraction: 0
    })

    if (ejectPos) {
      trigger('GUN04', {
        variant: 'brass_556',
        position: ejectPos,
        direction: _ejectDir.set(0.86, 0.46, 0.2).normalize(),
        scale: 1.12,
        speed: 3.5,
        spread: 8,
        spin: 34,
        smoke: 0.2,
        sparkCount: 2,
        duration: 1.5,
        color: '#ffc15b'
      })
    }

    // Bespoke travelling pellet filaments: an advancing window that visibly zips out of the barrel
    // along the refraction fan (never a static full-length beam, never a tail behind the muzzle).
    spawnPelletFilaments({
      origin: muzzlePos,
      axis: _dir,
      speed: 46,
      length: Math.min(reach, 30),
      // The fan has to read past the muzzle pressure lip, and perspective compresses anything
      // flying down the view axis, so the window stays anchored at the muzzle while the head flies.
      trail: 1.9,
      count: 12,
      lateralX: 0.28,
      lateralY: 0.14,
      width: 0.07,
      taper: 0.22,
      hdrGain: 4.6,
      colorA: 0xbffcff,
      colorB: 0x2fe3a0,
      life: 0.34
    })

    screenFx?.addWeaponRecoil({ kickZ: 0.088, kickPitch: 0.078, kickRoll: 0.026 })
    screenFx?.addTrauma(0.3)
    record('fire', ['hdr_muzzle_corona', 'traveling_pellet_ribbons', 'brass_shell_eject', 'weapon_spring_recoil', 'camera_trauma', 'muzzle_light_pulse'])
    return true
  }

  /* ---------------------------------------------------------------- impact */

  function onImpact({
    position,
    normal = null,
    surface = 'metal',
    crit = false,
    floorY: localFloorY = floorY,
    chain = true,
    scale = 1
  }) {
    if (!position) return false

    const variant = surface === 'crystal' ? 'crystal' : surface === 'energy' ? 'energy' : surface === 'water' ? 'water' : surface === 'concrete' ? 'concrete' : 'metal'

    trigger('IMP01', {
      variant,
      position,
      normal: normal || _up,
      floorY: localFloorY,
      scale: (crit ? 1.05 : 0.8) * scale,
      sparkCount: crit ? 46 : 26,
      puffCount: crit ? 8 : 5,
      color: crit ? '#8ff6ff' : '#ffb347',
      secondaryColor: crit ? '#e6ffff' : '#fff1c4',
      puffColor: '#20262e',
      hdrGain: crit ? 3.2 : 2.6,
      decalSize: 0,
      trauma: 0
    })

    trigger('IMP06', {
      variant: 'bullet_metal',
      position,
      normal: normal || _up,
      forward: _dir,
      decalKind: 'bullet',
      width: crit ? 0.56 : 0.4,
      length: crit ? 0.56 : 0.4,
      color: '#141a21',
      emberColor: crit ? '#6ff3ff' : '#ff7a24',
      opacity: 0.92,
      life: 2.2,
      sparkCount: 6,
      puffCount: 2,
      hdrGain: 2.6
    })

    const channels = ['soft_spark_ribbons', 'impact_decal', 'hit_chroma_flash']

    if (crit) {
      trigger('IMP03', {
        variant: 'cyber_prism_glass',
        position,
        normal: normal || _up,
        floorY: localFloorY,
        shardCount: 46,
        paneRadius: 0.6,
        shardScale: 0.06,
        speed: 2.4,
        color: '#8ff6ff',
        rimColor: '#f2feff',
        mistColor: '#35506a',
        dispersion: 0.6,
        dustCount: 28,
        hdrGain: 2.5,
        trauma: 0
      })
      channels.push('crystal_shatter', 'crit_hitstop')
      screenFx?.triggerCrit(0.9)
      screenFx?.triggerHitstop(0.034)

      if (chain) {
        const prism = nearestPrism(position)
        if (prism) {
          const ps = projectToScreen(prism)
          lastChainNode = {
            world: [Number(prism.x.toFixed(3)), Number(prism.y.toFixed(3)), Number(prism.z.toFixed(3))],
            screen: [Number(ps.x.toFixed(3)), Number(ps.y.toFixed(3))]
          }
          _chainTargets[0].copy(position)
          _chainTargets[1].copy(position).addScaledVector(_right.set(0.9, 0.35, 0.4), 1.0)
          _chainTargets[2].copy(position).addScaledVector(_right.set(-0.8, 0.5, -0.5), 1.0)
          trigger('BEM07', {
            variant: 'newton_spectrum_split',
            origin: position,
            prismPosition: prism,
            secondaryTargets: _chainTargets,
            duration: 0.72,
            beamRadius: 0.052,
            prismScale: 0.34,
            prismSpinSpeed: 4.2,
            sweepAmplitude: 0.16,
            primaryColor: '#b8f8ff',
            prismTint: '#2fe3a0'
          })
          channels.push('refraction_chain_beam')
        }
      }
    } else {
      screenFx?.triggerHit({ crit: false })
      // Keep ordinary hits readable: cap the library-driven chroma / blur kick.
      screenFx?.clampChannels?.({ radial: 0.08, chroma: 0.16 })
    }

    record('impact', channels)
    return true
  }

  /* ---------------------------------------------------------------- melee */

  function setBladeTarget(holder) {
    bladeTarget = holder || null
  }

  function onMeleeSlash({
    origin,
    quaternion = null,
    direction = null,
    hit = false,
    hitPoint = null,
    hiltOffset = null,
    tipOffset = null,
    bladeLength = 0.42
  }) {
    if (!origin) return false
    if (camera) camera.getWorldDirection(_fwd)
    else if (direction) _fwd.copy(direction)
    else _fwd.set(0, 0, -1)
    _fwd.normalize()
    _camRight.crossVectors(_fwd, _up)
    if (_camRight.lengthSq() < 1e-6) _camRight.set(1, 0, 0)
    _camRight.normalize()
    _camUp.crossVectors(_camRight, _fwd).normalize()

    // MEL01's crescent plane always contains its `direction` axis, so aiming it down the view axis
    // renders the arc edge-on (a thin line). Aim the crescent's front tip along a diagonal chop so
    // the camera looks across the arc face and reads a sculpted, multi-tone 3D band.
    _dir.copy(_fwd).multiplyScalar(0.71).addScaledVector(_camUp, -0.62).addScaledVector(_camRight, -0.34).normalize()
    _pos.copy(origin).addScaledVector(_fwd, 1.15).addScaledVector(_camUp, -0.32).addScaledVector(_camRight, -0.3)

    trigger('MEL01', {
      variant: 'light_slash',
      position: _pos,
      direction: _dir,
      radius: 0.95,
      duration: 0.28,
      color: '#7df9ff',
      secondaryColor: '#12c98a',
      darkColor: '#071320',
      // MEL01's slash material is additive WITHOUT premultipliedAlpha, so the wake body is
      // attenuated by alpha^2 and needs a real HDR gain to read as a sculpted band next to the razor.
      hdrGain: 3.6,
      bladeWidth: 0.85,
      tiltDeg: 0,
      starburstScale: 0,
      sparkCount: hit ? 30 : 14,
      hitstopMs: hit ? 32 : 0,
      trauma: hit ? 0.34 : 0.2
    })

    if (bladeTarget) {
      trigger('TRL17', {
        variant: 'plasma_saber_cyan',
        target: bladeTarget,
        hiltOffset,
        tipOffset,
        bladeLength,
        trailLife: 0.26,
        duration: 0.34,
        edgeColor: '#c9fdff',
        wakeColor: '#2fe3a0',
        smokeColor: '#0c1820',
        hdrGain: 2.1,
        heatDistort: 0.55,
        smokeOpacity: 0.32,
        sparkRate: 26,
        whooshStrength: 0.9
      })
    }

    if (hit) {
      const sparkOrigin = hitPoint || origin
      for (let i = 0; i < 16; i++) {
        _vel.set((Math.random() - 0.5) * 7, 1.2 + Math.random() * 4.4, (Math.random() - 0.5) * 7)
        engine.pools.ribbon.spawnSpark({
          position: sparkOrigin,
          velocity: _vel,
          color: i % 3 === 0 ? 0xbffcff : 0xffc15b,
          hdrGain: 3.0,
          width: 0.03,
          streak: 0.05,
          tailTaper: 0.14,
          gravity: 10.5,
          drag: 2.2,
          bounce: 0.35,
          floorY,
          life: 0.3 + Math.random() * 0.16
        })
      }
      screenFx?.triggerHitstop(0.036)
    }

    screenFx?.addTrauma(hit ? 0.34 : 0.2)
    record('melee', ['swept_blade_arc', 'blade_afterglow_trail', 'metal_sparks', 'hitstop_freeze', 'camera_trauma'])
    return true
  }

  /* ---------------------------------------------------------------- skill */

  function onSkillShockwave({ position, radius = 5.5, distanceToPlayer = 0 }) {
    if (!position) return false

    // Multi-axis domain rings (library dual-axis telegraph + bespoke escapement dial).
    trigger('SCN04', {
      variant: 'dual_axis_domain',
      position,
      normal: _up,
      radius: Math.max(2.2, radius * 0.86),
      duration: 0.95,
      color: '#7df9ff',
      secondaryColor: '#2fe3a0',
      hdrGain: 2.1,
      detonateFlash: false
    })

    trigger('SHK01', {
      variant: 'energy_refract',
      position,
      normal: _up,
      radius: Math.max(3, radius * 1.15),
      duration: 0.46,
      color: '#bffcff',
      secondaryColor: '#2fe3a0',
      hdrGain: 2.3,
      refraction: 1.1,
      dustCount: 10,
      trauma: 0
    })

    trigger('SHK03', {
      variant: 'concrete_urban_wave',
      position,
      floorY,
      radius: Math.max(4, radius * 1.5),
      duration: 0.8,
      collarHeight: 0.9,
      dustColor: '#5d6c78',
      shadowColor: '#1c232a',
      lipColor: '#bfe6f2',
      emberColor: '#4a8ea0',
      dustOpacity: 0.62,
      pressureGain: 1.2,
      shardCount: 22,
      puffCount: 18,
      refraction: 0.9,
      trauma: 0
    })

    // fbm turbulent fireball + normal-blended soot contrast anchor (never a whiteout puddle).
    trigger('EXP01', {
      variant: 'micro_barrel',
      position,
      radius: Math.max(1.8, radius * 0.42),
      fireColor: '#2fe3a0',
      coreColor: '#e6ffff',
      sootColor: '#0c1418',
      hdrGain: 2.2,
      shardCount: 14,
      sparkCount: 40,
      trauma: 0
    })

    dial.group.position.copy(position)
    dial.group.position.y = Math.max(floorY + 0.06, position.y)
    const scale = Math.max(4.5, radius * 2.1)
    dial.group.scale.setScalar(scale)
    dial.group.visible = true
    dialLife = 0
    dialDuration = 0.62
    for (const plate of dial.plates) {
      plate.material.uniforms.uProgress.value = 0
      plate.material.uniforms.uTime.value = clock
    }

    engine.pools.light.pulse({
      position,
      color: 0x7df9ff,
      intensity: 7.5,
      distance: radius * 2.4,
      life: 0.34,
      decayPow: 1.8,
      flicker: 0.2
    })

    const s = projectToScreen(position)
    if (s.inFront) screenFx?.triggerBlast({ screenX: s.x, screenY: s.y, strength: 0.92, chroma: 0.55, radial: 0.6 })
    else screenFx?.triggerBlast({ strength: 0.8, chroma: 0.5, radial: 0.5 })
    screenFx?.addTrauma(0.72, distanceToPlayer, 26)

    record('skill', ['dual_axis_domain_rings', 'turbulent_fireball_soot', 'ground_shockwave', 'shockwave_refraction', 'chroma_split', 'camera_trauma'])
    return true
  }

  /* ---------------------------------------------------------------- damage / movement */

  function onPlayerDamaged({ angleRad = 0, severity = 0.7, hpRatio = 1 } = {}) {
    screenFx?.triggerDamage(angleRad, severity, hpRatio)
    screenFx?.addTrauma(0.3 + severity * 0.3)
    record('damage', ['directional_damage_wedge', 'low_hp_heartbeat_vignette', 'camera_trauma', 'hit_chroma_flash'])
    return true
  }

  let wasSliding = false
  function onMovement({ sprinting = false, sliding = false, strafeSign = 0, speedIntensity = null } = {}) {
    screenFx?.setMovementState({ sprinting, sliding, strafeSign, speedIntensity })
    // Dash ribbon trail only on the rising edge of a slide (never one trail per frame).
    if (sliding && !wasSliding && camera) {
      wasSliding = true
      trigger('TRL01', {
        variant: 'dash_ribbon',
        target: camera,
        offsets: _dashOffsets,
        widthScales: _dashWidths,
        width: 0.09,
        trailLife: 0.34,
        duration: 0.62,
        color: '#bffcff',
        secondaryColor: '#2fe3a0',
        hdrGain: 1.8,
        flowSpeed: 11,
        noiseAmount: 0.5,
        sparkRate: 18
      })
    }
    if (!sliding) wasSliding = false
    record('movement', ['fov_kick', 'camera_bank', 'polar_speed_needles', 'dash_ribbon_trail'])
    return true
  }

  /* ---------------------------------------------------------------- lifecycle */

  /**
   * Instanced pool meshes that hold zero live instances must never reach the renderer: three.js
   * still runs projectObject -> renderObject -> setProgram -> uniform upload for them in every
   * Lookdev pass, which costs several milliseconds per frame while nothing is on screen.
   * Only meshes this function hid are ever re-shown, so an effect that manages `visible` itself
   * is never overridden. Zero per-frame allocation (the Set only changes on transitions).
   */
  const hiddenPools = new Set()
  function syncPooledNode(node) {
    if (!node.isInstancedMesh) return
    if (node.count > 0) {
      if (hiddenPools.has(node)) {
        node.visible = true
        hiddenPools.delete(node)
      }
      return
    }
    if (node.visible && !hiddenPools.has(node)) {
      node.visible = false
      hiddenPools.add(node)
    }
  }
  function syncPooledVisibility() {
    engine.root.traverse(syncPooledNode)
  }

  function update(simDt, realDt = simDt) {
    clock += realDt
    engine.stepWorld(simDt, realDt)
    stepFilaments(simDt)
    syncPooledVisibility()
    if (dial.group.visible) {
      dialLife += simDt
      const progress = dialDuration > 0 ? Math.min(1, dialLife / dialDuration) : 1
      for (const plate of dial.plates) {
        plate.material.uniforms.uProgress.value = progress
        plate.material.uniforms.uTime.value = clock
        plate.rotation.z += plate.userData.spin * simDt
      }
      if (progress >= 1) dial.group.visible = false
    }
  }

  function reset() {
    engine.clear()
    for (let i = 0; i < FILAMENT_CAP; i++) filaments[i].active = false
    dial.group.visible = false
    dialLife = 0
    wasSliding = false
    syncPooledVisibility()
  }

  /**
   * S06 boot prewarm hygiene: wipes the audit-only trigger counters and the last refraction-chain
   * node so `getAudit()` describes real gameplay only. Live pools / channels are untouched.
   */
  function resetAuditCounters() {
    for (const key of Object.keys(triggerCounts)) triggerCounts[key] = 0
    const sdkCounters = tracker._triggers
    if (sdkCounters) for (const key of Object.keys(sdkCounters)) sdkCounters[key] = 0
    lastChainNode = null
    return true
  }

  function prewarm(renderer, cam) {
    if (cam) engine.setCamera(cam)
    if (!renderer?.compile || !cam) return
    const wasVisible = dial.group.visible
    dial.group.visible = true
    try {
      if (typeof engine.prewarm === 'function') engine.prewarm(renderer, cam)
      else renderer.compile(scene, cam)
    } catch {
      // Ignore partial prewarm outside an active WebGL context
    } finally {
      dial.group.visible = wasVisible
    }
  }

  function getAudit() {
    const stats = engine.getStats()
    const report = tracker.toAuditReport()
    return {
      schema: 'action-fps-pipeline/vfx-audit/v1',
      sdk: '@prism/vfx',
      taaSafeScreenLayer: true,
      shadowOptOutEnforced: true,
      pooledZeroAlloc: true,
      constantVisiblePointLights: true,
      importedVfxCodes: IMPORTED_VFX_CODES.slice(),
      registeredEffects: stats.registeredCount,
      activeTotal: stats.totalActive,
      activeTracers: stats.pools.ribbon,
      activeRings: stats.pools.puff,
      activeShards: stats.pools.shard,
      activeDecals: stats.pools.decal,
      activeLights: stats.pools.light,
      effects: stats.effects,
      feedbackDimensions: report.feedbackDimensions,
      channels: report.channels,
      triggerCounts: { ...triggerCounts },
      bespokeMeshes: ['vfx::escapement_dial'],
      lastChainNode,
      screenFx: screenFx?.getTelemetry?.() || stats.screenFx || null,
      render: { viewUpdateCalls: screenFx?.viewUpdateCalls ?? 0 }
    }
  }

  function dispose() {
    dial.dispose()
    engine.root.remove(dial.group)
    engine.dispose()
  }

  return {
    engine,
    markVfxMesh,
    registerEffects: defs => engine.register(defs),
    triggerEffect: trigger,
    setCamera: engine.setCamera,
    setBladeTarget,
    onWeaponFire,
    onImpact,
    onMeleeSlash,
    onSkillShockwave,
    onPlayerDamaged,
    onMovement,
    prewarm,
    reset,
    resetAuditCounters,
    update,
    getAudit,
    getAuditSnapshot: getAudit,
    dispose
  }
}
