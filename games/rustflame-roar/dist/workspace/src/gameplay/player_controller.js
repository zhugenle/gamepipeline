/**
 * First-Person Capsule Controller (S06 · 锈焰轰鸣)
 *
 * - Deterministic fixed-timestep movement: WASD / Shift 冲刺 / Ctrl·C 滑铲·蹲伏 / 空格 跳跃
 * - Walkable platforms & ramps via downward raycast against `walkMeshes` (step-up ≤ 0.45m)
 * - AABB anti-clipping against static `colliders` + dynamic objective colliders
 * - Vitals: HP + 脱战自动回复护甲 + 受击 0.25s 防秒杀保护 + 滑铲减伤
 * - Footstep / jump / land / slide event hooks for S02B spatial audio
 */

import * as THREE from 'three'
import { PLAYER_CONFIG } from './game_config.js'

const SLIDE_DECAY = 2.2
const SLIDE_DURATION = 0.7
const SLIDE_START_SPEED = 12.5

export function createPlayerController({
  camera,
  domElement,
  bounds = [-34, -34, 34, 34],
  floorY = 0,
  colliders = [],
  walkMeshes = [],
  dynamicColliders = null,
  spawn = [0, 0, 29],
  spawnYaw = 0,
  onFootstep = null,
  onJump = null,
  onLand = null,
  onSlide = null,
  onDamage = null,
  onDeath = null
} = {}) {
  const spawnPos = new THREE.Vector3(spawn[0], spawn[1], spawn[2])
  const position = spawnPos.clone()
  const velocity = new THREE.Vector3()
  const radius = PLAYER_CONFIG.radius
  const standEyeHeight = PLAYER_CONFIG.standEyeHeight
  const crouchEyeHeight = PLAYER_CONFIG.crouchEyeHeight
  const maxStepHeight = PLAYER_CONFIG.stepHeightM
  const jumpVelocity = Math.sqrt(2 * PLAYER_CONFIG.gravity * PLAYER_CONFIG.jumpHeightM)

  let yaw = spawnYaw
  let pitch = 0
  let eyeHeight = standEyeHeight
  let grounded = true
  let sliding = false
  let slideTimer = 0
  let slideCooldown = 0
  let locked = false
  let active = false
  let sensitivityMult = 1.0
  let invertY = false
  let stepDistance = 0
  let crouching = false
  let sprintMult = 1
  let slideMult = 1

  // Vitals
  let hp = PLAYER_CONFIG.health
  const maxHp = PLAYER_CONFIG.health
  let armor = PLAYER_CONFIG.armorMax
  let armorMax = PLAYER_CONFIG.armorMax
  let armorRegenDelay = PLAYER_CONFIG.armorRegenDelaySec
  let sinceHit = 999
  let graceTimer = 0
  let dead = false
  let godMode = false

  const keys = new Set()
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const moveDir = new THREE.Vector3()
  const downRay = new THREE.Raycaster()
  const rayOrigin = new THREE.Vector3()
  const downDir = new THREE.Vector3(0, -1, 0)
  const moveState = { position, sprinting: false, sliding: false, strafeSign: 0, grounded: true, crouching: false }

  function horizontalSpeed() {
    return Math.hypot(velocity.x, velocity.z)
  }

  function startSlide() {
    sliding = true
    slideTimer = SLIDE_DURATION
    slideCooldown = 1.0
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    const boost = SLIDE_START_SPEED * slideMult
    velocity.x = forward.x * boost
    velocity.z = forward.z * boost
    onSlide?.({ position })
  }

  function onKeyDown(e) {
    if (!active || dead) return
    if (e.repeat) return
    keys.add(e.code)
    if (e.code === 'Space' && grounded && !sliding) {
      velocity.y = jumpVelocity
      grounded = false
      onJump?.({ position })
    }
    if ((e.code === 'ControlLeft' || e.code === 'KeyC') && grounded && !sliding && slideCooldown <= 0) {
      if (horizontalSpeed() > 4.2) startSlide()
    }
  }

  function onKeyUp(e) {
    keys.delete(e.code)
  }

  function onMouseMove(e) {
    if (!locked || !active || dead) return
    const sens = 0.0022 * sensitivityMult
    yaw -= e.movementX * sens
    const ySign = invertY ? 1 : -1
    pitch = Math.max(-Math.PI * 0.46, Math.min(Math.PI * 0.46, pitch + ySign * e.movementY * sens))
  }

  function onPointerLockChange() {
    locked = document.pointerLockElement === domElement
  }

  function bindInput() {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('mousemove', onMouseMove)
    document.addEventListener('pointerlockchange', onPointerLockChange)
  }

  function requestLock() {
    try {
      const res = domElement?.requestPointerLock?.()
      if (res && typeof res.catch === 'function') res.catch(() => {})
    } catch {
      // Pointer lock can be rejected while a cinematic is active; the next click retries.
    }
  }

  function sampleSupportHeight() {
    let supportY = floorY
    if (walkMeshes && walkMeshes.length > 0) {
      rayOrigin.set(position.x, position.y + maxStepHeight + 0.15, position.z)
      downRay.set(rayOrigin, downDir)
      downRay.far = maxStepHeight + 1.8
      const hits = downRay.intersectObjects(walkMeshes, true)
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i]
        if (h.point.y <= position.y + maxStepHeight && h.point.y > supportY) supportY = h.point.y
      }
    }
    return supportY
  }

  function resolveAgainst(list) {
    if (!Array.isArray(list)) return
    for (let i = 0; i < list.length; i++) {
      const box = list[i]
      if (!box || box.isEmpty?.()) continue
      if (position.y >= box.max.y - 0.05 || position.y + 1.75 <= box.min.y) continue
      const cx = Math.max(box.min.x, Math.min(position.x, box.max.x))
      const cz = Math.max(box.min.z, Math.min(position.z, box.max.z))
      const dx = position.x - cx
      const dz = position.z - cz
      const distSq = dx * dx + dz * dz
      if (distSq < radius * radius) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq)
          const push = radius - dist
          position.x += (dx / dist) * push
          position.z += (dz / dist) * push
        } else {
          const penL = Math.abs(position.x - box.min.x)
          const penR = Math.abs(box.max.x - position.x)
          const penN = Math.abs(position.z - box.min.z)
          const penF = Math.abs(box.max.z - position.z)
          const m = Math.min(penL, penR, penN, penF)
          if (m === penL) position.x = box.min.x - radius
          else if (m === penR) position.x = box.max.x + radius
          else if (m === penN) position.z = box.min.z - radius
          else position.z = box.max.z + radius
        }
      }
    }
  }

  function resolveCollisions() {
    position.x = Math.max(bounds[0] + radius, Math.min(bounds[2] - radius, position.x))
    position.z = Math.max(bounds[1] + radius, Math.min(bounds[3] - radius, position.z))
    resolveAgainst(colliders)
    const dyn = typeof dynamicColliders === 'function' ? dynamicColliders() : dynamicColliders
    resolveAgainst(dyn)
  }

  function fixedStep(dt) {
    slideCooldown = Math.max(0, slideCooldown - dt)
    graceTimer = Math.max(0, graceTimer - dt)
    sinceHit += dt

    const crouchHeld = keys.has('ControlLeft') || keys.has('KeyC')
    const sprinting = !sliding && !crouchHeld && keys.has('ShiftLeft') && keys.has('KeyW')
    crouching = !sliding && crouchHeld

    if (sliding) {
      slideTimer -= dt
      const damp = Math.exp(-SLIDE_DECAY * dt)
      velocity.x *= damp
      velocity.z *= damp
      if (slideTimer <= 0 || horizontalSpeed() < 2.2) sliding = false
    } else {
      forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
      right.set(Math.cos(yaw), 0, -Math.sin(yaw))
      moveDir.set(0, 0, 0)
      if (keys.has('KeyW')) moveDir.add(forward)
      if (keys.has('KeyS')) moveDir.sub(forward)
      if (keys.has('KeyD')) moveDir.add(right)
      if (keys.has('KeyA')) moveDir.sub(right)
      if (moveDir.lengthSq() > 0) moveDir.normalize()

      const speed = crouching
        ? PLAYER_CONFIG.crouchMps
        : sprinting
          ? PLAYER_CONFIG.sprintMps * sprintMult
          : PLAYER_CONFIG.walkMps
      const accel = grounded ? 14 : 4
      const blend = 1 - Math.exp(-accel * dt)
      velocity.x += (moveDir.x * speed - velocity.x) * blend
      velocity.z += (moveDir.z * speed - velocity.z) * blend
    }

    velocity.y -= PLAYER_CONFIG.gravity * dt
    const prevY = position.y
    position.addScaledVector(velocity, dt)
    resolveCollisions()

    const supportY = sampleSupportHeight()
    const wasGrounded = grounded
    if (position.y <= supportY && velocity.y <= 0.1) {
      position.y = supportY
      if (!wasGrounded && velocity.y < -3.5) onLand?.({ position, speed: -velocity.y })
      velocity.y = 0
      grounded = true
    } else if (position.y > supportY + 0.08) {
      grounded = false
    }

    if (grounded && !sliding) {
      const moved = Math.hypot(position.x - (moveState.position.x || position.x), position.z - (moveState.position.z || position.z))
      stepDistance += Math.min(0.6, Math.abs(horizontalSpeed()) * dt)
      if (stepDistance >= (sprinting ? 2.7 : 2.2)) {
        stepDistance = 0
        onFootstep?.({ position, sprinting, crouching })
      }
      void moved
    }

    const targetEye = crouching || sliding ? crouchEyeHeight : standEyeHeight
    eyeHeight += (targetEye - eyeHeight) * (1 - Math.exp(-15 * dt))

    // Armor regeneration after staying out of combat
    if (!dead && sinceHit >= armorRegenDelay && armor < armorMax) {
      armor = Math.min(armorMax, armor + PLAYER_CONFIG.armorRegenPerSec * dt)
    }

    moveState.sprinting = sprinting
    moveState.sliding = sliding
    moveState.crouching = crouching
    moveState.strafeSign = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
    moveState.grounded = grounded
    void prevY
    return moveState
  }

  function applyToCamera(cameraOffset = null) {
    camera.position.set(
      position.x + (cameraOffset?.posX || 0),
      position.y + eyeHeight + (cameraOffset?.posY || 0),
      position.z + (cameraOffset?.posZ || 0)
    )
    camera.rotation.order = 'YXZ'
    camera.rotation.y = yaw + (cameraOffset?.yaw || 0)
    camera.rotation.x = pitch + (cameraOffset?.pitch || 0)
    camera.rotation.z = cameraOffset?.roll || 0
    if (cameraOffset?.fov && Math.abs(camera.fov - cameraOffset.fov) > 0.05) {
      camera.fov = cameraOffset.fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
  }

  /** Applies incoming damage with grace window, slide mitigation, armor absorption. */
  function applyDamage(amount, { angleRad = 0, source = 'enemy', bypassGrace = false } = {}) {
    if (dead || godMode || amount <= 0) return 0
    if (!bypassGrace && graceTimer > 0) return 0
    let dmg = amount
    if (sliding) dmg *= 1 - PLAYER_CONFIG.slideDamageReduction
    graceTimer = PLAYER_CONFIG.postHitGraceSec
    sinceHit = 0
    const absorbed = Math.min(armor, dmg * 0.7)
    armor = Math.max(0, armor - absorbed)
    const toHp = dmg - absorbed
    hp = Math.max(0, hp - toHp)
    onDamage?.({ amount: dmg, angleRad, source, hp, hpRatio: hp / maxHp, armorRatio: armor / Math.max(1, armorMax) })
    if (hp <= 0) {
      dead = true
      onDeath?.({ source })
    }
    return dmg
  }

  function heal(amount) {
    if (dead) return
    hp = Math.min(maxHp, hp + amount)
  }

  function addArmor(amount) {
    armor = Math.min(armorMax, armor + amount)
  }

  function reset() {
    position.copy(spawnPos)
    velocity.set(0, 0, 0)
    yaw = spawnYaw
    pitch = 0
    eyeHeight = standEyeHeight
    grounded = true
    sliding = false
    slideTimer = 0
    slideCooldown = 0
    stepDistance = 0
    keys.clear()
    hp = maxHp
    armor = armorMax
    sinceHit = 999
    graceTimer = 0
    dead = false
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('pointerlockchange', onPointerLockChange)
  }

  bindInput()

  function setPose({ x, y, z, yaw: nextYaw, pitch: nextPitch } = {}) {
    if (Number.isFinite(x)) position.x = x
    if (Number.isFinite(y)) position.y = y
    if (Number.isFinite(z)) position.z = z
    if (Number.isFinite(nextYaw)) yaw = nextYaw
    if (Number.isFinite(nextPitch)) pitch = Math.max(-Math.PI * 0.46, Math.min(Math.PI * 0.46, nextPitch))
    velocity.set(0, 0, 0)
    grounded = true
    applyToCamera(null)
  }

  function setActive(flag) {
    active = Boolean(flag)
    if (!active) keys.clear()
  }

  return {
    position,
    velocity,
    getYaw: () => yaw,
    getPitch: () => pitch,
    getEyeHeight: () => eyeHeight,
    getForward: out => out.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)),
    isSliding: () => sliding,
    isGrounded: () => grounded,
    isSprinting: () => moveState.sprinting,
    isPointerLocked: () => locked,
    setPose,
    setActive,
    setSensitivity: mult => { if (Number.isFinite(mult) && mult > 0) sensitivityMult = mult },
    setInvertY: flag => { invertY = Boolean(flag) },
    setGodMode: flag => { godMode = Boolean(flag) },
    isGodMode: () => godMode,
    setMoveMultipliers({ sprint = 1, slide = 1 } = {}) {
      sprintMult = sprint
      slideMult = slide
    },
    setArmorContract({ max = PLAYER_CONFIG.armorMax, regenDelay = PLAYER_CONFIG.armorRegenDelaySec } = {}) {
      armorMax = max
      armorRegenDelay = regenDelay
      armor = Math.min(armor, armorMax)
    },
    requestLock,
    fixedStep,
    applyToCamera,
    applyDamage,
    heal,
    addArmor,
    getVitals: () => ({ hp, maxHp, armor, armorMax, dead, armorRatio: armor / Math.max(1, armorMax) }),
    reset,
    dispose
  }
}
