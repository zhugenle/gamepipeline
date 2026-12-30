/**
 * Bespoke 3A FUI Headless Component Primitives (Zero `ui-kits` dependency)
 *
 * S05 从头定制（bespoke）视觉基座 —— 100% 脱离 ui-kits，按 S02 L3 三张概念图自由换肤：
 *   1) concept/ui_main_menu_concept.png
 *   2) concept/ui_gameplay_hud_concept.png
 *   3) concept/ui_components_sheet.png（01–09 九模块全组件规范板）
 *
 * 视觉词典（art_bible.json#ui_style_bible.diegetic_craft_vocabulary）：
 *   - 框体 = 2D 矢量「铆接钢板」：油黑半透底 + 1px 内描边高光 + 四角铆钉 + 45° 切角 + 黄黑警示斜纹带
 *   - 控件 = 冲压钢板按键 / 阀门手轮滑轨 / 闸刀开关 / 检修舱门弹窗 / 钢印封印结算卡
 *   - 字体 = 窄体工业模板字（Bahnschrift/DIN）+ 等宽技术字（Consolas/JetBrains Mono）+ 钢印微缩铭文
 *   - 图标 = 10 枚题材原创矢量图标（内联 SVG，2px 线宽 + 24px 网格 + 琥珀主色）
 *
 * 工程红线：
 *   - 零裸露原生 <select> / <input type="checkbox|radio|range">
 *   - 零 Unicode 占位图标（全部内联 SVG / Canvas 2D）
 *   - 全部颜色走 :root --ui-* token；布局走 --u（1920×1080 设计像素单位，等比缩放）
 *   - 内置 createDirtyGate() 轻量脏检查
 */

export const DEFAULT_BESPOKE_TOKENS = Object.freeze({
  // 60-30-10 色板（art_bible.ui_style_bible.palette_tokens 逐字对齐）
  '--ui-oil-black': '#0a0e10',
  '--ui-steel-dark': '#16242a',
  '--ui-steel-mid': '#2f4a52',
  '--ui-steel-edge': '#8c8f8a',
  '--ui-sodium-amber': '#ffb347',
  '--ui-sodium-deep': '#d99a3a',
  '--ui-rust': '#b0712c',
  '--ui-laser-cyan': '#7ff3ff',
  '--ui-alarm-red': '#ff3b2f',
  '--ui-text-primary': '#f2ead8',
  '--ui-text-muted': '#9aa7a6',
  // 语义别名
  '--ui-bg': 'rgba(10, 14, 16, 0.78)',
  '--ui-glass': 'rgba(10, 14, 16, 0.62)',
  '--ui-surface': 'rgba(16, 24, 28, 0.86)',
  '--ui-surface-hover': 'rgba(28, 42, 48, 0.94)',
  '--ui-frame-grad': 'linear-gradient(180deg, rgba(255, 179, 71, 0.95) 0%, rgba(217, 154, 58, 0.92) 55%, rgba(176, 113, 44, 0.92) 100%)',
  '--ui-ink': '#f2ead8',
  '--ui-ink-muted': '#9aa7a6',
  '--ui-accent': '#ffb347',
  '--ui-accent-ink': '#0a0e10',
  '--ui-accent-2': '#7ff3ff',
  '--ui-danger': '#ff3b2f',
  '--ui-ok': '#38d996',
  '--ui-border': 'rgba(140, 143, 138, 0.34)',
  '--ui-border-strong': 'rgba(255, 179, 71, 0.78)',
  '--ui-ornament-glow': '0 0 18px rgba(255, 179, 71, 0.22)',
  '--ui-chamfer': '10px',
  '--ui-font-display': "'Bahnschrift', 'DIN Condensed', 'Arial Narrow', 'Segoe UI', system-ui, sans-serif",
  '--ui-font-mono': "'Consolas', 'JetBrains Mono', 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  // 设计像素单位：1920×1080 下 1u = 1px；720p / 其它画幅等比缩放（保持与概念图 1:1 比例）
  '--u': 'min(100vw / 1920, 100vh / 1080)'
})

const BASE_STYLE_ID = 'fps-bespoke-base-theme'

/** 幂等注入一段样式（按 id 去重），供 custom_widgets.js / hud_controller.js 追加模块样式 */
export function injectCss(id, css) {
  if (typeof document === 'undefined' || !css) return null
  let style = document.getElementById(id)
  if (!style) {
    style = document.createElement('style')
    style.id = id
    document.head.appendChild(style)
  }
  style.textContent = css
  return style
}

/** UI 资产 URL 解析：workspace 用 `..`，dist 用 `.`（window.__FPS_ASSET_BASE__） */
export function resolveUiAssetUrl(relPath) {
  const clean = String(relPath || '').replace(/^\.?\//, '').replace(/^(\.\.\/)+/, '')
  const base = (typeof window !== 'undefined' && window.__FPS_ASSET_BASE__) || '..'
  return `${String(base).replace(/\/+$/, '')}/${clean}`
}

/** 轻量脏检查：值未变则不触碰 DOM / Canvas（保障 1080p P95 帧率） */
export function createDirtyGate() {
  const prev = new Map()
  return {
    changed(key, val) {
      if (prev.get(key) === val) return false
      prev.set(key, val)
      return true
    },
    peek(key) {
      return prev.get(key)
    },
    reset() {
      prev.clear()
    }
  }
}

/**
 * 可选主题挂饰钩子：向卡片 / 按钮 / 弹窗注入题材专属铆钉、角标、法兰等内联 SVG
 */
export function attachThemeOrnament(el, ornamentSvg = '') {
  if (!el || !ornamentSvg) return null
  const wrap = document.createElement('span')
  wrap.className = 'fps-theme-ornament'
  wrap.setAttribute('aria-hidden', 'true')
  wrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:visible;'
  wrap.innerHTML = ornamentSvg
  if (getComputedStyle?.(el)?.position === 'static') el.style.position = 'relative'
  el.appendChild(wrap)
  return wrap
}

// ---------------------------------------------------------------------------
// 题材原创矢量图标（2px 线宽 + 24px 网格 + currentColor）
// ---------------------------------------------------------------------------
const BLADES = [0, 45, 90, 135, 180, 225, 270, 315]
  .map(a => `<path transform="rotate(${a} 12 12)" d="M12 9.3C10.5 7.5 10.7 5.4 12 3.4C13.3 5.4 13.5 7.5 12 9.3Z"/>`)
  .join('')

export const SVG_ICON_PATHS = Object.freeze({
  // ① 涡轮转子（八叶）
  turbineRotor:
    `<circle cx="12" cy="12" r="9.4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><g fill="currentColor">${BLADES}</g>`,
  // ② 压力阀手轮
  valveWheel:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3v5.9M12 15.1V21M3 12h5.9M15.1 12H21" stroke="currentColor" stroke-width="2"/>',
  // ③ 焊枪喷嘴
  weldTorch:
    '<path d="M4.6 19.4 9.3 14.7l2.4 2.4-4.7 4.7z" fill="currentColor"/><path d="M9.3 14.7 13.5 10.5l2.4 2.4-4.2 4.2z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M14.7 11.3 17.6 8.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M18.8 7.2 21 5M19.6 10.6H22M16.6 5.6V3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // ④ 防爆盾
  blastShield:
    '<path d="M12 2.6 4.6 5.9v5.7c0 4.7 3.2 8.7 7.4 9.8 4.2-1.1 7.4-5.1 7.4-9.8V5.9z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.3 11.4 12 8.7l3.7 2.7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8.7v6.4" stroke="currentColor" stroke-width="2"/>',
  // ⑤ 机械犬爪
  houndPaw:
    '<g fill="currentColor"><ellipse cx="7.1" cy="9.6" rx="1.9" ry="2.4"/><ellipse cx="10.6" cy="6.6" rx="1.9" ry="2.5"/><ellipse cx="14.4" cy="6.9" rx="1.9" ry="2.4"/><ellipse cx="17.3" cy="10.1" rx="1.8" ry="2.3"/><path d="M12 11.7c-3.2 0-5.6 2.6-5.6 5.2 0 1.9 1.5 3.1 3.3 3.1 1 0 1.6-.4 2.3-.4s1.3.4 2.3.4c1.8 0 3.3-1.2 3.3-3.1 0-2.6-2.4-5.2-5.6-5.2z"/></g>',
  // ⑥ 吊车吊钩
  craneHook:
    '<path d="M12 2.2v4.2" stroke="currentColor" stroke-width="2"/><rect x="9.5" y="6.2" width="5" height="3.4" rx="0.8" fill="currentColor"/><path d="M12 9.6v2.1c0 1.7-3.5 1.9-3.5 4.9a3.5 3.5 0 0 0 7 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  // ⑦ 蒸汽泄压
  steamVent:
    '<path d="M12 8.6V5.2M5 8.6h14M7 8.6v2.7h10V8.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.6 13.8c-1.2 1.4 1.2 2.4 0 3.8M12 13.8c-1.2 1.4 1.2 2.4 0 3.8M15.4 13.8c-1.2 1.4 1.2 2.4 0 3.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  // ⑧ 冷却液滴
  coolantDrop:
    '<path d="M12 2.8S5.8 10.2 5.8 14.6a6.2 6.2 0 0 0 12.4 0C18.2 10.2 12 2.8 12 2.8z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.4 15.2a2.6 2.6 0 0 0 2.6 2.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // ⑨ 铆钉
  rivet: '<circle cx="12" cy="12" r="7.4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
  // ⑩ 压力表
  pressureGauge:
    '<circle cx="12" cy="12.6" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 12.6 16.3 8.3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12.6" r="1.5" fill="currentColor"/><path d="M5.6 9.4 7 10.8M18.4 9.4 17 10.8M12 4.6v2" stroke="currentColor" stroke-width="1.6"/>',
  // —— 通用界面字形（同样为矢量，非 Unicode）——
  play: '<polygon points="6,4 20,12 6,20" fill="currentColor"/>',
  chevronRight: '<polyline points="9,5 16,12 9,19" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  chevronLeft: '<polyline points="15,5 8,12 15,19" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  chevronDouble: '<polyline points="6,5 13,12 6,19" fill="none" stroke="currentColor" stroke-width="2.4"/><polyline points="13,5 20,12 13,19" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  close: '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13" stroke="currentColor" stroke-width="2"/>',
  check: '<polyline points="4.5,12.5 9.5,17.5 19.5,6.5" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  lock:
    '<rect x="5" y="10.5" width="14" height="9.5" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7" fill="none" stroke="currentColor" stroke-width="2"/>',
  warning:
    '<polygon points="12,3 22,20 2,20" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 9v5.2M12 16.8v1.4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  settings:
    '<circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.6v2.6M12 18.8v2.6M2.6 12h2.6M18.8 12h2.6M5.4 5.4l1.8 1.8M16.8 16.8l1.8 1.8M18.6 5.4l-1.8 1.8M7.2 16.8l-1.8 1.8" stroke="currentColor" stroke-width="2" stroke-linecap="square"/>',
  ammo: '<path d="M7 20V8l2-4 2 4v12H7zm6 0V8l2-4 2 4v12h-4z" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  crosshair:
    '<circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="1.8"/>',
  shield:
    '<path d="M12 2.6 4.6 5.9v5.7c0 4.7 3.2 8.7 7.4 9.8 4.2-1.1 7.4-5.1 7.4-9.8V5.9z" fill="none" stroke="currentColor" stroke-width="2"/>',
  skill: '<polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.4"/>',
  minus: '<path d="M5 12h14" stroke="currentColor" stroke-width="2.4"/>',
  keyboard:
    '<rect x="2.5" y="6" width="19" height="12" rx="1.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 9.6h1.6M9.6 9.6h1.6M13.2 9.6h1.6M16.8 9.6h1.2M6 12.6h1.6M9.6 12.6h1.6M13.2 12.6h1.6M16.8 12.6h1.2M7.4 15.4h9.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  mouse:
    '<rect x="7" y="2.8" width="10" height="18.4" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.4v4.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  gamepad:
    '<path d="M6.2 8.2h11.6a3.6 3.6 0 0 1 3.5 4.4l-.9 4.2a2.6 2.6 0 0 1-4.4 1.2l-1.5-1.9H9.5L8 18a2.6 2.6 0 0 1-4.4-1.2l-.9-4.2a3.6 3.6 0 0 1 3.5-4.4z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7.4 11.4v3.2M5.8 13h3.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16" cy="12.2" r="1" fill="currentColor"/><circle cx="18" cy="14" r="1" fill="currentColor"/>',
  // 主武器侧视剪影（HUD 右下角武器铭牌用，120×48 网格）
  weaponSilhouette:
    '<g fill="currentColor"><rect x="4" y="18" width="15" height="8"/><rect x="17" y="13" width="46" height="13"/><rect x="24" y="9" width="38" height="5"/><rect x="30" y="4.5" width="18" height="5"/><rect x="62" y="15" width="32" height="10"/><rect x="93" y="17" width="12" height="6"/><polygon points="40,26 49,26 45,39 36,39"/><rect x="55" y="26" width="9" height="11"/><rect x="70" y="25" width="16" height="4"/></g>'
})

export function createSvgIcon(name = 'skill', size = 16, { viewBox = '0 0 24 24' } = {}) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.style.display = 'inline-block'
  svg.style.flexShrink = '0'
  svg.innerHTML = SVG_ICON_PATHS[name] || SVG_ICON_PATHS.skill
  return svg
}

// ---------------------------------------------------------------------------
// 基础主题（token + 组件皮肤）
// ---------------------------------------------------------------------------
export function installBespokeBaseTheme(customTokens = {}, customCss = '') {
  if (typeof document === 'undefined') return null
  const merged = { ...DEFAULT_BESPOKE_TOKENS, ...customTokens }
  const tokenLines = Object.entries(merged)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n')

  return injectCss(
    BASE_STYLE_ID,
    `
:root {
${tokenLines}
}
.fps-bespoke-layer {
  position: relative;
  width: 100%;
  height: 100%;
  pointer-events: none;
  color: var(--ui-ink);
  font-family: var(--ui-font-display);
  font-stretch: 92%;
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}
.fps-bespoke-layer *, .fps-bespoke-layer *::before, .fps-bespoke-layer *::after {
  box-sizing: border-box;
}
.fps-bespoke-layer button {
  font-family: inherit;
}

/* —— 铆接钢板框体（frame_metallurgy）—— */
.fps-plate {
  position: relative;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0) 34%),
    var(--ui-bg);
  border: 1px solid var(--ui-border);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.05), 0 calc(var(--u) * 8) calc(var(--u) * 22) rgba(0, 0, 0, 0.42);
}
.fps-plate::before,
.fps-plate::after {
  content: '';
  position: absolute;
  width: calc(var(--u) * 5);
  height: calc(var(--u) * 5);
  border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, rgba(255, 255, 255, 0.55), rgba(140, 143, 138, 0.35) 55%, rgba(10, 14, 16, 0.9) 100%);
  pointer-events: none;
}
.fps-plate::before { top: calc(var(--u) * 5); left: calc(var(--u) * 5); }
.fps-plate::after { top: calc(var(--u) * 5); right: calc(var(--u) * 5); }

/* 黄黑警示斜纹带 */
.fps-hazard {
  background-image: repeating-linear-gradient(
    -45deg,
    var(--ui-sodium-amber) 0,
    var(--ui-sodium-amber) calc(var(--u) * 6),
    rgba(10, 14, 16, 0.92) calc(var(--u) * 6),
    rgba(10, 14, 16, 0.92) calc(var(--u) * 12)
  );
}

/* 钢印微缩铭文 */
.fps-stamp {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--ui-ink-muted);
}

/* —— 冲压钢板按键（按钮五态）—— */
.fps-btn {
  appearance: none;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: calc(var(--u) * 10);
  padding: calc(var(--u) * 12) calc(var(--u) * 24);
  min-height: calc(var(--u) * 44);
  background: var(--ui-surface);
  color: var(--ui-ink);
  border: 1px solid var(--ui-border);
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 15);
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
  pointer-events: auto;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  transition: background 140ms ease, border-color 140ms ease, transform 90ms ease, filter 140ms ease, box-shadow 140ms ease;
}
.fps-btn:hover:not(:disabled) {
  background: var(--ui-surface-hover);
  border-color: var(--ui-border-strong);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), var(--ui-ornament-glow);
}
.fps-btn:active:not(:disabled) {
  transform: translateY(1px);
  box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.55);
}
.fps-btn:focus-visible {
  outline: 2px solid var(--ui-accent-2);
  outline-offset: 2px;
}
.fps-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
  background-image: repeating-linear-gradient(-45deg, rgba(255,255,255,0.05) 0 6px, rgba(255,255,255,0) 6px 12px);
}
.fps-btn[data-variant="primary"] {
  min-width: calc(var(--u) * 240);
  min-height: calc(var(--u) * 54);
  background: var(--ui-frame-grad);
  color: var(--ui-accent-ink);
  border-color: rgba(255, 226, 170, 0.9);
  font-size: calc(var(--u) * 17);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 calc(var(--u) * 6) calc(var(--u) * 20) rgba(255, 179, 71, 0.22);
}
.fps-btn[data-variant="primary"]:hover:not(:disabled) {
  filter: brightness(1.07);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 calc(var(--u) * 8) calc(var(--u) * 26) rgba(255, 179, 71, 0.34);
}
.fps-btn[data-variant="danger"] {
  border-color: var(--ui-danger);
  color: var(--ui-danger);
}
.fps-btn[data-variant="danger"]:hover:not(:disabled) {
  background: rgba(255, 59, 47, 0.16);
}
.fps-btn-sub {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 10);
  opacity: 0.78;
  letter-spacing: 0.18em;
}

/* —— 分段选项卡 / 芯片 —— */
.fps-seg-group {
  display: inline-flex;
  flex-wrap: wrap;
  gap: calc(var(--u) * 8);
  pointer-events: auto;
}
.fps-seg-item {
  appearance: none;
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: calc(var(--u) * 2);
  padding: calc(var(--u) * 9) calc(var(--u) * 14);
  background: var(--ui-glass);
  color: var(--ui-ink-muted);
  border: 1px solid var(--ui-border);
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 13);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease, box-shadow 140ms ease;
}
.fps-seg-item:hover {
  border-color: var(--ui-border-strong);
  color: var(--ui-ink);
}
.fps-seg-item[aria-pressed="true"] {
  background: var(--ui-frame-grad);
  border-color: rgba(255, 226, 170, 0.9);
  color: var(--ui-accent-ink);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4);
}
.fps-seg-item:focus-visible {
  outline: 2px solid var(--ui-accent-2);
  outline-offset: 2px;
}

/* —— 设置行 / 阀门手轮滑轨 / 闸刀开关 / 步进器 —— */
.fps-control-row {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: calc(var(--u) * 10);
  padding: calc(var(--u) * 12) 0;
  border-bottom: 1px solid rgba(140, 143, 138, 0.18);
  pointer-events: auto;
}
.fps-control-label {
  font-size: calc(var(--u) * 13);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ui-ink);
}
.fps-control-val {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 13);
  color: var(--ui-accent);
  font-variant-numeric: tabular-nums;
}
.fps-slider-track {
  grid-column: 1 / -1;
  position: relative;
  height: calc(var(--u) * 26);
  display: flex;
  align-items: center;
  cursor: pointer;
  outline: none;
  touch-action: none;
}
.fps-slider-rail {
  width: 100%;
  height: calc(var(--u) * 8);
  background: rgba(10, 14, 16, 0.9);
  border: 1px solid var(--ui-border);
  position: relative;
}
.fps-slider-rail::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(var(--u) * -9);
  height: calc(var(--u) * 4);
  background-image: repeating-linear-gradient(90deg, rgba(140, 143, 138, 0.5) 0 1px, rgba(140, 143, 138, 0) 1px calc(var(--u) * 16));
}
.fps-slider-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--ui-sodium-deep), var(--ui-sodium-amber));
  width: 50%;
}
.fps-slider-fill[data-tone="cyan"] {
  background: linear-gradient(90deg, #2f8f9c, var(--ui-laser-cyan));
}
.fps-slider-thumb {
  position: absolute;
  top: 50%;
  width: calc(var(--u) * 18);
  height: calc(var(--u) * 18);
  transform: translate(-50%, -50%) rotate(45deg);
  background: linear-gradient(135deg, #fff6e2, var(--ui-sodium-amber));
  border: 1px solid rgba(10, 14, 16, 0.9);
  box-shadow: 0 0 0 2px rgba(255, 179, 71, 0.35);
}
.fps-slider-thumb[data-tone="cyan"] {
  background: linear-gradient(135deg, #e9fdff, var(--ui-laser-cyan));
  box-shadow: 0 0 0 2px rgba(127, 243, 255, 0.35);
}
.fps-slider-track:focus-visible .fps-slider-rail {
  border-color: var(--ui-accent-2);
}
.fps-toggle-btn {
  appearance: none;
  position: relative;
  width: calc(var(--u) * 74);
  height: calc(var(--u) * 26);
  background: rgba(10, 14, 16, 0.9);
  border: 1px solid var(--ui-border);
  cursor: pointer;
  padding: 0;
  transition: background 140ms ease, border-color 140ms ease;
}
.fps-toggle-btn::before {
  content: '';
  position: absolute;
  left: calc(var(--u) * 8);
  right: calc(var(--u) * 8);
  top: 50%;
  height: calc(var(--u) * 2);
  transform: translateY(-50%);
  background: rgba(140, 143, 138, 0.35);
}
.fps-toggle-btn[aria-checked="true"] {
  background: linear-gradient(90deg, rgba(176, 113, 44, 0.5), rgba(255, 179, 71, 0.32));
  border-color: var(--ui-border-strong);
}
.fps-toggle-knob {
  position: absolute;
  top: calc(var(--u) * 2);
  left: calc(var(--u) * 3);
  width: calc(var(--u) * 20);
  height: calc(var(--u) * 20);
  background: linear-gradient(180deg, #d8dcda, #8c8f8a);
  border: 1px solid rgba(10, 14, 16, 0.9);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6);
  transition: transform 150ms ease, background 150ms ease;
}
.fps-toggle-btn[aria-checked="true"] .fps-toggle-knob {
  transform: translateX(calc(var(--u) * 46));
  background: linear-gradient(180deg, #bff6ff, var(--ui-laser-cyan));
}
.fps-toggle-btn:focus-visible {
  outline: 2px solid var(--ui-accent-2);
  outline-offset: 2px;
}
.fps-stepper {
  display: inline-flex;
  align-items: center;
  gap: calc(var(--u) * 6);
  border: 1px solid var(--ui-border);
  background: rgba(10, 14, 16, 0.9);
  padding: calc(var(--u) * 3);
}
.fps-stepper-btn {
  appearance: none;
  width: calc(var(--u) * 30);
  height: calc(var(--u) * 30);
  display: grid;
  place-items: center;
  background: linear-gradient(180deg, rgba(47, 74, 82, 0.9), rgba(22, 36, 42, 0.95));
  color: var(--ui-ink);
  border: 1px solid var(--ui-border);
  cursor: pointer;
}
.fps-stepper-btn:hover {
  color: var(--ui-accent);
  border-color: var(--ui-border-strong);
}
.fps-stepper-btn:focus-visible {
  outline: 2px solid var(--ui-accent-2);
  outline-offset: 1px;
}
.fps-stepper-text {
  min-width: calc(var(--u) * 118);
  text-align: center;
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 13);
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

/* —— 键位提示（02 key prompts）—— */
.fps-keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: calc(var(--u) * 34);
  height: calc(var(--u) * 34);
  padding: 0 calc(var(--u) * 9);
  background: linear-gradient(180deg, #2b3d44, #131d21);
  border: 1px solid rgba(140, 143, 138, 0.55);
  border-bottom-width: calc(var(--u) * 3);
  color: var(--ui-ink);
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 14);
  font-weight: 700;
  letter-spacing: 0.08em;
}
.fps-keycap[data-wide="true"] {
  min-width: calc(var(--u) * 88);
}

/* —— 检修舱门弹窗（06 modal）—— */
.fps-modal-backdrop {
  position: absolute;
  inset: 0;
  display: none;
  place-items: center;
  background: radial-gradient(ellipse 70% 70% at 50% 50%, rgba(10, 14, 16, 0.62), rgba(5, 7, 9, 0.86));
  pointer-events: auto;
  z-index: 40;
}
.fps-modal-backdrop[data-open="true"] {
  display: grid;
}
.fps-modal-card {
  position: relative;
  width: min(calc(var(--u) * 640), 92vw);
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0) 30%),
    rgba(12, 18, 21, 0.94);
  border: 1px solid rgba(140, 143, 138, 0.45);
  border-top: calc(var(--u) * 3) solid var(--ui-sodium-amber);
  padding: calc(var(--u) * 26) calc(var(--u) * 30) calc(var(--u) * 24);
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 18);
  box-shadow: 0 calc(var(--u) * 24) calc(var(--u) * 60) rgba(0, 0, 0, 0.6);
  clip-path: polygon(0 0, calc(100% - var(--ui-chamfer) * 1.6) 0, 100% calc(var(--ui-chamfer) * 1.6), 100% 100%, 0 100%);
}
.fps-modal-card::before,
.fps-modal-card::after {
  content: '';
  position: absolute;
  top: calc(var(--u) * 16);
  bottom: calc(var(--u) * 16);
  width: calc(var(--u) * 5);
  background: repeating-linear-gradient(180deg, rgba(140, 143, 138, 0.75) 0 calc(var(--u) * 8), rgba(10, 14, 16, 0.9) calc(var(--u) * 8) calc(var(--u) * 13));
  pointer-events: none;
}
.fps-modal-card::before { left: calc(var(--u) * -2); }
.fps-modal-card::after { right: calc(var(--u) * -2); }
.fps-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: calc(var(--u) * 12);
  border-bottom: 1px solid rgba(140, 143, 138, 0.28);
  padding-bottom: calc(var(--u) * 14);
}
.fps-modal-title {
  margin: 0;
  font-size: calc(var(--u) * 26);
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}
.fps-modal-sub {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  color: var(--ui-ink-muted);
  letter-spacing: 0.2em;
  text-transform: uppercase;
  margin-top: calc(var(--u) * 4);
}
.fps-modal-body {
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 4);
}
.fps-modal-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: calc(var(--u) * 10);
  padding-top: calc(var(--u) * 6);
}

/* —— Toast / 警报条（03 toasts）—— */
.fps-toast-stack {
  position: absolute;
  top: calc(var(--u) * 128);
  right: calc(var(--u) * 52);
  width: calc(var(--u) * 372);
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 8);
  pointer-events: none;
  z-index: 30;
}
.fps-toast {
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: calc(var(--u) * 10);
  padding: calc(var(--u) * 9) calc(var(--u) * 14);
  background: linear-gradient(90deg, rgba(20, 60, 78, 0.92), rgba(12, 30, 38, 0.92));
  border: 1px solid rgba(127, 243, 255, 0.5);
  border-left: calc(var(--u) * 4) solid var(--ui-laser-cyan);
  color: var(--ui-ink);
  font-size: calc(var(--u) * 13);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
}
.fps-toast[data-tone="warning"] {
  background: linear-gradient(90deg, rgba(58, 44, 18, 0.94), rgba(28, 22, 12, 0.94));
  border-color: rgba(255, 179, 71, 0.6);
  border-left-color: var(--ui-sodium-amber);
  color: var(--ui-sodium-amber);
}
.fps-toast[data-tone="danger"] {
  background: linear-gradient(90deg, rgba(96, 20, 14, 0.95), rgba(40, 12, 10, 0.95));
  border-color: rgba(255, 59, 47, 0.7);
  border-left-color: var(--ui-alarm-red);
  color: #ffd9d4;
}
.fps-toast-close {
  appearance: none;
  width: calc(var(--u) * 20);
  height: calc(var(--u) * 20);
  display: grid;
  place-items: center;
  background: transparent;
  border: none;
  color: currentColor;
  opacity: 0.7;
  cursor: pointer;
  pointer-events: auto;
  padding: 0;
}
.fps-toast-close:hover { opacity: 1; }

/* —— 结算钢印档案卡（06 debrief）—— */
.fps-result-rank {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: calc(var(--u) * 96);
  height: calc(var(--u) * 96);
  color: var(--ui-ink);
}
.fps-result-rank svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.fps-result-rank span {
  position: relative;
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 46);
  font-weight: 800;
  letter-spacing: 0.04em;
}
.fps-result-stats {
  display: grid;
  grid-template-columns: 1fr;
  gap: calc(var(--u) * 10);
}
.fps-result-stat {
  display: grid;
  grid-template-columns: calc(var(--u) * 120) 1fr auto;
  align-items: center;
  gap: calc(var(--u) * 14);
  padding: calc(var(--u) * 6) 0;
}
.fps-result-stat small {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  color: var(--ui-ink-muted);
  letter-spacing: 0.18em;
  text-transform: uppercase;
}
.fps-result-stat strong {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 16);
  font-variant-numeric: tabular-nums;
  color: var(--ui-ink);
}
.fps-result-bar {
  height: calc(var(--u) * 8);
  background: rgba(10, 14, 16, 0.9);
  border: 1px solid rgba(140, 143, 138, 0.3);
  overflow: hidden;
}
.fps-result-bar i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--ui-steel-mid), var(--ui-laser-cyan));
}
${customCss}
`
  )
}

// ---------------------------------------------------------------------------
// 组件工厂（逻辑与无障碍保持模板契约，仅换肤）
// ---------------------------------------------------------------------------
export function createActionButton({
  root = null,
  label = 'ACTION',
  subLabel = '',
  icon = '',
  iconSize = 18,
  variant = 'secondary',
  action = '',
  disabled = false,
  className = '',
  onClick = () => {}
} = {}) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = ['fps-btn', className].filter(Boolean).join(' ')
  btn.dataset.variant = variant
  if (action) btn.dataset.action = action
  btn.disabled = Boolean(disabled)

  const iconHost = icon ? createSvgIcon(icon, iconSize) : null
  const textWrap = document.createElement('span')
  textWrap.style.cssText = 'display:inline-flex;flex-direction:column;align-items:flex-start;line-height:1.1;'
  const labelNode = document.createElement('span')
  labelNode.textContent = label
  textWrap.appendChild(labelNode)
  let subNode = null
  if (subLabel) {
    subNode = document.createElement('span')
    subNode.className = 'fps-btn-sub'
    subNode.textContent = subLabel
    textWrap.appendChild(subNode)
  }
  if (iconHost) btn.appendChild(iconHost)
  btn.appendChild(textWrap)

  const handleClick = () => {
    if (!btn.disabled) onClick()
  }
  btn.addEventListener('click', handleClick)
  if (root) root.appendChild(btn)

  return {
    el: btn,
    setDisabled(next) {
      btn.disabled = Boolean(next)
    },
    setLabel(nextLabel, nextSub) {
      labelNode.textContent = nextLabel
      if (subNode && nextSub !== undefined) subNode.textContent = nextSub
    },
    dispose() {
      btn.removeEventListener('click', handleClick)
      btn.remove()
    }
  }
}

export function createSegmentedControl({
  root = null,
  ariaLabel = 'Selector',
  options = [],
  value = null,
  itemClass = '',
  dataAttr = 'option',
  onChange = () => {}
} = {}) {
  const wrap = document.createElement('div')
  wrap.className = 'fps-seg-group'
  wrap.setAttribute('role', 'group')
  wrap.setAttribute('aria-label', ariaLabel)

  let activeVal = value ?? options[0]?.value ?? null
  const buttons = []

  const sync = () => {
    for (const { btn, opt } of buttons) {
      const pressed = String(opt.value) === String(activeVal)
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false')
      btn.classList.toggle('is-active', pressed)
    }
  }

  for (let i = 0; i < options.length; i++) {
    const opt = options[i]
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = ['fps-seg-item', itemClass].filter(Boolean).join(' ')
    btn.setAttribute(`data-${dataAttr}`, String(opt.value))
    if (opt.subLabel) {
      const main = document.createElement('span')
      main.textContent = opt.label
      const sub = document.createElement('small')
      sub.className = 'fps-btn-sub'
      sub.textContent = opt.subLabel
      btn.append(main, sub)
    } else {
      btn.textContent = opt.label
    }
    const handler = () => {
      activeVal = opt.value
      sync()
      onChange(opt.value, i, opt)
    }
    btn.addEventListener('click', handler)
    buttons.push({ btn, opt, handler })
    wrap.appendChild(btn)
  }

  sync()
  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    setValue(next, silent = false) {
      const idx = options.findIndex(o => String(o.value) === String(next))
      if (idx === -1) return
      activeVal = options[idx].value
      sync()
      if (!silent) onChange(activeVal, idx, options[idx])
    },
    getValue: () => activeVal,
    dispose() {
      for (const { btn, handler } of buttons) btn.removeEventListener('click', handler)
      wrap.remove()
    }
  }
}

export function createCustomSlider({
  root = null,
  label = 'VALUE',
  min = 0,
  max = 100,
  step = 1,
  value = 50,
  unit = '',
  format = null,
  tone = 'amber',
  onChange = () => {}
} = {}) {
  const row = document.createElement('div')
  row.className = 'fps-control-row'

  const labelEl = document.createElement('span')
  labelEl.className = 'fps-control-label'
  labelEl.textContent = label

  const valEl = document.createElement('span')
  valEl.className = 'fps-control-val'
  if (tone === 'cyan') valEl.style.color = 'var(--ui-accent-2)'

  const track = document.createElement('div')
  track.className = 'fps-slider-track'
  track.setAttribute('role', 'slider')
  track.setAttribute('tabindex', '0')
  track.setAttribute('aria-label', label)
  track.setAttribute('aria-valuemin', String(min))
  track.setAttribute('aria-valuemax', String(max))

  const rail = document.createElement('div')
  rail.className = 'fps-slider-rail'
  const fill = document.createElement('div')
  fill.className = 'fps-slider-fill'
  fill.dataset.tone = tone
  const thumb = document.createElement('div')
  thumb.className = 'fps-slider-thumb'
  thumb.dataset.tone = tone
  rail.append(fill, thumb)
  track.appendChild(rail)
  row.append(labelEl, valEl, track)

  let current = value
  const clampSnap = v => {
    const clamped = Math.max(min, Math.min(max, v))
    const snapped = Math.round((clamped - min) / step) * step + min
    return Number(snapped.toFixed(4))
  }
  const render = () => {
    const ratio = (current - min) / Math.max(1e-6, max - min)
    const pct = `${(Math.max(0, Math.min(1, ratio)) * 100).toFixed(2)}%`
    fill.style.width = pct
    thumb.style.left = pct
    track.setAttribute('aria-valuenow', String(current))
    valEl.textContent = format ? format(current) : `${current}${unit}`
  }
  const updateTo = (next, emit = true) => {
    const snapped = clampSnap(next)
    if (snapped === current) return
    current = snapped
    render()
    if (emit) onChange(current)
  }

  let dragging = false
  const applyClientX = clientX => {
    const rect = rail.getBoundingClientRect()
    if (rect.width <= 0) return
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    updateTo(min + t * (max - min), true)
  }
  const onPointerDown = e => {
    dragging = true
    track.setPointerCapture?.(e.pointerId)
    applyClientX(e.clientX)
  }
  const onPointerMove = e => {
    if (dragging) applyClientX(e.clientX)
  }
  const onPointerUp = () => {
    dragging = false
  }
  const onKeyDown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      updateTo(current - step, true)
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      updateTo(current + step, true)
    } else if (e.key === 'Home') {
      e.preventDefault()
      updateTo(min, true)
    } else if (e.key === 'End') {
      e.preventDefault()
      updateTo(max, true)
    }
  }

  track.addEventListener('pointerdown', onPointerDown)
  track.addEventListener('pointermove', onPointerMove)
  track.addEventListener('pointerup', onPointerUp)
  track.addEventListener('pointercancel', onPointerUp)
  track.addEventListener('keydown', onKeyDown)

  current = clampSnap(value)
  render()
  if (root) root.appendChild(row)

  return {
    el: row,
    setValue: (v, emit = false) => updateTo(v, emit),
    getValue: () => current,
    dispose() {
      track.removeEventListener('pointerdown', onPointerDown)
      track.removeEventListener('pointermove', onPointerMove)
      track.removeEventListener('pointerup', onPointerUp)
      track.removeEventListener('pointercancel', onPointerUp)
      track.removeEventListener('keydown', onKeyDown)
      row.remove()
    }
  }
}

export function createCustomToggle({
  root = null,
  label = 'OPTION',
  checked = false,
  onChange = () => {}
} = {}) {
  const row = document.createElement('div')
  row.className = 'fps-control-row'

  const labelEl = document.createElement('span')
  labelEl.className = 'fps-control-label'
  labelEl.textContent = label

  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'fps-toggle-btn'
  btn.setAttribute('role', 'switch')
  btn.setAttribute('aria-label', label)
  const knob = document.createElement('span')
  knob.className = 'fps-toggle-knob'
  btn.appendChild(knob)
  row.append(labelEl, btn)

  let state = Boolean(checked)
  const sync = () => btn.setAttribute('aria-checked', state ? 'true' : 'false')
  const onClick = () => {
    state = !state
    sync()
    onChange(state)
  }
  btn.addEventListener('click', onClick)
  sync()
  if (root) root.appendChild(row)

  return {
    el: row,
    setChecked(next, emit = false) {
      state = Boolean(next)
      sync()
      if (emit) onChange(state)
    },
    getChecked: () => state,
    dispose() {
      btn.removeEventListener('click', onClick)
      row.remove()
    }
  }
}

export function createOptionStepper({
  root = null,
  label = 'MODE',
  options = ['HIGH'],
  value = null,
  onChange = () => {}
} = {}) {
  const normalized = options.map(o => (typeof o === 'object' ? o : { value: o, label: String(o) }))
  const row = document.createElement('div')
  row.className = 'fps-control-row'

  const labelEl = document.createElement('span')
  labelEl.className = 'fps-control-label'
  labelEl.textContent = label

  const wrap = document.createElement('div')
  wrap.className = 'fps-stepper'
  const prevBtn = document.createElement('button')
  prevBtn.type = 'button'
  prevBtn.className = 'fps-stepper-btn'
  prevBtn.setAttribute('aria-label', `${label} previous`)
  prevBtn.appendChild(createSvgIcon('minus', 14))

  const textEl = document.createElement('span')
  textEl.className = 'fps-stepper-text'

  const nextBtn = document.createElement('button')
  nextBtn.type = 'button'
  nextBtn.className = 'fps-stepper-btn'
  nextBtn.setAttribute('aria-label', `${label} next`)
  nextBtn.appendChild(createSvgIcon('plus', 14))

  wrap.append(prevBtn, textEl, nextBtn)
  row.append(labelEl, wrap)

  let idx = Math.max(0, normalized.findIndex(o => o.value === value))
  const sync = () => {
    textEl.textContent = normalized[idx]?.label || ''
  }
  const stepBy = delta => {
    if (!normalized.length) return
    idx = (idx + delta + normalized.length) % normalized.length
    sync()
    onChange(normalized[idx].value, normalized[idx])
  }
  const onPrev = () => stepBy(-1)
  const onNext = () => stepBy(1)
  prevBtn.addEventListener('click', onPrev)
  nextBtn.addEventListener('click', onNext)
  sync()
  if (root) root.appendChild(row)

  return {
    el: row,
    getValue: () => normalized[idx]?.value,
    dispose() {
      prevBtn.removeEventListener('click', onPrev)
      nextBtn.removeEventListener('click', onNext)
      row.remove()
    }
  }
}

export function createModalFrame({
  root = null,
  id = 'modal',
  title = 'SYSTEM',
  subtitle = '',
  closable = true,
  onClose = () => {}
} = {}) {
  const backdrop = document.createElement('div')
  backdrop.className = 'fps-modal-backdrop'
  backdrop.dataset.modalId = id
  backdrop.dataset.open = 'false'

  const card = document.createElement('div')
  card.className = 'fps-modal-card'
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-modal', 'true')
  card.setAttribute('aria-label', title)

  const head = document.createElement('div')
  head.className = 'fps-modal-head'
  const headText = document.createElement('div')
  const titleEl = document.createElement('h2')
  titleEl.className = 'fps-modal-title'
  titleEl.textContent = title
  headText.appendChild(titleEl)
  const subEl = document.createElement('div')
  subEl.className = 'fps-modal-sub'
  subEl.textContent = subtitle
  if (subtitle) headText.appendChild(subEl)
  head.appendChild(headText)

  let closeBtn = null
  const onCloseClick = () => {
    setOpen(false)
    onClose()
  }
  if (closable) {
    closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'fps-stepper-btn'
    closeBtn.setAttribute('aria-label', `Close ${title}`)
    closeBtn.appendChild(createSvgIcon('close', 16))
    closeBtn.addEventListener('click', onCloseClick)
    head.appendChild(closeBtn)
  }

  const body = document.createElement('div')
  body.className = 'fps-modal-body'
  const footer = document.createElement('div')
  footer.className = 'fps-modal-footer'

  card.append(head, body, footer)
  backdrop.appendChild(card)
  if (root) root.appendChild(backdrop)

  function setOpen(next) {
    backdrop.dataset.open = next ? 'true' : 'false'
  }

  return {
    el: backdrop,
    card,
    body,
    footer,
    setTitle(nextTitle, nextSub) {
      titleEl.textContent = nextTitle
      if (nextSub !== undefined) subEl.textContent = nextSub
    },
    setOpen,
    isOpen: () => backdrop.dataset.open === 'true',
    dispose() {
      if (closeBtn) closeBtn.removeEventListener('click', onCloseClick)
      backdrop.remove()
    }
  }
}

export function createToastStack({ root = null, maxItems = 4 } = {}) {
  const stack = document.createElement('div')
  stack.className = 'fps-toast-stack'
  stack.setAttribute('role', 'status')
  stack.setAttribute('aria-live', 'polite')
  if (root) root.appendChild(stack)

  const timers = new Set()

  function push({ message = '', tone = 'alert', durationMs = 3600 } = {}) {
    if (!message) return
    while (stack.children.length >= maxItems) {
      stack.firstElementChild?.remove()
    }
    const toast = document.createElement('div')
    toast.className = 'fps-toast'
    toast.dataset.tone = tone
    toast.append(createSvgIcon(tone === 'danger' || tone === 'warning' ? 'warning' : 'rivet', 16))
    const span = document.createElement('span')
    span.textContent = message
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'fps-toast-close'
    close.setAttribute('aria-label', 'Dismiss')
    close.appendChild(createSvgIcon('close', 12))
    close.addEventListener('click', () => toast.remove())
    toast.append(span, close)
    stack.appendChild(toast)
    const tid = setTimeout(() => {
      timers.delete(tid)
      toast.remove()
    }, durationMs)
    timers.add(tid)
  }

  return {
    el: stack,
    push,
    clear() {
      for (const tid of timers) clearTimeout(tid)
      timers.clear()
      stack.innerHTML = ''
    },
    dispose() {
      for (const tid of timers) clearTimeout(tid)
      timers.clear()
      stack.remove()
    }
  }
}

export function createResultArchiveCard({
  root = null,
  onRetry = () => {},
  onReturnMenu = () => {}
} = {}) {
  const modal = createModalFrame({
    root,
    id: 'result-archive',
    title: 'MISSION COMPLETE',
    subtitle: 'AFTER-ACTION ARCHIVE // HALL TH-07',
    closable: false
  })

  const headerRow = document.createElement('div')
  headerRow.style.cssText = 'display:flex;align-items:center;gap:calc(var(--u) * 22);'
  const rankEl = document.createElement('div')
  rankEl.className = 'fps-result-rank'
  rankEl.innerHTML =
    '<svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="50,3 95,28 95,72 50,97 5,72 5,28" fill="rgba(255,179,71,0.12)" stroke="currentColor" stroke-width="3"/><polygon points="50,13 85,33 85,67 50,87 15,67 15,33" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.6"/></svg><span>S</span>'
  const rankText = rankEl.querySelector('span')
  const summaryWrap = document.createElement('div')
  summaryWrap.style.cssText = 'display:flex;flex-direction:column;gap:calc(var(--u) * 6);'
  const summaryEl = document.createElement('div')
  summaryEl.className = 'fps-modal-sub'
  summaryEl.style.color = 'var(--ui-sodium-amber)'
  summaryEl.textContent = 'ALL HOSTILES NEUTRALIZED'
  const stampEl = document.createElement('div')
  stampEl.className = 'fps-stamp'
  stampEl.textContent = 'TH-07 · 值守日志 · 钢印封印 · 4.2 MPa'
  summaryWrap.append(summaryEl, stampEl)
  headerRow.append(rankEl, summaryWrap)

  const statsGrid = document.createElement('div')
  statsGrid.className = 'fps-result-stats'
  modal.body.append(headerRow, statsGrid)

  const retryBtn = createActionButton({
    root: modal.footer,
    label: 'REDEPLOY',
    variant: 'primary',
    action: 'retry',
    onClick: onRetry
  })
  const menuBtn = createActionButton({
    root: modal.footer,
    label: 'MAIN MENU',
    variant: 'secondary',
    action: 'return-menu',
    onClick: onReturnMenu
  })

  function update({ outcome = 'victory', rank = 'A', summary = '', stats = [] } = {}) {
    const win = outcome === 'victory'
    modal.setTitle(win ? 'MISSION COMPLETE' : 'CONTAINMENT LOST', win ? 'AFTER-ACTION ARCHIVE // HALL TH-07' : 'CRITICAL FAILURE // HALL TH-07')
    rankText.textContent = rank || (win ? 'A' : 'C')
    summaryEl.textContent = summary || (win ? 'ALL HOSTILES NEUTRALIZED' : 'CONTROL PLATFORM OVERRUN — REGROUP AND REDEPLOY')
    summaryEl.style.color = win ? 'var(--ui-sodium-amber)' : 'var(--ui-alarm-red)'
    const list = stats.length
      ? stats
      : [
          { label: 'TIME', value: '00:00', ratio: 0 },
          { label: 'KILLS', value: '0', ratio: 0 },
          { label: 'RANK', value: rank || 'A', ratio: 0 }
        ]
    statsGrid.innerHTML = ''
    for (const s of list.slice(0, 5)) {
      const cell = document.createElement('div')
      cell.className = 'fps-result-stat'
      const sm = document.createElement('small')
      sm.textContent = s.label
      const bar = document.createElement('div')
      bar.className = 'fps-result-bar'
      const fillEl = document.createElement('i')
      fillEl.style.width = `${Math.max(0, Math.min(100, Number(s.ratio ?? 0) * 100)).toFixed(1)}%`
      bar.appendChild(fillEl)
      const st = document.createElement('strong')
      st.textContent = String(s.value)
      cell.append(sm, bar, st)
      statsGrid.appendChild(cell)
    }
  }

  update()

  return {
    el: modal.el,
    setOpen: open => modal.setOpen(open),
    update,
    dispose() {
      retryBtn.dispose()
      menuBtn.dispose()
      modal.dispose()
    }
  }
}

export function createBootSplashBridge(selector = '#fps-boot-splash') {
  const el = typeof document !== 'undefined' ? document.querySelector(selector) : null
  const bar = el?.querySelector('[data-boot-progress], .fps-boot-fill') || null
  const label = el?.querySelector('[data-boot-stage], .fps-boot-stage') || null
  const pct = el?.querySelector('[data-boot-pct], .fps-boot-pct') || null

  return {
    el,
    setProgress(pctValue = 0, stageText = '') {
      const clamped = Math.max(0, Math.min(100, Number(pctValue) || 0))
      if (bar) bar.style.width = `${clamped.toFixed(1)}%`
      if (pct) pct.textContent = `${String(Math.round(clamped)).padStart(2, '0')}%`
      if (label && stageText) label.textContent = stageText
    },
    hide() {
      if (!el) return
      el.classList.add('is-hidden')
      setTimeout(() => el.remove(), 400)
    }
  }
}
