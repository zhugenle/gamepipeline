/**
 * S05 · UI 组件库选型装配与装饰性组件延展 —— 核堆暴雨 · REACTOR STORM（3A 视觉重构版）
 *
 * 锁定套件：ui-kits/A06@0.4.0（工业危区巨石），与 design/art_bible.json#ui_kit_plan 一致。
 * 视觉基准：concept/ui_main_menu_concept.png + concept/ui_gameplay_hud_concept.png
 *          —— 仅参照其 UI 布局 / 信息层级 / 装饰样式，3D 模型与场景严格沿用 S03/S04 实机资产。
 *
 * 结构：
 *   Main Menu  = 全屏 3D 暴雨舞台 + 左上大片级主标题 / 左侧无框导航 / 难度三档 / DEPLOY 主按钮 /
 *                右下 3 槽磨砂玻璃蓝图卡 / 右上气象芯片 / 页脚
 *   Gameplay   = 顶中罗盘 + 核堆完整度 + Boss 血条 / 左上任务卡 / 右上击杀流 / 左下体征仓 /
 *                底中技能徽章 / 右下弹药仓
 *   暂停 / 设置 / 结算 / 载入 / 退出确认
 *
 * 中心 30% 第一人称瞄准区：仅保留 1px 精密准星、极淡光学外环与轻薄受击红弧（命中反馈层），其余全部贴边。
 */

import {
  COLOR_SCHEMES,
  COLOR_SYSTEM,
  applyColorScheme,
  createActionButton,
  createArchiveSlip,
  createBannerAlert,
  createCombatText,
  createDamageIndicator,
  createDirtyGate,
  createHudLayout,
  createModeSelector,
  createNoticeStack,
  createOptionCards,
  createPauseModal,
  createReticleOverlay,
  createSegmentedTabs,
  createSettingsPanel,
  createStatusCard,
  createTitleMark
} from 'ui-kits/A06@0.4.0'

import {
  ensureUiStyles,
  markReticleLayer,
  createAmmoPod,
  createBossBar,
  createCompass,
  createHazardChip,
  createKillFeed,
  createMenuCallouts,
  createMenuFooter,
  createMissionCard,
  createOpticRing,
  createReactorIntegrity,
  createSkillBar,
  createThreatArc,
  createVitalsPod,
  createWeaponSlotStrip,
  createWeatherChip
} from './custom_widgets.js'

const STYLE_ID = 'fps-hud-layout-style'

/** 设计稿基准分辨率：整套 UI 按 1920x1080 设计，再整体等比缩放到实际视口 */
const DESIGN_W = 1920
const DESIGN_H = 1080

/** 出战武装表：名称 / 参数 / 3D 展示台工程微标（全部来自 S01 game_spec 与 S03 实机资产） */
export const WEAPON_TABLE = [
  {
    id: 'primary_rifle',
    code: 'ARC-9',
    name: 'ARC-9',
    meta: 'COIL RIFLE // 660 RPM',
    icon: 'rifle',
    fireMode: 'AUTO',
    magSize: 40,
    reserve: 240,
    callouts: [
      { label: 'OPTIC RAIL', value: 'HOLO 1.6X', anchor: [0.653, 0.133], pos: [0.814, 0.005] },
      { label: 'COIL OUTPUT', value: '4.8 KV', anchor: [0.224, 0.518], pos: [0.184, 0.273] },
      { label: 'CU-BUS', value: '400 A', anchor: [0.385, 0.681], pos: [0.398, 0.844] }
    ]
  },
  {
    id: 'secondary_shotgun',
    code: 'BREACH-12',
    name: 'BREACH-12',
    meta: 'SCATTER CANNON // 78 RPM',
    icon: 'shotgun',
    fireMode: 'SEMI',
    magSize: 6,
    reserve: 42,
    callouts: [
      { label: 'PUMP RAIL', value: 'STROKE 118 MM', anchor: [0.6, 0.2], pos: [0.8, 0.02] },
      { label: 'BORE', value: '18.5 MM', anchor: [0.12, 0.45], pos: [0.1, 0.22] },
      { label: 'SHELL FEED', value: '6 RD', anchor: [0.42, 0.7], pos: [0.42, 0.86] }
    ]
  },
  {
    id: 'melee_blade',
    code: 'ARC-BLADE',
    name: 'ARC-BLADE',
    meta: 'PLASMA CUTTER // 110 RPM',
    icon: 'blade',
    fireMode: 'MELEE',
    magSize: 0,
    reserve: 0,
    callouts: [
      { label: 'PLASMA EDGE', value: '3 200 K', anchor: [0.14, 0.5], pos: [0.12, 0.22] },
      { label: 'TANG', value: '620 MM', anchor: [0.78, 0.52], pos: [0.84, 0.8] },
      { label: 'ARC DRAW', value: '0.42 KW', anchor: [0.5, 0.62], pos: [0.5, 0.9] }
    ]
  }
]

/**
 * 威胁等级表：id 与 design/game_spec.json#difficulty_modes 一一对应；
 * hp / damage / reactor 三个倍率即 spec 的 enemy_hp_multiplier / enemy_damage_multiplier / reactor_integrity，
 * 由 main.js 在 onMenuDifficultyChange 中真实接入敌军与反应堆。
 */
export const DIFFICULTY_TABLE = [
  { id: 'standard', label: 'STANDARD', durationMs: 6000, hp: 1.0, damage: 1.0, reactor: 1000, description: 'BASELINE THREAT // 6 MECHANICAL WAVES' },
  { id: 'hazard', label: 'HAZARD', durationMs: 8000, hp: 1.25, damage: 1.3, reactor: 800, description: 'ENEMY HP x1.25 // DAMAGE x1.3 // CORE 800' },
  { id: 'meltdown', label: 'MELTDOWN', durationMs: 10000, hp: 1.5, damage: 1.6, reactor: 600, description: 'ENEMY HP x1.5 // DAMAGE x1.6 // CORE 600 // BOSS TRI-PHASE' }
]

const NAV_ITEMS = [
  { id: 'deploy', index: '01', label: 'DEPLOY' },
  { id: 'armory', index: '02', label: 'ARMORY' },
  { id: 'protocol', index: '03', label: 'PROTOCOL' },
  { id: 'settings', index: '04', label: 'SETTINGS' },
  { id: 'exit', index: '05', label: 'EXIT' }
]

/**
 * S08 接入真实玩法前的代表性遥测（波次 / 核堆 / Boss / 击杀流 / 技能 / 受击弧）。
 * main.js 一旦在快照里提供同名字段即被真实数据覆盖。
 */
const DEMO_TELEMETRY = {
  wave: 3,
  totalWaves: 6,
  core: 0.96,
  headingDeg: 274,
  armor: 100,
  overcharge: 0.62,
  boss: { name: 'MELTDOWN OVERSEER', title: '// PHASE II', hp: 3640, maxHp: 5200, ghostHp: 4160, phase: 2, totalPhases: 3 },
  kills: [
    { killer: 'ARC-9', victim: 'ARC WASP', weaponIcon: 'rifle', enemyIcon: 'wasp', crit: true },
    { killer: 'BREACH-12', victim: 'RIVET TROOPER', weaponIcon: 'shotgun', enemyIcon: 'trooper', crit: false },
    { killer: 'ARC-BLADE', victim: 'SCRAP CRAWLER', weaponIcon: 'blade', enemyIcon: 'crawler', crit: false }
  ],
  damageHits: [],
  skills: [
    { id: 'overcharge', binding: 'Q', label: 'OVERCHARGE', icon: 'bolt', state: 'ready', chargeRatio: 1, totalMs: 9000 },
    { id: 'arc_nova', binding: 'E', label: 'ARC NOVA', icon: 'drone', state: 'ready', chargeRatio: 1, totalMs: 14000 },
    { id: 'meltdown', binding: 'F', label: 'MELTDOWN', icon: 'flame', state: 'ready', chargeRatio: 1, totalMs: 22000 }
  ]
}

function ensureLayoutStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
.fps-exit-panel{position:absolute;right:72px;top:160px;width:min(430px,34vw);display:none;gap:10px;padding:16px 18px;pointer-events:auto;
  transform:scale(1.2);transform-origin:top right;
  background:linear-gradient(180deg,rgba(16,22,28,.92),rgba(7,10,13,.88));border:1px solid rgba(255,80,64,.6);
  backdrop-filter:blur(9px)}
.fps-exit-panel[data-open=true]{display:grid}
.fps-exit-title{font-size:13px;font-weight:800;line-height:1.3;letter-spacing:.14em}
.fps-exit-sub{color:rgba(214,228,240,.62);font-family:"Cascadia Mono",Consolas,monospace;font-size:10px;font-weight:700;
  line-height:1.5;letter-spacing:.12em}
.fps-exit-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.fps-exit-actions .a06-bt{width:100%;justify-content:center;min-height:38px}
.fps-loading-card{width:min(380px,84vw)}
.fps-ui-layer .fps-menu-panel .a06-ms{background:none;border:0;box-shadow:none;padding:0}
.fps-ui-layer .fps-menu-panel .a06-ms .md{display:none}
.fps-ui-layer .fps-menu-panel .xmed{height:44px}
.fps-ui-layer .fps-menu-panel .xmed canvas:not(.fps-xmed-sil){display:none}
.fps-xmed-sil{width:100%;height:44px;display:block}
.fps-ui-layer .a06-dsc .ds{display:none}
.fps-ui-layer .a06-am0 .am>canvas:not(.fps-am-sil){display:none}
`
  document.head.appendChild(style)
  // 与 custom_widgets 相同：ID 作用域提升特异性，避免被后注入的套件样式以同特异性压制
  style.textContent = style.textContent.replace(/\.fps-ui-layer/g, '#fps-ui-layer')
}

export function createHudController({
  root,
  gameTitle = 'REACTOR STORM',
  gameSubtitle = '核堆暴雨',
  colorSchemeId = 'default',
  onStart = () => {},
  onResume = () => {},
  onRestart = () => {},
  onReturnMenu = () => {},
  onSettingChange = () => {},
  onMenuWeaponChange = () => {},
  onMenuDifficultyChange = () => {},
  onMenuNav = () => {},
  onExit = () => {}
} = {}) {
  if (!root) throw new Error('createHudController requires a root DOM element')
  ensureUiStyles()
  ensureLayoutStyles()

  const doc = root.ownerDocument || document
  const dpr = () => Math.max(1, Math.min(3, Math.round((typeof window !== 'undefined' && window.devicePixelRatio) || 1)))
  const handles = []
  const gate = createDirtyGate()

  const layer = doc.createElement('div')
  layer.className = 'fps-ui-layer'
  layer.id = 'fps-ui-layer'
  root.appendChild(layer)
  applyColorScheme(layer, colorSchemeId)

  const mk = (parent, cls) => {
    const node = doc.createElement('div')
    if (cls) node.className = cls
    parent.appendChild(node)
    return node
  }

  /* ================================================================== MAIN MENU */
  const menu = mk(layer, 'fps-menu')

  const titleWrap = mk(menu, 'fps-menu-title')
  const titleMark = createTitleMark({
    root: titleWrap,
    title: gameTitle,
    subtitle: gameSubtitle,
    protocol: 'SECTOR-04 // CORE LOCKDOWN',
    dpr: dpr()
  })
  const kicker = titleMark.element.querySelector('.tk')
  const hazardChip = createHazardChip({ root: kicker || titleWrap })
  if (kicker) kicker.insertBefore(hazardChip.element, kicker.firstChild)
  handles.push(titleMark, hazardChip)

  const navWrap = mk(menu, 'fps-menu-nav')
  const navButtons = NAV_ITEMS.map(item => {
    const btn = createActionButton({
      root: navWrap,
      label: item.label,
      indexNum: item.index,
      variant: 'ghost',
      showDot: false,
      onPress: () => setNav(item.id, { source: 'pointer' })
    })
    btn.element.dataset.navId = item.id
    btn.element.dataset.navActive = item.id === 'deploy' ? 'true' : 'false'
    handles.push(btn)
    return btn
  })

  const ctlWrap = mk(menu, 'fps-menu-ctl')
  const diffWrap = mk(ctlWrap, 'fps-menu-diff')
  const diffTabs = createSegmentedTabs({
    root: diffWrap,
    tabs: DIFFICULTY_TABLE.map(d => ({ id: d.id, label: d.label })),
    activeId: DIFFICULTY_TABLE[0].id,
    ariaLabel: '威胁等级',
    onSelect: (id, tab, meta) => setDifficulty(id, meta)
  })
  const diffNote = mk(ctlWrap, 'fps-diff-note')
  diffNote.textContent = DIFFICULTY_TABLE[0].description
  const ctaWrap = mk(ctlWrap, 'fps-menu-cta')
  const startBtn = createActionButton({
    root: ctaWrap,
    label: 'DEPLOY',
    variant: 'default',
    showDot: false,
    chevron: false,
    ariaLabel: '部署进入战斗',
    onPress: () => onStart()
  })
  handles.push(diffTabs, startBtn)

  const weaponsWrap = mk(menu, 'fps-menu-weapons')
  const weaponStrip = createWeaponSlotStrip({
    root: weaponsWrap,
    items: WEAPON_TABLE,
    onSelect: (index, item, meta) => selectMenuWeapon(index, meta)
  })
  handles.push(weaponStrip)

  const weatherWrap = mk(menu, 'fps-menu-weather')
  const weather = createWeatherChip({ root: weatherWrap })
  handles.push(weather)

  const callouts = createMenuCallouts({ root: menu, items: WEAPON_TABLE[0].callouts })
  handles.push(callouts)

  const footer = createMenuFooter({
    root: menu,
    left: [
      { text: 'BUILD 2407.19 // SAVE DATA', key: 'DX12' },
      { text: 'PRESS ESC TO BACK' }
    ],
    center: 'A BIGGER TOMORROW // BUILT IN HAZARD',
    right: [{ text: 'SINGLEPLAYER', key: 'V' }]
  })
  handles.push(footer)

  /* ---- 右侧面板：ARMORY / PROTOCOL / SETTINGS / EXIT ---- */
  const panelWrap = mk(menu, 'fps-menu-panel')
  const armory = createOptionCards({
    root: panelWrap,
    label: 'ARMORY // LOADOUT',
    code: 'SECTOR-04',
    variant: 'list',
    columns: 1,
    ariaLabel: '出战武装',
    items: WEAPON_TABLE.map(w => ({ id: w.id, label: w.name, meta: w.meta, icon: w.icon })),
    selectedId: WEAPON_TABLE[0].id,
    onSelect: id => {
      const index = WEAPON_TABLE.findIndex(w => w.id === id)
      if (index >= 0) selectMenuWeapon(index, { source: 'armory' })
    }
  })
  const protocol = createStatusCard({
    root: panelWrap,
    mode: 'ready',
    title: 'CORE LOCKDOWN PROTOCOL',
    code: 'SECTOR-04',
    keyHint: 'BRIEFING',
    detail: 'HOLD THE CENTRAL REACTOR AGAINST 6 WAVES OF MECHANICAL SWARMS. MELTDOWN OVERSEER ARRIVES ON WAVE 06. CORE INTEGRITY AT ZERO = DEFEAT.',
    tipText: 'WAVE 01-06 // BOSS: MELTDOWN OVERSEER'
  })
  const protocolModes = createModeSelector({
    root: panelWrap,
    modes: DIFFICULTY_TABLE,
    selectedId: DIFFICULTY_TABLE[0].id,
    ariaLabel: '作业协议威胁等级',
    onSelect: (id, mode, meta) => setDifficulty(id, meta)
  })
  const settingsState = {
    ui_accent: colorSchemeId || 'default',
    fov: 78,
    sensitivity: 1,
    volume: 80,
    invert_y: false,
    damage_numbers: true
  }
  /** 设置字段：每次重绘都从 settingsState 现算，保证读数与真实值一致 */
  function settingsFields() {
    return [
      { id: 'ui_accent', kind: 'choice', label: 'UI ACCENT', value: settingsState.ui_accent, options: COLOR_SCHEMES.map(s => ({ id: s.id, label: s.label })) },
      { id: 'fov', kind: 'slider', label: 'FIELD OF VIEW', value: settingsState.fov, min: 60, max: 100, step: 1, unit: '°' },
      { id: 'sensitivity', kind: 'slider', label: 'MOUSE SENSITIVITY', value: settingsState.sensitivity, min: 0.2, max: 3, step: 0.1, unit: 'x' },
      { id: 'volume', kind: 'slider', label: 'MASTER VOLUME', value: settingsState.volume, min: 0, max: 100, step: 5, unit: '%' },
      { id: 'invert_y', kind: 'toggle', label: 'INVERT Y', value: settingsState.invert_y },
      { id: 'damage_numbers', kind: 'toggle', label: 'DAMAGE NUMBERS', value: settingsState.damage_numbers }
    ]
  }

  const settings = createSettingsPanel({
    root: panelWrap,
    title: 'SETTINGS // HARDWARE',
    subtitle: '',
    showActions: false,
    ariaLabel: '设置',
    fields: settingsFields(),
    onChange: (id, value, meta) => {
      settingsState[id] = value
      if (id === 'ui_accent') setScheme(String(value))
      onSettingChange(id, value, meta)
      syncSliderRow(id, value)
      scheduleSettingsRepaint()
    },
    onToggle: (id, value, meta) => {
      settingsState[id] = value
      onSettingChange(id, value, meta)
      scheduleSettingsRepaint()
    }
  })

  /**
   * 套件滑条只在 onChange 上报新值，游标 / 填充 / 读数必须由控制器回写。
   * 拖拽期间就地同步 DOM（不重绘整面板，避免 setPointerCapture 被打断），
   * 交互结束后再整面板 update 一次让套件内部状态归位。
   */
  function syncSliderRow(id, value) {
    const field = settingsFields().find(f => f.id === id)
    if (!field || field.kind !== 'slider' || !settings || !settings.element) return
    const rows = settings.element.querySelectorAll('.xrw')
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const label = row.querySelector('.xrlb')
      if (!label || label.textContent.trim().toUpperCase() !== field.label.toUpperCase()) continue
      const ratio = Math.min(1, Math.max(0, (Number(value) - field.min) / (field.max - field.min)))
      const pct = (ratio * 100).toFixed(2) + '%'
      const fill = row.querySelector('.xslf')
      const thumb = row.querySelector('.xslt')
      const out = row.querySelector('.xout')
      const slider = row.querySelector('.xslw')
      if (fill) fill.style.width = pct
      if (thumb) thumb.style.left = pct
      if (out) out.textContent = String(value) + (field.unit != null ? field.unit : '%')
      if (slider) slider.setAttribute('valuenow', String(value))
      return
    }
  }

  let settingsRepaintTimer = 0
  let settingsPointerDown = false
  function scheduleSettingsRepaint() {
    if (settingsRepaintTimer) clearTimeout(settingsRepaintTimer)
    settingsRepaintTimer = setTimeout(() => {
      settingsRepaintTimer = 0
      if (settingsPointerDown) { scheduleSettingsRepaint(); return }
      if (settings && typeof settings.update === 'function') settings.update({ fields: settingsFields() })
    }, 140)
  }
  if (settings && settings.element) {
    settings.element.addEventListener('pointerdown', () => { settingsPointerDown = true }, true)
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerup', () => { settingsPointerDown = false }, true)
      document.addEventListener('pointercancel', () => { settingsPointerDown = false }, true)
    }
  }
  const exitPanel = mk(menu, 'fps-exit-panel')
  exitPanel.appendChild(mk(exitPanel, 'fps-exit-title')).textContent = 'TERMINATE SESSION?'
  exitPanel.appendChild(mk(exitPanel, 'fps-exit-sub')).textContent = 'PROGRESS WILL NOT BE SAVED // REACTOR ENTERS COLD STANDBY'
  const exitActions = mk(exitPanel, 'fps-exit-actions')
  const exitConfirm = createActionButton({ root: exitActions, label: 'CONFIRM EXIT', variant: 'danger', showDot: false, onPress: () => onExit() })
  const exitCancel = createActionButton({ root: exitActions, label: 'CANCEL', variant: 'ghost', showDot: false, onPress: () => setNav('deploy', { source: 'pointer' }) })
  handles.push(armory, protocol, protocolModes, settings, exitConfirm, exitCancel)

  const panels = { armory: armory.element, protocol: protocol.element, settings: settings.element }
  protocol.element.appendChild(protocolModes.element)

  /* ================================================================== GAMEPLAY HUD */
  const hudRoot = mk(layer, 'fps-hud')
  const layout = createHudLayout({
    root: hudRoot,
    safeInset: 26,
    width: DESIGN_W,
    height: DESIGN_H,
    dpr: dpr()
  })
  handles.push(layout)

  const slotOf = name => layout.getSlot(name) || hudRoot

  const compass = createCompass({ root: slotOf('top-center'), heading: DEMO_TELEMETRY.headingDeg })
  const core = createReactorIntegrity({ root: slotOf('top-center'), label: 'CORE', value: DEMO_TELEMETRY.core })
  const bossBar = createBossBar({ root: slotOf('top-center') })
  bossBar.update(DEMO_TELEMETRY.boss)

  const objective = createMissionCard({ root: slotOf('top-left') })

  const killFeed = createKillFeed({ root: slotOf('top-right'), maxRows: 4 })
  const notices = createNoticeStack({ root: slotOf('top-right'), notices: [] })

  const vitals = createVitalsPod({ root: slotOf('bottom-left'), plates: 6 })
  const skillBar = createSkillBar({ root: slotOf('bottom-center'), slots: DEMO_TELEMETRY.skills })
  const ammoPod = createAmmoPod({ root: slotOf('bottom-right') })

  const centerWrap = mk(hudRoot, 'fps-hud-center')
  const reticle = createReticleOverlay({ root: centerWrap, size: 150, dpr: dpr(), spread: 0.45 })
  markReticleLayer(reticle.element)
  const optic = createOpticRing({ root: centerWrap, size: 300 })
  const threat = createThreatArc({ root: centerWrap, size: 300 })
  markReticleLayer(threat.element)
  const damage = createDamageIndicator({ root: centerWrap, hits: [], size: 344, dpr: dpr() })
  markReticleLayer(damage.element)
  const combatText = createCombatText({ root: centerWrap, entries: [], width: 420, height: 200, dpr: dpr() })
  markReticleLayer(combatText.element)

  const bannerSlot = mk(hudRoot, 'fps-banner-slot')
  const banner = createBannerAlert({
    root: bannerSlot,
    visible: false,
    kicker: 'WAVE 03',
    headline: 'MECHANICAL SWARM INBOUND',
    subline: 'HOLD THE REACTOR CORE',
    tone: 'warning',
    dpr: dpr()
  })
  handles.push(compass, core, bossBar, objective, killFeed, notices, vitals, skillBar, ammoPod, optic, threat, reticle, damage, combatText, banner)

  /* ================================================================== OVERLAYS */
  const pauseSlot = mk(layer, 'fps-overlay')
  const pauseModal = createPauseModal({
    root: pauseSlot,
    visible: false,
    recordId: 'SECTOR-04',
    onResume: () => onResume(),
    onRequestAbort: () => pauseModal.update({ visible: true, confirmAbort: true }),
    onCancelAbort: () => pauseModal.update({ visible: true, confirmAbort: false }),
    onConfirmAbort: () => onRestart()
  })
  const resultSlot = mk(layer, 'fps-overlay')
  const resultSlip = createArchiveSlip({
    root: resultSlot,
    recordId: 'SECTOR-04',
    objective: 'HOLD REACTOR CORE',
    modeLabel: 'STANDARD',
    elapsedMs: 0,
    durationMs: 600000,
    onRetry: () => onRestart(),
    onReturnMenu: () => onReturnMenu()
  })
  const loadingSlot = mk(layer, 'fps-overlay')
  const loadingCard = createStatusCard({
    root: mk(loadingSlot, 'fps-loading-card'),
    mode: 'loading',
    title: 'REACTOR STORM',
    code: 'BOOT',
    detail: 'ASSEMBLING REACTOR HALL // LOOKDEV MODE C // UI KIT',
    progress: 0.35,
    phaseLabel: 'VERIFYING BUS…'
  })
  handles.push(pauseModal, resultSlip, loadingCard)

  /* ================================================================== STATE */
  let screen = 'loading'
  let menuWeapon = 0
  let difficulty = DIFFICULTY_TABLE[0].id
  let activeNav = 'deploy'
  let silhouettes = []
  let showcaseRect = null
  let uiScale = 1
  let resultSummary = { elapsedMs: 0, durationMs: 600000 }

  function paintArmoryIcons() {
    const cards = armory.element.querySelectorAll('.xcrd')
    cards.forEach((card, i) => {
      const media = card.querySelector('.xmed')
      const source = silhouettes[i]
      if (!media || !source) return
      let cv = media.querySelector('.fps-xmed-sil')
      if (!cv) {
        cv = doc.createElement('canvas')
        cv.className = 'fps-xmed-sil'
        cv.width = 220
        cv.height = 44
        media.appendChild(cv)
      }
      const ctx = cv.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, cv.width, cv.height)
      const scale = Math.min(cv.width / source.width, cv.height / source.height)
      const dw = source.width * scale
      const dh = source.height * scale
      ctx.globalAlpha = 0.9
      ctx.drawImage(source, (cv.width - dw) / 2, (cv.height - dh) / 2, dw, dh)
      ctx.globalAlpha = 1
    })
  }

  function setNav(id, meta = { source: 'api' }) {
    activeNav = id
    navButtons.forEach(btn => { btn.element.dataset.navActive = btn.element.dataset.navId === id ? 'true' : 'false' })
    panelWrap.dataset.open = id === 'armory' || id === 'protocol' || id === 'settings' ? 'true' : 'false'
    Object.entries(panels).forEach(([key, node]) => { node.style.display = key === id ? '' : 'none' })
    exitPanel.dataset.open = id === 'exit' ? 'true' : 'false'
    if (id === 'armory') paintArmoryIcons()
    onMenuNav(id, meta)
  }

  function setDifficulty(id, meta = { source: 'api' }) {
    if (!DIFFICULTY_TABLE.some(d => d.id === id)) return
    difficulty = id
    const row = DIFFICULTY_TABLE.find(d => d.id === id)
    diffTabs.update({ tabs: DIFFICULTY_TABLE.map(d => ({ id: d.id, label: d.label })), activeId: id })
    protocolModes.update({ modes: DIFFICULTY_TABLE, selectedId: id })
    diffNote.textContent = row ? row.description : ''
    onMenuDifficultyChange(id, row, meta)
  }

  function selectMenuWeapon(index, meta = { source: 'api' }) {
    if (index < 0 || index >= WEAPON_TABLE.length) return
    menuWeapon = index
    const weapon = WEAPON_TABLE[index]
    weaponStrip.select(index)
    armory.update({ items: WEAPON_TABLE.map(w => ({ id: w.id, label: w.name, meta: w.meta, icon: w.icon })), selectedId: weapon.id })
    paintArmoryIcons()
    callouts.setItems(weapon.callouts)
    if (showcaseRect) callouts.layout(showcaseRect, uiScale)
    onMenuWeaponChange(index, weapon, meta)
  }

  function setScheme(scheme) {
    applyColorScheme(layer, scheme)
    layer.querySelectorAll('[data-prism-repaint="1"],.a06-scope,.a06-x').forEach(node => {
      if (typeof node._prismRepaint === 'function') {
        try { node._prismRepaint() } catch { /* 组件重绘失败不阻断换色 */ }
      }
    })
    paintArmoryIcons()
  }

  function setScreenState(next) {
    screen = next
    const showMenu = next === 'menu'
    const showHud = next === 'playing' || next === 'paused'
    menu.style.display = showMenu ? '' : 'none'
    hudRoot.style.display = showHud ? '' : 'none'
    pauseSlot.dataset.open = next === 'paused' ? 'true' : 'false'
    pauseModal.update({ visible: next === 'paused', confirmAbort: false })
    const showResult = next === 'victory' || next === 'defeat'
    resultSlot.dataset.open = showResult ? 'true' : 'false'
    if (showResult) {
      resultSlip.update({
        outcome: next === 'victory' ? 'completed' : 'aborted',
        recordId: 'SECTOR-04',
        objective: 'HOLD REACTOR CORE',
        modeLabel: (DIFFICULTY_TABLE.find(d => d.id === difficulty) || DIFFICULTY_TABLE[0]).label,
        elapsedMs: resultSummary.elapsedMs,
        durationMs: resultSummary.durationMs
      })
      // update() 会重写 kicker / 时长行 / 按钮标签，必须紧随其后再次本地化为概念图的英文界面
      localizeResultSlip()
    }
    // boot 期间由 index.html 内联的 100% 不透明 #fps-boot-splash 独家承担加载界面：
    // 加载幕在场时关闭套件载入卡，避免叠出两张重复加载卡（退出流程在加载幕移除后照常可用）
    const bootSplashPresent = typeof document !== 'undefined' && Boolean(document.getElementById('fps-boot-splash'))
    loadingSlot.dataset.open = next === 'loading' && !bootSplashPresent ? 'true' : 'false'
    if (next === 'paused') localizeKitLabels()
    if (showMenu) {
      callouts.layout(showcaseRect, uiScale)
      if (activeNav === 'armory') paintArmoryIcons()
    }
  }

  const once = (key, value, fn) => { if (gate.changed(key, value)) fn() }


  function updateHud(snapshot = {}) {
    const s = Object.assign({}, DEMO_TELEMETRY, snapshot)
    const hp = Math.max(0, Math.round(s.hp ?? 100))
    const maxHp = Math.max(1, Math.round(s.maxHp ?? 100))
    // 护甲：spec 为单池 0..100，这里映射为 6 枚青蓝刻度
    const armor = Math.max(0, Math.min(100, Number(s.armor ?? DEMO_TELEMETRY.armor)))
    once('vitals', hp + '/' + maxHp + '/' + armor.toFixed(0), () => {
      vitals.update({ hp, maxHp, ghostHp: Math.max(hp, Math.round(s.ghostHp ?? hp)), armor })
    })

    const weaponIndex = WEAPON_TABLE.findIndex(w => w.id === s.weaponId)
    const activeWeapon = WEAPON_TABLE[weaponIndex >= 0 ? weaponIndex : menuWeapon]
    const ammo = Math.max(0, Math.round(s.ammo ?? 0))
    const reserve = Math.max(0, Math.round(s.reserve ?? 0))
    const overcharge = Math.max(0, Math.min(1, Number(s.overcharge ?? DEMO_TELEMETRY.overcharge)))
    once('ammo', [activeWeapon.id, ammo, reserve, Math.round(overcharge * 100), weaponIndex].join('/'), () => {
      ammoPod.update({
        icon: activeWeapon.icon,
        ammo,
        reserve,
        fireMode: activeWeapon.fireMode,
        charge: overcharge,
        slot: weaponIndex >= 0 ? weaponIndex : menuWeapon
      })
      if (weaponIndex >= 0 && weaponIndex !== menuWeapon) menuWeapon = weaponIndex
    })

    once('compass', Math.round(Number(s.headingDeg ?? DEMO_TELEMETRY.headingDeg)), () => {
      compass.update({ heading: Number(s.headingDeg ?? DEMO_TELEMETRY.headingDeg) })
    })

    const coreValue = Math.max(0, Math.min(1, Number(s.core ?? DEMO_TELEMETRY.core)))
    once('core', Math.round(coreValue * 100), () => core.update({ value: coreValue }))

    // 显式传 null 时隐藏 Boss 血条（不再回退到演示值）
    const boss = s.boss === null ? null : (s.boss || DEMO_TELEMETRY.boss)
    const bossKey = boss ? [boss.name, boss.title, Math.round(boss.hp), Math.round(boss.maxHp), Math.round(boss.ghostHp ?? boss.hp), boss.totalPhases].join('/') : 'none'
    once('boss', bossKey, () => {
      if (!boss) {
        bossBar.update({ visible: false })
        return
      }
      bossBar.update({
        visible: true,
        name: boss.name,
        title: boss.title,
        hp: boss.hp,
        maxHp: boss.maxHp,
        ghostHp: boss.ghostHp ?? boss.hp,
        phase: boss.phase,
        totalPhases: boss.totalPhases
      })
    })

    const waveNo = Math.max(1, Math.round(s.wave ?? DEMO_TELEMETRY.wave))
    const totalWaves = Math.max(1, Math.round(s.totalWaves ?? DEMO_TELEMETRY.totalWaves))
    once('wave', waveNo + '/' + totalWaves, () => {
      objective.update({ objective: 'HOLD REACTOR CORE', wave: waveNo, totalWaves, code: 'FC - 5.02 // 7A - 9B' })
    })

    const kills = Array.isArray(s.kills) ? s.kills : DEMO_TELEMETRY.kills
    const killSig = kills.map(k => (k.killer || '') + '>' + (k.victim || '') + (k.crit ? '!' : '')).join('|')
    once('kills', killSig, () => {
      killFeed.update({
        entries: kills.map(k => ({
          killer: k.killer,
          victim: k.victim,
          weaponIcon: k.weaponIcon || 'rifle',
          enemyIcon: k.enemyIcon || 'wasp',
          crit: Boolean(k.crit)
        }))
      })
    })

    const skills = Array.isArray(s.skills) ? s.skills : DEMO_TELEMETRY.skills
    const skillSig = skills.map(k => [k.id, k.state, Math.round((k.remainingMs || 0) / 100), Math.round((k.chargeRatio || 0) * 20)].join(':')).join('|')
    once('skills', skillSig, () => {
      skillBar.update({ slots: skills })
    })

    const hitState = s.hitCrit ? 'crit' : s.hitConfirm ? 'hit' : 'none'
    const spread = Number(Number(s.spread ?? 0.45).toFixed(2))
    once('reticle', [s.ads ? 'ads' : 'hip', spread, hitState, Math.round(Number(s.reloadProgress || 0) * 20)].join('|'), () => {
      reticle.update({ mode: s.ads ? 'ads' : 'hip', spread, hitState, reloadProgress: Number(s.reloadProgress || 0), dpr: dpr() })
    })

    // 顶部红警受击弧：战斗态常驻（BOSS 始终在正前方），真实受击命中正前方 ±24° 时取其强度
    const liveHits = Array.isArray(s.damageHits) ? s.damageHits : []
    let frontHit = 0
    for (const h of liveHits) {
      const a = (((Number(h.angleDeg) || 0) % 360) + 360) % 360
      if (Math.min(a, 360 - a) <= 24) frontHit = Math.max(frontHit, Number(h.intensity) || 0)
    }
    const threatLevel = screen === 'playing' ? Math.max(0.62, frontHit) : 0
    once('threat', screen + ':' + Math.round(threatLevel * 20), () => {
      threat.update({ visible: threatLevel > 0, intensity: threatLevel })
    })
    const hitSig = liveHits.map(h => Math.round(h.angleDeg || 0) + ':' + Math.round((h.intensity || 0) * 10) + ':' + (h.kind || 'damage')).join('|')
    once('damage', hitSig, () => {
      damage.update({ hits: liveHits, size: 344, dpr: dpr() })
    })

    const entries = Array.isArray(s.combatText) ? s.combatText : []
    const textSig = entries.map(e => e.text + '@' + Math.round((e.progress || 0) * 20)).join('|')
    once('combatText', textSig, () => {
      combatText.update({ entries, width: 420, height: 200, dpr: dpr() })
    })

    const noticeList = Array.isArray(s.notices) ? s.notices : []
    const noticeSig = noticeList.map(n => n.key || n.text).join('|')
    once('notices', noticeSig, () => notices.update({ notices: noticeList, timeMs: 0 }))

    const bannerState = s.banner || null
    const bannerSig = bannerState ? [bannerState.kicker, bannerState.headline, bannerState.tone, bannerState.visible !== false].join('/') : 'off'
    once('banner', bannerSig, () => {
      if (!bannerState) {
        banner.update({ visible: false })
        return
      }
      banner.update(Object.assign({ visible: true, dpr: dpr() }, bannerState))
    })
  }

  function setWeaponSilhouettes(list) {
    silhouettes = Array.isArray(list) ? list.slice() : []
    paintArmoryIcons()
  }

  function setShowcaseRect(rect) {
    showcaseRect = rect || null
    callouts.layout(showcaseRect, uiScale)
  }

  /** 整套 UI 按 1920x1080 设计稿等比缩放到实际视口（720p / 1440p / 4K 视觉完全一致） */
  function applyUiScale() {
    if (typeof window === 'undefined') return
    const vw = Math.max(1, window.innerWidth)
    const vh = Math.max(1, window.innerHeight)
    const k = Math.min(vw / DESIGN_W, vh / DESIGN_H)
    uiScale = k > 0 ? k : 1
    if (Math.abs(uiScale - 1) < 0.001) {
      layer.style.transform = ''
      layer.style.width = ''
      layer.style.height = ''
    } else {
      layer.style.transformOrigin = '0 0'
      layer.style.transform = 'scale(' + uiScale.toFixed(4) + ')'
      layer.style.width = (100 / uiScale).toFixed(3) + '%'
      layer.style.height = (100 / uiScale).toFixed(3) + '%'
    }
    layout.resize({ width: vw / uiScale, height: vh / uiScale, dpr: dpr() })
  }

  function onResize() {
    applyUiScale()
    if (screen === 'menu') callouts.layout(showcaseRect, uiScale)
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', onResize)
  applyUiScale()

  function dispose() {
    if (typeof window !== 'undefined') window.removeEventListener('resize', onResize)
    for (const handle of handles) {
      if (handle && typeof handle.dispose === 'function') {
        try { handle.dispose() } catch { /* 幂等释放 */ }
      }
    }
    layer.remove()
  }

  // 套件原生按钮为中文默认文案，此处统一为概念图的英文界面语言（一次性改写，不影响套件行为）
  function localizeKitLabels() {
    const setBl = (host, labels) => {
      host.querySelectorAll('.a06-bt .bl').forEach((node, i) => { if (labels[i]) node.textContent = labels[i] })
    }
    setBl(pauseModal.element, ['RESUME', 'ABORT MISSION', 'CANCEL', 'CONFIRM ABORT'])
    const pauseText = pauseModal.element.querySelector('.dtx')
    if (pauseText) pauseText.textContent = 'REACTOR CONTROL BUS SUSPENDED // PROGRESS FROZEN'
    localizeResultSlip()
  }

  // 结算单 update() 每次都会重写 kicker / 时长行 / 按钮标签，故必须在其后再次本地化
  function localizeResultSlip() {
    const el = resultSlip.element
    const kick = el.querySelector('.ark')
    if (kick) kick.textContent = el.dataset.outcome === 'aborted' ? 'LOCKDOWN // ABORTED' : 'CONTAINMENT VERIFIED'
    el.querySelectorAll('.arr strong').forEach(node => { node.textContent = node.textContent.replace(/\s*秒/g, ' S') })
    el.querySelectorAll('.a06-bt .bl').forEach((node, i) => {
      const label = ['RETRY', 'MAIN MENU'][i]
      if (label) node.textContent = label
    })
    el.querySelectorAll('.a06-bt .bs').forEach((node, i) => {
      const label = ['RETRY', 'BACK'][i]
      if (label && /[\u4e00-\u9fa5]/.test(node.textContent)) node.textContent = label
    })
  }
  const kitResultUpdate = resultSlip.update
  resultSlip.update = patch => {
    kitResultUpdate(patch)
    localizeResultSlip()
  }
  localizeKitLabels()

  setNav('deploy', { source: 'init' })
  setScreenState('loading')

  return {
    kitMeta: {
      kit: 'ui-kits/A06@0.4.0',
      colorSystem: COLOR_SYSTEM,
      schemeCount: Object.keys(COLOR_SCHEMES || {}).length,
      reusedFactories: [
        'createTitleMark', 'createActionButton', 'createSegmentedTabs', 'createModeSelector', 'createOptionCards',
        'createStatusCard', 'createSettingsPanel', 'createPauseModal', 'createArchiveSlip', 'createHudLayout',
        'createNoticeStack', 'createReticleOverlay', 'createDamageIndicator', 'createCombatText',
        'createBannerAlert', 'createDirtyGate', 'applyColorScheme'
      ],
      customWidgets: [
        'createHazardChip', 'createCompass', 'createReactorIntegrity', 'createBossBar', 'createMissionCard',
        'createKillFeed', 'createVitalsPod', 'createSkillBar', 'createAmmoPod', 'createOpticRing',
        'createWeaponSlotStrip', 'createMenuCallouts', 'createWeatherChip', 'createMenuFooter'
      ]
    },
    layer,
    layout,
    setScheme,
    setScreenState,
    updateHud,
    setNav,
    setDifficulty,
    selectMenuWeapon,
    setWeaponSilhouettes,
    setShowcaseRect,
    setLoadingState: patch => loadingCard.update(patch),
    setResultSummary: patch => { resultSummary = Object.assign({}, resultSummary, patch || {}) },
    getState: () => ({ screen, menuWeapon, difficulty, activeNav, weapon: WEAPON_TABLE[menuWeapon], settings: { ...settingsState }, uiScale }),
    measureCenterClear: ratio => layout.measureCenterClear(ratio),
    dispose
  }
}
