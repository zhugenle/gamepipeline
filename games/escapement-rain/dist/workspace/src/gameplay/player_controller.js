/**
 * S08 · Deterministic Fixed-Timestep First-Person Capsule Controller
 *
 * design/game_spec.json#player.movement:
 *   walk 5.2 m/s · sprint 7.8 m/s · slide 9.5 m/s (0.7 s) · dash 12 m/s (0.25 s, 2.5 s CD)
 *   jump 1.1 m (no fall damage) · mantle <= 1.25 m · capsule r = 0.35 m, h = 1.8 m
 *
 * Collision is fully analytic (collision_world.js): zero mesh raycasts, zero per-frame allocations.
 * The step is driven by main.js at a fixed 1/60 s; the camera pose is applied separately so the
 * authoritative frame order (camera -> viewmodel -> weapons -> vfx) stays intact.
 */

import * as THREE from 'three'

export const PLAYER_RADIUS = 0.35
export const PLAYER_HEIGHT = 1.8

const EYE_STAND = 1.62
const EYE_SLIDE = 0.82
const WALK_SPEED = 5.2
const SPRINT_SPEED = 7.8
const SLIDE_SPEED = 9.5
const SLIDE_DURATION = 0.7
const DASH_SPEED = 12
const DASH_DURATION = 0.25
const DASH_COOLDOWN = 2.5
const GRAVITY = 18.5
const JUMP_HEIGHT = 1.1
const JUMP_VELOCITY = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT)
const STEP_UP = 0.45
const MANTLE_MAX = 1.25
const MANTLE_TIME = 0.3
const LOOK_SENS = 0.0022
const KEY_LOOK_RATE = 1.9
const PITCH_LIMIT = Math.PI * 0.47
const GROUND_ACCEL = 14
const AIR_ACCEL = 3.5

export function createPlayerController({
  camera,
  domElement = null,
  collision,
  spawn = [0, 0, 24.5],
  spawnYaw = 0,
  sensitivity = 1,
  onLockChange = null
}) {
  const position = new THREE.Vector3(spawn[0], spawn[1], spawn[2])
  const velocity = new THREE.Vector3()
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const moveDir = new THREE.Vector3()
  const slideDir = new THREE.Vector3()
  const dashDir = new THREE.Vector3()
  const prevPos = new THREE.Vector3()
  const mantleFrom = new THREE.Vector3()
  const mantleTo = new THREE.Vector3()

  let yaw = spawnYaw
  let pitch = 0
  let eyeHeight = EYE_STAND
  let stepOffset = 0
  let grounded = true
  let sliding = false
  let slideTimer = 0
  let dashing = false
  let dashTimer = 0
  let dashCooldown = 0
  let inputEnabled = true
  let locked = false
  let lookSensitivity = sensitivity
  let jumpRequested = false
  let slideRequested = false
  let dashRequested = false
  const mantle = { active: false, t: 0 }

  const keys = new Set()

  const moveState = {
    position,
    velocity,
    sprinting: false,
    sliding: false,
    dashing: false,
    mantling: false,
    strafeSign: 0,
    grounded: true,
    speed: 0,
    jumped: false,
    landed: false,
    slideStarted: false,
    dashStarted: false,
    mantleStarted: false
  }

  /* ------------------------------------------------------------------ input */

  function onKeyDown(e) {
    if (!inputEnabled) return
    keys.add(e.code)
    if (e.repeat) return
    if (e.code === 'Space') jumpRequested = true
    else if (e.code === 'KeyC' || e.code === 'ControlLeft' || e.code === 'ControlRight') slideRequested = true
    else if (e.code === 'KeyQ') dashRequested = true
  }

  function onKeyUp(e) {
    keys.delete(e.code)
  }

  function onMouseMove(e) {
    if (!inputEnabled || !locked) return
    const sens = LOOK_SENS * lookSensitivity
    yaw -= e.movementX * sens
    pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch - e.movementY * sens))
  }

  function onPointerLockChange() {
    const wasLocked = locked
    locked = typeof document !== 'undefined' && document.pointerLockElement === domElement
    if (wasLocked !== locked) onLockChange?.(locked)
  }

  function onBlur() {
    keys.clear()
  }

  function bindInput() {
    if (typeof window === 'undefined') return
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('blur', onBlur)
    document.addEventListener('pointerlockchange', onPointerLockChange)
  }

  function requestLock() {
    if (!domElement || typeof domElement.requestPointerLock !== 'function') return false
    try {
      const result = domElement.requestPointerLock()
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      // Pointer lock is optional: the keyboard look fallback keeps the game playable.
    }
    return true
  }

  function releaseLock() {
    if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock?.()
  }

  /* ------------------------------------------------------------------ mantle */

  function probeLedge(dirX, dirZ) {
    const px = position.x + dirX * (PLAYER_RADIUS + 0.32)
    const pz = position.z + dirZ * (PLAYER_RADIUS + 0.32)
    const top = collision.ledgeHeight(px, pz, position.y, STEP_UP + 0.02, MANTLE_MAX, 0.22)
    if (!Number.isFinite(top)) return false
    if (collision.ceilingHeight(px, pz, top, PLAYER_RADIUS) < top + PLAYER_HEIGHT) return false
    mantleFrom.copy(position)
    mantleTo.set(px, top, pz)
    mantle.active = true
    mantle.t = 0
    sliding = false
    slideTimer = 0
    velocity.set(0, 0, 0)
    moveState.mantleStarted = true
    return true
  }

  function stepMantle(dt) {
    mantle.t = Math.min(1, mantle.t + dt / MANTLE_TIME)
    const k = mantle.t * mantle.t * (3 - 2 * mantle.t)
    const lift = Math.sin(k * Math.PI * 0.5)
    position.x = mantleFrom.x + (mantleTo.x - mantleFrom.x) * k
    position.z = mantleFrom.z + (mantleTo.z - mantleFrom.z) * k
    position.y = mantleFrom.y + (mantleTo.y - mantleFrom.y) * lift
    if (mantle.t >= 1) {
      mantle.active = false
      position.copy(mantleTo)
      grounded = true
      velocity.set(0, 0, 0)
    }
    moveState.grounded = grounded
    moveState.speed = 0
    moveState.sprinting = false
    moveState.sliding = false
    moveState.dashing = false
    moveState.mantling = mantle.active
  }

  /* ------------------------------------------------------------------ fixed step */

  function fixedStep(dt) {
    const st = moveState
    st.jumped = false
    st.landed = false
    st.slideStarted = false
    st.dashStarted = false
    st.mantleStarted = false

    dashCooldown = Math.max(0, dashCooldown - dt)

    if (inputEnabled) {
      // Keyboard look fallback (arrow keys) for pointer-lock-less sessions.
      const lookX = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0)
      const lookY = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)
      if (lookX !== 0) yaw -= lookX * KEY_LOOK_RATE * dt
      if (lookY !== 0) pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch + lookY * KEY_LOOK_RATE * 0.7 * dt))
    }

    if (mantle.active) {
      jumpRequested = false
      slideRequested = false
      dashRequested = false
      stepMantle(dt)
      return st
    }

    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    right.set(Math.cos(yaw), 0, -Math.sin(yaw))
    const fwd = inputEnabled ? (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) : 0
    const str = inputEnabled ? (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) : 0
    moveDir.set(0, 0, 0).addScaledVector(forward, fwd).addScaledVector(right, str)
    const hasInput = moveDir.lengthSq() > 0
    if (hasInput) moveDir.normalize()

    const horizSpeed = Math.hypot(velocity.x, velocity.z)

    // ---- dash (Q) ----
    if (dashRequested) {
      dashRequested = false
      if (dashCooldown <= 0 && !dashing) {
        dashing = true
        dashTimer = DASH_DURATION
        dashCooldown = DASH_COOLDOWN
        if (hasInput) dashDir.copy(moveDir)
        else dashDir.copy(forward)
        sliding = false
        slideTimer = 0
        st.dashStarted = true
      }
    }

    // ---- slide (C / Ctrl) ----
    if (slideRequested) {
      slideRequested = false
      if (grounded && !sliding && (horizSpeed > 2.2 || hasInput)) {
        sliding = true
        slideTimer = SLIDE_DURATION
        if (hasInput) slideDir.copy(moveDir)
        else if (horizSpeed > 0.5) slideDir.set(velocity.x, 0, velocity.z).normalize()
        else slideDir.copy(forward)
        st.slideStarted = true
      }
    }

    // ---- jump / mantle (Space) ----
    if (jumpRequested) {
      jumpRequested = false
      if (grounded) {
        const dirX = hasInput ? moveDir.x : forward.x
        const dirZ = hasInput ? moveDir.z : forward.z
        if (!probeLedge(dirX, dirZ)) {
          velocity.y = JUMP_VELOCITY
          grounded = false
          sliding = false
          slideTimer = 0
          st.jumped = true
        } else {
          stepMantle(0)
          return st
        }
      }
    }

    // ---- horizontal velocity ----
    if (dashing) {
      dashTimer -= dt
      velocity.x = dashDir.x * DASH_SPEED
      velocity.z = dashDir.z * DASH_SPEED
      if (dashTimer <= 0) dashing = false
    } else if (sliding) {
      slideTimer -= dt
      const k = Math.max(0, slideTimer / SLIDE_DURATION)
      const speed = SLIDE_SPEED * (0.84 + 0.16 * k)
      velocity.x = slideDir.x * speed
      velocity.z = slideDir.z * speed
      if (slideTimer <= 0 || !grounded) {
        sliding = false
        slideTimer = 0
      }
    } else {
      const sprinting = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && fwd > 0 && grounded
      const speed = sprinting ? SPRINT_SPEED : WALK_SPEED
      const accel = grounded ? GROUND_ACCEL : AIR_ACCEL
      const blend = 1 - Math.exp(-accel * dt)
      const targetX = hasInput ? moveDir.x * speed : 0
      const targetZ = hasInput ? moveDir.z * speed : 0
      velocity.x += (targetX - velocity.x) * blend
      velocity.z += (targetZ - velocity.z) * blend
      st.sprinting = sprinting && hasInput
    }
    if (!sliding && !dashing) st.sprinting = st.sprinting && hasInput

    // ---- integrate + collide ----
    velocity.y = Math.max(-40, velocity.y - GRAVITY * dt)
    prevPos.copy(position)
    position.addScaledVector(velocity, dt)
    collision.resolveCapsule(position, PLAYER_RADIUS, PLAYER_HEIGHT, grounded ? STEP_UP : 0.06)
    collision.clampToArena(position, PLAYER_RADIUS)

    const ceiling = collision.ceilingHeight(position.x, position.z, position.y, PLAYER_RADIUS)
    if (position.y + PLAYER_HEIGHT > ceiling) {
      position.y = Math.max(0, ceiling - PLAYER_HEIGHT)
      if (velocity.y > 0) velocity.y = 0
    }

    const support = collision.supportHeight(position.x, position.z, position.y, grounded ? STEP_UP : 0.06, PLAYER_RADIUS)
    if (velocity.y <= 0.001 && (position.y <= support || (grounded && position.y - support <= STEP_UP))) {
      const rise = support - position.y
      if (rise > 0.04) stepOffset -= rise
      if (!grounded) st.landed = true
      position.y = support
      velocity.y = 0
      grounded = true
    } else if (position.y > support + 0.02) {
      grounded = false
    }

    // ---- blocked-by-ledge auto mantle ----
    const moved = Math.hypot(position.x - prevPos.x, position.z - prevPos.z)
    const wanted = Math.hypot(velocity.x, velocity.z) * dt
    if (grounded && !sliding && !dashing && hasInput && fwd > 0 && wanted > 0.02 && moved < wanted * 0.45) {
      if (probeLedge(moveDir.x, moveDir.z)) {
        stepMantle(0)
        return st
      }
    }

    // ---- eye height + state ----
    const targetEye = sliding ? EYE_SLIDE : EYE_STAND
    eyeHeight += (targetEye - eyeHeight) * (1 - Math.exp(-14 * dt))
    stepOffset *= Math.exp(-16 * dt)
    if (Math.abs(stepOffset) < 0.002) stepOffset = 0

    st.speed = dt > 0 ? moved / dt : 0
    st.strafeSign = str
    st.grounded = grounded
    st.sliding = sliding
    st.dashing = dashing
    st.mantling = false
    return st
  }

  /* ------------------------------------------------------------------ camera */

  function applyToCamera(cameraOffset = null) {
    camera.position.set(position.x, position.y + eyeHeight + stepOffset, position.z)
    camera.rotation.order = 'YXZ'
    camera.rotation.y = yaw + (cameraOffset?.yaw || 0)
    camera.rotation.x = pitch + (cameraOffset?.pitch || 0)
    camera.rotation.z = cameraOffset?.roll || 0
    const fov = cameraOffset?.fov
    if (fov && Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
  }

  function reset() {
    position.set(spawn[0], spawn[1], spawn[2])
    velocity.set(0, 0, 0)
    yaw = spawnYaw
    pitch = 0
    eyeHeight = EYE_STAND
    stepOffset = 0
    grounded = true
    sliding = false
    slideTimer = 0
    dashing = false
    dashTimer = 0
    dashCooldown = 0
    mantle.active = false
    jumpRequested = false
    slideRequested = false
    dashRequested = false
    keys.clear()
    moveState.sprinting = false
    moveState.sliding = false
    moveState.dashing = false
    moveState.mantling = false
    moveState.speed = 0
    moveState.grounded = true
  }

  function dispose() {
    if (typeof window === 'undefined') return
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('mousemove', onMouseMove)
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('pointerlockchange', onPointerLockChange)
  }

  bindInput()

  return {
    position,
    velocity,
    radius: PLAYER_RADIUS,
    height: PLAYER_HEIGHT,
    eyeHeight: () => eyeHeight,
    getYaw: () => yaw,
    getPitch: () => pitch,
    isGrounded: () => grounded,
    isLocked: () => locked,
    isSliding: () => sliding,
    isDashing: () => dashing,
    getDashCooldown: () => dashCooldown,
    dashCooldownTotal: DASH_COOLDOWN,
    setSensitivity: value => {
      lookSensitivity = Math.max(0.05, Number(value) || 1)
    },
    setInputEnabled(flag) {
      inputEnabled = Boolean(flag)
      if (!inputEnabled) {
        keys.clear()
        jumpRequested = false
        slideRequested = false
        dashRequested = false
      }
    },
    setLook(yawRad, pitchRad = 0) {
      yaw = yawRad
      pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitchRad))
    },
    teleport(x, y, z) {
      position.set(x, y, z)
      velocity.set(0, 0, 0)
      grounded = true
      mantle.active = false
    },
    requestLock,
    releaseLock,
    /** S08: lets main.js forward a rebound dash key (the built-in KeyQ listener stays active). */
    requestDash() {
      if (inputEnabled) dashRequested = true
    },
    fixedStep,
    applyToCamera,
    reset,
    dispose
  }
}
