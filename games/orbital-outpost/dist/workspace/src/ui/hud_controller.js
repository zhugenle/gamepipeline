/**
 * S05A · 无 UI-Kits 从头定制 —— 全生命周期界面控制器（唯一对外契约）
 * --------------------------------------------------------------------------
 * 屏幕状态机：loading | menu | playing | paused | victory | defeat
 *
 * 对外契约（main.js / S06 只读对接）：
 *   - setScreenState(next, payload)      切换屏幕状态
 *   - updateHud(frame)                   局内遥测注入（同时兼容 S01 hud_data_contract 字段名与旧字段名）
 *   - callbacks: onStart / onMenuWeaponChange / onMenuDifficultyChange / onResume /
 *                onRestart / onReturnMenu / onSettingChange
 *   - 冒烟选择器：.fps-diff-btn[data-difficulty] · .fps-wslot[data-weapon-idx] ·
 *                .fps-menu-cta button[data-action="start"]
 *
 * 遥测模式：
 *   - auto（默认）：收到携带 S01 hud_data_contract 字段名的帧即切到 external；
 *   - preview：使用 concept/ui_gameplay_hud_concept.png 基准状态（S05A 定稿图用）；
 *   - external：100% 只读消费真实遥测。
 *   可用 setTelemetryMode(mode) 强制指定。
 */

import {
  createActionButton,
  createBootSplashBridge,
  createCustomSlider,
  createCustomToggle,
  createDirtyGate,
  createKeycap,
  createModalFrame,
  createOptionStepper,
  createResultArchiveCard,
  createSegmentedControl,
  createSvgIcon,
  createToastStack,
  installBespokeBaseTheme
} from './bespoke_primitives.js'
import { ORBITAL_CSS } from './ui_theme.js'
import { createWordmark } from './ui_icons.js'
import {
  createAmmoPanel,
  createBossHealthBar,
  createCompassStrip,
  createEngineCharge,
  createHandoffMask,
  createInteractionPrompt,
  createKillFeed,
  createLowHpVignette,
  createMenuAnnotations,
  createMissionBlock,
  createOpticalReticle,
  createSkillTray,
  createVitalsPanel,
  createWeaponCard,
  createWeaponRoster
} from './custom_widgets.js'
import { createPreviewDriver } from './ui_preview_driver.js'
import { createMenuStage } from '../scene/menu_stage.js'

const WEAPONS = [
  {
    id: 'rail_rifle',
    title: '01 // RAIL RIFLE',
    name: 'RAIL RIFLE',
    code: 'RW-77',
    capPips: 8,
    stats: [['ARMOR PIERCE'], ['TWIN RAIL'], ['HIGH VELOCITY']]
  },
  {
    id: 'plasma_scatter',
    title: '02 // PLASMA SCATTER',
    name: 'PLASMA SCATTER',
    code: 'PS-12',
    capPips: 6,
    stats: [['CLOSE RANGE'], ['WIDE SPREAD'], ['PLASMA BURST']]
  },
  {
    id: 'thermal_cutter',
    title: '03 // THERMAL CUTTER',
    name: 'THERMAL CUTTER',
    code: 'TC-04',
    capPips: 4,
    stats: [['MELEE BLADE'], ['THERMAL EDGE'], ['PARRY READY']]
  }
]

const DIFFICULTIES = [
  { value: 'recruit', label: 'RECRUIT', subLabel: '0.8X' },
  { value: 'veteran', label: 'VETERAN', subLabel: '1.0X' },
  { value: 'last_stand', label: 'LAST STAND', subLabel: '1.6X' }
]

const SKILLS = [
  { id: 'spore', key: 'Q', label: 'SPORE BURST', icon: 'spore', tone: 'cyan' },
  { id: 'resonance', key: 'E', label: 'RESONANCE', icon: 'resonance', tone: 'white' },
  { id: 'cutter', key: 'F', label: 'CUTTER', icon: 'cutter', tone: 'amber' }
]

const NAV_ITEMS = [
  { label: '01 // DEPLOY', action: 'nav-deploy' },
  { label: '02 // ARMORY', action: 'nav-armory' },
  { label: '03 // PROTOCOL', action: 'nav-protocol' },
  { label: '04 // SETTINGS', action: 'nav-settings' },
  { label: '05 // EXIT', action: 'nav-exit' }
]

/** S01 hud_data_contract 字段名（用于识别外部遥测） */
const CONTRACT_KEYS = [
  'hp',
  'armor',
  'weapon_slot',
  'weapon_name',
  'ammo_in_mag',
  'ammo_reserve',
  'capacitor_pips',
  'engine_charge_pct',
  'engine_integrity_pct',
  'wave_index',
  'wave_name',
  'enemies_remaining',
  'boss_hp_pct',
  'boss_phase',
  'boss_name',
  'skill_cooldowns',
  'resonance_charges',
  'objective_text',
  'kill_feed',
  'damage_direction',
  'hitmarker',
  'crosshair_spread',
  'interaction_prompt'
]

const BLANK_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function num(value, fallback) {
  const v = Number(value)
  return Number.isFinite(v) ? v : fallback
}

export function createHudController({
  root,
  onStart = () => {},
  onMenuWeaponChange = () => {},
  onMenuDifficultyChange = () => {},
  onResume = () => {},
  onRestart = () => {},
  onReturnMenu = () => {},
  onSettingChange = () => {}
} = {}) {
  if (!root) throw new Error('createHudController requires a root DOM element')

  installBespokeBaseTheme({}, ORBITAL_CSS)
  const bootSplash = createBootSplashBridge('#fps-boot-splash')
  const gate = createDirtyGate()
  const preview = createPreviewDriver()
  const disposables = []

  const layer = el('div', 'fps-bespoke-layer')
  root.appendChild(layer)

  let screenState = 'loading'
  let selectedDifficulty = DIFFICULTIES[1].value
  let selectedWeaponIdx = 0
  let telemetryMode = 'auto'
  let openPanelId = ''
  let stage = null
  let stageAssetsReady = false
  let menuFrames = 0
  let maskReleased = false
  let maskTimer = 0
  let lastNow = 0
  let portraitsApplied = false

  // =================================================================== 主菜单
  const menu = el('div', 'fps-menu')
  menu.appendChild(el('div', 'fps-menu__scrim'))

  const brand = el('div', 'fps-menu__brand')
  brand.appendChild(createWordmark('ORBITAL OUTPOST'))
  brand.appendChild(el('div', 'fps-menu__zh', '环星前哨'))
  const rule = el('div', 'fps-menu__rule')
  rule.append(
    el('span', 'fps-menu__rule-cyan'),
    el('span', 'fps-menu__rule-grey'),
    el('span', 'fps-menu__rule-para')
  )
  brand.appendChild(rule)
  menu.appendChild(brand)

  const nav = el('div', 'fps-menu__nav')
  const navButtons = NAV_ITEMS.map((item, index) =>
    createActionButton({
      root: nav,
      label: item.label,
      variant: 'secondary',
      action: item.action,
      onClick: () => onNav(index)
    })
  )
  navButtons[0].el.classList.add('is-current')
  menu.appendChild(nav)

  const diff = el('div', 'fps-menu__diff')
  diff.appendChild(el('div', 'fps-menu__difflabel', 'DIFFICULTY //'))
  const diffSeg = createSegmentedControl({
    root: diff,
    ariaLabel: 'Difficulty',
    options: DIFFICULTIES,
    value: selectedDifficulty,
    itemClass: 'fps-diff-btn',
    dataAttr: 'difficulty',
    onChange: value => {
      selectedDifficulty = value
      onMenuDifficultyChange(value)
    }
  })
  menu.appendChild(diff)

  const cta = el('div', 'fps-menu__cta fps-menu-cta')
  const deployBtn = createActionButton({
    root: cta,
    label: 'DEPLOY',
    icon: 'deploy',
    variant: 'primary',
    action: 'start',
    onClick: () => deploy()
  })
  menu.appendChild(cta)

  const cards = el('div', 'fps-menu__cards')
  const weaponCards = WEAPONS.map((weapon, index) =>
    createWeaponCard({
      root: cards,
      index,
      weapon,
      onSelect: idx => selectWeapon(idx, true)
    })
  )
  menu.appendChild(cards)

  const annot = createMenuAnnotations({ root: menu })
  annot.setViewportHeight(window.innerHeight)

  // ---- 面板（ARMORY / PROTOCOL） ----
  function createPanel(id, title, sub) {
    const panel = el('div', 'fps-panel')
    panel.dataset.panel = id
    const band = el('div', 'fps-panel__band')
    const bandText = el('div', 'fps-panel__bandtext')
    bandText.append(el('div', 'fps-panel__title', title), el('div', 'fps-panel__sub', sub))
    const close = el('button', 'fps-panel__close')
    close.type = 'button'
    close.setAttribute('aria-label', 'Close panel')
    close.appendChild(createSvgIcon('close', 14))
    close.addEventListener('click', () => closePanels())
    band.append(bandText, close)
    const body = el('div', 'fps-panel__body')
    panel.append(band, el('div', 'fps-panel__hazard'), body)
    menu.appendChild(panel)
    return { panel, body }
  }

  const armoryPanel = createPanel('armory', 'ARMORY', 'LOADOUT REGISTRY // 3 ASSETS')
  const armoryList = el('div', 'fps-panel__armory')
  const armoryRows = WEAPONS.map((weapon, index) => {
    const row = el('div', 'fps-panel__armoryrow')
    row.dataset.slot = String(index)
    const left = el('div')
    left.append(
      el('div', 'fps-panel__armoryname', weapon.name),
      el('div', 'fps-panel__armorymeta', weapon.code + ' // CAP ' + weapon.capPips + '/10')
    )
    row.appendChild(left)
    const btn = createActionButton({
      root: row,
      label: index === selectedWeaponIdx ? 'EQUIPPED' : 'EQUIP',
      variant: index === selectedWeaponIdx ? 'primary' : 'secondary',
      action: 'armory-equip',
      onClick: () => selectWeapon(index, true)
    })
    armoryList.appendChild(row)
    return { row, btn }
  })
  armoryPanel.body.appendChild(armoryList)

  const protocolPanel = createPanel('protocol', 'PROTOCOL', 'MISSION BRIEFING // CONTROLS')
  protocolPanel.body.appendChild(
    el(
      'div',
      'fps-panel__text',
      'Hold the pad while the orbital engine charges. Crawlers drill the deck, drones strafe the lanes, haulers lob arc mortars. Keep the engine integrity above zero until ignition locks.'
    )
  )
  const keyGrid = el('div', 'fps-panel__keys')
  for (const [key, label] of [
    ['WASD', 'MOVE'],
    ['SPACE', 'JUMP'],
    ['SHIFT', 'SLIDE'],
    ['Q', 'DASH'],
    ['LMB', 'FIRE'],
    ['RMB', 'AIM'],
    ['R', 'RELOAD'],
    ['1-3', 'WEAPON'],
    ['E / F', 'SKILL'],
    ['ESC', 'PAUSE']
  ]) {
    const row = el('div', 'fps-panel__keyrow')
    row.append(createKeycap(key), el('span', null, label))
    keyGrid.appendChild(row)
  }
  protocolPanel.body.appendChild(keyGrid)

  layer.appendChild(menu)

  const mask = createHandoffMask({ root: layer })

  function closePanels() {
    openPanelId = ''
    armoryPanel.panel.classList.remove('is-open')
    protocolPanel.panel.classList.remove('is-open')
    for (const btn of navButtons) btn.el.classList.remove('is-current')
    // 概念图默认高亮 01 // DEPLOY
    navButtons[0].el.classList.add('is-current')
  }

  function togglePanel(id) {
    const next = openPanelId === id ? '' : id
    closePanels()
    if (!next) return
    openPanelId = next
    if (next === 'armory') armoryPanel.panel.classList.add('is-open')
    if (next === 'protocol') protocolPanel.panel.classList.add('is-open')
    navButtons[next === 'armory' ? 1 : 2].el.classList.add('is-current')
  }

  function onNav(index) {
    if (index === 0) {
      closePanels()
      deploy()
      return
    }
    if (index === 1) {
      togglePanel('armory')
      return
    }
    if (index === 2) {
      togglePanel('protocol')
      return
    }
    if (index === 3) {
      closePanels()
      settingsModal.setOpen(true)
      return
    }
    closePanels()
    exitModal.setOpen(true)
  }

  function deploy() {
    closePanels()
    onStart({ difficulty: selectedDifficulty, weaponIndex: selectedWeaponIdx })
  }

  function selectWeapon(index, notify = false) {
    const next = Math.max(0, Math.min(WEAPONS.length - 1, Number(index) || 0))
    selectedWeaponIdx = next
    weaponCards.forEach((card, i) => card.setActive(i === next))
    armoryRows.forEach((item, i) => {
      item.row.classList.toggle('is-active', i === next)
      item.btn.setLabel(i === next ? 'EQUIPPED' : 'EQUIP')
      item.btn.setVariant(i === next ? 'primary' : 'secondary')
    })
    if (stage) stage.setWeapon(next)
    applySilhouettes()
    if (notify) onMenuWeaponChange(next)
  }

  function applyPortraits() {
    if (!stage || portraitsApplied) return
    portraitsApplied = true
    for (let i = 0; i < WEAPONS.length; i++) {
      const url = stage.renderPortrait(i)
      if (url) weaponCards[i].setArt(url)
    }
    applySilhouettes()
  }

  function applySilhouettes() {
    if (!stage || !roster || !ammoPanel) return
    for (let i = 0; i < WEAPONS.length; i++) {
      const url = stage.renderSilhouette(i)
      if (url) roster.setSilhouette(i, url)
    }
    const current = stage.renderSilhouette(selectedWeaponIdx)
    if (current) ammoPanel.setSilhouette(current)
  }

  // =================================================================== 局内 HUD
  const hud = el('div', 'fps-hud')
  const mission = createMissionBlock({ root: hud })
  const compass = createCompassStrip({ root: hud })
  const charge = createEngineCharge({ root: hud })
  const boss = createBossHealthBar({ root: hud })
  const roster = createWeaponRoster({ root: hud, weapons: WEAPONS })
  const killFeed = createKillFeed({ root: hud })
  const vitals = createVitalsPanel({ root: hud })
  const skillTray = createSkillTray({ root: hud, skills: SKILLS })
  const ammoPanel = createAmmoPanel({ root: hud })
  const prompt = createInteractionPrompt({ root: hud })
  const vignette = createLowHpVignette({ root: hud })
  const reticle = createOpticalReticle({ root: hud })
  layer.appendChild(hud)

  // =================================================================== 系统弹窗
  const toastStack = createToastStack({ root: layer })

  const pauseModal = createModalFrame({
    root: layer,
    id: 'pause',
    title: 'SYSTEM PAUSED',
    subtitle: 'COMBAT TELEMETRY STANDBY',
    closable: true,
    onClose: () => onResume()
  })
  const pauseButtons = [
    createActionButton({
      root: pauseModal.footer,
      label: 'RESUME',
      icon: 'deploy',
      variant: 'primary',
      action: 'resume',
      onClick: () => onResume()
    }),
    createActionButton({
      root: pauseModal.footer,
      label: 'SETTINGS',
      icon: 'gear',
      variant: 'secondary',
      action: 'pause-settings',
      onClick: () => settingsModal.setOpen(true)
    }),
    createActionButton({
      root: pauseModal.footer,
      label: 'RESTART',
      icon: 'restart',
      variant: 'secondary',
      action: 'restart',
      onClick: () => onRestart()
    }),
    createActionButton({
      root: pauseModal.footer,
      label: 'ABORT',
      subLabel: 'MAIN MENU',
      icon: 'abort',
      variant: 'danger',
      action: 'abort',
      onClick: () => onReturnMenu()
    })
  ]

  const settingsModal = createModalFrame({
    root: layer,
    id: 'settings',
    title: 'COMBAT SETTINGS',
    subtitle: 'BESPOKE CONTROLS // ZERO NATIVE INPUTS',
    closable: true
  })
  const SETTINGS_DEFAULTS = { masterVolume: 84, mouseSensitivity: 1, fov: 78, invertY: false, dynamicMusic: true, hudDensity: 'STANDARD' }
  const volSlider = createCustomSlider({
    root: settingsModal.body,
    label: 'MASTER VOLUME',
    min: 0,
    max: 100,
    step: 1,
    value: SETTINGS_DEFAULTS.masterVolume,
    unit: '%',
    onChange: v => onSettingChange('masterVolume', v / 100)
  })
  const sensSlider = createCustomSlider({
    root: settingsModal.body,
    label: 'MOUSE SENSITIVITY',
    min: 0.2,
    max: 3,
    step: 0.05,
    value: SETTINGS_DEFAULTS.mouseSensitivity,
    format: v => v.toFixed(2) + 'X',
    onChange: v => onSettingChange('mouseSensitivity', v)
  })
  const fovSlider = createCustomSlider({
    root: settingsModal.body,
    label: 'FIELD OF VIEW',
    min: 68,
    max: 105,
    step: 1,
    value: SETTINGS_DEFAULTS.fov,
    unit: ' DEG',
    onChange: v => onSettingChange('fov', v)
  })
  const invertToggle = createCustomToggle({
    root: settingsModal.body,
    label: 'INVERT Y-AXIS',
    checked: SETTINGS_DEFAULTS.invertY,
    onChange: v => onSettingChange('invertY', v)
  })
  const musicToggle = createCustomToggle({
    root: settingsModal.body,
    label: 'DYNAMIC COMBAT MUSIC',
    checked: SETTINGS_DEFAULTS.dynamicMusic,
    onChange: v => onSettingChange('dynamicMusic', v)
  })
  const densityStepper = createOptionStepper({
    root: settingsModal.body,
    label: 'HUD TELEMETRY DENSITY',
    options: ['STANDARD', 'COMPACT', 'MINIMAL'],
    value: SETTINGS_DEFAULTS.hudDensity,
    onChange: v => onSettingChange('hudDensity', v)
  })
  const settingsButtons = [
    createActionButton({
      root: settingsModal.footer,
      label: 'RESET',
      icon: 'restart',
      variant: 'ghost',
      action: 'settings-reset',
      onClick: () => {
        volSlider.setValue(SETTINGS_DEFAULTS.masterVolume)
        sensSlider.setValue(SETTINGS_DEFAULTS.mouseSensitivity)
        fovSlider.setValue(SETTINGS_DEFAULTS.fov)
        invertToggle.setValue(SETTINGS_DEFAULTS.invertY)
        musicToggle.setValue(SETTINGS_DEFAULTS.dynamicMusic)
        densityStepper.setValue(SETTINGS_DEFAULTS.hudDensity)
        onSettingChange('masterVolume', SETTINGS_DEFAULTS.masterVolume / 100)
        onSettingChange('mouseSensitivity', SETTINGS_DEFAULTS.mouseSensitivity)
        onSettingChange('fov', SETTINGS_DEFAULTS.fov)
        onSettingChange('invertY', SETTINGS_DEFAULTS.invertY)
        onSettingChange('dynamicMusic', SETTINGS_DEFAULTS.dynamicMusic)
        onSettingChange('hudDensity', SETTINGS_DEFAULTS.hudDensity)
        toastStack.push({ title: 'SETTINGS RESET', detail: 'DEFAULTS RESTORED', tone: 'cyan' })
      }
    }),
    createActionButton({
      root: settingsModal.footer,
      label: 'APPLY & CLOSE',
      icon: 'check',
      variant: 'primary',
      action: 'settings-apply',
      onClick: () => settingsModal.setOpen(false)
    })
  ]

  const exitModal = createModalFrame({
    root: layer,
    id: 'exit',
    title: 'EXIT OUTPOST',
    subtitle: 'SESSION CONTROL // CONFIRM REQUIRED',
    closable: true,
    tone: 'danger'
  })
  exitModal.body.appendChild(
    el('div', 'fps-panel__text', 'Closing the session releases the pad and returns the outpost to standby. Relaunch is available at any time.')
  )
  const exitButtons = [
    createActionButton({
      root: exitModal.footer,
      label: 'CONFIRM EXIT',
      icon: 'abort',
      variant: 'danger',
      action: 'exit-confirm',
      onClick: () => {
        exitModal.setOpen(false)
        sessionOverlay.classList.add('is-open')
      }
    }),
    createActionButton({
      root: exitModal.footer,
      label: 'CANCEL',
      icon: 'close',
      variant: 'secondary',
      action: 'exit-cancel',
      onClick: () => exitModal.setOpen(false)
    })
  ]

  const sessionOverlay = el('div', 'fps-session')
  const sessionFrame = el('div', 'fps-session__frame')
  sessionFrame.append(
    el('div', 'fps-session__title', 'SESSION CLOSED'),
    el('div', 'fps-session__sub', 'OUTPOST LINK RETAINED // AWAITING RELAUNCH')
  )
  const relaunchBtn = createActionButton({
    root: sessionFrame,
    label: 'RELAUNCH OUTPOST',
    subLabel: 'RETURN TO MAIN MENU',
    icon: 'restart',
    variant: 'primary',
    action: 'relaunch',
    onClick: () => {
      sessionOverlay.classList.remove('is-open')
      onReturnMenu()
    }
  })
  sessionOverlay.appendChild(sessionFrame)
  layer.appendChild(sessionOverlay)

  const resultCard = createResultArchiveCard({
    root: layer,
    onRetry: () => onRestart(),
    onReturnMenu: () => onReturnMenu()
  })

  const widgets = [
    mission,
    compass,
    charge,
    boss,
    roster,
    killFeed,
    vitals,
    skillTray,
    ammoPanel,
    prompt,
    vignette,
    reticle,
    annot,
    toastStack,
    mask,
    diffSeg,
    pauseModal,
    settingsModal,
    exitModal,
    resultCard,
    volSlider,
    sensSlider,
    fovSlider,
    invertToggle,
    musicToggle,
    densityStepper,
    deployBtn,
    relaunchBtn,
    ...navButtons,
    ...weaponCards,
    ...pauseButtons,
    ...settingsButtons,
    ...exitButtons,
    ...armoryRows.map(item => item.btn)
  ]

  // =================================================================== 3D 舞台
  function ensureStage() {
    if (stage) return stage
    const qa = typeof window !== 'undefined' ? window.__FPS_QA__ : null
    if (!qa || !qa.view || !qa.camera || !qa.scene) return null
    stage = createMenuStage({ view: qa.view, camera: qa.camera, scene: qa.scene })
    stage.setWeapon(selectedWeaponIdx)
    stage.onFrame = (anchors, frames) => {
      menuFrames = frames
      annot.update(anchors)
      if (!maskReleased && frames >= 2 && stageAssetsReady) releaseMask()
    }
    stage.whenReady.then(() => {
      stageAssetsReady = true
      applyPortraits()
      if (!maskReleased && menuFrames >= 2) releaseMask()
    })
    return stage
  }

  function releaseMask() {
    if (maskReleased) return
    maskReleased = true
    clearTimeout(maskTimer)
    mask.release()
  }

  function enterMenu() {
    ensureStage()
    if (stage) stage.setActive(true)
    menuFrames = 0
    if (!maskReleased) {
      clearTimeout(maskTimer)
      maskTimer = setTimeout(() => releaseMask(), 700)
    }
  }

  function leaveMenu() {
    if (stage) stage.setActive(false)
    releaseMask()
  }

  // =================================================================== 状态机
  function setScreenState(next, payload = null) {
    screenState = next
    const isMenu = next === 'menu'
    const isPaused = next === 'paused'
    const showHud = next === 'playing' || isPaused
    menu.classList.toggle('is-open', isMenu)
    hud.classList.toggle('is-open', showHud)
    pauseModal.setOpen(isPaused)
    if (!isMenu && !isPaused) {
      settingsModal.setOpen(false)
      exitModal.setOpen(false)
    }
    const showResult = next === 'victory' || next === 'defeat'
    if (showResult) resultCard.update({ outcome: next, ...(payload || {}) })
    resultCard.setOpen(showResult)
    if (isMenu) enterMenu()
    else leaveMenu()
    if (next === 'playing') {
      preview.reset()
      reticle.reset()
      lastNow = 0
    }
  }

  // =================================================================== 遥测
  const DETECT_KEYS = CONTRACT_KEYS.filter(key => key !== 'hp')
  const ext = { ...preview.state }

  function hasContractField(frame) {
    if (!frame || typeof frame !== 'object') return false
    for (const key of DETECT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(frame, key)) return true
    }
    return false
  }

  function normalizeExternal(frame) {
    const s = ext
    s.hp = num(frame.hp, s.hp)
    s.maxHp = num(frame.maxHp ?? frame.max_hp, s.maxHp)
    s.armor = num(frame.armor, s.armor)
    s.coolant = num(frame.coolant ?? frame.coolant_pct, s.coolant)
    s.weaponSlot = num(frame.weapon_slot ?? frame.weaponIndex, s.weaponSlot)
    s.ammo = num(frame.ammo_in_mag ?? frame.ammo, s.ammo)
    s.reserve = num(frame.ammo_reserve ?? frame.reserve, s.reserve)
    s.pips = num(frame.capacitor_pips, Math.round((1 - num(frame.heat, 0)) * 7))
    s.engineCharge = num(frame.engine_charge_pct, s.engineCharge)
    s.engineIntegrity = num(frame.engine_integrity_pct, s.engineIntegrity)
    s.waveIndex = num(frame.wave_index, s.waveIndex)
    const label = typeof frame.waveLabel === 'string' ? frame.waveLabel.split('//')[1] : ''
    s.objective = frame.objective_text ?? (label ? label.trim() : s.objective)
    s.hostiles = num(frame.enemies_remaining, s.hostiles)
    s.heading = num(frame.heading, s.heading)
    s.weaponName = frame.weapon_name ?? (WEAPONS[s.weaponSlot] ? WEAPONS[s.weaponSlot].name : s.weaponName)
    const bossFrame = frame.boss
    if (bossFrame && typeof bossFrame === 'object') {
      const maxHp = Math.max(1, num(bossFrame.maxHp, 1))
      s.bossVisible = bossFrame.visible !== false && num(bossFrame.hp, 1) > 0
      s.bossName = bossFrame.name ?? s.bossName
      s.bossHpPct = (num(bossFrame.hp, 0) / maxHp) * 100
      s.bossPhase = num(bossFrame.phase, s.bossPhase)
    } else {
      s.bossVisible = Number.isFinite(Number(frame.boss_hp_pct)) ? Number(frame.boss_hp_pct) > 0 : false
      s.bossHpPct = num(frame.boss_hp_pct, 0)
      s.bossPhase = num(frame.boss_phase, s.bossPhase)
      if (frame.boss_name) s.bossName = frame.boss_name
    }
    s.skillCooldowns = frame.skill_cooldowns ?? frame.skillCooldowns ?? s.skillCooldowns
    s.killFeed = Array.isArray(frame.kill_feed) ? frame.kill_feed : s.killFeed
    s.interactionPrompt = frame.interaction_prompt ?? ''
    s.ads = Boolean(frame.ads)
    s.reloading = Boolean(frame.reloading)
    s.reloadPct = num(frame.reload_pct, 0)
    s.spread = num(frame.crosshair_spread ?? frame.spread, s.spread)
    const marker = frame.hitmarker
    s.hit = marker === 'hit' || marker === 'crit' || frame.hitConfirm === true
    s.crit = marker === 'crit' || frame.hitCrit === true
    const dir = frame.damage_direction
    if (dir === null || dir === undefined) {
      s.damageArc = null
    } else if (typeof dir === 'number') {
      s.damageArc = { angle: dir, strength: 0.7 }
    } else {
      s.damageArc = { angle: num(dir.angle, 0), strength: num(dir.severity, 0.7) }
    }
    s.damageNumber = frame.damage_number
      ? { value: num(frame.damage_number.value, 0), crit: Boolean(frame.damage_number.crit) }
      : null
    return s
  }

  function applyState(s, dt) {
    const weapon = WEAPONS[s.weaponSlot] || WEAPONS[0]
    mission.update({
      waveIndex: s.waveIndex,
      objective: s.objective,
      integrityPct: s.engineIntegrity,
      hostiles: s.hostiles
    })
    compass.update(s.heading)
    charge.update(s.engineCharge)
    boss.update({ visible: s.bossVisible, name: s.bossName, hpPct: s.bossHpPct, phase: s.bossPhase })
    roster.update(s.weaponSlot)
    killFeed.update(s.killFeed)
    vitals.update({ armor: s.armor, hp: s.hp, maxHp: s.maxHp, coolantPct: s.coolant })
    skillTray.update(s.skillCooldowns)
    ammoPanel.update({
      ammo: s.ammo,
      reserve: s.reserve,
      name: weapon.name + ' // ' + weapon.code,
      pips: s.pips,
      low: s.ammo <= 5
    })
    prompt.update(s.interactionPrompt)
    vignette.update(s.hp / Math.max(1, s.maxHp))
    reticle.update(
      {
        ads: s.ads,
        spread: s.spread,
        reloading: s.reloading,
        reloadPct: s.reloadPct,
        hit: s.hit,
        crit: s.crit,
        damageArc: s.damageArc,
        damageNumber: s.damageNumber
      },
      dt
    )
  }

  function updateHud(frame = {}) {
    const now = typeof performance !== 'undefined' ? performance.now() : 0
    const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 1 / 60
    lastNow = now
    if (telemetryMode === 'auto' && hasContractField(frame)) telemetryMode = 'external'
    const state = telemetryMode === 'external' ? normalizeExternal(frame) : preview.sample(dt)
    applyState(state, dt)
  }

  const onResize = () => {
    annot.setViewportHeight(window.innerHeight)
  }
  window.addEventListener('resize', onResize)

  selectWeapon(selectedWeaponIdx, false)

  return {
    uiMode: 'bespoke',
    setScreenState,
    updateHud,
    pushToast: opts => toastStack.push(opts),
    setBootProgress: (pct, text) => bootSplash.setProgress(pct, text),
    hideBootSplash: () => bootSplash.hide(),
    selectMenuWeapon: idx => selectWeapon(idx, true),
    setDifficulty: id => diffSeg.setValue(id),
    setTelemetryMode(mode) {
      telemetryMode = mode === 'preview' || mode === 'external' ? mode : 'auto'
    },
    getTelemetryMode: () => telemetryMode,
    getState: () => ({
      screenState,
      uiMode: 'bespoke',
      selectedDifficulty,
      selectedWeaponIdx,
      telemetryMode,
      openPanelId
    }),
    dispose() {
      window.removeEventListener('resize', onResize)
      clearTimeout(maskTimer)
      for (const widget of widgets) widget?.dispose?.()
      if (stage) stage.dispose()
      layer.remove()
    }
  }
}

