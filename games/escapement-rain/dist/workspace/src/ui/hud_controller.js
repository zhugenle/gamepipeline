/**
 * S05 · UI 组件库选型装配与装饰性组件延展 — 《擒纵之雨 · ESCAPEMENT RAIN》
 *
 * 严格复用 `ui-kits/H01@0.4.0` 静态包具名导入（零候选目录引用），并在其上延展本作专属装饰微件。
 * 布局仅参照 S02 两张 UI 概念图的 UI 结构 / 装饰层级 / 留白比例 / 字重对比 / 配色语言，
 * 3D 模型与场景严格沿用 S03 / S04（主页 3D 舞台机位与武器展示由 main.js 驱动）。
 *
 * 屏幕状态机：menu | playing | paused | victory | defeat
 * 中心 30% 瞄准视野零遮挡：准星与受击方向弧同属瞄准簇（pointer-events:none + reticle 语义槽位）。
 */

import {
  COLOR_SYSTEM,
  applyColorScheme,
  createActionButton,
  createActionHotbar,
  createArchiveSlip,
  createBannerAlert,
  createBossHealthBar,
  createBrassCompassTape,
  createBrassKeybindStrip,
  createDamageIndicator,
  createDirtyGate,
  createKeybindRecorder,
  createKillFeed,
  createNoticeStack,
  createOptionCards,
  createPauseModal,
  createReticleOverlay,
  createRevolverNixiePod,
  createSegmentedTabs,
  createSettingsPanel,
  createStyleFrame,
  createTaskSlip,
  createTitleMark,
  createVitalityPressureCluster,
  getThemeTokens
} from 'ui-kits/H01@0.4.0'

import {
  createAmberAmmoReadout,
  createBrassPanel,
  createMainspringDial,
  createRefractionSpectrograph,
  createSkillIconOverlay,
  createSkillSlotFrame,
  createWeaponCadCard,
  createWeaponCadStrip,
  createWeaponCallouts,
  CALLOUT_W,
  CALLOUT_H
} from './custom_widgets.js'

const KIT_ID = 'ui-kits/H01@0.4.0'
const LAYOUT_STYLE_ID = 's05-hud-layout-style'

/**
 * S08 rev1: 主页 3D 武器引线标注画布的逻辑框（主页 slot 为 zoom 1.3 坐标空间，1080p 设备像素 = 逻辑 × 1.3）。
 * 画布覆盖「罗盘之下 / 情报卡左侧 / 武器展示窗之上」的顶部留白带并向下延伸到武器转台高度，
 * 文案块固定在画布顶部（设备像素 y≈105–147），引线向下打到武器上缘，避开中央陀飞轮圆球与全部 UI。
 */
const CALLOUT_BOX = { width: CALLOUT_W, height: CALLOUT_H, left: 637, top: 61 }

/** 三个武器槽位（数据来自 design/game_spec.json weapons）。 */
export const WEAPON_SLOTS = [
  {
    id: 'prism',
    index: 0,
    code: '01',
    name: 'PRISM',
    cn: '折光',
    title: '棱镜霰弹枪「折光」',
    mag: 6,
    reserve: 36,
    spec: '8×11 DMG · 6/36',
    sub: '折光 · 8 弹丸 · 折光链 2 段',
    rate: '83 RPM',
    range: '0–14 M',
    cardTitle: 'PRISM SHOTGUN',
    cardSub: '8×11 DMG · 6/36'
  },
  {
    id: 'nailer',
    index: 1,
    code: '02',
    name: 'NAILER',
    cn: '擒纵',
    title: '游丝钉枪「擒纵」',
    mag: 24,
    reserve: 120,
    spec: '14 DMG · 24/120',
    sub: '擒纵 · 320 RPM · 弱点钉杀',
    rate: '320 RPM',
    range: '6–30 M',
    cardTitle: 'HAIRSPRING NAILER',
    cardSub: '14 DMG · 24/120'
  },
  {
    id: 'blade',
    index: 2,
    code: '03',
    name: 'BLADE',
    cn: '棘爪',
    title: '水晶擒纵叉刃「棘爪」',
    mag: 0,
    reserve: 0,
    spec: '45/80 DMG · 2.2 M',
    sub: '棘爪 · 弹反 · 擒纵时刻',
    rate: '0.45 S',
    range: '2.2 M',
    cardTitle: 'CRYSTAL BLADE',
    cardSub: '45/80 DMG · 2.2 M'
  }
]

/** 三档难度（design/game_spec.json difficulty_modes）。 */
export const DIFFICULTY_MODES = [
  { id: 'standard', label: '标准校时', en: 'STANDARD', timerS: 840 },
  { id: 'veteran', label: '老兵校时', en: 'VETERAN', timerS: 720 },
  { id: 'nightmare', label: '暴雨噩梦', en: 'NIGHTMARE', timerS: 600 }
]

/** 武器调校预设（game_spec.main_menu.weapon_preselect + 棘爪弹反/处决调校）。 */
export const TUNING_PRESETS = {
  prism: [
    { id: 'prism_cyan', label: '青白折光', meta: '默认调校 · 折光链 2 段' },
    { id: 'prism_amber', label: '琥珀过载', meta: '折光链伤害 +25% · 弹仓 6→5' },
    { id: 'prism_crimson', label: '猩红裂解', meta: '折光链可击穿护盾 · 射速 -15%' }
  ],
  nailer: [
    { id: 'hairspring_std', label: '游丝标准型', meta: '射速 320 RPM' },
    { id: 'hairspring_ap', label: '游丝穿甲型', meta: '伤害 +30% · 射速 -25%' }
  ],
  blade: [
    { id: 'blade_parry', label: '弹反调校', meta: '弹反窗口 0.18 S · 触发擒纵时刻' },
    { id: 'blade_exec', label: '处决调校', meta: '近战击杀回复 12 护甲' }
  ]
}

const DEFAULT_SETTINGS = {
  sensitivity: 1,
  masterVolume: 80,
  musicVolume: 65,
  quality: 'base',
  hudCompact: false
}

const SETTINGS_FIELDS = [
  { id: 'sensitivity', kind: 'slider', label: '鼠标灵敏度', min: 0.2, max: 3, step: 0.1, unit: '×' },
  { id: 'masterVolume', kind: 'slider', label: '主音量', min: 0, max: 100, step: 5, unit: '%' },
  { id: 'musicVolume', kind: 'slider', label: '战斗配乐', min: 0, max: 100, step: 5, unit: '%' },
  {
    id: 'quality',
    kind: 'choice',
    label: '画质档位（仅 base 档内）',
    options: [
      { id: 'base', label: 'BASE 基准' },
      { id: 'base-plus', label: 'BASE+ 增强' }
    ]
  },
  { id: 'hudCompact', kind: 'toggle', label: 'HUD 精简模式' }
]

const DEFAULT_KEYBINDS = [
  { id: 'dash', label: '闪避冲刺', binding: 'KeyQ' },
  { id: 'interact', label: '上弦交互', binding: 'KeyE' }
]

function ensureLayoutStyles() {
  if (typeof document === 'undefined') return null
  const existing = document.getElementById(LAYOUT_STYLE_ID)
  if (existing) return existing
  const style = document.createElement('style')
  style.id = LAYOUT_STYLE_ID
  style.textContent = `
    .fps-ui-layer { --s: 1; }
    .fps-ui-layer .s05-slot { position: absolute; inset: 0; pointer-events: none; }
    .fps-ui-layer .s05-in { position: absolute; transform: scale(var(--s)); pointer-events: none; }
    .fps-ui-layer .s05-aim { position: relative; width: 520px; height: 520px; transform-origin: center center; }
    .fps-ui-layer .s05-slot[data-ui-slot="reticle"] { display: flex; align-items: center; justify-content: center; }
    .fps-ui-layer .s05-in > * { pointer-events: none; }
    .fps-ui-layer .s05-hit { pointer-events: auto; }
    .fps-ui-layer .s05-hit > * { pointer-events: auto; }
    .fps-ui-layer .s05-col { display: flex; flex-direction: column; gap: 10px; }
    .fps-ui-layer .s05-row { display: flex; align-items: center; gap: 10px; }
    .fps-ui-layer .s05-center { display: flex; justify-content: center; }
    .fps-ui-layer .s05-right { display: flex; justify-content: flex-end; }
    .fps-ui-layer .s05-section-cap {
      font-size: 11px;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--h01-muted, #a89574);
      font-variant-numeric: tabular-nums;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .fps-ui-layer .s05-section-cap::after {
      content: '';
      flex: 1;
      height: 1px;
      background: linear-gradient(90deg, var(--h01-border, #b8914a), transparent);
      opacity: 0.55;
    }
    .fps-ui-layer .s05-plate { display: grid; gap: 5px; }
    .fps-ui-layer .s05-plate-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 4px;
      border-bottom: 1px solid color-mix(in srgb, var(--h01-border, #b8914a) 34%, transparent);
      font-size: 12px;
      letter-spacing: 0.08em;
      color: var(--h01-muted, #a89574);
    }
    .fps-ui-layer .s05-plate-row strong {
      color: var(--h01-text, #ede0c4);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .fps-ui-layer .s05-plate-title {
      font-size: 13px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--h01-text, #ede0c4);
    }
    .fps-ui-layer .s05-tagline {
      font-size: 12px;
      letter-spacing: 0.34em;
      text-transform: uppercase;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 72%, transparent);
      text-align: center;
    }
    .fps-ui-layer .s05-menu-title .h01-title { text-align: left; }
    .fps-ui-layer .s05-menu-title .h01-title-main {
      font-size: 46px;
      line-height: 1.02;
      letter-spacing: 0.05em;
      white-space: normal;
      text-shadow: 0 2px 18px rgba(8, 5, 3, 0.85);
    }
    .fps-ui-layer .s05-menu-title .h01-title-meta { justify-content: flex-start; }
    .fps-ui-layer .s05-nav .h01-btn { width: 100%; }
    .fps-ui-layer .s05-cta .h01-btn { width: 100%; min-height: 58px; }
    .fps-ui-layer .s05-drawer { pointer-events: auto; }
    .fps-ui-layer .s05-drawer > * { pointer-events: auto; }
    .fps-ui-layer .s05-drawer-body { display: grid; gap: 10px; padding: 4px 2px 2px; }
    .fps-ui-layer .s05-drawer-note {
      font-size: 12px;
      letter-spacing: 0.06em;
      color: var(--h01-muted, #a89574);
      font-variant-numeric: tabular-nums;
    }
    /* ---- S05 审阅修正：瞄准簇居中 / 遥测对比度 / 标题中文名 ---- */
    .fps-ui-layer .s05-aim { display: grid; place-items: center; }
    .fps-ui-layer .s05-aim > * { grid-area: 1 / 1; }
    .fps-ui-layer .s05-section-cap {
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 82%, transparent);
      text-shadow: 0 1px 3px rgba(6, 4, 2, 0.92);
    }
    .fps-ui-layer .s05-menu-title .h01-title-meta {
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 88%, transparent);
      text-shadow: 0 1px 3px rgba(6, 4, 2, 0.92);
    }
    .fps-ui-layer .s05-menu-title .s05-title-cn {
      margin-left: 16px;
      font-size: 0.6em;
      letter-spacing: 0.2em;
      color: var(--h01-accent, #ff9e36);
      vertical-align: 0.1em;
    }
    .fps-ui-layer .s05-plate {
      padding: 10px 14px 6px;
      background: linear-gradient(180deg, rgba(8, 5, 3, 0.82) 0%, rgba(8, 5, 3, 0.66) 62%, rgba(8, 5, 3, 0.4) 100%);
      border-left: 1px solid color-mix(in srgb, var(--h01-border, #b8914a) 62%, transparent);
    }
    .fps-ui-layer .s05-plate-title,
    .fps-ui-layer .s05-plate-row { text-shadow: 0 1px 2px rgba(6, 4, 2, 0.92); }
    .fps-ui-layer .s05-plate-row { color: color-mix(in srgb, var(--h01-text, #ede0c4) 72%, transparent); }
    /* ===== S05 精修 A：共享 1px 拉丝黄铜切角细边（背景层绘制切角线 + clip-path 裁切） ===== */
    .fps-ui-layer .s05-ch {
      --cut: 8px;
      --line: rgba(184, 145, 74, 0.6);
      --fill: rgba(18, 13, 9, 0.6);
      position: relative;
      border: 0;
      border-radius: 0;
      background:
        linear-gradient(135deg, transparent 50%, var(--line) 50%, var(--line) calc(50% + 1px), transparent calc(50% + 1px)) top left / var(--cut) var(--cut) no-repeat,
        linear-gradient(225deg, transparent 50%, var(--line) 50%, var(--line) calc(50% + 1px), transparent calc(50% + 1px)) top right / var(--cut) var(--cut) no-repeat,
        linear-gradient(45deg, transparent 50%, var(--line) 50%, var(--line) calc(50% + 1px), transparent calc(50% + 1px)) bottom left / var(--cut) var(--cut) no-repeat,
        linear-gradient(315deg, transparent 50%, var(--line) 50%, var(--line) calc(50% + 1px), transparent calc(50% + 1px)) bottom right / var(--cut) var(--cut) no-repeat,
        linear-gradient(var(--line), var(--line)) top center / 100% 1px no-repeat,
        linear-gradient(var(--line), var(--line)) bottom center / 100% 1px no-repeat,
        linear-gradient(var(--line), var(--line)) left center / 1px 100% no-repeat,
        linear-gradient(var(--line), var(--line)) right center / 1px 100% no-repeat,
        var(--fill);
      clip-path: polygon(var(--cut) 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, var(--cut) 100%, 0 calc(100% - var(--cut)), 0 var(--cut));
    }
    /* ===== S05 精修 B：主页（无框悬浮左轨 / 香槟拉丝黄铜 CTA / 药丸难度 / 顶中罗盘） ===== */
    .fps-ui-layer .s05-menu-scrim {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 26%;
      background: linear-gradient(90deg, rgba(12, 10, 8, 0.78) 0%, rgba(12, 10, 8, 0.42) 68%, rgba(12, 10, 8, 0) 100%);
      pointer-events: none;
    }
    .fps-ui-layer .s05-menu-compass { opacity: 0.9; }
    .fps-ui-layer .s05-menu-compass .h01-compass-canvas {
      -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 24%, #000 76%, transparent 100%);
      mask-image: linear-gradient(90deg, transparent 0%, #000 24%, #000 76%, transparent 100%);
    }
    .fps-ui-layer .s05-menu-compass .h01-compass-readout {
      font-size: 11px;
      letter-spacing: 0.3em;
      opacity: 0.86;
    }
    .fps-ui-layer .s05-nav { gap: 0; margin-top: 14px; }
    .fps-ui-layer .s05-nav .h01-btn,
    .fps-ui-layer .s05-nav .h01-btn[data-variant="default"] {
      width: 100%;
      min-height: 46px;
      padding: 0 14px 0 16px;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 14px;
      background: none;
      border: 0;
      border-bottom: 1px solid rgba(184, 145, 74, 0.16);
      border-radius: 0;
      box-shadow: none;
      color: var(--h01-text, #ede0c4);
      text-align: left;
    }
    .fps-ui-layer .s05-nav .h01-btn::before {
      content: '';
      position: absolute;
      left: 0;
      top: 7px;
      bottom: 7px;
      width: 2.5px;
      background: linear-gradient(180deg, rgba(255, 158, 54, 0) 0%, #ff9e36 20%, #ffd890 50%, #ff9e36 80%, rgba(255, 158, 54, 0) 100%);
      box-shadow: 0 0 10px rgba(255, 158, 54, 0.85), 0 0 2px rgba(255, 216, 144, 0.9);
      opacity: 0;
      transition: opacity 160ms ease;
      pointer-events: none;
    }
    .fps-ui-layer .s05-nav .h01-btn::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(90deg, rgba(255, 158, 54, 0.2) 0%, rgba(255, 158, 54, 0.07) 46%, rgba(255, 158, 54, 0) 82%);
      opacity: 0;
      transition: opacity 160ms ease;
      pointer-events: none;
    }
    .fps-ui-layer .s05-nav .h01-btn[data-pressed="true"]::before,
    .fps-ui-layer .s05-nav .h01-btn[data-pressed="true"]::after { opacity: 1; }
    .fps-ui-layer .s05-nav .h01-btn:hover:not(:disabled) {
      background: linear-gradient(90deg, rgba(255, 158, 54, 0.1) 0%, rgba(255, 158, 54, 0) 72%);
    }
    .fps-ui-layer .s05-nav .h01-btn .h01-btn-index {
      min-width: 22px;
      font-size: 13px;
      letter-spacing: 0.14em;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 56%, transparent);
    }
    .fps-ui-layer .s05-nav .h01-btn .h01-btn-body {
      flex-direction: row;
      align-items: baseline;
      gap: 0;
    }
    .fps-ui-layer .s05-nav .h01-btn .h01-btn-sub {
      order: 1;
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", serif;
      font-size: 20px;
      font-weight: 400;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--h01-text, #ede0c4);
      text-shadow: 0 2px 10px rgba(6, 4, 2, 0.85);
    }
    .fps-ui-layer .s05-nav .h01-btn .h01-btn-label {
      order: 2;
      font-size: 12px;
      letter-spacing: 0.2em;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 62%, transparent);
      text-shadow: 0 1px 4px rgba(6, 4, 2, 0.9);
    }
    .fps-ui-layer .s05-nav .h01-btn .h01-btn-label::before {
      content: '·';
      margin: 0 9px 0 8px;
      opacity: 0.7;
    }
    .fps-ui-layer .s05-nav .h01-btn[data-pressed="true"] .h01-btn-sub {
      color: #fff3da;
      text-shadow: 0 0 14px rgba(255, 170, 70, 0.5), 0 2px 10px rgba(6, 4, 2, 0.85);
    }
    .fps-ui-layer .s05-nav .h01-btn[data-pressed="true"] .h01-btn-index { color: #ffb45a; }
    .fps-ui-layer .s05-nav .h01-btn[data-pressed="true"] .h01-btn-label {
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 88%, transparent);
    }
    .fps-ui-layer .s05-diff .h01-x-tabs {
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      padding: 0;
    }
    .fps-ui-layer .s05-diff .h01-x-tl { gap: 8px; }
    .fps-ui-layer .s05-diff .h01-x-tab.s05-ch,
    .fps-ui-layer .s05-diff .h01-x-tab.s05-ch[data-on="true"] {
      --cut: 9px;
      --line: rgba(184, 145, 74, 0.36);
      --fill: rgba(14, 10, 7, 0.46);
      min-height: 32px;
      padding: 4px 14px;
      font-size: 12.5px;
      letter-spacing: 0.12em;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 72%, transparent);
    }
    .fps-ui-layer .s05-diff .h01-x-tab.s05-ch[data-on="true"] {
      --line: rgba(255, 216, 144, 0.92);
      --fill: linear-gradient(180deg, rgba(160, 110, 42, 0.64) 0%, rgba(64, 42, 18, 0.8) 100%);
      color: #fff6df;
    }
    .fps-ui-layer .s05-diff .h01-x-tab.s05-ch:hover:not(:disabled) { --line: rgba(255, 216, 144, 0.72); }
    .fps-ui-layer .s05-cta {
      filter: drop-shadow(0 0 18px rgba(255, 186, 96, 0.34)) drop-shadow(0 8px 16px rgba(0, 0, 0, 0.5));
    }
    .fps-ui-layer .s05-cta .h01-btn.s05-ch,
    .fps-ui-layer .s05-cta .h01-btn.s05-ch[data-variant="primary"] {
      --cut: 14px;
      --line: rgba(255, 244, 214, 0.66);
      --fill: linear-gradient(180deg, rgba(255, 255, 255, 0.16) 0%, rgba(255, 255, 255, 0) 34%), repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.07) 0 1px, rgba(0, 0, 0, 0.03) 1px 3px), linear-gradient(180deg, #efd596 0%, #e5c983 26%, #c9a45c 60%, #b48a42 100%);
      width: 100%;
      min-height: 66px;
      padding: 0 22px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 14px;
      color: #2a1a0c;
      box-shadow: none;
    }
    .fps-ui-layer .s05-cta .h01-btn.s05-ch[data-variant="primary"]:hover:not(:disabled) {
      --line: rgba(255, 250, 232, 0.95);
      --fill: linear-gradient(180deg, rgba(255, 255, 255, 0.3) 0%, rgba(255, 255, 255, 0) 36%), repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.08) 0 1px, rgba(0, 0, 0, 0.03) 1px 3px), linear-gradient(180deg, #f8e7bb 0%, #ecd08a 30%, #d6b06a 62%, #bb9149 100%);
    }
    .fps-ui-layer .s05-cta .h01-btn.s05-ch[data-variant="primary"][data-pressed="true"]:not(:disabled) {
      --fill: linear-gradient(180deg, #e5c983 0%, #cfa961 46%, #b48a42 100%);
    }
    .fps-ui-layer .s05-cta .h01-btn::before {
      content: '';
      position: absolute;
      inset: 5px;
      border: 1px solid rgba(74, 48, 18, 0.5);
      clip-path: polygon(calc(var(--cut) - 4px) 0, calc(100% - var(--cut) + 4px) 0, 100% calc(var(--cut) - 4px), 100% calc(100% - var(--cut) + 4px), calc(100% - var(--cut) + 4px) 100%, calc(var(--cut) - 4px) 100%, 0 calc(100% - var(--cut) + 4px), 0 calc(var(--cut) - 4px));
      pointer-events: none;
    }
    .fps-ui-layer .s05-cta .h01-btn::after {
      content: '';
      position: absolute;
      inset: 8px;
      border: 1px solid rgba(255, 246, 214, 0.42);
      clip-path: polygon(calc(var(--cut) - 7px) 0, calc(100% - var(--cut) + 7px) 0, 100% calc(var(--cut) - 7px), 100% calc(100% - var(--cut) + 7px), calc(100% - var(--cut) + 7px) 100%, calc(var(--cut) - 7px) 100%, 0 calc(100% - var(--cut) + 7px), 0 calc(var(--cut) - 7px));
      pointer-events: none;
    }
    .fps-ui-layer .s05-cta .h01-btn-body { flex-direction: row; align-items: center; }
    .fps-ui-layer .s05-cta .h01-btn-sub { display: none; }
    .fps-ui-layer .s05-cta .h01-btn-chev { display: none; }
    .fps-ui-layer .s05-cta .h01-btn-label {
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", serif;
      font-size: 22px;
      font-weight: 400;
      letter-spacing: 0.22em;
      text-transform: uppercase;
      white-space: nowrap;
      color: #2a1a0c;
      text-shadow: 0 1px 0 rgba(255, 246, 214, 0.62);
    }
    .fps-ui-layer .s05-cta .h01-keyhint {
      background: rgba(42, 26, 12, 0.9);
      border: 1px solid rgba(42, 26, 12, 0.92);
      border-radius: 2px;
      box-shadow: inset 0 0 0 1px rgba(255, 236, 190, 0.26);
      color: #f0d9a0;
      font-size: 10px;
      letter-spacing: 0.12em;
    }
    /* ===== S05 精修 C：局内 HUD（贴顶罗盘 + 纤薄 Boss 条 / 体征面板 / 技能槽 / 一体化弹药簇） ===== */
    .fps-ui-layer .s05-top-compass .h01-compass-canvas {
      opacity: 0.9;
      -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 20%, #000 80%, transparent 100%);
      mask-image: linear-gradient(90deg, transparent 0%, #000 20%, #000 80%, transparent 100%);
    }
    .fps-ui-layer .s05-top-compass .h01-compass-readout {
      font-size: 12px;
      letter-spacing: 0.26em;
      text-shadow: 0 1px 3px rgba(6, 4, 2, 0.95);
    }
    .fps-ui-layer .s05-boss .bh0 {
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      padding: 0;
      overflow: visible;
      row-gap: 3px;
    }
    .fps-ui-layer .s05-boss .bho { display: none; }
    .fps-ui-layer .s05-boss .bhn {
      font-size: 13px;
      letter-spacing: 0.14em;
      color: #f6e6c2;
      text-shadow: 0 1px 3px rgba(6, 4, 2, 0.95);
    }
    .fps-ui-layer .s05-boss .bht {
      font-size: 9.5px;
      letter-spacing: 0.24em;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 76%, transparent);
      text-shadow: 0 1px 3px rgba(6, 4, 2, 0.95);
    }
    .fps-ui-layer .s05-boss .bhp {
      background: rgba(14, 10, 7, 0.62);
      border-color: rgba(226, 193, 121, 0.7);
      color: #ffd890;
    }
    .fps-ui-layer .s05-boss .bhh {
      height: 12px;
      border-radius: 0;
      background: rgba(10, 7, 5, 0.8);
      border: 1px solid rgba(226, 193, 121, 0.8);
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
      overflow: visible;
    }
    .fps-ui-layer .s05-boss .bhh::before,
    .fps-ui-layer .s05-boss .bhh::after {
      content: '';
      position: absolute;
      top: -4px;
      width: 11px;
      height: 20px;
      background: linear-gradient(180deg, #f0d9a0 0%, #b8914a 48%, #6f5226 100%);
      pointer-events: none;
    }
    .fps-ui-layer .s05-boss .bhh::before {
      left: -9px;
      clip-path: polygon(100% 0, 100% 100%, 38% 100%, 0 50%, 38% 0);
    }
    .fps-ui-layer .s05-boss .bhh::after {
      right: -9px;
      clip-path: polygon(0 0, 0 100%, 62% 100%, 100% 50%, 62% 0);
    }
    .fps-ui-layer .s05-boss .bhf {
      background: linear-gradient(90deg, #b83226 0%, #e8642c 38%, #ff9e36 72%, #ffd890 100%);
    }
    .fps-ui-layer .s05-boss .bhg { background: rgba(255, 244, 214, 0.32); }
    .fps-ui-layer .s05-boss .bhn2 {
      width: 2px;
      background: rgba(255, 244, 214, 0.88);
    }
    .fps-ui-layer .s05-boss .gd { margin-top: 2px; }
    .fps-ui-layer .s05-boss .gd span { text-shadow: 0 1px 3px rgba(6, 4, 2, 0.95); }
    .fps-ui-layer .s05-pause .h01-btn {
      min-height: 30px;
      padding: 4px 10px;
      background: rgba(16, 11, 8, 0.68);
      border: 1px solid rgba(184, 145, 74, 0.52);
      border-radius: 2px;
      box-shadow: none;
      font-size: 12px;
    }
    .fps-ui-layer .s05-killfeed .kfr {
      background: none;
      border: 0;
      border-radius: 0;
      padding: 2px 0;
      justify-content: flex-end;
      gap: 8px;
      text-shadow: 0 1px 3px rgba(6, 4, 2, 0.95), 0 0 10px rgba(6, 4, 2, 0.7);
    }
    .fps-ui-layer .s05-killfeed .kfk { color: #ffb45a; }
    .fps-ui-layer .s05-killfeed .kfv { color: #f3e6c8; }
    .fps-ui-layer .s05-vital > .s05-panel-body {
      padding: 10px 14px 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .fps-ui-layer .s05-vital .h01-vp-cluster {
      display: grid;
      grid-template-columns: 30px 68px 98px 102px;
      grid-template-areas: 'bulb vial hp gauge';
      column-gap: 10px;
      align-items: end;
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      padding: 0;
      margin: 0;
    }
    .fps-ui-layer .s05-vital .h01-vp-right { display: contents; }
    .fps-ui-layer .s05-vital .h01-vp-cluster > .h01-vp-canvas { grid-area: vial; }
    .fps-ui-layer .s05-vital .h01-vp-right > .h01-vp-canvas:nth-of-type(1) { grid-area: bulb; }
    .fps-ui-layer .s05-vital .h01-vp-right > .h01-vp-canvas:nth-of-type(2) { grid-area: gauge; }
    .fps-ui-layer .s05-hp-read {
      grid-area: hp;
      align-self: center;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .fps-ui-layer .s05-hp-cap {
      font: 600 10px Consolas, "Courier New", monospace;
      letter-spacing: 0.3em;
      color: var(--h01-muted, #a89574);
    }
    .fps-ui-layer .s05-hp-num {
      font-family: Georgia, "Palatino Linotype", "Book Antiqua", serif;
      font-size: 46px;
      line-height: 1;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: color-mix(in srgb, var(--h01-good, #28b57d) 52%, #d2ffe9);
      text-shadow: 0 0 18px rgba(40, 181, 125, 0.62), 0 0 2px rgba(102, 242, 178, 0.9), 0 2px 4px rgba(0, 0, 0, 0.7);
    }
    .fps-ui-layer .s05-hp-arm {
      font: 600 9px Consolas, "Courier New", monospace;
      letter-spacing: 0.14em;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 80%, transparent);
    }
    .fps-ui-layer .s05-vital-cap {
      font: 600 9px Consolas, "Courier New", monospace;
      letter-spacing: 0.28em;
      text-align: center;
      padding-top: 4px;
      border-top: 1px solid rgba(184, 145, 74, 0.22);
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 68%, transparent);
    }
    .fps-ui-layer .s05-bc { gap: 24px; }
    .fps-ui-layer .s05-skillbar .h01-x-hb {
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      padding: 0;
      gap: 14px;
    }
    .fps-ui-layer .s05-skillbar .h01-x-sl,
    .fps-ui-layer .s05-skillbar .h01-x-sl:hover:not(:disabled) {
      position: relative;
      width: 58px;
      height: 58px;
      min-width: 0;
      min-height: 0;
      padding: 0;
      margin: 0;
      display: grid;
      place-items: center;
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      overflow: visible;
    }
    .fps-ui-layer .s05-skillbar .h01-x-sg { display: none; }
    .fps-ui-layer .s05-skillbar .h01-x-slb { display: none; }
    .fps-ui-layer .s05-skillbar .h01-x-sk {
      position: absolute;
      left: 50%;
      top: 100%;
      transform: translateX(-50%);
      margin-top: 5px;
      padding: 0 9px 1px;
      background: linear-gradient(90deg, rgba(10, 7, 5, 0) 0%, rgba(10, 7, 5, 0.82) 22%, rgba(10, 7, 5, 0.82) 78%, rgba(10, 7, 5, 0) 100%);
      border: 0;
      font: 600 12px/1.15 Georgia, "Palatino Linotype", "Book Antiqua", "Times New Roman", "Songti SC", serif;
      letter-spacing: 0.08em;
      white-space: nowrap;
      color: var(--h01-text, #ede0c4);
      text-shadow: 0 1px 2px rgba(6, 4, 2, 0.95);
    }
    .fps-ui-layer .s05-skillbar .h01-x-sk::before { content: '['; color: rgba(184, 145, 74, 0.92); }
    .fps-ui-layer .s05-skillbar .h01-x-sk::after { content: ']'; color: rgba(184, 145, 74, 0.92); }
    .fps-ui-layer .s05-skillbar .h01-x-sl[data-st="cooldown"] .s05-skill-ico { opacity: 0.5; }
    .fps-ui-layer .s05-arsenal > .s05-panel-body {
      padding: 9px 12px 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .fps-ui-layer .s05-arsenal-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .fps-ui-layer .s05-arsenal .h01-rn-pod {
      display: flex;
      align-items: center;
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      padding: 0;
      margin: 0;
    }
    .fps-ui-layer .s05-arsenal .h01-rn-right { display: none; }
    .fps-ui-layer .s05-arsenal .h01-rn-ammo { display: none; }
    .fps-ui-layer .s05-arsenal .h01-rn-left {
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .fps-ui-layer .s05-arsenal-tabs {
      border-top: 1px solid rgba(184, 145, 74, 0.3);
      padding-top: 6px;
    }
    .fps-ui-layer .s05-arsenal-tabs .h01-keybar {
      width: 100%;
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      padding: 0;
      justify-content: space-between;
      gap: 0;
    }
    .fps-ui-layer .s05-arsenal-tabs .h01-keybar-btn {
      padding: 2px 8px;
      font-size: 11px;
      letter-spacing: 0.14em;
      color: color-mix(in srgb, var(--h01-text, #ede0c4) 78%, transparent);
    }
    .fps-ui-layer .s05-arsenal-tabs .h01-keybar-btn + .h01-keybar-btn {
      border-left: 1px solid rgba(184, 145, 74, 0.28);
    }
    .fps-ui-layer .s05-arsenal-tabs .h01-keybar-btn[data-s05-active="true"] {
      color: #ffd890;
      background: linear-gradient(180deg, rgba(184, 145, 74, 0.24) 0%, rgba(184, 145, 74, 0.08) 100%);
      box-shadow: inset 0 0 0 1px rgba(226, 193, 121, 0.44);
      border-radius: 2px;
    }
    .fps-ui-layer .s05-arsenal-tabs .h01-keybar-btn[data-s05-active="true"] .h01-keybar-cap {
      background: rgba(40, 181, 125, 0.26);
      border-color: rgba(102, 242, 178, 0.82);
      color: #b8ffe0;
    }
    /* ===== S08 rev1：主页整体 +30% 放大（slot 级 zoom：文字按真实字号栅格化、画布配 dpr×1.3 保持 1:1 不糊） ===== */
    .fps-ui-layer .s05-slot[data-ui-slot="menu"] { zoom: 1.3; }
    .fps-ui-layer .s05-menu-scrim { width: 34%; }
    /* 左上角视觉锚点：标题 → 主导航 → 难度 三组之间拉开纵向呼吸感（消除"挤在一起"） */
    .fps-ui-layer .s05-menu-rail { gap: 0; }
    .fps-ui-layer .s05-menu-rail .s05-menu-title { margin-bottom: 30px; }
    .fps-ui-layer .s05-menu-rail .s05-nav { margin-top: 0; margin-bottom: 46px; gap: 6px; }
    .fps-ui-layer .s05-menu-rail .s05-section-cap { margin-bottom: 16px; }
    .fps-ui-layer .s05-menu-notices { margin-bottom: 12px; }
    /* 右上情报卡：宽度/字号随 zoom +30%，纵向节奏收紧以为下方 3D 武器留出展示净空 */
    .fps-ui-layer .s05-plate { padding: 6px 14px 4px; gap: 2px; }
    .fps-ui-layer .s05-plate-row { padding-bottom: 1px; }
    /* 军械库 / 设置抽屉：同步微调字号与定位（frame 画布锁定 100% 盒尺寸，避免 zoom 下二次放大） */
    .fps-ui-layer .s05-drawer { zoom: 1.15; }
    .fps-ui-layer .s05-drawer .h01-frame-canvas { width: 100% !important; height: 100% !important; }
  `
  document.head.appendChild(style)
  return style
}

/** 把宿主布局样式表移到 head 末尾：与套件样式同特异性时以宿主覆盖为准。 */
function reappendLayoutStyles() {
  const style = document.getElementById(LAYOUT_STYLE_ID)
  if (style && style.parentNode) style.parentNode.appendChild(style)
}

export function createHudController({
  root,
  dpr = 1,
  onStart = () => {},
  onResume = () => {},
  onRestart = () => {},
  onReturnMenu = () => {},
  onAbort = () => {},
  onPause = () => {},
  onWeaponPreview = () => {},
  onWeaponSwitch = () => {},
  onConfigChange = () => {}
}) {
  if (!root) throw new Error('createHudController requires a root DOM element')
  ensureLayoutStyles()

  const handles = []
  const WEAPON_BY_ID = Object.create(null)
  for (const w of WEAPON_SLOTS) WEAPON_BY_ID[w.id] = w
  const SKILL_GATES = ['skill-0', 'skill-1', 'skill-2']
  const mainspringPatch = { remainMs: 0, totalMs: 840000 }
  const chainPatch = { charge: 0, segments: 0, active: false, phase: 0 }
  const skillCode = s => (s.state === 'ready' ? 0 : s.state === 'cooldown' ? 1 : 2) * 100000 + Math.round((s.remainingMs || 0) / 100)

  // 结算归档单「记录鼓谐波迹」展示数据（S05 展示用，S08 接管后由真实采样填充；仅初始化时分配一次）
  const RESULT_SAMPLES = Array.from({ length: 72 }, (_, i) => {
    const t = i / 71
    return Math.max(0, Math.min(1, 0.52 + 0.3 * Math.sin(t * 9.42) * Math.cos(t * 3.14) + 0.07 * Math.sin(t * 41)))
  })

  const dirty = createDirtyGate()
  const noticesLog = []
  // 通知栈载荷对象预分配（帧循环零分配；noticesLog 为稳定数组引用）
  const noticesPayload = { notices: noticesLog, timeMs: 0, reducedMotion: false }
  let noticeSeq = 0
  let nowMs = 0
  let screen = 'loading'
  let menuPanel = null
  let lastSnapshot = null
  let schemeVars = null

  const config = {
    kit: KIT_ID,
    difficulty: 'standard',
    weaponSlot: 'prism',
    tunings: { prism: 'prism_cyan', nailer: 'hairspring_std', blade: 'blade_parry' },
    settings: { ...DEFAULT_SETTINGS },
    keybinds: { dash: 'KeyQ', interact: 'KeyE' }
  }

  const layer = document.createElement('div')
  layer.className = 'fps-ui-layer h01-scope'
  layer.style.cssText = 'position:relative;width:100%;height:100%;pointer-events:none;overflow:hidden;'
  root.appendChild(layer)

  const scale = () => {
    const w = window.innerWidth || 1920
    const h = window.innerHeight || 1080
    return Math.min(1.25, Math.max(0.55, Math.min(w / 1920, h / 1080)))
  }
  layer.style.setProperty('--s', String(scale()))
  // S08 rev1: 主页 slot 以 zoom 1.3 整体放大；画布类微件同步按 1.3× 提高后备缓冲，保证 1:1 像素映射（不糊）
  const MENU_K = 1.3
  const menuDpr = () => Math.min(3, Math.max(1, (dpr || 1) * MENU_K))

  const slot = name => {
    const el = document.createElement('div')
    el.className = 's05-slot'
    el.dataset.uiSlot = name
    layer.appendChild(el)
    return el
  }

  const inner = (parent, { anchor = 'tl', width = null, height = null, left = null, right = null, top = null, bottom = null, extra = '' } = {}) => {
    const el = document.createElement('div')
    el.className = 's05-in'
    const origin = { tl: 'top left', tr: 'top right', bl: 'bottom left', br: 'bottom right', tc: 'top center', bc: 'bottom center' }[anchor] || 'top left'
    el.style.transformOrigin = origin
    // S08 rev1: 允许直接传入 calc(var(--s) * Npx) 字符串，让主页各区块的锚点边距随视口等比缩放
    const cssLen = v => (typeof v === 'string' ? v : v + 'px')
    if (left != null) el.style.left = cssLen(left)
    if (right != null) el.style.right = cssLen(right)
    if (top != null) el.style.top = cssLen(top)
    if (bottom != null) el.style.bottom = cssLen(bottom)
    if (width != null) el.style.width = cssLen(width)
    if (height != null) el.style.height = cssLen(height)
    if (anchor === 'tc' || anchor === 'bc') {
      el.style.left = '50%'
      el.style.marginLeft = -(width / 2) + 'px'
    }
    if (extra) el.style.cssText += extra
    parent.appendChild(el)
    return el
  }

  /* ---------------------------------------------------------------- 顶中：罗盘带 + Boss 血条 + 横幅 */
  const topSlot = slot('top-center')
  const topIn = inner(topSlot, { anchor: 'tc', width: 560, top: 12 })
  topIn.classList.add('s05-top')
  const compassWrap = document.createElement('div')
  compassWrap.className = 's05-center s05-top-compass'
  topIn.appendChild(compassWrap)
  const compass = createBrassCompassTape({ root: compassWrap, headingDeg: 14, width: 372, active: false, dpr })
  const bossWrap = document.createElement('div')
  bossWrap.className = 's05-boss'
  bossWrap.style.cssText = 'margin-top:2px;width:560px;'
  topIn.appendChild(bossWrap)
  const bossBar = createBossHealthBar({
    root: bossWrap,
    name: '发条女皇',
    title: 'CLOCKWORK QUEEN',
    hp: 3200,
    maxHp: 3200,
    totalPhases: 3,
    phase: 1,
    visible: false,
    dpr
  })
  const bannerWrap = document.createElement('div')
  bannerWrap.style.cssText = 'margin-top:8px;display:flex;justify-content:center;'
  topIn.appendChild(bannerWrap)
  const banner = createBannerAlert({ root: bannerWrap, visible: false, dpr })

  /* ---------------------------------------------------------------- 中心：准星 + 受击方向弧（瞄准簇） */
  const aimSlot = slot('reticle')
  // 瞄准簇用 flex 居中（不能用 top:50% + 负 margin，否则 720p 缩放后准星会偏离屏幕中心）
  const aimIn = document.createElement('div')
  aimIn.className = 's05-in s05-aim'
  aimSlot.appendChild(aimIn)
  const reticle = createReticleOverlay({ root: aimIn, size: 140, dpr, mode: 'hip', spread: 0.45, hitState: 'none' })
  const damage = createDamageIndicator({ root: aimIn, size: 480, radiusRatio: 0.42, hits: [], dpr })
  const aimCanvases = aimIn.querySelectorAll('canvas')
  for (const el of aimCanvases) {
    el.dataset.uiSlot = 'reticle'
    el.style.pointerEvents = 'none'
  }
  const damageCanvas = aimCanvases[1] || null
  if (damageCanvas) damageCanvas.style.opacity = '0'
  aimIn.style.pointerEvents = 'none'

  /* ---------------------------------------------------------------- 左上：波次铭牌 + 发条张力表盘 */
  const hudLeftSlot = slot('hud-top-left')
  const hudLeftIn = inner(hudLeftSlot, { anchor: 'tl', width: 330, left: 24, top: 20 })
  hudLeftIn.classList.add('s05-col')
  const taskSlip = createTaskSlip({ root: hudLeftIn, density: 'compact', status: 'recording', hideStep: true, recordId: 'WAVE 06/06', objective: '', durationText: '', dpr })
  const mainspring = createMainspringDial({ root: hudLeftIn, dpr })

  /* ---------------------------------------------------------------- 右上：击杀流 + 暂歇键 */
  const hudRightSlot = slot('hud-top-right')
  const hudRightIn = inner(hudRightSlot, { anchor: 'tr', width: 330, right: 24, top: 20 })
  hudRightIn.classList.add('s05-col')
  const pauseRow = document.createElement('div')
  pauseRow.className = 's05-right s05-hit s05-pause'
  hudRightIn.appendChild(pauseRow)
  const pauseButton = createActionButton({
    root: pauseRow,
    label: '暂歇',
    variant: 'default',
    keyHint: 'Esc',
    pointerHint: '暂停',
    onPress: () => onPause()
  })
  const killWrap = document.createElement('div')
  killWrap.className = 's05-killfeed'
  hudRightIn.appendChild(killWrap)
  const killFeed = createKillFeed({ root: killWrap, entries: [], maxRows: 4, dpr })
  const hudNotices = createNoticeStack({ root: hudRightIn })

  /* ---------------------------------------------------------------- 左下：生命瓶 + 气压表总成 */
  const hudBlSlot = slot('hud-bottom-left')
  const hudBlIn = inner(hudBlSlot, { anchor: 'bl', left: 24, bottom: 22 })
  // 概念图同款体征簇：切角黄铜暗玻璃面板（钨丝灯 + 翡翠生命瓶 + 大号翠绿 HP + 珐琅气压表 + 微标）
  const vitalPanel = createBrassPanel({ root: hudBlIn, width: 356, cut: 11, fill: 'glass', className: 's05-vital', dpr })
  const vitality = createVitalityPressureCluster({ root: vitalPanel.body, hpPct: 100, psi: 142, maxPsi: 200, bulbGlow: 0.78, dpr })
  const hpRead = document.createElement('div')
  hpRead.className = 's05-hp-read'
  const hpCap = document.createElement('span')
  hpCap.className = 's05-hp-cap'
  hpCap.textContent = 'HP'
  const hpNum = document.createElement('strong')
  hpNum.className = 's05-hp-num'
  hpNum.textContent = '100'
  const hpArm = document.createElement('span')
  hpArm.className = 's05-hp-arm'
  hpArm.textContent = 'ARMOR 50'
  hpRead.append(hpCap, hpNum, hpArm)
  vitality.element.appendChild(hpRead)
  const vitalCap = document.createElement('div')
  vitalCap.className = 's05-vital-cap'
  vitalCap.textContent = 'VITALITY // MAINSPRING'
  vitalPanel.body.appendChild(vitalCap)

  /* ---------------------------------------------------------------- 底中：技能栏 + 折光链录波仪 */
  const hudBcSlot = slot('hud-bottom-center')
  const hudBcIn = inner(hudBcSlot, { anchor: 'bc', width: 360, bottom: 12 })
  hudBcIn.classList.add('s05-col', 's05-bc')
  const hotbarWrap = document.createElement('div')
  hotbarWrap.className = 's05-center s05-skillbar'
  hudBcIn.appendChild(hotbarWrap)
  const hotbar = createActionHotbar({
    root: hotbarWrap,
    dpr,
    slots: [
      { id: 'chain', binding: 'Q', icon: 'bolt', label: '折光链', state: 'ready' },
      { id: 'lock', binding: 'E', icon: 'shield', label: '擒纵锁', state: 'ready' },
      { id: 'moment', binding: 'F', icon: 'cog', label: '擒纵时刻', state: 'ready' }
    ],
    onUse: () => {}
  })
  // 概念图同款矢量图标：棱镜折射 / 齿轮锁定 / 沙漏刃（叠加在套件技能槽内；套件继续负责冷却态与无障碍语义）
  const hotbarRoot = hotbar.element || hotbarWrap.firstElementChild
  const SKILL_ICON_KINDS = ['prism', 'gearlock', 'hourglass']
  const skillIcons = []
  const skillFrames = []
  for (const [i, slotEl] of [...hotbarRoot.querySelectorAll('.h01-x-sl')].entries()) {
    skillFrames.push(createSkillSlotFrame({ root: slotEl, size: 58, cut: 9, dpr }))
    skillIcons.push(createSkillIconOverlay({ root: slotEl, kind: SKILL_ICON_KINDS[i] || 'prism', dpr }))
  }
  const spectrograph = createRefractionSpectrograph({ root: hudBcIn, dpr })

  /* ---------------------------------------------------------------- 右下：弹巢 + 辉光管 + CAD 卡 + 武器键位 */
  const hudBrSlot = slot('hud-bottom-right')
  const hudBrIn = inner(hudBrSlot, { anchor: 'br', width: 500, right: 24, bottom: 22 })
  // 概念图同款一体化弹药簇：烟熏半透明黄铜切角底托（CAD 轮廓 → 六发弹巢 → 辉光管主弹药），底沿内嵌武器页签
  const arsenal = createBrassPanel({ root: hudBrIn, width: 500, cut: 11, fill: 'smoke', className: 's05-arsenal', dpr })
  const ammoRow = document.createElement('div')
  ammoRow.className = 's05-arsenal-row'
  arsenal.body.appendChild(ammoRow)
  const cadCard = createWeaponCadCard({ root: ammoRow, weapons: WEAPON_SLOTS, dpr })
  const revolver = createRevolverNixiePod({ root: ammoRow, loaded: 6, capacity: 6, nixieValue: 36, subRatio: 0.72, compact: false, dpr })
  const ammoReadout = createAmberAmmoReadout({ root: ammoRow, dpr })
  const keyRow = document.createElement('div')
  keyRow.className = 's05-arsenal-tabs s05-hit'
  arsenal.body.appendChild(keyRow)
  const weaponKeys = createBrassKeybindStrip({
    root: keyRow,
    ariaLabel: '武器切换键位',
    items: WEAPON_SLOTS.map(w => ({ id: w.id, key: String(w.index + 1), label: w.name })),
    onSelect: item => {
      if (item && item.id) onWeaponSwitch(item.id)
    }
  })

  function syncWeaponTabs(activeId) {
    const buttons = weaponKeys.element.querySelectorAll('.h01-keybar-btn')
    buttons.forEach((btn, i) => {
      btn.dataset.s05Active = WEAPON_SLOTS[i] && WEAPON_SLOTS[i].id === activeId ? 'true' : 'false'
    })
  }
  syncWeaponTabs(config.weaponSlot)

  /* ---------------------------------------------------------------- 主页左轨：标题 / 导航 / 难度 / 部署 */
  const menuSlot = slot('menu')
  // 左 26% 柔和渐隐暗幕（零生硬边框）：让无框悬浮导航在亮金地面与暴雨天空上依然可读
  const menuScrim = document.createElement('div')
  menuScrim.className = 's05-menu-scrim'
  menuSlot.appendChild(menuScrim)
  // 顶中：淡出式黄铜齿轨罗盘（平衡主页构图）
  const menuCompassIn = inner(menuSlot, { anchor: 'tc', width: 460, top: 'calc(var(--s) * 12px)' })
  const menuCompassWrap = document.createElement('div')
  menuCompassWrap.className = 's05-center s05-menu-compass'
  menuCompassIn.appendChild(menuCompassWrap)
  const menuCompass = createBrassCompassTape({ root: menuCompassWrap, headingDeg: 14, width: 460, active: false, dpr: menuDpr() })
  // 右前景 3D 展示枪模：1px 工程引线标注（pointer-events: none，不遮挡枪模主体）
  const calloutIn = inner(menuSlot, {
    anchor: 'tl',
    width: CALLOUT_BOX.width,
    height: CALLOUT_BOX.height,
    left: 'calc(var(--s) * ' + CALLOUT_BOX.left + 'px)',
    top: 'calc(var(--s) * ' + CALLOUT_BOX.top + 'px)'
  })
  const callouts = createWeaponCallouts({ root: calloutIn, weaponId: config.weaponSlot, dpr: menuDpr() })
  const railIn = inner(menuSlot, {
    anchor: 'tl',
    width: 440,
    left: 'calc(var(--s) * 44px)',
    top: 'calc(var(--s) * 40px)',
    // 100% = 主页 slot 高度（zoom 坐标空间）；114px × 1.3 = 148px 设备像素的上下留白，与 720p 严格等比
    extra: 'height:calc(100% - var(--s) * 114px);'
  })
  railIn.classList.add('s05-col', 's05-hit', 's05-menu-rail')
  railIn.style.gap = '0'

  const titleWrap = document.createElement('div')
  titleWrap.className = 's05-menu-title'
  railIn.appendChild(titleWrap)
  const titleMark = createTitleMark({
    root: titleWrap,
    title: 'ESCAPEMENT RAIN',
    protocol: 'HOROLOGY BREACH // TOURBILLON HALL',
    statusText: 'SIGNAL 04.2',
    dpr: menuDpr()
  })
  // 标题主行追加中文名：套件标题工厂只在 update() 时写 textContent，本控制器不再 update 标题，可安全追加
  const titleMain = titleWrap.querySelector('.h01-title-main')
  if (titleMain) {
    const titleCn = document.createElement('span')
    titleCn.className = 's05-title-cn'
    titleCn.textContent = '擒纵之雨'
    titleMain.appendChild(titleCn)
  }

  const navWrap = document.createElement('div')
  navWrap.className = 's05-col s05-nav'
  railIn.appendChild(navWrap)
  const navDeploy = createActionButton({
    root: navWrap,
    label: '部署',
    subLabel: 'DEPLOY',
    indexNum: '01',
    variant: 'default',
    onPress: () => onStart()
  })
  const navArmory = createActionButton({
    root: navWrap,
    label: '军械库',
    subLabel: 'ARMORY',
    indexNum: '02',
    variant: 'default',
    onPress: () => togglePanel('armory')
  })
  const navSettings = createActionButton({
    root: navWrap,
    label: '设置',
    subLabel: 'SETTINGS',
    indexNum: '03',
    variant: 'default',
    onPress: () => togglePanel('settings')
  })

  navDeploy.update({ pressed: true })

  const diffCap = document.createElement('div')
  diffCap.className = 's05-section-cap'
  diffCap.textContent = '校时难度 · DIFFICULTY'
  railIn.appendChild(diffCap)
  const diffWrap = document.createElement('div')
  diffWrap.className = 's05-diff'
  railIn.appendChild(diffWrap)
  const difficulty = createSegmentedTabs({
    root: diffWrap,
    ariaLabel: '校时难度',
    tabs: DIFFICULTY_MODES.map(m => ({ id: m.id, label: m.label })),
    activeId: config.difficulty,
    dpr: menuDpr(),
    onSelect: id => {
      if (config.difficulty === id) return
      config.difficulty = id
      const mode = DIFFICULTY_MODES.find(m => m.id === id)
      difficulty.update({ activeId: id })
      pushNotice('难度已切换 · ' + (mode ? mode.label : id), 'info')
      emitConfig()
    }
  })

  for (const tab of diffWrap.querySelectorAll('.h01-x-tab')) tab.classList.add('s05-ch')

  const spacer = document.createElement('div')
  spacer.style.flex = '1'
  railIn.appendChild(spacer)

  const menuNoticeWrap = document.createElement('div')
  menuNoticeWrap.className = 's05-menu-notices'
  railIn.appendChild(menuNoticeWrap)
  const menuNotices = createNoticeStack({ root: menuNoticeWrap })
  const ctaWrap = document.createElement('div')
  ctaWrap.className = 's05-cta'
  railIn.appendChild(ctaWrap)
  const ctaButton = createActionButton({
    root: ctaWrap,
    label: 'ENGAGE · 上弦部署',
    subLabel: '',
    variant: 'primary',
    chevron: false,
    keyHint: 'Enter',
    pointerHint: '部署',
    onPress: () => onStart()
  })
  ctaButton.element.classList.add('s05-ch')

  /* ---------------------------------------------------------------- 主页右上：地点遥测 + 武器参数 */
  const menuRightIn = inner(menuSlot, { anchor: 'tr', width: 330, right: 'calc(var(--s) * 43px)', top: 'calc(var(--s) * 30px)' })
  menuRightIn.classList.add('s05-col', 's05-hit')
  const plate = document.createElement('div')
  plate.className = 's05-plate'
  menuRightIn.appendChild(plate)
  const plateTitle = document.createElement('div')
  plateTitle.className = 's05-plate-title'
  plateTitle.textContent = 'TEMPLE OF THE VELVET ORRERY'
  plate.appendChild(plateTitle)
  const plateRows = {}
  const addPlateRow = (key, label) => {
    const row = document.createElement('div')
    row.className = 's05-plate-row'
    const span = document.createElement('span')
    span.textContent = label
    const strong = document.createElement('strong')
    row.append(span, strong)
    plate.appendChild(row)
    plateRows[key] = strong
    return strong
  }
  addPlateRow('signal', 'SIGNAL').textContent = '04.2'
  addPlateRow('depth', 'DEPTH').textContent = '71.6 M'
  addPlateRow('rotation', 'ROTATION').textContent = '0.8°/S'
  addPlateRow('weapon', 'ARMAMENT')
  addPlateRow('spec', 'SPEC')
  addPlateRow('rate', 'RATE')
  addPlateRow('range', 'RANGE')

  /* ---------------------------------------------------------------- 主页右下：CAD 武器槽位卡 + 辉光管待命舱 */
  // bottom 126：让武器托盘整体落在右下辉光管待命舱上方（托盘自带深色底，文字零溢出），同时把上沿让给 3D 武器
  const menuBrIn = inner(menuSlot, { anchor: 'br', width: 664, right: 'calc(var(--s) * 34px)', bottom: 'calc(var(--s) * 126px)' })
  menuBrIn.classList.add('s05-col', 's05-hit')
  const cadStrip = createWeaponCadStrip({
    root: menuBrIn,
    weapons: WEAPON_SLOTS,
    selectedId: config.weaponSlot,
    dpr: menuDpr(),
    onSelect: id => {
      if (config.weaponSlot === id) return
      config.weaponSlot = id
      syncMenuWeapon()
      const weapon = WEAPON_SLOTS.find(w => w.id === id)
      pushNotice('武器预选 · ' + (weapon ? weapon.title : id), 'info')
      onWeaponPreview(id)
      emitConfig()
    }
  })

  const menuCornerIn = inner(menuSlot, { anchor: 'br', right: 'calc(var(--s) * 34px)', bottom: 'calc(var(--s) * 18.5px)' })
  menuCornerIn.classList.add('s05-row', 's05-hit')
  const menuKeys = createBrassKeybindStrip({
    root: menuCornerIn,
    ariaLabel: '主页操作键位',
    items: [
      { id: 'engage', key: 'ENTER', label: 'ENGAGE' },
      { id: 'armory', key: 'A', label: 'ARMORY' },
      { id: 'settings', key: 'S', label: 'SETTINGS' }
    ],
    onSelect: item => {
      if (!item) return
      if (item.id === 'engage') onStart()
      else togglePanel(item.id === 'armory' ? 'armory' : 'settings')
    }
  })
  const menuPod = createRevolverNixiePod({ root: menuCornerIn, loaded: 6, capacity: 6, nixieValue: 36, subRatio: 0.72, compact: true, dpr: menuDpr() })

  const taglineIn = inner(menuSlot, { anchor: 'bc', width: 620, bottom: 'calc(var(--s) * 20px)' })
  const tagline = document.createElement('div')
  tagline.className = 's05-tagline'
  tagline.textContent = 'A MACHINE FOR A BRIGHTER TOMORROW'
  taglineIn.appendChild(tagline)

  /* ---------------------------------------------------------------- 军械库 / 设置抽屉 */
  const drawerSlot = slot('drawer')
  // 抽屉自身 zoom 1.15：偏移量预先除以 1.15，保证 1080p 下落在设备像素 (672, 190)，且不与放大后的左轨重叠
  const drawerIn = inner(drawerSlot, { anchor: 'tl', width: 430, left: 'calc(var(--s) * 584px)', top: 'calc(var(--s) * 165px)' })
  drawerIn.classList.add('s05-drawer')
  const drawerFrame = createStyleFrame({
    root: drawerIn,
    title: '军械库 · ARMORY',
    subtitle: '调校预设',
    variant: 'panel',
    interactive: false,
    dpr
  })
  const drawerBody = drawerFrame.body
  drawerBody.classList.add('s05-drawer-body')
  const drawerNote = document.createElement('div')
  drawerNote.className = 's05-drawer-note'
  drawerBody.appendChild(drawerNote)
  const tuningCards = createOptionCards({
    root: drawerBody,
    label: '调校预设',
    variant: 'list',
    columns: 1,
    items: TUNING_PRESETS.prism,
    selectedId: config.tunings.prism,
    dpr,
    onSelect: id => {
      config.tunings[config.weaponSlot] = id
      tuningCards.update({ selectedId: id })
      const preset = (TUNING_PRESETS[config.weaponSlot] || []).find(p => p.id === id)
      pushNotice('调校已应用 · ' + (preset ? preset.label : id), 'success')
      emitConfig()
    }
  })
  const keybindRecorders = DEFAULT_KEYBINDS.map(item =>
    createKeybindRecorder({
      root: drawerBody,
      actionId: item.id,
      label: item.label,
      binding: config.keybinds[item.id],
      onCapture: code => {
        config.keybinds[item.id] = code
        pushNotice('键位已重绑 · ' + item.label + ' → ' + code, 'success')
        emitConfig()
      },
      onClear: () => {
        config.keybinds[item.id] = ''
        emitConfig()
      }
    })
  )
  const settingsPanel = createSettingsPanel({
    root: drawerBody,
    title: '系统设置',
    subtitle: '宿主受控 · S08 继承',
    fields: SETTINGS_FIELDS.map(f => ({ ...f, value: config.settings[f.id] })),
    showActions: true,
    applyLabel: '应用',
    resetLabel: '恢复默认',
    cancelLabel: '关闭',
    dpr,
    onChange: (id, value) => {
      config.settings[id] = value
      emitConfig()
    },
    onToggle: (id, enabled) => {
      config.settings[id] = enabled
      emitConfig()
    },
    onApply: () => {
      pushNotice('设置已应用', 'success')
      togglePanel(null)
    },
    onReset: () => {
      config.settings = { ...DEFAULT_SETTINGS }
      settingsPanel.update({ fields: SETTINGS_FIELDS.map(f => ({ ...f, value: config.settings[f.id] })) })
      emitConfig()
    },
    onCancel: () => togglePanel(null)
  })

  /* ---------------------------------------------------------------- 暂停 / 结算 */
  const pauseSlot = slot('pause')
  const pauseModal = createPauseModal({
    root: pauseSlot,
    visible: false,
    recordId: 'WAVE 06/06',
    elapsedMs: 0,
    durationMs: 840000,
    dpr,
    onResume: () => onResume(),
    onRequestAbort: () => {
      pauseModal.update({ visible: true, confirmAbort: true })
    },
    onCancelAbort: () => {
      pauseModal.update({ visible: true, confirmAbort: false })
    },
    onConfirmAbort: () => onAbort()
  })
  // 套件默认 416px 宽会让「BOILER STANDBY // 蒸汽暂歇」标题与 WAVE 标签折行；
  // 这里只放宽宿主宽度并锁住标题/标签单行，不改套件样式表（边框画布由 ResizeObserver 自动重绘）
  const pauseDialog = pauseModal.element.querySelector('.h01-modal')
  if (pauseDialog) {
    pauseDialog.style.width = '520px'
    pauseDialog.style.maxWidth = '92vw'
    const pauseTitle = pauseDialog.querySelector('.h01-modal-title')
    if (pauseTitle) pauseTitle.style.whiteSpace = 'nowrap'
    const pauseTag = pauseDialog.querySelector('.h01-modal-tag')
    if (pauseTag) pauseTag.style.whiteSpace = 'nowrap'
    // 套件分隔线画布固定 356px 宽，弹层加宽后需居中，否则右侧留白不对称
    const pauseDivider = pauseDialog.querySelector('.h01-modal-divider')
    if (pauseDivider) {
      pauseDivider.style.display = 'block'
      pauseDivider.style.margin = '0 auto'
    }
  }

  const resultSlot = slot('results')
  // 结算单整体（落印横幅 + 归档单）约 380px 高：top:50% + 按 --s 缩放的负 margin，保证 1080p / 720p 都垂直居中
  const resultIn = inner(resultSlot, { anchor: 'tc', width: 560, top: 0 })
  resultIn.style.left = '50%'
  resultIn.style.top = '50%'
  resultIn.style.marginLeft = '-280px'
  resultIn.style.marginTop = 'calc(-190px * var(--s))'
  const resultSlip = createArchiveSlip({
    root: resultIn,
    recordId: 'ESC-0712',
    objective: '击破发条女皇 · 重启陀飞轮',
    modeLabel: '标准校时',
    elapsedMs: 0,
    durationMs: 840000,
    samples: RESULT_SAMPLES,
    outcome: 'completed',
    dpr,
    onRetry: () => onRestart(),
    onReturnMenu: () => onReturnMenu()
  })

  handles.push(
    compass, bossBar, banner, reticle, damage, taskSlip, mainspring, pauseButton, killFeed, hudNotices,
    vitalPanel, vitality, hotbar, spectrograph, arsenal, cadCard, revolver, ammoReadout, weaponKeys, titleMark,
    navDeploy, navArmory, navSettings, difficulty, menuNotices, ctaButton, cadStrip, menuKeys, menuPod,
    menuCompass, callouts, drawerFrame, tuningCards, settingsPanel, pauseModal, resultSlip, ...skillFrames,
    ...skillIcons, ...keybindRecorders
  )

  /* ---------------------------------------------------------------- helpers */
  function emitConfig() {
    onConfigChange({ ...config, tunings: { ...config.tunings }, settings: { ...config.settings }, keybinds: { ...config.keybinds } })
  }

  function pushNotice(text, tone = 'info') {
    noticeSeq += 1
    noticesLog.push({ key: 'n' + noticeSeq, text, tone, createdAt: nowMs, durationMs: 3600 })
    if (noticesLog.length > 5) noticesLog.shift()
    noticesPayload.timeMs = nowMs
    menuNotices.update(noticesPayload, nowMs)
    hudNotices.update(noticesPayload, nowMs)
  }

  function syncMenuWeapon() {
    const weapon = WEAPON_SLOTS.find(w => w.id === config.weaponSlot) || WEAPON_SLOTS[0]
    plateRows.weapon.textContent = weapon.code + ' ' + weapon.name + ' · ' + weapon.cn
    plateRows.spec.textContent = weapon.spec
    plateRows.rate.textContent = weapon.rate
    plateRows.range.textContent = weapon.range
    menuPod.update({
      loaded: weapon.mag || 0,
      capacity: weapon.mag || 6,
      nixieValue: weapon.reserve || 0,
      subRatio: weapon.mag ? weapon.reserve / (weapon.mag + weapon.reserve) : 0.5,
      compact: true,
      dpr: menuDpr()
    })
    callouts.update({ weaponId: weapon.id })
    drawerNote.textContent = '当前槽位 · ' + weapon.code + ' ' + weapon.title
    tuningCards.update({
      items: TUNING_PRESETS[weapon.id] || [],
      selectedId: config.tunings[weapon.id]
    })
  }

  function togglePanel(next) {
    menuPanel = menuPanel === next ? null : next
    const showArmory = menuPanel === 'armory'
    const showSettings = menuPanel === 'settings'
    drawerSlot.style.display = showArmory || showSettings ? '' : 'none'
    drawerFrame.update({
      title: showSettings ? '系统设置 · SETTINGS' : '军械库 · ARMORY',
      subtitle: showSettings ? '宿主受控 · S08 继承' : '调校预设 · 键位重绑',
      dpr
    })
    drawerNote.hidden = showSettings
    tuningCards.element.hidden = showSettings
    keybindRecorders.forEach(r => {
      r.element.hidden = showSettings
    })
    settingsPanel.element.hidden = !showSettings
    navArmory.update({ pressed: showArmory })
    navSettings.update({ pressed: showSettings })
    navDeploy.update({ pressed: !showArmory && !showSettings })
  }

  function showOnly(names) {
    for (const el of layer.querySelectorAll('.s05-slot')) {
      el.style.display = names.includes(el.dataset.uiSlot) ? '' : 'none'
    }
  }

  /* ---------------------------------------------------------------- public: screen state */
  function setScreenState(next) {
    screen = next
    const isMenu = next === 'menu'
    const isPlaying = next === 'playing'
    const isPaused = next === 'paused'
    const isResult = next === 'victory' || next === 'defeat'
    const visible = []
    if (isMenu) visible.push('menu')
    if (isPlaying || isPaused) visible.push('top-center', 'hud-top-left', 'hud-top-right', 'hud-bottom-left', 'hud-bottom-center', 'hud-bottom-right')
    if (isPlaying) visible.push('reticle')
    if (isPaused) visible.push('pause')
    if (isResult) visible.push('results')
    showOnly(visible)
    if (!isMenu && menuPanel) togglePanel(null)
    const snap = lastSnapshot
    pauseModal.update({
      visible: isPaused,
      confirmAbort: false,
      recordId: (snap && snap.wave && snap.wave.label) || 'WAVE 06/06',
      elapsedMs: snap && snap.mainspring ? Math.max(0, snap.mainspring.totalMs - snap.mainspring.remainMs) : 0,
      durationMs: snap && snap.mainspring ? snap.mainspring.totalMs : 840000,
      dpr
    })
    if (isResult) {
      const mode = DIFFICULTY_MODES.find(m => m.id === config.difficulty)
      const runMs = snap && snap.mainspring ? Math.max(0, snap.mainspring.totalMs - snap.mainspring.remainMs) : 0
      const totalMs = snap && snap.mainspring ? snap.mainspring.totalMs : 840000
      resultSlip.update({
        outcome: next === 'victory' ? 'completed' : 'aborted',
        modeLabel: mode ? mode.label : config.difficulty,
        // 胜利 = 满程封存；失败 = 在当前气压位置泄压中止
        elapsedMs: next === 'victory' ? totalMs : runMs,
        durationMs: totalMs,
        samples: RESULT_SAMPLES,
        dpr
      })
    }
    if (isMenu) {
      syncMenuWeapon()
      compass.update({ headingDeg: 14, width: 372, active: false, dpr })
      menuCompass.update({ headingDeg: 14, width: 460, active: false, dpr: menuDpr() })
      navDeploy.update({ pressed: menuPanel === null })
    }
  }

  /* ---------------------------------------------------------------- public: HUD frame update */
  function updateHud(snapshot = {}) {
    lastSnapshot = snapshot
    nowMs = snapshot.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : 0)

    // 通知栈：250ms 粒度门控重算，让过期通知自然消失（套件内部自带 DOM diff，无变更时不重建）
    const noticeBucket = Math.round(nowMs / 250)
    if (dirty.changed('notice-t', noticeBucket)) {
      noticesPayload.timeMs = nowMs
      menuNotices.update(noticesPayload, nowMs)
      hudNotices.update(noticesPayload, nowMs)
    }
    const hp = Math.max(0, Math.round(snapshot.hp ?? 100))
    const maxHp = Math.max(1, Math.round(snapshot.maxHp ?? 100))
    const armor = Math.max(0, Math.round(snapshot.armor ?? 50))
    const maxArmor = Math.max(1, Math.round(snapshot.maxArmor ?? 50))

    // 顶中罗盘（1° 粒度脏值门控）
    const heading = Math.round(((snapshot.headingDeg ?? 14) % 360 + 360) % 360)
    if (dirty.changed('compass', heading)) {
      compass.update({ headingDeg: heading, width: 372, active: false, dpr })
    }

    // Boss 血条（按 100ms 粒度门控弱点暴露窗）
    const boss = snapshot.boss
    if (boss) {
      const bossHp = Math.round(boss.hp)
      const bossMax = Math.round(boss.maxHp)
      const bossGhost = Math.round(boss.ghostHp ?? boss.hp)
      const bossPhase = boss.phase | 0
      const bossVuln = boss.vulnerable ? 1 : 0
      const bossExposed = Math.round((boss.exposedMs || 0) / 100)
      const bossVisible = boss.visible ? 1 : 0
      if (
        dirty.changed('boss-vis', bossVisible) |
        dirty.changed('boss-hp', bossHp) |
        dirty.changed('boss-max', bossMax) |
        dirty.changed('boss-ghost', bossGhost) |
        dirty.changed('boss-phase', bossPhase) |
        dirty.changed('boss-vuln', bossVuln) |
        dirty.changed('boss-exposed', bossExposed)
      ) {
        bossBar.update({
          visible: bossVisible === 1,
          name: boss.name || '发条女皇',
          title: boss.title || 'CLOCKWORK QUEEN',
          hp: bossHp,
          maxHp: bossMax,
          ghostHp: bossGhost,
          phase: bossPhase,
          totalPhases: boss.totalPhases ?? 3,
          phaseThresholds: boss.phaseThresholds,
          exposedMs: boss.exposedMs || 0,
          exposedTotalMs: boss.exposedTotalMs ?? 2000,
          exposedLabel: boss.exposedLabel,
          vulnerable: bossVuln === 1,
          dpr
        })
      }
    }

    // 横幅（事件驱动，version 由宿主递增）
    const bannerState = snapshot.banner
    if (bannerState) {
      const bannerVisible = bannerState.visible ? 1 : 0
      const bannerBucket = Math.round((bannerState.remainingMs || 0) / 250)
      if (
        dirty.changed('banner-vis', bannerVisible) |
        dirty.changed('banner-ms', bannerBucket) |
        dirty.changed('banner-ver', bannerState.version || 0)
      ) {
        banner.update({
          visible: bannerVisible === 1,
          kicker: bannerState.kicker || '',
          headline: bannerState.headline || '',
          subline: bannerState.subline || '',
          tone: bannerState.tone || 'info',
          remainingMs: bannerState.remainingMs || 0,
          dpr
        })
      }
    }

    // 左上：波次铭牌 + 发条张力表盘
    const wave = snapshot.wave
    const mainspringState = snapshot.mainspring
    const remainMs = Math.max(0, mainspringState ? mainspringState.remainMs : 0)
    const totalMs = Math.max(1, mainspringState ? mainspringState.totalMs : 840000)
    const whole = Math.ceil(remainMs / 1000)
    if (wave) {
      if (
        dirty.changed('wave-label', wave.label) |
        dirty.changed('wave-obj', wave.objective) |
        dirty.changed('wave-status', wave.status) |
        dirty.changed('wave-whole', whole)
      ) {
        const mm = String(Math.floor(whole / 60)).padStart(2, '0')
        const ss = String(whole % 60).padStart(2, '0')
        taskSlip.update({
          recordId: wave.label || 'WAVE 01/06',
          objective: wave.objective || '',
          status: wave.status || 'recording',
          density: 'compact',
          hideStep: true,
          durationText: mm + ':' + ss,
          dpr
        })
      }
    }
    mainspringPatch.remainMs = remainMs
    mainspringPatch.totalMs = totalMs
    mainspring.update(mainspringPatch)

    // 右上：击杀流（版本号 + 1s 粒度过期）
    const kills = snapshot.kills
    if (kills) {
      const killBucket = kills.length ? Math.floor(nowMs / 1000) : 0
      if (dirty.changed('kills-ver', snapshot.killsVersion || 0) | dirty.changed('kills-t', killBucket)) {
        killFeed.update({ entries: kills, nowMs, ttlMs: snapshot.killsTtlMs ?? 6000, maxRows: 4, dpr })
      }
    }

    // 左下：生命瓶 + 气压表（PSI = 护甲损耗压力：满甲 142，护甲归零进入 200 过压红区）
    const hpPct = Math.round((hp / maxHp) * 100)
    const psi = Math.min(200, Math.round(142 + (maxArmor - armor) * 1.16))
    if (dirty.changed('vitals-hp', hpPct) | dirty.changed('vitals-psi', psi)) {
      vitality.update({ hpPct, psi, maxPsi: 200, bulbGlow: hpPct <= 30 ? 1 : 0.78, phase: nowMs * 0.002, dpr })
    }
    if (dirty.changed('vitals-hp-num', hp) | dirty.changed('vitals-armor', armor)) {
      hpNum.textContent = String(hp)
      hpArm.textContent = 'ARMOR ' + armor
    }

    // 底中：技能栏 + 折光链录波仪
    const skills = snapshot.skills
    if (skills && skills.length >= 3) {
      const s0 = skills[0]
      const s1 = skills[1]
      const s2 = skills[2]
      if (
        dirty.changed(SKILL_GATES[0], skillCode(s0)) |
        dirty.changed(SKILL_GATES[1], skillCode(s1)) |
        dirty.changed(SKILL_GATES[2], skillCode(s2))
      ) {
        hotbar.update({ slots: skills, dpr })
      }
    }
    const chain = snapshot.chain
    if (chain) {
      chainPatch.charge = chain.charge
      chainPatch.segments = chain.segments
      chainPatch.active = chain.active
      chainPatch.phase = (nowMs / 1000) % 6.283
      spectrograph.update(chainPatch)
    }

    // 右下：一体化弹药簇（CAD 轮廓 → 六发弹巢 → 辉光管主弹药 → 武器页签）。
    // hud_contract.primary_ammo = 六发黄铜弹巢（6/6，套件弹巢硬钳制 6 膛，固定承载主武器「折光」）；
    // 当前武器的精确弹药由自研辉光管读数给出（大号主弹药 + 次号备弹 + 弹仓/容量微标）。
    const weaponId = snapshot.weaponId || 'prism'
    const weapon = WEAPON_BY_ID[weaponId] || WEAPON_SLOTS[0]
    const ammo = Math.max(0, Math.round(snapshot.ammo ?? weapon.mag))
    const reserve = Math.max(0, Math.round(snapshot.reserve ?? weapon.reserve))
    const reloading = snapshot.reloading ? 1 : 0
    const primary = WEAPON_SLOTS[0]
    const primaryAmmo = Math.max(0, Math.min(primary.mag, Math.round(snapshot.primaryAmmo ?? ammo)))
    const primaryReserve = Math.max(0, Math.round(snapshot.primaryReserve ?? reserve))
    const reloadAngleBucket = reloading ? Math.round(nowMs / 60) : -1
    if (
      dirty.changed('ammo-w', weaponId) |
      dirty.changed('ammo-a', ammo) |
      dirty.changed('ammo-r', reserve) |
      dirty.changed('ammo-rl', reloading) |
      dirty.changed('ammo-pa', primaryAmmo) |
      dirty.changed('ammo-pr', primaryReserve) |
      dirty.changed('ammo-ang', reloadAngleBucket)
    ) {
      revolver.update({
        loaded: primaryAmmo,
        capacity: primary.mag,
        nixieValue: primaryReserve,
        subRatio: primaryAmmo / primary.mag,
        angle: reloading ? (nowMs / 400) % 6.283 : 0,
        danger: primaryAmmo === 0,
        compact: false,
        dpr
      })
      cadCard.update({ weaponId })
      const hasMag = weapon.mag > 0
      ammoReadout.update({
        caption: hasMag ? ammo + '/' + weapon.mag : 'MELEE',
        note: hasMag ? (reloading ? 'RELOAD' : '') : weapon.range,
        mainText: hasMag ? String(ammo).padStart(2, '0') : '--',
        reserveText: hasMag ? String(reserve) : weapon.range,
        danger: hasMag && ammo === 0
      })
      syncWeaponTabs(weaponId)
    }

    // 中心：准星 + 受击方向弧
    const hitCode = snapshot.hitCrit ? 2 : snapshot.hitConfirm ? 1 : 0
    const spreadBucket = Math.round((snapshot.spread ?? 0.45) * 100)
    const reloadBucket = reloading ? Math.round(((nowMs / 1900) % 1) * 20) : 0
    if (
      dirty.changed('rt-ads', snapshot.ads ? 1 : 0) |
      dirty.changed('rt-spread', spreadBucket) |
      dirty.changed('rt-hit', hitCode) |
      dirty.changed('rt-reload', reloadBucket) |
      dirty.changed('rt-lock', snapshot.locked ? 1 : 0)
    ) {
      reticle.update({
        mode: snapshot.ads ? 'ads' : 'hip',
        spread: spreadBucket / 100,
        hitState: hitCode === 2 ? 'crit' : hitCode === 1 ? 'hit' : 'none',
        locked: snapshot.locked === true,
        reloadProgress: reloadBucket / 20,
        size: 140,
        dpr
      })
    }
    const hits = snapshot.hits
    if (hits) {
      if (dirty.changed('hits-ver', snapshot.hitsVersion || 0) | dirty.changed('hits-n', hits.length)) {
        damage.update({ hits, size: 480, radiusRatio: 0.42, dpr })
        if (damageCanvas) damageCanvas.style.opacity = hits.length ? '1' : '0'
      }
    }
  }

  /* ---------------------------------------------------------------- public: theme + resize + audit */
  function setScheme(vars) {
    schemeVars = vars && typeof vars === 'object' ? vars : null
    applyColorScheme(layer, schemeVars)
    layer.querySelectorAll('[data-prism-repaint="1"]').forEach(el => {
      if (typeof el._prismRepaint === 'function') el._prismRepaint()
    })
    dirty.reset()
    if (lastSnapshot) updateHud(lastSnapshot)
    syncMenuWeapon()
    return schemeVars
  }

  function resize(nextDpr) {
    if (nextDpr) dpr = nextDpr
    layer.style.setProperty('--s', String(scale()))
    dirty.reset()
    if (lastSnapshot) updateHud(lastSnapshot)
  }

  function getAudit() {
    return {
      kit: KIT_ID,
      colorSystem: COLOR_SYSTEM,
      themeTokens: typeof getThemeTokens === 'function' ? Object.keys(getThemeTokens(layer) || {}) : [],
      reusedFactories: [
        'createTitleMark',
        'createActionButton',
        'createSegmentedTabs',
        'createOptionCards',
        'createSettingsPanel',
        'createKeybindRecorder',
        'createStyleFrame',
        'createBrassCompassTape',
        'createBossHealthBar',
        'createBannerAlert',
        'createReticleOverlay',
        'createDamageIndicator',
        'createTaskSlip',
        'createKillFeed',
        'createNoticeStack',
        'createVitalityPressureCluster',
        'createActionHotbar',
        'createRevolverNixiePod',
        'createBrassKeybindStrip',
        'createPauseModal',
        'createArchiveSlip',
        'createDirtyGate',
        'applyColorScheme',
        'getThemeTokens'
      ],
      customWidgets: [
        'createBrassPanel',
        'createMainspringDial',
        'createRefractionSpectrograph',
        'createWeaponCadStrip',
        'createWeaponCadCard',
        'createAmberAmmoReadout',
        'createSkillIconOverlay',
        'createSkillSlotFrame',
        'createWeaponCallouts'
      ],
      screenState: screen,
      menuPanel,
      schemeVars,
      config: { ...config, tunings: { ...config.tunings }, settings: { ...config.settings }, keybinds: { ...config.keybinds } }
    }
  }

  function dispose() {
    for (const h of handles) h?.dispose?.()
    layer.remove()
  }

  reappendLayoutStyles()
  syncMenuWeapon()
  drawerSlot.style.display = 'none'
  setScreenState('loading')

  return {
    element: layer,
    kitMeta: { kit: KIT_ID, colorSystem: COLOR_SYSTEM },
    getConfig: () => ({ ...config, tunings: { ...config.tunings }, settings: { ...config.settings }, keybinds: { ...config.keybinds } }),
    setScreenState,
    updateHud,
    setScheme,
    resize,
    getAudit,
    /** S08 rev1：主页 3D 武器引线标注的实时锚点（设备像素：上 / 下），由 main.js 逐帧推送。 */
    setMenuCalloutAnchors: (ax, ay, bx, by) => callouts.setAnchors(ax, ay, bx, by),
    dispose
  }
}
