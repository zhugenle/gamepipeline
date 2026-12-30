/**
 * ISO-RING 07 // S06 Main Program Convergence Entrypoint
 *
 * Mounts the frozen S04 scene + Knowledge render stack, S02B audio, the frozen S05A UI and the
 * S05B VFX into one playable loop, and drives every gameplay module under src/gameplay/.
 *
 * Frame order (single authoritative draw per frame):
 *   screenFx.step -> player.fixedStep -> player.applyToCamera -> weapons -> enemies -> sentries
 *   -> director -> vfx.update -> view.render(t) -> budget.record -> screenFx.renderOverlay
 *
 * - Zero renderer.render(...) bypasses, zero per-frame view.update(preset) calls.
 * - window.__FPS_QA__ is registered synchronously before async boot so QA / showcase never races.
 * - S05A UI files stay frozen: this module only injects live data (hud.updateHud) and callbacks.
 */

import * as THREE from 'three'
import * as renderSetup from './render/lookdev_setup.js'
import { buildLevelScene } from './scene/level_scene.js'
import { createAssetLoader } from './scene/asset_loader.js'
import { createHudController } from './ui/hud_controller.js'
import { createVfxSystem } from './vfx/vfx_system.js'
import { createScreenFx } from './vfx/screen_fx.js'
import { createAudioEngine } from './audio/audio_engine.js'
import { createWorldCollision } from './gameplay/world_collision.js'
import { createPlayerController } from './gameplay/player_controller.js'
import { buildKeymap, keymapHas } from './gameplay/input_map.js'
import { createWeaponSystem, WEAPON_SPECS } from './gameplay/weapon_system.js'
import { createEnemyManager, ARCHETYPES } from './gameplay/enemy_ai.js'
import { createSentrySystem } from './gameplay/sentry_system.js'
import { createDirector } from './gameplay/director.js'
import { loadProjectDesignBundle } from './gameplay/design_loader.js'

const FIXED_DT = 1 / 60
const BASE_FOV = 78
const HERO_ASSETS = {
  arms: 'assets/models/hero/player_arms.glb',
  rifle: 'assets/models/hero/wpn_pulse_rifle.glb',
  scatter: 'assets/models/hero/wpn_thermal_scatter.glb',
  sentry: 'assets/models/hero/gadget_sentry_turret.glb'
}
const ENEMY_ASSETS = {
  larva: 'assets/models/hero/enemy_parasite_larva.glb',
  stalker: 'assets/models/hero/enemy_acid_stalker.glb',
  breaker: 'assets/models/hero/enemy_shell_breaker.glb',
  matriarch: 'assets/models/hero/boss_matriarch.glb'
}
const CORE_INSTANCE_INDEX = { east: 0, west: 1, north: 2 }
const CORE_GROUPS = ['arena_nest_cores', 'arena_nest_pulses']

const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _fwd = new THREE.Vector3()
const _up = new THREE.Vector3(0, 1, 0)
const _settle = { x: 0, y: 0, z: 0 }
const _rayOut = { hit: false, distance: 0, nx: 0, ny: 1, nz: 0, px: 0, py: 0, pz: 0, surface: 'metal' }

async function fetchProjectJson(rel) {
  const base = ((typeof window !== 'undefined' && window.__FPS_ASSET_BASE__) || '..').replace(/\/+$/, '')
  const urls = [base + '/' + rel, './' + rel, '../' + rel]
  for (let i = 0; i < urls.length; i++) {
    try {
      const res = await fetch(urls[i], { cache: 'no-cache' })
      if (!res.ok) continue
      return await res.json()
    } catch (err) {
      // try the next relative candidate (workspace/ and standalone dist/ layouts)
    }
  }
  return null
}

export async function bootFpsGame({
  stageCanvas = document.getElementById('stage'),
  screenFxCanvas = document.getElementById('combat-screen-fx'),
  uiRoot = document.getElementById('ui-root'),
  presetFile = null,
  budgetTier = 'base'
} = {}) {
  let screenState = 'loading'
  let booted = false
  let bootError = null
  let matchStarted = false
  let showcaseAssist = false
  let qaDamageMult = 1
  let mouseDownPrimary = false
  let selectedDifficulty = 'standard'
  let selectedWeaponIdx = 0
  let prologueEnabled = true
  let baseFov = BASE_FOV
  let rafId = 0
  let lastMs = 0
  let accumulator = 0
  let hudTick = 0
  let slowTick = 0
  let escapeHold = 0
  let onboardingSeen = false
  let onboardingSince = 0
  let hadLock = false
  let cinematicSince = 0
  let cinematicWasActive = false
  let skipHintActive = false
  /** A keydown that itself started the cinematic (e.g. [ENTER] on DEPLOY) must not skip it. */
  const SKIP_GUARD_MS = 350
  let view = null
  let renderer = null
  let camera = null
  let budget = null
  let vfx = null
  let screenFx = null
  let audio = null
  let level = null
  let world = null
  let player = null
  let enemies = null
  let sentries = null
  let weapons = null
  let director = null
  let hud = null
  let design = null
  let layout = null
  let keymap = null
  const pendingSummons = []
  const coreVisual = {}
  const moveCtx = { speed: 0, sprinting: false, grounded: true, strafeSign: 0, sliding: false }

  // ------------------------------------------------------------------ helpers
  function bootProgress(pct, text) {
    if (hud && typeof hud.setBootProgress === 'function') {
      hud.setBootProgress(pct, text)
      return
    }
    const anim = typeof window !== 'undefined' ? window.__FPS_BOOT_ANIM__ : null
    if (!anim) return
    if (typeof anim.stop === 'function') anim.stop()
    if (typeof anim.set === 'function') anim.set(pct, text)
  }

  function groundAt(x, z) {
    if (world && typeof world.groundHeight === 'function') return world.groundHeight(x, z)
    if (level && typeof level.groundHeight === 'function') return level.groundHeight(x, z)
    return 0
  }

  /** The built arena is a sealed ring: level_layout declares the bulkhead inner radius while its
   *  `bounds` box is only the outer AABB. QA / showcase teleports + spawns must never land outside
   *  that ring (outside = behind the bulkhead = black void), so clamp them back into the interior. */
  function arenaRadius() {
    const mod = layout && layout.architecture_module ? layout.architecture_module : null
    const r = mod ? Number(mod.bulkhead_inner_radius_m) : NaN
    if (Number.isFinite(r) && r > 1) return r
    const b = layout && Array.isArray(layout.bounds) ? layout.bounds : null
    if (b && b.length >= 4) {
      const half = Math.min(Math.abs(Number(b[2]) - Number(b[0])), Math.abs(Number(b[3]) - Number(b[1]))) * 0.5
      if (Number.isFinite(half) && half > 1) return half
    }
    return 0
  }

  function clampToArena(x, z, margin) {
    const lim = arenaRadius()
    if (!(lim > 1)) return { x, z }
    const maxR = lim - (Number.isFinite(margin) ? margin : 1.6)
    const r = Math.hypot(x, z)
    if (!(r > maxR)) return { x, z }
    const k = maxR / r
    return { x: x * k, z: z * k }
  }

  /** S04 dressing ships its own camera child named fp_viewmodel; rename + hide it so the gameplay
   *  viewmodel (also named fp_viewmodel) is the single owner claimed by menu_stage / VFX. */
  function adoptStageViewmodel() {
    if (!camera) return
    for (let i = 0; i < camera.children.length; i++) {
      const child = camera.children[i]
      if (child.name === 'fp_viewmodel') {
        child.name = 'stage_fp_viewmodel'
        child.visible = false
      }
    }
  }

  function setCoreInstanceVisible(coreId, visible) {
    const idx = CORE_INSTANCE_INDEX[coreId]
    if (idx === undefined || !level || !level.scene) return
    for (let g = 0; g < CORE_GROUPS.length; g++) {
      const group = level.scene.getObjectByName(CORE_GROUPS[g])
      if (!group) continue
      group.traverse(node => {
        if (!node.isInstancedMesh || !node.instanceMatrix) return
        if (!node.userData.coreBase) node.userData.coreBase = Array.from(node.instanceMatrix.array)
        const base = node.userData.coreBase
        const arr = node.instanceMatrix.array
        const off = idx * 16
        if (off + 16 > arr.length) return
        for (let k = 0; k < 16; k++) arr[off + k] = visible ? base[off + k] : 0
        node.instanceMatrix.needsUpdate = true
      })
    }
  }

  function syncCoreVisuals() {
    if (!director || !level) return
    for (let i = 0; i < director.cores.length; i++) {
      const core = director.cores[i]
      const want = Boolean(core.destroyed)
      if (coreVisual[core.id] === want) continue
      coreVisual[core.id] = want
      setCoreInstanceVisible(core.id, !want)
    }
  }

  function resolveArchetype(raw) {
    const s = String(raw || '').toLowerCase().trim()
    if (!s) return 'larva'
    if (ARCHETYPES[s]) return s
    const keys = Object.keys(ARCHETYPES)
    for (let i = 0; i < keys.length; i++) {
      const arch = ARCHETYPES[keys[i]]
      if (s === arch.id || s.indexOf(arch.id) >= 0 || arch.id.indexOf(s) >= 0) return keys[i]
      if (s.indexOf(keys[i]) >= 0) return keys[i]
    }
    if (s.indexOf('boss') >= 0 || s.indexOf('matriarch') >= 0) return 'matriarch'
    if (s.indexOf('stalker') >= 0 || s.indexOf('acid') >= 0) return 'stalker'
    if (s.indexOf('breaker') >= 0 || s.indexOf('shell') >= 0) return 'breaker'
    return 'larva'
  }

  // ------------------------------------------------------------------ gameplay wiring
  function getEnemyTargets() {
    const list = enemies ? enemies.getRaycastTargets() : []
    if (director) {
      const cores = director.getTargetHitboxes()
      for (let i = 0; i < cores.length; i++) list.push(cores[i])
    }
    return list
  }

  function splashMolten(hit, damage) {
    const r2 = hit.moltenRadius * hit.moltenRadius
    const list = enemies.enemies
    for (let i = 0; i < list.length; i++) {
      const unit = list[i]
      if (!unit || unit.state === 'dead' || unit.state === 'dying') continue
      if (unit.id === hit.enemyId) continue
      const dx = unit.position.x - hit.point.x
      const dz = unit.position.z - hit.point.z
      if (dx * dx + dz * dz > r2) continue
      enemies.applyDamage(unit.id, damage * 0.45, {
        weaponId: hit.weaponId,
        burnDps: hit.burnDps,
        burnSec: hit.burnSec,
        point: hit.point,
        direction: hit.direction
      })
    }
  }

  function onEnemyHit(hit) {
    const damage = hit.damage * qaDamageMult
    const coreId = hit.object && hit.object.userData ? hit.object.userData.nestCore : null
    if (coreId) {
      if (director) director.damageCore(coreId, damage, hit.weaponId, Boolean(hit.molten))
      if (screenFx) screenFx.triggerHitConfirm({ crit: false })
      return { crit: false, killed: false }
    }
    if (!hit.enemyId || !enemies) return { crit: Boolean(hit.crit), killed: false }
    const res = enemies.applyDamage(hit.enemyId, damage, {
      crit: hit.crit,
      partName: hit.partName,
      point: hit.point,
      direction: hit.direction,
      weaponId: hit.weaponId,
      stagger: hit.stagger,
      burnDps: hit.burnDps,
      burnSec: hit.burnSec
    })
    if (!res) return { crit: Boolean(hit.crit), killed: false }
    if (hit.molten && hit.moltenRadius > 0) splashMolten(hit, damage)
    if (screenFx) {
      screenFx.triggerHitConfirm({ crit: Boolean(res.crit) })
      if (res.killed) screenFx.triggerHitstop(0.045)
    }
    return { crit: Boolean(res.crit), killed: Boolean(res.killed) }
  }

  function onTracker(payload) {
    if (director) director.state.revealTimer = payload.revealSec || 5
    if (screenFx) screenFx.triggerTrackerPing(0.8, 0.6)
    const radius = payload.radius || 22
    const r2 = radius * radius
    const list = enemies ? enemies.enemies : []
    for (let i = 0; i < list.length; i++) {
      const unit = list[i]
      if (!unit || unit.state === 'dead' || unit.state === 'dying') continue
      const dx = unit.position.x - player.position.x
      const dz = unit.position.z - player.position.z
      if (dx * dx + dz * dz > r2) continue
      if (unit.archKey === 'larva' && payload.larvaStagger) {
        enemies.applyDamage(unit.id, 0, { stagger: payload.larvaStagger, weaponId: 'tracker' })
      }
    }
    if (director) director.notifyAction('tracker')
  }

  function deploySentryAhead(range) {
    camera.getWorldPosition(_v1)
    camera.getWorldDirection(_v2)
    const hit = world.raycast(_v1, _v2, range, _rayOut)
    let px
    let py
    let pz
    if (hit && _rayOut.ny >= 0.6) {
      px = _rayOut.px
      py = _rayOut.py
      pz = _rayOut.pz
    } else {
      const d = hit ? Math.max(2.5, _rayOut.distance - 0.6) : Math.min(range, 4.5)
      px = _v1.x + _v2.x * d
      pz = _v1.z + _v2.z * d
      py = groundAt(px, pz)
    }
    return Boolean(sentries.deploy({ x: px, y: py, z: pz, yaw: player.getYaw() }))
  }

  function onSentryQuick(payload) {
    if (!sentries || !player) return false
    const maxCount = payload.maxCount || 2
    if (sentries.getActiveCount() >= maxCount) {
      const refund = sentries.recallNearest(player.position.x, player.position.z)
      if (refund && hud) hud.pushToast({ message: '哨戒已回收 · 备弹返还', tone: 'info', durationMs: 2200 })
      if (refund && weapons) weapons.setModifiers({ reserveMult: 1.15 })
      if (director) director.notifyAction('sentry')
      return true
    }
    const ok = deploySentryAhead(payload.range || 12)
    if (ok && director) director.notifyAction('sentry')
    return ok
  }

  function onDeploySentry(payload) {
    if (!sentries) return false
    const ok = Boolean(sentries.deploy({ x: payload.x, y: payload.y, z: payload.z, yaw: payload.yaw || 0 }))
    if (ok && director) director.notifyAction('sentry')
    return ok
  }

  function onBash(payload) {
    if (!enemies) return 0
    const range = payload.range || 2.4
    const halfArc = ((payload.arcDeg || 70) * Math.PI) / 360
    const list = enemies.enemies
    let hits = 0
    for (let i = 0; i < list.length; i++) {
      const unit = list[i]
      if (!unit || unit.state === 'dead' || unit.state === 'dying') continue
      const dx = unit.position.x - payload.origin.x
      const dz = unit.position.z - payload.origin.z
      const dist = Math.hypot(dx, dz)
      if (dist > range + unit.radius) continue
      if (dist > 0.2) {
        const ang = Math.atan2(-dx, -dz)
        const rel = Math.atan2(Math.sin(ang - payload.yaw), Math.cos(ang - payload.yaw))
        if (Math.abs(rel) > halfArc) continue
      }
      enemies.applyDamage(unit.id, payload.damage * qaDamageMult, {
        weaponId: 'bash',
        stagger: 0.6,
        point: unit.position,
        direction: payload.direction
      })
      hits++
    }
    if (hits > 0 && screenFx) {
      screenFx.addTrauma(0.25)
      screenFx.triggerHitstop(0.05)
    }
    return hits
  }

  function onPlayerDamaged(payload) {
    if (!director) return
    if (screenState !== 'playing' || director.isCinematic()) return
    director.damagePlayer({ damage: payload.damage, angleRad: payload.angleRad, kind: payload.kind })
    const severity = Math.min(1, (payload.damage || 0) / 30)
    if (hud) hud.pushDamageHit({ angleDeg: (payload.angleRad * 180) / Math.PI, intensity: severity, kind: payload.kind })
    if (screenFx) screenFx.triggerDirectionalDamage(payload.angleRad, severity, /acid/.test(String(payload.kind)))
  }

  function onEnemyKilled(payload) {
    if (director) director.onEnemyKilled(payload.unit)
    if (payload.unit && payload.unit.isBoss && screenFx) {
      screenFx.triggerSlowMo(1.2, 0.3)
      screenFx.addTrauma(0.8)
    }
  }

  function onPartBroken(payload) {
    if (director) director.onPartBroken()
    if (hud) {
      const who = payload.unit ? payload.unit.name : '目标'
      hud.pushToast({ message: who + ' · ' + (payload.label || payload.partName) + ' 已击毁', tone: 'warn', durationMs: 2400 })
    }
    if (screenFx) screenFx.triggerHitstop(0.05)
  }

  function onBossEvent(name) {
    if (director) director.onBossEvent(name)
    if (!screenFx) return
    if (name === 'phase') {
      screenFx.addTrauma(0.55)
      screenFx.triggerChroma(0.6)
    } else if (name === 'weakpoint_destroyed' || name === 'core_destroyed') {
      screenFx.addTrauma(0.4)
      screenFx.triggerRadialBlur({ strength: 0.5 })
    } else if (name === 'dead') {
      screenFx.addTrauma(0.7)
    }
  }

  function onBossSummon(payload) {
    pendingSummons.push(payload)
  }

  function flushSummons() {
    if (!pendingSummons.length || !enemies) return
    for (let i = 0; i < pendingSummons.length; i++) {
      const req = pendingSummons[i]
      const unit = req.unit
      if (!unit || unit.state === 'dead' || unit.state === 'dying') continue
      const count = req.count || 0
      for (let n = 0; n < count; n++) {
        const ang = Math.random() * Math.PI * 2
        const r = 3.4 + Math.random() * 1.8
        const x = unit.position.x + Math.cos(ang) * r
        const z = unit.position.z + Math.sin(ang) * r
        enemies.spawnEnemy({ archetype: resolveArchetype(req.kind), position: new THREE.Vector3(x, groundAt(x, z), z) })
      }
    }
    pendingSummons.length = 0
  }

  function onPlayerEvent(name, payload) {
    if (!audio) return
    if (name === 'footstep') {
      audio.playFootstep({ surface: 'wet', gain: payload && payload.sprinting ? 0.7 : 0.5 })
      if (vfx && payload && payload.position) {
        vfx.onFootstepSplash({ position: payload.position, intensity: payload.sprinting ? 1.3 : 1, floorY: groundAt(payload.position.x, payload.position.z) })
      }
    } else if (name === 'jump') {
      audio.playMove('jump')
    } else if (name === 'land') {
      audio.playMove('land')
      if (screenFx && payload) screenFx.addTrauma(Math.min(0.3, (payload.fallSpeed || 0) / 40))
    } else if (name === 'slide') {
      audio.playMove('slide')
    }
  }

  function wrapPrimaryTrigger() {
    if (!weapons) return
    const base = weapons.triggerPrimary
    weapons.triggerPrimary = () => {
      const spec = weapons.current ? weapons.current() : null
      const ok = base()
      if (ok && spec && spec.kind === 'firearm' && screenFx) {
        const r = spec.recoil || {}
        screenFx.addWeaponRecoil({ kickPitch: r.kickPitch || 0, kickRoll: r.kickRoll || 0, kickZ: r.kickZ || 0 })
        screenFx.addTrauma(0.05)
      }
      return ok
    }
  }

  function switchWeapon(idx) {
    if (!weapons) return false
    const ok = weapons.switchWeapon(idx)
    if (ok) {
      selectedWeaponIdx = idx
      if (idx === 1 && director) director.notifyAction('thermal')
    }
    return ok
  }

  function showObjectiveToast() {
    if (!hud || !director) return
    let remaining = 0
    for (let i = 0; i < director.cores.length; i++) if (!director.cores[i].destroyed) remaining++
    const text = (director.state.objective || '清除寄生群落') + ' · 巢核剩余 ' + remaining + ' / 3'
    hud.pushToast({ message: text, tone: 'info', durationMs: 3200 })
  }

  // ------------------------------------------------------------------ screen state machine
  function applyScreen(next) {
    if (!next) return
    screenState = next
    mouseDownPrimary = false
    const playing = next === 'playing'
    if (player) player.setActive(playing)
    if (playing && player) player.requestLock()
    if (view && typeof view.setPaused === 'function') view.setPaused(next === 'paused')
    if (audio && typeof audio.setPaused === 'function') audio.setPaused(next === 'paused')
    if (hud && typeof hud.setScreenState === 'function') hud.setScreenState(next)
    if (next === 'menu' && weapons) weapons.setVisible(false)
  }

  function startMatchInternal() {
    if (!director) return false
    matchStarted = true
    cinematicSince = performance.now()
    cinematicWasActive = false
    qaDamageMult = 1
    escapeHold = 0
    pendingSummons.length = 0
    if (vfx && typeof vfx.reset === 'function') vfx.reset()
    if (screenFx && typeof screenFx.reset === 'function') screenFx.reset()
    director.startMatch({ difficulty: selectedDifficulty, weaponIndex: selectedWeaponIdx, skipPrologue: !prologueEnabled })
    if (audio) {
      audio.ensureContext()
      audio.resume()
      const warm = audio.preloadCombat ? audio.preloadCombat() : null
      if (warm && typeof warm.catch === 'function') warm.catch(() => {})
      const amb = audio.startAmbience ? audio.startAmbience() : null
      if (amb && typeof amb.catch === 'function') amb.catch(() => {})
    }
    return true
  }

  function toMenu() {
    matchStarted = false
    qaDamageMult = 1
    escapeHold = 0
    pendingSummons.length = 0
    if (director) director.reset()
    if (enemies) enemies.reset()
    if (sentries) sentries.reset()
    if (weapons) weapons.setVisible(false)
    if (vfx && typeof vfx.reset === 'function') vfx.reset()
    if (screenFx && typeof screenFx.reset === 'function') screenFx.reset()
    applyScreen('menu')
  }

  function transition(next) {
    if (!director) {
      screenState = next
      return screenState
    }
    if (next === 'menu') {
      toMenu()
      return screenState
    }
    if (next === 'playing' && !matchStarted) {
      startMatchInternal()
      return screenState
    }
    applyScreen(next)
    return screenState
  }

  function onHudStart(payload) {
    if (payload && payload.difficulty) selectedDifficulty = payload.difficulty
    if (payload && Number.isInteger(payload.weaponIndex)) selectedWeaponIdx = payload.weaponIndex
    startMatchInternal()
  }

  function onSettingChange(key, val) {
    if (key === 'mouseSensitivity') {
      if (player) player.setSensitivity(Number(val))
    } else if (key === 'invertY') {
      if (player) player.setInvertY(Boolean(val))
    } else if (key === 'masterVolume') {
      if (audio) audio.setMasterVolume(Number(val))
    } else if (key === 'sfxVolume') {
      if (audio) audio.setBusVolume('sfx', Number(val))
    } else if (key === 'bgmVolume') {
      if (audio) audio.setBusVolume('bgm', Number(val))
    } else if (key === 'fov') {
      const next = Number(val)
      if (Number.isFinite(next) && next > 30) baseFov = next
    } else if (key === 'enablePrologue') {
      prologueEnabled = Boolean(val)
    }
  }

  function onDirectorState(name) {
    if (name === 'match_start' && hud && typeof hud.setDemoMode === 'function') hud.setDemoMode(false)
  }

  /**
   * Runtime shader prewarm: draws ONE real composer frame with every pooled / hidden renderable
   * visible (enemy rigs, sentry, all weapon holders, VFX batches, lazily created effect meshes).
   * renderer.compile() alone is not enough: without a bound render target it keys programs on the
   * sRGB canvas output, while the composer renders into a HalfFloat target (linear output), so the
   * first shot / first spawn would otherwise recompile mid-combat.
   */
  function prewarmRuntime() {
    if (!level || !view || !level.scene) return
    const kinds = Object.keys(ENEMY_ASSETS)
    for (let i = 0; i < kinds.length; i++) {
      const x = (i - 1.5) * 2.2
      const z = -6 - i * 1.5
      if (enemies) enemies.spawnEnemy({ archetype: kinds[i], position: new THREE.Vector3(x, groundAt(x, z), z) })
    }
    if (sentries) sentries.deploy({ x: 0, y: groundAt(0, -3), z: -3, yaw: 0 })

    if (vfx) {
      const warmPos = new THREE.Vector3(0, 1.2, -6)
      const warmTarget = new THREE.Vector3(0, 1.2, -14)
      const up = new THREE.Vector3(0, 1, 0)
      vfx.onWeaponFire({ muzzlePos: warmPos, targetPos: warmTarget, recoil: {}, colorHex: 0x39e6d8, weaponId: 'wpn_pulse_rifle', profile: 'pulse', pellets: 1 })
      vfx.onWeaponFire({ muzzlePos: warmPos, targetPos: warmTarget, recoil: {}, colorHex: 0xffb23a, weaponId: 'wpn_thermal_scatter', profile: 'thermal', pellets: 8 })
      vfx.onImpact({ position: warmTarget, normal: up, surface: 'organic', crit: true, colorHex: 0x39e6d8 })
      vfx.onImpact({ position: warmTarget, normal: up, surface: 'metal', crit: false, colorHex: 0xffb23a })
      vfx.onExplosion({ position: warmTarget, radius: 3, kind: 'molten_core', floorY: 0, distanceToPlayer: 6 })
      vfx.onBioBurst({ position: warmTarget, radius: 1.8, floorY: 0, colorHex: 0x7cff5a })
      vfx.onTrackerPing({ position: new THREE.Vector3(0, 0.05, -5), radius: 6.5, distanceToPlayer: 4.5, floorY: 0, yaw: 0 })
      vfx.onSentryDeploy({ position: new THREE.Vector3(0, 0, -3), floorY: 0, yaw: 0, radius: 1.6 })
      vfx.onSentryFire({ muzzlePos: warmPos, targetPos: warmTarget })
      vfx.onAcidSpray({ origin: warmPos, direction: up, spreadRad: 0.6, range: 8, count: 12 })
      vfx.onAcidLob({ origin: warmPos, target: new THREE.Vector3(0, 0, -6), flightTime: 0.4, floorY: 0 })
      vfx.onAcidPuddle({ position: new THREE.Vector3(0, 0, -6), radius: 1.8, duration: 1, floorY: 0 })
      vfx.onTelegraph({ kind: 'circle', position: new THREE.Vector3(0, 0, -8), yaw: 0, radius: 3, duration: 1, floorY: 0 })
      vfx.onWeakpointPulse({ position: warmTarget, radius: 0.5, duration: 0.6 })
      vfx.onFootstepSplash({ position: new THREE.Vector3(0, 0, -2), intensity: 1, floorY: 0 })
      vfx.onStockBash({ origin: warmPos, quaternion: camera.quaternion, hit: true })
      vfx.onPlayerDamaged({ angleRad: 0, severity: 0.6, hpRatio: 0.8, acid: true })
      vfx.update(0.016, 0.016)
      vfx.update(0.016, 0.016)
    }

    const hiddenNodes = []
    const culledNodes = []
    const containsLight = node => {
      let found = false
      node.traverse(n => {
        if (n.isLight) found = true
      })
      return found
    }
    level.scene.traverse(node => {
      if (node.isLight) return
      if (!node.visible && !containsLight(node)) {
        hiddenNodes.push(node)
        node.visible = true
      }
      if ((node.isMesh || node.isPoints || node.isLine || node.isSprite) && node.frustumCulled) {
        culledNodes.push(node)
        node.frustumCulled = false
      }
    })

    if (weapons) {
      weapons.setVisible(true)
      const nodes = weapons.getWeaponNodes()
      for (let i = 0; i < nodes.length; i++) nodes[i].visible = true
    }

    view.render(0)

    for (let i = hiddenNodes.length - 1; i >= 0; i--) hiddenNodes[i].visible = false
    for (let i = 0; i < culledNodes.length; i++) culledNodes[i].frustumCulled = true
    if (enemies) enemies.reset()
    if (sentries) sentries.reset()
    if (vfx && typeof vfx.reset === 'function') vfx.reset()
    if (weapons) {
      const nodes = weapons.getWeaponNodes()
      const active = weapons.getActiveIndex()
      for (let i = 0; i < nodes.length; i++) nodes[i].visible = i === active
      weapons.setVisible(false)
    }
  }

  function pushHudFrame() {
    const frame = director.buildHudFrame()
    delete frame.actionPrompt
    const ws = weapons.getSnapshot()
    frame.ammo = ws.ammo
    frame.reserve = ws.reserve
    frame.heat = ws.heat
    frame.reloading = ws.reloading
    frame.reloadProgress = ws.reloadProgress
    frame.ads = ws.ads
    frame.spread = ws.spread
    frame.hitConfirm = ws.hitConfirm
    frame.hitCrit = ws.hitCrit
    frame.weaponIndex = ws.weaponIndex
    frame.skillCooldowns = ws.skillCooldowns
    frame.slotLabels = ws.slotLabels
    frame.slotTiers = ws.slotTiers
    hud.updateHud(frame)
  }

  // ------------------------------------------------------------------ input
  function onResize() {
    const w = window.innerWidth
    const h = Math.max(1, window.innerHeight)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (camera) {
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    if (view && typeof view.resize === 'function') view.resize(w, h, dpr)
  }

  function onMouseDown(e) {
    if (screenState !== 'playing' || !weapons) return
    if (director && director.isCinematic()) return
    // Pointer lock is silently refused when requested outside a user gesture (beginOnboarding()
    // runs inside the rAF loop), so re-acquire it on a real stage click while playing.
    const target = e.target
    const uiHit = target && typeof target.closest === 'function'
      ? target.closest('.fps-modal-panel, .fps-menu-cta, .fps-menu-node, .fps-btn, .fps-wslot, .fps-seg-btn, .fps-opt-btn, .fps-modal-close, .fps-stepper-btn, .fps-slider-track, .fps-modcard-item')
      : null
    if (!uiHit && player && typeof player.isLocked === 'function' && !player.isLocked()) {
      const modalOpen = hud && typeof hud.hasOpenModal === 'function' ? hud.hasOpenModal() : false
      if (!modalOpen) player.requestLock()
    }
    if (e.button === 0) {
      mouseDownPrimary = true
      weapons.triggerPrimary()
    } else if (e.button === 2) {
      weapons.setAds(true)
    }
  }

  function onMouseUp(e) {
    if (e.button === 0) mouseDownPrimary = false
    else if (e.button === 2 && weapons) weapons.setAds(false)
  }

  function onContextMenu(e) {
    if (screenState === 'playing') e.preventDefault()
  }

  function onPointerLockChange() {
    const locked = typeof document !== 'undefined' && document.pointerLockElement === stageCanvas
    if (locked) {
      hadLock = true
      return
    }
    if (hadLock && screenState === 'playing') applyScreen('paused')
    hadLock = false
  }

  function onKeyDown(e) {
    const code = e.code
    // Cinematics run while the host screen state is NOT 'playing' (the director drives
    // hud.setScreenState('intro')), so the skip keys must be handled BEFORE the playing-only
    // guard below — otherwise the opening looks frozen (letterbox, no HUD, no input).
    if (director && director.isCinematic() && !e.repeat) {
      if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter' || code === 'Escape') {
        // cinematicSince === 0 means no frame has observed the cinematic yet: the very keydown
        // that started it (e.g. [ENTER] on DEPLOY) must never skip it in the same dispatch.
        if (cinematicSince > 0 && performance.now() - cinematicSince > SKIP_GUARD_MS) {
          e.preventDefault()
          director.skipCinematic()
          if (screenState !== 'playing') applyScreen('playing')
          return
        }
      }
    }
    if (code === 'Escape') {
      if (screenState === 'playing') applyScreen('paused')
      else if (screenState === 'paused') applyScreen('playing')
      return
    }
    if (screenState !== 'playing' || !weapons) return
    if (director) {
      if (code === 'Space') {
        const skippable = director.isCinematic() || (director.state.onboardingActive && performance.now() - onboardingSince > 1500)
        if (skippable && director.handleKey(code)) {
          e.preventDefault()
          return
        }
      } else if (director.handleKey(code)) {
        e.preventDefault()
        return
      }
    }
    if (!keymap) return
    if (keymapHas(keymap, 'weapon1', code)) { switchWeapon(0); return }
    if (keymapHas(keymap, 'weapon2', code)) { switchWeapon(1); return }
    if (keymapHas(keymap, 'weapon3', code)) { switchWeapon(2); return }
    if (keymapHas(keymap, 'reload', code)) { weapons.startReload(); return }
    if (keymapHas(keymap, 'tracker', code)) { weapons.triggerTracker(); return }
    if (keymapHas(keymap, 'sentry', code)) { weapons.triggerSentryQuick(); return }
    if (keymapHas(keymap, 'bash', code)) { weapons.triggerBash(); return }
    if (keymapHas(keymap, 'objective', code)) {
      e.preventDefault()
      showObjectiveToast()
    }
  }

  function bindInputs() {
    window.addEventListener('resize', onResize)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('pointerlockchange', onPointerLockChange)
  }

  // ------------------------------------------------------------------ frame loop
  function frame(ts) {
    rafId = requestAnimationFrame(frame)
    const rawDt = lastMs ? Math.min(0.1, (ts - lastMs) / 1000) : FIXED_DT
    lastMs = ts
    const seconds = ts / 1000

    const fxStep = screenFx.step(rawDt)
    const playing = screenState === 'playing'
    const cinematic = director ? director.isCinematic() : false
    if (cinematic !== cinematicWasActive) {
      cinematicWasActive = cinematic
      if (cinematic) cinematicSince = performance.now()
    }
    if (cinematic !== skipHintActive) {
      skipHintActive = cinematic
      if (hud && typeof hud.setSkipHint === 'function') hud.setSkipHint(cinematic)
    }
    const timeScale = director ? director.getTimeScale() : 1
    const simDt = rawDt * fxStep.simScale * timeScale

    if ((playing || cinematic) && player && weapons && enemies && director) {
      if (playing && !cinematic) {
        accumulator += simDt
        let moveState = null
        while (accumulator >= FIXED_DT) {
          moveState = player.fixedStep(FIXED_DT)
          accumulator -= FIXED_DT
        }
        if (moveState) {
          screenFx.setMovementState(moveState)
          moveCtx.speed = moveState.speed
          moveCtx.sprinting = moveState.sprinting
          moveCtx.grounded = moveState.grounded
          moveCtx.strafeSign = moveState.strafeSign
          moveCtx.sliding = moveState.sliding
        }
        player.applyToCamera(fxStep.cameraOffset)
        const fov = baseFov + (fxStep.cameraOffset.fov - fxStep.baseFov)
        if (Number.isFinite(fov) && Math.abs(camera.fov - fov) > 0.01) {
          camera.fov = fov
          camera.updateProjectionMatrix()
        }
        if (mouseDownPrimary) weapons.triggerPrimary()
        weapons.update(simDt, moveCtx, fxStep)
      } else {
        weapons.update(simDt, null, null)
      }

      enemies.update(simDt, player.position)
      if (sentries) sentries.update(simDt)
      flushSummons()

      if (director.state.revealTimer > 0) director.state.revealTimer = Math.max(0, director.state.revealTimer - rawDt)
      director.update(simDt, rawDt)

      if (director.state.onboardingActive) {
        if (!onboardingSeen) {
          onboardingSeen = true
          onboardingSince = performance.now()
        }
      } else {
        onboardingSeen = false
      }

      if (showcaseAssist && director.state.phase === 'escape' && !director.isCinematic()) {
        escapeHold += rawDt
        if (escapeHold > 0.15 && escapeHold < 100) {
          const spawns = layout && layout.spawn_points ? layout.spawn_points : null
          const pod = spawns && spawns.escape_pod && Array.isArray(spawns.escape_pod.position) ? spawns.escape_pod.position : [0, 0, 17.9]
          const pz = pod[2] - 1.5
          player.setPose({ x: pod[0], y: groundAt(pod[0], pz), z: pz, yaw: Math.PI, pitch: 0 })
          escapeHold = 1000
        }
      } else if (director.state.phase !== 'escape') {
        escapeHold = 0
      }

      if (vfx) vfx.update(simDt, rawDt)
      camera.getWorldDirection(_fwd)
      if (audio) audio.updateListener(camera.position, _fwd, _up)
      if (screenFx && director.hp.maxHp > 0) screenFx.setHealthRatio(director.hp.hp / director.hp.maxHp)

      hudTick = (hudTick + 1) & 1
      if (hudTick === 0 && hud) pushHudFrame()

      slowTick += 1
      if (slowTick >= 12) {
        slowTick = 0
        syncCoreVisuals()
      }
    } else if (screenState === 'menu') {
      if (weapons && weapons.root && weapons.root.visible) weapons.setVisible(false)
    }

    view.render(seconds)
    if (budget && typeof budget.record === 'function') budget.record(rawDt * 1000, !document.hidden)
    if (screenFx) screenFx.renderOverlay(window.innerWidth, window.innerHeight, stageCanvas)
  }

  function dispose() {
    if (typeof window !== 'undefined' && window.__FPS_QA__ === qaBridge) delete window.__FPS_QA__
    cancelAnimationFrame(rafId)
    window.removeEventListener('resize', onResize)
    window.removeEventListener('mousedown', onMouseDown)
    window.removeEventListener('mouseup', onMouseUp)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('contextmenu', onContextMenu)
    document.removeEventListener('pointerlockchange', onPointerLockChange)
    if (player) player.dispose()
    if (vfx) vfx.dispose()
    if (screenFx) screenFx.dispose()
    if (audio) audio.dispose()
    if (hud) hud.dispose()
    if (level) level.dispose()
    if (view) view.dispose()
    if (renderer) renderer.dispose()
  }

  // ------------------------------------------------------------------ QA bridge
  const qaBridge = {
    get view() { return view },
    get camera() { return camera },
    get scene() { return level ? level.scene : null },
    get level() { return level },
    getGroundHeight(x = 0, z = 0) { return groundAt(x, z) },
    getAudit() {
      const stats = view && typeof view.stats === 'function' ? view.stats() : null
      const renderAudit = view && typeof view.renderAudit === 'function' ? view.renderAudit() : null
      const ws = weapons && typeof weapons.getSnapshot === 'function' ? weapons.getSnapshot() : null
      return {
        booted,
        error: bootError ? String(bootError.message || bootError) : null,
        screenState,
        mode: (view && view.mode) || (stats && stats.mode) || 'native',
        preset: renderAudit ? renderAudit.preset : null,
        enabledEffects: renderAudit ? renderAudit.enabledEffects : [],
        bevel: renderAudit ? renderAudit.bevel === true : true,
        nanSafeNormalMap: renderAudit ? renderAudit.nanSafeNormalMap || null : null,
        scale: stats && Number.isFinite(stats.scale) ? stats.scale : 1,
        diagnostics: view && typeof view.diagnostics === 'function' ? view.diagnostics() : [],
        budget: budget && typeof budget.report === 'function' ? budget.report() : null,
        vfx: vfx && typeof vfx.getAudit === 'function' ? vfx.getAudit() : null,
        audio: audio && typeof audio.getAudit === 'function' ? audio.getAudit() : null,
        activeWeapon: ws ? ws.weaponId : null,
        matchStarted,
        godMode: showcaseAssist
      }
    },
    transition: next => transition(next),
    startMatch() {
      return startMatchInternal()
    },
    skipIntroOrPrologue() {
      if (!director) return false
      if (director.isCinematic()) {
        director.skipCinematic()
        return true
      }
      if (director.state.onboardingActive) {
        director.handleKey('Space')
        return true
      }
      if (matchStarted && screenState !== 'playing') {
        applyScreen('playing')
        return true
      }
      return false
    },
    skipPrologue() {
      return qaBridge.skipIntroOrPrologue()
    },
    setGodMode(flag = true) {
      showcaseAssist = Boolean(flag)
      if (director) director.setGodMode(showcaseAssist)
      return showcaseAssist
    },
    killAllEnemies() {
      if (enemies) enemies.killAll()
      return true
    },
    selectWeapon(idx) {
      if (!Number.isInteger(idx)) return false
      selectedWeaponIdx = idx
      return switchWeapon(idx)
    },
    setAds(flag) {
      if (weapons) weapons.setAds(Boolean(flag))
      return true
    },
    triggerTestShot() {
      return weapons ? weapons.triggerPrimary() : false
    },
    triggerTestSkill() {
      return weapons ? weapons.triggerTracker() : false
    },
    setPlayerPose(pose) {
      if (!player || !pose) return false
      const next = Object.assign({}, pose)
      if (Number.isFinite(next.x) && Number.isFinite(next.z)) {
        const c = clampToArena(next.x, next.z)
        if (c.x !== next.x || c.z !== next.z) {
          next.x = c.x
          next.z = c.z
          next.y = groundAt(c.x, c.z)
        }
        if (world && typeof world.resolveCircle === 'function') {
          _settle.x = next.x
          _settle.y = Number.isFinite(next.y) ? next.y : groundAt(next.x, next.z)
          _settle.z = next.z
          if (world.resolveCircle(_settle, 0.45, 1.8, 0.3)) {
            next.x = _settle.x
            next.z = _settle.z
          }
        }
      }
      player.setPose(next)
      return true
    },
    aimAtWorld(x, y, z) {
      if (!player) return false
      player.aimAt(x, y, z)
      return true
    },
    getPlayerState() {
      if (!player) return null
      const ws = weapons && typeof weapons.getSnapshot === 'function' ? weapons.getSnapshot() : null
      return {
        position: [player.position.x, player.position.y, player.position.z],
        yaw: player.getYaw(),
        pitch: player.getPitch(),
        eyeHeight: player.getEyeHeight(),
        hp: director ? director.hp.hp : 0,
        maxHp: director ? director.hp.maxHp : 0,
        armor: director ? director.hp.armor : 0,
        maxArmor: director ? director.hp.maxArmor : 0,
        godMode: showcaseAssist,
        activeWeapon: ws ? ws.weaponId : null
      }
    },
    listEnemies() {
      if (!enemies) return []
      const list = enemies.listEnemies()
      for (let i = 0; i < list.length; i++) {
        if (list[i].state === 'dying') list[i].dead = true
      }
      return list
    },
    spawnEnemy(archetype = 'larva', x = 0, y = 0, z = -10) {
      if (!enemies) return null
      const key = resolveArchetype(archetype)
      const c = clampToArena(Number(x) || 0, Number(z) || 0, 1.2)
      const unit = enemies.spawnEnemy({
        archetype: key,
        position: new THREE.Vector3(c.x, Number(y) || 0, c.z)
      })
      if (!unit) return null
      return {
        id: unit.id,
        archetype: unit.archetype,
        archKey: unit.archKey,
        isBoss: unit.isBoss,
        hp: unit.hp,
        maxHp: unit.maxHp,
        pos: [unit.position.x, unit.position.y, unit.position.z]
      }
    },
    damageEnemyPart(enemyId, partName, damage = 999) {
      return enemies ? enemies.damagePart(enemyId, partName, damage) : null
    },
    getDebrisActiveCount() {
      return enemies ? enemies.getDebrisActiveCount() : 0
    },
    jumpToWave(index = 0) {
      if (!director) return false
      matchStarted = true
      qaDamageMult = 1
      escapeHold = 0
      director.jumpToWave(index)
      return true
    },
    setPlayerDamageMult(mult = 1) {
      qaDamageMult = Number.isFinite(mult) && mult > 0 ? mult : 1
      if (director) director.setPlayerDamageMult(qaDamageMult)
      return qaDamageMult
    },
    finishBoss() {
      return director ? director.finishBoss() : false
    },
    damageBoss(amount = 1) {
      return director ? director.damageBoss(amount) : false
    },
    openSettings(flag) {
      return hud && typeof hud.openSettings === 'function' ? hud.openSettings(flag) : false
    },
    getGameSnapshot() {
      const snap = director ? director.getSnapshot() : {}
      const ws = weapons && typeof weapons.getSnapshot === 'function' ? weapons.getSnapshot() : null
      const out = Object.assign({ screenState, matchStarted, difficulty: selectedDifficulty }, snap)
      if (ws) out.weapon = { id: ws.weaponId, name: ws.weaponName, ammo: ws.ammo, reserve: ws.reserve, index: ws.weaponIndex }
      return out
    }
  }

  if (typeof window !== 'undefined') window.__FPS_QA__ = qaBridge

  try {
    bootProgress(6, 'RING SYSTEMS // 读取策划与关卡契约')
    camera = new THREE.PerspectiveCamera(baseFov, window.innerWidth / Math.max(1, window.innerHeight), 0.08, 260)

    design = await loadProjectDesignBundle()
    layout = (await fetchProjectJson('design/level_layout.json')) || {}
    keymap = buildKeymap(design && design.keybindings ? design.keybindings : null)

    bootProgress(16, 'ARENA // 构建隔离环舱体与材质')
    level = await buildLevelScene(layout, camera)
    adoptStageViewmodel()

    bootProgress(38, 'RENDER // 挂载 HDR 渲染栈')
    const mounted = await renderSetup.mountFpsLookdev({
      canvas: stageCanvas,
      scene: level.scene,
      camera,
      presetFile,
      width: window.innerWidth,
      height: window.innerHeight,
      budgetTier
    })
    renderer = mounted.renderer
    view = mounted.view
    budget = mounted.budget

    bootProgress(48, 'COLLISION // 解析碰撞世界')
    world = await createWorldCollision({
      url: 'assets/models/collision.glb',
      bounds: level.bindings.bounds,
      floorY: level.bindings.floor
    })

    screenFx = createScreenFx({ canvas: screenFxCanvas, stageCanvas, baseFov: BASE_FOV })
    vfx = createVfxSystem({
      scene: level.scene,
      camera,
      stageCanvas,
      screenFx,
      groundHeight: groundAt,
      autoShowViewmodel: false
    })

    bootProgress(56, 'AUDIO // 载入音效与配乐清单')
    audio = createAudioEngine()
    try {
      await audio.loadManifest({})
    } catch (err) {
      console.warn('[audio] manifest unavailable', err && err.message ? err.message : err)
    }
    const coreWarm = audio.preloadCore ? audio.preloadCore() : null
    if (coreWarm && typeof coreWarm.catch === 'function') coreWarm.catch(() => {})

    bootProgress(64, 'ARSENAL // 载入武装与敌军模型')
    const loader = createAssetLoader()
    const enemyKeys = Object.keys(ENEMY_ASSETS)
    const loads = [
      loader.instantiateGlb(HERO_ASSETS.arms),
      loader.instantiateGlb(HERO_ASSETS.rifle),
      loader.instantiateGlb(HERO_ASSETS.scatter),
      loader.instantiateGlb(HERO_ASSETS.sentry)
    ]
    for (let i = 0; i < enemyKeys.length; i++) loads.push(loader.instantiateGlb(ENEMY_ASSETS[enemyKeys[i]]))
    const loaded = await Promise.all(loads)
    const armsInst = loaded[0]
    const rifleInst = loaded[1]
    const scatterInst = loaded[2]
    const sentryInst = loaded[3]
    const templates = {}
    for (let i = 0; i < enemyKeys.length; i++) {
      const inst = loaded[4 + i]
      templates[enemyKeys[i]] = { scene: inst.root, animations: inst.animations || [] }
    }

    bootProgress(76, 'GAMEPLAY // 装配玩法系统')
    const spawns = layout && layout.spawn_points ? layout.spawn_points : null
    const ps = spawns ? spawns.player_spawn : null
    const spawn = ps && Array.isArray(ps.position)
      ? { position: ps.position, yawDeg: Number(ps.yaw_deg) || 0 }
      : { position: [-1.9, 0, 14], yawDeg: -7.7 }
    player = createPlayerController({
      camera,
      domElement: stageCanvas,
      world,
      keymap,
      spawn,
      tuning: {},
      onEvent: onPlayerEvent
    })
    enemies = createEnemyManager({
      scene: level.scene,
      world,
      vfx,
      audio,
      templates,
      getFloorY: groundAt,
      onPlayerDamaged,
      onEnemyKilled,
      onPartBroken,
      onBossEvent,
      onBossSummon
    })
    sentries = createSentrySystem({ scene: level.scene, world, vfx, audio, template: sentryInst.root, enemies })
    weapons = createWeaponSystem({
      camera,
      world,
      vfx,
      audio,
      assets: { arms: armsInst.root, rifle: rifleInst.root, scatter: scatterInst.root, sentry: sentryInst.root },
      specs: WEAPON_SPECS,
      getEnemyTargets,
      onEnemyHit,
      onTracker,
      onSentryQuick,
      onBash,
      onDeploySentry,
      getPlayerYaw: () => (player ? player.getYaw() : 0)
    })
    wrapPrimaryTrigger()

    bootProgress(86, 'UI // 挂载冻结界面与主菜单舞台')
    hud = createHudController({
      root: uiRoot,
      bridge: qaBridge,
      onStart: onHudStart,
      onMenuWeaponChange: idx => { if (Number.isInteger(idx)) selectedWeaponIdx = idx },
      onMenuDifficultyChange: diff => { if (diff) selectedDifficulty = diff },
      onResume: () => applyScreen('playing'),
      onRestart: () => startMatchInternal(),
      onReturnMenu: () => toMenu(),
      onSettingChange,
      onUpgradeSelect: id => { if (director) director.applyMod(id) }
    })
    const directorHud = Object.create(hud)
    directorHud.setScreenState = next => applyScreen(next)
    director = createDirector({
      hud: directorHud,
      audio,
      vfx,
      scene: level.scene,
      camera,
      world,
      player,
      weapons,
      enemies,
      sentries,
      design,
      layout,
      onStateChange: onDirectorState
    })

    bindInputs()

    bootProgress(92, 'PREWARM // 预热着色器与特效池')
    if (vfx && typeof vfx.prewarm === 'function') vfx.prewarm(renderer, camera)
    if (screenFx && typeof screenFx.prewarm === 'function') screenFx.prewarm(stageCanvas)
    if (view && typeof view.prewarm === 'function') view.prewarm()
    bootProgress(96, 'PREWARM // 编译实战着色器变体')
    prewarmRuntime()

    bootProgress(100, 'READY // 隔离环七号')
    applyScreen('menu')
    booted = true
    if (hud && typeof hud.hideBootSplash === 'function') hud.hideBootSplash()
    rafId = requestAnimationFrame(frame)

    return { view, budget, hud, vfx, audio, dispose }
  } catch (err) {
    bootError = err
    throw err
  }
}

if (typeof window !== 'undefined' && document.getElementById('stage')) {
  bootFpsGame().catch(err => console.error('[FPS Runtime Boot Error]', err))
}
