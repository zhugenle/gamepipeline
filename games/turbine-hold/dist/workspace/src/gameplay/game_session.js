/**
 * S08 对局会话：把玩家控制器 / 武器系统 / 敌人 AI / 对局导演 / S06 特效与 viewmodel / S07 音频
 * 粘成完整可玩闭环，并只读地把真实局内数据喂给 S05 冻结 HUD（hud.updateHud(frame)）。
 *
 * 帧序（每帧唯一一次 view.render 由 main.js 负责）：
 *   固定步长玩家模拟 → 相机位姿（含屏幕层抖动 / 后坐 / ADS FOV）→ S06 viewmodel rig 姿态 →
 *   武器开火与命中 → 敌人 AI → 对局导演 → 屏幕层移动状态 → 音频监听 → HUD 帧汇总
 *
 * 暂停 / 胜负 / 回菜单都由 main.js 的 transition() 驱动，这里只暴露 start / stop / setPaused / update。
 */

import * as THREE from 'three'
import { PLAYER_DEFS } from './game_config.js'
import { createPlayerController } from './player_controller.js'
import { createWeaponSystem } from './weapon_system.js'
import { createEnemyManager } from './enemy_ai.js'
import { createMatchDirector } from './match_director.js'

const FIXED_DT = 1 / 60
const MAX_STEPS_PER_FRAME = 5
const SCREEN_FX_BASE_FOV = 78
const GUARD_HALF_ARC = (75 * Math.PI) / 180

export function createGameSession({
  scene,
  camera,
  level,
  hud,
  vfx,
  screenFx,
  harness,
  audio,
  settings = {},
  domElement = null,
  onOutcome = () => {},
  onPauseRequest = () => {},
  onToast = () => {}
}) {
  const targets = []
  if (level && Array.isArray(level.shootableMeshes)) {
    for (let i = 0; i < level.shootableMeshes.length; i++) targets.push(level.shootableMeshes[i])
  }

  let playing = false
  let paused = false
  let hp = PLAYER_DEFS.hp
  let armor = PLAYER_DEFS.armor
  let lastDamageAt = -99
  let timeSec = 0
  let accumulator = 0
  let adsHeld = false
  let pendingSummonArchetype = null

  const _fwd = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)
  const movementSpec = { sprinting: false, sliding: false, strafeSign: 0, speedIntensity: 0, speedColor: undefined }

  const ctx = {
    position: null,
    supportY: 0,
    speed: 0,
    grounded: true,
    adsBlend: 0,
    playerPos: new THREE.Vector3(),
    playerEye: new THREE.Vector3(),
    playerSpeed: 0,
    playerInvulnerable: false,
    playerCrouching: false,
    dt: 0
  }

  const frame = {
    hp: 100,
    maxHp: PLAYER_DEFS.hp,
    armor: PLAYER_DEFS.armor,
    armorMax: PLAYER_DEFS.armor,
    coolant: 0.64,
    temp: 0,
    ammo: 36,
    magSize: 36,
    reserve: 216,
    weaponId: 'weapon_primary',
    weaponName: 'MK-7 BALLAST',
    reloading: false,
    reloadProgress: 0,
    ads: false,
    spread: 0.3,
    hitConfirm: false,
    hitCrit: false,
    heading: 0,
    waveLabel: 'WAVE 01',
    objectiveLabel: 'TURBINE HALL',
    objectiveProgress: 0,
    boss: { visible: false, name: 'BOSS', hp: 0, maxHp: 1, phase: 1, phaseMarks: [0.34, 0.67] },
    killfeed: null,
    skills: null
  }

  function playAudio(key, position) {
    if (!audio || !key) return
    if (position) audio.play(key, { position })
    else audio.play(key)
  }

  /* ── 玩家受击 ── */
  function bearingOf(sourcePos) {
    if (!sourcePos) return 0
    const worldBearing = Math.atan2(sourcePos.x - player.position.x, -(sourcePos.z - player.position.z))
    const yaw = player.getYaw()
    return Math.atan2(Math.sin(worldBearing + yaw), Math.cos(worldBearing + yaw))
  }

  /** S09 官方录屏取证用：无敌模式（玩家与核心均不掉血），仅经 QA 桥显式开启 */
  let godMode = false

  function damagePlayer(amount, sourcePos, opts) {
    if (!playing || hp <= 0) return
    if (godMode) return
    if (player.state.invulnerable) return
    const diff = director.getDifficulty()
    const dmg = amount * diff.damageScale
    const bearing = bearingOf(sourcePos)
    if (weapons.isGuarding() && Math.abs(bearing) < GUARD_HALF_ARC) {
      playAudio('parry')
      if (screenFx) screenFx.triggerHitConfirm({ crit: false })
      return
    }
    let hpDmg = dmg
    if (armor > 0) {
      const absorbed = Math.min(armor, dmg * PLAYER_DEFS.armorAbsorb)
      armor -= absorbed
      hpDmg = dmg - absorbed
    }
    hp = Math.max(0, hp - hpDmg)
    lastDamageAt = timeSec
    director.notifyDamageTaken(dmg)
    vfx.onPlayerDamaged({
      angleRad: bearing,
      severity: Math.max(0.3, Math.min(1, dmg / 28)),
      hpRatio: hp / PLAYER_DEFS.hp
    })
    playAudio('player_damage')
    if (opts && opts.knockback && sourcePos) {
      const dx = player.position.x - sourcePos.x
      const dz = player.position.z - sourcePos.z
      const len = Math.sqrt(dx * dx + dz * dz) || 1
      player.addImpulse((dx / len) * opts.knockback * 3, (dz / len) * opts.knockback * 3)
    }
    if (hp <= 0) director.defeatByPlayer()
  }

  /* ── 子系统 ── */
  const enemies = createEnemyManager({
    scene,
    level,
    vfx,
    screenFx,
    audio,
    camera,
    hooks: {
      onPlayerDamaged: (amount, sourcePos, opts) => damagePlayer(amount, sourcePos, opts),
      onEnemyKilled: unit => director.notifyKill(unit),
      onCoreDamaged: amount => {
        if (!godMode) director.damageCore(amount)
      },
      onBossPhase: (unit, phase) => {
        onToast('DANGER · WARDEN PHASE ' + phase, 'danger', 4200)
        if (phase === 3 && audio && audio.setCombatMusicState) audio.setCombatMusicState('boss_final', { fadeSec: 1.2 })
      },
      onSummon: archetype => {
        pendingSummonArchetype = archetype
        director.queueSummon(archetype)
      }
    }
  })
  enemies.attachTargets(targets)

  const director = createMatchDirector({
    enemyManager: enemies,
    audio,
    hud,
    hooks: {
      onVictory: result => {
        playing = false
        player.setEnabled(false)
        onOutcome(result)
      },
      onDefeat: result => {
        playing = false
        player.setEnabled(false)
        onOutcome(result)
      },
      onResupply: () => {
        weapons.resupply()
        armor = PLAYER_DEFS.armor
        hp = Math.min(PLAYER_DEFS.hp, hp + 25)
      }
    }
  })

  const player = createPlayerController({
    camera,
    domElement,
    level,
    settings,
    onEvent: (type, data) => {
      if (type === 'step') {
        playAudio('footstep_metal')
      } else if (type === 'jump') {
        playAudio('jump')
      } else if (type === 'land') {
        playAudio('land')
        vfx.onMovement({ position: player.position, velocity: player.velocity, floorY: player.position.y })
      } else if (type === 'slide') {
        playAudio('slide')
        vfx.onMovement({ sliding: true, position: player.position, velocity: player.velocity, floorY: player.position.y })
      } else if (type === 'dodge') {
        playAudio('dash')
        vfx.onMovement({ sprinting: true, speedIntensity: 1, position: player.position, velocity: player.velocity, floorY: player.position.y })
      }
    },
    onLockChange: locked => {
      if (!locked && playing && !paused) onPauseRequest()
    }
  })
  ctx.position = player.position

  const weapons = createWeaponSystem({
    camera,
    vfx,
    screenFx,
    audio,
    harness,
    targets,
    enemyManager: enemies,
    hooks: {
      onShot: (def, hit, crit) => director.notifyShot(hit, crit),
      onArmorGain: gain => {
        armor = Math.min(PLAYER_DEFS.armor, armor + gain)
      },
      onOverheat: () => onToast('MK-7 OVERHEAT · VENTING', 'warning', 1800)
    }
  })

  /* ── 输入 ── */
  function onKeyDown(e) {
    if (!playing || paused) return
    const code = e.code || ''
    if (code === 'Digit1') weapons.setWeapon(0)
    else if (code === 'Digit2') weapons.setWeapon(1)
    else if (code === 'Digit3') weapons.setWeapon(2)
    else if (code === 'KeyR') weapons.startReload()
    else if (code === 'KeyQ') weapons.triggerSkill('skill_steam_pulse', ctx)
    else if (code === 'KeyE') weapons.triggerSkill('skill_blast_guard', ctx)
    else if (code === 'KeyF') weapons.triggerSkill('skill_coolant_flush', ctx)
    else if (code === 'KeyP') onPauseRequest()
  }

  function onMouseDown(e) {
    if (!playing || paused) return
    if (!player.isLocked() && domElement && e.target === domElement) {
      player.requestLock()
      return
    }
    if (e.button === 0) weapons.setFireHeld(true)
    else if (e.button === 2) adsHeld = true
  }

  function onMouseUp(e) {
    if (e.button === 0) weapons.setFireHeld(false)
    else if (e.button === 2) adsHeld = false
  }

  function onWheel(e) {
    if (!playing || paused) return
    const idx = weapons.getActiveIndex()
    const next = e.deltaY > 0 ? (idx + 1) % 3 : (idx + 2) % 3
    weapons.setWeapon(next)
  }

  function onContextMenu(e) {
    if (playing) e.preventDefault()
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mouseup', onMouseUp)
  window.addEventListener('wheel', onWheel, { passive: true })
  window.addEventListener('contextmenu', onContextMenu)

  /* ── HUD 帧汇总（只读注入 S05 冻结 HUD） ── */
  function buildFrame() {
    const snap = weapons.getSnapshot()
    const match = director.getFrame()
    frame.hp = Math.round(hp)
    frame.maxHp = PLAYER_DEFS.hp
    frame.armor = Math.round(armor)
    frame.armorMax = PLAYER_DEFS.armor
    frame.coolant = snap.coolant
    frame.temp = snap.heat
    frame.ammo = snap.ammo
    frame.magSize = snap.magSize
    frame.reserve = snap.reserve
    frame.weaponId = snap.weaponId
    frame.weaponName = snap.weaponName
    frame.reloading = snap.reloading
    frame.reloadProgress = snap.reloadProgress
    frame.ads = snap.ads
    frame.spread = snap.spread
    frame.hitConfirm = snap.hitConfirm
    frame.hitCrit = snap.hitCrit
    const deg = ((-player.getYaw() * 180) / Math.PI) % 360
    frame.heading = deg < 0 ? deg + 360 : deg
    frame.waveLabel = match.waveLabel
    frame.objectiveLabel = match.objectiveLabel
    frame.objectiveProgress = match.objectiveProgress
    frame.boss = match.boss
    frame.killfeed = match.killfeed
    frame.skills = snap.skills
    return frame
  }

  /* ── 生命周期 ── */
  function start({ difficulty = 'standard', weaponIndex = 0 } = {}) {
    hp = PLAYER_DEFS.hp
    armor = PLAYER_DEFS.armor
    lastDamageAt = -99
    timeSec = 0
    accumulator = 0
    adsHeld = false
    player.reset()
    player.setEnabled(true)
    weapons.reset()
    if (weaponIndex) weapons.setWeapon(weaponIndex)
    enemies.reset()
    enemies.setActive(true)
    director.start(difficulty)
    if (level && level.actors) level.actors.visible = false
    if (harness) {
      harness.setPlayerMode(true)
      harness.setWeapon(weaponIndex)
      harness.setActive(true)
    }
    playing = true
    paused = false
    player.requestLock()
    buildFrame()
  }

  function stop() {
    playing = false
    paused = false
    adsHeld = false
    player.setEnabled(false)
    weapons.setFireHeld(false)
    enemies.reset()
    enemies.setActive(false)
    director.reset()
    if (harness) harness.setActive(false)
    if (level && level.actors) level.actors.visible = true
    if (vfx && vfx.setGuideLaser) vfx.setGuideLaser({ enabled: false })
    player.releaseLock()
  }

  function setPaused(flag) {
    paused = Boolean(flag)
    player.setEnabled(!paused)
    if (paused) {
      adsHeld = false
      weapons.setFireHeld(false)
      player.releaseLock()
    } else if (playing) {
      player.requestLock()
    }
  }

  function update(rawDt, feedback) {
    if (!playing || paused) return
    const simDt = feedback ? feedback.simDt : rawDt
    timeSec += simDt

    const def = weapons.current().def
    const adsOn = adsHeld && def.kind === 'firearm'
    player.setAds(adsOn, def.adsSec)
    weapons.setAds(adsOn)

    accumulator += simDt
    let steps = 0
    while (accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
      player.fixedStep(FIXED_DT)
      accumulator -= FIXED_DT
      steps += 1
    }
    if (steps === MAX_STEPS_PER_FRAME) accumulator = 0

    const st = player.state
    ctx.supportY = player.position.y
    ctx.speed = st.speed
    ctx.grounded = st.grounded
    ctx.adsBlend = st.adsBlend
    ctx.playerPos.copy(player.position)
    ctx.playerEye.set(player.position.x, player.position.y + player.getEyeHeight(), player.position.z)
    ctx.playerSpeed = st.speed
    ctx.playerInvulnerable = st.invulnerable
    ctx.playerCrouching = st.crouching

    player.applyToCamera(feedback, (Number(settings.fov) || 78) * def.zoom, PLAYER_DEFS.adsFov, SCREEN_FX_BASE_FOV)

    if (harness) {
      harness.update(feedback, simDt, rawDt)
      const rw = harness.weapons ? harness.weapons[weapons.getActiveIndex()] : null
      if (rw && rw.basePos && weapons.getActiveIndex() !== 2) {
        const b = st.adsBlend
        const moving = st.grounded && st.speed > 1
        const bobT = timeSec * (st.sprinting ? 11 : 8)
        const bobAmp = moving ? (st.sprinting ? 0.012 : 0.006) : 0
        rw.holder.position.set(
          rw.basePos.x - 0.14 * b + Math.sin(bobT) * bobAmp,
          rw.basePos.y + 0.05 * b + Math.abs(Math.cos(bobT)) * bobAmp,
          rw.basePos.z + 0.06 * b
        )
      }
    }

    weapons.update(simDt, ctx)
    enemies.update(simDt, ctx)
    director.update(simDt)

    if (timeSec - lastDamageAt > PLAYER_DEFS.armorRegenDelay) {
      armor = Math.min(PLAYER_DEFS.armor, armor + PLAYER_DEFS.armorRegenPerSec * simDt)
    }

    if (screenFx) {
      movementSpec.sprinting = st.sprinting
      movementSpec.sliding = st.sliding
      movementSpec.strafeSign = st.strafeSign
      movementSpec.speedIntensity = Math.min(1, st.speed / 7.4)
      screenFx.setMovementState(movementSpec)
    }

    if (audio && audio.setListener) {
      camera.getWorldDirection(_fwd)
      audio.setListener(camera.position, _fwd, _up)
    }

    buildFrame()
  }

  return {
    frame,
    player,
    weapons,
    enemies,
    director,
    start,
    stop,
    setPaused,
    update,
    isPlaying: () => playing,
    isPaused: () => paused,
    qaFire: () => weapons.qaFire(ctx),
    qaSkill: () => weapons.qaSkill(ctx),
    setGodMode: flag => {
      godMode = Boolean(flag)
      return godMode
    },
    getAudit: () => ({
      playing,
      paused,
      hp: Math.round(hp),
      armor: Math.round(armor),
      phase: director.getPhase(),
      alive: enemies.getAliveCount(),
      core: director.getCoreRatio(),
      stats: director.getStats(),
      weapon: weapons.getSnapshot().weaponId
    }),
    dispose() {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('contextmenu', onContextMenu)
      player.dispose()
      enemies.dispose()
    }
  }
}
