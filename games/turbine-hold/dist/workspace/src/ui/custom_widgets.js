/**
 * Bespoke 3A FUI Custom HUD Widgets (Zero `ui-kits` dependency)
 *
 * 全部按 S02 L3 两张概念图 + 全组件规范板 1:1 定制（2D 矢量：CSS 渐变 + 内联 SVG + Canvas 2D）：
 *   - createOpticalReticle   四态光学准星（待机 / 命中 / 暴击 / 换弹），Canvas 2D
 *   - createCompassStrip     顶部罗盘条（刻度 + 方位字 + 中心指针），Canvas 2D
 *   - createBossHealthBar    顶部中央分段式 Boss 血条（双联蒸汽压差计语义）
 *   - createMissionCluster   左上波次钢印牌 + 目标卡
 *   - createKillfeedCard     右上击杀确认卡（吊钩图标 + 角标）
 *   - createVitalsPanel      左下生命液位管 + 护甲压力表盘 + 冷却液 / 温度条
 *   - createAmmoPanel        右下武器剪影 + 弹链格读数
 *   - createSkillTray        底部中央技能槽（阀门手轮冷却）
 *   - createWeaponStrip      主菜单底部武器卡条（真实 S03 武器缩略图）
 *   - createHallBadge        主菜单右上大厅铭牌
 *   - createWeaponCallout    主菜单右侧武器引线标注
 *
 * 所有高频更新路径内置 createDirtyGate() 脏检查：值未变化绝不触碰 DOM / Canvas。
 */

import { createDirtyGate, createSvgIcon, injectCss, resolveUiAssetUrl } from './bespoke_primitives.js'

const WIDGET_STYLE_ID = 'fps-bespoke-widgets'

function readToken(el, names, fallback) {
  const cs = typeof getComputedStyle === 'function' && el ? getComputedStyle(el) : null
  if (!cs) return fallback
  for (const name of names) {
    const val = cs.getPropertyValue(name).trim()
    if (val) return val
  }
  return fallback
}

const WIDGET_CSS = `
.fps-hud-cluster { position: absolute; pointer-events: none; }

/* —— 顶部罗盘 —— */
.fps-compass {
  position: absolute;
  left: 50%;
  top: calc(var(--u) * 34);
  transform: translateX(-50%);
  width: calc(var(--u) * 620);
  height: calc(var(--u) * 48);
  pointer-events: none;
}
.fps-compass canvas { width: 100%; height: 100%; display: block; }

/* —— Boss 血条 —— */
.fps-boss {
  position: absolute;
  left: 50%;
  top: calc(var(--u) * 88);
  transform: translateX(-50%);
  width: calc(var(--u) * 452);
  display: none;
  flex-direction: column;
  gap: calc(var(--u) * 6);
  pointer-events: none;
}
.fps-boss[data-visible="true"] { display: flex; }
.fps-boss-head {
  display: flex;
  align-items: center;
  gap: calc(var(--u) * 8);
  font-size: calc(var(--u) * 13);
  font-weight: 700;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--ui-ink);
}
.fps-boss-head svg { color: var(--ui-sodium-amber); }
.fps-boss-val {
  margin-left: auto;
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.12em;
  color: var(--ui-sodium-amber);
  font-variant-numeric: tabular-nums;
}
.fps-boss-rail {
  position: relative;
  height: calc(var(--u) * 12);
  background: rgba(10, 14, 16, 0.82);
  border: 1px solid rgba(140, 143, 138, 0.45);
  overflow: hidden;
}
.fps-boss-fill {
  position: absolute;
  inset: 0 auto 0 0;
  width: 100%;
  background: linear-gradient(90deg, var(--ui-sodium-deep), var(--ui-sodium-amber));
  transition: width 140ms ease;
}
.fps-boss-rail::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image: repeating-linear-gradient(90deg, rgba(10, 14, 16, 0.92) 0 calc(var(--u) * 2), rgba(10, 14, 16, 0) calc(var(--u) * 2) calc(var(--u) * 56));
}
.fps-boss-phase {
  position: absolute;
  top: calc(var(--u) * -4);
  bottom: calc(var(--u) * -4);
  width: calc(var(--u) * 2);
  background: var(--ui-alarm-red);
}

/* —— 左上：波次牌 + 目标卡 —— */
.fps-mission {
  position: absolute;
  left: calc(var(--u) * 52);
  top: calc(var(--u) * 48);
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 10);
  pointer-events: none;
}
.fps-wave-badge {
  display: inline-flex;
  align-items: center;
  gap: calc(var(--u) * 10);
  align-self: flex-start;
  padding: calc(var(--u) * 8) calc(var(--u) * 18) calc(var(--u) * 8) calc(var(--u) * 10);
  background: var(--ui-frame-grad);
  color: var(--ui-accent-ink);
  border: 1px solid rgba(255, 226, 170, 0.85);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45);
  font-size: calc(var(--u) * 20);
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.fps-wave-badge .fps-wave-icon {
  display: grid;
  place-items: center;
  width: calc(var(--u) * 30);
  height: calc(var(--u) * 30);
  border-radius: 50%;
  background: rgba(10, 14, 16, 0.88);
  color: var(--ui-sodium-amber);
}
.fps-objective {
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: calc(var(--u) * 12);
  width: calc(var(--u) * 372);
  padding: calc(var(--u) * 10) calc(var(--u) * 14);
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  border-left: calc(var(--u) * 3) solid var(--ui-sodium-amber);
}
.fps-objective-icon {
  display: grid;
  place-items: center;
  width: calc(var(--u) * 34);
  height: calc(var(--u) * 34);
  background: rgba(10, 14, 16, 0.9);
  border: 1px solid var(--ui-border);
  color: var(--ui-ink);
}
.fps-objective-text { display: flex; flex-direction: column; gap: calc(var(--u) * 3); min-width: 0; }
.fps-objective-label {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.2em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-objective-title {
  font-size: calc(var(--u) * 16);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.fps-objective-bar {
  height: calc(var(--u) * 5);
  background: rgba(10, 14, 16, 0.9);
  border: 1px solid rgba(140, 143, 138, 0.3);
  overflow: hidden;
}
.fps-objective-bar i {
  display: block;
  height: 100%;
  width: 60%;
  background: linear-gradient(90deg, #2f8f9c, var(--ui-laser-cyan));
  transition: width 160ms ease;
}
.fps-objective-chevron { color: var(--ui-ink-muted); }

/* —— 右上：击杀确认卡 —— */
.fps-killfeed {
  position: absolute;
  right: calc(var(--u) * 52);
  top: calc(var(--u) * 48);
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: calc(var(--u) * 14);
  min-width: calc(var(--u) * 268);
  padding: calc(var(--u) * 11) calc(var(--u) * 16);
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  pointer-events: none;
}
.fps-killfeed::before,
.fps-killfeed::after {
  content: '';
  position: absolute;
  width: calc(var(--u) * 14);
  height: calc(var(--u) * 14);
  border: calc(var(--u) * 2) solid var(--ui-ink);
}
.fps-killfeed::before { top: calc(var(--u) * -2); left: calc(var(--u) * -2); border-right: none; border-bottom: none; }
.fps-killfeed::after { right: calc(var(--u) * -2); bottom: calc(var(--u) * -2); border-left: none; border-top: none; }
.fps-killfeed-label {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.18em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-killfeed-title {
  margin-top: calc(var(--u) * 3);
  font-size: calc(var(--u) * 16);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.fps-killfeed-icon { color: var(--ui-ink); display: grid; place-items: center; }

/* —— 左下：生命液位管 + 护甲压力表 —— */
.fps-vitals {
  position: absolute;
  left: calc(var(--u) * 52);
  bottom: calc(var(--u) * 44);
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 10);
  pointer-events: none;
}
.fps-hp-box {
  display: inline-flex;
  align-items: stretch;
  gap: calc(var(--u) * 10);
  align-self: flex-start;
  padding: calc(var(--u) * 8) calc(var(--u) * 16) calc(var(--u) * 8) calc(var(--u) * 10);
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
}
.fps-hp-tube {
  position: relative;
  width: calc(var(--u) * 12);
  min-height: calc(var(--u) * 46);
  background: rgba(10, 14, 16, 0.92);
  border: 1px solid rgba(140, 143, 138, 0.5);
  overflow: hidden;
}
.fps-hp-tube i {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 100%;
  background: linear-gradient(180deg, var(--ui-laser-cyan), #2f8f9c);
  transition: height 160ms ease, background 160ms ease;
}
.fps-hp-tube::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image: repeating-linear-gradient(180deg, rgba(10, 14, 16, 0.75) 0 1px, rgba(10, 14, 16, 0) 1px calc(var(--u) * 9));
}
.fps-hp-num {
  font-family: var(--ui-font-display);
  font-size: calc(var(--u) * 40);
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  align-self: center;
}
.fps-hp-unit {
  align-self: flex-end;
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.18em;
  color: var(--ui-ink-muted);
  padding-bottom: calc(var(--u) * 4);
}
.fps-vitals-panel {
  display: grid;
  grid-template-columns: auto 1fr 1fr;
  align-items: center;
  gap: calc(var(--u) * 20);
  width: calc(var(--u) * 432);
  padding: calc(var(--u) * 12) calc(var(--u) * 18);
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
}
.fps-armor-gauge { display: flex; flex-direction: column; align-items: center; gap: calc(var(--u) * 2); }
.fps-armor-gauge canvas { width: calc(var(--u) * 108); height: calc(var(--u) * 62); display: block; }
.fps-armor-label {
  font-size: calc(var(--u) * 12);
  font-weight: 700;
  letter-spacing: 0.2em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-meter { display: flex; flex-direction: column; gap: calc(var(--u) * 6); }
.fps-meter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: calc(var(--u) * 12);
  font-weight: 700;
  letter-spacing: 0.18em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-meter-head b {
  font-family: var(--ui-font-mono);
  font-weight: 400;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}
.fps-meter-rail {
  height: calc(var(--u) * 8);
  background: rgba(10, 14, 16, 0.92);
  border: 1px solid rgba(140, 143, 138, 0.35);
  overflow: hidden;
}
.fps-meter-rail i {
  display: block;
  height: 100%;
  width: 50%;
  background: linear-gradient(90deg, #2f8f9c, var(--ui-laser-cyan));
  transition: width 160ms ease;
}
.fps-meter[data-tone="amber"] .fps-meter-rail i {
  background: linear-gradient(90deg, var(--ui-rust), var(--ui-sodium-amber));
}
.fps-meter-drops { display: flex; gap: calc(var(--u) * 8); color: var(--ui-laser-cyan); }

/* —— 底部中央：技能槽 —— */
.fps-skill-tray {
  position: absolute;
  left: 50%;
  bottom: calc(var(--u) * 44);
  transform: translateX(-50%);
  display: flex;
  gap: calc(var(--u) * 10);
  pointer-events: none;
}
.fps-skill-slot {
  position: relative;
  width: calc(var(--u) * 78);
  height: calc(var(--u) * 78);
  display: grid;
  place-items: center;
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  color: var(--ui-ink);
  overflow: hidden;
}
.fps-skill-slot[data-ready="true"] {
  border-color: var(--ui-border-strong);
  box-shadow: inset 0 0 0 1px rgba(255, 179, 71, 0.28);
}
.fps-skill-slot[data-ready="false"] { color: rgba(154, 167, 166, 0.55); }
.fps-skill-wheel {
  position: absolute;
  inset: calc(var(--u) * 8);
  color: rgba(127, 243, 255, 0.35);
  opacity: 0;
  transition: opacity 160ms ease;
}
.fps-skill-slot[data-ready="false"] .fps-skill-wheel { opacity: 1; }
.fps-skill-key {
  position: absolute;
  left: calc(var(--u) * 5);
  bottom: calc(var(--u) * 4);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.1em;
  color: var(--ui-ink-muted);
}
.fps-skill-cd {
  position: absolute;
  right: calc(var(--u) * 5);
  bottom: calc(var(--u) * 4);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  color: var(--ui-sodium-amber);
  font-variant-numeric: tabular-nums;
}
.fps-skill-cd:empty { display: none; }

/* —— 右下：弹药 —— */
.fps-ammo {
  position: absolute;
  right: calc(var(--u) * 52);
  bottom: calc(var(--u) * 44);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: calc(var(--u) * 6);
  pointer-events: none;
}
.fps-ammo-silhouette {
  width: calc(var(--u) * 300);
  height: calc(var(--u) * 100);
  color: var(--ui-ink);
  filter: drop-shadow(0 calc(var(--u) * 2) calc(var(--u) * 6) rgba(0, 0, 0, 0.6));
}
.fps-ammo-silhouette img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: contain;
  object-position: 50% 50%;
  opacity: 0.96;
}
.fps-ammo-readout {
  display: flex;
  align-items: baseline;
  gap: calc(var(--u) * 8);
  font-family: var(--ui-font-display);
  font-variant-numeric: tabular-nums;
}
.fps-ammo-mag { font-size: calc(var(--u) * 44); font-weight: 800; line-height: 1; }
.fps-ammo-res { font-size: calc(var(--u) * 22); font-weight: 600; color: var(--ui-ink-muted); letter-spacing: 0.06em; }
.fps-ammo-name {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.2em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}
.fps-ammo-cells {
  position: relative;
  width: calc(var(--u) * 216);
  height: calc(var(--u) * 12);
  background-image: repeating-linear-gradient(90deg, rgba(154, 167, 166, 0.32) 0 calc(var(--u) * 6), rgba(0, 0, 0, 0) calc(var(--u) * 6) calc(var(--u) * 9));
}
.fps-ammo-cells i {
  position: absolute;
  inset: 0 auto 0 0;
  width: 100%;
  background-image: repeating-linear-gradient(90deg, var(--ui-ink) 0 calc(var(--u) * 6), rgba(0, 0, 0, 0) calc(var(--u) * 6) calc(var(--u) * 9));
}

/* —— 主菜单：武器卡条 —— */
.fps-weapon-strip {
  position: absolute;
  left: calc(var(--u) * 506);
  right: calc(var(--u) * 66);
  bottom: calc(var(--u) * 44);
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: calc(var(--u) * 18);
  pointer-events: auto;
}
.fps-wslot {
  appearance: none;
  position: relative;
  display: grid;
  grid-template-columns: calc(var(--u) * 152) 1fr;
  align-items: center;
  gap: calc(var(--u) * 12);
  height: calc(var(--u) * 104);
  padding: calc(var(--u) * 8) calc(var(--u) * 18) calc(var(--u) * 8) calc(var(--u) * 10);
  background: linear-gradient(180deg, rgba(18, 28, 32, 0.88), rgba(10, 14, 16, 0.88));
  border: 1px solid rgba(140, 143, 138, 0.36);
  color: var(--ui-ink);
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, transform 120ms ease;
}
.fps-wslot:hover { border-color: var(--ui-border-strong); }
.fps-wslot[aria-pressed="true"] {
  border-color: rgba(255, 179, 71, 0.85);
  background: linear-gradient(180deg, rgba(40, 34, 22, 0.92), rgba(14, 16, 16, 0.92));
  box-shadow: inset 0 calc(var(--u) * 2) 0 var(--ui-sodium-amber);
}
.fps-wslot:focus-visible { outline: 2px solid var(--ui-accent-2); outline-offset: 2px; }
.fps-wslot-thumb {
  width: calc(var(--u) * 152);
  height: calc(var(--u) * 86);
  background-repeat: no-repeat;
  background-position: center;
  background-size: contain;
  filter: drop-shadow(0 calc(var(--u) * 4) calc(var(--u) * 8) rgba(0, 0, 0, 0.65));
}
.fps-wslot-idx {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.2em;
  color: var(--ui-sodium-amber);
}
.fps-wslot-name {
  font-size: calc(var(--u) * 21);
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  line-height: 1.15;
}
.fps-wslot-sub {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.18em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
}

/* —— 主菜单：右上大厅铭牌 —— */
.fps-hall-badge {
  position: absolute;
  right: calc(var(--u) * 60);
  top: calc(var(--u) * 52);
  width: calc(var(--u) * 172);
  padding: calc(var(--u) * 14) calc(var(--u) * 14) calc(var(--u) * 16);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--u) * 5);
  background: rgba(10, 14, 16, 0.72);
  border: 1px solid rgba(255, 179, 71, 0.75);
  pointer-events: none;
  text-align: center;
}
.fps-hall-badge svg { color: var(--ui-sodium-amber); }
.fps-hall-code {
  font-size: calc(var(--u) * 17);
  font-weight: 800;
  letter-spacing: 0.12em;
  color: var(--ui-sodium-amber);
  text-transform: uppercase;
}
.fps-hall-name {
  font-size: calc(var(--u) * 15);
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.fps-hall-dim {
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 11);
  letter-spacing: 0.08em;
  color: var(--ui-ink-muted);
}

/* —— 主菜单：武器引线标注 —— */
.fps-callout {
  position: absolute;
  left: calc(var(--u) * 1240);
  top: calc(var(--u) * 556);
  pointer-events: none;
}
.fps-callout-name {
  font-size: calc(var(--u) * 24);
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  text-shadow: 0 calc(var(--u) * 2) calc(var(--u) * 10) rgba(0, 0, 0, 0.85);
}
.fps-callout-sub {
  margin-top: calc(var(--u) * 4);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 14);
  letter-spacing: 0.16em;
  color: var(--ui-ink-muted);
  text-transform: uppercase;
  text-shadow: 0 calc(var(--u) * 2) calc(var(--u) * 8) rgba(0, 0, 0, 0.85);
}
.fps-callout-line {
  position: absolute;
  left: calc(var(--u) * 196);
  top: calc(var(--u) * -98);
  width: calc(var(--u) * 340);
  height: calc(var(--u) * 240);
  overflow: visible;
}
.fps-callout-tag {
  position: absolute;
  left: calc(var(--u) * 512);
  top: calc(var(--u) * 34);
  font-family: var(--ui-font-mono);
  font-size: calc(var(--u) * 12);
  letter-spacing: 0.18em;
  color: var(--ui-ink);
  text-transform: uppercase;
  white-space: nowrap;
}
`

function ensureWidgetCss() {
  injectCss(WIDGET_STYLE_ID, WIDGET_CSS)
}

// ---------------------------------------------------------------------------
// 四态光学准星（Canvas 2D；中心 30% 净空豁免元素）
// ---------------------------------------------------------------------------
export function createOpticalReticle({ root }) {
  ensureWidgetCss()
  const wrap = document.createElement('div')
  wrap.className = 'fps-reticle-wrap'
  wrap.dataset.uiSlot = 'reticle'
  wrap.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;'

  const canvas = document.createElement('canvas')
  canvas.className = 'fps-reticle-canvas'
  canvas.dataset.uiSlot = 'reticle'
  canvas.width = 240
  canvas.height = 240
  canvas.style.cssText = 'width:calc(var(--u) * 120);height:calc(var(--u) * 120);pointer-events:none;'
  wrap.appendChild(canvas)
  root.appendChild(wrap)

  const gate = createDirtyGate()
  const ctx = canvas.getContext('2d')

  function draw({ ads = false, spread = 0, hitState = 'none', reloading = false, reloadProgress = 0 } = {}) {
    if (!ctx) return
    const key = `${ads ? 1 : 0}|${Math.round(spread * 20)}|${hitState}|${reloading ? 1 : 0}|${Math.round(reloadProgress * 24)}`
    if (!gate.changed('reticle', key)) return

    const ink = readToken(wrap, ['--ui-ink'], '#f2ead8')
    const accent = readToken(wrap, ['--ui-accent'], '#ffb347')
    const cyan = readToken(wrap, ['--ui-accent-2'], '#7ff3ff')
    const danger = readToken(wrap, ['--ui-danger'], '#ff3b2f')

    const S = canvas.width
    const cx = S / 2
    const cy = S / 2
    ctx.clearRect(0, 0, S, S)

    const gap = Math.round((ads ? 12 : 28) + Math.min(34, spread * 26))
    const len = ads ? 16 : 34
    const color = hitState === 'crit' ? danger : hitState === 'hit' ? cyan : reloading ? accent : ink

    ctx.lineCap = 'butt'
    const tickPath = () => {
      ctx.beginPath()
      ctx.moveTo(cx - gap - len, cy)
      ctx.lineTo(cx - gap, cy)
      ctx.moveTo(cx + gap, cy)
      ctx.lineTo(cx + gap + len, cy)
      ctx.moveTo(cx, cy - gap - len)
      ctx.lineTo(cx, cy - gap)
      ctx.moveTo(cx, cy + gap)
      ctx.lineTo(cx, cy + gap + len)
    }
    // 深色描边：保证在高温白芯 / 蒸汽高光背景上仍然可读
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.62)'
    ctx.lineWidth = 6
    tickPath()
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    tickPath()
    ctx.stroke()

    // 待机：细环；命中：方括号；暴击：斜向刻度
    if (hitState === 'none' && !reloading) {
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)'
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.arc(cx, cy, gap + len + 10, 0, Math.PI * 2)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(242, 234, 216, 0.5)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(cx, cy, gap + len + 10, 0, Math.PI * 2)
      ctx.stroke()
    } else if (hitState === 'hit') {
      const d0 = gap + 4
      const d1 = gap + 20
      ctx.strokeStyle = cyan
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(cx - d1, cy - d0)
      ctx.lineTo(cx - d1, cy - d1)
      ctx.lineTo(cx - d0, cy - d1)
      ctx.moveTo(cx + d0, cy - d1)
      ctx.lineTo(cx + d1, cy - d1)
      ctx.lineTo(cx + d1, cy - d0)
      ctx.moveTo(cx + d1, cy + d0)
      ctx.lineTo(cx + d1, cy + d1)
      ctx.lineTo(cx + d0, cy + d1)
      ctx.moveTo(cx - d0, cy + d1)
      ctx.lineTo(cx - d1, cy + d1)
      ctx.lineTo(cx - d1, cy + d0)
      ctx.stroke()
    } else if (hitState === 'crit') {
      const d0 = gap + 6
      const d1 = gap + 26
      ctx.strokeStyle = danger
      ctx.lineWidth = 4
      ctx.beginPath()
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.moveTo(cx + sx * d0, cy + sy * d0)
        ctx.lineTo(cx + sx * d1, cy + sy * d1)
      }
      ctx.stroke()
    }

    // 换弹：环形进度（阀门手轮语义）
    if (reloading) {
      ctx.strokeStyle = 'rgba(242, 234, 216, 0.18)'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cx, cy, gap + len + 14, 0, Math.PI * 2)
      ctx.stroke()
      ctx.strokeStyle = accent
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cx, cy, gap + len + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, Math.min(1, reloadProgress)))
      ctx.stroke()
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)'
    ctx.fillRect(cx - 4, cy - 4, 8, 8)
    ctx.fillStyle = color
    ctx.fillRect(cx - 2, cy - 2, 4, 4)
  }

  draw()

  return {
    el: wrap,
    update: draw,
    dispose() {
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 顶部罗盘条（Canvas 2D）
// ---------------------------------------------------------------------------
export function createCompassStrip({ root }) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-compass'
  const canvas = document.createElement('canvas')
  canvas.width = 1240
  canvas.height = 96
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', 'Compass heading')
  host.appendChild(canvas)
  root.appendChild(host)

  const gate = createDirtyGate()
  const ctx = canvas.getContext('2d')
  const LABELS = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }

  function draw(headingDeg = 0) {
    if (!ctx) return
    const bucket = Math.round(((headingDeg % 360) + 360) % 360 * 2) / 2
    if (!gate.changed('compass', bucket)) return

    const ink = readToken(host, ['--ui-ink'], '#f2ead8')
    const muted = readToken(host, ['--ui-ink-muted'], '#9aa7a6')
    const accent = readToken(host, ['--ui-accent'], '#ffb347')

    const W = canvas.width
    const H = canvas.height
    ctx.clearRect(0, 0, W, H)
    const span = 200 // 可视方位跨度（度）
    const pxPerDeg = W / span
    const baseY = 62

    ctx.strokeStyle = 'rgba(242, 234, 216, 0.28)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(0, baseY)
    ctx.lineTo(W, baseY)
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let d = Math.floor(bucket - span / 2); d <= Math.ceil(bucket + span / 2); d++) {
      const x = W / 2 + (d - bucket) * pxPerDeg
      if (x < 0 || x > W) continue
      const norm = ((d % 360) + 360) % 360
      const major = norm % 45 === 0
      const mid = norm % 15 === 0
      ctx.strokeStyle = major ? ink : 'rgba(242, 234, 216, 0.5)'
      ctx.lineWidth = major ? 3 : 2
      const tickH = major ? 26 : mid ? 18 : 10
      ctx.beginPath()
      ctx.moveTo(x, baseY)
      ctx.lineTo(x, baseY - tickH)
      ctx.stroke()
      if (major) {
        const label = LABELS[norm]
        ctx.fillStyle = norm === Math.round(bucket / 45) * 45 % 360 ? accent : muted
        ctx.font = `700 ${label.length > 1 ? 30 : 38}px Bahnschrift, Arial Narrow, sans-serif`
        ctx.fillText(label, x, baseY - 38)
      }
    }

    // 中心指针
    ctx.fillStyle = accent
    ctx.beginPath()
    ctx.moveTo(W / 2, baseY + 8)
    ctx.lineTo(W / 2 - 9, baseY + 24)
    ctx.lineTo(W / 2 + 9, baseY + 24)
    ctx.closePath()
    ctx.fill()
  }

  draw(0)

  return {
    el: host,
    update: draw,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 顶部中央分段式 Boss 血条
// ---------------------------------------------------------------------------
export function createBossHealthBar({ root }) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-boss'
  host.dataset.visible = 'false'

  const head = document.createElement('div')
  head.className = 'fps-boss-head'
  head.appendChild(createSvgIcon('steamVent', 18))
  const nameEl = document.createElement('span')
  nameEl.textContent = 'BOSS'
  const valEl = document.createElement('span')
  valEl.className = 'fps-boss-val'
  head.append(nameEl, valEl)

  const rail = document.createElement('div')
  rail.className = 'fps-boss-rail'
  const fill = document.createElement('div')
  fill.className = 'fps-boss-fill'
  rail.appendChild(fill)
  const phaseMarks = []
  host.append(head, rail)
  root.appendChild(host)

  const gate = createDirtyGate()

  function update(boss = null) {
    const visible = Boolean(boss && boss.visible !== false && (boss.hp ?? 0) > 0)
    if (gate.changed('vis', visible)) host.dataset.visible = visible ? 'true' : 'false'
    if (!visible) return
    const hp = Math.max(0, Number(boss.hp ?? 0))
    const maxHp = Math.max(1, Number(boss.maxHp ?? 1000))
    const title = boss.phase ? `${boss.name || 'BOSS'} // PHASE ${boss.phase}` : boss.name || 'BOSS'
    if (gate.changed('title', title)) nameEl.textContent = title
    const ratio = Math.max(0, Math.min(1, hp / maxHp))
    if (gate.changed('hp', `${Math.round(ratio * 1000)}`)) {
      fill.style.width = `${(ratio * 100).toFixed(1)}%`
      valEl.textContent = `${Math.round(ratio * 100)}%`
    }
    const marks = Array.isArray(boss.phaseMarks) ? boss.phaseMarks : []
    if (gate.changed('marks', marks.join(','))) {
      for (const m of phaseMarks) m.remove()
      phaseMarks.length = 0
      for (const ratioMark of marks) {
        const el = document.createElement('span')
        el.className = 'fps-boss-phase'
        el.style.left = `${(Number(ratioMark) * 100).toFixed(1)}%`
        rail.appendChild(el)
        phaseMarks.push(el)
      }
    }
  }

  return {
    el: host,
    update,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 左上：波次钢印牌 + 目标卡
// ---------------------------------------------------------------------------
export function createMissionCluster({ root }) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-mission'

  const wave = document.createElement('div')
  wave.className = 'fps-wave-badge'
  const iconWrap = document.createElement('span')
  iconWrap.className = 'fps-wave-icon'
  iconWrap.appendChild(createSvgIcon('turbineRotor', 20))
  const waveText = document.createElement('span')
  waveText.textContent = 'WAVE 01'
  wave.append(iconWrap, waveText)

  const objective = document.createElement('div')
  objective.className = 'fps-objective'
  const objIcon = document.createElement('span')
  objIcon.className = 'fps-objective-icon'
  objIcon.appendChild(createSvgIcon('blastShield', 20))
  const objText = document.createElement('div')
  objText.className = 'fps-objective-text'
  const objLabel = document.createElement('span')
  objLabel.className = 'fps-objective-label'
  objLabel.textContent = 'OBJECTIVE'
  const objTitle = document.createElement('span')
  objTitle.className = 'fps-objective-title'
  objTitle.textContent = 'TURBINE HALL'
  const objBar = document.createElement('div')
  objBar.className = 'fps-objective-bar'
  const objFill = document.createElement('i')
  objBar.appendChild(objFill)
  objText.append(objLabel, objTitle, objBar)
  const chev = document.createElement('span')
  chev.className = 'fps-objective-chevron'
  chev.appendChild(createSvgIcon('chevronRight', 18))
  objective.append(objIcon, objText, chev)

  host.append(wave, objective)
  root.appendChild(host)

  const gate = createDirtyGate()

  function update({ waveLabel, objectiveLabel, objectiveProgress } = {}) {
    if (waveLabel !== undefined && gate.changed('wave', waveLabel)) waveText.textContent = String(waveLabel)
    if (objectiveLabel !== undefined && gate.changed('obj', objectiveLabel)) objTitle.textContent = String(objectiveLabel)
    if (objectiveProgress !== undefined) {
      const pct = Math.round(Math.max(0, Math.min(1, Number(objectiveProgress) || 0)) * 100)
      if (gate.changed('objp', pct)) objFill.style.width = `${pct}%`
    }
  }

  return {
    el: host,
    update,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 右上：击杀确认卡
// ---------------------------------------------------------------------------
export function createKillfeedCard({ root }) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-killfeed'
  host.style.display = 'none'

  const text = document.createElement('div')
  const label = document.createElement('div')
  label.className = 'fps-killfeed-label'
  label.textContent = 'TARGET ELIMINATED'
  const title = document.createElement('div')
  title.className = 'fps-killfeed-title'
  title.textContent = 'MECH UNIT 07'
  text.append(label, title)
  const icon = document.createElement('span')
  icon.className = 'fps-killfeed-icon'
  icon.appendChild(createSvgIcon('craneHook', 34))
  host.append(text, icon)
  root.appendChild(host)

  const gate = createDirtyGate()

  function update(entry = null) {
    const visible = Boolean(entry && entry.title)
    if (gate.changed('vis', visible)) host.style.display = visible ? 'grid' : 'none'
    if (!visible) return
    if (gate.changed('label', entry.label || 'TARGET ELIMINATED')) label.textContent = entry.label || 'TARGET ELIMINATED'
    if (gate.changed('title', entry.title)) title.textContent = String(entry.title)
  }

  return {
    el: host,
    update,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 左下：生命液位管 + 护甲压力表盘 + 冷却液 / 温度
// ---------------------------------------------------------------------------
export function createVitalsPanel({ root }) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-vitals'

  const hpBox = document.createElement('div')
  hpBox.className = 'fps-hp-box'
  const tube = document.createElement('div')
  tube.className = 'fps-hp-tube'
  const tubeFill = document.createElement('i')
  tube.appendChild(tubeFill)
  const hpNum = document.createElement('span')
  hpNum.className = 'fps-hp-num'
  hpNum.textContent = '100'
  const hpUnit = document.createElement('span')
  hpUnit.className = 'fps-hp-unit'
  hpUnit.textContent = 'HP'
  hpBox.append(tube, hpNum, hpUnit)

  const panel = document.createElement('div')
  panel.className = 'fps-vitals-panel'

  const armor = document.createElement('div')
  armor.className = 'fps-armor-gauge'
  const armorCanvas = document.createElement('canvas')
  armorCanvas.width = 216
  armorCanvas.height = 124
  armorCanvas.setAttribute('role', 'img')
  armorCanvas.setAttribute('aria-label', 'Armor pressure gauge')
  const armorLabel = document.createElement('span')
  armorLabel.className = 'fps-armor-label'
  armorLabel.textContent = 'ARMOR'
  armor.append(armorCanvas, armorLabel)

  const makeMeter = (name, tone) => {
    const meter = document.createElement('div')
    meter.className = 'fps-meter'
    meter.dataset.tone = tone
    const head = document.createElement('div')
    head.className = 'fps-meter-head'
    const label = document.createElement('span')
    label.textContent = name
    const val = document.createElement('b')
    head.append(label, val)
    const rail = document.createElement('div')
    rail.className = 'fps-meter-rail'
    const fill = document.createElement('i')
    rail.appendChild(fill)
    meter.append(head, rail)
    return { meter, val, fill }
  }

  const coolant = makeMeter('COOLANT', 'cyan')
  const drops = document.createElement('div')
  drops.className = 'fps-meter-drops'
  drops.append(createSvgIcon('coolantDrop', 16), createSvgIcon('coolantDrop', 16))
  coolant.meter.appendChild(drops)
  const temp = makeMeter('TEMP', 'amber')

  panel.append(armor, coolant.meter, temp.meter)
  host.append(hpBox, panel)
  root.appendChild(host)

  const gate = createDirtyGate()
  const ctx = armorCanvas.getContext('2d')

  function drawArmor(ratio) {
    if (!ctx) return
    const cyan = readToken(host, ['--ui-accent-2'], '#7ff3ff')
    const muted = readToken(host, ['--ui-ink-muted'], '#9aa7a6')
    const W = armorCanvas.width
    const H = armorCanvas.height
    const cx = W / 2
    const cy = H - 14
    const r = Math.min(W / 2 - 12, cy - 12)
    ctx.clearRect(0, 0, W, H)
    ctx.lineCap = 'butt'

    ctx.strokeStyle = 'rgba(242, 234, 216, 0.16)'
    ctx.lineWidth = 14
    ctx.beginPath()
    ctx.arc(cx, cy, r, Math.PI, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = cyan
    ctx.lineWidth = 14
    ctx.beginPath()
    ctx.arc(cx, cy, r, Math.PI, Math.PI + Math.PI * Math.max(0.02, Math.min(1, ratio)))
    ctx.stroke()

    // 刻度
    ctx.strokeStyle = muted
    ctx.lineWidth = 2
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI + (Math.PI * i) / 10
      const r0 = r + 10
      const r1 = r + (i % 5 === 0 ? 20 : 15)
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
      ctx.stroke()
    }

    // 指针
    const a = Math.PI + Math.PI * Math.max(0.02, Math.min(1, ratio))
    ctx.strokeStyle = '#f2ead8'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.lineTo(cx + Math.cos(a) * (r - 20), cy + Math.sin(a) * (r - 20))
    ctx.stroke()
    ctx.fillStyle = '#f2ead8'
    ctx.beginPath()
    ctx.arc(cx, cy, 7, 0, Math.PI * 2)
    ctx.fill()
  }

  function update(frame = {}) {
    const hp = Math.max(0, Math.round(Number(frame.hp ?? 100)))
    const maxHp = Math.max(1, Math.round(Number(frame.maxHp ?? 100)))
    if (gate.changed('hp', `${hp}/${maxHp}`)) {
      hpNum.textContent = String(hp)
      const ratio = Math.max(0, Math.min(1, hp / maxHp))
      tubeFill.style.height = `${(ratio * 100).toFixed(1)}%`
      tubeFill.style.background =
        ratio <= 0.25
          ? 'linear-gradient(180deg, var(--ui-alarm-red), #7a1c14)'
          : ratio <= 0.5
            ? 'linear-gradient(180deg, var(--ui-sodium-amber), var(--ui-rust))'
            : 'linear-gradient(180deg, var(--ui-laser-cyan), #2f8f9c)'
      hpNum.style.color = ratio <= 0.25 ? 'var(--ui-alarm-red)' : 'var(--ui-ink)'
    }

    const armorRatio = Math.max(0, Math.min(1, Number(frame.armor ?? 0) / Math.max(1, Number(frame.armorMax ?? 100))))
    const armorBucket = Math.round(armorRatio * 100)
    if (gate.changed('armor', armorBucket)) drawArmor(armorBucket / 100)

    const coolantRatio = Math.max(0, Math.min(1, Number(frame.coolant ?? 0)))
    const coolantBucket = Math.round(coolantRatio * 100)
    if (gate.changed('coolant', coolantBucket)) {
      coolant.fill.style.width = `${coolantBucket}%`
      coolant.val.textContent = `${coolantBucket}%`
    }

    const tempRatio = Math.max(0, Math.min(1, Number(frame.temp ?? 0)))
    const tempBucket = Math.round(tempRatio * 100)
    if (gate.changed('temp', tempBucket)) {
      temp.fill.style.width = `${tempBucket}%`
      temp.val.textContent = `${tempBucket}°C`
    }
  }

  update({})

  return {
    el: host,
    update,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 右下：武器剪影 + 弹链格读数
// ---------------------------------------------------------------------------
export function createAmmoPanel({ root, weapons = [] } = {}) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-ammo'

  const silhouette = document.createElement('div')
  silhouette.className = 'fps-ammo-silhouette'
  const silhouetteImg = document.createElement('img')
  silhouetteImg.alt = ''
  silhouetteImg.setAttribute('aria-hidden', 'true')
  silhouette.appendChild(silhouetteImg)
  // 武器线稿（真实 S03 GLB 缩略图派生的技术线稿）；未提供 lineArt 时回退到彩色缩略图
  const lineById = new Map(weapons.filter(w => w && w.id && (w.lineArt || w.thumb)).map(w => [w.id, w.lineArt || w.thumb]))

  const name = document.createElement('div')
  name.className = 'fps-ammo-name'
  name.textContent = 'MK-7 BALLAST'

  const readout = document.createElement('div')
  readout.className = 'fps-ammo-readout'
  const mag = document.createElement('span')
  mag.className = 'fps-ammo-mag'
  mag.textContent = '28'
  const res = document.createElement('span')
  res.className = 'fps-ammo-res'
  res.textContent = '/ 120'
  readout.append(mag, res)

  const cells = document.createElement('div')
  cells.className = 'fps-ammo-cells'
  const cellsFill = document.createElement('i')
  cells.appendChild(cellsFill)

  host.append(silhouette, name, readout, cells)
  root.appendChild(host)

  const gate = createDirtyGate()

  function update(frame = {}) {
    const ammo = Math.max(0, Math.round(Number(frame.ammo ?? 0)))
    const reserve = Math.max(0, Math.round(Number(frame.reserve ?? 0)))
    const magSize = Math.max(1, Math.round(Number(frame.magSize ?? 30)))
    if (gate.changed('ammo', `${ammo}/${magSize}`)) {
      mag.textContent = String(ammo)
      cellsFill.style.width = `${((ammo / magSize) * 100).toFixed(1)}%`
      mag.style.color = ammo <= Math.max(1, Math.round(magSize * 0.2)) ? 'var(--ui-alarm-red)' : 'var(--ui-ink)'
    }
    if (gate.changed('reserve', reserve)) res.textContent = `/ ${reserve}`
    if (frame.weaponName !== undefined && gate.changed('name', frame.weaponName)) name.textContent = String(frame.weaponName)
    if (frame.weaponId !== undefined && gate.changed('line', frame.weaponId)) {
      const line = lineById.get(frame.weaponId)
      if (line) silhouetteImg.src = resolveUiAssetUrl(line)
    }
    if (frame.reloading !== undefined && gate.changed('reload', Boolean(frame.reloading))) {
      mag.style.opacity = frame.reloading ? '0.55' : '1'
    }
  }

  update({})

  return {
    el: host,
    update,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 底部中央：技能槽（阀门手轮冷却）
// ---------------------------------------------------------------------------
export function createSkillTray({ root, skills = [] } = {}) {
  ensureWidgetCss()
  const list = skills.length
    ? skills
    : [
        { id: 'skill_steam_pulse', key: 'Q', label: 'STEAM PULSE', icon: 'turbineRotor' },
        { id: 'skill_blast_guard', key: 'E', label: 'BLAST GUARD', icon: 'blastShield' },
        { id: 'skill_coolant_flush', key: 'F', label: 'COOLANT FLUSH', icon: 'coolantDrop' }
      ]

  const tray = document.createElement('div')
  tray.className = 'fps-skill-tray'

  const nodes = new Map()
  const gate = createDirtyGate()

  for (const s of list) {
    const cell = document.createElement('div')
    cell.className = 'fps-skill-slot'
    cell.dataset.ready = 'true'
    cell.dataset.skillId = s.id
    cell.title = s.label
    const wheel = document.createElement('span')
    wheel.className = 'fps-skill-wheel'
    wheel.appendChild(createSvgIcon('valveWheel', 62))
    const key = document.createElement('span')
    key.className = 'fps-skill-key'
    key.textContent = s.key
    const cd = document.createElement('span')
    cd.className = 'fps-skill-cd'
    cell.append(wheel, createSvgIcon(s.icon || 'skill', 34), key, cd)
    tray.appendChild(cell)
    nodes.set(s.id, { cell, cd, wheel })
  }
  root.appendChild(tray)

  function update(cooldowns = {}) {
    for (const [id, node] of nodes.entries()) {
      const entry = cooldowns[id]
      const rem = Math.max(0, Number(typeof entry === 'object' ? entry.remaining : entry ?? 0))
      const total = Math.max(0.001, Number(typeof entry === 'object' ? entry.total : 1))
      const bucket = rem > 0 ? rem.toFixed(1) : 'RDY'
      if (!gate.changed(id, `${bucket}|${Math.round((rem / total) * 24)}`)) continue
      node.cd.textContent = rem > 0 ? `${bucket}s` : ''
      node.cell.dataset.ready = rem > 0 ? 'false' : 'true'
      node.wheel.style.transform = `rotate(${Math.round((1 - rem / total) * 360)}deg)`
    }
  }

  return {
    el: tray,
    update,
    dispose() {
      tray.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 主菜单：底部武器卡条（真实 S03 武器缩略图）
// ---------------------------------------------------------------------------
export function createWeaponStrip({ root, weapons = [], onChange = () => {} } = {}) {
  ensureWidgetCss()
  const strip = document.createElement('div')
  strip.className = 'fps-weapon-strip'
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', 'Weapon loadout')

  const buttons = []
  let activeIdx = 0

  const sync = () => {
    buttons.forEach((b, i) => b.btn.setAttribute('aria-pressed', i === activeIdx ? 'true' : 'false'))
  }

  weapons.forEach((w, i) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'fps-wslot'
    btn.dataset.weaponIdx = String(i)
    const thumb = document.createElement('span')
    thumb.className = 'fps-wslot-thumb'
    if (w.thumb) thumb.style.backgroundImage = `url("${resolveUiAssetUrl(w.thumb)}")`
    const text = document.createElement('span')
    text.style.cssText = 'display:flex;flex-direction:column;gap:calc(var(--u) * 2);min-width:0;'
    const idx = document.createElement('span')
    idx.className = 'fps-wslot-idx'
    idx.textContent = `${String(i + 1).padStart(2, '0')} · ${w.slot || 'SLOT'}`
    const name = document.createElement('span')
    name.className = 'fps-wslot-name'
    name.textContent = w.name
    const sub = document.createElement('span')
    sub.className = 'fps-wslot-sub'
    sub.textContent = w.subLabel || ''
    text.append(idx, name, sub)
    btn.append(thumb, text)
    const handler = () => {
      activeIdx = i
      sync()
      onChange(i, w)
    }
    btn.addEventListener('click', handler)
    buttons.push({ btn, handler })
    strip.appendChild(btn)
  })

  sync()
  root.appendChild(strip)

  return {
    el: strip,
    setActive(idx, silent = false) {
      if (idx < 0 || idx >= buttons.length) return
      activeIdx = idx
      sync()
      if (!silent) onChange(idx, weapons[idx])
    },
    getActive: () => activeIdx,
    dispose() {
      for (const { btn, handler } of buttons) btn.removeEventListener('click', handler)
      strip.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 主菜单：右上大厅铭牌
// ---------------------------------------------------------------------------
export function createHallBadge({ root, code = 'HALL TH-07', name = 'TURBINE HALL', dim = '44m x 52m x 16m' } = {}) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-hall-badge'
  host.appendChild(createSvgIcon('pressureGauge', 44))
  const codeEl = document.createElement('div')
  codeEl.className = 'fps-hall-code'
  codeEl.textContent = code
  const nameEl = document.createElement('div')
  nameEl.className = 'fps-hall-name'
  nameEl.textContent = name
  const dimEl = document.createElement('div')
  dimEl.className = 'fps-hall-dim'
  dimEl.textContent = dim
  host.append(codeEl, nameEl, dimEl)
  root.appendChild(host)
  return {
    el: host,
    dispose() {
      host.remove()
    }
  }
}

// ---------------------------------------------------------------------------
// 主菜单：武器引线标注（对齐概念图右侧悬浮武器）
// 锚点以 1920×1080 设计坐标给出，由 menu_stage.js 的真实渲染逐武器标定
// ---------------------------------------------------------------------------
const CALLOUT_HOST_LEFT = 1240
// SVG 用户坐标原点（viewBox min-x/min-y = -10/-100，盒左上角 = 1436/458）
const CALLOUT_ORIGIN = { x: 1446, y: 558 }
const CALLOUT_LEAD_MAIN = { from: [1444, 600], elbow: [1508, 600] }
const CALLOUT_LEAD_TAG = { elbow: [1730, 596], end: [1748, 596] }
const CALLOUT_DEFAULT_ANCHOR = { dot1: [1600, 470], dot2: [1660, 370] }

export function createWeaponCallout({ root }) {
  ensureWidgetCss()
  const host = document.createElement('div')
  host.className = 'fps-callout'

  const svgNs = 'http://www.w3.org/2000/svg'
  const line = document.createElementNS(svgNs, 'svg')
  line.setAttribute('class', 'fps-callout-line')
  line.setAttribute('viewBox', '-10 -100 340 240')
  line.setAttribute('aria-hidden', 'true')

  const makePath = (stroke, width) => {
    const path = document.createElementNS(svgNs, 'path')
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', stroke)
    path.setAttribute('stroke-width', String(width))
    return path
  }
  const makeDot = (r, fill) => {
    const dot = document.createElementNS(svgNs, 'circle')
    dot.setAttribute('r', String(r))
    dot.setAttribute('fill', fill)
    return dot
  }
  const lead1 = makePath('rgba(242,234,216,0.85)', 1.6)
  const dot1 = makeDot(4.5, '#ffb347')
  const lead2 = makePath('rgba(242,234,216,0.75)', 1.4)
  const dot2 = makeDot(3.6, '#f2ead8')
  line.append(lead1, dot1, lead2, dot2)

  const name = document.createElement('div')
  name.className = 'fps-callout-name'
  name.textContent = 'MK-7 BALLAST'
  const sub = document.createElement('div')
  sub.className = 'fps-callout-sub'
  sub.textContent = 'ARC-RIVET RIFLE'
  const tag = document.createElement('div')
  tag.className = 'fps-callout-tag'
  tag.textContent = 'MK-7 / BALLAST'

  host.append(line, name, sub, tag)
  root.appendChild(host)

  const toLocal = ([x, y]) => [x - CALLOUT_ORIGIN.x, y - CALLOUT_ORIGIN.y]

  let currentAnchor = CALLOUT_DEFAULT_ANCHOR

  // 主引线起点跟随武器名实际右边缘（短名不留空档），菜单隐藏时回退到设计默认值
  function measureTextRight() {
    const hostRect = host.getBoundingClientRect()
    const nameRect = name.getBoundingClientRect()
    if (!hostRect.width || !nameRect.width) return null
    const u = Math.min(window.innerWidth / 1920, window.innerHeight / 1080) || 1
    return CALLOUT_HOST_LEFT + (nameRect.right - hostRect.left) / u
  }

  function applyAnchor(anchor) {
    currentAnchor = anchor
    const d1 = toLocal(anchor.dot1)
    const d2 = toLocal(anchor.dot2)
    const textRight = measureTextRight()
    const fromX = textRight === null ? CALLOUT_LEAD_MAIN.from[0] : Math.min(CALLOUT_LEAD_MAIN.elbow[0] - 24, textRight + 12)
    const f1 = toLocal([fromX, CALLOUT_LEAD_MAIN.from[1]])
    const e1 = toLocal(CALLOUT_LEAD_MAIN.elbow)
    const e2 = toLocal(CALLOUT_LEAD_TAG.elbow)
    const t2 = toLocal(CALLOUT_LEAD_TAG.end)
    lead1.setAttribute('d', `M${f1[0]} ${f1[1]} L${e1[0]} ${e1[1]} L${d1[0]} ${d1[1]}`)
    dot1.setAttribute('cx', String(d1[0]))
    dot1.setAttribute('cy', String(d1[1]))
    lead2.setAttribute('d', `M${d2[0]} ${d2[1]} L${e2[0]} ${e2[1]} L${t2[0]} ${t2[1]}`)
    dot2.setAttribute('cx', String(d2[0]))
    dot2.setAttribute('cy', String(d2[1]))
  }
  applyAnchor(CALLOUT_DEFAULT_ANCHOR)

  // 菜单从 display:none 变为可见时尺寸变化，重测引线起点
  let observer = null
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => applyAnchor(currentAnchor))
    observer.observe(name)
  }

  const gate = createDirtyGate()

  return {
    el: host,
    update({ name: nextName, subLabel, anchor } = {}) {
      let dirty = false
      if (nextName !== undefined && gate.changed('name', nextName)) {
        name.textContent = String(nextName)
        tag.textContent = String(nextName).replace(' ', ' / ')
        dirty = true
      }
      if (subLabel !== undefined && gate.changed('sub', subLabel)) {
        sub.textContent = String(subLabel)
        dirty = true
      }
      if (anchor && anchor.dot1 && anchor.dot2 && gate.changed('anchor', anchor.dot1.join() + '|' + anchor.dot2.join())) {
        currentAnchor = anchor
        dirty = true
      }
      if (dirty) applyAnchor(currentAnchor)
    },
    dispose() {
      observer?.disconnect()
      host.remove()
    }
  }
}
