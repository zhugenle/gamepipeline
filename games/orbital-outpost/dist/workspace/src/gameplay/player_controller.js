/**
 * S06 · 第一人称角色控制器
 * ---------------------------------------------------------------------------
 * 固定步长（1/60s）运动学 + 解析碰撞世界推出；冲刺 / 滑铲 / 闪避 / 跳跃 / 蹲伏。
 * 帧序：frameStart(look) → fixedStep × N → applyToCamera(屏幕特效偏移)。
 */

import * as THREE from 'three'
import { PLAYER } from './level_data.js'
import { PASS_NONE } from './collision_world.js'

const JUMP_V = Math.sqrt(2 * PLAYER.gravity * PLAYER.jumpHeight)
const LOOK_SCALE = 0.0021
const PITCH_LIMIT = 1.45

export function createPlayerController({ camera, input, world, onEvent = () => {} }) {
  const pos = new THREE.Vector3(PLAYER.spawn.x, PLAYER.spawn.y, PLAYER.spawn.z)
  const vel = new THREE.Vector3()
  const wish = new THREE.Vector3()
  const dashDir = new THREE.Vector3()
  const moveState = { sliding: false, sprinting: false, strafeSign: 0, speed: 0, grounded: true, dashing: false }

  let yaw = PLAYER.spawn.yaw
  let pitch = PLAYER.spawn.pitch
  let active = false
  let grounded = true
  let crouching = false
  let sprinting = false
  let sliding = false
  let dashing = false
  let slideT = 0
  let slideCd = 0
  let dashT = 0
  let dashCd = 0
  let invuln = 0
  let coyote = 0
  let jumpBuffer = 0
  let shiftHeld = 0
  let lastShiftPress = -10
  let stride = 0
  let eyeY = PLAYER.eye
  let visualY = pos.y
  let frameDt = 1 / 60
  let clock = 0
  let sensitivity = 1
  let invertY = false
  let baseFov = 78
  let adsBlend = 0
  let adsFov = 48
  let lastFov = 0
  let airTime = 0
  let fallSpeed = 0

  function emit(name, data) {
    onEvent(name, data)
  }

  function reset() {
    pos.set(PLAYER.spawn.x, PLAYER.spawn.y, PLAYER.spawn.z)
    vel.set(0, 0, 0)
    yaw = PLAYER.spawn.yaw
    pitch = PLAYER.spawn.pitch
    grounded = true
    crouching = false
    sprinting = false
    sliding = false
    dashing = false
    slideT = 0
    slideCd = 0
    dashT = 0
    dashCd = 0
    invuln = 0
    coyote = 0
    jumpBuffer = 0
    shiftHeld = 0
    stride = 0
    eyeY = PLAYER.eye
    visualY = pos.y
    airTime = 0
    fallSpeed = 0
  }

  function setPose(cfg = {}) {
    if (Number.isFinite(cfg.x)) pos.x = cfg.x
    if (Number.isFinite(cfg.y)) pos.y = cfg.y
    if (Number.isFinite(cfg.z)) pos.z = cfg.z
    if (Number.isFinite(cfg.yaw)) yaw = cfg.yaw
    if (Number.isFinite(cfg.pitch)) pitch = cfg.pitch
    vel.set(0, 0, 0)
    visualY = pos.y
    grounded = true
  }

  function startSlide() {
    if (sliding || dashing || !grounded || slideCd > 0) return false
    sliding = true
    slideT = PLAYER.slideTime
    slideCd = PLAYER.slideCooldown
    crouching = false
    const len = Math.hypot(vel.x, vel.z)
    if (len > 0.5) dashDir.set(vel.x / len, 0, vel.z / len)
    else dashDir.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    emit('slide', { position: pos, direction: dashDir })
    return true
  }

  function startDash() {
    if (dashing || dashCd > 0) return false
    dashing = true
    dashT = PLAYER.dashTime
    dashCd = PLAYER.dashCooldown
    invuln = Math.max(invuln, PLAYER.dashInvuln)
    sliding = false
    slideT = 0
    if (wish.lengthSq() > 0.01) dashDir.copy(wish).normalize()
    else dashDir.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    emit('dash', { position: pos, direction: dashDir })
    return true
  }

  function frameStart(dt) {
    frameDt = dt
    if (!active) return
    const m = input.mouse
    yaw -= m.dx * LOOK_SCALE * sensitivity
    pitch -= m.dy * LOOK_SCALE * sensitivity * (invertY ? -1 : 1)
    if (pitch > PITCH_LIMIT) pitch = PITCH_LIMIT
    else if (pitch < -PITCH_LIMIT) pitch = -PITCH_LIMIT
  }

  function fixedStep(dt) {
    clock += dt
    slideCd = Math.max(0, slideCd - dt)
    dashCd = Math.max(0, dashCd - dt)
    invuln = Math.max(0, invuln - dt)
    jumpBuffer = Math.max(0, jumpBuffer - dt)

    // ---- 输入 → 期望方向
    let fwd = 0
    let side = 0
    if (active) {
      if (input.isDown('KeyW') || input.isDown('ArrowUp')) fwd += 1
      if (input.isDown('KeyS') || input.isDown('ArrowDown')) fwd -= 1
      if (input.isDown('KeyD') || input.isDown('ArrowRight')) side += 1
      if (input.isDown('KeyA') || input.isDown('ArrowLeft')) side -= 1
    }
    const sinY = Math.sin(yaw)
    const cosY = Math.cos(yaw)
    wish.set(-sinY * fwd + cosY * side, 0, -cosY * fwd - sinY * side)
    const wishLen = wish.length()
    if (wishLen > 1e-4) wish.multiplyScalar(1 / wishLen)
    const moving = wishLen > 0.1

    // ---- 动作触发
    if (active) {
      if (input.consume('Space')) jumpBuffer = 0.14
      const shiftPressed = input.consume('ShiftLeft') || input.consume('ShiftRight')
      if (shiftPressed) {
        if (clock - lastShiftPress < 0.3) startDash()
        else if (moving) startSlide()
        lastShiftPress = clock
        shiftHeld = 0
      }
      if (input.consume('KeyX') || input.consumeButton(3) || input.consumeButton(4)) startDash()
      if (input.consume('KeyC') || input.consume('ControlLeft')) {
        if (moving && grounded && Math.hypot(vel.x, vel.z) > 3.5) startSlide()
        else crouching = !crouching
      }
      if (input.isDown('ShiftLeft') || input.isDown('ShiftRight')) shiftHeld += dt
      else shiftHeld = 0
    }

    // ---- 速度目标
    sprinting = active && shiftHeld > 0.2 && fwd > 0 && grounded && !sliding && !dashing && adsBlend < 0.35
    let speed = PLAYER.walk
    if (sliding) speed = PLAYER.slide
    else if (sprinting) speed = PLAYER.sprint
    else if (crouching) speed = PLAYER.crouch
    if (adsBlend > 0.5 && !sliding) speed = Math.min(speed, PLAYER.walk * 0.62)

    if (dashing) {
      dashT -= dt
      vel.x = dashDir.x * PLAYER.dashSpeed
      vel.z = dashDir.z * PLAYER.dashSpeed
      vel.y = 0
      if (dashT <= 0) {
        dashing = false
        vel.x = dashDir.x * PLAYER.walk
        vel.z = dashDir.z * PLAYER.walk
      }
    } else if (sliding) {
      slideT -= dt
      const k = Math.max(0.35, slideT / PLAYER.slideTime)
      vel.x = dashDir.x * speed * (0.55 + 0.45 * k)
      vel.z = dashDir.z * speed * (0.55 + 0.45 * k)
      if (slideT <= 0 || !grounded) {
        sliding = false
        slideT = 0
      }
    } else {
      const accel = grounded ? PLAYER.accelGround : PLAYER.accelAir
      const tx = moving ? wish.x * speed : 0
      const tz = moving ? wish.z * speed : 0
      const dx = tx - vel.x
      const dz = tz - vel.z
      const dl = Math.hypot(dx, dz)
      if (dl > 1e-5) {
        const step = Math.min(dl, accel * dt)
        vel.x += (dx / dl) * step
        vel.z += (dz / dl) * step
      }
    }

    // ---- 跳跃 / 重力
    if (jumpBuffer > 0 && (grounded || coyote > 0) && !dashing) {
      vel.y = JUMP_V
      grounded = false
      coyote = 0
      jumpBuffer = 0
      sliding = false
      slideT = 0
      emit('jump', { position: pos })
    }
    if (!grounded) {
      vel.y -= PLAYER.gravity * dt
      airTime += dt
      fallSpeed = Math.max(fallSpeed, -vel.y)
    } else {
      vel.y = 0
      coyote = 0.12
    }

    // ---- 积分 + 碰撞
    const stepUp = grounded ? PLAYER.stepUp : PLAYER.airStepUp
    const height = sliding || crouching ? 1.1 : PLAYER.height
    pos.x += vel.x * dt
    pos.z += vel.z * dt
    pos.y += vel.y * dt
    world.resolve(pos, PLAYER.radius, pos.y, height, stepUp, PASS_NONE, true)

    const gy = world.groundHeight(pos.x, pos.z, pos.y, stepUp)
    if (pos.y <= gy + 1e-3 && vel.y <= 0) {
      if (!grounded) {
        if (fallSpeed > 4.5) emit('land', { position: pos, speed: fallSpeed })
        airTime = 0
        fallSpeed = 0
      }
      pos.y = gy
      vel.y = 0
      grounded = true
    } else {
      if (grounded) {
        grounded = false
        airTime = 0
        fallSpeed = 0
      }
      coyote = Math.max(0, coyote - dt)
    }

    // ---- 脚步
    if (grounded && !sliding && !dashing) {
      stride += Math.hypot(vel.x, vel.z) * dt
      if (stride >= PLAYER.footstepStride) {
        stride = 0
        emit('footstep', { position: pos, sprinting })
      }
    }

    moveState.sliding = sliding
    moveState.sprinting = sprinting
    moveState.dashing = dashing
    moveState.grounded = grounded
    moveState.speed = Math.hypot(vel.x, vel.z)
    moveState.strafeSign = side
    return moveState
  }

  function applyToCamera(offset) {
    const targetEye = sliding || crouching ? PLAYER.crouchEye : PLAYER.eye
    const k = Math.min(1, frameDt * 14)
    eyeY += (targetEye - eyeY) * k
    visualY += (pos.y - visualY) * Math.min(1, frameDt * 22)
    if (Math.abs(pos.y - visualY) > 2.5) visualY = pos.y

    const ox = offset ? offset.posX : 0
    const oy = offset ? offset.posY : 0
    const oz = offset ? offset.posZ : 0
    camera.position.set(pos.x + ox, visualY + eyeY + oy, pos.z + oz)
    camera.rotation.set(
      pitch + (offset ? offset.pitch : 0),
      yaw + (offset ? offset.yaw : 0),
      offset ? offset.roll : 0,
      'YXZ'
    )

    const fov = baseFov + (adsFov - baseFov) * adsBlend + (offset ? offset.fovDelta : 0)
    if (Math.abs(fov - lastFov) > 0.01) {
      camera.fov = fov
      camera.updateProjectionMatrix()
      lastFov = fov
    }
  }

  reset()

  return {
    position: pos,
    velocity: vel,
    frameStart,
    fixedStep,
    applyToCamera,
    reset,
    setPose,
    setActive(flag) {
      active = Boolean(flag)
      if (!active) {
        vel.set(0, 0, 0)
        sliding = false
        dashing = false
        sprinting = false
        shiftHeld = 0
      }
    },
    isActive: () => active,
    getYaw: () => yaw,
    getPitch: () => pitch,
    getEyeHeight: () => eyeY,
    getEyePosition(out) {
      return out.set(pos.x, visualY + eyeY, pos.z)
    },
    getMovementState: () => moveState,
    isInvulnerable: () => invuln > 0,
    grantInvuln: sec => { invuln = Math.max(invuln, sec) },
    setSensitivity: v => { sensitivity = Math.max(0.1, Number(v) || 1) },
    setInvertY: v => { invertY = Boolean(v) },
    setBaseFov: v => { if (Number.isFinite(v)) baseFov = v },
    getBaseFov: () => baseFov,
    setAds: (blend, fov) => {
      adsBlend = Math.max(0, Math.min(1, blend))
      if (Number.isFinite(fov)) adsFov = fov
    },
    getDashCooldown: () => dashCd,
    getSlideCooldown: () => slideCd,
    dispose() {}
  }
}
