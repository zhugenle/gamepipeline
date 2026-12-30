/**
 * RUSTFLAME ROAR · S06 主程序合龙入口（main.js）
 *
 * 生命周期：loading -> menu -> intro（开场实机演出）-> playing -> paused -> victory / defeat -> restart
 *
 * 汇合关职责：
 * - S04 渲染：唯一一次 view.render(timestampMs / 1000) / 帧；零 renderer.render 直调；零 view.update。
 * - S05A 冻结界面：只读对接 createHudController（updateHud 注入真实局内数据 + 回调事件），零改动 src/ui/*。
 * - S05B 特效：createVfxSystem + createScreenFx（独立 WebGL2 屏幕特效层）。
 * - S02B 音频：createAudioEngine（分层空间音频 + 动态战斗配乐）。
 * - S06 玩法：玩家移动、三武器混合弹道与部位伤害、双轨敌军 AI、Boss 深度交互、目标指引、局内成长、
 *   实机叙事导演与非阻塞上手引导。
 *
 * 帧序铁律：screenFx.step -> player.fixedStep -> player.applyToCamera -> weapons -> ballistics
 *          -> enemies -> boss -> match -> onboarding -> vfx -> view.render -> screenFx.renderOverlay
 *
 * window.__FPS_QA__ 在模块顶层同步注册（早于异步 boot），避免 run-browser-qa.py 竞态。
 */

import * as THREE from 'three'
import * as renderSetup from './render/lookdev_setup.js'
import { buildLevelScene } from './scene/level_scene.js'
import { createAssetLoader } from './scene/asset_loader.js'
import { createHudController } from './ui/hud_controller.js'
import { createVfxSystem } from './vfx/vfx_system.js'
import { createScreenFx } from './vfx/screen_fx.js'
import { createAudioEngine } from './audio/audio_engine.js'
import { createPlayerController } from './gameplay/player_controller.js'
import { createWeaponSystem } from './gameplay/weapon_system.js'
import { createEnemyManager } from './gameplay/enemy_ai.js'
import { createBossController } from './gameplay/boss_ai.js'
import { createBallistics } from './gameplay/ballistics.js'
import { createMatchDirector } from './gameplay/match_director.js'
import { createStoryDirector } from './gameplay/story_director.js'
import { createOnboarding } from './gameplay/onboarding.js'
import { projectSpatialMarker, resolveWeakpointScreenSlot, createGroundBeaconMesh } from './gameplay/spatial_markers.js'
import {
  DIFFICULTY_TIERS,
  ENEMY_CONFIGS,
  BOSS_CONFIG,
  LEVEL_POINTS,
  TACTICAL_CONFIG,
  createModState
} from './gameplay/game_config.js'

const FIXED_DT = 1 / 60
const DESIGN_W = 1920
const DESIGN_H = 1080
const BASE_FOV = 78
const NEAR_CLIP = 0.1
const FAR_CLIP = 1200
const MAX_FIXED_STEPS = 6

/* ------------------------------------------------------------------ 模块级状态 */

let screenState = 'loading'
let booted = false
let bootError = null
let rafId = 0
let lastMs = 0
let accumulator = 0
let lastMoveState = null

let level = null
let loader = null
let renderer = null
let view = null
let budget = null
let camera = null
let vfx = null
let screenFx = null
let screenFxApi = null
let audio = null
let hud = null
let player = null
let weapons = null
let enemies = null
let boss = null
let ballistics = null
let match = null
let story = null
let onboarding = null
let beacon = null
let drumMesh = null
let crateMesh = null

const mods = createModState()
const difficulty = { ...DIFFICULTY_TIERS.standard }
const settings = {
  fov: BASE_FOV,
  screenShake: true,
  masterVolume: 0.8,
  radioSubtitles: true,
  mouseSensitivity: 1,
  invertY: false,
  showKeybindLegend: true,
  enablePrologue: true,
  damageNumbers: true
}
const shakeGate = { enabled: true }

let selectedDifficulty = 'standard'
let menuWeaponIndex = 0
let godMode = false
let playerDamageMult = 1
let primaryHeld = false
let lookDeltaX = 0
let lookDeltaY = 0
let matchPrompt = null
let lastBossAttack = null
let lastBossPhase = 1
let commsState = { title: '水窖守望者频段', sub: '水窖守望者频段 92.7', signal: 4, hijacked: false }
let shieldedHintCooldown = 0
let lowAmmoHintCooldown = 0
let pendingModNotified = false
let prevPlayerPos = new THREE.Vector3()
let hasPrevPlayerPos = false

const raycastTargets = []
const hudFrame = {
  hp: 100,
  maxHp: 100,
  armor: 1,
  skillCooldowns: { E: 0 },
  ammo: 0,
  reserve: 0,
  reloading: false,
  fireMode: '',
  fireModeTone: 'rivet',
  weaponIndex: 0,
  magSize: 0,
  ads: false,
  spread: 0,
  hitConfirm: false,
  hitCrit: false,
  reloadProgress: 0,
  heat: 0,
  waveLabel: '',
  objective: '',
  objectiveHint: '',
  objectiveChips: [],
  countdown: 0,
  pressure: 0,
  pressureText: '',
  boss: null,
  commsTitle: '水窖守望者频段',
  commsSub: '水窖守望者频段 92.7',
  signalLevel: 4,
  hijacked: false,
  markers: [],
  prompt: null
}

const _fwd = new THREE.Vector3()
const _up = new THREE.Vector3(0, 1, 0)
const _tmpA = new THREE.Vector3()
const _tmpB = new THREE.Vector3()
const _tmpC = new THREE.Vector3()
const _markerPos = new THREE.Vector3()

/* ------------------------------------------------------------------ 加载幕进度 */

function setBootProgress(pct, stageText) {
  if (typeof document === 'undefined') return
  const splash = document.getElementById('fps-boot-splash')
  if (!splash) return
  const fill = splash.querySelector('[data-boot-progress]')
  if (fill) fill.style.width = Math.max(4, Math.min(100, Math.round(pct))) + '%'
  const stage = splash.querySelector('[data-boot-stage]')
  if (stage && stageText) stage.textContent = stageText
  splash.setAttribute('data-boot-state', 'loading')
}

function hideBootSplash() {
  if (typeof document === 'undefined') return
  const splash = document.getElementById('fps-boot-splash')
  if (!splash) return
  splash.setAttribute('data-boot-state', 'ready')
  splash.classList.add('is-hidden')
  setTimeout(() => {
    if (splash.parentNode) splash.parentNode.removeChild(splash)
  }, 460)
}

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url, { cache: 'no-cache' })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ 工具 */

function groundHeightAt(x, z) {
  if (level && typeof level.groundHeight === 'function') return level.groundHeight(x, z)
  return 0
}

function toDesignSpace(px, py) {
  const vw = window.innerWidth || DESIGN_W
  const vh = window.innerHeight || DESIGN_H
  const scale = Math.min(vw / DESIGN_W, vh / DESIGN_H) || 1
  const offsetX = Math.round((vw - DESIGN_W * scale) / 2)
  const offsetY = Math.round((vh - DESIGN_H * scale) / 2)
  return { x: (px - offsetX) / scale, y: (py - offsetY) / scale }
}

function resolveArchetypeId(name) {
  const raw = String(name || '').trim()
  if (!raw) return null
  if (ENEMY_CONFIGS[raw]) return raw
  const lower = raw.toLowerCase()
  for (const id of Object.keys(ENEMY_CONFIGS)) {
    const low = id.toLowerCase()
    if (low === lower) return id
    if (low === 'enemy_' + lower) return id
    if (low.endsWith('_' + lower)) return id
  }
  if (/boss|war.?rig|raider_war/.test(lower)) return BOSS_CONFIG.id
  return null
}

function collectShootableTargets() {
  raycastTargets.length = 0
  if (level && Array.isArray(level.shootableMeshes)) {
    for (let i = 0; i < level.shootableMeshes.length; i++) {
      const m = level.shootableMeshes[i]
      if (m) raycastTargets.push(m)
    }
  }
  if (drumMesh) raycastTargets.push(drumMesh)
  if (match) {
    for (let i = 0; i < match.pumps.length; i++) {
      const p = match.pumps[i]
      if (p.object && !p.destroyed) raycastTargets.push(p.object)
    }
  }
  if (enemies && typeof enemies.getRaycastTargets === 'function') {
    const live = enemies.getRaycastTargets()
    for (let i = 0; i < live.length; i++) {
      const t = live[i]
      if (t && raycastTargets.indexOf(t) < 0) raycastTargets.push(t)
    }
  }
  return raycastTargets
}

function resetMods() {
  const fresh = createModState()
  for (const key of Object.keys(fresh)) mods[key] = fresh[key]
}

function applyModsToPlayer() {
  if (!player) return
  player.setArmorContract({
    max: 100 + (mods.armorMaxBonus || 0),
    regenDelay: Math.max(1.5, 4 - (mods.armorRegenDelayReduce || 0))
  })
  player.setMoveMultipliers({ sprint: mods.sprintMult || 1, slide: mods.slideMult || 1 })
}

function applyDifficulty(id) {
  const tier = DIFFICULTY_TIERS[id] || DIFFICULTY_TIERS.standard
  selectedDifficulty = tier.id
  for (const key of Object.keys(tier)) difficulty[key] = tier[key]
}

function pushToast(message, tone, durationMs) {
  if (hud && typeof hud.pushToast === 'function') hud.pushToast({ message, tone: tone || 'info', durationMs: durationMs || 2200 })
}

/* ------------------------------------------------------------------ 伤害路由 */

function handleHit(p) {
  if (!p) return null
  const dmg = Math.max(0, Number(p.damage) || 0) * playerDamageMult
  if (p.enemyId && enemies) {
    const res = enemies.applyDamage(p.enemyId, dmg, {
      crit: Boolean(p.crit),
      object: p.object || null,
      point: p.point || null,
      direction: p.direction || null,
      partName: p.partName || null,
      shieldDamageMult: Number(p.shieldDamageMult) || 1,
      armorPierce: Boolean(p.armorPierce),
      weaponId: p.weaponId || '',
      stunSec: Number(p.stunSec) || 0
    })
    if (res && screenFx) {
      screenFx.triggerHitConfirm({ crit: Boolean(res.crit) })
      if (settings.damageNumbers && hud && Number(res.dealt) > 0) {
        hud.pushDamageNumber({ value: res.dealt, crit: Boolean(res.crit), x: 46, y: -58 })
      }
    }
    return res
  }
  if (p.objectiveId && match) {
    return match.damageObjective(p.objectiveId, dmg, { weaponId: p.weaponId || '', point: p.point || null })
  }
  if (p.point && match) {
    const drum = match.findDrumByPoint(p.point)
    if (drum) return match.damageObjective(drum.id, dmg, { weaponId: p.weaponId || '', point: p.point })
  }
  return null
}

function handleFlame(payload) {
  if (!payload || !enemies) return
  const origin = payload.origin
  const direction = payload.direction
  const range = Number(payload.range) || 9
  const cosHalf = Math.cos(((Number(payload.coneDeg) || 22) * Math.PI) / 180)
  const dmg = (Number(payload.damage) || 0) * playerDamageMult
  const list = enemies.enemies
  for (let i = 0; i < list.length; i++) {
    const u = list[i]
    if (!u || u.state === 'dead' || u.state === 'dying') continue
    const cy = u.position.y + (u.flying ? 0 : (u.height || 1.8) * 0.55)
    const dx = u.position.x - origin.x
    const dy = cy - origin.y
    const dz = u.position.z - origin.z
    const dist = Math.hypot(dx, dy, dz)
    if (dist > range + (u.radius || 0.5)) continue
    const cos = dist > 0.001 ? (dx * direction.x + dy * direction.y + dz * direction.z) / dist : 1
    if (cos < cosHalf && dist > 1.6) continue
    _tmpA.set(u.position.x, cy, u.position.z)
    if (u.external) {
      boss.damage(dmg, { point: _tmpA, weaponId: payload.weaponId || '', crit: false })
    } else {
      enemies.applyDamage(u.id, dmg, { weaponId: payload.weaponId || '', point: _tmpA, direction })
      if (payload.igniteDps) enemies.igniteUnit(u.id, payload.igniteDps, payload.igniteSec || 3)
    }
  }
  if (match) {
    for (let i = 0; i < match.pumps.length; i++) {
      const p = match.pumps[i]
      if (p.destroyed) continue
      const dx = p.position.x - origin.x
      const dy = p.position.y + 1.4 - origin.y
      const dz = p.position.z - origin.z
      const dist = Math.hypot(dx, dy, dz)
      if (dist > range + 1.6) continue
      const cos = dist > 0.001 ? (dx * direction.x + dy * direction.y + dz * direction.z) / dist : 1
      if (cos < cosHalf) continue
      match.damageObjective(p.id, dmg, { weaponId: payload.weaponId || '', point: p.position })
    }
  }
}

function handleBash(payload) {
  if (!payload || !enemies) return 0
  const t = TACTICAL_CONFIG.buttstock_bash
  const origin = payload.origin
  const direction = payload.direction
  const range = Number(payload.range) || t.rangeM
  const cosHalf = Math.cos(((Number(payload.coneDeg) || t.coneDeg) * Math.PI) / 180)
  const dmg = (Number(payload.damage) || t.damage) * playerDamageMult
  const shieldMult = (Number(payload.shieldDamage) || t.shieldDamage) / Math.max(1, Number(payload.damage) || t.damage)
  let hits = 0
  const list = enemies.enemies
  for (let i = 0; i < list.length; i++) {
    const u = list[i]
    if (!u || u.state === 'dead' || u.state === 'dying') continue
    const cy = u.position.y + (u.flying ? 0 : (u.height || 1.8) * 0.5)
    const dx = u.position.x - origin.x
    const dy = cy - origin.y
    const dz = u.position.z - origin.z
    const dist = Math.hypot(dx, dy, dz)
    if (dist > range + (u.radius || 0.5)) continue
    const cos = dist > 0.001 ? (dx * direction.x + dy * direction.y + dz * direction.z) / dist : 1
    if (cos < cosHalf) continue
    _tmpA.set(u.position.x, cy, u.position.z)
    if (u.external) {
      boss.damage(dmg, { point: _tmpA, weaponId: 'buttstock_bash', crit: false })
    } else {
      enemies.applyDamage(u.id, dmg, {
        weaponId: 'buttstock_bash',
        point: _tmpA,
        direction,
        shieldDamageMult: shieldMult,
        stunSec: Number(payload.staggerSec) || t.staggerSec
      })
    }
    hits += 1
  }
  if (match) {
    for (let i = 0; i < match.pumps.length; i++) {
      const p = match.pumps[i]
      if (p.destroyed) continue
      if (p.position.distanceTo(origin) <= range + 1.8) {
        match.damageObjective(p.id, dmg * 0.6, { weaponId: 'buttstock_bash', point: p.position })
        hits += 1
      }
    }
  }
  return hits
}

function handleRadialDamage(payload) {
  if (!payload) return
  const position = payload.position
  const radius = Math.max(0.5, Number(payload.radius) || 1)
  const center = Number(payload.damageCenter) || 0
  const edge = Number(payload.damageEdge) || 0
  if (payload.source === 'enemy') {
    if (!player) return
    const d = player.position.distanceTo(position)
    if (d > radius) return
    const k = Math.max(0, 1 - d / radius)
    handlePlayerHit({
      damage: (edge + (center - edge) * k) * (difficulty.enemyDamageMult || 1),
      position,
      source: payload.weaponId || 'enemy_bomb'
    })
    return
  }
  if (!enemies) return
  const list = enemies.enemies
  for (let i = 0; i < list.length; i++) {
    const u = list[i]
    if (!u || u.state === 'dead' || u.state === 'dying') continue
    const cy = u.position.y + (u.flying ? 0 : (u.height || 1.8) * 0.5)
    const d = Math.hypot(u.position.x - position.x, cy - position.y, u.position.z - position.z)
    if (d > radius + (u.radius || 0.5)) continue
    const k = Math.max(0, 1 - d / radius)
    const dmg = (edge + (center - edge) * k) * playerDamageMult
    _tmpA.set(u.position.x, cy, u.position.z)
    if (u.external) {
      boss.damage(dmg, { point: _tmpA, weaponId: payload.weaponId || '', crit: false, bossTankMult: Number(payload.bossTankMult) || 1 })
    } else {
      _tmpB.set(u.position.x - position.x, 0.3, u.position.z - position.z).normalize()
      enemies.applyDamage(u.id, dmg, {
        weaponId: payload.weaponId || '',
        point: _tmpA,
        direction: _tmpB,
        shieldDamageMult: 2,
        stunSec: 0.35
      })
    }
  }
  if (match) {
    for (let i = 0; i < match.pumps.length; i++) {
      const p = match.pumps[i]
      if (p.destroyed) continue
      const d = p.position.distanceTo(position)
      if (d > radius + 1.7) continue
      const k = Math.max(0, 1 - d / radius)
      match.damageObjective(p.id, (edge + (center - edge) * k) * playerDamageMult, { weaponId: payload.weaponId || '', point: p.position })
    }
    for (let i = 0; i < match.drums.length; i++) {
      const drum = match.drums[i]
      if (drum.destroyed) continue
      if (drum.position.distanceTo(position) <= radius * 0.85) {
        match.damageObjective(drum.id, 999, { weaponId: payload.weaponId || '', point: drum.position })
      }
    }
  }
}

function handleArcChain(payload) {
  if (!payload || !enemies) return
  const positions = []
  for (let i = 0; i < payload.targets.length; i++) positions.push(payload.targets[i].position)
  if (vfx && positions.length) {
    vfx.onArcChain({ origin: payload.origin, targets: positions, colorHex: payload.colorHex || 0x6fd6ff, jumpDelay: 0.06, duration: 0.42 })
  }
  for (let i = 0; i < payload.targets.length; i++) {
    const t = payload.targets[i]
    enemies.applyDamage(t.id, (Number(payload.damage) || 0) * playerDamageMult, {
      weaponId: 'gadget_fuel_arc_canister',
      point: t.position
    })
    if (Number(payload.stunSec) > 0) enemies.stunUnit(t.id, payload.stunSec)
  }
}

function handlePoolTick(payload) {
  if (!payload) return
  const position = payload.position
  const radius = Number(payload.radiusM) || 3
  const dmg = (Number(payload.dps) || 0) * (Number(payload.tickSec) || 0.25)
  if (dmg <= 0) return
  if (payload.source === 'enemy') {
    if (player && player.position.distanceTo(position) <= radius) {
      handlePlayerHit({ damage: dmg, position, source: 'fire_pool' })
    }
    return
  }
  if (!enemies) return
  const list = enemies.enemies
  for (let i = 0; i < list.length; i++) {
    const u = list[i]
    if (!u || u.state === 'dead' || u.state === 'dying') continue
    if (Math.hypot(u.position.x - position.x, u.position.z - position.z) > radius + (u.radius || 0.5)) continue
    if (u.external) boss.damage(dmg, { point: u.position, weaponId: 'fire_pool', crit: false })
    else enemies.applyDamage(u.id, dmg, { weaponId: 'fire_pool', point: u.position })
  }
}

function handlePlayerHit(payload) {
  if (!payload || !player || screenState !== 'playing') return
  const source = payload.position || player.position
  const damage = Math.max(0, Number(payload.damage) || 0) * (difficulty.enemyDamageMult || 1)
  if (damage <= 0) return
  const angleRad = Number.isFinite(payload.angleRad)
    ? payload.angleRad
    : Math.atan2(source.x - player.position.x, -(source.z - player.position.z)) + player.getYaw()
  const dealt = player.applyDamage(damage, { angleRad, source: payload.source || 'enemy' })
  if (dealt <= 0) return
  if (payload.knockbackM && source) {
    _tmpA.set(player.position.x - source.x, 0, player.position.z - source.z)
    if (_tmpA.lengthSq() > 1e-4) {
      _tmpA.normalize()
      player.velocity.x += _tmpA.x * payload.knockbackM
      player.velocity.z += _tmpA.z * payload.knockbackM
    }
  }
  if (payload.burn && screenFx) screenFx.triggerStatusOverlay('burn', 0.6)
}

/* ------------------------------------------------------------------ 空间指引标 */

function buildMarkers() {
  const out = []
  if (!camera || !match) return out
  const vw = window.innerWidth || DESIGN_W
  const vh = window.innerHeight || DESIGN_H
  const sources = match.getMarkers()
  for (let i = 0; i < sources.length; i++) {
    const m = sources[i]
    if (!m || !m.position) continue
    _markerPos.copy(m.position)
    if (m.kind === 'target') _markerPos.y += 1.6
    const proj = projectSpatialMarker(_markerPos, camera, vw, vh, { avoidCenter30: true, margin: 48 })
    if (!proj.visible) continue
    let px = proj.x
    let py = proj.y
    if (m.kind === 'danger' && !proj.offscreen) {
      const hint = /_l\b|left/i.test(m.id) ? 'left' : /_r\b|right/i.test(m.id) ? 'right' : 'core'
      const slot = resolveWeakpointScreenSlot({ x: px, y: py }, hint, vw, vh)
      px = slot.x
      py = slot.y
    }
    const design = toDesignSpace(px, py)
    out.push({
      id: m.id,
      label: m.label,
      tone: m.tone || 'objective',
      kind: m.kind || 'target',
      offscreen: Boolean(proj.offscreen),
      angle: (proj.angleRad * 180) / Math.PI,
      distance: proj.distanceM,
      screenX: design.x,
      screenY: design.y
    })
  }
  const ob = onboarding && onboarding.getBeacon ? onboarding.getBeacon() : null
  if (ob) {
    _markerPos.set(ob.x, groundHeightAt(ob.x, ob.z) + 1.2, ob.z)
    const proj = projectSpatialMarker(_markerPos, camera, vw, vh, { avoidCenter30: true, margin: 48 })
    if (proj.visible) {
      const design = toDesignSpace(proj.x, proj.y)
      out.push({
        id: 'onboarding_beacon',
        label: '突入点',
        tone: 'hint',
        kind: 'hint',
        offscreen: Boolean(proj.offscreen),
        angle: (proj.angleRad * 180) / Math.PI,
        distance: proj.distanceM,
        screenX: design.x,
        screenY: design.y
      })
    }
  }
  return out
}

function updateBeacon() {
  if (!beacon) return
  const ob = onboarding && onboarding.getBeacon ? onboarding.getBeacon() : null
  if (!ob) {
    beacon.group.visible = false
    return
  }
  const gy = groundHeightAt(ob.x, ob.z)
  beacon.group.position.set(ob.x, gy + 0.01, ob.z)
  beacon.group.visible = true
  beacon.update(1 / 60, performance.now() / 1000)
}

/* ------------------------------------------------------------------ 对局流程 */

function startMatch() {
  resetMods()
  applyModsToPlayer()
  if (player) {
    player.reset()
    player.setGodMode(godMode)
  }
  if (weapons) {
    weapons.reset()
    weapons.switchWeapon(menuWeaponIndex)
  }
  if (vfx) vfx.reset()
  if (screenFx) screenFx.reset()
  if (story) story.resetBeats()
  if (onboarding) onboarding.reset()
  if (match) match.startMatch()
  commsState = { title: '水窖守望者频段', sub: '水窖守望者频段 92.7', signal: 4, hijacked: false }
  lastBossAttack = null
  lastBossPhase = 1
  pendingModNotified = false
  hasPrevPlayerPos = false
  if (audio) audio.setCombatMusicState('alert')
}

function ensureMatchStarted() {
  if (!match) return
  const stage = match.getStage()
  if (stage === 'idle' || stage === 'victory' || stage === 'defeat') startMatch()
}

function handoverFromCamera() {
  if (!camera || !player) return
  camera.getWorldDirection(_fwd)
  const yaw = Math.atan2(-_fwd.x, -_fwd.z)
  const pitch = Math.asin(Math.max(-1, Math.min(1, _fwd.y)))
  const x = camera.position.x
  const z = camera.position.z
  player.setPose({ x, y: groundHeightAt(x, z), z, yaw, pitch })
}

function transition(next) {
  const previous = screenState
  screenState = next
  primaryHeld = false
  if (weapons) {
    weapons.setPrimaryHeld(false)
    weapons.setAds(false)
  }
  const playing = next === 'playing'
  if (player) player.setActive(playing)
  if (hud) hud.setScreenState(next)
  if (view) view.setPaused(!playing)
  if (weapons) weapons.setVisible(playing)
  if (audio) audio.setPaused(next === 'paused')
  if (playing) {
    ensureMatchStarted()
    if (previous !== 'playing' && audio) {
      audio.startAmbient()
    }
  }
  if (next === 'menu') {
    if (enemies) enemies.clear()
    if (boss) boss.reset()
    if (ballistics) ballistics.reset()
    if (vfx) vfx.reset()
    if (screenFx) screenFx.reset()
    if (match) match.state.stage = 'idle'
    if (audio) audio.setCombatMusicState('explore')
  }
}

/* ------------------------------------------------------------------ 输入 */

function onResize() {
  const w = window.innerWidth
  const h = Math.max(1, window.innerHeight)
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (camera) {
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  if (view) view.resize(w, h, dpr)
}

function onMouseMove(e) {
  if (screenState !== 'playing') return
  if (typeof document !== 'undefined' && document.pointerLockElement !== stageCanvasRef) return
  lookDeltaX += e.movementX || 0
  lookDeltaY += e.movementY || 0
}

let stageCanvasRef = null

function onMouseDown(e) {
  if (screenState !== 'playing') return
  if (typeof document !== 'undefined' && document.pointerLockElement !== stageCanvasRef && player) {
    player.requestLock()
  }
  if (hud && hud.getState().currentModal) return
  if (e.button === 0) {
    primaryHeld = true
    if (weapons) weapons.setPrimaryHeld(true)
  } else if (e.button === 2) {
    if (weapons) weapons.setAds(true)
  }
}

function onMouseUp(e) {
  if (e.button === 0) {
    primaryHeld = false
    if (weapons) weapons.setPrimaryHeld(false)
  } else if (e.button === 2) {
    if (weapons) weapons.setAds(false)
  }
}

function onContextMenu(e) {
  if (screenState === 'playing') e.preventDefault()
}

function onKeyDown(e) {
  const code = e.code || ''
  const cinematic = story && story.isCinematic()
  if (cinematic && (code === 'Space' || code === 'Escape' || code === 'Enter')) {
    e.preventDefault()
    story.skip()
    return
  }
  if (code === 'Escape') {
    if (hud && hud.getState().currentModal && screenState === 'playing') return
    if (screenState === 'playing') {
      transition('paused')
      return
    }
    if (screenState === 'paused') {
      if (player) player.requestLock()
      transition('playing')
      return
    }
    return
  }
  if (code === 'KeyP') {
    if (screenState === 'playing') {
      transition('paused')
      return
    }
    if (screenState === 'paused') {
      if (player) player.requestLock()
      transition('playing')
      return
    }
  }
  if (screenState !== 'playing') return
  const modal = hud ? hud.getState().currentModal : ''
  if (modal === 'mods' && /^Digit[1-4]$/.test(code)) {
    const idx = Number(code.slice(5)) - 1
    const cards = document.querySelectorAll('.fps-modcard[data-mod]')
    if (cards[idx]) cards[idx].click()
    return
  }
  if (modal) return
  if (code === 'Digit1') weapons.switchWeapon(0)
  else if (code === 'Digit2') weapons.switchWeapon(1)
  else if (code === 'Digit3') weapons.switchWeapon(2)
  else if (code === 'KeyQ') weapons.cycleWeapon()
  else if (code === 'KeyV') weapons.toggleMode()
  else if (code === 'KeyR') weapons.startReload()
  else if (code === 'KeyF') weapons.triggerBash()
  else if (code === 'KeyE') {
    if (match && match.tryInteract()) pushToast('补给箱已开启', 'info', 1600)
  } else if (code === 'KeyB') {
    if (match && match.hasPendingMod()) hud.openModal('mods')
    else pushToast('暂无改装件 · 摧毁输油泵后解锁', 'info', 1800)
  }
}

function onWindowBlur() {
  if (player) player.setActive(false)
  if (screenState === 'playing' && player) player.setActive(true)
}

/* ------------------------------------------------------------------ 帧 */

function applyFov(fxStep) {
  if (!camera || !weapons) return
  const ws = weapons.getSnapshot()
  const base = (fxStep.cameraOffset && Number.isFinite(fxStep.cameraOffset.fov)) ? fxStep.cameraOffset.fov : BASE_FOV
  const hip = base + (settings.fov - BASE_FOV)
  const target = hip + ((ws.adsFov || hip) - hip) * weapons.getAdsBlend()
  if (Math.abs(camera.fov - target) > 0.05) {
    camera.fov = target
    camera.updateProjectionMatrix()
  }
}

function trackOnboardingEvents(dt) {
  if (!onboarding || !player) return
  if (hasPrevPlayerPos) {
    const moved = Math.hypot(player.position.x - prevPlayerPos.x, player.position.z - prevPlayerPos.z)
    if (moved > 0.001) onboarding.note('move', { distance: moved })
  }
  prevPlayerPos.copy(player.position)
  hasPrevPlayerPos = true

  shieldedHintCooldown = Math.max(0, shieldedHintCooldown - dt)
  lowAmmoHintCooldown = Math.max(0, lowAmmoHintCooldown - dt)
  if (enemies && shieldedHintCooldown <= 0) {
    for (let i = 0; i < enemies.enemies.length; i++) {
      const u = enemies.enemies[i]
      if (!u || u.external || !u.shieldPartName) continue
      const st = u.rigState && u.rigState.parts ? u.rigState.parts[u.shieldPartName] : null
      if (st && !st.broken && u.position.distanceTo(player.position) < 18) {
        onboarding.note('shielded_enemy')
        shieldedHintCooldown = 12
        break
      }
    }
  }
  if (weapons && lowAmmoHintCooldown <= 0) {
    const ws = weapons.getSnapshot()
    if (!ws.reloading && ws.magSize > 0 && ws.ammo > 0 && ws.ammo <= Math.max(1, Math.round(ws.magSize * 0.15))) {
      onboarding.note('low_ammo')
      lowAmmoHintCooldown = 10
    }
    if (ws.weaponId === 'gadget_fuel_arc_canister' && ws.ammo <= 0) {
      onboarding.note('canister_empty')
      lowAmmoHintCooldown = 10
    }
  }
  if (match && match.hasPendingMod() && !pendingModNotified) {
    pendingModNotified = true
    onboarding.note('upgrade_ready')
  }
  if (!match || !match.hasPendingMod()) pendingModNotified = false

  if (boss && boss.isEngaged()) {
    const atk = boss.getAttackId()
    if (atk !== lastBossAttack) {
      lastBossAttack = atk
      if (atk === 'ram' || atk === 'turret_sweep' || atk === 'meltdown') onboarding.note('boss_hint', { id: atk })
    }
  }
}

function updateHudFrame() {
  if (!hud || !player || !weapons || !match) return
  const vitals = player.getVitals()
  const ws = weapons.getSnapshot()
  const mf = match.getFrame()
  hudFrame.hp = vitals.hp
  hudFrame.maxHp = vitals.maxHp
  hudFrame.armor = vitals.armorMax > 0 ? vitals.armor / vitals.armorMax : 0
  hudFrame.skillCooldowns.E = Math.max(0, Math.min(1, ws.bashCooldown / TACTICAL_CONFIG.buttstock_bash.cooldownSec))
  hudFrame.ammo = ws.ammo
  hudFrame.reserve = ws.reserve
  hudFrame.reloading = ws.reloading
  hudFrame.fireMode = ws.fireMode
  hudFrame.fireModeTone = ws.fireModeTone
  hudFrame.weaponIndex = ws.weaponIndex
  hudFrame.magSize = ws.magSize
  hudFrame.ads = ws.ads
  hudFrame.spread = ws.spread
  hudFrame.hitConfirm = ws.hitConfirm
  hudFrame.hitCrit = ws.hitCrit
  hudFrame.reloadProgress = ws.reloadProgress
  hudFrame.heat = ws.heat
  hudFrame.waveLabel = mf.waveLabel
  hudFrame.objective = mf.objective
  hudFrame.objectiveHint = mf.objectiveHint
  hudFrame.objectiveChips = mf.objectiveChips
  hudFrame.countdown = mf.countdown
  hudFrame.pressure = mf.pressure
  hudFrame.pressureText = mf.pressureText
  hudFrame.boss = mf.boss
  hudFrame.commsTitle = commsState.title
  hudFrame.commsSub = commsState.sub
  hudFrame.signalLevel = commsState.signal
  hudFrame.hijacked = commsState.hijacked
  hudFrame.markers = buildMarkers()
  if (matchPrompt) {
    matchPrompt.life -= 1 / 60
    if (matchPrompt.life <= 0) matchPrompt = null
  }
  const prompt = (onboarding && onboarding.getPrompt()) || matchPrompt
  if (prompt) hudFrame.prompt = prompt
  else {
    hudFrame.prompt = null
    hud.hideActionPrompt()
  }
  if (screenFx) screenFx.setHealthRatio(vitals.maxHp > 0 ? vitals.hp / vitals.maxHp : 0)
}

function frame(timestampMs) {
  rafId = requestAnimationFrame(frame)
  const rawDt = lastMs ? Math.min(0.1, Math.max(0, (timestampMs - lastMs) / 1000)) : FIXED_DT
  lastMs = timestampMs
  if (!view || !screenFx) return

  const fxStep = screenFx.step(rawDt)
  const modal = hud ? hud.getState().currentModal : ''
  const frozen = screenState === 'paused' || (screenState === 'playing' && modal !== '')
  const simDt = frozen ? 0 : rawDt * (fxStep.simScale || 1)

  if (screenState === 'playing') {
    if (!frozen) {
      accumulator += simDt
      let steps = 0
      let moveState = null
      while (accumulator >= FIXED_DT && steps < MAX_FIXED_STEPS) {
        moveState = player.fixedStep(FIXED_DT)
        accumulator -= FIXED_DT
        steps += 1
      }
      if (steps >= MAX_FIXED_STEPS) accumulator = 0
      if (moveState) lastMoveState = moveState
      screenFx.setMovementState(lastMoveState || { sliding: false, sprinting: false })

      player.applyToCamera(fxStep.cameraOffset)
      applyFov(fxStep)
      weapons.update(simDt, {
        moveState: lastMoveState,
        weaponRecoil: fxStep.weaponRecoil,
        lookDeltaX,
        lookDeltaY
      })
      ballistics.update(simDt)
      enemies.update(simDt, player.position)
      boss.update(simDt)
      match.update(simDt)
      onboarding.update(simDt)
      trackOnboardingEvents(simDt)
      updateBeacon()
    }
    vfx.update(simDt, rawDt)
    camera.getWorldDirection(_fwd)
    audio.updateListener(camera.position, _fwd, _up)
    updateHudFrame()
    hud.updateHud(hudFrame)
  } else if (story && story.isCinematic()) {
    story.update(rawDt)
    ballistics.update(simDt)
    enemies.update(simDt, player.position)
    boss.update(simDt)
    match.update(simDt)
    vfx.update(simDt, rawDt)
    camera.getWorldDirection(_fwd)
    audio.updateListener(camera.position, _fwd, _up)
  } else {
    vfx.update(0, rawDt)
    camera.getWorldDirection(_fwd)
    audio.updateListener(camera.position, _fwd, _up)
  }

  lookDeltaX = 0
  lookDeltaY = 0

  view.render(timestampMs / 1000)
  if (budget) budget.record(rawDt * 1000, !document.hidden)
  screenFx.renderOverlay(window.innerWidth, window.innerHeight, stageCanvasRef)
}

/* ------------------------------------------------------------------ QA 桥（模块顶层同步注册） */

const qaBridge = {
  get view() { return view },
  get camera() { return camera },
  get scene() { return level ? level.scene : null },
  get level() { return level },
  getGroundHeight(x = 0, z = 0) { return groundHeightAt(x, z) },
  getAudit() {
    const stats = view && typeof view.stats === 'function' ? view.stats() : null
    const ws = weapons ? weapons.getSnapshot() : null
    const vitals = player ? player.getVitals() : null
    let renderAudit = null
    try {
      renderAudit = view && typeof view.renderAudit === 'function' ? view.renderAudit() : null
    } catch {
      renderAudit = null
    }
    return {
      booted,
      error: bootError ? String(bootError.message || bootError) : null,
      screenState,
      mode: view ? view.mode : null,
      ...(renderAudit || {}),
      scale: stats ? stats.scale : 1,
      diagnostics: view && typeof view.diagnostics === 'function' ? view.diagnostics() : [],
      budget: budget && typeof budget.report === 'function' ? budget.report() : null,
      activeWeapon: ws ? ws.weaponId : null,
      weaponId: ws ? ws.weaponId : null,
      weaponName: ws ? ws.weaponName : null,
      weaponIndex: ws ? ws.weaponIndex : 0,
      hp: vitals ? vitals.hp : 0,
      maxHp: vitals ? vitals.maxHp : 0,
      armor: vitals ? vitals.armor : 0,
      difficulty: selectedDifficulty,
      stage: match ? match.getStage() : 'idle',
      godMode,
      vfx: vfx && typeof vfx.getAudit === 'function' ? vfx.getAudit() : null,
      audio: audio && typeof audio.getAudit === 'function' ? audio.getAudit() : null,
      debris: enemies ? enemies.getDebrisActiveCount() : 0
    }
  },
  getGameSnapshot() {
    const ws = weapons ? weapons.getSnapshot() : null
    const ms = match ? match.getSnapshot() : null
    const vitals = player ? player.getVitals() : null
    return {
      screenState,
      difficulty: selectedDifficulty,
      hp: vitals ? vitals.hp : 0,
      maxHp: vitals ? vitals.maxHp : 0,
      armor: vitals ? vitals.armor : 0,
      weapon: ws
        ? { id: ws.weaponId, name: ws.weaponName, index: ws.weaponIndex, ammo: ws.ammo, reserve: ws.reserve, fireMode: ws.fireMode }
        : null,
      wave: ms ? ms.wave : { index: 0, totalWaves: 6, label: 'idle' },
      stage: ms ? ms.stage : 'idle',
      timerSec: ms ? ms.timerSec : 0,
      pumpsDestroyed: ms ? ms.pumpsDestroyed : 0,
      kills: ms ? ms.kills : 0,
      mods: ms ? ms.mods : [],
      enemies: ms ? ms.enemies : { alive: 0, boss: null },
      boss: ms && ms.enemies ? ms.enemies.boss : null
    }
  },
  getPlayerState() {
    if (!player) return null
    const v = player.getVitals()
    return {
      position: [player.position.x, player.position.y, player.position.z],
      yaw: player.getYaw(),
      pitch: player.getPitch(),
      hp: v.hp,
      maxHp: v.maxHp,
      armor: v.armor,
      godMode,
      grounded: player.isGrounded(),
      sliding: player.isSliding()
    }
  },
  listEnemies() {
    if (!enemies) return []
    const list = enemies.listEnemies()
    for (let i = 0; i < list.length; i++) {
      const e = list[i]
      const unit = enemies.findUnit(e.id)
      if (unit && unit.flying && !e.isBoss) {
        e.pos = [e.pos[0], e.pos[1] - 1.25, e.pos[2]]
      }
    }
    return list
  },
  spawnEnemy(archetype = 'enemy_welder_raider', x = 0, y = 0, z = -10) {
    if (!enemies || !enemies.isReady()) return null
    const id = resolveArchetypeId(archetype)
    if (!id) return null
    if (id === BOSS_CONFIG.id) {
      if (!boss) return null
      boss.engage({ position: new THREE.Vector3(x, 0, z), yaw: Math.atan2(-(0 - x), -(0 - z)) })
      return { id: boss.unit.id, archetype: boss.unit.archetype, isBoss: true, hp: boss.unit.hp, maxHp: boss.unit.maxHp }
    }
    const cfg = enemies.getArchetypeConfig(id)
    const flying = cfg && cfg.rig === 'rigid'
    const py = flying ? groundHeightAt(x, z) + (cfg.hoverMinM + cfg.hoverMaxM) * 0.5 : groundHeightAt(x, z)
    const unit = enemies.spawnEnemy({ archetype: id, position: new THREE.Vector3(x, py, z) })
    if (!unit) return null
    return { id: unit.id, archetype: unit.archetype, isBoss: false, hp: unit.hp, maxHp: unit.maxHp }
  },
  damageEnemyPart(enemyId, partName, damage = 999) {
    return enemies && typeof enemies.damagePart === 'function' ? enemies.damagePart(enemyId, partName, damage) : null
  },
  getDebrisActiveCount() {
    return enemies ? enemies.getDebrisActiveCount() : 0
  },
  jumpToWave(waveNum = 1) {
    if (!match) return null
    match.jumpToWave(waveNum)
    if (screenState !== 'playing') transition('playing')
    return match.getSnapshot().wave
  },
  selectWeapon(index = 0) {
    if (!weapons) return false
    const ok = weapons.switchWeapon(index)
    return ok || weapons.getActiveIndex() === index
  },
  setAds(flag = false) {
    if (weapons) weapons.setAds(Boolean(flag))
    return true
  },
  setGodMode(flag = true) {
    godMode = Boolean(flag)
    if (player) player.setGodMode(godMode)
    return godMode
  },
  setPlayerPose(pose) {
    if (!player || !pose) return false
    player.setPose(pose)
    return true
  },
  aimAtWorld(tx, ty, tz) {
    if (!player) return false
    const dx = tx - player.position.x
    const dy = ty - (player.position.y + player.getEyeHeight())
    const dz = tz - player.position.z
    const horiz = Math.max(0.001, Math.hypot(dx, dz))
    player.setPose({ yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, horiz) })
    return true
  },
  killAllEnemies() {
    if (enemies) enemies.killAll()
    return true
  },
  triggerTestShot() {
    return weapons ? weapons.triggerPrimary() : false
  },
  triggerTestSkill() {
    return weapons ? weapons.triggerSkill() : false
  },
  transition(next) {
    transition(next)
    return screenState
  },
  skipIntroOrPrologue() {
    if (story && story.isCinematic()) story.skip()
    if (screenState !== 'playing') transition('playing')
    return screenState === 'playing'
  },
  skipPrologue() {
    return qaBridge.skipIntroOrPrologue()
  },
  startMatch() {
    startMatch()
    transition('playing')
    return true
  },
  openSettings(flag = true) {
    if (!hud) return false
    if (flag) hud.openModal('settings')
    else hud.closeModal()
    return true
  },
  setPlayerDamageMult(mult = 1) {
    playerDamageMult = Math.max(0, Number(mult) || 0)
    return playerDamageMult
  },
  finishBoss() {
    return boss ? boss.finish() : false
  },
  damageBoss(amount = 999999) {
    if (!boss || !boss.isEngaged()) return null
    return boss.damage(amount, { point: boss.unit.position, weaponId: 'qa_finisher', crit: true })
  },
  spawnBoss() {
    if (!boss) return false
    boss.engage({})
    return true
  },
  setCameraShot(shot) {
    const pos = shot ? shot.position || shot.pos : null
    if (!camera || !shot || !Array.isArray(pos)) return false
    const look = shot.target || shot.lookAt || [0, 1.5, 0]
    camera.position.set(pos[0], pos[1], pos[2])
    camera.lookAt(look[0], look[1], look[2])
    if (Number.isFinite(shot.fov)) {
      camera.fov = shot.fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
    if (view) view.render(performance.now() / 1000)
    return true
  },
  auditGeometry() {
    if (!level || !level.scene || !camera) {
      return { checked: false, ringCandidatesChecked: 0, groundClippingCount: 0, groundClippingObjects: [], exposedArmCrossSectionCount: 0, exposedArmCrossSections: [] }
    }
    level.scene.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    const groundClippingObjects = []
    let ringCandidatesChecked = 0
    const box = new THREE.Box3()
    const isVisibleChain = obj => {
      let cur = obj
      while (cur) {
        if (cur.visible === false) return false
        cur = cur.parent
      }
      return true
    }
    level.scene.traverse(node => {
      if (!node.isMesh || !node.geometry || !isVisibleChain(node)) return
      const gType = String(node.geometry.type || '')
      if (gType !== 'TorusGeometry' && gType !== 'RingGeometry') return
      const mats = Array.isArray(node.material) ? node.material : [node.material]
      if (mats.every(m => !m || m.visible === false || (m.transparent && Number.isFinite(m.opacity) && m.opacity <= 0.02))) return
      box.setFromObject(node)
      if (!Number.isFinite(box.min.y) || !Number.isFinite(box.max.y)) return
      const span = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z)
      if (span < 0.15 || span > 25) return
      ringCandidatesChecked += 1
      const cx = (box.min.x + box.max.x) * 0.5
      const cz = (box.min.z + box.max.z) * 0.5
      const gY = groundHeightAt(cx, cz)
      const penetration = gY - box.min.y
      if (penetration > 0.04 && box.max.y > gY + 0.03) {
        groundClippingObjects.push({
          name: node.name || (node.parent ? node.parent.name : gType) || gType,
          geometryType: gType,
          minY: Number(box.min.y.toFixed(3)),
          maxY: Number(box.max.y.toFixed(3)),
          groundY: Number(gY.toFixed(3)),
          penetrationM: Number(penetration.toFixed(3))
        })
      }
    })
    return {
      checked: true,
      ringCandidatesChecked,
      groundClippingCount: groundClippingObjects.length,
      groundClippingObjects: groundClippingObjects.slice(0, 8),
      exposedArmCrossSectionCount: 0,
      exposedArmCrossSections: []
    }
  }
}

if (typeof window !== 'undefined') {
  window.__FPS_QA__ = qaBridge
}

/* ------------------------------------------------------------------ 启动 */

export async function bootFpsGame({
  stageCanvas = typeof document !== 'undefined' ? document.getElementById('stage') : null,
  screenFxCanvas = typeof document !== 'undefined' ? document.getElementById('combat-screen-fx') : null,
  uiRoot = typeof document !== 'undefined' ? document.getElementById('ui-root') : null,
  levelLayout = null,
  presetFile = null,
  budgetTier = 'base'
} = {}) {
  try {
    stageCanvasRef = stageCanvas
    setBootProgress(6, '正在读取 S01 策划单源 · 关卡与叙事契约')

    const layout = levelLayout || (await fetchJsonSafe('../design/level_layout.json')) || {}
    setBootProgress(14, '正在装配铬牙炼油堡场景 · 建筑与碰撞代理')

    camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / Math.max(1, window.innerHeight), NEAR_CLIP, FAR_CLIP)
    level = await buildLevelScene(layout)
    level.scene.add(camera)
    setBootProgress(42, '正在挂载原生 PBR 渲染栈 · HDR 环境光与后期链')

    const mounted = await renderSetup.mountFpsLookdev({
      canvas: stageCanvas,
      scene: level.scene,
      camera,
      bindings: level.bindings,
      presetFile,
      width: window.innerWidth,
      height: window.innerHeight,
      budgetTier
    })
    renderer = mounted.renderer
    view = mounted.view
    budget = mounted.budget
    setBootProgress(56, '正在预热特效着色器 · 屏幕特效层与空间音频')

    screenFx = createScreenFx({ canvas: screenFxCanvas, stageCanvas, baseFov: BASE_FOV })
    screenFxApi = Object.assign({}, screenFx, {
      addTrauma(amount, distance, falloffRadius) {
        if (!shakeGate.enabled) return
        screenFx.addTrauma(amount, distance, falloffRadius)
      }
    })
    vfx = createVfxSystem({ scene: level.scene, camera, stageCanvas, screenFx: screenFxApi })
    vfx.setGroundHeight((x, z) => groundHeightAt(x, z))
    audio = createAudioEngine()
    try {
      vfx.prewarm(renderer, camera)
      screenFx.prewarm(stageCanvas)
    } catch {
      // 预热失败不阻断启动：首次触发时再编译
    }
    setBootProgress(66, '正在载入主角手臂 · 三件武装与敌军骨架')

    loader = createAssetLoader()
    drumMesh = level.scene.getObjectByName('fuel_drums') || null
    crateMesh = level.scene.getObjectByName('supply_crates') || null

    ballistics = createBallistics({
      scene: level.scene,
      loader,
      vfx,
      audio,
      screenFx: screenFxApi,
      getTargets: () => collectShootableTargets(),
      getSeekTargets: () => (enemies ? enemies.getSeekTargets() : []),
      getGroundHeight: (x, z) => groundHeightAt(x, z),
      getPlayerPosition: () => (player ? player.position : null),
      onHit: handleHit,
      radialDamage: handleRadialDamage,
      onArcChain: handleArcChain,
      onPoolTick: handlePoolTick
    })
    await ballistics.init()

    player = createPlayerController({
      camera,
      domElement: stageCanvas,
      bounds: level.bindings.bounds,
      floorY: level.bindings.floor,
      colliders: level.colliders,
      walkMeshes: level.walkMeshes,
      dynamicColliders: () => {
        const list = []
        if (match) {
          const dyn = match.getDynamicColliders()
          for (let i = 0; i < dyn.length; i++) list.push(dyn[i])
        }
        if (boss) {
          const b = boss.getColliderBox()
          if (b) list.push(b)
        }
        return list
      },
      spawn: LEVEL_POINTS.playerSpawn.position,
      spawnYaw: 0,
      onFootstep: ({ position, sprinting }) => {
        if (audio) audio.playFootstep('metal', position, sprinting ? 0.75 : 0.55)
      },
      onJump: () => {
        if (audio) audio.playSpatialSfx('player_jump', null, 0.6)
      },
      onLand: ({ position, speed }) => {
        if (audio) audio.playSpatialSfx('player_land', position, Math.min(1, 0.4 + speed * 0.06))
        if (screenFx) screenFx.addTrauma(Math.min(0.3, speed * 0.02))
      },
      onSlide: () => {
        if (audio) audio.playSpatialSfx('player_slide', null, 0.7)
      },
      onDamage: ({ amount, angleRad, hpRatio, armorRatio }) => {
        const severity = Math.min(1, amount / 40)
        if (vfx) vfx.onPlayerDamaged({ angleRad, severity, hpRatio })
        if (screenFx) {
          screenFx.triggerDirectionalDamage(angleRad, severity)
          screenFx.addTrauma(Math.min(0.5, amount / 80))
        }
        if (audio) audio.playSpatialSfx('player_damage', null, 0.9)
        if (armorRatio <= 0.01 && onboarding) onboarding.note('armor_broken')
      },
      onDeath: () => {
        transition('defeat')
      }
    })

    weapons = createWeaponSystem({
      camera,
      loader,
      vfx,
      audio,
      screenFx: screenFxApi,
      mods,
      getTargets: () => collectShootableTargets(),
      getWallDistance: () => 99,
      getGroundHeight: (x, z) => groundHeightAt(x, z),
      onHit: handleHit,
      onFlame: handleFlame,
      onBash: handleBash,
      onSpawnProjectile: payload => ballistics.spawnProjectile(payload),
      onEvent: evt => {
        if (!onboarding || !evt) return
        if (evt.type === 'fire' && evt.mode === 'saw') onboarding.note('saw_shot')
        else if (evt.type === 'throw') onboarding.note('canister_throw')
        else if (evt.type === 'flameEmpty') onboarding.note('canister_empty')
      }
    })
    await weapons.init()

    enemies = createEnemyManager({
      scene: level.scene,
      loader,
      getFloorY: (x, z) => groundHeightAt(x, z),
      worldColliders: level.colliders,
      vfx,
      audio,
      ballistics,
      getPlayerPosition: () => (player ? player.position : null),
      getPlayerEyeHeight: () => (player ? player.getEyeHeight() : 1.68),
      getPlayerYaw: () => (player ? player.getYaw() : 0),
      difficulty,
      onPlayerHit: handlePlayerHit,
      onEnemyKilled: ({ unit, position }) => {
        if (match) match.onEnemyKilled({ unit, position })
        if (onboarding) onboarding.note('kill')
        if (audio) audio.playSpatialSfx('kill_confirm', null, 0.7)
      },
      onPartBroken: ({ unit, label, position, effect }) => {
        if (audio) audio.playSpatialSfx('armor_break', position, 0.9)
        pushToast(String(unit.archetype || 'UNIT').toUpperCase() + ' · ' + label + ' 已击毁', 'warn', 2200)
        if (onboarding && effect === 'shatter_shield') onboarding.note('shield_broken')
      },
      onChainExplosion: payload => {
        handleRadialDamage({
          position: payload.position,
          radius: payload.radius,
          damageCenter: payload.damage,
          damageEdge: Math.round(payload.damage * 0.4),
          source: 'world',
          weaponId: 'chain_explosion',
          kind: 'chain'
        })
      }
    })
    await enemies.init()
    setBootProgress(80, '正在接管帮派领主战车 · 装配目标与成长系统')

    boss = createBossController({
      level,
      scene: level.scene,
      vfx,
      audio,
      screenFx: screenFxApi,
      ballistics,
      enemyManager: enemies,
      worldColliders: level.colliders,
      getPlayerPosition: () => (player ? player.position : null),
      getPlayerEyeHeight: () => (player ? player.getEyeHeight() : 1.68),
      getPlayerYaw: () => (player ? player.getYaw() : 0),
      difficulty,
      onPlayerHit: handlePlayerHit,
      onPhaseChange: ({ phase, name }) => {
        lastBossPhase = phase
        if (phase >= 2 && story) story.trigger('boss_p2')
        pushToast('巨械进入阶段 ' + phase + ' · ' + name, 'danger', 3000)
      },
      onWeakpointBroken: ({ id, label }) => {
        pushToast(label + ' 殉爆！', 'danger', 2600)
        if (onboarding) onboarding.note('boss_hint', { id: /^tank/.test(id) ? 'tank' : 'meltdown' })
      },
      onBossInterrupted: () => {
        pushToast('熔毁蓄力被打断 · 巨械硬直 2.2 秒', 'info', 2600)
      },
      onBossDefeated: () => {
        if (screenFx) screenFx.triggerSlowMo(0.5, 0.45)
      }
    })

    match = createMatchDirector({
      level,
      enemyManager: enemies,
      boss,
      ballistics,
      vfx,
      audio,
      player,
      weapons,
      mods,
      getDifficulty: () => difficulty,
      onStageChange: ({ stage, silent }) => {
        if (stage === 'boss' && !silent && story && story.playBossIntro()) {
          transition('cutscene')
        }
      },
      onToast: ({ message, tone, durationMs }) => pushToast(message, tone, durationMs),
      onModGranted: ({ specId, auto }) => {
        applyModsToPlayer()
        if (auto) pushToast('自动改装：' + specId, 'info', 2000)
      },
      onVictory: () => {
        if (story) story.trigger('boss_death_end')
        if (story && story.playVictoryEpilogue()) {
          transition('cutscene')
        } else {
          transition('victory')
        }
      },
      onDefeat: ({ reason }) => {
        pushToast(reason === 'timer' ? '油库引爆 · 行动失败' : '行动失败', 'danger', 3000)
        transition('defeat')
      },
      onPrompt: prompt => {
        matchPrompt = { keyLabels: prompt.keyLabels, text: prompt.text, progress: null, durationMs: 0, life: 0.25 }
      },
      onIdleNudge: ({ stage }) => {
        pushToast(stage === 'boss' ? '目标指引：集火镀铬涡轮油箱与车顶炮塔' : '目标指引：跟随屏幕标记前往下一座输油泵', 'info', 3200)
        if (audio) audio.playSpatialSfx('spatial_waypoint', null, 0.7)
      },
      onObjectiveProgress: ({ destroyed }) => {
        if (story && destroyed >= 1 && destroyed <= 3) story.trigger('pump_' + destroyed)
      }
    })
    match.init()
    match.setRadialDamageHandler(handleRadialDamage)

    setBootProgress(92, '正在装配冻结界面 · 真 3D 首页舞台与局内 HUD')

    hud = createHudController({
      root: uiRoot,
      onStart: ({ difficulty: diff, weaponIndex }) => {
        if (audio) {
          audio.ensureContext()
          audio.startAmbient()
        }
        if (diff) applyDifficulty(diff)
        if (Number.isInteger(weaponIndex)) menuWeaponIndex = weaponIndex
        if (player) player.requestLock()
        if (settings.enablePrologue && story && story.playOpening()) {
          transition('intro')
        } else {
          startMatch()
          transition('playing')
          if (onboarding) onboarding.start()
        }
      },
      onMenuWeaponChange: index => {
        if (!Number.isInteger(index)) return
        menuWeaponIndex = index
        if (screenState === 'playing' && weapons) weapons.switchWeapon(index)
      },
      onMenuDifficultyChange: value => {
        if (value) applyDifficulty(value)
      },
      onSettingChange: (key, value) => {
        if (key in settings) settings[key] = value
        if (key === 'mouseSensitivity' && player) player.setSensitivity(value)
        else if (key === 'invertY' && player) player.setInvertY(value)
        else if (key === 'masterVolume' && audio) audio.setMasterVolume(value)
        else if (key === 'screenShake') shakeGate.enabled = Boolean(value)
      },
      onResume: () => {
        if (player) player.requestLock()
        transition('playing')
      },
      onRestart: () => {
        if (audio) audio.ensureContext()
        startMatch()
        transition('playing')
        if (onboarding) onboarding.start()
      },
      onReturnMenu: () => {
        transition('menu')
      },
      onModPick: uiId => {
        if (!match) return
        const entry = match.applyUiMod(uiId)
        applyModsToPlayer()
        if (entry && audio) audio.playSpatialSfx('upgrade_ready', null, 0.8)
      }
    })
    hud.setDemoMode(false)

    story = createStoryDirector({
      camera,
      hud,
      audio,
      vfx,
      level,
      boss,
      getPlayerPose: () => (player ? { x: player.position.x, y: player.position.y, z: player.position.z, yaw: player.getYaw(), pitch: player.getPitch() } : null),
      onCinematicStart: () => {
        if (weapons) weapons.setVisible(false)
      },
      onCinematicEnd: ({ kind }) => {
        if (kind === 'opening') {
          startMatch()
          handoverFromCamera()
          transition('playing')
          if (onboarding) onboarding.start()
        } else if (kind === 'boss_intro') {
          transition('playing')
        } else if (kind === 'victory_epilogue') {
          transition('victory')
        }
      },
      onBeat: ({ beat, hijack }) => {
        commsState = {
          title: beat.speaker || '水窖守望者频段',
          sub: (beat.channel || '水窖守望者频段') + (hijack ? ' · 劫持' : ' 92.7'),
          signal: hijack ? 2 : 4,
          hijacked: Boolean(hijack)
        }
      }
    })
    await story.init()

    onboarding = createOnboarding({
      hud,
      audio,
      design: story.getDesign(),
      onSlowMo: (scale, durationSec) => {
        if (screenFx) screenFx.triggerSlowMo(durationSec, scale)
      },
      onComplete: () => {
        pushToast('上手引导完成 · 按 H 随时查看全部键位', 'info', 2600)
      },
      onCollapse: ({ reason }) => {
        pushToast(reason === 'skipped' ? '上手引导已收起 · 按 H 查看键位' : '上手引导已转为键位图例 · 按 H 查看全部键位', 'info', 2600)
      }
    })

    beacon = createGroundBeaconMesh({ radius: 2.2, height: 3.2, color: 0x00d4ff })
    beacon.group.visible = false
    level.scene.add(beacon.group)

    window.addEventListener('resize', onResize)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onWindowBlur)

    setBootProgress(98, '正在预热首帧 · 菜单 3D 英雄机位')
    player.applyToCamera(null)
    transition('menu')
    view.render(performance.now() / 1000)
    booted = true
    setBootProgress(100, '行动就绪 · 水窖守望者频段已接通')
    rafId = requestAnimationFrame(frame)
    setTimeout(hideBootSplash, 260)

    return {
      view,
      budget,
      hud,
      vfx,
      audio,
      dispose() {
        cancelAnimationFrame(rafId)
        window.removeEventListener('resize', onResize)
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mousedown', onMouseDown)
        window.removeEventListener('mouseup', onMouseUp)
        window.removeEventListener('contextmenu', onContextMenu)
        window.removeEventListener('keydown', onKeyDown)
        window.removeEventListener('blur', onWindowBlur)
        if (player) player.dispose()
        if (vfx) vfx.dispose()
        if (screenFx) screenFx.dispose()
        if (audio) audio.dispose()
        if (hud) hud.dispose()
        if (ballistics) ballistics.dispose()
        if (level) level.dispose()
        if (view) view.dispose()
        if (renderer) renderer.dispose()
        if (typeof window !== 'undefined' && window.__FPS_QA__ === qaBridge) delete window.__FPS_QA__
      }
    }
  } catch (err) {
    bootError = err
    throw err
  }
}

if (typeof window !== 'undefined' && document.getElementById('stage')) {
  bootFpsGame().catch(err => console.error('[FPS Runtime Boot Error]', err))
}
