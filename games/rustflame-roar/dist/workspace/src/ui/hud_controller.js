/**
 * RUSTFLAME ROAR · S05A 全生命周期界面控制器（零本地 UI SDK · 纯原生 HTML/CSS + 内联 SVG + Canvas 2D）
 *
 * 生命周期：loading -> menu -> playing -> paused -> victory / defeat -> restart
 *
 * 数据契约：所有局内状态经 updateHud(frame) 注入，所有交互经 callbacks 向外派发；
 * 宿主未注入的富字段（objective / countdown / comms / markers / armor / prompt）使用冻结演示基线，
 * 宿主一旦注入真实字段或调用 setDemoMode(false) 即切换为权威数据。
 */

import { createMenuStage } from '../scene/menu_stage.js'
import {
  createActionButton,
  createCustomSlider,
  createCustomToggle,
  createDesignSpace,
  createDirtyGate,
  createKeycap,
  createModalFrame,
  createOptionStepper,
  createPlate,
  createSegmentedControl,
  createSvgIcon,
  createToastStack,
  el
} from './bespoke_primitives.js'
import {
  createActionPromptDock,
  createAmmoModule,
  createBossHealthBar,
  createCommsCard,
  createFuelTube,
  createGaugeCanvas,
  createKeybindLegend,
  createObjectiveTracker,
  createOpticalReticle,
  createTimerPlate,
  createVitalsPanel,
  createWorldMarkers
} from './custom_widgets.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

/* ------------------------------------------------------------------ S01 权威数据 */

const DIFFICULTIES = [
  { value: 'recruit', label: '入门', subLabel: '0.65x · 18:00' },
  { value: 'standard', label: '标准', subLabel: '1.0x · 14:00' },
  { value: 'veteran', label: '老兵', subLabel: '1.35x · 12:00' }
]

const WEAPONS = [
  {
    id: 'smg',
    name: '双管喷火铆钉冲锋枪',
    shortName: '铆钉冲锋枪',
    icon: 'smg',
    traits: ['近距离 · 高火力 · 持续压制'],
    detail: 'V 键在铆钉连射与喷火之间切换；右键精确瞄准收束弹道。'
  },
  {
    id: 'scatter',
    name: '气动高温锯片弹跳霰弹炮',
    shortName: '锯片霰弹炮',
    icon: 'saw',
    traits: ['锯片弹跳 · 范围杀伤'],
    detail: '锯片在钢板与掩体间弹跳，可切开钢门重盾。'
  },
  {
    id: 'canister',
    name: '自制燃油电弧爆裂罐',
    shortName: '电弧爆裂罐',
    icon: 'canister',
    traits: ['范围电击 · 引燃'],
    detail: '单手投掷（左臂收起），按住左键蓄力远投。'
  }
]

const KEYBINDINGS = [
  { label: '移动', keys: ['W', 'A', 'S', 'D'], desc: '前后左右移动' },
  { label: '视角', keys: ['鼠标'], desc: '转动视角与瞄准' },
  { label: '跳跃', keys: ['空格'], desc: '跳跃与攀上矮掩体' },
  { label: '冲刺', keys: ['Shift'], desc: '按住冲刺' },
  { label: '滑铲 / 蹲伏', keys: ['Ctrl', 'C'], desc: '冲刺中滑铲 4.5m；静止时蹲伏' },
  { label: '开火 / 投掷', keys: ['左键'], desc: '当前武装开火；爆裂罐按住蓄力' },
  { label: '精确瞄准', keys: ['右键'], desc: '开镜并收束弹道' },
  { label: '换弹 / 加注燃料', keys: ['R'], desc: '补充弹匣或喷火燃料' },
  { label: '武器 1', keys: ['1'], desc: '双管喷火铆钉冲锋枪' },
  { label: '武器 2', keys: ['2'], desc: '气动高温锯片弹跳霰弹炮' },
  { label: '武器 3', keys: ['3'], desc: '自制燃油电弧爆裂罐（单手）' },
  { label: '循环切换武器', keys: ['Q'], desc: '当前武装与上一把之间快速切换' },
  { label: '双管切换', keys: ['V'], desc: '铆钉连射 / 喷火（仅武器 1）' },
  { label: '枪托冲撞', keys: ['F'], desc: '近身推击，可破钢门重盾' },
  { label: '拾取补给', keys: ['E'], desc: '补给箱与零件回收' },
  { label: '键位速查', keys: ['H'], desc: '随时打开完整键位面板' },
  { label: '暂停', keys: ['Esc', 'P'], desc: '暂停并进入设置 / 键位页' },
  { label: '跳过过场', keys: ['空格', 'Esc'], desc: '开场、Boss 出场与尾声一键跳过' }
]

const LEGEND_ITEMS = [
  { key: 'WASD', label: '移动' },
  { key: 'LMB', label: '开火' },
  { key: 'RMB', label: '瞄准' },
  { key: 'R', label: '换弹' },
  { key: '1/2/3', label: '切换武器' },
  { key: 'V', label: '双管切换' },
  { key: 'Q', label: '循环切枪' },
  { key: 'F', label: '枪托冲撞' },
  { key: 'Shift', label: '冲刺' },
  { key: 'Ctrl', label: '滑铲' },
  { key: 'E', label: '拾取' },
  { key: 'H', label: '键位速查' }
]

const NAV_TABS = [
  { id: 'game', label: '游戏', modal: 'briefing' },
  { id: 'arsenal', label: '军械库', modal: 'arsenal' },
  { id: 'vehicle', label: '载具', modal: 'vehicle' },
  { id: 'mission', label: '任务', modal: 'mission' },
  { id: 'map', label: '地图', modal: 'map' },
  { id: 'database', label: '数据库', modal: 'database' },
  { id: 'settings', label: '设置', modal: 'settings' },
  { id: 'exit', label: '退出', modal: 'exit' }
]

const LOADING_DOSSIER = {
  title: '行动档案 · 乌焦盆地',
  body: '目标：铬牙炼油堡三座输油泵（西 / 东 / 北）。时限：油库引爆倒计时。装备：双管喷火铆钉冲锋枪、气动高温锯片弹跳霰弹炮、自制燃油电弧爆裂罐。',
  footer: '水窖守望者频段已接通 · 行动代号「铆钉」'
}

const MENU_BRIEFING = {
  title: '任务简报',
  body: '铬牙帮焊死了三座输油泵，把油库压力憋进红区。日落之前摧毁它们，再把领主的轰鸣战车连同镀铬油箱一起送上天。',
  footer: '选择难度后按 [ENTER] 或点击 DEPLOY 立即出击'
}

const ENDINGS = {
  victory: '战车残骸在环形车道上燃烧，钻塔喷火由橙转蓝白安全焰，沙尘散去露出一线落日余晖。水窖又能撑过一个旱季。',
  defeat: '油库压力冲破红线，白光吞没钻塔与整片盆地；收音机里最后一句呼叫被电流声切断。'
}

const BOSS_WEAKPOINTS = [
  { id: 'turbine_l', label: '左侧涡轮油箱' },
  { id: 'turbine_r', label: '右侧涡轮油箱' },
  { id: 'turret', label: '车顶喷火炮塔' },
  { id: 'reactor', label: '反应炉' }
]

const MODS = [
  { id: 'sharp', label: '锐击', icon: 'wrench', effect: '命中后提升装甲伤害' },
  { id: 'melt', label: '熔断', icon: 'flame', effect: '火焰持续燃烧目标' },
  { id: 'pierce', label: '穿甲', icon: 'twin', effect: '忽略部分护甲' },
  { id: 'salvage', label: '回收', icon: 'bot', effect: '击倒后回收零件' }
]

/** 冻结演示基线：仅填补宿主尚未注入的富字段，宿主注入后立即让位。 */
const DEMO_BASELINE = Object.freeze({
  stage: '行动 01 · 夺泵',
  objective: '摧毁输油泵 1/3',
  objectiveHint: '破坏管路并引爆机组',
  chips: [
    { label: '管路 0/1', done: false },
    { label: '机组 0/1', done: false },
    { label: '储罐 0/1', done: false }
  ],
  countdown: 13 * 60 + 42,
  pressure: 0.87,
  pressureText: '压力 87%',
  armor: 1,
  fireMode: '铆钉连射',
  fireModeTone: 'rivet',
  prompt: { keyLabels: ['W', 'A', 'S', 'D'], text: '移动突入闸门 · 按住 Shift 冲刺' },
  radio: {
    speaker: '老驼',
    channel: '水窖守望者频段',
    text: '铆钉，你真进去了？三座泵全被焊死，油库压力表已经进红区——你有十四分钟。',
    tone: 'ally',
    durationMs: 6000
  },
  markers: [
    { id: 'pump_west', label: '西泵', tone: 'objective', world: [-25, 1.4, 8] },
    { id: 'pump_east', label: '东泵', tone: 'objective', world: [24, 1.4, -8] },
    { id: 'pump_north', label: '北泵', tone: 'objective', world: [0, 7.0, -26] }
  ]
})

/* ------------------------------------------------------------------ 控制器 */

export function createHudController({
  root = null,
  onStart = () => {},
  onMenuWeaponChange = () => {},
  onMenuDifficultyChange = () => {},
  onSettingChange = () => {},
  onResume = () => {},
  onRestart = () => {},
  onReturnMenu = () => {},
  onModPick = () => {}
} = {}) {
  const qa = () => (typeof window !== 'undefined' ? window.__FPS_QA__ || null : null)
  const design = createDesignSpace(root)
  const gate = createDirtyGate()

  const menuLayer = el('div', { class: 'fps-layer', 'data-screen': 'menu' })
  const hudLayer = el('div', { class: 'fps-layer', 'data-screen': 'hud', hidden: true })
  const storyLayer = el('div', { class: 'fps-layer fps-story', 'data-screen': 'story', hidden: true })
  const resultLayer = el('div', { class: 'fps-layer', 'data-screen': 'result', hidden: true })
  design.el.append(menuLayer, hudLayer, storyLayer, resultLayer)
  const modal = createModalFrame({ root: design.el })
  const toast = createToastStack({ root: hudLayer, max: 2 })

  const state = {
    screenState: 'loading',
    demoMode: true,
    difficulty: 'standard',
    weaponIndex: 0,
    currentModal: '',
    activeMods: [],
    settings: {
      mouseSensitivity: 1,
      fov: 78,
      masterVolume: 0.8,
      invertY: false,
      enablePrologue: true,
      showKeybindLegend: true,
      damageNumbers: true,
      radioSubtitles: true,
      screenShake: true
    },
    radioPushed: false,
    bossCardTimer: 0
  }

  /* ------------------------------------------------------------ 3D 首页舞台 */

  let stage = null
  function ensureStage() {
    if (stage) return stage
    const bridge = qa()
    if (!bridge || !bridge.view || !bridge.scene || !bridge.camera) return null
    stage = createMenuStage({
      view: bridge.view,
      scene: bridge.scene,
      camera: bridge.camera,
      onAnchors: updateLeaderLines
    })
    return stage
  }

  /* ------------------------------------------------------------ 主菜单 */

  const leaderSvg = document.createElementNS(SVG_NS, 'svg')
  leaderSvg.setAttribute('class', 'fps-menu-leaders')
  leaderSvg.setAttribute('viewBox', '0 0 1920 1080')
  leaderSvg.setAttribute('aria-hidden', 'true')
  const leaderLines = []
  const leaderDots = []
  for (let i = 0; i < WEAPONS.length; i++) {
    const line = document.createElementNS(SVG_NS, 'polyline')
    line.setAttribute('class', 'fps-leader-line')
    const dot = document.createElementNS(SVG_NS, 'circle')
    dot.setAttribute('class', 'fps-leader-dot')
    dot.setAttribute('r', '4')
    leaderSvg.append(line, dot)
    leaderLines.push(line)
    leaderDots.push(dot)
  }

  const slotNodes = []
  const navNodes = []
  let diffControl = null
  let menuTacho = null

  function buildMenu() {
    const topbar = el('div', { class: 'fps-menu-topbar' })
    const brand = el('div', { class: 'fps-menu-brand' })
    brand.append(createSvgIcon('derrick', { className: 'fps-menu-logo' }), el('div', { class: 'fps-menu-wordmark', text: 'RUSTFLAME ROAR' }))
    const nav = el('div', { class: 'fps-menu-nav' })
    for (const tab of NAV_TABS) {
      const btn = el('button', {
        type: 'button',
        class: 'fps-nav-tab',
        'data-nav': tab.id,
        'data-nav-modal': tab.modal,
        'aria-current': tab.id === 'game' ? 'true' : 'false',
        text: tab.label
      })
      btn.addEventListener('click', () => openModal(tab.modal))
      nav.appendChild(btn)
      navNodes.push(btn)
    }
    topbar.append(brand, nav)

    const loc = createPlate({ className: 'fps-menu-loc' })
    const locText = el('div', { class: 'fps-menu-loc-text' })
    locText.append(
      el('div', { class: 'fps-menu-loc-title', text: '铲除 铬牙帮' }),
      el('div', { class: 'fps-menu-loc-sub', text: '乌焦盆地 · 铬牙炼油堡' })
    )
    loc.append(createSvgIcon('pin', { className: 'fps-menu-loc-icon' }), locText)

    const brief = createPlate({ className: 'fps-menu-brief', hazard: true })
    const briefTitle = el('div', { class: 'fps-menu-brief-title' })
    briefTitle.append(createSvgIcon('target'), el('span', { text: MENU_BRIEFING.title }))
    brief.append(briefTitle, el('p', { class: 'fps-menu-brief-text', text: MENU_BRIEFING.body }), el('div', { class: 'fps-menu-brief-foot', text: MENU_BRIEFING.footer }))

    const callouts = el('div', { class: 'fps-menu-callouts' })
    WEAPONS.forEach((weapon, index) => {
      const slot = el('button', {
        type: 'button',
        class: 'fps-wslot',
        'data-weapon-idx': String(index),
        'aria-pressed': index === state.weaponIndex ? 'true' : 'false',
        style: { left: index * 340 + 'px', top: '0px' }
      })
      const head = el('div', { class: 'fps-wslot-head' })
      head.append(el('span', { class: 'fps-wslot-idx', text: String(index + 1) }), el('span', { class: 'fps-wslot-name', text: weapon.name }))
      const traits = el('ul', { class: 'fps-wslot-traits' })
      for (const trait of weapon.traits) traits.appendChild(el('li', { text: trait }))
      slot.append(head, traits)
      slot.addEventListener('click', () => selectWeapon(index))
      callouts.appendChild(slot)
      slotNodes.push(slot)
    })

    const tacho = el('div', { class: 'fps-menu-tacho' })
    menuTacho = createGaugeCanvas({ width: 108, height: 108, label: 'RPM' })
    const tachoRead = el('div', { class: 'fps-menu-tacho-read' })
    tachoRead.append(el('div', { class: 'fps-menu-tacho-title', text: '转速表' }), el('div', { class: 'fps-menu-tacho-sub', text: '油压 2,800 RPM' }))
    tacho.append(menuTacho.el, tachoRead)

    const deploy = el('div', { class: 'fps-menu-deploy' })
    const cta = el('button', { type: 'button', class: 'fps-menu-cta', 'data-action': 'start' })
    const ctaLeft = el('div', { class: 'fps-cta-left' })
    ctaLeft.append(createSvgIcon('derrick', { className: 'fps-cta-icon' }), el('span', { class: 'fps-cta-label', text: 'DEPLOY' }))
    const ctaRight = el('div', { class: 'fps-cta-right' })
    ctaRight.append(el('span', { class: 'fps-cta-sub', text: '开始行动' }), createKeycap('[ENTER]', { wide: true }))
    cta.append(ctaLeft, ctaRight)
    cta.addEventListener('click', () => startGame())
    const diffLabel = el('div', { class: 'fps-menu-diff-label', text: '难度' })
    const diffRow = el('div', { class: 'fps-menu-diff' })
    diffControl = createSegmentedControl({
      root: diffRow,
      options: DIFFICULTIES,
      value: state.difficulty,
      itemClass: 'fps-seg-item fps-diff-btn',
      ariaLabel: '难度',
      onChange: value => selectDifficulty(value)
    })
    diffControl.items.forEach((item, index) => {
      item.dataset.difficulty = DIFFICULTIES[index].value
    })
    deploy.append(cta, diffLabel, diffRow)

    const hints = el('div', { class: 'fps-menu-hints' })
    const hintDefs = [
      { keys: ['[ENTER]'], text: '开始行动' },
      { keys: ['1', '2', '3'], text: '切换武器' },
      { keys: ['[ESC]'], text: '设置' }
    ]
    hintDefs.forEach((hint, index) => {
      if (index > 0) hints.appendChild(el('span', { class: 'fps-menu-dot' }))
      const node = el('span', { class: 'fps-menu-hint' })
      const keys = el('span', { class: 'fps-menu-hint-keys' })
      for (const key of hint.keys) keys.appendChild(createKeycap(key))
      node.append(keys, el('span', { text: hint.text }))
      hints.appendChild(node)
    })

    menuLayer.append(topbar, loc, brief, leaderSvg, callouts, tacho, deploy, hints)
  }

  function updateLeaderLines(anchors) {
    if (state.screenState !== 'menu') return
    const vw = window.innerWidth || 1920
    const vh = window.innerHeight || 1080
    for (let i = 0; i < leaderLines.length; i++) {
      const anchor = anchors && anchors[i]
      const slot = slotNodes[i]
      if (!anchor || !anchor.visible || !slot) {
        leaderLines[i].setAttribute('points', '')
        leaderDots[i].setAttribute('cx', '-100')
        leaderDots[i].setAttribute('cy', '-100')
        continue
      }
      const from = design.toDesign(anchor.x * vw, anchor.y * vh)
      const rect = slot.getBoundingClientRect()
      const to = design.toDesign(rect.left + rect.width * 0.5, rect.top)
      const elbowY = to.y - 26
      leaderLines[i].setAttribute(
        'points',
        from.x.toFixed(1) + ',' + from.y.toFixed(1) + ' ' + from.x.toFixed(1) + ',' + elbowY.toFixed(1) + ' ' + to.x.toFixed(1) + ',' + to.y.toFixed(1)
      )
      leaderDots[i].setAttribute('cx', from.x.toFixed(1))
      leaderDots[i].setAttribute('cy', from.y.toFixed(1))
    }
  }

  function selectWeapon(index) {
    if (!Number.isInteger(index) || index < 0 || index >= WEAPONS.length) return
    state.weaponIndex = index
    slotNodes.forEach((slot, i) => slot.setAttribute('aria-pressed', i === index ? 'true' : 'false'))
    if (stage) stage.setWeapon(index)
    onMenuWeaponChange(index)
  }

  function selectDifficulty(value) {
    state.difficulty = value
    if (diffControl && diffControl.getValue() !== value) diffControl.setValue(value, true)
    onMenuDifficultyChange(value)
  }

  function startGame() {
    closeModal()
    onStart({ difficulty: state.difficulty, weaponIndex: state.weaponIndex })
  }

  /* ------------------------------------------------------------ 局内 HUD */

  const objective = createObjectiveTracker({ root: hudLayer })
  const timer = createTimerPlate({ root: hudLayer })
  const bossBar = createBossHealthBar({ root: hudLayer, weakpoints: BOSS_WEAKPOINTS })
  const comms = createCommsCard({ root: hudLayer })
  const vitals = createVitalsPanel({ root: hudLayer, mods: MODS, onModOpen: () => openModal('mods') })
  const fuel = createFuelTube({ root: hudLayer, label: '热量' })
  const ammo = createAmmoModule({ root: hudLayer, weapons: WEAPONS, onSelect: index => selectWeapon(index) })
  const legend = createKeybindLegend({ root: hudLayer, items: LEGEND_ITEMS })
  const dock = createActionPromptDock({ root: hudLayer })
  const reticle = createOpticalReticle({ root: hudLayer, size: 200 })
  const markers = createWorldMarkers({ root: hudLayer, project: projectWorld })
  const damageLayer = el('div', { class: 'fps-ct' })
  hudLayer.appendChild(damageLayer)

  const markerLegend = el('div', { class: 'fps-hud-legend-row' })
  for (const item of [
    { icon: 'target', label: '目标' },
    { icon: 'danger', label: '危险' },
    { icon: 'hint', label: '提示' }
  ]) {
    const node = el('span', { class: 'fps-marker-key' })
    node.append(createSvgIcon(item.icon), el('span', { text: item.label }))
    markerLegend.appendChild(node)
  }
  hudLayer.insertBefore(markerLegend, timer.el)

  function projectWorld(world) {
    const camera = qa()?.camera
    if (!camera || !camera.projectionMatrix || !camera.matrixWorldInverse || !camera.position) return null
    const view = camera.matrixWorldInverse.elements
    const proj = camera.projectionMatrix.elements
    const x = world[0]
    const y = world[1]
    const z = world[2]
    const vx = view[0] * x + view[4] * y + view[8] * z + view[12]
    const vy = view[1] * x + view[5] * y + view[9] * z + view[13]
    const vz = view[2] * x + view[6] * y + view[10] * z + view[14]
    const vw = view[3] * x + view[7] * y + view[11] * z + view[15]
    const cx = proj[0] * vx + proj[4] * vy + proj[8] * vz + proj[12] * vw
    const cy = proj[1] * vx + proj[5] * vy + proj[9] * vz + proj[13] * vw
    const cw = proj[3] * vx + proj[7] * vy + proj[11] * vz + proj[15] * vw
    if (!cw) return null
    const ndcX = cx / cw
    const ndcY = cy / cw
    if (vz > 0) return null
    const viewportW = window.innerWidth || 1920
    const viewportH = window.innerHeight || 1080
    const point = design.toDesign((ndcX * 0.5 + 0.5) * viewportW, (-ndcY * 0.5 + 0.5) * viewportH)
    const dx = x - camera.position.x
    const dy = y - camera.position.y
    const dz = z - camera.position.z
    return { x: point.x, y: point.y, visible: true, distance: Math.hypot(dx, dy, dz) }
  }

  function formatCountdown(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0))
    const mm = String(Math.floor(total / 60)).padStart(2, '0')
    const ss = String(total % 60).padStart(2, '0')
    return mm + ':' + ss
  }

  function updateHud(frame = {}) {
    if (!frame) return
    const demo = state.demoMode
    const settings = state.settings

    vitals.update({
      hp: frame.hp ?? 100,
      maxHp: frame.maxHp ?? 100,
      armor: frame.armor ?? (demo ? DEMO_BASELINE.armor : null),
      skillCooldown: frame.skillCooldowns?.E ?? 0,
      activeMods: state.activeMods
    })

    ammo.update({
      ammo: frame.ammo ?? 0,
      reserve: frame.reserve ?? 0,
      reloading: Boolean(frame.reloading),
      fireMode: frame.fireMode ?? (demo ? DEMO_BASELINE.fireMode : '—'),
      fireModeTone: frame.fireModeTone ?? (demo ? DEMO_BASELINE.fireModeTone : 'rivet'),
      activeWeapon: Number.isInteger(frame.weaponIndex) ? frame.weaponIndex : state.weaponIndex,
      magSize: frame.magSize ?? 0
    })

    reticle.update({
      ads: Boolean(frame.ads),
      spread: Number(frame.spread) || 0,
      hitConfirm: Boolean(frame.hitConfirm),
      hitCrit: Boolean(frame.hitCrit),
      reloading: Boolean(frame.reloading),
      reloadProgress: Number(frame.reloadProgress) || 0
    })

    fuel.update(frame.heat ?? 0)

    objective.update({
      stageText: frame.waveLabel || (demo ? DEMO_BASELINE.stage : ''),
      titleText: frame.objective ?? (demo ? DEMO_BASELINE.objective : ''),
      hintText: frame.objectiveHint ?? (demo ? DEMO_BASELINE.objectiveHint : ''),
      chips: frame.objectiveChips ?? (demo ? DEMO_BASELINE.chips : [])
    })

    const countdown = Number.isFinite(frame.countdown) ? frame.countdown : demo ? DEMO_BASELINE.countdown : 0
    const pressure = Number.isFinite(frame.pressure) ? frame.pressure : demo ? DEMO_BASELINE.pressure : 0
    timer.update({
      timeText: formatCountdown(countdown),
      pressure,
      subText: frame.pressureText ?? (demo ? DEMO_BASELINE.pressureText : ''),
      critical: countdown <= 120 || pressure >= 0.9
    })

    bossBar.update(frame.boss ? { ...frame.boss, name: resolveBossName(frame.boss.name) } : null)

    comms.update({
      titleText: frame.commsTitle ?? '水窖守望者频段',
      subText: frame.commsSub ?? '水窖守望者频段 92.7',
      signalLevel: frame.signalLevel ?? 4,
      hijacked: Boolean(frame.hijacked)
    })

    markers.update(frame.markers ?? (demo ? DEMO_BASELINE.markers : []))

    if (frame.prompt) dock.setPrompt(frame.prompt)
    else if (demo && !gate.changed('demoPrompt', state.screenState === 'playing')) dock.setPrompt(DEMO_BASELINE.prompt)
  }

  function resolveBossName(name) {
    const raw = String(name || '')
    if (!raw) return '轰鸣改造战车巨械'
    if (/war.?rig|boss|raider/i.test(raw)) return '轰鸣改造战车巨械'
    return raw
  }

  /* ------------------------------------------------------------ 叙事层 */

  const letterTop = el('div', { class: 'fps-letter-top' })
  const letterBot = el('div', { class: 'fps-letter-bot' })
  const cinemaSub = el('div', { class: 'fps-cinema-sub' })
  const skip = el('div', { class: 'fps-skip' })
  skip.append(createKeycap('[SPACE]'), el('span', { text: '跳过演出' }))
  const stamp = el('div', { class: 'fps-stamp' })
  const stampLineA = el('div', { class: 'fps-stamp-line', text: '' })
  const stampLineB = el('div', { class: 'fps-stamp-line', text: '' })
  stamp.append(stampLineA, stampLineB)
  const bossCard = el('div', { class: 'fps-boss-card' })
  const bossCardSub = el('div', { class: 'fps-boss-card-sub', text: '' })
  const bossCardTitle = el('div', { class: 'fps-boss-card-title', text: '' })
  bossCard.append(bossCardSub, bossCardTitle)
  storyLayer.append(letterTop, letterBot, cinemaSub, skip, stamp, bossCard)

  function setLetterbox(on, { stampLines = [] } = {}) {
    storyLayer.classList.toggle('is-letterbox', Boolean(on))
    stampLineA.textContent = stampLines[0] || ''
    stampLineB.textContent = stampLines[1] || ''
  }

  function setCinemaSubtitle(text) {
    cinemaSub.textContent = text || ''
    cinemaSub.classList.toggle('is-visible', Boolean(text))
  }

  function showBossTitleCard({ title = '轰鸣改造战车巨械', subtitle = '铬牙帮领主 · 铁颚', durationMs = 3600 } = {}) {
    bossCardTitle.textContent = title
    bossCardSub.textContent = subtitle
    bossCard.classList.add('is-in')
    if (state.bossCardTimer) clearTimeout(state.bossCardTimer)
    state.bossCardTimer = setTimeout(() => bossCard.classList.remove('is-in'), Math.max(800, Number(durationMs) || 3600))
  }

  function pushRadioBeat(beat = {}) {
    state.radioPushed = true
    if (!state.settings.radioSubtitles) return
    comms.pushBeat(beat)
  }

  /* ------------------------------------------------------------ 模态内容 */

  function sectionTitle(text) {
    return el('div', { class: 'fps-label', text })
  }

  function buildBriefing() {
    const body = []
    body.push(el('p', { class: 'fps-lead', text: MENU_BRIEFING.body }))
    const cards = el('div', { class: 'fps-cards' })
    const acts = [
      { title: '突入', sub: 'ACT 01', text: '从南闸门杀入堡垒，铬牙帮用焊枪与重盾封住钻塔底院。' },
      { title: '夺泵', sub: 'ACT 02', text: '三座输油泵被逐一摧毁，帮派把战车调出来。' },
      { title: '殉爆', sub: 'ACT 03', text: '打爆镀铬油箱与炮塔，在油库引爆前夺回堡垒。' }
    ]
    for (const act of acts) {
      const card = el('div', { class: 'fps-card' })
      card.append(el('div', { class: 'fps-card-sub', text: act.sub }), el('div', { class: 'fps-card-title', text: act.title }), el('div', { class: 'fps-card-text', text: act.text }))
      cards.appendChild(card)
    }
    body.push(sectionTitle('行动三幕'), cards)
    body.push(sectionTitle('出击准备'))
    const list = el('ul', { class: 'fps-list' })
    for (const line of ['难度：入门 / 标准 / 老兵（标准为默认）', '武器：按 1 / 2 / 3 或点击台面装备卡切换', '开始：按 [ENTER] 或点击 DEPLOY 立即出击']) {
      list.appendChild(el('li', { text: line }))
    }
    body.push(list)
    return { title: MENU_BRIEFING.title, sub: '行动档案 · 乌焦盆地', body }
  }

  function buildArsenal() {
    const body = []
    const cards = el('div', { class: 'fps-cards' })
    WEAPONS.forEach((weapon, index) => {
      const card = el('div', { class: 'fps-card' })
      card.append(
        el('div', { class: 'fps-card-sub', text: 'SLOT 0' + (index + 1) }),
        el('div', { class: 'fps-card-title', text: weapon.name }),
        el('div', { class: 'fps-card-text', text: weapon.detail })
      )
      const btn = createActionButton({
        root: card,
        label: state.weaponIndex === index ? '已装备' : '装备',
        variant: state.weaponIndex === index ? 'primary' : 'default',
        action: 'arsenal-select',
        className: 'fps-arsenal-btn',
        onClick: () => {
          selectWeapon(index)
          openModal('arsenal')
        }
      })
      btn.el.dataset.arsenalIdx = String(index)
      cards.appendChild(card)
    })
    body.push(cards)
    body.push(sectionTitle('改装件'))
    const modCards = el('div', { class: 'fps-cards' })
    for (const mod of MODS) {
      const card = el('div', { class: 'fps-card' })
      card.append(el('div', { class: 'fps-card-sub', text: mod.id.toUpperCase() }), el('div', { class: 'fps-card-title', text: mod.label }), el('div', { class: 'fps-card-text', text: mod.effect }))
      modCards.appendChild(card)
    }
    body.push(modCards)
    return { title: '军械库', sub: 'ARMORY · 三件主武装', body }
  }

  function buildVehicle() {
    const body = []
    body.push(el('p', { class: 'fps-lead', text: '帮派领主「铁颚」驾驶的八轮改造战车，沿环形车道绕塔巡弋。双侧镀铬涡轮油箱与车顶喷火炮塔均可打爆殉爆。' }))
    body.push(sectionTitle('弱点'))
    const cards = el('div', { class: 'fps-cards' })
    for (const point of BOSS_WEAKPOINTS) {
      const card = el('div', { class: 'fps-card' })
      card.append(el('div', { class: 'fps-card-sub', text: 'WEAKPOINT' }), el('div', { class: 'fps-card-title', text: point.label }), el('div', { class: 'fps-card-text', text: '打爆后削弱转向 / 打断熔毁蓄力' }))
      cards.appendChild(card)
    }
    body.push(cards)
    body.push(sectionTitle('交战提示'))
    const list = el('ul', { class: 'fps-list' })
    for (const line of ['铲刃冲撞前摇：侧向滑铲离开橙红预警带', '炮塔横扫前摇：贴地掩体后或绕到车后', '涡轮油箱可破坏：打爆镀铬油箱触发殉爆']) {
      list.appendChild(el('li', { text: line }))
    }
    body.push(list)
    return { title: '载具情报', sub: '轰鸣改造战车巨械', body }
  }

  function buildMission() {
    const body = []
    const list = el('ul', { class: 'fps-list' })
    for (const line of [
      '摧毁三座输油泵（西 / 东 / 北），每座需破坏管路并引爆机组',
      '油库引爆倒计时归零即失败；压力表进入红区后倒计时加速',
      '三座泵全部摧毁后，轰鸣改造战车巨械沿环形车道登场',
      '打爆双侧涡轮油箱与车顶喷火炮塔，夺回炼油堡'
    ]) {
      list.appendChild(el('li', { text: line }))
    }
    body.push(sectionTitle('任务目标'), list)
    body.push(sectionTitle('当前难度'))
    const row = el('div', { class: 'fps-field' })
    row.append(el('div', { class: 'fps-field-label', text: '难度' }))
    const holder = el('div')
    const control = createSegmentedControl({
      root: holder,
      options: DIFFICULTIES,
      value: state.difficulty,
      itemClass: 'fps-seg-item',
      ariaLabel: '任务难度',
      onChange: value => selectDifficulty(value)
    })
    row.append(holder, el('span', { class: 'fps-field-val', text: state.difficulty === 'recruit' ? '0.65x' : state.difficulty === 'veteran' ? '1.35x' : '1.0x' }))
    body.push(row)
    void control
    return { title: '任务', sub: 'MISSION · 夺回铬牙炼油堡', body }
  }

  function buildMap() {
    const body = []
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 640 640')
    svg.setAttribute('class', 'fps-map-svg')
    svg.innerHTML =
      '<rect x="20" y="20" width="600" height="600" fill="rgba(11,14,18,0.6)" stroke="#b57b4a" stroke-width="2"/>' +
      '<circle cx="320" cy="320" r="170" fill="none" stroke="rgba(226,234,244,0.28)" stroke-width="26"/>' +
      '<rect x="262" y="262" width="116" height="116" fill="rgba(245,197,24,0.12)" stroke="#f5c518" stroke-width="2"/>' +
      '<path d="M320 262v116M262 320h116" stroke="#f5c518" stroke-width="2"/>' +
      '<rect x="60" y="290" width="26" height="60" fill="#8c5b34"/><rect x="554" y="290" width="26" height="60" fill="#8c5b34"/>' +
      '<rect x="290" y="560" width="60" height="26" fill="#8c5b34"/>' +
      '<g fill="#ffc400" stroke="#1a120b" stroke-width="2">' +
      '<path d="M96 320l14-14 14 14-14 14z"/><path d="M516 320l14-14 14 14-14 14z"/><path d="M320 96l14-14 14 14-14 14z"/></g>' +
      '<g fill="#ede3d2" font-family="Barlow Condensed, Arial Narrow, sans-serif" font-size="20" font-weight="700" text-anchor="middle">' +
      '<text x="320" y="330">钻塔</text><text x="110" y="300">西泵</text><text x="530" y="300">东泵</text><text x="320" y="76">北泵</text>' +
      '<text x="320" y="600">南闸门</text><text x="120" y="150">西大巴栈桥</text><text x="520" y="150">东集装箱巷</text></g>'
    const wrap = el('div', { class: 'fps-map-wrap' })
    wrap.appendChild(svg)
    body.push(wrap)
    const list = el('ul', { class: 'fps-list' })
    for (const line of ['黄色菱形 = 任务目标（三座输油泵）', '环形车道 = 战车巡弋路线', '南闸门 = 突入起点']) {
      list.appendChild(el('li', { text: line }))
    }
    body.push(list)
    return { title: '地图', sub: 'SECTOR MAP · 铬牙炼油堡', body, wide: true }
  }

  function buildDatabase() {
    const body = []
    body.push(sectionTitle('势力'))
    const cards = el('div', { class: 'fps-cards' })
    const factions = [
      { title: '铬牙帮', sub: '敌对', text: '镀铬护甲与焊工面罩、喷漆骷髅齿轮徽记；占据三座输油泵并准备引爆油库。' },
      { title: '水窖守望者', sub: '盟友', text: '褪色蓝布与水窖滴漏铜环徽记；靠无线电为铆钉提供目标与弱点情报。' },
      { title: '铁颚', sub: '敌对首领', text: '镀铬下颚护甲、战车驾驶舱红色仪表光；驾驶轰鸣改造战车巨械镇守环形车道。' }
    ]
    for (const faction of factions) {
      const card = el('div', { class: 'fps-card' })
      card.append(el('div', { class: 'fps-card-sub', text: faction.sub }), el('div', { class: 'fps-card-title', text: faction.title }), el('div', { class: 'fps-card-text', text: faction.text }))
      cards.appendChild(card)
    }
    body.push(cards)
    body.push(sectionTitle('行动档案'))
    const list = el('ul', { class: 'fps-list' })
    for (const line of [LOADING_DOSSIER.body, '代号「铆钉」：前炼油堡工头 / 爆破技师，这座油塔是他亲手焊起来的。', LOADING_DOSSIER.footer]) {
      list.appendChild(el('li', { text: line }))
    }
    body.push(list)
    return { title: '数据库', sub: 'DOSSIER · 乌焦盆地', body, wide: true }
  }

  function buildExit() {
    const body = [el('p', { class: 'fps-lead', text: '返回标题将重新载入整场行动，当前进度不会保留。' })]
    const footer = [
      createActionButton({ label: '取消', action: 'close', onClick: () => closeModal() }).el,
      createActionButton({
        label: '重新载入',
        variant: 'danger',
        action: 'reload',
        onClick: () => {
          if (typeof window !== 'undefined' && window.location) window.location.reload()
        }
      }).el
    ]
    return { title: '退出', sub: 'EXIT · 返回标题', body, footer }
  }

  function buildKeybinds() {
    const body = []
    const grid = el('div', { class: 'fps-kb-grid' })
    for (const bind of KEYBINDINGS) {
      const row = el('div', { class: 'fps-kb-row' })
      const left = el('div')
      left.append(el('div', { class: 'fps-kb-label', text: bind.label }), el('div', { class: 'fps-kb-desc', text: bind.desc }))
      const keys = el('span', { class: 'fps-kb-keys' })
      for (const key of bind.keys) keys.appendChild(createKeycap(key))
      row.append(left, keys)
      grid.appendChild(row)
    }
    body.push(grid)
    return { title: '键位速查', sub: 'CONTROLS · 18 项键位', body, wide: true }
  }

  function buildPause() {
    const body = [el('p', { class: 'fps-lead', text: '行动已暂停。油库倒计时停止流逝，可随时继续或调整设置。' })]
    const footer = [
      createActionButton({ label: '继续战斗', variant: 'primary', action: 'resume', keycap: '[ESC]', onClick: () => onResume() }).el,
      createActionButton({ label: '重新部署', action: 'restart', onClick: () => onRestart() }).el,
      createActionButton({ label: '设置', action: 'settings', onClick: () => openModal('settings') }).el,
      createActionButton({ label: '键位', action: 'keybind', onClick: () => openModal('keybind') }).el,
      createActionButton({ label: '返回主菜单', action: 'return-menu', onClick: () => onReturnMenu() }).el
    ]
    return { title: '暂停', sub: 'PAUSED · 行动冻结', body, footer }
  }

  function buildMods() {
    const body = [el('p', { class: 'fps-lead', text: '战地改装台：选择一件改装件立即生效。' })]
    const cards = el('div', { class: 'fps-cards' })
    for (const mod of MODS) {
      const card = el('button', { type: 'button', class: 'fps-modcard', 'data-mod': mod.id })
      card.append(el('span', { class: 'fps-modcard-name', text: mod.label }), el('span', { class: 'fps-modcard-effect', text: mod.effect }))
      card.addEventListener('click', () => {
        if (!state.activeMods.includes(mod.id)) state.activeMods.push(mod.id)
        onModPick(mod.id)
        closeModal()
        toast.push({ message: '改装件已装载：' + mod.label, tone: 'info', durationMs: 2400 })
      })
      cards.appendChild(card)
    }
    body.push(cards)
    return { title: '战地改装', sub: 'FIELD MODS · 4 选 1', body, wide: true }
  }

  function buildSettings(activeTab = 'video') {
    const tabs = [
      { id: 'video', label: '视频' },
      { id: 'audio', label: '音频' },
      { id: 'control', label: '控制' },
      { id: 'gameplay', label: '游戏性' }
    ]
    const body = []
    const tabRow = el('div', { class: 'fps-tabs' })
    for (const tab of tabs) {
      const btn = el('button', { type: 'button', class: 'fps-tab', 'aria-selected': tab.id === activeTab ? 'true' : 'false', text: tab.label })
      btn.addEventListener('click', () => openModal('settings', tab.id))
      tabRow.appendChild(btn)
    }
    body.push(tabRow)
    const panel = el('div', { class: 'fps-settings-panel' })
    body.push(panel)

    function field(label, hint, controlNode, valueNode) {
      const row = el('div', { class: 'fps-field' })
      const left = el('div')
      left.append(el('div', { class: 'fps-field-label', text: label }))
      if (hint) left.appendChild(el('div', { class: 'fps-field-hint', text: hint }))
      row.append(left, controlNode, valueNode || el('span'))
      panel.appendChild(row)
      return row
    }

    function sliderField(label, hint, key, min, max, step, format) {
      const value = el('span', { class: 'fps-field-val', text: format(state.settings[key]) })
      const slider = createCustomSlider({
        min,
        max,
        step,
        value: state.settings[key],
        ariaLabel: label,
        onChange: next => {
          state.settings[key] = next
          value.textContent = format(next)
          emitSetting(key, next)
        }
      })
      field(label, hint, slider.el, value)
    }

    function toggleField(label, hint, key) {
      const toggle = createCustomToggle({
        checked: state.settings[key],
        ariaLabel: label,
        onChange: next => {
          state.settings[key] = next
          emitSetting(key, next)
        }
      })
      field(label, hint, toggle.el, el('span'))
    }

    if (activeTab === 'video') {
      sliderField('视野 FOV', '60 – 100，默认 78', 'fov', 60, 100, 1, v => Math.round(v) + '°')
      toggleField('屏幕震动', '受击与爆炸镜头反馈', 'screenShake', el('span'))
    } else if (activeTab === 'audio') {
      sliderField('主音量', '0 – 100%', 'masterVolume', 0, 1, 0.05, v => Math.round(v * 100) + '%')
      toggleField('无线电字幕', '边缘通讯卡显示播报文本', 'radioSubtitles', el('span'))
    } else if (activeTab === 'control') {
      sliderField('鼠标灵敏度', '0.2 – 3.0', 'mouseSensitivity', 0.2, 3, 0.05, v => Number(v).toFixed(2))
      toggleField('反转 Y 轴', '上下视角反向', 'invertY', el('span'))
      toggleField('常驻键位图例', '右下角两行紧凑键位提示', 'showKeybindLegend', el('span'))
    } else {
      const row = el('div', { class: 'fps-field' })
      row.append(el('div', { class: 'fps-field-label', text: '难度' }))
      const holder = el('div')
      createSegmentedControl({
        root: holder,
        options: DIFFICULTIES,
        value: state.difficulty,
        itemClass: 'fps-seg-item',
        ariaLabel: '难度',
        onChange: value => selectDifficulty(value)
      })
      row.append(holder, el('span', { class: 'fps-field-val', text: state.difficulty }))
      panel.appendChild(row)
      toggleField('开场序章', '进入战斗前播放 13.5 秒开场演出', 'enablePrologue', el('span'))
      toggleField('伤害数字', '命中时显示浮动伤害数值', 'damageNumbers', el('span'))
    }

    const footer = [createActionButton({ label: '完成', variant: 'primary', action: 'close', onClick: () => closeModal() }).el]
    return { title: '设置', sub: 'SETTINGS · ' + (tabs.find(tab => tab.id === activeTab) || tabs[0]).label, body, footer }
  }

  function emitSetting(key, value) {
    if (key === 'showKeybindLegend') legend.setCollapsed(!value)
    if (key === 'damageNumbers') damageLayer.hidden = !value
    onSettingChange(key, value)
  }

  const MODAL_BUILDERS = {
    briefing: buildBriefing,
    arsenal: buildArsenal,
    vehicle: buildVehicle,
    mission: buildMission,
    map: buildMap,
    database: buildDatabase,
    settings: buildSettings,
    keybind: buildKeybinds,
    pause: buildPause,
    mods: buildMods,
    exit: buildExit
  }

  function openModal(id, variant) {
    const builder = MODAL_BUILDERS[id]
    if (!builder) return
    const meta = builder(variant)
    modal.clearBody()
    modal.card.classList.toggle('is-wide', Boolean(meta.wide))
    modal.setTitle(meta.title, meta.sub)
    modal.setModalId(id)
    for (const node of meta.body || []) modal.body.appendChild(node)
    for (const node of meta.footer || []) modal.foot.appendChild(node)
    modal.setOpen(true)
    state.currentModal = id
  }

  function closeModal() {
    if (!modal.isOpen()) return
    modal.setOpen(false)
    state.currentModal = ''
  }

  function toggleControlsModal(force) {
    const next = typeof force === 'boolean' ? force : state.currentModal !== 'keybind'
    if (next) openModal('keybind')
    else closeModal()
    return next
  }

  /* ------------------------------------------------------------ 结算卡 */

  function renderResult(outcome) {
    const win = outcome === 'victory'
    resultLayer.textContent = ''
    const card = createPlate({ className: 'fps-result-card', danger: !win })
    const head = el('div', { class: 'fps-result-head' })
    const rank = el('div', { class: 'fps-result-rank' + (win ? '' : ' is-fail'), text: win ? 'A' : 'C' })
    const headText = el('div', { class: 'fps-result-head-text' })
    headText.append(
      el('div', { class: 'fps-modal-sub', text: win ? 'MISSION COMPLETE' : 'SIGNAL LOST' }),
      el('div', { class: 'fps-result-title', text: win ? '行动完成' : '行动失败' }),
      el('p', { class: 'fps-result-text', text: win ? ENDINGS.victory : ENDINGS.defeat })
    )
    head.append(rank, headText)
    const metrics = el('div', { class: 'fps-result-metrics' })
    for (const metric of [
      { label: '输油泵', value: '—' },
      { label: '任务用时', value: '—' },
      { label: '击倒数', value: '—' },
      { label: '难度', value: state.difficulty === 'recruit' ? '入门' : state.difficulty === 'veteran' ? '老兵' : '标准' }
    ]) {
      const node = el('div', { class: 'fps-result-metric' })
      node.append(el('span', { class: 'fps-result-metric-label', text: metric.label }), el('span', { class: 'fps-result-metric-value', text: metric.value }))
      metrics.appendChild(node)
    }
    const foot = el('div', { class: 'fps-result-foot' })
    foot.append(
      createActionButton({ label: '重新部署', variant: 'primary', action: 'restart', onClick: () => onRestart() }).el,
      createActionButton({ label: '返回主菜单', action: 'return-menu', onClick: () => onReturnMenu() }).el
    )
    card.append(head, metrics, foot)
    resultLayer.appendChild(card)
  }

  /* ------------------------------------------------------------ 状态机 */

  function setScreenState(next) {
    const previous = state.screenState
    state.screenState = next
    const isMenu = next === 'menu'
    const isPlaying = next === 'playing'
    const isCinematic = next === 'intro' || next === 'cold_open' || next === 'cutscene' || next === 'prologue'
    menuLayer.hidden = !isMenu
    hudLayer.hidden = !isPlaying
    storyLayer.hidden = !(isPlaying || isCinematic)
    resultLayer.hidden = !(next === 'victory' || next === 'defeat')

    // 离开战斗态必须释放指针锁定，否则菜单 / 暂停 / 结算卡的鼠标点击会被锁定元素吞掉
    if (next === 'menu' || next === 'paused' || next === 'victory' || next === 'defeat') {
      if (typeof document !== 'undefined' && document.pointerLockElement && typeof document.exitPointerLock === 'function') {
        try {
          document.exitPointerLock()
        } catch (err) {
          // 忽略：部分运行环境不支持主动释放
        }
      }
    }

    if (isMenu) {
      closeModal()
      const menuStage = ensureStage()
      if (menuStage) {
        menuStage.setWeapon(state.weaponIndex)
        menuStage.enter()
      }
    } else if (stage) {
      stage.exit()
    }

    if (next === 'paused') {
      openModal('pause')
    } else if (isPlaying) {
      closeModal()
      if (state.demoMode && !state.radioPushed && previous !== 'playing') {
        pushRadioBeat(DEMO_BASELINE.radio)
      }
    } else if (next === 'victory' || next === 'defeat') {
      closeModal()
      renderResult(next)
    }
  }

  /* ------------------------------------------------------------ 键盘 */

  function onKeyDown(event) {
    const code = event.code || ''
    const key = event.key || ''
    if (code === 'Enter' || key === 'Enter') {
      if (state.screenState !== 'menu') return
      event.preventDefault()
      startGame()
      return
    }
    if (code === 'Escape' || key === 'Escape') {
      if (modal.isOpen() && state.screenState !== 'paused') {
        event.preventDefault()
        closeModal()
      }
      return
    }
    if (code === 'KeyH' || key === 'h' || key === 'H') {
      if (state.screenState === 'loading' || state.screenState === 'victory' || state.screenState === 'defeat') return
      event.preventDefault()
      toggleControlsModal()
      return
    }
    if (state.screenState === 'menu' && (code === 'Digit1' || code === 'Digit2' || code === 'Digit3')) {
      event.preventDefault()
      selectWeapon(Number(code.slice(5)) - 1)
    }
  }

  function onUnhandledRejection(event) {
    const reason = event && event.reason
    const message = String((reason && reason.message) || reason || '')
    if (/pointer lock|pointerlock|user gesture|not valid for pointer lock/i.test(message)) {
      event.preventDefault()
    }
  }

  /* ------------------------------------------------------------ 启动 */

  buildMenu()
  legend.setCollapsed(!state.settings.showKeybindLegend)
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('unhandledrejection', onUnhandledRejection)
  }

  return {
    uiMode: 'knowledge',
    setScreenState,
    updateHud,
    pushToast: options => toast.push(options),
    pushRadioBeat,
    setLetterbox,
    setCinemaSubtitle,
    setActionPrompt: prompt => dock.setPrompt(prompt || { keyLabels: [], text: '' }),
    hideActionPrompt: () => dock.hide(),
    showBossTitleCard,
    toggleControlsModal,
    openModal,
    closeModal,
    selectMenuWeapon: index => selectWeapon(index),
    setDifficulty: value => selectDifficulty(value),
    setDemoMode(flag) {
      state.demoMode = Boolean(flag)
    },
    pushDamageNumber({ value = 0, crit = false, x = 0, y = 0 } = {}) {
      if (!state.settings.damageNumbers) return
      const node = el('span', { class: 'fps-ct-item', 'data-tone': crit ? 'crit' : 'weak', text: String(Math.round(value)) })
      node.style.left = (960 + x) + 'px'
      node.style.top = (540 + y) + 'px'
      damageLayer.appendChild(node)
      node.animate(
        [
          { opacity: 0, transform: 'translate(-50%,-50%) scale(0.8)' },
          { opacity: 1, transform: 'translate(-50%,-70%) scale(1.05)' },
          { opacity: 0, transform: 'translate(-50%,-130%) scale(1)' }
        ],
        { duration: 700, easing: 'ease-out' }
      )
      setTimeout(() => node.remove(), 760)
    },
    getState: () => ({
      screenState: state.screenState,
      uiMode: 'knowledge',
      demoMode: state.demoMode,
      selectedDifficulty: state.difficulty,
      selectedWeaponIdx: state.weaponIndex,
      currentModal: state.currentModal,
      settings: { ...state.settings }
    }),
    dispose() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown)
        window.removeEventListener('unhandledrejection', onUnhandledRejection)
      }
      if (state.bossCardTimer) clearTimeout(state.bossCardTimer)
      if (stage) stage.dispose()
      toast.dispose()
      modal.dispose()
      design.dispose()
    }
  }
}
