/**
 * Action-FPS Runtime Core Entrypoint
 * (S04 Lookdev Mode C + S05 UI Kits + S06 Prism VFX + S07 WebAudio + S08 Gameplay)
 *
 * Lifecycle: loading -> menu -> playing <-> paused -> victory / defeat -> restart
 *
 * Rendering & Frame-Order Contract (S04 redlines, never break):
 * - Lookdev Mode C ONLY; exactly ONE view.render(timestampMs / 1000) per frame.
 * - Zero direct WebGLRenderer draw bypasses; zero per-frame preset re-application (would reset TAA).
 * - Strict frame order: player.fixedStep -> player.applyToCamera -> viewmodel rigid update ->
 *   camera.updateMatrixWorld -> weapons.update -> enemies.update -> waves.update -> vfx.update ->
 *   view.render -> screenFx.renderOverlay.
 * - window.__FPS_QA__ is registered at module scope so run-browser-qa.py / capture scripts never race.
 *
 * S08 gameplay:
 * - Analytic collision world (collision.glb + S04 shot boxes + rebuilt ramps / steps / arch feet).
 * - Fixed 1/60 s capsule controller, three-weapon state machine, mechanical swarm AI + 3-phase queen,
 *   six-wave director with tourbillon rewind, mainspring countdown and full win / lose closure.
 * - Menu configuration (difficulty / weapon slot / tunings / sensitivity / volumes / keybinds) is
 *   really inherited by the run.
 * - The frame loop allocates nothing: every HUD field is a numeric assignment on preallocated objects.
 */

import * as THREE from 'three'
import {
  auditGoldenShotCoverage,
  auditSamplerUsage,
  listEnabledEffects,
  mountFpsLookdev,
  prepareFirstPersonViewmodel
} from './render/lookdev_setup.js'
import { buildLevelScene, identifySceneLayer } from './scene/level_scene.js'
import { createAssetLoader } from './scene/asset_loader.js'
import { createHudController, DIFFICULTY_MODES, WEAPON_SLOTS } from './ui/hud_controller.js'
import { createVfxSystem } from './vfx/vfx_system.js'
import { createScreenFx } from './vfx/screen_fx.js'
import { createAudioEngine } from './audio/audio_engine.js'
import { createCollisionWorld } from './gameplay/collision_world.js'
import { createPlayerController } from './gameplay/player_controller.js'
import { createWeaponSystem } from './gameplay/weapon_system.js'
import { createEnemyManager } from './gameplay/enemy_ai.js'
import { createWaveManager } from './gameplay/wave_manager.js'

const FIXED_DT = 1 / 60
const BASE_FOV = 78
const DEFAULT_NEAR = 0.08
const VIEWMODEL_NEAR = 0.012
const FAR = 260
const MENU_FOV = 62

const MAX_HP = 100
const MAX_ARMOR = 50
const ARMOR_REGEN_DELAY = 4
const ARMOR_REGEN_RATE = 8
const HIT_FADE_SEC = 1.1
const MAX_HITS = 6
const WAVE_CLEAR_HEAL = 20
const SKILL_MS_QUANTUM = 200
const MOMENT_TOTAL_MS = 15000
const WIND_COOLDOWN_MS = 12000
const VIEWMODEL_INDEX = { prism: 0, nailer: 1, blade: 2 }

/**
 * Menu cinematic camera — S08 rev1（人工驳回：「main menu 的主界面后的三维场景应该展示场景最精彩部分，
 * 画面应具有冲击力，比如场景中央的机械圆球建筑」）。
 *
 * 南侧 / 微偏西南（方位角 10° 偏西）的英雄低仰角机位：距陀飞轮圆球核心 [0, 4.09, 0] 约 11.2 m、
 * 相机高度 2.0 m 略微仰拍，把「黄金红宝石陀飞轮机械圆球建筑」推成主菜单的核心视觉奇观。
 * 圆球核心（内部金色镂空球 + 红宝石，世界半径 1.8 m）被精准构图到 (41.5%, 44.4%) —— 这是
 * 「+30% 左轨 UI（右缘 x=629px）」与「+30% 右前景武器转台（全周扫掠左缘 x=943px）」之间唯一同时零遮挡的窗口；
 * 实测核心对左轨净空 14.5px、对武器全周扫掠净空 15.5px（72 角度 × 3 把武器最坏情况）。
 * 圆球笼体视觉高度 ≈ 45.7% 画幅高、含基座整体 ≈ 58.4%，落在 45%–60% 目标区间。
 */
const MENU_CAMERA = {
  position: [-1.9107, 2.0, 10.8361],
  target: [2.0554, 3.4131, 0.2317],
  fov: MENU_FOV
}

/**
 * Menu right-foreground 3D weapon showcase (real S03 refined GLBs).
 * compensation = assets/asset_audit.json runtime_orientation_notes rotation.y (model forward -> -Z).
 *
 * S08 rev1（人工驳回「武器也要大 30% 左右」）：整体 scale ×1.30，并把锚点从右下角 (0.7, -0.2, -1.3)
 * 移到左轨右侧 / 情报卡之下 / 武器托盘之上的干净展示窗（深度 -1.25）。
 * offsetY = 逐武器的转台 Y 向微调（转台只绕 Y 轴旋转，Y 偏移对全角度成立），用于把每把武器的
 * 全周扫掠包围盒垂直居中到「情报卡底 227 → 托盘顶 730」净空窗内，全程零遮挡、零右缘裁切。
 *
 * S08 rev1 追加（人工驳回「三维场景应展示场景最精彩的机械圆球」）：锚点进一步右移到 px=0.52、
 * prism / nailer 缩放收敛到 ×1.222 / ×1.495（blade 保持 2.47），把武器全周扫掠左缘推到 x=947px，
 * 为中央陀飞轮圆球核心让出 300px 宽的零遮挡窗口；右缘最坏角度仍留 29.6px 画面余量。
 * 实测（72 角度全扫掠，1080p）：prism 943.2×369.7 / nailer 930.9×280.4 / blade 890.9×455.6，
 * 相对改动前 744.57×295.74 / 753.93×245.17 / 635.85×349.91 放大 1.24–1.40 倍，最小净空 22.5px。
 */
const SHOWCASE_ANCHOR = [0.52, 0.055, -1.25]
const SHOWCASE_SPIN = 0.26
const SHOWCASE_ITEMS = {
  prism: { asset: 'weapon', compensation: 0, scale: 1.222, pitch: 0.22, roll: 0, offsetY: -0.036 },
  nailer: { asset: 'weaponSecondary', compensation: Math.PI / 2, scale: 1.495, pitch: 0.22, roll: 0, offsetY: -0.036 },
  blade: { asset: 'weaponMelee', compensation: -Math.PI / 2, scale: 2.47, pitch: 0.34, roll: 0.45, offsetY: 0.004 }
}
const SHOWCASE_LIGHTS = {
  key: { color: '#ffd9a8', intensity: 5.5, distance: 5, position: [-0.55, 0.55, 0.5] },
  rim: { color: '#9fd8ff', intensity: 3.5, distance: 5, position: [0.6, 0.3, -0.75] }
}

const loadJson = async url => {
  try {
    const response = await fetch(url, { cache: 'no-store' })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

const headingFromYaw = yaw => {
  const deg = (-yaw * 180) / Math.PI
  return ((deg % 360) + 360) % 360
}

const quantizeMs = ms => Math.max(0, Math.round(ms / SKILL_MS_QUANTUM) * SKILL_MS_QUANTUM)

let view = null
let renderer = null
let camera = null
let level = null
let budget = null
let preset = null
let shots = []
let vfx = null
let audio = null
let weapons = null
let hud = null
let showcase = null
let collision = null
let player = null
let enemies = null
let waves = null
let booted = false
let bootError = null
let screenState = 'loading'
let photoMode = false
let playerHp = MAX_HP
let playerArmor = MAX_ARMOR
let lastDamageAt = -999
let simClock = 0
let frameNowMs = 0
let qaGodMode = false
let hudOverride = false
let transition = next => {
  screenState = next
}
let beginRun = () => {}
let setActorsVisible = () => {}
let applyHudPatch = () => null
let applyShowcasePatch = () => null
let applyMenuCameraPatch = () => null
/** S06 QA-only state (never touched by normal gameplay). */
const qaScratch = new THREE.Vector3()
let qaTarget = null
let qaSlideTimer = 0
let lastViewmodelId = ''
let screenFxRef = null
let qaFreeze = false
let qaSimMs = 0
let qaStepMs = 0
let qaStepFrames = 0
let qaStress = null
const _stressMuzzle = new THREE.Vector3()
const _stressTarget = new THREE.Vector3()
const _stressEject = new THREE.Vector3()
const _stressDir = new THREE.Vector3()
const _stressUp = new THREE.Vector3(0, 1, 0)
const _prewarmNode = new THREE.Vector3()
const _prewarmGroup = new THREE.Group()

/**
 * S06 QA: fires the full 6-action VFX stack `perTick` times per frame (pool / shader stress).
 * Returns the number of action triggers issued.
 */
function runVfxStress(perTick) {
  if (!vfx || !camera) return 0
  let n = 0
  camera.getWorldDirection(_stressDir)
  for (let i = 0; i < perTick; i++) {
    _stressMuzzle.copy(camera.position).addScaledVector(_stressDir, 0.9)
    _stressMuzzle.y -= 0.12
    _stressEject.copy(_stressMuzzle).addScaledVector(_stressUp, 0.05)
    _stressTarget.copy(camera.position).addScaledVector(_stressDir, 8 + (n % 5))
    vfx.onWeaponFire({
      weaponId: n % 2 === 0 ? 'prism' : 'nailer',
      muzzlePos: _stressMuzzle,
      muzzleQuat: camera.quaternion,
      targetPos: _stressTarget,
      ejectPos: _stressEject,
      hit: true
    })
    vfx.onImpact({ position: _stressTarget, normal: _stressUp, surface: n % 3 === 0 ? 'crystal' : 'metal', crit: n % 4 === 0, chain: false })
    if (n % 6 === 0) vfx.onSkillShockwave({ position: _stressTarget, radius: 5.5, distanceToPlayer: 9 })
    if (n % 5 === 0) vfx.onMeleeSlash({ origin: _stressMuzzle, direction: _stressDir, hit: true })
    vfx.onPlayerDamaged({ angleRad: (n % 6) * 0.5, severity: 0.7, hpRatio: 1 })
    n++
  }
  return n
}

const qaBridge = {
  get view() {
    // Only expose the Lookdev view once boot (incl. the S06/S08 prewarm) has fully finished,
    // otherwise run-browser-qa.py / capture scripts can start sampling mid-boot.
    return booted ? view : null
  },
  get camera() {
    return camera
  },
  getAudit() {
    const stats = typeof view?.stats === 'function' ? view.stats() : null
    const ws = weapons ? weapons.getSnapshot() : null
    return {
      booted,
      error: bootError ? String(bootError.message || bootError) : null,
      screenState,
      photoMode,
      mode: view?.mode || null,
      scale: stats?.scale ?? 1,
      diagnostics: typeof view?.diagnostics === 'function' ? view.diagnostics() : [],
      budget: typeof budget?.report === 'function' ? budget.report() : null,
      enabledEffects: preset ? listEnabledEffects(preset) : [],
      samplers: renderer ? auditSamplerUsage(renderer) : null,
      sceneStats: level?.stats || null,
      rendererInfo: renderer
        ? { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }
        : null,
      hp: Math.round(playerHp),
      maxHp: MAX_HP,
      armor: Math.round(playerArmor),
      maxArmor: MAX_ARMOR,
      vfx: typeof vfx?.getAudit === 'function' ? vfx.getAudit() : null,
      audio: typeof audio?.getAudit === 'function' ? audio.getAudit() : null,
      ui: typeof hud?.getAudit === 'function' ? hud.getAudit() : null,
      gameplay: {
        godMode: qaGodMode,
        hudOverride,
        wave: waves ? waves.wave.label : null,
        waveState: waves ? waves.state : null,
        waveIndex: waves ? waves.waveIndex : -1,
        waveObjective: waves ? waves.wave.objective : null,
        mainspringRemainMs: waves ? Math.round(waves.mainspring.remainMs) : 0,
        mainspringTotalMs: waves ? Math.round(waves.mainspring.totalMs) : 0,
        enemiesAlive: enemies ? enemies.aliveCount() : 0,
        projectiles: enemies ? enemies.projectiles.length : 0,
        boss: waves
          ? { visible: waves.bossHud.visible, hp: Math.round(waves.bossHud.hp), maxHp: waves.bossHud.maxHp, phase: waves.bossHud.phase, exposedMs: Math.round(waves.bossHud.exposedMs) }
          : null,
        wind: waves ? { available: waves.wind.available, inRange: waves.wind.inRange, progress: Number(waves.wind.progress.toFixed(3)) } : null,
        weapon: ws
          ? { id: ws.weaponId, ammo: ws.ammo, reserve: ws.reserve, reloading: ws.reloading, chainSegments: ws.chainSegments, momentMs: Math.round(ws.momentMs) }
          : null,
        player: player
          ? {
              x: Number(player.position.x.toFixed(3)),
              y: Number(player.position.y.toFixed(3)),
              z: Number(player.position.z.toFixed(3)),
              yaw: Number(player.getYaw().toFixed(4)),
              pitch: Number(player.getPitch().toFixed(4)),
              grounded: player.isGrounded(),
              sliding: player.isSliding(),
              dashing: player.isDashing(),
              dashCooldown: Number(player.getDashCooldown().toFixed(3))
            }
          : null,
        collision: collision ? collision.stats() : null
      },
      menu: {
        camera: { position: MENU_CAMERA.position.slice(), target: MENU_CAMERA.target.slice(), fov: MENU_CAMERA.fov },
        showcase: showcase
          ? { currentId: showcase.currentId, yaw: showcase.yaw, spin: showcase.spin, items: Object.keys(showcase.items) }
          : null
      }
    }
  },
  /**
   * Screen-state transition. Entering `playing` from anything but `paused` starts a real run
   * (waves, vitals, HUD) with QA god mode so the official perf / occlusion harness can never be
   * interrupted by a results screen.
   */
  transition: next => {
    if (next === 'playing' && screenState !== 'paused') {
      qaGodMode = true
      beginRun(false)
      return true
    }
    transition(next)
    return true
  },
  setGodMode(flag) {
    qaGodMode = Boolean(flag)
    return qaGodMode
  },
  /** S08: jump straight to wave N (0-based) inside a live run. */
  spawnWave(index = 0) {
    if (!waves) return false
    if (screenState !== 'playing') {
      qaGodMode = true
      beginRun(false)
    }
    return waves.spawnWave(index)
  },
  /** S08: compact state dump for the end-to-end playtest harness. */
  getState() {
    const list = []
    if (enemies) {
      for (let i = 0; i < enemies.enemies.length; i++) {
        const u = enemies.enemies[i]
        if (!u.alive) continue
        list.push({
          id: u.id,
          type: u.type,
          isBoss: u.isBoss,
          hp: Math.round(u.hp),
          maxHp: u.maxHp,
          armor: Math.round(u.armor),
          shield: Math.round(u.shield),
          state: u.state,
          phase: u.phase,
          exposed: Number((u.exposed || 0).toFixed(2)),
          x: Number(u.position.x.toFixed(2)),
          y: Number(u.position.y.toFixed(2)),
          z: Number(u.position.z.toFixed(2)),
          fx: Number(u.facing.x.toFixed(3)),
          fz: Number(u.facing.z.toFixed(3))
        })
      }
    }
    const ws = weapons ? weapons.getSnapshot() : null
    return {
      screenState,
      godMode: qaGodMode,
      hp: Math.round(playerHp),
      armor: Math.round(playerArmor),
      wave: waves ? waves.wave.label : null,
      waveState: waves ? waves.state : null,
      waveIndex: waves ? waves.waveIndex : -1,
      mainspringRemainMs: waves ? Math.round(waves.mainspring.remainMs) : 0,
      wind: waves ? { available: waves.wind.available, inRange: waves.wind.inRange, progress: Number(waves.wind.progress.toFixed(3)) } : null,
      kills: waves ? waves.kills.length : 0,
      enemies: list,
      projectiles: enemies ? enemies.projectiles.length : 0,
      weapon: ws
        ? {
            id: ws.weaponId,
            ammo: ws.ammo,
            reserve: ws.reserve,
            reloading: ws.reloading,
            chainSegments: ws.chainSegments,
            chainCharge: Number(ws.chainCharge.toFixed(3)),
            momentMs: Math.round(ws.momentMs),
            momentCooldownMs: Math.round(ws.momentCooldownMs),
            shotsFired: ws.shotsFired,
            shotsHit: ws.shotsHit
          }
        : null,
      player: player
        ? {
            x: Number(player.position.x.toFixed(3)),
            y: Number(player.position.y.toFixed(3)),
            z: Number(player.position.z.toFixed(3)),
            yaw: Number(player.getYaw().toFixed(4)),
            pitch: Number(player.getPitch().toFixed(4)),
            grounded: player.isGrounded()
          }
        : null
    }
  },
  /** S08: kill every live enemy through the real damage path (drops, kill feed, wave progress). */
  killAll() {
    if (!enemies) return 0
    let n = 0
    const list = enemies.enemies.slice()
    for (let i = 0; i < list.length; i++) {
      const u = list[i]
      if (!u.alive) continue
      enemies.applyDamage(u, 1e6, { kind: 'shot', weaponId: 'prism', pierce: true, weak: false, part: '', point: null, fromX: 0, fromY: 0, fromZ: 0 })
      n++
    }
    return n
  },
  /** S08: apply real damage to the boss (phase / exposure verification). */
  damageBoss(amount = 100) {
    if (!enemies) return false
    const boss = enemies.getBoss()
    if (!boss) return false
    enemies.applyDamage(boss, amount, { kind: 'shot', weaponId: 'prism', pierce: true, weak: false, part: '', point: null, fromX: 0, fromY: 0, fromZ: 0 })
    return true
  },
  /** S08: teleport + look (used by the playtest harness to reach ramps / platforms). */
  teleport(x, y, z, yaw = null, pitch = null) {
    if (!player) return false
    player.teleport(x, y, z)
    if (yaw !== null) player.setLook(yaw, pitch === null ? 0 : pitch)
    return true
  },
  /** S08: point the crosshair at a world position. */
  aimAt(x, y, z) {
    if (!player) return false
    const ex = player.position.x
    const ey = player.position.y + player.eyeHeight()
    const ez = player.position.z
    const dx = x - ex
    const dy = y - ey
    const dz = z - ez
    player.setLook(Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)))
    return true
  },
  setInteractHeld(flag) {
    if (!waves) return false
    waves.setInteractHeld(flag)
    return true
  },
  /** Dynamic recolour: writes --h01-* semantic variables and repaints every [data-prism-repaint] widget. */
  applyUiTheme(vars) {
    return hud ? hud.setScheme(vars) : null
  },
  /** Overrides the HUD display data (acceptance capture only; freezes gameplay HUD writes). */
  setHudState(patch) {
    return applyHudPatch(patch)
  },
  clearHudOverride() {
    hudOverride = false
    return true
  },
  /** Overrides the menu weapon showcase (switch weapon / pin turntable angle / freeze spin). */
  setShowcase(patch) {
    return applyShowcasePatch(patch)
  },
  /** Overrides the menu cinematic camera (framing debug only). */
  setMenuCamera(position, target, fov) {
    return applyMenuCameraPatch(position, target, fov)
  },
  /** Poses one golden shot (camera + viewmodel + actors + firing freeze-frame). */
  setCameraShot(shot) {
    if (!shot || !camera || !level) return false
    photoMode = true
    screenState = 'photo'
    setActorsVisible(true)
    view?.setPaused(true)
    const overlay = document.getElementById('combat-screen-fx')
    if (overlay) overlay.style.visibility = 'hidden'
    const look = shot.target || shot.lookAt || [0, 1.5, 0]
    camera.position.set(...shot.position)
    camera.lookAt(...look)
    camera.fov = shot.fov || BASE_FOV
    const near = shot.viewmodel === true ? VIEWMODEL_NEAR : DEFAULT_NEAR
    if (camera.near !== near) camera.near = near
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    level.stageShot(shot, camera)
    return true
  },
  /** Render Core CoverageProbe bare-floor ratios for every golden shot. */
  async runCoverageAudit() {
    if (!renderer || !level || !camera || !shots.length) return null
    const saved = {
      position: camera.position.clone(),
      quaternion: camera.quaternion.clone(),
      fov: camera.fov,
      near: camera.near
    }
    const result = auditGoldenShotCoverage({
      renderer,
      scene: level.scene,
      camera,
      shots,
      width: 640,
      height: 360,
      identify: identifySceneLayer
    })
    camera.position.copy(saved.position)
    camera.quaternion.copy(saved.quaternion)
    camera.fov = saved.fov
    camera.near = saved.near
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    return { ratios: result.ratios, details: result.details }
  },
  getMaterialQuotas() {
    return level ? level.getMaterialQuotas() : null
  },
  triggerTestShot: () => (weapons ? weapons.triggerPrimary(qaTarget ? qaTarget.meshes : null) : false),
  triggerTestSkill: () => (weapons ? weapons.triggerSkill() : false),
  /** S06: switch the active first-person viewmodel + weapon slot (0 prism / 1 nailer / 2 blade). */
  switchWeapon(index = 0) {
    if (!weapons) return false
    weapons.switchWeapon(index)
    return true
  },
  /** S06: scripted directional damage (wedge + low-HP heartbeat + trauma). */
  triggerTestDamage(angleRad = 0.6, severity = 0.85) {
    if (!vfx) return false
    playerHp = Math.max(1, Math.round(MAX_HP * 0.22))
    vfx.onPlayerDamaged({ angleRad, severity, hpRatio: playerHp / MAX_HP })
    screenFxRef?.setHealthRatio(playerHp / MAX_HP)
    return true
  },
  /** S06: scripted slide burst (polar speed needles + FOV kick + camera bank). */
  triggerTestSlide(durationSec = 0.6) {
    qaSlideTimer = Math.max(0.05, Number(durationSec) || 0.6)
    return true
  },
  /** S06: places a real S03 scout wasp in front of the crosshair as a live crit / refraction-chain target. */
  stageTestTarget(distance = 5.2, heightOffset = 0.1, weakpoint = true) {
    if (!level || !camera) return null
    if (!qaTarget) {
      const asset = level.getAsset('wasp')
      if (!asset) return null
      const group = new THREE.Group()
      group.name = 'qa::target_wasp'
      const meshes = []
      for (const part of asset.parts) {
        const mesh = new THREE.Mesh(part.geometry, part.material)
        mesh.userData.layer = 'cover'
        mesh.userData.enemyId = 'qa_wasp'
        mesh.userData.weakpoint = weakpoint
        mesh.userData.surface = 'crystal'
        group.add(mesh)
        meshes.push(mesh)
        level.shootableMeshes.push(mesh)
      }
      group.scale.setScalar(1.25)
      level.scene.add(group)
      // The S03 enemy models are authored with the origin at the belly bottom, so shift the group
      // by the geometry centre to put the body (not the feet) on the aim ray.
      const box = new THREE.Box3()
      for (const part of asset.parts) box.union(part.geometry.boundingBox || part.geometry.computeBoundingBox())
      qaTarget = { group, meshes, centerY: ((box.min.y + box.max.y) / 2) * 1.25 }
    }
    camera.updateMatrixWorld(true)
    camera.getWorldDirection(qaScratch)
    qaTarget.group.position.copy(camera.position).addScaledVector(qaScratch, distance)
    qaTarget.group.position.y += heightOffset - qaTarget.centerY
    // S03 compensation: scout wasp model forward = -X, rotation.y = -PI/2 normalises it to -Z.
    qaTarget.group.rotation.y = Math.atan2(qaScratch.x, qaScratch.z) - Math.PI / 2
    qaTarget.group.updateMatrixWorld(true)
    return { position: qaTarget.group.position.toArray(), meshes: qaTarget.meshes.length }
  },
  clearTestTarget() {
    if (!qaTarget || !level) return false
    for (const mesh of qaTarget.meshes) {
      const i = level.shootableMeshes.indexOf(mesh)
      if (i >= 0) level.shootableMeshes.splice(i, 1)
    }
    qaTarget.group.removeFromParent()
    qaTarget = null
    return true
  },
  /** S06: restore player vitals and the low-HP screen channel (post-burst hygiene). */
  setPlayerHealth(hp = 100) {
    playerHp = Math.max(1, Math.min(MAX_HP, Number(hp) || MAX_HP))
    screenFxRef?.setHealthRatio(playerHp / MAX_HP)
    return playerHp
  },
  /** S06: freeze / unfreeze the simulation clock so a burst frame can be captured at an exact offset. */
  setSimFreeze(flag) {
    qaFreeze = Boolean(flag)
    return qaFreeze
  },
  /** S06: fire `perTick` full action stacks per frame for `durationSec` (120 Hz-equivalent pool stress). */
  stressBurst(perTick = 2, durationSec = 0.5) {
    qaStress = { perTick: Math.max(1, perTick | 0), remaining: Math.max(0.05, Number(durationSec) || 0.5), triggers: 0, elapsed: 0 }
    return true
  },
  /** S06 QA: accumulated simulation milliseconds (frozen frames contribute 0). */
  getSimMs() {
    return qaSimMs
  },
  /** S06 QA: advance the frozen simulation by an exact number of milliseconds spread over N frames. */
  stepSim(totalMs = 0, frames = 4) {
    const n = Math.max(1, frames | 0)
    qaStepMs = Math.max(0, Number(totalMs) || 0) / n
    qaStepFrames = n
    return { totalMs: qaStepMs * n, frames: n }
  },
  getStressReport() {
    return qaStress ? { perTick: qaStress.perTick, triggers: qaStress.triggers, elapsedSec: Number(qaStress.elapsed.toFixed(4)) } : null
  },
  /**
   * S06 QA diagnostics: what the aim ray actually hits + the active first-person viewmodel's
   * screen-space bounds. Used by the burst capturer to prove muzzle / blade sockets line up.
   */
  debugProbe() {
    if (!camera || !level) return null
    const dir = new THREE.Vector3()
    camera.getWorldDirection(dir)
    const rc = new THREE.Raycaster()
    rc.set(camera.position, dir)
    rc.far = 60
    const hits = rc.intersectObjects(level.shootableMeshes, true)
    const first = hits[0] || null
    const rig = level.getViewmodel ? level.getViewmodel() : null
    const slot = rig ? rig.slots[rig.active] : null
    let vm = null
    if (slot) {
      rig.root.updateWorldMatrix(true, true)
      const box = new THREE.Box3().setFromObject(slot.holder)
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      const c = new THREE.Vector3()
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            c.set(x, y, z).project(camera)
            if (c.x < minX) minX = c.x
            if (c.x > maxX) maxX = c.x
            if (c.y < minY) minY = c.y
            if (c.y > maxY) maxY = c.y
          }
        }
      }
      const muzzle = new THREE.Vector3()
      const socket = level.viewmodelSocket('muzzle', muzzle)
      const ndc = socket ? muzzle.clone().project(camera) : null
      vm = {
        id: slot.id,
        holderVisible: slot.holder.visible,
        rootVisible: rig.root.visible,
        ndc: [Number(minX.toFixed(3)), Number(maxX.toFixed(3)), Number(minY.toFixed(3)), Number(maxY.toFixed(3))],
        size: box.getSize(new THREE.Vector3()).toArray().map(v => Number(v.toFixed(3))),
        socketNdc: ndc ? [Number(ndc.x.toFixed(3)), Number(ndc.y.toFixed(3))] : null,
        socketWorld: socket ? muzzle.toArray().map(v => Number(v.toFixed(3))) : null
      }
    }
    return {
      camera: { position: camera.position.toArray().map(v => Number(v.toFixed(3))), dir: dir.toArray().map(v => Number(v.toFixed(3))), fov: camera.fov },
      hitCount: hits.length,
      firstHit: first
        ? {
            name: first.object.name,
            distance: Number(first.distance.toFixed(3)),
            point: first.point.toArray().map(v => Number(v.toFixed(3))),
            weakpoint: Boolean(first.object.userData?.weakpoint),
            enemyId: first.object.userData?.enemyId || null,
            surface: first.object.userData?.surface || null
          }
        : null,
      target: qaTarget
        ? { position: qaTarget.group.position.toArray().map(v => Number(v.toFixed(3))), meshes: qaTarget.meshes.length, centerY: Number(qaTarget.centerY.toFixed(3)) }
        : null,
      viewmodel: vm
    }
  },
  /** S06: hard reset of every VFX pool + screen channel. */
  resetVfx() {
    if (!vfx) return false
    vfx.reset()
    screenFxRef?.reset()
    qaSlideTimer = 0
    return true
  }
}

if (typeof window !== 'undefined') {
  window.__FPS_QA__ = qaBridge
}

/**
 * Menu right-foreground 3D weapon showcase: turntable + three real S03 weapons + 2 resident point lights.
 * The lights and their host group stay visible; only intensity is modulated (no NUM_POINT_LIGHTS recompile).
 */
/**
 * S08 rev1 · 引线标注锚点用：每把展示武器在 holder 局部空间的顶点云（步长 2，网格足够密，
 * 极值点误差 < 1px）。只在创建展示台时烘焙一次（零逐帧分配），逐帧只做纯数值投影取极值。
 */
const CALL_CLOUD_STRIDE = 2

/**
 * 引线锚点相对枪体极值点的外推距离（1080p 设备像素，随视口高度等比缩放）：
 * 垂直外推保证锚点环与水平引线段恒在枪体最高点之上（两条引线分别只走「转轴左半扫掠」与
 * 「转轴右半扫掠」，各自的最高点之上即为绝对空域），任何转台角度都不压枪体。
 */
const CALLOUT_GAP = 10

/** holder 局部空间 → 相机空间的逐帧复用矩阵（零分配）。 */
const calloutMatrix = new THREE.Matrix4()

function buildCalloutCloud(holder) {
  const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert()
  const rel = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const chunks = []
  let total = 0
  holder.traverse(node => {
    if (!node.isMesh) return
    rel.multiplyMatrices(inv, node.matrixWorld)
    const pos = node.geometry.attributes.position
    const count = Math.ceil(pos.count / CALL_CLOUD_STRIDE)
    const out = new Float32Array(count * 3)
    let w = 0
    for (let i = 0; i < pos.count; i += CALL_CLOUD_STRIDE) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel)
      out[w++] = v.x
      out[w++] = v.y
      out[w++] = v.z
    }
    chunks.push(out)
    total += count
  })
  const all = new Float32Array(total * 3)
  let o = 0
  for (const chunk of chunks) {
    all.set(chunk, o)
    o += chunk.length
  }
  return all
}

function createMenuShowcase(levelRef, cameraRef) {
  const root = new THREE.Group()
  root.name = 'menu::showcase'
  root.position.set(SHOWCASE_ANCHOR[0], SHOWCASE_ANCHOR[1], SHOWCASE_ANCHOR[2])
  cameraRef.add(root)

  const turntable = new THREE.Group()
  turntable.name = 'menu::turntable'
  root.add(turntable)

  const items = {}
  const clouds = {}
  for (const id of Object.keys(SHOWCASE_ITEMS)) {
    const spec = SHOWCASE_ITEMS[id]
    const asset = levelRef.getAsset(spec.asset)
    if (!asset || !asset.parts.length) continue
    const holder = new THREE.Group()
    holder.name = 'menu::weapon::' + id
    const inner = new THREE.Group()
    inner.rotation.y = spec.compensation
    for (const part of asset.parts) inner.add(new THREE.Mesh(part.geometry, part.material))
    holder.add(inner)
    holder.updateMatrixWorld(true)
    // Rotate about the bounding-box centre so the weapon never swings out of the right-foreground frame.
    const center = new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3())
    inner.position.sub(center)
    holder.scale.setScalar(spec.scale)
    holder.rotation.set(spec.pitch, 0, spec.roll)
    // S08 rev1：逐武器 Y 向微调（转台只绕 Y 轴旋转，Y 偏移对全角度成立，不引入逐帧计算）
    holder.position.y = spec.offsetY || 0
    holder.updateMatrixWorld(true)
    clouds[id] = buildCalloutCloud(holder)
    holder.visible = false
    turntable.add(holder)
    items[id] = holder
  }

  const keyLight = new THREE.PointLight(SHOWCASE_LIGHTS.key.color, 0, SHOWCASE_LIGHTS.key.distance, 2)
  keyLight.name = 'light::menu_key'
  keyLight.position.set(...SHOWCASE_LIGHTS.key.position)
  const rimLight = new THREE.PointLight(SHOWCASE_LIGHTS.rim.color, 0, SHOWCASE_LIGHTS.rim.distance, 2)
  rimLight.name = 'light::menu_rim'
  rimLight.position.set(...SHOWCASE_LIGHTS.rim.position)
  root.add(keyLight, rimLight)

  prepareFirstPersonViewmodel(root)

  const state = {
    root,
    turntable,
    items,
    clouds,
    keyLight,
    rimLight,
    currentId: 'prism',
    yaw: 0,
    spin: SHOWCASE_SPIN,
    active: false,
    select(id) {
      if (items[id]) state.currentId = id
      for (const key of Object.keys(items)) items[key].visible = state.active && key === state.currentId
      return state.currentId
    },
    setActive(active) {
      state.active = active
      keyLight.intensity = active ? SHOWCASE_LIGHTS.key.intensity : 0
      rimLight.intensity = active ? SHOWCASE_LIGHTS.rim.intensity : 0
      state.select(state.currentId)
    }
  }
  return state
}

export async function bootFpsGame({
  stageCanvas = document.getElementById('stage'),
  screenFxCanvas = document.getElementById('combat-screen-fx'),
  uiRoot = document.getElementById('ui-root'),
  levelLayout = {},
  presetFile = null,
  budgetTier = 'base'
} = {}) {
  let rafId = 0
  let lastMs = 0
  let accumulator = 0
  let lastWaveState = ''
  let lastHitBucket = 0
  let lastHpRounded = -1
  let dashCode = 'KeyQ'
  let interactCode = 'KeyE'
  let prewarming = false

  try {
    const [layoutDoc, presetDoc, shotsDoc] = await Promise.all([
      levelLayout && Object.keys(levelLayout).length
        ? Promise.resolve(levelLayout)
        : loadJson(new URL('../../../design/level_layout.json', import.meta.url)),
      presetFile ? Promise.resolve(presetFile) : loadJson(new URL('./render/lookdev_preset.json', import.meta.url)),
      loadJson(new URL('../../../design/golden_shots.json', import.meta.url))
    ])
    const layout = layoutDoc || {}
    shots = (shotsDoc?.shots || []).slice(0, 8)

    level = await buildLevelScene({ layout, actors: true })

    camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / Math.max(1, window.innerHeight), DEFAULT_NEAR, FAR)
    level.scene.add(camera)
    // The foundation's default local probe is captured at the mount camera position, so pose it on
    // the open south approach looking at the tourbillon before mounting Lookdev.
    camera.position.set(0, 1.7, 9)
    camera.lookAt(0, 4, 0)
    camera.updateMatrixWorld(true)

    // S05: the menu weapon showcase (incl. its 2 resident point lights) must exist before Lookdev
    // mounts, so the light count never changes at runtime.
    showcase = createMenuShowcase(level, camera)

    const mounted = await mountFpsLookdev({
      canvas: stageCanvas,
      scene: level.scene,
      camera,
      bindings: level.bindings,
      presetFile: presetDoc,
      width: window.innerWidth,
      height: window.innerHeight,
      budgetTier
    })
    renderer = mounted.renderer
    view = mounted.view
    budget = mounted.budget
    preset = mounted.preset

    const viewmodelRoot = level.attachViewmodel(camera)
    if (viewmodelRoot) {
      prepareFirstPersonViewmodel(viewmodelRoot)
      viewmodelRoot.visible = false
    }

    const screenFx = createScreenFx({ canvas: screenFxCanvas, stageCanvas, baseFov: BASE_FOV })
    screenFxRef = screenFx
    vfx = createVfxSystem({
      scene: level.scene,
      camera,
      stageCanvas,
      screenFx,
      chainPoints: level.getPrismSpots(),
      floorY: level.bindings.floor
    })
    const viewmodelRig = level.getViewmodel()
    if (viewmodelRig) vfx.setBladeTarget(viewmodelRig.slots[2].holder)
    // Prewarm VFX + ScreenFX shaders/textures during boot to eliminate first-shot compilation stall
    vfx.prewarm?.(renderer, camera)
    screenFx.prewarm?.(stageCanvas)
    audio = createAudioEngine()
    audio.installUnlock()

    /* ---------------------------------------------------------------- S08 · analytic collision world */
    const assetLoader = createAssetLoader()
    const collisionGlb = await assetLoader.loadCollisionWorld()
    for (let i = 0; i < collisionGlb.wallBoxes.length; i++) {
      collisionGlb.wallBoxes[i].name = collisionGlb.coverMeshes[i].name
    }
    const halfExtent = Number(layout.playable_interior_half_extent_m) || 26.6
    collision = createCollisionWorld({
      layout,
      floorY: level.bindings.floor,
      // The playable interior is a square (inner wall faces at +-halfExtent), so the circular failsafe
      // uses the corner diagonal: it must never clip the four corners.
      caseRadius: Math.hypot(halfExtent, halfExtent) + 1,
      glbBoxes: collisionGlb.wallBoxes,
      shotBoxes: level.shotBoxes,
      // level.colliders duplicates the col_occ_p1..p4 deck slabs already present in collision.glb.
      levelColliders: []
    })

    /* ---------------------------------------------------------------- S08 · player */
    let hadLock = false
    player = createPlayerController({
      camera,
      domElement: stageCanvas,
      collision,
      spawn: layout?.spawns?.player?.position || [0, 0, 24.5],
      spawnYaw: 0,
      sensitivity: 1,
      onLockChange: locked => {
        if (locked) {
          hadLock = true
          return
        }
        // Losing a lock we actually held means the player pressed Esc: freeze the run.
        if (screenState === 'playing' && hadLock) transition('paused')
      }
    })
    const playerRef = { position: player.position, velocity: player.velocity, grounded: true }

    /* ---------------------------------------------------------------- S08 · enemies */
    enemies = createEnemyManager({
      scene: level.scene,
      vfx,
      audio,
      collision,
      level,
      assetBase: 'assets/models/',
      floorY: level.bindings.floor,
      onPlayerHit: hit => applyPlayerDamage(hit),
      onEnemyKilled: info => onEnemyKilled(info),
      onBossPhase: (unit, next) => onBossPhase(unit, next),
      onBossSpawn: unit => onBossSpawn(unit),
      onShieldBreak: unit => {
        if (!prewarming) audio.playSpatialSfx('armor_break', unit.position, 0.95)
      }
    })
    await enemies.load()

    /* ---------------------------------------------------------------- S08 · weapons */
    weapons = createWeaponSystem({
      camera,
      vfx,
      audio,
      screenFx,
      level,
      collision,
      enemies,
      player,
      floorY: level.bindings.floor,
      onParry: () => {
        showBanner({ kicker: 'ESCAPEMENT MOMENT', headline: '擒纵时刻', subline: '折光链伤害 +50% · 1.5 秒', tone: 'warning', durationMs: 1800 })
      },
      onMeleeKill: (unit, kind) => {
        if (kind !== 'blade') return
        const gain = weapons.getTunings().blade === 'blade_exec' ? 18 : 12
        playerArmor = Math.min(MAX_ARMOR, playerArmor + gain)
        weapons.addAmmo(1, 0)
      },
      onMeshHit: (object, point) => {
        vfx.onImpact({
          position: point,
          normal: _stressUp,
          surface: object?.userData?.surface || 'crystal',
          crit: Boolean(object?.userData?.weakpoint),
          chain: false,
          scale: 0.8,
          floorY: level.bindings.floor
        })
      }
    })

    /* ---------------------------------------------------------------- S08 · six-wave director */
    waves = createWaveManager({
      scene: level.scene,
      enemies,
      layout,
      player,
      vfx,
      audio,
      floorY: level.bindings.floor,
      onBanner: payload => showBanner(payload),
      onMusic: state => audio.setCombatMusicState(state, 1.0),
      onPickup: kind => onPickup(kind),
      onVictory: () => transition('victory'),
      onDefeat: () => transition('defeat'),
      onWaveChange: () => {}
    })

    /* ---------------------------------------------------------------- S05 · S04 actor stage (golden shots) */
    const actorStage = level.actors
    const actorLights = []
    const actorExtras = []
    if (actorStage) {
      for (const child of actorStage.root.children) {
        if (child.isLight) {
          actorLights.push({ light: child, intensity: child.intensity })
        } else if (child !== actorStage.boss && !actorStage.swarm.some(entry => entry.group === child)) {
          actorExtras.push(child)
        }
      }
    }
    // The S04 hero actors are staged for the menu / golden shots only. During a run they are hidden,
    // but the two boss point lights stay visible and only drop to intensity 0 (no NUM_POINT_LIGHTS recompile).
    setActorsVisible = flag => {
      if (!actorStage) return
      if (actorStage.boss) actorStage.boss.visible = flag
      for (let i = 0; i < actorStage.swarm.length; i++) actorStage.swarm[i].group.visible = flag
      for (let i = 0; i < actorExtras.length; i++) actorExtras[i].visible = flag
      for (let i = 0; i < actorLights.length; i++) actorLights[i].light.intensity = flag ? actorLights[i].intensity : 0
    }

    /* ---------------------------------------------------------------- HUD frame data (zero allocation) */
    const combat = {
      banner: { visible: false, kicker: '', headline: '', subline: '', tone: 'info', remainingMs: 0, version: 0 },
      skills: [
        { id: 'chain', binding: 'Q', icon: 'bolt', label: '折光链', state: 'ready', remainingMs: 0, totalMs: 2500, chargeRatio: 0 },
        { id: 'lock', binding: 'E', icon: 'shield', label: '擒纵锁', state: 'ready', remainingMs: 0, totalMs: WIND_COOLDOWN_MS, chargeRatio: 0 },
        { id: 'moment', binding: 'F', icon: 'cog', label: '擒纵时刻', state: 'ready', remainingMs: 0, totalMs: MOMENT_TOTAL_MS, chargeRatio: 0 }
      ],
      chain: { charge: 0, segments: 0, active: false },
      hits: [],
      hitsVersion: 0
    }
    const hudFrame = {
      nowMs: 0,
      hp: MAX_HP,
      maxHp: MAX_HP,
      armor: MAX_ARMOR,
      maxArmor: MAX_ARMOR,
      weaponId: 'prism',
      ammo: 6,
      reserve: 36,
      primaryAmmo: 6,
      primaryReserve: 36,
      reloading: false,
      ads: false,
      spread: 0.45,
      hitConfirm: false,
      hitCrit: false,
      heat: 0,
      locked: false,
      headingDeg: 0,
      boss: waves.bossHud,
      banner: combat.banner,
      wave: waves.wave,
      mainspring: waves.mainspring,
      kills: waves.kills,
      killsVersion: 0,
      killsTtlMs: waves.killTtlMs,
      skills: combat.skills,
      chain: combat.chain,
      hits: combat.hits,
      hitsVersion: 0
    }

    /* ---------------------------------------------------------------- S08 · run events */
    function showBanner(payload) {
      if (prewarming || !payload) return
      const b = combat.banner
      b.visible = true
      b.kicker = payload.kicker || ''
      b.headline = payload.headline || ''
      b.subline = payload.subline || ''
      b.tone = payload.tone || 'info'
      b.remainingMs = payload.durationMs || 3000
      b.version += 1
    }

    function pushHit(angleDeg, kind) {
      if (combat.hits.length >= MAX_HITS) combat.hits.shift()
      combat.hits.push({ angleDeg, spanDeg: 38, intensity: 1, kind: kind || 'damage', ttl: HIT_FADE_SEC })
      combat.hitsVersion += 1
    }

    function applyPlayerDamage(hit) {
      if (prewarming || screenState !== 'playing' || qaGodMode || !hit) return
      const dmg = Math.max(0, Number(hit.damage) || 0)
      if (dmg <= 0) return
      const soak = Math.min(playerArmor, dmg * 0.6)
      playerArmor = Math.max(0, playerArmor - soak)
      playerHp = Math.max(0, playerHp - (dmg - soak))
      lastDamageAt = simClock
      const yaw = player.getYaw()
      const dx = hit.x - player.position.x
      const dz = hit.z - player.position.z
      const forward = dx * -Math.sin(yaw) + dz * -Math.cos(yaw)
      const right = dx * Math.cos(yaw) + dz * -Math.sin(yaw)
      const angleRad = Math.atan2(right, forward)
      vfx.onPlayerDamaged({ angleRad, severity: Math.min(1, dmg / 22), hpRatio: playerHp / MAX_HP })
      screenFx.setHealthRatio(playerHp / MAX_HP)
      pushHit((angleRad * 180) / Math.PI, hit.kind === 'shockwave' || hit.kind === 'domain' ? 'threat' : 'damage')
      audio.playSpatialSfx('player_damage', null, 0.72)
      if (hit.unit && hit.unit.position) audio.playSpatialSfx('enemy_fire', hit.unit.position, 0.8)
      if (playerHp <= 0) {
        waves.fail('hp')
        transition('defeat')
      }
    }

    function onEnemyKilled(info) {
      if (prewarming || !info || !info.unit) return
      const unit = info.unit
      waves.onEnemyKilled(unit, info, frameNowMs)
      if (info.crit) audio.playSpatialSfx('headshot_crit', unit.position, 0.9)
      if (unit.isBoss) {
        audio.playExplosion(unit.position, 1.0)
        audio.playBossRoar(unit.position, 0.9)
      } else {
        audio.playSpatialSfx('kill_confirm', unit.position, 0.85)
        audio.playSpatialSfx('explosion', unit.position, 0.55)
      }
    }

    function onBossPhase(unit, next) {
      if (prewarming || next === 0) return
      if (Number.isInteger(next)) {
        showBanner({
          kicker: 'PHASE ' + next + ' / 3',
          headline: next === 2 ? '低空掠地冲撞' : next === 3 ? '连锁电弧 · 终局' : '发条女皇',
          subline: next === 2 ? '蓄力窗暴露红宝石胸腔核心' : next === 3 ? '核心永久暴露 · 全力输出' : '',
          tone: 'danger',
          durationMs: 3600
        })
      } else {
        showBanner({ kicker: 'WINGS SHATTERED', headline: '翼膜击穿 · 失衡坠地', subline: '核心暴露 4 秒', tone: 'warning', durationMs: 3200 })
      }
    }

    function onBossSpawn() {
      if (prewarming) return
      audio.playUi('ui_alert', 0.85)
    }

    function onPickup(kind) {
      if (kind === 'ammo') {
        weapons.addAmmo(6, 24)
        audio.playSpatialSfx('objective', null, 0.7)
      } else if (kind === 'armor') {
        playerArmor = Math.min(MAX_ARMOR, playerArmor + 25)
        playerHp = Math.min(MAX_HP, playerHp + 10)
        audio.playSpatialSfx('objective', null, 0.7)
      } else if (kind === 'rewind') {
        weapons.refill()
        playerArmor = MAX_ARMOR
        audio.playUi('ui_confirm', 0.9)
      }
    }

    function updateVitals(dt) {
      if (playerArmor < MAX_ARMOR && simClock - lastDamageAt > ARMOR_REGEN_DELAY) {
        playerArmor = Math.min(MAX_ARMOR, playerArmor + ARMOR_REGEN_RATE * dt)
      }
      const hpRounded = Math.round(playerHp)
      if (hpRounded !== lastHpRounded) {
        lastHpRounded = hpRounded
        screenFx.setHealthRatio(playerHp / MAX_HP)
      }
      let bucket = 0
      for (let i = combat.hits.length - 1; i >= 0; i--) {
        const h = combat.hits[i]
        h.ttl -= dt
        if (h.ttl <= 0) {
          combat.hits.splice(i, 1)
          combat.hitsVersion += 1
          continue
        }
        h.intensity = Math.min(1, h.ttl / HIT_FADE_SEC)
        const b = Math.round(h.intensity * 20)
        if (b > bucket) bucket = b
      }
      if (bucket !== lastHitBucket) {
        lastHitBucket = bucket
        combat.hitsVersion += 1
      }
    }

    /* ---------------------------------------------------------------- S07 · player action audio */
    let stepDistance = 0
    let stepPrevInit = false
    let lastGrounded = true
    let lastSliding = false
    let dashArmed = true
    const _stepPrev = new THREE.Vector3()

    /** Surface under the feet, straight from the analytic collision world (zero mesh raycasts). */
    function surfaceUnderPlayer() {
      const p = player.position
      const hit = collision.raycast(p.x, p.y + 0.6, p.z, 0, -1, 0, 1.8)
      if (!hit) return 'metal'
      return hit.surface === 'crystal' || hit.surface === 'wet' ? hit.surface : 'metal'
    }

    function updatePlayerAudio(moveState, dt) {
      if (!moveState) return
      const p = player.position
      if (!stepPrevInit) {
        _stepPrev.copy(p)
        stepPrevInit = true
      }
      const dx = p.x - _stepPrev.x
      const dz = p.z - _stepPrev.z
      const dy = p.y - _stepPrev.y
      _stepPrev.copy(p)
      const horiz = Math.sqrt(dx * dx + dz * dz)
      const speed = dt > 0 ? horiz / dt : 0

      if (moveState.grounded && !lastGrounded) audio.playSpatialSfx('land', null, 0.55)
      else if (!moveState.grounded && lastGrounded && dy > 0.01) audio.playSpatialSfx('jump', null, 0.5)
      lastGrounded = moveState.grounded

      if (moveState.sliding && !lastSliding) audio.playSpatialSfx('slide', null, 0.7)
      lastSliding = moveState.sliding

      if (!moveState.sliding && speed > 11.5 && dashArmed) {
        audio.playSpatialSfx('dash', null, 0.6)
        dashArmed = false
      } else if (speed < 9.5) {
        dashArmed = true
      }

      if (moveState.grounded && !moveState.sliding && speed > 1.2) {
        stepDistance += horiz
        if (stepDistance >= (moveState.sprinting ? 2.6 : 2.1)) {
          stepDistance = 0
          audio.playFootstep(surfaceUnderPlayer(), moveState.sprinting ? 0.55 : 0.42)
        }
      } else if (speed <= 0.4) {
        stepDistance = 0
      }
    }

    /* ---------------------------------------------------------------- S07 · H01 UI mechanical key / hover feedback */
    let lastUiHoverAt = 0
    function onUiPress() {
      audio.playUi('ui_click', 0.55)
    }
    function onUiHover(e) {
      const now = performance.now()
      if (now - lastUiHoverAt < 60) return
      const target = e.target
      if (!target || typeof target.closest !== 'function') return
      if (!target.closest('.h01-btn, .h01-seg-tab, .h01-opt-card, .h01-keybind, .h01-slider')) return
      lastUiHoverAt = now
      audio.playUi('ui_hover', 0.42)
    }
    function installUiAudio() {
      if (!uiRoot) return
      uiRoot.addEventListener('pointerdown', onUiPress, true)
      uiRoot.addEventListener('pointerover', onUiHover, true)
    }

    function applyMenuCamera() {
      camera.position.set(MENU_CAMERA.position[0], MENU_CAMERA.position[1], MENU_CAMERA.position[2])
      camera.lookAt(MENU_CAMERA.target[0], MENU_CAMERA.target[1], MENU_CAMERA.target[2])
      if (camera.fov !== MENU_CAMERA.fov) {
        camera.fov = MENU_CAMERA.fov
        camera.updateProjectionMatrix()
      }
      if (camera.near !== DEFAULT_NEAR) {
        camera.near = DEFAULT_NEAR
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
    }

    /**
     * S08 rev1：把当前展示武器「转轴左半扫掠最高点」与「转轴右半扫掠最高点」（真实顶点投影）推给 HUD 引线标注。
     * 两条引线分别只在自己的半区内活动、且恒在各自最高点之上，因此任何转台角度都不压枪体，
     * 也不会与中央陀飞轮圆球 / 左轨 UI / 右上情报卡 / 右下托盘打架。
     * 纯数值计算：复用相机 / holder 矩阵，零分配。
     */
    function updateMenuCalloutAnchors() {
      const holder = showcase.items[showcase.currentId]
      const cloud = showcase.clouds[showcase.currentId]
      if (!holder || !cloud) return
      camera.updateMatrixWorld()
      holder.updateWorldMatrix(true, false)
      calloutMatrix.multiplyMatrices(camera.matrixWorldInverse, holder.matrixWorld)
      const m = calloutMatrix.elements
      const p = camera.projectionMatrix.elements
      const W = window.innerWidth
      const H = window.innerHeight
      // 转轴（holder 原点）屏幕 x：左 / 右半区边界
      const ocw = p[3] * m[12] + p[7] * m[13] + p[11] * m[14] + p[15]
      if (ocw <= 1e-6) return
      const pivotX = (((p[0] * m[12] + p[4] * m[13] + p[8] * m[14] + p[12]) / ocw) * 0.5 + 0.5) * W
      let leftX = pivotX
      let leftY = Infinity
      let rightX = pivotX
      let rightY = Infinity
      for (let i = 0; i < cloud.length; i += 3) {
        const cx = m[0] * cloud[i] + m[4] * cloud[i + 1] + m[8] * cloud[i + 2] + m[12]
        const cy = m[1] * cloud[i] + m[5] * cloud[i + 1] + m[9] * cloud[i + 2] + m[13]
        const cz = m[2] * cloud[i] + m[6] * cloud[i + 1] + m[10] * cloud[i + 2] + m[14]
        const cw = p[3] * cx + p[7] * cy + p[11] * cz + p[15]
        if (cw <= 1e-6) continue
        const sx = (((p[0] * cx + p[4] * cy + p[8] * cz + p[12]) / cw) * 0.5 + 0.5) * W
        const sy = (1 - (((p[1] * cx + p[5] * cy + p[9] * cz + p[13]) / cw) * 0.5 + 0.5)) * H
        if (sx <= pivotX) {
          if (sy < leftY) {
            leftY = sy
            leftX = sx
          }
        } else if (sy < rightY) {
          rightY = sy
          rightX = sx
        }
      }
      if (leftY === Infinity || rightY === Infinity) return
      const k = H / 1080
      hud.setMenuCalloutAnchors(leftX, leftY - CALLOUT_GAP * k, rightX, rightY - CALLOUT_GAP * k)
    }

    function applyRuntimeConfig(cfg) {
      if (!cfg) return
      const settings = cfg.settings
      if (settings) {
        audio.setVolumes(settings.masterVolume, settings.musicVolume)
        player.setSensitivity(Number(settings.sensitivity) || 1)
      }
      if (screenState !== 'playing' && screenState !== 'paused') waves.setDifficulty(cfg.difficulty)
      weapons.setTunings(cfg.tunings)
      const index = WEAPON_SLOTS.findIndex(w => w.id === cfg.weaponSlot)
      if (index >= 0) weapons.switchWeapon(index)
      showcase.select(cfg.weaponSlot)
      const binds = cfg.keybinds
      dashCode = (binds && binds.dash) || 'KeyQ'
      interactCode = (binds && binds.interact) || 'KeyE'
    }

    function resetRun() {
      hudOverride = false
      lastWaveState = ''
      lastHitBucket = 0
      lastHpRounded = -1
      playerHp = MAX_HP
      playerArmor = MAX_ARMOR
      lastDamageAt = -999
      simClock = 0
      accumulator = 0
      stepDistance = 0
      stepPrevInit = false
      lastGrounded = true
      lastSliding = false
      dashArmed = true
      player.reset()
      weapons.reset()
      enemies.reset()
      waves.reset()
      vfx.reset()
      screenFx.reset()
      screenFx.setHealthRatio(1)
      combat.hits.length = 0
      combat.hitsVersion += 1
      combat.banner.visible = false
      combat.banner.remainingMs = 0
      combat.banner.version += 1
      lastViewmodelId = ''
    }

    beginRun = requestLock => {
      // Reset first, then re-apply the menu config: `weapons.reset()` snaps the active slot back to
      // the prism shotgun, so applying the config afterwards is what makes the S05 menu weapon
      // preselection (and its tunings) actually carry into the run.
      resetRun()
      applyRuntimeConfig(hud.getConfig())
      waves.start()
      transition('playing')
      if (requestLock) player.requestLock()
    }

    /* ---------------------------------------------------------------- S05 HUD controller */
    hud = createHudController({
      root: uiRoot,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      onStart: () => {
        audio.unlock()
        audio.playUi('ui_confirm', 0.9)
        beginRun(true)
      },
      onResume: () => {
        audio.unlock()
        audio.playUi('ui_back', 0.7)
        player.requestLock()
        transition('playing')
      },
      onRestart: () => {
        audio.unlock()
        audio.playUi('ui_confirm', 0.8)
        beginRun(true)
      },
      onReturnMenu: () => {
        audio.playUi('ui_back', 0.7)
        transition('menu')
      },
      onAbort: () => {
        audio.playUi('ui_back', 0.7)
        waves.fail('abort')
        transition('defeat')
      },
      onPause: () => {
        audio.playUi('pause_open', 0.8)
        if (screenState === 'playing') transition('paused')
      },
      onWeaponPreview: id => {
        audio.playUi('ui_hover', 0.45)
        showcase.select(id)
      },
      onWeaponSwitch: id => {
        audio.playSpatialSfx('weapon_switch', null, 0.8)
        const index = WEAPON_SLOTS.findIndex(w => w.id === id)
        if (index >= 0) weapons.switchWeapon(index)
        showcase.select(id)
      },
      onConfigChange: cfg => {
        applyRuntimeConfig(cfg)
      }
    })

    applyHudPatch = patch => {
      if (!patch || typeof patch !== 'object') return null
      hudOverride = true
      for (const key of Object.keys(patch)) {
        const value = patch[key]
        if (key === 'hp') {
          playerHp = Math.max(0, Math.min(MAX_HP, Number(value) || 0))
        } else if (key === 'armor') {
          playerArmor = Math.max(0, Math.min(MAX_ARMOR, Number(value) || 0))
        } else if (key === 'wave') {
          Object.assign(waves.wave, value)
        } else if (key === 'mainspring') {
          Object.assign(waves.mainspring, value)
        } else if (key === 'boss') {
          Object.assign(waves.bossHud, value)
        } else if (key === 'banner') {
          Object.assign(combat.banner, value)
        } else if (key === 'chain') {
          Object.assign(combat.chain, value)
        } else if (key === 'skills') {
          if (Array.isArray(value)) {
            for (let i = 0; i < value.length && i < combat.skills.length; i++) Object.assign(combat.skills[i], value[i])
          }
        } else if (key === 'kills') {
          waves.kills.length = 0
          if (Array.isArray(value)) for (let i = 0; i < value.length; i++) waves.kills.push(value[i])
        } else if (key === 'hits') {
          combat.hits.length = 0
          if (Array.isArray(value)) for (let i = 0; i < value.length; i++) combat.hits.push(value[i])
          combat.hitsVersion += 1
        } else if (key === 'hitsVersion') {
          combat.hitsVersion = Number(value) || 0
        }
      }
      hudFrame.killsVersion = waves.killsVersion
      hudFrame.hitsVersion = combat.hitsVersion
      hud.updateHud(hudFrame)
      return hud.getAudit()
    }

    applyShowcasePatch = patch => {
      if (!patch || typeof patch !== 'object') return null
      if (typeof patch.spin === 'number') showcase.spin = patch.spin
      if (typeof patch.yaw === 'number') {
        showcase.yaw = patch.yaw
        showcase.turntable.rotation.y = showcase.yaw
      }
      if (typeof patch.weaponId === 'string') showcase.select(patch.weaponId)
      return { currentId: showcase.currentId, yaw: showcase.yaw, spin: showcase.spin }
    }

    applyMenuCameraPatch = (position, target, fov) => {
      if (Array.isArray(position) && position.length === 3) MENU_CAMERA.position = position.slice()
      if (Array.isArray(target) && target.length === 3) MENU_CAMERA.target = target.slice()
      if (typeof fov === 'number') MENU_CAMERA.fov = fov
      if (screenState === 'menu') applyMenuCamera()
      return { position: MENU_CAMERA.position.slice(), target: MENU_CAMERA.target.slice(), fov: MENU_CAMERA.fov }
    }

    transition = next => {
      // Leaving a live run for the menu must clear every entity / pool so nothing lingers on screen.
      if (next === 'menu' && waves && waves.state !== 'idle') resetRun()
      screenState = next
      photoMode = false
      const overlay = document.getElementById('combat-screen-fx')
      if (overlay) overlay.style.visibility = ''
      const isMenu = next === 'menu'
      const isPlaying = next === 'playing'
      if (viewmodelRoot) viewmodelRoot.visible = isPlaying
      showcase.setActive(isMenu)
      if (isMenu) {
        applyMenuCamera()
        showcase.select(hud.getConfig().weaponSlot)
      } else if (camera.fov !== BASE_FOV) {
        camera.fov = BASE_FOV
        camera.updateProjectionMatrix()
      }
      setActorsVisible(!isPlaying && next !== 'paused')
      player.setInputEnabled(isPlaying)
      if (!isPlaying) {
        weapons.setTriggerHeld(false)
        weapons.setAltHeld(false)
        waves.setInteractHeld(false)
      }
      hud.setScreenState(next)
      // S07 · screen state drives the 6-state BGM and the paused low-pass duck
      if (next === 'menu') {
        audio.startAmbience()
        audio.setCombatMusicState('explore', 1.4)
      } else if (next === 'playing') {
        audio.setCombatMusicState(enemies.aliveCount() > 0 ? 'combat' : 'alert', 1.0)
      } else if (next === 'paused') {
        audio.playUi('pause_open', 0.7)
      } else if (next === 'victory') {
        audio.setCombatMusicState('victory', 0.9)
        audio.playUi('objective', 0.8)
      } else if (next === 'defeat') {
        audio.setCombatMusicState('defeat', 0.9)
      }
      audio.setPaused(next === 'paused')
      view.setPaused(next === 'paused' || next === 'victory' || next === 'defeat')
      if (next !== 'playing' && typeof document !== 'undefined' && document.pointerLockElement) {
        document.exitPointerLock?.()
      }
    }

    function onResize() {
      const w = window.innerWidth
      const h = Math.max(1, window.innerHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      view.resize(w, h, dpr)
      hud.resize(dpr)
    }

    function onMouseDown(e) {
      if (screenState !== 'playing') return
      if (e.button === 0) {
        weapons.triggerPrimary(null)
        weapons.setTriggerHeld(true)
      } else if (e.button === 2) {
        weapons.setAltHeld(true)
      }
    }

    function onMouseUp(e) {
      if (e.button === 0) weapons.setTriggerHeld(false)
      else if (e.button === 2) weapons.setAltHeld(false)
    }

    function onContextMenu(e) {
      if (screenState === 'playing') e.preventDefault()
    }

    function onKeyDown(e) {
      if (e.code === 'Escape') {
        if (screenState === 'playing') transition('paused')
        else if (screenState === 'paused') {
          player.requestLock()
          transition('playing')
        }
        return
      }
      if (screenState !== 'playing') return
      if (e.code === 'Digit1') weapons.switchWeapon(0)
      else if (e.code === 'Digit2') weapons.switchWeapon(1)
      else if (e.code === 'Digit3') weapons.switchWeapon(2)
      else if (e.code === 'KeyR') weapons.startReload()
      else if (e.code === 'KeyF') weapons.triggerMelee()
      else if (e.code === interactCode) waves.setInteractHeld(true)
      else if (e.code === dashCode && dashCode !== 'KeyQ') player.requestDash()
    }

    function onKeyUp(e) {
      if (e.code === interactCode) waves.setInteractHeld(false)
    }

    window.addEventListener('resize', onResize)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)

    /**
     * S06 / S08 · Real-render VFX + gameplay prewarm — MUST complete before `booted = true`.
     *
     * `renderer.compile()` during boot is NOT sufficient: Lookdev draws the scene through its own
     * HDR render target, so every pooled VFX / viewmodel / actor material still compiles a *different*
     * program variant on its first real draw. This drives one real burst of every action, every
     * registered gameplay effect, one of each enemy type and one pooled pickup through the
     * authoritative `view.render()` path, then hard-resets every pool / channel / director so no
     * residue can ever reach the menu.
     */
    function prewarmCombatVfx() {
      if (!view || !camera || !vfx || !level) return
      const rig = level.getViewmodel ? level.getViewmodel() : null
      const savedPos = camera.position.clone()
      const savedQuat = camera.quaternion.clone()
      const savedFov = camera.fov
      const savedNear = camera.near
      const savedSlot = rig ? rig.active : 0
      const viewW = window.innerWidth
      const viewH = Math.max(1, window.innerHeight)
      const clock0 = performance.now()
      const floorY = level.bindings.floor
      const prewarmNodes = [new THREE.Vector3(), new THREE.Vector3()]
      const prewarmTargets = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
      const draw = tMs => {
        view.render(tMs / 1000)
        screenFx.renderOverlay(viewW, viewH, stageCanvas)
      }
      prewarming = true
      try {
        // Combat pose (real player spawn) so the viewmodel and every pooled mesh land in frame.
        player.applyToCamera(null)
        camera.updateMatrixWorld(true)
        if (viewmodelRoot) viewmodelRoot.visible = true

        // 1) all three real S03 first-person viewmodels (prism / nailer / blade)
        for (let i = 0; i < 3; i++) {
          level.setViewmodelWeapon(i)
          level.updateViewmodel(0, null)
          camera.updateMatrixWorld(true)
          draw(clock0 + i * 16)
        }
        level.setViewmodelWeapon(0)
        level.updateViewmodel(0, null)
        camera.updateMatrixWorld(true)

        // 2) one real burst of every action (fire / impact / crit chain / melee / skill / damage / movement)
        camera.getWorldDirection(_stressDir)
        _stressMuzzle.copy(camera.position).addScaledVector(_stressDir, 0.9)
        _stressMuzzle.y -= 0.12
        _stressEject.copy(_stressMuzzle).addScaledVector(_stressUp, 0.05)
        _stressTarget.copy(camera.position).addScaledVector(_stressDir, 9)
        _stressTarget.y = Math.max(floorY + 0.1, _stressTarget.y)
        vfx.onWeaponFire({ weaponId: 'prism', muzzlePos: _stressMuzzle, muzzleQuat: camera.quaternion, targetPos: _stressTarget, ejectPos: _stressEject, hit: true })
        vfx.onWeaponFire({ weaponId: 'nailer', muzzlePos: _stressMuzzle, muzzleQuat: camera.quaternion, targetPos: _stressTarget, ejectPos: _stressEject, hit: true })
        vfx.onImpact({ position: _stressTarget, normal: _stressUp, surface: 'crystal', crit: true, chain: true })
        vfx.onImpact({ position: _stressTarget, normal: _stressUp, surface: 'metal', crit: false, chain: false })
        vfx.onMeleeSlash({ origin: _stressMuzzle, direction: _stressDir, hit: true, hitPoint: _stressTarget })
        vfx.onSkillShockwave({ position: _stressTarget, radius: 6, distanceToPlayer: 6 })
        vfx.onPlayerDamaged({ angleRad: 0.6, severity: 0.85, hpRatio: 0.2 })
        vfx.onMovement({ sprinting: true, sliding: true, strafeSign: 1, speedIntensity: 1 })

        // 3) every gameplay-registered effect (GUN28 / FBK07 / AUR01 / AUR02 / BEM19 / BEM07 / SCN04 / EXP01 / SHK01 / SHK03)
        _prewarmNode.copy(camera.position).addScaledVector(_stressDir, 6)
        _prewarmNode.y = Math.max(floorY + 1.2, _prewarmNode.y)
        _prewarmGroup.position.copy(_prewarmNode)
        level.scene.add(_prewarmGroup)
        prewarmNodes[0].copy(_prewarmNode)
        prewarmNodes[1].copy(_stressTarget)
        for (let i = 0; i < 3; i++) prewarmTargets[i].copy(_stressTarget)
        vfx.triggerEffect('AUR01', { variant: 'hex_dome_hit', target: _prewarmGroup, radius: 1.2, duration: 0.5 })
        vfx.triggerEffect('AUR02', { variant: 'aegis_cyan_break', target: _prewarmGroup, radius: 1.4, duration: 0.5 })
        vfx.triggerEffect('BEM19', { variant: 'chain_jump', nodes: prewarmNodes, duration: 0.4 })
        vfx.triggerEffect('SCN04', { variant: 'aoe_circle_warn', position: _prewarmNode, normal: _stressUp, radius: 2.4, duration: 0.5 })
        vfx.triggerEffect('EXP01', { variant: 'fuel_blast', position: _prewarmNode, radius: 2.2 })
        vfx.triggerEffect('SHK01', { variant: 'energy_refract', position: _prewarmNode, normal: _stressUp, radius: 3 })
        vfx.triggerEffect('SHK03', { variant: 'concrete_urban_wave', position: _prewarmNode, normal: _stressUp, radius: 3 })
        vfx.triggerEffect('GUN28', { variant: 'crystal_split', position: _stressMuzzle, target: _stressTarget, distance: 9 })
        vfx.triggerEffect('FBK07', { variant: 'chrono_gold_focus', position: _prewarmNode, duration: 0.4, slowMoScale: 1 })
        vfx.triggerEffect('BEM07', { variant: 'newton_spectrum_split', origin: _stressMuzzle, prismPosition: _prewarmNode, secondaryTargets: prewarmTargets, duration: 0.4 })

        // 4) let every pool allocate / advance and draw through the real Lookdev pipeline
        for (let i = 0; i < 8; i++) {
          screenFx.step(1 / 60)
          vfx.update(1 / 60, 1 / 60)
          draw(clock0 + 60 + i * 16)
        }

        // 5) S08 gameplay pools: one of each enemy type + their projectiles / telegraphs, and one pickup
        const px = camera.position.x
        const pz = camera.position.z
        enemies.spawn('scout', px, floorY + 3, pz - 7, {})
        enemies.spawn('hornet', px + 2, floorY + 3, pz - 8, {})
        enemies.spawn('mortar', px - 2, floorY + 5, pz - 10, {})
        enemies.spawn('brood', px + 1, floorY + 3, pz - 6, {})
        enemies.spawn('queen', px, floorY + 5, pz - 12, {})
        playerRef.grounded = true
        for (let i = 0; i < 60; i++) enemies.update(0.05, playerRef)
        for (let i = 0; i < 4; i++) {
          screenFx.step(1 / 60)
          vfx.update(1 / 60, 1 / 60)
          draw(clock0 + 220 + i * 16)
        }
        if (waves.pickups.length) {
          const pickup = waves.pickups[0]
          pickup.mesh.position.set(px, floorY + 0.8, pz - 4)
          pickup.mesh.visible = true
          draw(clock0 + 300)
          pickup.mesh.visible = false
        }
      } catch (err) {
        console.warn('[S08] combat prewarm skipped:', err)
      } finally {
        prewarming = false
        enemies.reset()
        waves.reset()
        vfx.reset()
        screenFx.reset()
        screenFx.setHealthRatio(1)
        combat.banner.visible = false
        combat.banner.remainingMs = 0
        combat.banner.version += 1
        combat.hits.length = 0
        combat.hitsVersion += 1
        // Boot prewarm hygiene: the audit counters must describe real gameplay only.
        vfx.resetAuditCounters?.()
        screenFx.resetCounters?.()
        if (rig) level.setViewmodelWeapon(savedSlot)
        if (viewmodelRoot) viewmodelRoot.visible = false
        camera.position.copy(savedPos)
        camera.quaternion.copy(savedQuat)
        camera.fov = savedFov
        camera.near = savedNear
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld(true)
        lastViewmodelId = ''
        qaSlideTimer = 0
        // Two clean frames so TAA history settles on the empty scene before the first visible frame.
        try {
          draw(clock0 + 400)
          draw(clock0 + 416)
        } catch {
          // Ignore: the regular frame loop will render immediately afterwards.
        }
      }
    }

    player.applyToCamera(null)
    applyRuntimeConfig(hud.getConfig())
    hud.updateHud(hudFrame)
    installUiAudio()
    // S07 · decode the manifest tracks off the main thread (OfflineAudioContext).
    // Awaited on purpose: the 157-track manifest must be decoded BEFORE the render loop starts.
    // Left running in the background it competes with the frame loop for the main thread — a
    // measured QA pass still had only 69/157 tracks decoded and lost ~10 ms on P95.
    try {
      await audio.loadManifest()
    } catch {
      // The game still boots when audio is unavailable.
    }
    const bootSettings = hud.getConfig().settings || {}
    audio.setVolumes(bootSettings.masterVolume, bootSettings.musicVolume)
    audio.startAmbience()
    prewarmCombatVfx()
    transition('menu')
    booted = true

    const forwardVec = new THREE.Vector3()
    const upVec = new THREE.Vector3(0, 1, 0)

    /** Writes every HUD field for this frame; pure numeric assignment, zero allocation. */
    function updateHudFrame(timestampMs) {
      hudFrame.nowMs = timestampMs
      hudFrame.killsVersion = waves.killsVersion
      hudFrame.hitsVersion = combat.hitsVersion
      if (hudOverride) return
      const ws = weapons.getSnapshot()
      hudFrame.hp = playerHp
      hudFrame.armor = playerArmor
      hudFrame.weaponId = ws.weaponId
      hudFrame.ammo = ws.ammo
      hudFrame.reserve = ws.reserve
      hudFrame.primaryAmmo = ws.primaryAmmo
      hudFrame.primaryReserve = ws.primaryReserve
      hudFrame.reloading = ws.reloading
      hudFrame.ads = ws.ads
      hudFrame.spread = ws.spread
      hudFrame.hitConfirm = ws.hitConfirm
      hudFrame.hitCrit = ws.hitCrit
      hudFrame.heat = ws.heat
      hudFrame.locked = ws.locked
      hudFrame.headingDeg = headingFromYaw(player.getYaw())

      // Skill slot 0 = dash (Q), 1 = tourbillon rewind (E), 2 = escapement moment (F)
      const dashSkill = combat.skills[0]
      const dashMs = player.getDashCooldown() * 1000
      dashSkill.state = dashMs > 0 ? 'cooldown' : 'ready'
      dashSkill.remainingMs = quantizeMs(dashMs)
      dashSkill.totalMs = player.dashCooldownTotal * 1000

      const windSkill = combat.skills[1]
      const wind = waves.wind
      if (!wind.available) {
        windSkill.state = 'cooldown'
        windSkill.remainingMs = quantizeMs(wind.cooldownMs)
        windSkill.chargeRatio = 0
      } else if (wind.inRange && wind.progress > 0) {
        windSkill.state = 'active'
        windSkill.remainingMs = quantizeMs(wind.progress * wind.holdMs)
        windSkill.chargeRatio = wind.progress
      } else {
        windSkill.state = 'ready'
        windSkill.remainingMs = 0
        windSkill.chargeRatio = 0
      }
      windSkill.totalMs = wind.holdMs

      const momentSkill = combat.skills[2]
      if (ws.momentMs > 0) {
        momentSkill.state = 'active'
        momentSkill.remainingMs = quantizeMs(ws.momentMs)
        momentSkill.chargeRatio = Math.min(1, ws.momentMs / MOMENT_TOTAL_MS)
      } else if (ws.momentCooldownMs > 0) {
        momentSkill.state = 'cooldown'
        momentSkill.remainingMs = quantizeMs(ws.momentCooldownMs)
        momentSkill.chargeRatio = 0
      } else {
        momentSkill.state = 'ready'
        momentSkill.remainingMs = 0
        momentSkill.chargeRatio = 0
      }
      momentSkill.totalMs = MOMENT_TOTAL_MS

      combat.chain.charge = ws.chainCharge
      combat.chain.segments = ws.chainSegments
      combat.chain.active = ws.chainActive
    }

    function frame(timestampMs) {
      rafId = requestAnimationFrame(frame)
      frameNowMs = timestampMs
      const wallDt = lastMs ? Math.min(0.1, (timestampMs - lastMs) / 1000) : FIXED_DT
      lastMs = timestampMs
      // S06 QA: freezing the simulation clock lets the burst capturer hold an exact T + N ms frame.
      let rawDt = qaFreeze ? 0 : wallDt
      if (qaStepFrames > 0) {
        // S06 QA: advance the frozen simulation by an exact slice so a burst frame can be held at T + N ms.
        rawDt = qaStepMs / 1000
        qaStepFrames -= 1
      }
      qaSimMs += rawDt * 1000

      const fxStep = screenFx.step(rawDt)
      const simDt = rawDt * fxStep.simScale

      if (screenState === 'playing') {
        simClock += simDt
        accumulator += simDt
        let moveState = null
        while (accumulator >= FIXED_DT) {
          moveState = player.fixedStep(FIXED_DT)
          accumulator -= FIXED_DT
        }
        playerRef.grounded = player.isGrounded()
        if (qaStress && qaStress.remaining > 0) {
          qaStress.remaining = Math.max(0, qaStress.remaining - rawDt)
          qaStress.elapsed += rawDt
          qaStress.triggers += runVfxStress(qaStress.perTick)
        }
        if (qaSlideTimer > 0) {
          // S06 QA: scripted slide burst drives the real movement feedback stack
          // (polar speed needles + FOV kick + camera bank + dash ribbon trail).
          qaSlideTimer = Math.max(0, qaSlideTimer - rawDt)
          vfx.onMovement({ sprinting: true, sliding: true, strafeSign: 1, speedIntensity: 1.0 })
        } else if (moveState) {
          vfx.onMovement(moveState)
        }

        // Authoritative frame order: camera world pose updated BEFORE weapons & VFX
        player.applyToCamera(fxStep.cameraOffset)
        camera.updateMatrixWorld(true)
        const activeWeaponId = weapons.getSnapshot().weaponId
        if (activeWeaponId !== lastViewmodelId) {
          lastViewmodelId = activeWeaponId
          const vmIndex = VIEWMODEL_INDEX[activeWeaponId]
          level.setViewmodelWeapon(vmIndex === undefined ? 0 : vmIndex)
        }
        level.updateViewmodel(simDt, fxStep.weaponRecoil)
        camera.updateMatrixWorld(true)
        weapons.update(simDt)
        enemies.update(simDt, playerRef)
        waves.update(simDt, timestampMs)
        vfx.update(simDt, rawDt)

        updatePlayerAudio(moveState, simDt)
        updateVitals(simDt)

        const waveState = waves.state
        if (waveState !== lastWaveState) {
          if (waveState === 'intermission' && lastWaveState === 'active') {
            playerHp = Math.min(MAX_HP, playerHp + WAVE_CLEAR_HEAL)
          }
          lastWaveState = waveState
        }

        if (combat.banner.visible) {
          combat.banner.remainingMs = Math.max(0, combat.banner.remainingMs - simDt * 1000)
          if (combat.banner.remainingMs <= 0) {
            combat.banner.visible = false
            combat.banner.version += 1
          }
        }

        updateHudFrame(timestampMs)
        hud.updateHud(hudFrame)
      } else if (screenState === 'menu') {
        showcase.yaw += showcase.spin * rawDt
        showcase.turntable.rotation.y = showcase.yaw
        updateMenuCalloutAnchors()
      }

      // S07 · zero-allocation listener pose + enemy wing HRTF loops (silent outside combat)
      camera.getWorldDirection(forwardVec)
      audio.updateListener(camera.position, forwardVec, upVec)
      audio.syncEnemyLoops(enemies.enemies, screenState === 'playing' ? enemies.enemies.length : 0)

      // Single authoritative Render Core B + Lookdev Mode C draw per frame
      view.render(timestampMs / 1000)
      budget.record(rawDt * 1000, !document.hidden)
      if (!photoMode) screenFx.renderOverlay(window.innerWidth, window.innerHeight, stageCanvas)
    }

    rafId = requestAnimationFrame(frame)

    function dispose() {
      if (typeof window !== 'undefined' && window.__FPS_QA__ === qaBridge) {
        delete window.__FPS_QA__
      }
      cancelAnimationFrame(rafId)
      if (uiRoot) {
        uiRoot.removeEventListener('pointerdown', onUiPress, true)
        uiRoot.removeEventListener('pointerover', onUiHover, true)
      }
      window.removeEventListener('resize', onResize)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      player.dispose()
      enemies.dispose()
      waves.dispose()
      vfx.dispose()
      screenFx.dispose()
      audio.dispose()
      hud.dispose()
      showcase.root.removeFromParent()
      level.dispose()
      view.dispose()
      renderer.dispose()
    }

    return { view, budget, hud, vfx, audio, level, showcase, player, enemies, weapons, waves, collision, dispose }
  } catch (err) {
    bootError = err
    throw err
  }
}

if (typeof window !== 'undefined' && document.getElementById('stage')) {
  bootFpsGame().catch(err => console.error('[FPS Runtime Boot Error]', err))
}
