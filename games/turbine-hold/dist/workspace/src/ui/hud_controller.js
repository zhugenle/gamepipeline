/**
 * Bespoke 3A FUI Full-Lifecycle Controller (Zero `ui-kits` dependency)
 *
 * S05 冻结关前端：完全按 S02 L3 三张概念图 + ui_layout_spec 定量契约从头定制。
 *   - Main Menu：左侧 24% 「值守控制台」纵向导航 + 难度三档 + DEPLOY 冲压钢板大按钮；
 *                右侧 74% 真 3D 舞台（menu_stage.js）+ 右上大厅铭牌 + 武器引线标注 + 底部三联武器卡条
 *   - Gameplay HUD：四象限无框布局，中心 30% 瞄准视野 1080p / 720p 零遮挡
 *   - 同源风格暂停舱门 / 设置（阀门手轮滑块 · 闸刀开关 · 步进器 · 键位提示）/ 胜负结算钢印档案卡
 *
 * UI_CONTRACT（S08 只读对接，零改样式）：
 *   数据注入：hud.updateHud(frame)  —— frame 字段见 updateHud 注释；缺省字段保持上一帧值
 *   交互回调：onStart / onMenuWeaponChange / onMenuDifficultyChange / onResume / onRestart /
 *             onReturnMenu / onSettingChange / onNavSelect
 *   冒烟选择器：.fps-diff-btn[data-difficulty] · .fps-wslot[data-weapon-idx] · .fps-menu-cta > button[data-action="start"]
 */

import {
  createActionButton,
  createBootSplashBridge,
  createCustomSlider,
  createCustomToggle,
  createDirtyGate,
  createModalFrame,
  createOptionStepper,
  createResultArchiveCard,
  createSvgIcon,
  createToastStack,
  installBespokeBaseTheme,
  injectCss
} from './bespoke_primitives.js'
import {
  createAmmoPanel,
  createBossHealthBar,
  createCompassStrip,
  createHallBadge,
  createKillfeedCard,
  createMissionCluster,
  createOpticalReticle,
  createSkillTray,
  createVitalsPanel,
  createWeaponCallout,
  createWeaponStrip
} from './custom_widgets.js'

const LAYOUT_STYLE_ID = 'fps-bespoke-layout'

export const DEFAULT_DIFFICULTIES = [
  { value: 'standard', label: 'STANDARD' },
  { value: 'overpressure', label: 'OVERPRESSURE' },
  { value: 'meltdown', label: 'MELTDOWN' }
]

export const DEFAULT_WEAPONS = [
  { id: 'weapon_primary', slot: 'PRIMARY', name: 'MK-7 BALLAST', subLabel: 'ARC-RIVET RIFLE', thumb: 'assets/ui/weapon_primary.png', lineArt: 'assets/ui/weapon_primary_line.png', calloutAnchor: { dot1: [1600, 470], dot2: [1660, 370] } },
  { id: 'weapon_secondary', slot: 'SECONDARY', name: 'LP-9', subLabel: 'RAIL CARBINE', thumb: 'assets/ui/weapon_secondary.png', lineArt: 'assets/ui/weapon_secondary_line.png', calloutAnchor: { dot1: [1600, 390], dot2: [1660, 400] } },
  { id: 'weapon_melee', slot: 'MELEE', name: 'MELT-CUT', subLabel: 'PLASMA BLADE', thumb: 'assets/ui/weapon_melee.png', lineArt: 'assets/ui/weapon_melee_line.png', calloutAnchor: { dot1: [1600, 405], dot2: [1660, 385] } }
]

export const DEFAULT_NAV_ITEMS = [
  { id: 'deploy', idx: '01', label: 'DEPLOY', sub: 'ACCESS THE CONTROL PLATFORM' },
  { id: 'armory', idx: '02', label: 'ARMORY', sub: 'REARM THE LINE' },
  { id: 'protocol', idx: '03', label: 'PROTOCOL', sub: 'SET THE CONTAINMENT' },
  { id: 'settings', idx: '04', label: 'SETTINGS', sub: 'CALIBRATE THE STAGE' },
  { id: 'exit', idx: '05', label: 'EXIT', sub: 'RETURN TO LAUNCH BAY' }
]

const LAYOUT_CSS = `
/* —— 主菜单（对齐 concept/ui_main_menu_concept.png，1920×1080 设计像素）—— */
.fps-menu-overlay {
  position: absolute;
  inset: 0;
  display: none;
  pointer-events: none;
}
.fps-menu-overlay[data-open="true"] { display: block; }
.fps-menu-scrim {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgba(6, 9, 11, 0.9) 0%, rgba(6, 9, 11, 0.62) 22%, rgba(6, 9, 11, 0) 46%),
    linear-gradient(0deg, rgba(6, 9, 11, 0.72) 0%, rgba(6, 9, 11, 0) 26%);
  pointer-events: none;
}
.fps-menu-left {
  position: absolute;
  left: calc(var(--u) * 66);
  top: 0;
  bottom: 0;
  width: calc(var(--u) * 404);
  pointer-events: none;
}
.fps-title-lockup { position: absolute; left: 0; top: calc(var(--u) * 52); pointer-events: none; }
.fps-title-row { display: flex; align-items: center; gap: calc(var(--u) * 12); }
.fps-title-en {
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 88);
  font-weight: 800;
  font-stretch: 82%;
  line-height: 0.92;
  letter-spacing: 0.01em;
  color: #f6f1e4;
  text-shadow: 0 calc(var(--u) * 4) calc(var(--u) * 22) rgba(0, 0, 0, 0.75);
}
.fps-title-icon { color: var(--ui-sodium-amber); display: grid; place-items: center; }
.fps-title-row2 { display: flex; align-items: center; gap: calc(var(--u) * 16); margin-top: calc(var(--u) * 4); }
.fps-title-cn {
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 42);
  font-weight: 700;
  font-stretch: 88%;
  letter-spacing: 0.14em;
  color: var(--ui-sodium-deep);
  line-height: 1;
}
.fps-title-rule {
  flex: 1;
  height: calc(var(--u) * 2);
  background: linear-gradient(90deg, rgba(217, 154, 58, 0.85), rgba(217, 154, 58, 0.12));
}
.fps-title-tag {
  margin-top: calc(var(--u) * 18);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 13);
  letter-spacing: 0.16em;
  color: var(--ui-ink-muted);
  white-space: nowrap;
}
.fps-menu-label {
  position: absolute;
  left: 0;
  font-size: calc(var(--u) * 15);
  font-weight: 700;
  letter-spacing: 0.16em;
  color: #e9e2d0;
  text-transform: uppercase;
  pointer-events: none;
}
.fps-menu-label[data-slot="station"] { top: calc(var(--u) * 246); }
.fps-menu-label[data-slot="difficulty"] { top: calc(var(--u) * 756); }
.fps-nav-list {
  position: absolute;
  left: 0;
  top: calc(var(--u) * 274);
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 11);
  pointer-events: auto;
}
.fps-nav-item {
  appearance: none;
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: calc(var(--u) * 16);
  height: calc(var(--u) * 76);
  padding: 0 calc(var(--u) * 22);
  background: linear-gradient(180deg, rgba(22, 34, 38, 0.78), rgba(10, 14, 16, 0.78));
  border: 1px solid rgba(140, 143, 138, 0.3);
  color: var(--ui-ink);
  text-align: left;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, transform 120ms ease;
}
.fps-nav-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  border-left: calc(var(--u) * 11) solid var(--ui-sodium-amber);
  border-bottom: calc(var(--u) * 11) solid transparent;
}
.fps-nav-item:hover { border-color: var(--ui-border-strong); }
.fps-nav-item:active { transform: translateY(1px); }
.fps-nav-item:focus-visible { outline: 2px solid var(--ui-accent-2); outline-offset: 2px; }
.fps-nav-item[aria-current="true"] {
  background: var(--ui-frame-grad);
  border-color: rgba(255, 226, 170, 0.9);
  color: #fffaf0;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4), 0 calc(var(--u) * 6) calc(var(--u) * 22) rgba(255, 179, 71, 0.25);
}
.fps-nav-item[aria-current="true"]::before { border-left-color: rgba(10, 14, 16, 0.85); }
.fps-nav-idx {
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 26);
  font-weight: 800;
  letter-spacing: 0.04em;
}
.fps-nav-text { display: flex; flex-direction: column; gap: calc(var(--u) * 2); min-width: 0; }
.fps-nav-text b {
  font-size: calc(var(--u) * 25);
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  line-height: 1.1;
}
.fps-nav-text small {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.14em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-nav-item[aria-current="true"] .fps-nav-text small { color: rgba(255, 250, 240, 0.86); }
.fps-diff-row {
  position: absolute;
  left: 0;
  top: calc(var(--u) * 786);
  display: flex;
  gap: calc(var(--u) * 10);
  pointer-events: auto;
}
.fps-diff-btn {
  appearance: none;
  height: calc(var(--u) * 42);
  padding: 0 calc(var(--u) * 18);
  background: rgba(14, 20, 23, 0.82);
  border: 1px solid rgba(140, 143, 138, 0.34);
  color: var(--ui-ink);
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 14);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
}
.fps-diff-btn:hover { border-color: var(--ui-border-strong); }
.fps-diff-btn:focus-visible { outline: 2px solid var(--ui-accent-2); outline-offset: 2px; }
.fps-diff-btn[aria-pressed="true"] {
  background: var(--ui-frame-grad);
  border-color: rgba(255, 226, 170, 0.9);
  color: var(--ui-accent-ink);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4);
}
.fps-menu-cta {
  position: absolute;
  left: 0;
  top: calc(var(--u) * 874);
  width: calc(var(--u) * 404);
  pointer-events: auto;
}
.fps-deploy-btn {
  appearance: none;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(var(--u) * 26);
  width: 100%;
  height: calc(var(--u) * 84);
  background: linear-gradient(180deg, #ffc266 0%, #f0a53c 48%, #c98024 100%);
  border: 1px solid rgba(255, 236, 196, 0.95);
  color: #fffaf0;
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 34);
  font-weight: 800;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  cursor: pointer;
  clip-path: polygon(calc(var(--u) * 16) 0, 100% 0, 100% calc(100% - var(--u) * 16), calc(100% - var(--u) * 16) 100%, 0 100%, 0 calc(var(--u) * 16));
  box-shadow: inset 0 calc(var(--u) * 2) 0 rgba(255, 255, 255, 0.5);
  text-shadow: 0 calc(var(--u) * 2) calc(var(--u) * 8) rgba(60, 30, 0, 0.55);
  transition: filter 140ms ease, transform 110ms ease;
}
.fps-deploy-btn:hover { filter: brightness(1.08); }
.fps-deploy-btn:active { transform: translateY(1px); }
.fps-deploy-btn:focus-visible { outline: 2px solid var(--ui-accent-2); outline-offset: 3px; }
.fps-menu-foot {
  position: absolute;
  left: 0;
  top: calc(var(--u) * 1024);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.16em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
  white-space: nowrap;
}

/* —— 局内四象限 HUD —— */
.fps-gameplay-hud {
  position: absolute;
  inset: 0;
  display: none;
  pointer-events: none;
}
.fps-gameplay-hud[data-open="true"] { display: block; }

/* —— 设置弹窗：键位提示与长按条 —— */
.fps-keyprompts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: calc(var(--u) * 14);
  padding: calc(var(--u) * 10) 0 0;
}
.fps-keyprompt { display: inline-flex; align-items: center; gap: calc(var(--u) * 8); }
.fps-keyprompt span {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.16em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-holdbar {
  position: relative;
  width: calc(var(--u) * 120);
  height: calc(var(--u) * 12);
  background: rgba(10, 14, 16, 0.92);
  border: 1px solid rgba(140, 143, 138, 0.45);
  overflow: hidden;
}
.fps-holdbar i {
  display: block;
  height: 100%;
  width: 78%;
  background: linear-gradient(90deg, #d9dcd8, #ffffff);
}
.fps-holdbar b {
  position: absolute;
  right: calc(var(--u) * 6);
  top: 50%;
  transform: translateY(-50%);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 10);
  font-weight: 400;
  color: var(--ui-oil-black);
}
.fps-input-glyphs {
  display: flex;
  align-items: center;
  gap: calc(var(--u) * 18);
  color: var(--ui-ink-muted);
}
.fps-input-glyphs figure {
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--u) * 4);
}
.fps-input-glyphs figcaption {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 10);
  letter-spacing: 0.18em;
}
.fps-pause-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: calc(var(--u) * 12);
}
.fps-pause-grid .fps-btn { width: 100%; min-width: 0; }
`

export function createHudController({
  root,
  gameTitle = 'TURBINE',
  gameSubtitle = 'HOLD',
  tagline = 'FORTY-FOUR METERS. FIFTY-TWO METERS. ZERO SKY.',
  tokens = {},
  difficulties = DEFAULT_DIFFICULTIES,
  weapons = DEFAULT_WEAPONS,
  navItems = DEFAULT_NAV_ITEMS,
  skills = [],
  onStart = () => {},
  onMenuWeaponChange = () => {},
  onMenuDifficultyChange = () => {},
  onResume = () => {},
  onRestart = () => {},
  onReturnMenu = () => {},
  onSettingChange = () => {},
  onNavSelect = () => {}
} = {}) {
  if (!root) throw new Error('createHudController requires a root DOM element')

  installBespokeBaseTheme(tokens)
  injectCss(LAYOUT_STYLE_ID, LAYOUT_CSS)
  const bootSplash = createBootSplashBridge('#fps-boot-splash')
  const gate = createDirtyGate()
  const disposables = []

  const layer = document.createElement('div')
  layer.className = 'fps-bespoke-layer'
  layer.style.pointerEvents = 'none'
  root.appendChild(layer)

  let screenState = 'loading'
  let selectedDifficulty = difficulties[0]?.value ?? 'standard'
  let selectedWeaponIdx = 0
  let activeNavId = 'deploy'

  // -------------------------------------------------------------------------
  // 1. MAIN MENU（左侧值守控制台 + 右侧真 3D 舞台留白）
  // -------------------------------------------------------------------------
  const menuEl = document.createElement('div')
  menuEl.className = 'fps-menu-overlay'
  menuEl.dataset.open = 'false'

  const scrim = document.createElement('div')
  scrim.className = 'fps-menu-scrim'
  menuEl.appendChild(scrim)

  const left = document.createElement('div')
  left.className = 'fps-menu-left'

  const titleWrap = document.createElement('div')
  titleWrap.className = 'fps-title-lockup'
  const titleRow = document.createElement('div')
  titleRow.className = 'fps-title-row'
  const titleEn = document.createElement('span')
  titleEn.className = 'fps-title-en'
  titleEn.textContent = gameTitle
  const titleIcon = document.createElement('span')
  titleIcon.className = 'fps-title-icon'
  titleIcon.appendChild(createSvgIcon('turbineRotor', 68))
  titleRow.append(titleEn, titleIcon)
  const titleRow2 = document.createElement('div')
  titleRow2.className = 'fps-title-row2'
  const titleCn = document.createElement('span')
  titleCn.className = 'fps-title-cn'
  titleCn.textContent = gameSubtitle
  const titleRule = document.createElement('span')
  titleRule.className = 'fps-title-rule'
  titleRow2.append(titleCn, titleRule)
  const titleTag = document.createElement('div')
  titleTag.className = 'fps-title-tag'
  titleTag.textContent = tagline
  titleWrap.append(titleRow, titleRow2, titleTag)
  left.appendChild(titleWrap)

  const stationLabel = document.createElement('div')
  stationLabel.className = 'fps-menu-label'
  stationLabel.dataset.slot = 'station'
  stationLabel.textContent = 'CONTROL STATION'
  left.appendChild(stationLabel)

  const navList = document.createElement('nav')
  navList.className = 'fps-nav-list'
  navList.setAttribute('aria-label', 'Control station')
  const navButtons = []
  const setActiveNav = id => {
    activeNavId = id
    for (const { btn, item } of navButtons) btn.setAttribute('aria-current', item.id === id ? 'true' : 'false')
  }
  for (const item of navItems) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'fps-nav-item'
    btn.dataset.nav = item.id
    const idx = document.createElement('span')
    idx.className = 'fps-nav-idx'
    idx.textContent = item.idx
    const text = document.createElement('span')
    text.className = 'fps-nav-text'
    const b = document.createElement('b')
    b.textContent = item.label
    const small = document.createElement('small')
    small.textContent = item.sub
    text.append(b, small)
    btn.append(idx, text)
    const handler = () => {
      setActiveNav(item.id)
      onNavSelect(item.id)
      if (item.id === 'deploy') {
        onStart({ difficulty: selectedDifficulty, weaponIndex: selectedWeaponIdx })
      } else if (item.id === 'settings') {
        settingsModal.setOpen(true)
      } else if (item.id === 'armory') {
        toastStack.push({ message: 'ARMORY · SELECT LOADOUT BELOW', tone: 'alert', durationMs: 2400 })
      } else if (item.id === 'protocol') {
        toastStack.push({ message: 'PROTOCOL · SET CONTAINMENT LEVEL', tone: 'warning', durationMs: 2400 })
      } else if (item.id === 'exit') {
        toastStack.push({ message: 'LAUNCH BAY SEALED · HOLD THE LINE', tone: 'danger', durationMs: 2600 })
      }
    }
    btn.addEventListener('click', handler)
    navButtons.push({ btn, item, handler })
    navList.appendChild(btn)
  }
  setActiveNav(activeNavId)
  left.appendChild(navList)

  const diffLabel = document.createElement('div')
  diffLabel.className = 'fps-menu-label'
  diffLabel.dataset.slot = 'difficulty'
  diffLabel.textContent = 'DIFFICULTY'
  left.appendChild(diffLabel)

  const diffRow = document.createElement('div')
  diffRow.className = 'fps-diff-row'
  diffRow.setAttribute('role', 'group')
  diffRow.setAttribute('aria-label', 'Difficulty')
  const diffButtons = []
  const syncDiff = () => {
    for (const { btn, opt } of diffButtons) btn.setAttribute('aria-pressed', opt.value === selectedDifficulty ? 'true' : 'false')
  }
  for (const opt of difficulties) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'fps-diff-btn'
    btn.dataset.difficulty = opt.value
    btn.textContent = opt.label
    const handler = () => {
      selectedDifficulty = opt.value
      syncDiff()
      onMenuDifficultyChange(opt.value, opt)
    }
    btn.addEventListener('click', handler)
    diffButtons.push({ btn, opt, handler })
    diffRow.appendChild(btn)
  }
  syncDiff()
  left.appendChild(diffRow)

  const ctaRow = document.createElement('div')
  ctaRow.className = 'fps-menu-cta'
  const deployBtn = document.createElement('button')
  deployBtn.type = 'button'
  deployBtn.className = 'fps-deploy-btn'
  deployBtn.dataset.action = 'start'
  const deployLabel = document.createElement('span')
  deployLabel.textContent = 'DEPLOY'
  deployBtn.append(deployLabel, createSvgIcon('chevronDouble', 34))
  const onDeployClick = () => onStart({ difficulty: selectedDifficulty, weaponIndex: selectedWeaponIdx })
  deployBtn.addEventListener('click', onDeployClick)
  ctaRow.appendChild(deployBtn)
  left.appendChild(ctaRow)

  const menuFoot = document.createElement('div')
  menuFoot.className = 'fps-menu-foot'
  menuFoot.textContent = 'FIRST-PERSON HUMAN SCALE · 1.8m'
  left.appendChild(menuFoot)

  menuEl.appendChild(left)

  const hallBadge = createHallBadge({ root: menuEl })
  const weaponCallout = createWeaponCallout({ root: menuEl })
  weaponCallout.update({ name: weapons[0]?.name, subLabel: weapons[0]?.subLabel, anchor: weapons[0]?.calloutAnchor })
  const weaponStrip = createWeaponStrip({
    root: menuEl,
    weapons,
    onChange: (idx, weapon) => {
      selectedWeaponIdx = idx
      weaponCallout.update({ name: weapon?.name, subLabel: weapon?.subLabel, anchor: weapon?.calloutAnchor })
      onMenuWeaponChange(idx, weapon)
    }
  })
  disposables.push(hallBadge, weaponCallout, weaponStrip)
  layer.appendChild(menuEl)

  // -------------------------------------------------------------------------
  // 2. GAMEPLAY 四象限 HUD（中心 30% 净空）
  // -------------------------------------------------------------------------
  const hudEl = document.createElement('div')
  hudEl.className = 'fps-gameplay-hud'
  hudEl.dataset.open = 'false'

  const compass = createCompassStrip({ root: hudEl })
  const bossBar = createBossHealthBar({ root: hudEl })
  const mission = createMissionCluster({ root: hudEl })
  const killfeed = createKillfeedCard({ root: hudEl })
  const vitals = createVitalsPanel({ root: hudEl })
  const ammo = createAmmoPanel({ root: hudEl, weapons })
  const skillTray = createSkillTray({ root: hudEl, skills })
  const reticle = createOpticalReticle({ root: hudEl })
  const toastStack = createToastStack({ root: layer })
  disposables.push(compass, bossBar, mission, killfeed, vitals, ammo, skillTray, reticle, toastStack)
  layer.appendChild(hudEl)

  // -------------------------------------------------------------------------
  // 3. 暂停舱门 / 设置 / 胜负结算钢印档案卡
  // -------------------------------------------------------------------------
  const pauseModal = createModalFrame({
    root: layer,
    id: 'pause',
    title: 'PAUSED',
    subtitle: 'HALL TH-07 // CONTAINMENT STANDBY',
    closable: true,
    onClose: () => onResume()
  })
  const pauseGrid = document.createElement('div')
  pauseGrid.className = 'fps-pause-grid'
  pauseModal.body.appendChild(pauseGrid)
  const resumeBtn = createActionButton({
    root: pauseGrid,
    label: 'RESUME',
    variant: 'primary',
    action: 'resume',
    onClick: () => onResume()
  })
  const pauseSettingsBtn = createActionButton({
    root: pauseGrid,
    label: 'SETTINGS',
    variant: 'secondary',
    action: 'settings',
    onClick: () => settingsModal.setOpen(true)
  })
  const restartBtn = createActionButton({
    root: pauseGrid,
    label: 'RESTART',
    variant: 'secondary',
    action: 'restart',
    onClick: () => onRestart()
  })
  const abortBtn = createActionButton({
    root: pauseGrid,
    label: 'ABORT',
    variant: 'danger',
    action: 'abort',
    onClick: () => onReturnMenu()
  })
  disposables.push(pauseModal, resumeBtn, pauseSettingsBtn, restartBtn, abortBtn)

  const settingsModal = createModalFrame({
    root: layer,
    id: 'settings',
    title: 'SETTINGS',
    subtitle: 'CALIBRATE THE STAGE // CUSTOM CONTROLS',
    closable: true
  })
  const sensSlider = createCustomSlider({
    root: settingsModal.body,
    label: 'MOUSE SENSITIVITY',
    min: 0.2,
    max: 3.0,
    step: 0.1,
    value: 1.0,
    tone: 'cyan',
    format: v => `${v.toFixed(1)}x`,
    onChange: v => onSettingChange('mouseSensitivity', v)
  })
  const volSlider = createCustomSlider({
    root: settingsModal.body,
    label: 'MASTER VOLUME',
    min: 0,
    max: 100,
    step: 5,
    value: 80,
    tone: 'amber',
    unit: '%',
    onChange: v => onSettingChange('masterVolume', v / 100)
  })
  const fovSlider = createCustomSlider({
    root: settingsModal.body,
    label: 'FIELD OF VIEW',
    min: 68,
    max: 105,
    step: 1,
    value: 78,
    tone: 'cyan',
    unit: '°',
    onChange: v => onSettingChange('fov', v)
  })
  const invertToggle = createCustomToggle({
    root: settingsModal.body,
    label: 'INVERT Y-AXIS',
    checked: false,
    onChange: v => onSettingChange('invertY', v)
  })
  const perfStepper = createOptionStepper({
    root: settingsModal.body,
    label: 'HUD TELEMETRY DENSITY',
    options: ['STANDARD', 'COMPACT', 'MINIMAL'],
    value: 'STANDARD',
    onChange: v => onSettingChange('hudDensity', v)
  })

  const keyRow = document.createElement('div')
  keyRow.className = 'fps-keyprompts'
  const makeKeyPrompt = (keys, text) => {
    const wrap = document.createElement('span')
    wrap.className = 'fps-keyprompt'
    for (const k of keys) {
      const cap = document.createElement('span')
      cap.className = 'fps-keycap'
      if (k.length > 1) cap.dataset.wide = 'true'
      cap.textContent = k
      wrap.appendChild(cap)
    }
    const label = document.createElement('span')
    label.textContent = text
    wrap.appendChild(label)
    return wrap
  }
  const holdBar = document.createElement('span')
  holdBar.className = 'fps-holdbar'
  const holdFill = document.createElement('i')
  const holdPct = document.createElement('b')
  holdPct.textContent = '78%'
  holdBar.append(holdFill, holdPct)
  const holdWrap = document.createElement('span')
  holdWrap.className = 'fps-keyprompt'
  const holdCap = document.createElement('span')
  holdCap.className = 'fps-keycap'
  holdCap.dataset.wide = 'true'
  holdCap.textContent = 'HOLD F'
  const holdLabel = document.createElement('span')
  holdLabel.textContent = 'STEAM PURGE'
  holdWrap.append(holdCap, holdBar, holdLabel)
  keyRow.append(makeKeyPrompt(['E'], 'INTERACT'), makeKeyPrompt(['SPACE'], 'JUMP'), holdWrap)

  const glyphRow = document.createElement('div')
  glyphRow.className = 'fps-input-glyphs'
  for (const [icon, label] of [['keyboard', 'KEYBOARD'], ['mouse', 'MOUSE'], ['gamepad', 'GAMEPAD']]) {
    const fig = document.createElement('figure')
    fig.appendChild(createSvgIcon(icon, 34))
    const cap = document.createElement('figcaption')
    cap.textContent = label
    fig.appendChild(cap)
    glyphRow.appendChild(fig)
  }
  settingsModal.body.append(keyRow, glyphRow)

  const settingsDoneBtn = createActionButton({
    root: settingsModal.footer,
    label: 'APPLY & CLOSE',
    variant: 'primary',
    action: 'apply-settings',
    onClick: () => settingsModal.setOpen(false)
  })
  disposables.push(settingsModal, sensSlider, volSlider, fovSlider, invertToggle, perfStepper, settingsDoneBtn)

  const resultCard = createResultArchiveCard({
    root: layer,
    onRetry: () => onRestart(),
    onReturnMenu: () => onReturnMenu()
  })
  disposables.push(resultCard)

  // -------------------------------------------------------------------------
  // 4. PUBLIC UI_CONTRACT
  // -------------------------------------------------------------------------
  function setScreenState(next, payload = null) {
    screenState = next
    menuEl.dataset.open = next === 'menu' ? 'true' : 'false'
    hudEl.dataset.open = next === 'playing' || next === 'paused' ? 'true' : 'false'
    pauseModal.setOpen(next === 'paused')
    if (next !== 'menu' && next !== 'paused') settingsModal.setOpen(false)
    if (next !== 'playing' && next !== 'paused') toastStack.clear()
    const showResult = next === 'victory' || next === 'defeat'
    if (showResult) resultCard.update({ outcome: next, ...(payload || {}) })
    resultCard.setOpen(showResult)
  }

  /**
   * 局内数据注入（唯一入口）。缺省字段保持上一帧值；全部字段经脏检查后才会写 DOM / Canvas。
   *
   * frame = {
   *   hp, maxHp, armor, armorMax, coolant, temp,
   *   ammo, magSize, reserve, weaponName, reloading, reloadProgress,
   *   ads, spread, hitConfirm, hitCrit, heading,
   *   waveLabel, objectiveLabel, objectiveProgress,
   *   boss: { visible, name, hp, maxHp, phase, phaseMarks },
   *   killfeed: { label, title } | null,
   *   skills: { [skillId]: { remaining, total } }
   * }
   */
  function updateHud(frame = {}) {
    vitals.update(frame)
    ammo.update(frame)
    mission.update(frame)

    if (frame.heading !== undefined) compass.update(Number(frame.heading) || 0)
    if (frame.boss !== undefined) bossBar.update(frame.boss)
    if (frame.killfeed !== undefined) killfeed.update(frame.killfeed)
    if (frame.skills !== undefined) skillTray.update(frame.skills)

    reticle.update({
      ads: Boolean(frame.ads),
      spread: Number(frame.spread ?? 0),
      hitState: frame.hitCrit ? 'crit' : frame.hitConfirm ? 'hit' : 'none',
      reloading: Boolean(frame.reloading),
      reloadProgress: Number(frame.reloadProgress ?? 0)
    })
  }

  function dispose() {
    for (const d of disposables) d?.dispose?.()
    for (const { btn, handler } of navButtons) btn.removeEventListener('click', handler)
    for (const { btn, handler } of diffButtons) btn.removeEventListener('click', handler)
    deployBtn.removeEventListener('click', onDeployClick)
    layer.remove()
  }

  return {
    uiMode: 'bespoke',
    setScreenState,
    updateHud,
    pushToast: opts => toastStack.push(opts),
    setBootProgress: (pct, text) => bootSplash.setProgress(pct, text),
    hideBootSplash: () => bootSplash.hide(),
    selectMenuWeapon: idx => weaponStrip.setActive(idx, true),
    setDifficulty: id => {
      selectedDifficulty = id
      syncDiff()
    },
    openSettings: () => settingsModal.setOpen(true),
    getState: () => ({
      screenState,
      uiMode: 'bespoke',
      selectedDifficulty,
      selectedWeaponIdx,
      activeNavId
    }),
    dispose
  }
}
