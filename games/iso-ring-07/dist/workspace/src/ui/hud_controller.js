/**
 * ISO-RING 07 · S05A Full-Lifecycle UI Controller (Knowledge de-SDK · pure HTML/CSS + SVG + Canvas 2D)
 *
 * Visual bible: concept/ui_main_menu_concept.png (MM07 radial tactical hub) +
 *               concept/ui_gameplay_hud_concept.png (4-quadrant tactical HUD) +
 *               concept/ui_components_sheet.png (design system master)
 * Quantitative contract: concept/concept_manifest.json#ui_layout_spec
 * Narrative / onboarding single source: design/world_story.json + design/controls_onboarding.json
 *
 * Screen states: loading | menu | playing | paused | victory | defeat (+ cinematic states)
 *
 * HOST CONTRACT (S06 wires real telemetry, this file stays visually frozen):
 *   - updateHud(frame): host injects live state. Any field the host omits falls back to the
 *     frozen design baseline so the S05A style shots show the complete HUD.
 *   - callbacks: onStart / onMenuWeaponChange / onMenuDifficultyChange / onResume / onRestart /
 *     onReturnMenu / onSettingChange / onUpgradeSelect
 *   - DEMO MODE: active until the host sends any live-telemetry field (gates / bioCharge /
 *     radar / comms / sentry / objective / telemetry) or calls setDemoMode(false).
 *
 * Center 30% aiming viewport is never occluded in playing state (1080p & 720p verified).
 */
import {
  clamp,
  createBootSplashBridge,
  createCustomSlider,
  createCustomToggle,
  createDirtyGate,
  createKeycap,
  createModalFrame,
  createOptionStepper,
  createSegmentedControl,
  createToastStack,
  el,
  html,
  installUiTheme,
  setText,
  svgIcon
} from './bespoke_primitives.js'
import { createMenuStage } from '../scene/menu_stage.js'
import {
  createActionPromptDock,
  createAmmoBlock,
  createBossHealthBar,
  createCombatText,
  createCommsCard,
  createDamageArcs,
  createKeybindLegend,
  createObjectiveTracker,
  createOpticalReticle,
  createSectorRadar,
  createSpatialMarkers,
  createWeaponSlotBar
} from './custom_widgets.js'

const DESIGN_W = 1920
const DESIGN_H = 1080

/** Radial dial geometry in 1920x1080 design space (concept-aligned). */
const DIAL = { cx: 960, cy: 540, r1: 186, r2: 252, r3: 420, r4: 460 }
const DEPLOY_ARC = { from: 200, to: 250, thickness: 18 }
/** Frozen action-prompt baseline (concept bottom-center "[Q] START TRACKER SCAN"). */
const DEMO_ACTION_PROMPT = { key: 'Q', text: 'START TRACKER SCAN', tone: 'amber' }
/**
 * Node angles / radii measured from concept/ui_main_menu_concept.png (1920x1080 reference):
 *   BRIEFING marker (1155, 271) - ARMORY marker (1160, 526) - SETTINGS marker (553, 680) - ARCHIVE marker (508, 419)
 */
const NODE_LAYOUT = [
  { id: 'briefing', label: 'BRIEFING', angle: 306, radius: 332, side: 'right' },
  { id: 'armory', label: 'ARMORY', angle: 356, radius: 200, side: 'right' },
  { id: 'settings', label: 'SETTINGS', angle: 161, radius: 430, side: 'left' },
  { id: 'archive', label: 'ARCHIVE', angle: 195, radius: 468, side: 'left' }
]

const WEAPON_DETAIL = {
  wpn_pulse_rifle: '中近距全能主力：高频脉冲连射，ADS 收束点射猎手喉囊与母皇酸囊；每第 12 发为谐振脉冲弹。',
  wpn_thermal_scatter: '近距清群与焚毁生物质：一次泵动喷射 8 枚热能弹丸并带出火舌，可剥开巢核护膜。',
  gadget_sentry_turret: '阵地防守核心：部署后自动索敌的扇形扫描机枪，可被撞毁或腐蚀，按 [E] 回收补给。'
}

const DIFFICULTIES = [
  { value: 'recruit', label: 'RECRUIT', subLabel: '0.65x' },
  { value: 'standard', label: 'STANDARD', subLabel: '1.0x' },
  { value: 'veteran', label: 'VETERAN', subLabel: '1.35x' }
]

const WEAPON_SLOTS = [
  { id: 'wpn_pulse_rifle', label: 'PULSE RIFLE', code: 'HX-7', icon: 'rifle' },
  { id: 'wpn_thermal_scatter', label: 'THERMAL CANNON', code: 'TF-12', icon: 'cannon' },
  { id: 'gadget_sentry_turret', label: 'SENTRY', code: 'S-3', icon: 'sentry' }
]

const SKILLS = [
  { key: 'Q', label: 'TRACKER' },
  { key: 'E', label: 'SENTRY' },
  { key: 'F', label: 'BASH' }
]

const DEFAULT_LEGEND = [
  { key: 'WASD', label: 'MOVE' },
  { key: 'SHIFT', label: 'SPRINT' },
  { key: 'LMB', label: 'FIRE' },
  { key: 'RMB', label: 'AIM' },
  { key: '1 / 2 / 3', label: 'WEAPON' },
  { key: 'Q', label: 'TRACKER' },
  { key: 'E', label: 'SENTRY' },
  { key: 'F', label: 'STOCK BASH' },
  { key: 'R', label: 'RELOAD' },
  { key: 'H', label: 'CONTROLS' }
]

/** Frozen design baseline (only used for fields the host does not inject). */
const DEMO = {
  waveLabel: 'WAVE 03 // CLEAR NEST CORE',
  gates: [
    { progress: 0.42, state: 'SEALED' },
    { progress: 0.18, state: 'SEALED' },
    { progress: 0.66, state: 'SEALED' }
  ],
  bioCharge: 0.58,
  life: 0.86,
  armor: 0.62,
  boss: { visible: true, name: 'MATRIARCH', hp: 0.72, maxHp: 1, phase: 1, totalPhases: 3, phaseProgress: 0.5, weakpoints: [true, true, false] },
  alerts: [
    { tone: 'amber', text: 'UNAUTHORIZED ACCESS DETECTED' },
    { tone: 'cyan', text: 'CONTAINMENT BREACH IN SECTOR 7' },
    { tone: 'danger', text: 'CREW CASUALTY IN PROGRESS' }
  ],
  signal: 0.86,
  modLabel: 'ARMORY MOD',
  blips: [
    { bearing: -18, dist: 11, kind: 'hostile' },
    { bearing: 24, dist: 19, kind: 'hostile' },
    { bearing: 58, dist: 27, kind: 'hostile' },
    { bearing: -52, dist: 33, kind: 'objective' },
    { bearing: 6, dist: 36, kind: 'objective' },
    { bearing: -70, dist: 22, kind: 'sentry' }
  ],
  ammo: 24,
  reserve: 120,
  heat: 0.62,
  sentry: 'STANDBY',
  cooldowns: [0, 0.35, 0]
}

const LIVE_FIELDS = ['gates', 'bioCharge', 'radar', 'comms', 'sentry', 'objective', 'telemetry']

function polar(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180
  return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r]
}

function arcPath(cx, cy, r, fromDeg, toDeg) {
  const [x0, y0] = polar(cx, cy, r, fromDeg)
  const [x1, y1] = polar(cx, cy, r, toDeg)
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
}

export function createHudController({
  root,
  bridge = null,
  gameTitle = '隔离环七号 // ISO-RING 07',
  subtitle = 'DAY 1095 // CONTAINMENT BREACH',
  worldBriefing = '',
  difficulties = DIFFICULTIES,
  weapons = WEAPON_SLOTS,
  onStart = () => {},
  onMenuWeaponChange = () => {},
  onMenuDifficultyChange = () => {},
  onResume = () => {},
  onRestart = () => {},
  onReturnMenu = () => {},
  onSettingChange = () => {},
  onUpgradeSelect = () => {}
} = {}) {
  if (!root) throw new Error('createHudController requires a root DOM element')
  installUiTheme()

  const bootSplash = createBootSplashBridge('#fps-boot-splash')
  const gate = createDirtyGate()
  const disposables = []
  const qa = () => bridge || (typeof window !== 'undefined' ? window.__FPS_QA__ : null)

  /* ------------------------------------------------------------------ design space */
  const design = el('div', 'fps-design')
  design.id = 'fps-ui-design'
  root.appendChild(design)

  const state = {
    screen: 'menu',
    difficulty: 'standard',
    weaponIndex: 0,
    demo: true,
    settings: {
      masterVolume: 0.8,
      sfxVolume: 0.9,
      bgmVolume: 0.65,
      mouseSensitivity: 1,
      fov: 78,
      invertY: false,
      showGuidance: true,
      enablePrologue: true,
      reduceMotion: false,
      subtitleScale: 1
    },
    design: null,
    story: null,
    controls: null
  }

  /* ------------------------------------------------------------------ MENU (MM07) */
  const menuLayer = el('div', 'fps-menu')
  menuLayer.setAttribute('data-screen', 'menu')

  const vignette = el('div', 'fps-menu-vignette')
  menuLayer.appendChild(vignette)

  // --- title block (svg_vector wordmark, concept bbox [96,84,620,148])
  const titleBlock = el('header', 'fps-menu-title')
  const wordmark = html(`
    <svg class="fps-title-wordmark" viewBox="0 0 620 74" width="620" height="74" role="img" aria-label="${gameTitle}">
      <path class="fps-title-rule" d="M0 68h168"/>
      <path class="fps-title-rule is-short" d="M176 68h22"/>
      <path class="fps-title-mark" d="M0 0h10v3H0z"/>
      <text class="fps-title-text" x="0" y="52">
        <tspan class="fps-title-cjk">隔离环七号</tspan>
        <tspan class="fps-title-sep" dx="16">//</tspan>
        <tspan class="fps-title-latin" dx="16">ISO-RING 07</tspan>
      </text>
    </svg>`)
  const subline = el('div', 'fps-menu-subline', subtitle)
  const brief = el('div', 'fps-menu-brief')
  const briefLabel = el('div', 'fps-menu-brief-label', 'MISSION BRIEF // 任务简报')
  const briefText = el('p', 'fps-menu-brief-text', worldBriefing)
  brief.append(briefLabel, briefText)
  brief.style.display = worldBriefing ? '' : 'none'
  titleBlock.append(wordmark, subline, brief)
  menuLayer.appendChild(titleBlock)

  // --- difficulty (top-right)
  const diffSeg = createSegmentedControl({
    options: difficulties.map(d => ({ value: d.value, label: d.label, subLabel: d.subLabel, dataset: { difficulty: d.value } })),
    value: state.difficulty,
    className: 'fps-menu-diff',
    itemClass: 'fps-diff-btn',
    ariaLabel: 'difficulty',
    onChange: value => {
      state.difficulty = value
      onMenuDifficultyChange(value)
      menuStage?.setDifficulty(value)
    }
  })
  menuLayer.appendChild(diffSeg.el)
  disposables.push(diffSeg)

  // --- radial dial (pointer-transparent SVG)
  const dialSvg = html(`<svg class="fps-dial" viewBox="0 0 ${DESIGN_W} ${DESIGN_H}" width="${DESIGN_W}" height="${DESIGN_H}" aria-hidden="true">
    <g class="fps-dial-rings">
      <circle cx="${DIAL.cx}" cy="${DIAL.cy}" r="${DIAL.r1}" class="fps-dial-ring is-hairline"/>
      <circle cx="${DIAL.cx}" cy="${DIAL.cy}" r="${DIAL.r2}" class="fps-dial-ring is-rim"/>
      <circle cx="${DIAL.cx}" cy="${DIAL.cy}" r="${DIAL.r3}" class="fps-dial-ring is-base"/>
      <circle cx="${DIAL.cx}" cy="${DIAL.cy}" r="${DIAL.r4}" class="fps-dial-ring is-outer"/>
      <path class="fps-dial-hi" d="${arcPath(DIAL.cx, DIAL.cy, DIAL.r4, -72, -28)}"/>
    </g>
    <g class="fps-dial-ticks"></g>
    <g class="fps-dial-markers"></g>
  </svg>`)
  const ticksGroup = dialSvg.querySelector('.fps-dial-ticks')
  for (let a = 0; a < 360; a += 3) {
    const major = a % 15 === 0
    const [x0, y0] = polar(DIAL.cx, DIAL.cy, DIAL.r1 - (major ? 10 : 5), a)
    const [x1, y1] = polar(DIAL.cx, DIAL.cy, DIAL.r1, a)
    const tick = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    tick.setAttribute('x1', x0.toFixed(2))
    tick.setAttribute('y1', y0.toFixed(2))
    tick.setAttribute('x2', x1.toFixed(2))
    tick.setAttribute('y2', y1.toFixed(2))
    tick.setAttribute('class', major ? 'fps-dial-tick is-major' : 'fps-dial-tick')
    ticksGroup.appendChild(tick)
  }
  const markersGroup = dialSvg.querySelector('.fps-dial-markers')
  menuLayer.appendChild(dialSvg)

  // --- DEPLOY CTA (amber arc + rotated label)
  const [ax0, ay0] = polar(DIAL.cx, DIAL.cy, DIAL.r3, DEPLOY_ARC.from)
  const [ax1, ay1] = polar(DIAL.cx, DIAL.cy, DIAL.r3, DEPLOY_ARC.to)
  // Generous hit box: the concept arc alone is a thin rotated stroke that is easy to miss / mis-click.
  const CTA_PAD = 34
  const ctaLeft = Math.min(ax0, ax1) - CTA_PAD
  const ctaTop = Math.min(ay0, ay1) - CTA_PAD
  const ctaW = Math.abs(ax1 - ax0) + CTA_PAD * 2
  const ctaH = Math.abs(ay1 - ay0) + CTA_PAD * 2
  const deployBtn = el('button', 'fps-menu-cta')
  deployBtn.type = 'button'
  deployBtn.setAttribute('data-action', 'start')
  deployBtn.setAttribute('aria-label', 'DEPLOY // 开始任务')
  deployBtn.style.left = ctaLeft + 'px'
  deployBtn.style.top = ctaTop + 'px'
  deployBtn.style.width = ctaW + 'px'
  deployBtn.style.height = ctaH + 'px'
  const [labelX, labelY] = polar(DIAL.cx, DIAL.cy, DIAL.r3, (DEPLOY_ARC.from + DEPLOY_ARC.to) / 2)
  deployBtn.appendChild(
    html(`<svg class="fps-cta-svg" viewBox="${ctaLeft} ${ctaTop} ${ctaW} ${ctaH}" width="${ctaW}" height="${ctaH}" aria-hidden="true">
      <path class="fps-cta-band" d="${arcPath(DIAL.cx, DIAL.cy, DIAL.r3, DEPLOY_ARC.from, DEPLOY_ARC.to)}"/>
      <path class="fps-cta-arc" d="${arcPath(DIAL.cx, DIAL.cy, DIAL.r3, DEPLOY_ARC.from + 1.2, DEPLOY_ARC.to - 1.2)}"/>
      <path class="fps-cta-cap" d="${arcPath(DIAL.cx, DIAL.cy, DIAL.r3, DEPLOY_ARC.from - 1.4, DEPLOY_ARC.from - 0.2)}"/>
      <text class="fps-cta-label" x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" transform="rotate(${(DEPLOY_ARC.from + DEPLOY_ARC.to) / 2 + 90} ${labelX.toFixed(1)} ${labelY.toFixed(1)})" text-anchor="middle">DEPLOY</text>
    </svg>`)
  )
  // Horizontal, non-rotated CTA chip inside the hit box: [ENTER] DEPLOY.
  const [chipX, chipY] = polar(DIAL.cx, DIAL.cy, DIAL.r3 - 52, (DEPLOY_ARC.from + DEPLOY_ARC.to) / 2)
  const chip = el('div', 'fps-cta-chip')
  chip.appendChild(createKeycap('ENTER', { wide: true }))
  chip.appendChild(el('span', 'fps-cta-chip-text', 'DEPLOY'))
  chip.style.left = (chipX - ctaLeft).toFixed(1) + 'px'
  chip.style.top = (chipY - ctaTop).toFixed(1) + 'px'
  deployBtn.appendChild(chip)
  menuLayer.appendChild(deployBtn)

  // --- nav nodes
  const navWrap = el('nav', 'fps-menu-nodes')
  navWrap.setAttribute('aria-label', 'main menu')
  const nodeButtons = NODE_LAYOUT.map(node => {
    const [mx, my] = polar(DIAL.cx, DIAL.cy, node.radius ?? DIAL.r3, node.angle)
    const marker = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    marker.setAttribute('cx', mx.toFixed(2))
    marker.setAttribute('cy', my.toFixed(2))
    marker.setAttribute('r', '6')
    marker.setAttribute('class', 'fps-dial-marker')
    markersGroup.appendChild(marker)

    const btn = el('button', 'fps-menu-node')
    btn.type = 'button'
    btn.setAttribute('data-nav', node.id)
    btn.appendChild(el('span', 'fps-menu-node-label', node.label))
    const W = 132
    const H = 44
    let left
    if (node.side === 'right') left = mx + 24
    else if (node.side === 'left') left = mx - 24 - W
    else left = mx - W / 2
    btn.style.left = Math.round(left) + 'px'
    btn.style.top = Math.round(my - H / 2) + 'px'
    btn.style.width = W + 'px'
    btn.style.height = H + 'px'
    navWrap.appendChild(btn)
    return { id: node.id, btn, marker }
  })
  menuLayer.appendChild(navWrap)

  // --- loadout rail (bottom-left) — required interactive weapon slots
  const loadout = el('div', 'fps-menu-loadout')
  loadout.appendChild(el('div', 'fps-menu-loadout-label', 'ARMORY // LOADOUT'))
  const loadoutRow = el('div', 'fps-menu-loadout-row')
  const wslotButtons = weapons.map((w, idx) => {
    const btn = el('button', 'fps-wslot')
    btn.type = 'button'
    btn.setAttribute('data-weapon-idx', String(idx))
    btn.setAttribute('aria-pressed', idx === 0 ? 'true' : 'false')
    btn.appendChild(el('span', 'fps-wslot-idx', String(idx + 1)))
    btn.appendChild(svgIcon(w.icon, 'fps-wslot-icon'))
    const meta = el('span', 'fps-wslot-meta')
    meta.append(el('span', 'fps-wslot-code', w.code))
    meta.append(el('span', 'fps-wslot-name', w.label))
    btn.appendChild(meta)
    loadoutRow.appendChild(btn)
    return btn
  })
  loadout.appendChild(loadoutRow)
  menuLayer.appendChild(loadout)

  // --- footer hint
  const footer = el('footer', 'fps-menu-footer')
  const footerInner = el('div', 'fps-menu-footer-inner')
  const hint = (keys, text) => {
    const group = el('span', 'fps-menu-hint')
    for (const k of keys) group.appendChild(createKeycap(k, { wide: k.length > 1 }))
    group.appendChild(el('span', 'fps-menu-hint-text', text))
    return group
  }
  footerInner.append(hint(['W', 'S'], 'SELECT'), el('span', 'fps-menu-dot', '·'), hint(['ENTER'], 'CONFIRM'), el('span', 'fps-menu-dot', '·'), hint(['H'], 'CONTROLS'))
  footer.appendChild(footerInner)
  menuLayer.appendChild(footer)

  design.appendChild(menuLayer)

  /* ------------------------------------------------------------------ GAMEPLAY HUD */
  const hudLayer = el('div', 'fps-hud')
  hudLayer.setAttribute('data-screen', 'playing')
  hudLayer.hidden = true

  const objWrap = el('div', 'fps-hud-tl')
  const objective = createObjectiveTracker()
  const vitals = el('div', 'fps-vitals')
  const lifeRow = el('div', 'fps-vital')
  const lifeFill = el('div', 'fps-vital-fill')
  const lifeTrack = el('div', 'fps-vital-track')
  lifeTrack.appendChild(lifeFill)
  lifeRow.append(el('span', 'fps-vital-label', 'LIFE'), lifeTrack)
  const armorRow = el('div', 'fps-vital')
  const armorFill = el('div', 'fps-vital-fill is-armor')
  const armorTrack = el('div', 'fps-vital-track')
  armorTrack.appendChild(armorFill)
  armorRow.append(el('span', 'fps-vital-label', 'ARMOR'), armorTrack)
  vitals.append(lifeRow, armorRow)
  objWrap.append(objective.el, vitals)

  const bossWrap = el('div', 'fps-hud-tc')
  const bossBar = createBossHealthBar()
  bossWrap.appendChild(bossBar.el)
  const bossHint = el('div', 'fps-boss-hint', '')
  bossWrap.appendChild(bossHint)

  const commsWrap = el('div', 'fps-hud-tr')
  const comms = createCommsCard()
  commsWrap.appendChild(comms.el)

  const legendWrap = el('div', 'fps-hud-lm')
  const legend = createKeybindLegend({ items: DEFAULT_LEGEND })
  legendWrap.appendChild(legend.el)

  const radarWrap = el('div', 'fps-hud-bl')
  const radar = createSectorRadar()
  radarWrap.appendChild(radar.el)

  const wbarWrap = el('div', 'fps-hud-bc')
  const wbar = createWeaponSlotBar({ slots: weapons, skills: SKILLS })
  wbarWrap.appendChild(wbar.el)

  const ammoWrap = el('div', 'fps-hud-br')
  const ammo = createAmmoBlock()
  ammoWrap.appendChild(ammo.el)

  const dockWrap = el('div', 'fps-hud-dock')
  const dock = createActionPromptDock()
  dockWrap.appendChild(dock.el)

  const centerWrap = el('div', 'fps-hud-center')
  const reticle = createOpticalReticle()
  const dmgArcs = createDamageArcs()
  const markers = createSpatialMarkers()
  const combatText = createCombatText()
  centerWrap.append(dmgArcs.el, markers.el, combatText.el, reticle.el)

  const modDraft = el('div', 'fps-moddraft')
  modDraft.hidden = true
  const modHead = el('div', 'fps-moddraft-head')
  const modTimer = el('span', 'fps-moddraft-timer', '')
  modHead.append(el('span', 'fps-moddraft-title', 'EMERGENCY REFIT // 应急改装协议'), modTimer)
  const modCards = el('div', 'fps-moddraft-cards')
  modDraft.append(modHead, modCards)

  hudLayer.append(objWrap, bossWrap, commsWrap, legendWrap, radarWrap, wbarWrap, ammoWrap, dockWrap, centerWrap, modDraft)
  design.appendChild(hudLayer)

  /* ------------------------------------------------------------------ NARRATIVE LAYER */
  const storyLayer = el('div', 'fps-story')
  const letterTop = el('div', 'fps-letterbox is-top')
  const letterBottom = el('div', 'fps-letterbox is-bottom')
  const stamp = el('div', 'fps-stamp')
  const cinemaSub = el('div', 'fps-cinema-sub')
  const radioCard = el('div', 'fps-radio')
  radioCard.hidden = true
  const radioPortrait = el('div', 'fps-radio-portrait')
  const radioBody = el('div', 'fps-radio-body')
  const radioSpeaker = el('div', 'fps-radio-speaker', '')
  const radioText = el('div', 'fps-radio-text', '')
  const radioWave = el('div', 'fps-radio-wave')
  for (let i = 0; i < 16; i++) radioWave.appendChild(el('i', 'fps-radio-bar'))
  radioBody.append(radioSpeaker, radioText, radioWave)
  radioCard.append(radioPortrait, radioBody)
  const bossCard = el('div', 'fps-bosscard')
  bossCard.hidden = true
  const bossCardTitle = el('div', 'fps-bosscard-title', '')
  const bossCardSub = el('div', 'fps-bosscard-sub', '')
  bossCard.append(bossCardTitle, bossCardSub)
  const skipHint = el('div', 'fps-skip-hint')
  skipHint.appendChild(createKeycap('SPACE', { wide: true }))
  skipHint.appendChild(el('span', 'fps-skip-hint-text', 'SKIP'))
  storyLayer.append(letterTop, letterBottom, stamp, cinemaSub, skipHint, radioCard, bossCard)
  design.appendChild(storyLayer)

  const toasts = createToastStack({ parent: design })
  disposables.push(toasts)

  /* ------------------------------------------------------------------ MODALS */
  const modalLayer = el('div', 'fps-modals')
  design.appendChild(modalLayer)

  const onModalClosed = () => syncPauseModal()
  const settingsModal = createModalFrame({ id: 'settings', title: 'SYSTEM SETTINGS', subtitle: '系统设置 // 灵敏度 · 视场 · 音量 · 引导', onClose: onModalClosed })
  const keybindModal = createModalFrame({ id: 'keybinds', title: 'CONTROLS REFERENCE', subtitle: '键位速查 // 随时按 [H] 展开或收起', onClose: onModalClosed })
  const briefingModal = createModalFrame({ id: 'briefing', title: 'MISSION BRIEFING', subtitle: '任务简报 // 隔离环 7 号舱', wide: true, onClose: onModalClosed })
  const armoryModal = createModalFrame({ id: 'armory', title: 'ARMORY', subtitle: '应急改装武装 // 三槽位', wide: true, onClose: onModalClosed })
  const archiveModal = createModalFrame({ id: 'archive', title: 'ARCHIVE', subtitle: '值更档案 // 远岸号 · 隔离环 7 号舱', wide: true, onClose: onModalClosed })
  const pauseModal = createModalFrame({ id: 'pause', title: 'PAUSED', subtitle: 'SYSTEM LOCKDOWN // 系统锁定', onClose: onModalClosed })
  const resultModal = createModalFrame({ id: 'result', title: 'MISSION COMPLETE', subtitle: '任务结算', wide: true, onClose: onModalClosed })
  const modals = [settingsModal, keybindModal, briefingModal, armoryModal, archiveModal, pauseModal, resultModal]
  for (const m of modals) modalLayer.appendChild(m.el)

  // keybind sheet is a non-blocking side reference (never blocks the DEPLOY CTA)
  keybindModal.el.classList.add('is-sheet')

  /* ------------------------------------------------------------------ settings body */
  const settingsBody = settingsModal.body
  const tabDefs = [
    { value: 'video', label: 'VIDEO' },
    { value: 'audio', label: 'AUDIO' },
    { value: 'controls', label: 'CONTROLS' },
    { value: 'access', label: 'ACCESSIBILITY' }
  ]
  const settingsTabs = createSegmentedControl({ options: tabDefs, value: 'video', className: 'fps-settings-tabs', itemClass: 'fps-opt-btn', ariaLabel: 'settings sections' })
  settingsBody.appendChild(settingsTabs.el)
  const panes = {}
  for (const tab of tabDefs) {
    const pane = el('div', 'fps-settings-pane')
    pane.hidden = tab.value !== 'video'
    panes[tab.value] = pane
    settingsBody.appendChild(pane)
  }
  disposables.push(settingsTabs)

  const sliders = {}
  const addSlider = (pane, key, label, min, max, step, unit, format) => {
    const s = createCustomSlider({
      label,
      min,
      max,
      step,
      value: state.settings[key],
      unit,
      format,
      onInput: () => {},
      onChange: v => {
        state.settings[key] = v
        onSettingChange(key, v)
      }
    })
    sliders[key] = s
    pane.appendChild(s.el)
    disposables.push(s)
  }
  addSlider(panes.video, 'fov', 'FIELD OF VIEW', 60, 110, 1, '°', v => `${Math.round(v)}°`)
  addSlider(panes.audio, 'masterVolume', 'MASTER VOLUME', 0, 1, 0.01, '', v => `${Math.round(v * 100)}%`)
  addSlider(panes.audio, 'sfxVolume', 'SFX VOLUME', 0, 1, 0.01, '', v => `${Math.round(v * 100)}%`)
  addSlider(panes.audio, 'bgmVolume', 'BGM VOLUME', 0, 1, 0.01, '', v => `${Math.round(v * 100)}%`)
  addSlider(panes.controls, 'mouseSensitivity', 'MOUSE SENSITIVITY', 0.2, 3, 0.05, 'x', v => `${v.toFixed(2)}x`)

  const addToggle = (pane, key, label, description) => {
    const t = createCustomToggle({
      label,
      description,
      checked: state.settings[key],
      onChange: v => {
        state.settings[key] = v
        onSettingChange(key, v)
        if (key === 'showGuidance') legend.setCollapsed(!v)
      }
    })
    pane.appendChild(t.el)
    disposables.push(t)
    return t
  }
  addToggle(panes.controls, 'invertY', 'INVERT Y AXIS', '反转垂直视角')
  addToggle(panes.controls, 'showGuidance', 'HUD GUIDANCE', '显示按键图例与动作提示坞')
  addToggle(panes.controls, 'enablePrologue', 'PLAYABLE PROLOGUE', '开场实景引导（可随时按 [SPACE] 跳过）')
  addToggle(panes.access, 'reduceMotion', 'REDUCE MOTION', '降低界面动效')

  const diffLabel = el('div', 'fps-settings-label', 'DIFFICULTY')
  const settingsDiff = createSegmentedControl({
    options: difficulties.map(d => ({ value: d.value, label: d.label })),
    value: state.difficulty,
    className: 'fps-settings-diff',
    itemClass: 'fps-opt-btn',
    ariaLabel: 'difficulty',
    onChange: v => {
      state.difficulty = v
      diffSeg.setValue(v)
      settingsDiff.setValue(v)
      onMenuDifficultyChange(v)
      menuStage?.setDifficulty(v)
    }
  })
  panes.controls.append(diffLabel, settingsDiff.el)
  disposables.push(settingsDiff)

  const subStepper = createOptionStepper({
    label: 'SUBTITLE SCALE',
    min: 0.8,
    max: 1.6,
    step: 0.1,
    value: state.settings.subtitleScale,
    format: v => `${Math.round(v * 100)}%`,
    onChange: v => {
      state.settings.subtitleScale = v
      onSettingChange('subtitleScale', v)
      design.style.setProperty('--ui-subtitle-scale', String(v))
    }
  })
  panes.access.appendChild(subStepper.el)
  disposables.push(subStepper)

  settingsTabs.el.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-value]')
    if (!btn) return
    const value = btn.getAttribute('data-value')
    for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== value
  })

  /* ------------------------------------------------------------------ keybind body */
  const keybindBody = keybindModal.body
  const keybindGrid = el('div', 'fps-keygrid')
  keybindBody.appendChild(keybindGrid)

  function renderKeybinds(list) {
    keybindGrid.textContent = ''
    const groups = new Map()
    for (const item of list) {
      const cat = item.category || 'system'
      if (!groups.has(cat)) groups.set(cat, [])
      groups.get(cat).push(item)
    }
    for (const [cat, items] of groups) {
      const group = el('div', 'fps-keygroup')
      group.appendChild(el('div', 'fps-keygroup-title', cat.toUpperCase()))
      for (const item of items) {
        const row = el('div', 'fps-keyrow')
        const keys = el('span', 'fps-keyrow-keys')
        for (const k of item.keys || []) keys.appendChild(createKeycap(String(k), { wide: String(k).length > 1 }))
        row.append(keys, el('span', 'fps-keyrow-label', item.label || item.action_id || ''))
        if (item.description) row.appendChild(el('span', 'fps-keyrow-desc', item.description))
        group.appendChild(row)
      }
      keybindGrid.appendChild(group)
    }
  }
  renderKeybinds([
    { action_id: 'move', keys: ['W', 'A', 'S', 'D'], label: '全向移动', category: 'movement' },
    { action_id: 'sprint_jump', keys: ['Shift', 'Space'], label: '冲刺 / 跳跃', category: 'movement' },
    { action_id: 'crouch', keys: ['C'], label: '蹲伏', category: 'movement' },
    { action_id: 'fire', keys: ['LMB'], label: '开火 / 部署', category: 'combat' },
    { action_id: 'ads', keys: ['RMB'], label: '精确瞄准 (ADS)', category: 'combat' },
    { action_id: 'reload', keys: ['R'], label: '换弹', category: 'combat' },
    { action_id: 'weapon_switch', keys: ['1', '2', '3'], label: '切换武装', category: 'weapon' },
    { action_id: 'tracker_ping', keys: ['Q'], label: '追踪脉冲扫描', category: 'skill' },
    { action_id: 'sentry_quick', keys: ['E'], label: '哨戒机枪部署 / 回收', category: 'skill' },
    { action_id: 'stock_bash', keys: ['F'], label: '枪托冲撞', category: 'skill' },
    { action_id: 'objective_panel', keys: ['TAB'], label: '目标与巢核档案', category: 'system' },
    { action_id: 'controls_help', keys: ['H'], label: '键位速查', category: 'system' },
    { action_id: 'pause_settings', keys: ['ESC'], label: '暂停 / 设置', category: 'system' }
  ])

  /* ------------------------------------------------------------------ pause body */
  const pauseBody = pauseModal.body
  const pauseStats = el('div', 'fps-pause-stats')
  const pauseBtns = el('div', 'fps-pause-actions')
  const resumeBtn = el('button', 'fps-btn is-primary')
  resumeBtn.type = 'button'
  resumeBtn.setAttribute('data-action', 'resume')
  resumeBtn.appendChild(svgIcon('arrow', 'fps-btn-icon'))
  resumeBtn.appendChild(el('span', 'fps-btn-label', 'RESUME'))
  const pauseSettingsBtn = el('button', 'fps-btn')
  pauseSettingsBtn.type = 'button'
  pauseSettingsBtn.setAttribute('data-action', 'settings')
  pauseSettingsBtn.appendChild(el('span', 'fps-btn-label', 'SETTINGS'))
  const pauseControlsBtn = el('button', 'fps-btn')
  pauseControlsBtn.type = 'button'
  pauseControlsBtn.setAttribute('data-action', 'controls')
  pauseControlsBtn.appendChild(el('span', 'fps-btn-label', 'CONTROLS'))
  const abortBtn = el('button', 'fps-btn is-danger')
  abortBtn.type = 'button'
  abortBtn.setAttribute('data-action', 'abort')
  abortBtn.appendChild(el('span', 'fps-btn-label', 'ABORT TO MENU'))
  pauseBtns.append(resumeBtn, pauseSettingsBtn, pauseControlsBtn, abortBtn)
  pauseBody.append(pauseStats, pauseBtns)

  /* ------------------------------------------------------------------ result body */
  const resultBody = resultModal.body
  const resultLayout = el('div', 'fps-result')
  const resultMetrics = el('div', 'fps-result-metrics')
  const resultRank = el('div', 'fps-result-rank')
  const resultRankIcon = svgIcon('rank', 'fps-result-rank-icon')
  const resultRankText = el('span', 'fps-result-rank-text', 'S')
  resultRank.append(resultRankIcon, resultRankText)
  const resultEpilogue = el('p', 'fps-result-epilogue', '')
  const resultActions = el('div', 'fps-result-actions')
  const retryBtn = el('button', 'fps-btn is-primary')
  retryBtn.type = 'button'
  retryBtn.setAttribute('data-action', 'restart')
  retryBtn.appendChild(el('span', 'fps-btn-label', 'RETRY'))
  const resultMenuBtn = el('button', 'fps-btn')
  resultMenuBtn.type = 'button'
  resultMenuBtn.setAttribute('data-action', 'return-menu')
  resultMenuBtn.appendChild(el('span', 'fps-btn-label', 'RETURN TO MENU'))
  resultActions.append(retryBtn, resultMenuBtn)
  resultLayout.append(resultMetrics, resultRank)
  resultBody.append(resultLayout, resultEpilogue, resultActions)

  /* ------------------------------------------------------------------ menu stage */
  let menuStage = null
  function ensureMenuStage() {
    if (menuStage) return menuStage
    const q = qa()
    if (!q || !q.camera || !q.scene) return null
    menuStage = createMenuStage({ view: q.view || null, scene: q.scene, camera: q.camera })
    menuStage.setDifficulty(state.difficulty)
    menuStage.setWeapon(state.weaponIndex)
    return menuStage
  }

  /* ------------------------------------------------------------------ layout scaling */
  function fitDesign() {
    const w = window.innerWidth || DESIGN_W
    const h = window.innerHeight || DESIGN_H
    const scale = Math.min(w / DESIGN_W, h / DESIGN_H)
    design.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(4)})`
    design.dataset.scale = scale.toFixed(4)
    radar.resize(clamp((window.devicePixelRatio || 1) * scale, 1, 3))
  }
  window.addEventListener('resize', fitDesign)
  fitDesign()

  /* ------------------------------------------------------------------ helpers */
  function closeAllModals(except = null) {
    for (const m of modals) {
      if (m !== except && m.isOpen) m.setOpen(false)
    }
  }

  /** Host callbacks must never strand the UI: on failure force the intended screen state via the QA bridge. */
  function safeCall(fn, fallbackState, payload) {
    try {
      fn(payload)
    } catch (err) {
      console.warn('[ui] host callback failed, forcing screen state ->', fallbackState, err)
      if (fallbackState) qa()?.transition?.(fallbackState)
    }
  }

  /** While paused, closing a sub-modal must fall back to the pause sheet instead of stranding the game. */
  function syncPauseModal() {
    if (state.screen !== 'paused') return
    if (modals.some(m => m.isOpen)) return
    openModal(pauseModal)
  }

  function openModal(modal) {
    for (const m of modals) {
      if (m !== modal && m.isOpen) m.setOpen(false)
    }
    modal.setOpen(true)
  }

  function setWeaponIndex(idx, emit = true) {
    const next = clamp(Math.round(idx), 0, weapons.length - 1)
    state.weaponIndex = next
    for (let i = 0; i < wslotButtons.length; i++) {
      const active = i === next
      wslotButtons[i].classList.toggle('is-active', active)
      wslotButtons[i].setAttribute('aria-pressed', active ? 'true' : 'false')
      if (active) wslotButtons[i].setAttribute('data-active', 'true')
      else wslotButtons[i].removeAttribute('data-active')
    }
    menuStage?.setWeapon(next)
    if (emit) onMenuWeaponChange(next)
  }

  /* ------------------------------------------------------------------ menu events */
  deployBtn.addEventListener('click', () => {
    highlightNode(0)
    closeAllModals()
    safeCall(onStart, 'playing', { difficulty: state.difficulty, weaponIndex: state.weaponIndex })
  })

  for (const node of nodeButtons) {
    node.btn.addEventListener('click', () => {
      highlightNode(menuItems.findIndex(item => item.id === node.id))
      if (node.id === 'briefing') openModal(briefingModal)
      else if (node.id === 'armory') openModal(armoryModal)
      else if (node.id === 'settings') openModal(settingsModal)
      else if (node.id === 'archive') openModal(archiveModal)
    })
  }

  for (let i = 0; i < wslotButtons.length; i++) {
    wslotButtons[i].addEventListener('click', () => setWeaponIndex(i))
  }

  resumeBtn.addEventListener('click', () => {
    pauseModal.setOpen(false)
    safeCall(onResume, 'playing')
  })
  pauseSettingsBtn.addEventListener('click', () => openModal(settingsModal))
  pauseControlsBtn.addEventListener('click', () => openModal(keybindModal))
  abortBtn.addEventListener('click', () => {
    pauseModal.setOpen(false)
    safeCall(onReturnMenu, 'menu')
  })
  retryBtn.addEventListener('click', () => {
    resultModal.setOpen(false)
    safeCall(onRestart, 'playing')
  })
  resultMenuBtn.addEventListener('click', () => {
    resultModal.setOpen(false)
    safeCall(onReturnMenu, 'menu')
  })

  // DEPLOY is a first-class menu item and the default selection, so [W][S] + [ENTER] starts the match.
  const menuItems = [{ id: 'deploy', btn: deployBtn, marker: null }, ...nodeButtons]
  let nodeCursor = 0
  function highlightNode(index) {
    nodeCursor = (index + menuItems.length) % menuItems.length
    for (let i = 0; i < menuItems.length; i++) {
      const item = menuItems[i]
      item.btn.classList.toggle('is-selected', i === nodeCursor)
      if (item.marker) item.marker.classList.toggle('is-selected', i === nodeCursor)
    }
  }
  highlightNode(0)

  const onKeyDown = ev => {
    const openDialog = modals.find(m => m.isOpen)
    if (ev.code === 'Escape') {
      if (openDialog) {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        const wasPause = openDialog === pauseModal
        openDialog.setOpen(false)
        if (wasPause) safeCall(onResume, 'playing')
        else syncPauseModal()
      }
      return
    }
    if (ev.code === 'KeyH') {
      if (state.screen === 'loading') return
      ev.preventDefault()
      ev.stopImmediatePropagation()
      if (keybindModal.isOpen) keybindModal.setOpen(false)
      else openModal(keybindModal)
      return
    }
    if (openDialog) return
    if (state.screen === 'menu') {
      if (ev.code === 'KeyW' || ev.code === 'ArrowUp') {
        ev.preventDefault()
        highlightNode(nodeCursor - 1)
      } else if (ev.code === 'KeyS' || ev.code === 'ArrowDown') {
        ev.preventDefault()
        highlightNode(nodeCursor + 1)
      } else if (ev.code === 'Enter' || ev.code === 'NumpadEnter') {
        ev.preventDefault()
        menuItems[nodeCursor].btn.click()
      }
    }
  }
  window.addEventListener('keydown', onKeyDown)

  /* ------------------------------------------------------------------ story / onboarding content */
  let radioTimer = 0
  let bossCardTimer = 0

  function applyDesign(designBundle) {
    if (!designBundle) return
    state.design = designBundle
    state.story = designBundle.worldStory || null
    state.controls = designBundle.controlsOnboarding || null
    if (designBundle.menuBriefing) {
      setText(briefText, designBundle.menuBriefing)
      brief.style.display = ''
    }
    if (Array.isArray(designBundle.keybindings) && designBundle.keybindings.length) renderKeybinds(designBundle.keybindings)
    if (Array.isArray(designBundle.hudLegendItems) && designBundle.hudLegendItems.length) {
      legend.setItems(
        designBundle.hudLegendItems.map(item => ({
          key: item.key,
          label: String(item.label || '').split(' / ')[0].toUpperCase()
        }))
      )
    }
    // briefing modal
    briefingModal.body.textContent = ''
    const briefHead = el('p', 'fps-brief-lead', designBundle.menuBriefing || '')
    briefingModal.body.appendChild(briefHead)
    const beats = designBundle.narrativeBeats || []
    if (beats.length) {
      const list = el('div', 'fps-brief-beats')
      for (const beat of beats) {
        const row = el('div', 'fps-brief-beat')
        row.appendChild(el('span', 'fps-brief-beat-channel', String(beat.channel || beat.trigger || '').toUpperCase()))
        row.appendChild(el('span', 'fps-brief-beat-speaker', beat.speaker || ''))
        row.appendChild(el('span', 'fps-brief-beat-line', beat.line || ''))
        list.appendChild(row)
      }
      briefingModal.body.appendChild(list)
    }
    // armory modal
    armoryModal.body.textContent = ''
    const cards = el('div', 'fps-armory-cards')
    for (const w of weapons) {
      const card = el('div', 'fps-armory-card')
      const head = el('div', 'fps-armory-card-head')
      head.appendChild(svgIcon(w.icon, 'fps-armory-icon'))
      const titles = el('div', 'fps-armory-titles')
      titles.append(el('div', 'fps-armory-code', w.code))
      titles.append(el('div', 'fps-armory-name', w.label))
      head.appendChild(titles)
      card.appendChild(head)
      const detail = (designBundle.worldStory && null) || null
      card.appendChild(el('p', 'fps-armory-desc', WEAPON_DETAIL[w.id] || ''))
      cards.appendChild(card)
      void detail
    }
    armoryModal.body.appendChild(cards)
    const modNote = el('p', 'fps-armory-note', '生物电荷达到 150 / 320 时自动为当前武装升阶至 MK-II / MK-III；每摧毁一处巢核可三选一加装战术模组。')
    armoryModal.body.appendChild(modNote)
    // archive modal
    archiveModal.body.textContent = ''
    const story = designBundle.worldStory || {}
    const archiveLead = el('p', 'fps-brief-lead', story.logline || '')
    archiveModal.body.appendChild(archiveLead)
    const acts = story.story_arc?.acts || []
    if (acts.length) {
      const list = el('div', 'fps-archive-acts')
      for (const act of acts) {
        const row = el('div', 'fps-archive-act')
        row.appendChild(el('span', 'fps-archive-phase', String(act.phase || '').toUpperCase()))
        row.appendChild(el('span', 'fps-archive-title', act.title || ''))
        row.appendChild(el('span', 'fps-archive-summary', act.summary || ''))
        list.appendChild(row)
      }
      archiveModal.body.appendChild(list)
    }
    const cues = story.world_setting?.environmental_storytelling_cues || []
    if (cues.length) {
      const list = el('ul', 'fps-archive-cues')
      for (const cue of cues) list.appendChild(el('li', '', cue))
      archiveModal.body.appendChild(list)
    }
  }

  /* ------------------------------------------------------------------ state machine */
  function setScreenState(next) {
    state.screen = next
    const inMenu = next === 'menu'
    const inPlay = next === 'playing'
    const inPause = next === 'paused'
    const inResult = next === 'victory' || next === 'defeat'
    const inCinematic = /intro|cold_open|cutscene|prologue/.test(String(next))

    menuLayer.hidden = !inMenu
    hudLayer.hidden = !(inPlay || inPause)
    storyLayer.classList.toggle('is-active', inPlay || inPause || inCinematic)
    design.dataset.screen = next

    if (inPlay || inCinematic) closeAllModals()

    // Pause / result / cinematic screens must release the pointer lock: while it is held
    // every mouse event is delivered to the #stage canvas and the modal buttons become
    // unclickable. The host re-requests the lock in onResume / onRestart / onStart.
    if (!inPlay && document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      try {
        document.exitPointerLock()
      } catch (err) {
        /* lock already released */
      }
    }

    if (inMenu) {
      closeAllModals()
      menuStage = ensureMenuStage()
      menuStage?.enter()
    } else {
      menuStage?.exit()
    }

    if (inPause) {
      if (!resultModal.isOpen) openModal(pauseModal)
      pauseStats.textContent = ''
      pauseStats.appendChild(el('span', 'fps-pause-stat', 'RESTART TO PROCEED OR CONTACT ADMINISTRATOR'))
    } else if (!inResult) {
      pauseModal.setOpen(false)
    }

    if (inResult) {
      showResult({ outcome: next })
    } else {
      resultModal.setOpen(false)
    }

    if (!inPlay && !inPause) {
      dock.setPrompt({})
    }
    legend.setCollapsed(!state.settings.showGuidance)
  }

  function showResult({ outcome = 'victory', metrics = null, epilogue = '' } = {}) {
    const win = outcome === 'victory'
    setText(resultModal.panel.querySelector('.fps-modal-title'), win ? 'MISSION COMPLETE' : 'SIGNAL LOST')
    setText(resultModal.panel.querySelector('.fps-modal-sub'), win ? '任务完成 // 41 人全部在册' : '生命信号中断 // 隔离环重新陷入黑暗')
    resultMetrics.textContent = ''
    const rows = metrics || [
      { label: 'TIME', value: '00:12:47' },
      { label: 'KILLS', value: '032' },
      { label: 'NEST CORES', value: '3 / 3' },
      { label: 'RANK', value: 'S' }
    ]
    for (const row of rows) {
      const node = el('div', 'fps-result-metric')
      node.append(el('span', 'fps-result-metric-label', row.label), el('span', 'fps-result-metric-value', row.value))
      resultMetrics.appendChild(node)
    }
    const endings = state.design?.endings || {}
    setText(resultEpilogue, epilogue || (win ? endings.victory : endings.defeat) || '')
    setText(resultRankText, rows.find(r => r.label === 'RANK')?.value || 'S')
    resultRank.classList.toggle('is-fail', !win)
    openModal(resultModal)
  }

  /* ------------------------------------------------------------------ HUD update */
  const frameState = { last: 0 }

  function updateHud(frame = {}) {
    if (state.screen !== 'playing' && state.screen !== 'paused') return
    const now = performance.now()
    if (now - frameState.last > 16) {
      frameState.last = now
      radar.update({}, now)
      dmgArcs.update(0.016)
      combatText.update(0.016)
    }

    const live = LIVE_FIELDS.some(field => frame[field] !== undefined)
    if (live && state.demo) state.demo = false

    const waveLabel = frame.waveLabel ?? DEMO.waveLabel
    objective.update({
      waveLabel,
      gates: frame.gates ?? (state.demo ? DEMO.gates : undefined),
      bioCharge: frame.bioCharge ?? (state.demo ? DEMO.bioCharge : undefined)
    })

    const hp = Number(frame.hp)
    const maxHp = Number(frame.maxHp) || 100
    const lifeRatio = Number.isFinite(hp) ? clamp(hp / maxHp, 0, 1) : state.demo ? DEMO.life : 1
    if (gate.changed('life', lifeRatio)) {
      lifeFill.style.width = `${(lifeRatio * 100).toFixed(1)}%`
      lifeRow.classList.toggle('is-low', lifeRatio < 0.3)
    }
    const armorRatio = Number.isFinite(Number(frame.armor)) ? clamp(Number(frame.armor) / (Number(frame.maxArmor) || 80), 0, 1) : state.demo ? DEMO.armor : 1
    if (gate.changed('armor', armorRatio)) armorFill.style.width = `${(armorRatio * 100).toFixed(1)}%`

    const bossFrame = frame.boss && frame.boss.visible === false && state.demo ? DEMO.boss : frame.boss ?? DEMO.boss
    bossBar.update(bossFrame)
    if (frame.bossHint !== undefined && gate.changed('bossHint', frame.bossHint)) setText(bossHint, frame.bossHint)

    comms.update({
      alerts: frame.comms?.alerts ?? frame.alerts ?? (state.demo ? DEMO.alerts : []),
      signal: frame.comms?.signal ?? frame.signal ?? (state.demo ? DEMO.signal : 0.5),
      modLabel: frame.modLabel ?? DEMO.modLabel,
      modVisible: frame.modVisible ?? true
    })

    ammo.update({
      ammo: frame.ammo ?? DEMO.ammo,
      reserve: frame.reserve ?? DEMO.reserve,
      heat: frame.heat ?? (state.demo ? DEMO.heat : 0),
      reloading: frame.reloading,
      sentry: frame.sentry ?? (state.demo ? DEMO.sentry : 'OFFLINE')
    })

    wbar.update({
      activeIndex: frame.weaponIndex ?? state.weaponIndex,
      cooldowns: frame.skillCooldowns ? [frame.skillCooldowns.Q || 0, frame.skillCooldowns.E || 0, frame.skillCooldowns.F || 0] : state.demo ? DEMO.cooldowns : [0, 0, 0],
      highlightKey: frame.highlightSkill,
      slotLabels: frame.slotLabels,
      slotTiers: frame.slotTiers
    })

    reticle.update({
      mode: frame.ads ? 'ads' : 'hip',
      spread: frame.spread ?? 0,
      hitState: frame.hitCrit ? 'crit' : frame.hitConfirm ? 'hit' : 'none',
      reloadProgress: frame.reloadProgress ?? (frame.reloading ? 0.5 : 0),
      locked: frame.locked
    })

    if (frame.blips || frame.radar) {
      const blips = frame.radar?.blips ?? frame.blips
      radar.update({ blips, alert: frame.radar?.alert ?? frame.radarAlert, ping: frame.radar?.ping }, now)
    } else if (state.demo) {
      radar.update({ blips: DEMO.blips }, now)
    }
    if (frame.markers) markers.update(frame.markers)
    if (frame.actionPrompt !== undefined) dock.setPrompt(frame.actionPrompt || {})
    else if (state.demo) dock.setPrompt(DEMO_ACTION_PROMPT)
  }

  /* ------------------------------------------------------------------ narrative API */
  function pushRadioBeat({ speaker = '环务 // RINGWARDEN-7', line = '', channel = '舱务广播', tone = 'amber', portrait = 'ringwarden_crt', durationMs = 5200 } = {}) {
    if (!line) return
    radioCard.hidden = false
    radioCard.dataset.tone = tone
    radioCard.dataset.portrait = portrait
    setText(radioSpeaker, `${speaker} · ${channel}`)
    setText(radioText, line)
    radioCard.classList.remove('is-in')
    void radioCard.offsetWidth
    radioCard.classList.add('is-in')
    clearTimeout(radioTimer)
    radioTimer = setTimeout(() => {
      radioCard.classList.remove('is-in')
      setTimeout(() => {
        radioCard.hidden = true
      }, 320)
    }, durationMs)
  }

  function setLetterbox(active, { aspect = 2.35 } = {}) {
    const bar = clamp((DESIGN_H - DESIGN_W / aspect) / 2, 0, 220)
    letterTop.style.height = `${bar}px`
    letterBottom.style.height = `${bar}px`
    storyLayer.classList.toggle('is-letterbox', Boolean(active))
  }

  function setCinemaSubtitle(line, { speaker = '' } = {}) {
    setText(cinemaSub, line ? (speaker ? `${speaker}：${line}` : line) : '')
    cinemaSub.classList.toggle('is-visible', Boolean(line))
  }

  function setLocationStamp(lines) {
    stamp.textContent = ''
    const list = Array.isArray(lines) ? lines : lines ? [lines] : []
    for (const line of list) stamp.appendChild(el('div', 'fps-stamp-line', line))
    stamp.classList.toggle('is-visible', list.length > 0)
  }

  function showBossTitleCard({ title = '异形母皇 // THE MATRIARCH', subtitle: sub = '培养主塔 · 寄生群落母体', durationMs = 2200 } = {}) {
    setText(bossCardTitle, title)
    setText(bossCardSub, sub)
    bossCard.hidden = false
    bossCard.classList.remove('is-in')
    void bossCard.offsetWidth
    bossCard.classList.add('is-in')
    clearTimeout(bossCardTimer)
    bossCardTimer = setTimeout(() => {
      bossCard.classList.remove('is-in')
      setTimeout(() => {
        bossCard.hidden = true
      }, 320)
    }, durationMs)
  }

  function updateOnboarding({ steps = null, visible = true } = {}) {
    if (Array.isArray(steps) && steps.length) {
      legend.setItems(steps.map(s => ({ key: s.key || s.keys?.join(' ') || '', label: String(s.label || s.taught_action || '').toUpperCase() })))
    }
    legendWrap.classList.toggle('is-hidden', !visible)
  }

  function showModDraft({ options = [], remainingMs = 8000 } = {}) {
    modCards.textContent = ''
    options.slice(0, 3).forEach((opt, i) => {
      const card = el('button', 'fps-modcard-item')
      card.type = 'button'
      card.setAttribute('data-mod-id', opt.id || String(i))
      card.appendChild(createKeycap(String(i + 1)))
      const body = el('span', 'fps-modcard-body')
      body.append(el('span', 'fps-modcard-name', opt.name || ''), el('span', 'fps-modcard-effect', opt.effect || ''))
      card.appendChild(body)
      card.addEventListener('click', () => {
        hideModDraft()
        onUpgradeSelect(opt.id || String(i))
      })
      modCards.appendChild(card)
    })
    setText(modTimer, `${Math.max(0, Math.round(remainingMs / 1000))}S`)
    modDraft.hidden = false
  }

  function hideModDraft() {
    modDraft.hidden = true
  }

  /* ------------------------------------------------------------------ design bundle */
  import('../gameplay/design_loader.js')
    .then(mod => mod.loadProjectDesignBundle())
    .then(bundle => applyDesign(bundle))
    .catch(() => {})

  /* ------------------------------------------------------------------ boot */
  setScreenState('menu')

  return {
    uiMode: 'knowledge',
    setScreenState,
    updateHud,
    pushToast: opts => toasts.push(opts),
    pushRadioBeat,
    setLetterbox,
    setSkipHint: active => {
      const next = Boolean(active)
      if (skipHint.classList.contains('is-visible') === next) return next
      skipHint.classList.toggle('is-visible', next)
      return next
    },
    hasOpenModal: () => modals.some(m => m.isOpen),
    setCinemaSubtitle,
    setLocationStamp,
    setActionPrompt: prompt => dock.setPrompt(prompt || {}),
    showBossTitleCard,
    toggleControlsModal: force => {
      const next = force === undefined ? !keybindModal.isOpen : Boolean(force)
      if (next) openModal(keybindModal)
      else keybindModal.setOpen(false)
      return next
    },
    openSettings: force => {
      const next = force === undefined ? !settingsModal.isOpen : Boolean(force)
      if (next) openModal(settingsModal)
      else settingsModal.setOpen(false)
      return next
    },
    setWorldBriefing: text => {
      setText(briefText, text || '')
      brief.style.display = text ? '' : 'none'
    },
    updateOnboarding,
    setSpatialMarkers: list => markers.update(list || []),
    pushCombatText: entry => combatText.push(entry || {}),
    pushDamageHit: hit => dmgArcs.pushHit(hit || {}),
    showModDraft,
    hideModDraft,
    showResult,
    setDemoMode: flag => {
      state.demo = Boolean(flag)
    },
    setBootProgress: (pct, text) => bootSplash.setProgress(pct, text),
    hideBootSplash: () => bootSplash.hide(),
    selectMenuWeapon: idx => setWeaponIndex(idx, false),
    setDifficulty: id => {
      state.difficulty = id
      diffSeg.setValue(id)
      settingsDiff.setValue(id)
      menuStage?.setDifficulty(id)
    },
    getState: () => ({
      screenState: state.screen,
      uiMode: 'knowledge',
      selectedDifficulty: state.difficulty,
      selectedWeaponIdx: state.weaponIndex,
      demo: state.demo,
      designScale: design.dataset.scale
    }),
    dispose() {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', fitDesign)
      clearTimeout(radioTimer)
      clearTimeout(bossCardTimer)
      for (const d of disposables) d?.dispose?.()
      menuStage?.dispose()
      design.remove()
    }
  }
}
