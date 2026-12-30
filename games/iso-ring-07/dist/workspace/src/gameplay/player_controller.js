/**
 * Deterministic Fixed-Timestep First-Person Capsule Controller (S06)
 *
 * Movement set (single-source keys from design/controls_onboarding.json#keybindings):
 *   WASD move · Shift sprint (stamina) · Space jump (coyote + buffer) · C crouch
 *   C while sprinting = slide (the evasive dash of this loadout) · pointer-lock mouse look
 *
 * Collision is delegated to `world` (workspace/src/gameplay/world_collision.js):
 *   world.groundAt(x, z, yFrom, out)      -> out.{y, ny, hit}
 *   world.resolveCircle(pos, radius, height, stepHeight) -> bool (mutates pos.x / pos.z)
 *   world.bounds                          -> [minX, minZ, maxX, maxZ]
 *
 * Zero per-frame heap allocations inside fixedStep(): all scratch vectors are module-level.
 */

import * as THREE from 'three'

const MOVE_KEYS = ['forward', 'back', 'left', 'right']

export function createPlayerController({
  camera,
  domElement,
  world,
  keymap = {},
  spawn = { position: [-1.9, 0, 14], yawDeg: -7.7 },
  tuning = {},
  onEvent = null
} = {}) {
  const T = {
    walkSpeed: 6.2,
    sprintSpeed: 9.0,
    crouchSpeed: 3.6,
    jumpVelocity: 6.6,
    gravity: 18.5,
    stepHeight: 0.45,
    radius: 0.42,
    height: 1.75,
    crouchHeight: 1.15,
    eyeHeight: 1.6,
    crouchEyeHeight: 1.05,
    maxSlopeCos: Math.cos((35 * Math.PI) / 180),
    accelGround: 15,
    accelAir: 4.5,
    slideSpeed: 11.4,
    slideDuration: 0.62,
    slideCooldown: 0.85,
    staminaMax: 4.5,
    staminaRegen: 1.4,
    coyoteSec: 0.12,
    jumpBufferSec: 0.14,
    lookSensitivity: 0.0021,
    pitchLimit: Math.PI * 0.47,
    ...tuning
  }

  const spawnPos = new THREE.Vector3(spawn.position[0], spawn.position[1], spawn.position[2])
  const spawnYaw = Number.isFinite(spawn.yawDeg) ? (spawn.yawDeg * Math.PI) / 180 : 0
  const position = spawnPos.clone()
  const velocity = new THREE.Vector3()
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const moveDir = new THREE.Vector3()
  const groundOut = { y: 0, ny: 1, hit: false }

  let yaw = spawnYaw
  let pitch = 0
  let eyeHeight = T.eyeHeight
  let grounded = true
  let crouching = false
  let sliding = false
  let slideTimer = 0
  let slideCooldown = 0
  let sprinting = false
  let stamina = T.staminaMax
  let coyote = 0
  let jumpBuffer = 0
  let jumpHeld = false
  let crouchPressed = false
  let locked = false
  let active = false
  let sensitivityMult = 1
  let invertY = false
  let stepAccum = 0
  let airTime = 0
  let lastMoveSign = 0

  const keys = new Set()
  const has = (name, code) => {
    const set = keymap[name]
    return set ? set.has(code) : false
  }

  const moveState = {
    position,
    sprinting: false,
    sliding: false,
    crouching: false,
    strafeSign: 0,
    grounded: true,
    speed: 0,
    landed: false,
    jumped: false,
    stamina: T.staminaMax
  }

  function emit(name, payload) {
    if (typeof onEvent === 'function') onEvent(name, payload)
  }

  function onKeyDown(e) {
    if (!active) return
    const code = e.code
    if (has('jump', code)) {
      if (!jumpHeld) jumpBuffer = T.jumpBufferSec
      jumpHeld = true
      e.preventDefault()
    }
    if (has('crouch', code)) crouchPressed = true
    if (MOVE_KEYS.some(k => has(k, code)) || has('sprint', code)) keys.add(code)
  }

  function onKeyUp(e) {
    const code = e.code
    keys.delete(code)
    if (has('jump', code)) jumpHeld = false
  }

  function onMouseMove(e) {
    if (!locked || !active) return
    const sens = T.lookSensitivity * sensitivityMult
    yaw -= e.movementX * sens
    const ySign = invertY ? 1 : -1
    pitch = Math.max(-T.pitchLimit, Math.min(T.pitchLimit, pitch + ySign * e.movementY * sens))
  }

  function onPointerLockChange() {
    locked = typeof document !== 'undefined' && document.pointerLockElement === domElement
  }

  function requestLock() {
    try {
      const p = domElement?.requestPointerLock?.()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch {
      /* pointer lock unavailable (headless) — gameplay still works via QA pose */
    }
  }

  function releaseLock() {
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      try { document.exitPointerLock() } catch { /* already released */ }
    }
  }

  function isDown(name) {
    const set = keymap[name]
    if (!set) return false
    for (const code of set) if (keys.has(code)) return true
    return false
  }

  function startSlide() {
    sliding = true
    slideTimer = T.slideDuration
    slideCooldown = T.slideCooldown
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    const boost = Math.max(Math.hypot(velocity.x, velocity.z), T.slideSpeed * 0.86)
    velocity.x = forward.x * boost
    velocity.z = forward.z * boost
    emit('slide', { position })
  }

  function fixedStep(dt) {
    moveState.landed = false
    moveState.jumped = false
    slideCooldown = Math.max(0, slideCooldown - dt)
    jumpBuffer = Math.max(0, jumpBuffer - dt)
    coyote = Math.max(0, coyote - dt)

    const wantSprint = isDown('sprint')
    const wantForward = isDown('forward')
    const crouchKey = isDown('crouch')

    // --- crouch / slide state -------------------------------------------------
    if (crouchPressed) {
      crouchPressed = false
      if (grounded && sprinting && slideCooldown <= 0 && !sliding) startSlide()
    }
    if (sliding) {
      slideTimer -= dt
      if (slideTimer <= 0 || !grounded) sliding = false
    }
    crouching = sliding || crouchKey
    sprinting = !crouching && wantSprint && wantForward && stamina > 0.05

    // --- horizontal velocity --------------------------------------------------
    if (sliding) {
      const decay = Math.exp(-2.6 * dt)
      velocity.x *= decay
      velocity.z *= decay
    } else {
      forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
      right.set(Math.cos(yaw), 0, -Math.sin(yaw))
      moveDir.set(0, 0, 0)
      if (wantForward) moveDir.add(forward)
      if (isDown('back')) moveDir.sub(forward)
      if (isDown('right')) moveDir.add(right)
      if (isDown('left')) moveDir.sub(right)
      const moving = moveDir.lengthSq() > 0
      if (moving) moveDir.normalize()
      const speed = crouching ? T.crouchSpeed : sprinting ? T.sprintSpeed : T.walkSpeed
      const accel = grounded ? T.accelGround : T.accelAir
      const blend = 1 - Math.exp(-accel * dt)
      const tx = moving ? moveDir.x * speed : 0
      const tz = moving ? moveDir.z * speed : 0
      velocity.x += (tx - velocity.x) * blend
      velocity.z += (tz - velocity.z) * blend
    }

    // --- stamina --------------------------------------------------------------
    if (sprinting) stamina = Math.max(0, stamina - dt)
    else stamina = Math.min(T.staminaMax, stamina + T.staminaRegen * dt)

    // --- jump -----------------------------------------------------------------
    if (jumpBuffer > 0 && (grounded || coyote > 0)) {
      velocity.y = T.jumpVelocity
      grounded = false
      coyote = 0
      jumpBuffer = 0
      sliding = false
      moveState.jumped = true
      emit('jump', { position })
    }

    // --- integrate + collide --------------------------------------------------
    velocity.y -= T.gravity * dt
    if (velocity.y < -40) velocity.y = -40
    position.x += velocity.x * dt
    position.z += velocity.z * dt
    position.y += velocity.y * dt

    world.resolveCircle(position, T.radius, crouching ? T.crouchHeight : T.height, T.stepHeight)

    const probeY = position.y + T.stepHeight + 0.06
    world.groundAt(position.x, position.z, probeY, groundOut)
    const supportY = groundOut.hit ? groundOut.y : world.floorY
    const walkable = !groundOut.hit || groundOut.ny >= T.maxSlopeCos

    if (position.y <= supportY + (grounded ? 0.32 : 0.02) && velocity.y <= 0.1 && walkable) {
      if (!grounded) {
        moveState.landed = true
        emit('land', { position, fallSpeed: -velocity.y })
      }
      position.y = supportY
      velocity.y = 0
      grounded = true
      coyote = T.coyoteSec
      airTime = 0
    } else {
      if (grounded && position.y > supportY + 0.32) coyote = T.coyoteSec
      grounded = false
      airTime += dt
    }

    // --- eye height -----------------------------------------------------------
    const targetEye = crouching ? T.crouchEyeHeight : T.eyeHeight
    eyeHeight += (targetEye - eyeHeight) * (1 - Math.exp(-14 * dt))

    // --- footsteps ------------------------------------------------------------
    const speedH = Math.hypot(velocity.x, velocity.z)
    if (grounded && !sliding && speedH > 1.2) {
      stepAccum += speedH * dt
      const stride = sprinting ? 2.5 : crouching ? 1.5 : 2.1
      if (stepAccum >= stride) {
        stepAccum = 0
        emit('footstep', { position, sprinting, crouching })
      }
    } else if (!grounded) {
      stepAccum = 1.2
    }

    const strafe = (isDown('right') ? 1 : 0) - (isDown('left') ? 1 : 0)
    lastMoveSign = strafe
    moveState.sprinting = sprinting
    moveState.sliding = sliding
    moveState.crouching = crouching
    moveState.strafeSign = strafe
    moveState.grounded = grounded
    moveState.speed = speedH
    moveState.stamina = stamina
    return moveState
  }

  function applyToCamera(cameraOffset = null) {
    const o = cameraOffset
    camera.position.set(
      position.x + (o?.posX || 0),
      position.y + eyeHeight + (o?.posY || 0),
      position.z + (o?.posZ || 0)
    )
    camera.rotation.order = 'YXZ'
    camera.rotation.y = yaw + (o?.yaw || 0)
    camera.rotation.x = pitch + (o?.pitch || 0)
    camera.rotation.z = o?.roll || 0
    camera.updateMatrixWorld(true)
  }

  function setPose(pose = {}) {
    if (Number.isFinite(pose.x)) position.x = pose.x
    if (Number.isFinite(pose.y)) position.y = pose.y
    if (Number.isFinite(pose.z)) position.z = pose.z
    if (Number.isFinite(pose.yaw)) yaw = pose.yaw
    if (Number.isFinite(pose.pitch)) pitch = Math.max(-T.pitchLimit, Math.min(T.pitchLimit, pose.pitch))
    velocity.set(0, 0, 0)
    sliding = false
    grounded = true
    eyeHeight = crouching ? T.crouchEyeHeight : T.eyeHeight
    applyToCamera(null)
  }

  function aimAt(x, y, z) {
    const dx = x - position.x
    const dy = y - (position.y + eyeHeight)
    const dz = z - position.z
    yaw = Math.atan2(-dx, -dz)
    pitch = Math.max(-T.pitchLimit, Math.min(T.pitchLimit, Math.atan2(dy, Math.max(0.05, Math.hypot(dx, dz)))))
    applyToCamera(null)
  }

  function reset(nextSpawn = null) {
    if (nextSpawn && Array.isArray(nextSpawn.position)) spawnPos.set(nextSpawn.position[0], nextSpawn.position[1], nextSpawn.position[2])
    position.copy(spawnPos)
    velocity.set(0, 0, 0)
    yaw = spawnYaw
    pitch = 0
    eyeHeight = T.eyeHeight
    grounded = true
    crouching = false
    sliding = false
    slideTimer = 0
    slideCooldown = 0
    sprinting = false
    stamina = T.staminaMax
    coyote = 0
    jumpBuffer = 0
    crouchPressed = false
    keys.clear()
    applyToCamera(null)
  }

  function setActive(flag) {
    active = Boolean(flag)
    if (!active) {
      keys.clear()
      jumpHeld = false
      crouchPressed = false
      jumpBuffer = 0
    }
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('pointerlockchange', onPointerLockChange)
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('mousemove', onMouseMove)
  document.addEventListener('pointerlockchange', onPointerLockChange)

  applyToCamera(null)

  return {
    position,
    velocity,
    tuning: T,
    getYaw: () => yaw,
    getPitch: () => pitch,
    getEyeHeight: () => eyeHeight,
    isGrounded: () => grounded,
    isSprinting: () => sprinting,
    isSliding: () => sliding,
    isCrouching: () => crouching,
    isLocked: () => locked,
    getStamina: () => stamina,
    getLastStrafe: () => lastMoveSign,
    getState: () => ({
      position: [position.x, position.y, position.z],
      yaw,
      pitch,
      eyeHeight,
      grounded,
      sprinting,
      sliding,
      crouching,
      speed: Math.hypot(velocity.x, velocity.z),
      stamina,
      locked
    }),
    setPose,
    aimAt,
    setActive,
    setSensitivity: mult => { if (Number.isFinite(mult) && mult > 0) sensitivityMult = mult },
    setInvertY: flag => { invertY = Boolean(flag) },
    requestLock,
    releaseLock,
    fixedStep,
    applyToCamera,
    reset,
    dispose
  }
}
