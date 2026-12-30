/**
 * S05 Style-Native Custom Widgets — 《擒纵之雨 · ESCAPEMENT RAIN》
 *
 * 严守 `Prism-UI-Component-Standard.md` §3.4 七条红线：
 * 1. 全部 Canvas 2D 颜色通过 `getComputedStyle()` + `getThemeTokens()` 实时读取 `--h01-*` 语义变量（零硬编码旧色）；
 * 2. 零裸露 checkbox / radio / range / select 原生控件，全部交互走 `<button>` + aria-pressed；
 * 3. 零 Unicode 占位图标，全部为本套件同语言的 Canvas 2D 矢量笔触；
 * 4. 继承 H01 基准字体（Georgia / Palatino 衬线 + 等宽数字）；
 * 5. 继承斜切黄铜法兰 / 铆钉 / 珐琅 / 琥珀辉光语言，无简陋线框盒；
 * 6. 脏值门控：仅在数值或主题真正变化时重绘 Canvas（帧循环零冗余重绘）；
 * 7. 每个宿主挂载 `dataset.prismRepaint = '1'` 与 `_prismRepaint` 回调，支持实时换色重绘。
 *
 * 延展微件：
 * - createBrassPanel              切角黄铜暗玻璃托盘（1px 拉丝黄铜双细线 + 四角斜切托架，供套件组件内嵌）
 * - createMainspringDial          发条张力上弦表盘（发条游丝盘 + 崩塌倒计时）
 * - createRefractionSpectrograph  折光链能量波形条（翠绿 → 琥珀）
 * - createWeaponCadStrip          主页武器托盘（3 槽 CAD 轮廓卡，可点击切换）
 * - createWeaponCadCard           局内当前武器 CAD 轮廓
 * - createAmberAmmoReadout        暖琥珀辉光管主弹药读数（大号主弹药 + 次号备弹）
 * - createSkillIconOverlay        技能槽矢量图标（棱镜折射 / 齿轮锁定 / 沙漏刃）
 * - createWeaponCallouts          主页 3D 武器 1px 工程引线标注
 */

import { getThemeTokens } from 'ui-kits/H01@0.4.0'

const STYLE_ID = 's05-style-native-widgets'

const FALLBACK = Object.freeze({
  surface: '#231a12',
  surface2: '#140e0a',
  text: '#ede0c4',
  muted: '#a89574',
  accent: '#ff9e36',
  danger: '#d84434',
  good: '#28b57d',
  warn: '#ff9e36',
  border: '#b8914a',
  focus: '#ffd890'
})

const MONO_STACK = 'Consolas, "Courier New", monospace'

/* ------------------------------------------------------------------ theme + color utils */

function parseColor(value) {
  const raw = String(value || '').trim()
  const hex = /^#?([0-9a-f]{6})$/i.exec(raw)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(raw)
  if (rgb) return [Number(rgb[1]) | 0, Number(rgb[2]) | 0, Number(rgb[3]) | 0]
  return null
}

function rgbString(c, alpha = 1) {
  return `rgba(${c[0] | 0}, ${c[1] | 0}, ${c[2] | 0}, ${alpha})`
}

function mixColor(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/** 实时读取 H01 语义色变量（换色后调用 repaint() 立即重绘）。 */
export function readH01Tokens(el) {
  const cs = typeof getComputedStyle === 'function' && el ? getComputedStyle(el) : null
  const raw = name => (cs ? cs.getPropertyValue(name).trim() : '')
  const kit = typeof getThemeTokens === 'function' && el ? getThemeTokens(el) : null
  const pick = (varName, key) => raw(varName) || (kit && kit[key]) || FALLBACK[key]
  const tokens = {
    surface: pick('--h01-surface', 'surface'),
    surface2: pick('--h01-surface-2', 'surface2'),
    text: pick('--h01-text', 'text'),
    muted: pick('--h01-muted', 'muted'),
    accent: pick('--h01-accent', 'accent'),
    danger: pick('--h01-danger', 'danger'),
    good: pick('--h01-good', 'good'),
    warn: pick('--h01-warn', 'warn'),
    border: pick('--h01-border', 'border'),
    focus: pick('--h01-focus', 'focus')
  }
  tokens.rgb = {
    surface: parseColor(tokens.surface) || parseColor(FALLBACK.surface),
    surface2: parseColor(tokens.surface2) || parseColor(FALLBACK.surface2),
    text: parseColor(tokens.text) || parseColor(FALLBACK.text),
    muted: parseColor(tokens.muted) || parseColor(FALLBACK.muted),
    accent: parseColor(tokens.accent) || parseColor(FALLBACK.accent),
    danger: parseColor(tokens.danger) || parseColor(FALLBACK.danger),
    good: parseColor(tokens.good) || parseColor(FALLBACK.good),
    warn: parseColor(tokens.warn) || parseColor(FALLBACK.warn),
    border: parseColor(tokens.border) || parseColor(FALLBACK.border),
    focus: parseColor(tokens.focus) || parseColor(FALLBACK.focus)
  }
  tokens.fontFamily = (kit && kit.fontFamily) || 'Georgia, Palatino, "Times New Roman", serif'
  tokens.monoFont = (kit && kit.monoFont) || MONO_STACK
  return tokens
}

function setupCanvas(canvas, width, height, dpr) {
  const scale = Math.min(3, Math.max(1, dpr || 1))
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const bw = Math.max(1, Math.round(w * scale))
  const bh = Math.max(1, Math.round(h * scale))
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw
    canvas.height = bh
  }
  canvas.style.width = w + 'px'
  canvas.style.height = h + 'px'
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return ctx
}

/* ------------------------------------------------------------------ shared brass primitives */

function brassGradient(ctx, x0, y0, x1, y1, tokens) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1)
  const hi = mixColor(tokens.rgb.border, [255, 244, 214], 0.45)
  const mid = tokens.rgb.border
  const dark = mixColor(tokens.rgb.border, [12, 8, 5], 0.62)
  g.addColorStop(0, rgbString(hi))
  g.addColorStop(0.38, rgbString(mid))
  g.addColorStop(0.74, rgbString(dark))
  g.addColorStop(1, rgbString(mixColor(mid, hi, 0.35)))
  return g
}

function chamferPath(ctx, x, y, w, h, cut) {
  ctx.beginPath()
  ctx.moveTo(x + cut, y)
  ctx.lineTo(x + w - cut, y)
  ctx.lineTo(x + w, y + cut)
  ctx.lineTo(x + w, y + h - cut)
  ctx.lineTo(x + w - cut, y + h)
  ctx.lineTo(x + cut, y + h)
  ctx.lineTo(x, y + h - cut)
  ctx.lineTo(x, y + cut)
  ctx.closePath()
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.lineTo(x + w - rr, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr)
  ctx.lineTo(x + w, y + h - rr)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  ctx.lineTo(x + rr, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr)
  ctx.lineTo(x, y + rr)
  ctx.quadraticCurveTo(x, y, x + rr, y)
  ctx.closePath()
}

function rivet(ctx, x, y, r, tokens) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.12, x, y, r)
  g.addColorStop(0, rgbString(mixColor(tokens.rgb.border, [255, 246, 220], 0.6)))
  g.addColorStop(0.55, rgbString(tokens.rgb.border))
  g.addColorStop(1, rgbString(mixColor(tokens.rgb.border, [10, 7, 4], 0.72)))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = 'rgba(20, 14, 9, 0.78)'
  ctx.lineWidth = 0.85
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x - r * 0.55, y - r * 0.25)
  ctx.lineTo(x + r * 0.55, y + r * 0.25)
  ctx.strokeStyle = 'rgba(22, 15, 9, 0.7)'
  ctx.lineWidth = 0.75
  ctx.stroke()
}

/** H01 同语言的斜切黄铜法兰面板底（半透明铸铁底 + 黄铜描边 + 四角铆钉）。 */
function drawBrassPlate(ctx, x, y, w, h, tokens, { cut = 9, glow = 0 } = {}) {
  chamferPath(ctx, x, y, w, h, cut)
  const bg = ctx.createLinearGradient(x, y, x, y + h)
  bg.addColorStop(0, rgbString(mixColor(tokens.rgb.surface, [0, 0, 0], 0.18), 0.9))
  bg.addColorStop(0.55, rgbString(tokens.rgb.surface, 0.86))
  bg.addColorStop(1, rgbString(tokens.rgb.surface2, 0.92))
  ctx.fillStyle = bg
  ctx.fill()
  if (glow > 0) {
    ctx.save()
    chamferPath(ctx, x, y, w, h, cut)
    ctx.clip()
    const g = ctx.createRadialGradient(x + w * 0.5, y + h * 0.5, 4, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.62)
    g.addColorStop(0, rgbString(tokens.rgb.accent, 0.16 * glow))
    g.addColorStop(1, rgbString(tokens.rgb.accent, 0))
    ctx.fillStyle = g
    ctx.fillRect(x, y, w, h)
    ctx.restore()
  }
  chamferPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, cut)
  ctx.strokeStyle = brassGradient(ctx, x, y, x + w, y + h, tokens)
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.34)
  ctx.lineWidth = 0.8
  ctx.strokeRect(x + 5.5, y + 5.5, w - 11, h - 11)
  const r = 2.3
  rivet(ctx, x + 9, y + 9, r, tokens)
  rivet(ctx, x + w - 9, y + 9, r, tokens)
  rivet(ctx, x + 9, y + h - 9, r, tokens)
  rivet(ctx, x + w - 9, y + h - 9, r, tokens)
}

/**
 * 1px 拉丝黄铜切角框（透明内腔）：底色交给宿主 CSS（便于 backdrop-filter 生效），
 * 画布只负责 1px 外框 + 内侧氧化黄铜细线 + 四角斜切托架。
 */
function drawChamferFrame(ctx, w, h, tokens, { cut = 10, double = true, bracket = true, bracketLen = 0 } = {}) {
  const x = 0.5
  const y = 0.5
  const cw = w - 1
  const ch = h - 1
  ctx.save()
  ctx.lineJoin = 'miter'
  chamferPath(ctx, x, y, cw, ch, cut)
  ctx.strokeStyle = brassGradient(ctx, 0, 0, w, h, tokens)
  ctx.lineWidth = 1
  ctx.stroke()
  if (double) {
    chamferPath(ctx, x + 3.5, y + 3.5, cw - 7, ch - 7, Math.max(2, cut - 3))
    ctx.strokeStyle = rgbString(tokens.rgb.border, 0.24)
    ctx.lineWidth = 0.8
    ctx.stroke()
  }
  if (bracket) {
    const L = bracketLen || Math.min(26, Math.max(10, cut * 1.7))
    ctx.strokeStyle = rgbString(tokens.rgb.focus, 0.78)
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(x, y + cut + L)
    ctx.lineTo(x, y + cut)
    ctx.lineTo(x + cut, y)
    ctx.lineTo(x + cut + L, y)
    ctx.moveTo(x + cw - cut - L, y)
    ctx.lineTo(x + cw - cut, y)
    ctx.lineTo(x + cw, y + cut)
    ctx.lineTo(x + cw, y + cut + L)
    ctx.moveTo(x + cw, y + ch - cut - L)
    ctx.lineTo(x + cw, y + ch - cut)
    ctx.lineTo(x + cw - cut, y + ch)
    ctx.lineTo(x + cw - cut - L, y + ch)
    ctx.moveTo(x + cut + L, y + ch)
    ctx.lineTo(x + cut, y + ch)
    ctx.lineTo(x, y + ch - cut)
    ctx.lineTo(x, y + ch - cut - L)
    ctx.stroke()
  }
  ctx.restore()
}

/* ------------------------------------------------------------------ styles */

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = [
    '.s05-w { position: relative; display: block; pointer-events: none; }',
    '.s05-w > canvas { display: block; }',
    '.s05-panel { position: relative; display: block; pointer-events: none; --cut: 10px;',
    '  clip-path: polygon(var(--cut) 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, var(--cut) 100%, 0 calc(100% - var(--cut)), 0 var(--cut)); }',
    '.s05-panel > .s05-panel-frame { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; }',
    '.s05-panel > .s05-panel-body { position: relative; pointer-events: none; }',
    '.s05-panel--smoke { background: rgba(22, 16, 11, 0.76); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }',
    '.s05-panel--iron { background: rgba(20, 15, 10, 0.78); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }',
    '.s05-panel--glass { background: linear-gradient(180deg, rgba(30, 22, 15, 0.8) 0%, rgba(16, 11, 8, 0.84) 100%); -webkit-backdrop-filter: blur(5px); backdrop-filter: blur(5px); }',
    '.s05-cad-tray > .s05-panel-body { padding: 9px; }',
    '.s05-cad-strip { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }',
    '.s05-cad-card {',
    '  appearance: none; position: relative; display: grid; grid-template-rows: auto auto auto; gap: 2px;',
    '  padding: 6px 9px 8px; border: 1px solid rgba(184, 145, 74, 0.26); border-radius: 2px;',
    '  background: rgba(12, 9, 6, 0.56); color: var(--h01-text, #ede0c4); font: inherit; text-align: left;',
    '  cursor: pointer; pointer-events: auto; overflow: hidden;',
    '  transition: transform var(--h01-motion, 140ms) ease, border-color 140ms ease, box-shadow 140ms ease;',
    '}',
    '.s05-cad-card > canvas { display: block; width: 100%; height: auto; }',
    '.s05-cad-card:hover { transform: translateY(-2px); border-color: rgba(226, 193, 121, 0.6); }',
    '.s05-cad-card:focus-visible { outline: 2px solid var(--h01-focus, #ffd890); outline-offset: 2px; }',
    '.s05-cad-meta { display: flex; align-items: baseline; gap: 7px; padding: 3px 2px 0; white-space: nowrap; overflow: hidden; }',
    '.s05-cad-code { font-variant-numeric: tabular-nums; font-size: 10.5px; letter-spacing: 0.1em; color: var(--h01-muted, #a89574); font-family: ' + MONO_STACK + '; }',
    '.s05-cad-name { font-size: 11.5px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--h01-text, #ede0c4); font-family: ' + MONO_STACK + '; }',
    '.s05-cad-sub { font-size: 9.5px; letter-spacing: 0.08em; color: var(--h01-muted, #a89574); font-variant-numeric: tabular-nums; font-family: ' + MONO_STACK + '; padding: 0 2px; white-space: nowrap; overflow: hidden; }',
    '.s05-cad-card[aria-pressed="true"] {',
    '  border-color: rgba(102, 242, 178, 0.72);',
    '  background: linear-gradient(180deg, rgba(22, 44, 32, 0.66) 0%, rgba(12, 20, 15, 0.7) 100%);',
    '  box-shadow: inset 0 0 26px rgba(40, 181, 125, 0.2), inset 0 0 0 1px rgba(226, 193, 121, 0.34);',
    '}',
    '.s05-cad-card[aria-pressed="true"] .s05-cad-name { color: var(--h01-focus, #ffd890); }',
    '.s05-cad-card[aria-pressed="true"] .s05-cad-code { color: #66f2b2; }',
    '.s05-skill-frame { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px); }',
    '.s05-skill-frame > canvas { display: block; width: 100%; height: 100%; }',
    '.s05-skill-ico { position: absolute; left: 50%; top: 50%; width: 40px; height: 40px; margin: -20px 0 0 -20px; pointer-events: none; }',
    '.s05-skill-ico > canvas { display: block; width: 40px; height: 40px; }',
    '.s05-callouts { pointer-events: none; }',
    '.s05-callouts > canvas { display: block; }'
  ].join('\n')
  document.head.appendChild(style)
}

function mountHost(root, className) {
  const host = document.createElement('div')
  host.className = 's05-w ' + className
  host.dataset.prismRepaint = '1'
  root.appendChild(host)
  return host
}

/* ------------------------------------------------------------------ 0. 切角黄铜暗玻璃托盘 */

export function createBrassPanel({ root, width = null, height = null, cut = 10, fill = 'smoke', className = '', dpr = 1, frame = {} }) {
  ensureStyles()
  const host = document.createElement('div')
  host.className = 's05-panel s05-panel--' + fill + (className ? ' ' + className : '')
  host.dataset.prismRepaint = '1'
  host.style.setProperty('--cut', cut + 'px')
  if (width != null) host.style.width = width + 'px'
  if (height != null) host.style.height = height + 'px'
  const canvas = document.createElement('canvas')
  canvas.className = 's05-panel-frame'
  canvas.setAttribute('aria-hidden', 'true')
  const body = document.createElement('div')
  body.className = 's05-panel-body'
  host.append(canvas, body)
  root.appendChild(host)

  let tokens = readH01Tokens(host)
  let lastW = 0
  let lastH = 0

  function paint(force) {
    const w = Math.round(host.offsetWidth || width || 0)
    const h = Math.round(host.offsetHeight || height || 0)
    if (w < 8 || h < 8) return
    if (!force && w === lastW && h === lastH) return
    lastW = w
    lastH = h
    const ctx = setupCanvas(canvas, w, h, dpr)
    if (!ctx) return
    drawChamferFrame(ctx, w, h, tokens, { cut, ...frame })
  }

  function repaint() {
    tokens = readH01Tokens(host)
    paint(true)
  }

  host._prismRepaint = repaint
  paint(true)

  let ro = null
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => paint(false))
    ro.observe(host)
  }

  function dispose() {
    if (ro) ro.disconnect()
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, body, canvas, repaint, refresh: () => paint(false), dispose }
}

/* ------------------------------------------------------------------ 1. 发条张力上弦表盘 */

const DIAL_W = 268
const DIAL_H = 78

function drawMainspringDial(canvas, state, tokens, dpr) {
  const ctx = setupCanvas(canvas, DIAL_W, DIAL_H, dpr)
  if (!ctx) return
  drawBrassPlate(ctx, 0.5, 0.5, DIAL_W - 1, DIAL_H - 1, tokens, { cut: 10, glow: state.critical ? 0.8 : 0.25 })

  const cx = 40
  const cy = DIAL_H / 2
  const r = 28
  const ratio = Math.max(0, Math.min(1, state.ratio))
  const tone = state.critical ? tokens.rgb.danger : tokens.rgb.accent

  // 奶油珐琅表盘 + 黄铜外圈
  ctx.beginPath()
  ctx.arc(cx, cy, r + 3.4, 0, Math.PI * 2)
  ctx.fillStyle = brassGradient(ctx, cx - r, cy - r, cx + r, cy + r, tokens)
  ctx.fill()
  ctx.strokeStyle = 'rgba(18, 12, 8, 0.85)'
  ctx.lineWidth = 1
  ctx.stroke()

  const face = ctx.createRadialGradient(cx - 6, cy - 7, 3, cx, cy, r)
  face.addColorStop(0, rgbString(mixColor(tokens.rgb.text, [255, 255, 255], 0.35)))
  face.addColorStop(0.7, rgbString(tokens.rgb.text))
  face.addColorStop(1, rgbString(mixColor(tokens.rgb.text, [40, 28, 16], 0.35)))
  ctx.beginPath()
  ctx.arc(cx, cy, r - 0.6, 0, Math.PI * 2)
  ctx.fillStyle = face
  ctx.fill()

  // 刻度
  ctx.save()
  ctx.translate(cx, cy)
  for (let i = 0; i <= 20; i += 1) {
    const a = Math.PI * 0.75 + (Math.PI * 1.5 * i) / 20
    const major = i % 5 === 0
    ctx.strokeStyle = i / 20 > 0.8 ? rgbString(tokens.rgb.danger, 0.9) : 'rgba(38, 27, 18, 0.85)'
    ctx.lineWidth = major ? 1.5 : 0.8
    ctx.beginPath()
    ctx.moveTo(Math.cos(a) * (r - (major ? 9 : 6)), Math.sin(a) * (r - (major ? 9 : 6)))
    ctx.lineTo(Math.cos(a) * (r - 2.5), Math.sin(a) * (r - 2.5))
    ctx.stroke()
  }
  ctx.restore()

  // 发条游丝：圈数随张力收紧
  const turns = 2.2 + ratio * 2.6
  ctx.beginPath()
  for (let i = 0; i <= 96; i += 1) {
    const t = i / 96
    const a = t * turns * Math.PI * 2
    const rad = 3 + t * (r - 12)
    const x = cx + Math.cos(a) * rad
    const y = cy + Math.sin(a) * rad
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.strokeStyle = rgbString(tone, 0.92)
  ctx.lineWidth = 1.5
  ctx.stroke()

  // 指针
  const pa = Math.PI * 0.75 + Math.PI * 1.5 * ratio
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(pa)
  ctx.fillStyle = state.critical ? rgbString(tokens.rgb.danger) : 'rgba(46, 29, 17, 0.95)'
  ctx.beginPath()
  ctx.moveTo(-6, -1.8)
  ctx.lineTo(r - 8, 0)
  ctx.lineTo(-6, 1.8)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
  ctx.beginPath()
  ctx.arc(cx, cy, 3.2, 0, Math.PI * 2)
  ctx.fillStyle = rgbString(tokens.rgb.border)
  ctx.fill()
  ctx.strokeStyle = 'rgba(20, 14, 9, 0.85)'
  ctx.lineWidth = 0.8
  ctx.stroke()

  // 右侧读数
  const tx = 82
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = rgbString(tokens.rgb.muted)
  ctx.font = '600 9.5px ' + tokens.monoFont
  ctx.fillText('MAINSPRING TENSION · 发条张力', tx, 24)

  ctx.fillStyle = rgbString(state.critical ? tokens.rgb.danger : tokens.rgb.text)
  ctx.font = '700 26px ' + tokens.fontFamily
  ctx.fillText(state.clock, tx, 51)

  ctx.fillStyle = rgbString(tokens.rgb.muted)
  ctx.font = '600 10px ' + tokens.monoFont
  ctx.textAlign = 'right'
  ctx.fillText(Math.round(ratio * 100) + '%', DIAL_W - 14, 51)

  // 张力条
  const bx = tx
  const by = 60
  const bw = DIAL_W - 14 - tx
  ctx.fillStyle = rgbString(tokens.rgb.surface2, 0.95)
  ctx.fillRect(bx, by, bw, 6)
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.6)
  ctx.lineWidth = 0.8
  ctx.strokeRect(bx + 0.4, by + 0.4, bw - 0.8, 5.2)
  const fill = ctx.createLinearGradient(bx, 0, bx + bw, 0)
  fill.addColorStop(0, rgbString(mixColor(tone, [0, 0, 0], 0.35)))
  fill.addColorStop(1, rgbString(tone))
  ctx.fillStyle = fill
  ctx.fillRect(bx + 1, by + 1, Math.max(0, (bw - 2) * ratio), 4)
  ctx.fillStyle = rgbString(tokens.rgb.focus)
  ctx.fillRect(bx + 1 + Math.max(0, (bw - 2) * ratio) - 1, by - 1, 2, 8)
}

export function createMainspringDial({ root, dpr = 1 }) {
  ensureStyles()
  const host = mountHost(root, 's05-mainspring')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '发条张力上弦表盘')
  host.appendChild(canvas)

  let tokens = readH01Tokens(host)
  let state = { remainMs: 0, totalMs: 1, ratio: 0, clock: '00:00', critical: false }
  let lastWhole = -1
  let lastTotal = -1
  let lastCrit = -1

  function paint() {
    drawMainspringDial(canvas, state, tokens, dpr)
  }

  function repaint() {
    tokens = readH01Tokens(host)
    paint()
  }

  host._prismRepaint = repaint

  function update(patch = {}) {
    const totalMs = Math.max(1, patch.totalMs ?? state.totalMs)
    const remainMs = Math.max(0, patch.remainMs ?? state.remainMs)
    const ratio = Math.max(0, Math.min(1, remainMs / totalMs))
    const whole = Math.ceil(remainMs / 1000)
    const totalSec = Math.round(totalMs / 1000)
    const crit = ratio < 0.25 ? 1 : 0
    if (whole === lastWhole && totalSec === lastTotal && crit === lastCrit) return
    lastWhole = whole
    lastTotal = totalSec
    lastCrit = crit
    const mm = String(Math.floor(whole / 60)).padStart(2, '0')
    const ss = String(whole % 60).padStart(2, '0')
    state = { remainMs, totalMs, ratio, clock: mm + ':' + ss, critical: ratio < 0.25 }
    paint()
  }

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, update, repaint, dispose }
}

/* ------------------------------------------------------------------ 2. 折光链能量波形条 */

const SPEC_W = 330
const SPEC_H = 30

function drawSpectrograph(canvas, state, tokens, dpr) {
  const ctx = setupCanvas(canvas, SPEC_W, SPEC_H, dpr)
  if (!ctx) return
  const x0 = 9
  const x1 = SPEC_W - 9
  const span = x1 - x0
  const midY = 8
  const capW = 7
  const capH = 14

  // 两端斜切黄铜端帽
  ctx.fillStyle = brassGradient(ctx, 0, midY - capH / 2, 0, midY + capH / 2, tokens)
  ctx.beginPath()
  ctx.moveTo(x0 - capW, midY - capH / 2)
  ctx.lineTo(x0, midY - capH / 2)
  ctx.lineTo(x0 + 3, midY)
  ctx.lineTo(x0, midY + capH / 2)
  ctx.lineTo(x0 - capW, midY + capH / 2)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(x1 + capW, midY - capH / 2)
  ctx.lineTo(x1, midY - capH / 2)
  ctx.lineTo(x1 - 3, midY)
  ctx.lineTo(x1, midY + capH / 2)
  ctx.lineTo(x1 + capW, midY + capH / 2)
  ctx.closePath()
  ctx.fill()

  // 轨道底
  ctx.fillStyle = rgbString(tokens.rgb.surface2, 0.88)
  ctx.fillRect(x0, midY - 4, span, 8)
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.5)
  ctx.lineWidth = 0.8
  ctx.strokeRect(x0 + 0.4, midY - 3.6, span - 0.8, 7.2)

  // 充能填充（翠绿 → 琥珀）
  const fill = ctx.createLinearGradient(x0, 0, x0 + span, 0)
  fill.addColorStop(0, rgbString(tokens.rgb.good, 0.92))
  fill.addColorStop(0.6, rgbString(mixColor(tokens.rgb.good, tokens.rgb.focus, 0.5), 0.92))
  fill.addColorStop(1, rgbString(tokens.rgb.accent, 0.96))
  ctx.fillStyle = fill
  ctx.fillRect(x0 + 1, midY - 3, Math.max(0, span * state.charge - 2), 6)

  // 能量波形
  ctx.beginPath()
  const steps = 64
  const amp = 1.4 + state.charge * 3.2
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const x = x0 + span * t
    const env = Math.sin(t * Math.PI)
    const y = midY + Math.sin(t * 24 + state.phase) * amp * env
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.strokeStyle = rgbString(tokens.rgb.focus, state.active ? 0.95 : 0.62)
  ctx.lineWidth = 1
  ctx.stroke()

  // 折光段刻度
  for (let s = 1; s <= 2; s += 1) {
    const sx = x0 + (span * s) / 3
    ctx.fillStyle = state.segments >= s ? rgbString(tokens.rgb.focus) : rgbString(tokens.rgb.border, 0.6)
    ctx.fillRect(sx - 0.75, midY - 6, 1.5, 12)
  }

  // 微标：衬线体 + 柔边暗衬板，保证在亮金地面高光上依然可读
  ctx.save()
  ctx.font = '600 9.5px ' + tokens.fontFamily
  if ('letterSpacing' in ctx) ctx.letterSpacing = '1px'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const labelW = ctx.measureText('REFRACTION CHAIN').width
  const plateW = labelW + 22
  const plateX = SPEC_W / 2 - plateW / 2
  const plate = ctx.createLinearGradient(plateX, 0, plateX + plateW, 0)
  plate.addColorStop(0, 'rgba(8, 6, 4, 0)')
  plate.addColorStop(0.2, 'rgba(8, 6, 4, 0.7)')
  plate.addColorStop(0.8, 'rgba(8, 6, 4, 0.7)')
  plate.addColorStop(1, 'rgba(8, 6, 4, 0)')
  ctx.fillStyle = plate
  ctx.fillRect(plateX, SPEC_H - 13, plateW, 11)
  ctx.shadowColor = 'rgba(6, 4, 2, 0.92)'
  ctx.shadowBlur = 3
  ctx.fillStyle = rgbString(mixColor(tokens.rgb.text, tokens.rgb.muted, 0.18), 0.98)
  ctx.fillText('REFRACTION CHAIN', SPEC_W / 2, SPEC_H - 4)
  ctx.restore()
}

export function createRefractionSpectrograph({ root, dpr = 1 }) {
  ensureStyles()
  const host = mountHost(root, 's05-spectrograph')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '折光链能量波形条')
  host.appendChild(canvas)

  let tokens = readH01Tokens(host)
  let state = { charge: 0, segments: 0, active: false, phase: 0 }
  let lastCharge = -1
  let lastSegments = -1
  let lastActive = -1
  let lastPhase = -1

  function paint() {
    drawSpectrograph(canvas, state, tokens, dpr)
  }

  function repaint() {
    tokens = readH01Tokens(host)
    paint()
  }

  host._prismRepaint = repaint

  function update(patch = {}) {
    const charge = Math.max(0, Math.min(1, patch.charge ?? state.charge))
    const segments = Math.max(0, Math.min(2, patch.segments ?? state.segments))
    const active = patch.active ?? state.active
    const phase = patch.phase ?? state.phase
    const chargeBucket = Math.round(charge * 50)
    const phaseBucket = Math.round(phase * 8)
    const activeFlag = active ? 1 : 0
    if (chargeBucket === lastCharge && segments === lastSegments && activeFlag === lastActive && phaseBucket === lastPhase) return
    lastCharge = chargeBucket
    lastSegments = segments
    lastActive = activeFlag
    lastPhase = phaseBucket
    state = { charge, segments, active, phase }
    paint()
  }

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, update, repaint, dispose }
}

/* ------------------------------------------------------------------ 3. CAD 武器轮廓矢量卡 */

const CAD_SHAPES = {
  prism: {
    lines: [
      [[0.02, 0.42], [0.02, 0.52]],
      [[0.02, 0.42], [0.30, 0.40], [0.30, 0.54], [0.02, 0.52]],
      [[0.10, 0.40], [0.12, 0.36], [0.16, 0.36], [0.18, 0.40]],
      [[0.30, 0.40], [0.34, 0.34], [0.60, 0.34], [0.64, 0.40], [0.64, 0.56], [0.56, 0.60], [0.34, 0.60], [0.30, 0.54]],
      [[0.56, 0.60], [0.60, 0.80], [0.70, 0.82], [0.72, 0.76], [0.66, 0.58]],
      [[0.64, 0.40], [0.90, 0.36], [0.96, 0.42], [0.95, 0.54], [0.72, 0.58], [0.64, 0.56]],
      [[0.46, 0.60], [0.48, 0.66], [0.54, 0.66], [0.56, 0.60]],
      [[0.60, 0.34], [0.62, 0.30], [0.66, 0.31], [0.64, 0.36]]
    ],
    accent: [
      [[0.36, 0.47], [0.42, 0.38], [0.48, 0.47], [0.42, 0.56], [0.36, 0.47]],
      [[0.42, 0.38], [0.42, 0.56]]
    ],
    circles: [{ x: 0.55, y: 0.47, r: 0.042 }, { x: 0.55, y: 0.47, r: 0.015 }]
  },
  nailer: {
    lines: [
      [[0.02, 0.43], [0.02, 0.51]],
      [[0.02, 0.43], [0.34, 0.42], [0.34, 0.52], [0.02, 0.51]],
      [[0.08, 0.42], [0.08, 0.52]],
      [[0.13, 0.42], [0.13, 0.52]],
      [[0.18, 0.42], [0.18, 0.52]],
      [[0.23, 0.42], [0.23, 0.52]],
      [[0.28, 0.42], [0.28, 0.52]],
      [[0.34, 0.42], [0.38, 0.36], [0.66, 0.36], [0.70, 0.42], [0.70, 0.56], [0.36, 0.58], [0.34, 0.52]],
      [[0.40, 0.58], [0.44, 0.84], [0.52, 0.84], [0.50, 0.58]],
      [[0.58, 0.57], [0.62, 0.80], [0.70, 0.78], [0.68, 0.56]],
      [[0.70, 0.42], [0.90, 0.40], [0.93, 0.46], [0.92, 0.52], [0.70, 0.56]],
      [[0.66, 0.36], [0.68, 0.31], [0.72, 0.32], [0.70, 0.38]]
    ],
    accent: [[[0.44, 0.47], [0.58, 0.47]]],
    circles: [{ x: 0.51, y: 0.47, r: 0.052 }, { x: 0.51, y: 0.47, r: 0.019 }]
  },
  blade: {
    lines: [
      [[0.02, 0.50], [0.20, 0.42], [0.68, 0.46], [0.72, 0.50], [0.68, 0.54], [0.20, 0.58], [0.02, 0.50]],
      [[0.12, 0.50], [0.66, 0.50]],
      [[0.72, 0.38], [0.78, 0.38], [0.78, 0.62], [0.72, 0.62], [0.72, 0.38]],
      [[0.78, 0.44], [0.92, 0.45], [0.92, 0.55], [0.78, 0.56]],
      [[0.86, 0.45], [0.86, 0.55]],
      [[0.80, 0.44], [0.80, 0.56]]
    ],
    accent: [
      [[0.20, 0.42], [0.30, 0.50], [0.20, 0.58]],
      [[0.30, 0.50], [0.68, 0.50]]
    ],
    circles: [{ x: 0.955, y: 0.50, r: 0.032 }]
  }
}

function cadBounds(shape) {
  let x0 = 1
  let y0 = 1
  let x1 = 0
  let y1 = 0
  const eat = pt => {
    if (pt[0] < x0) x0 = pt[0]
    if (pt[0] > x1) x1 = pt[0]
    if (pt[1] < y0) y0 = pt[1]
    if (pt[1] > y1) y1 = pt[1]
  }
  for (const line of shape.lines) for (const pt of line) eat(pt)
  for (const line of shape.accent || []) for (const pt of line) eat(pt)
  for (const c of shape.circles || []) {
    eat([c.x - c.r, c.y - c.r])
    eat([c.x + c.r, c.y + c.r])
  }
  return [x0, y0, x1, y1]
}

function drawWeaponCad(canvas, state, tokens, dpr) {
  const w = state.width
  const h = state.height
  const ctx = setupCanvas(canvas, w, h, dpr)
  if (!ctx) return
  const shape = CAD_SHAPES[state.weaponId] || CAD_SHAPES.prism
  const box = cadBounds(shape)
  const padX = state.padX == null ? 8 : state.padX
  const padY = state.padY == null ? 6 : state.padY
  const bw = box[2] - box[0]
  const bh = box[3] - box[1]
  const scale = Math.min((w - padX * 2) / bw, (h - padY * 2) / bh)
  const ox = (w - bw * scale) / 2 - box[0] * scale
  const oy = (h - bh * scale) / 2 - box[1] * scale
  const px = x => ox + x * scale
  const py = y => oy + y * scale

  // CAD 辅助线：中心十字 + 底部尺寸标注（极淡，不抢轮廓）
  const cx = px((box[0] + box[2]) / 2)
  const cy = py((box[1] + box[3]) / 2)
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.2)
  ctx.lineWidth = 0.7
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(cx, 2)
  ctx.lineTo(cx, h - 2)
  ctx.moveTo(2, cy)
  ctx.lineTo(w - 2, cy)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.strokeStyle = rgbString(tokens.rgb.muted, 0.5)
  ctx.lineWidth = 0.8
  const dimY = h - 2.5
  ctx.beginPath()
  ctx.moveTo(px(box[0]), dimY)
  ctx.lineTo(px(box[2]), dimY)
  ctx.moveTo(px(box[0]), dimY - 2.5)
  ctx.lineTo(px(box[0]), dimY + 2.5)
  ctx.moveTo(px(box[2]), dimY - 2.5)
  ctx.lineTo(px(box[2]), dimY + 2.5)
  ctx.stroke()

  // 轮廓主线
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = rgbString(mixColor(tokens.rgb.text, tokens.rgb.border, 0.3), 0.96)
  ctx.lineWidth = state.lineWidth || 1.35
  for (const line of shape.lines) {
    ctx.beginPath()
    line.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(px(pt[0]), py(pt[1]))
      else ctx.lineTo(px(pt[0]), py(pt[1]))
    })
    ctx.stroke()
  }
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.95)
  ctx.lineWidth = 1.1
  for (const c of shape.circles) {
    ctx.beginPath()
    ctx.arc(px(c.x), py(c.y), c.r * scale, 0, Math.PI * 2)
    ctx.stroke()
  }
  // 折光晶体 / 游丝高亮（翠绿辉光）
  ctx.save()
  ctx.shadowColor = rgbString(tokens.rgb.good, 0.8)
  ctx.shadowBlur = 7
  ctx.strokeStyle = rgbString(mixColor(tokens.rgb.good, [180, 255, 220], 0.55), 0.98)
  ctx.lineWidth = 1.25
  for (const line of shape.accent || []) {
    ctx.beginPath()
    line.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(px(pt[0]), py(pt[1]))
      else ctx.lineTo(px(pt[0]), py(pt[1]))
    })
    ctx.stroke()
  }
  ctx.restore()
}

function createCadCanvas() {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  return canvas
}

/** 主页：切角黄铜暗玻璃托盘内的 3 槽可点击 CAD 武器轮廓卡（选中态翠绿-黄铜细边 + 内辉光）。 */
export function createWeaponCadStrip({ root, weapons, selectedId, dpr = 1, onSelect, width = 664 }) {
  ensureStyles()
  const host = mountHost(root, 's05-cad-strip-host')
  const panel = createBrassPanel({ root: host, width, cut: 12, fill: 'iron', className: 's05-cad-tray', dpr })
  const strip = document.createElement('div')
  strip.className = 's05-cad-strip'
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', '武器槽位预选')
  panel.body.appendChild(strip)

  let tokens = readH01Tokens(host)
  let current = selectedId || weapons[0]?.id
  const cards = []

  function paintCard(card) {
    drawWeaponCad(
      card.canvas,
      { width: 186, height: 78, weaponId: card.weapon.id, lineWidth: 1.4 },
      tokens,
      dpr
    )
  }

  for (const weapon of weapons) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 's05-cad-card'
    button.dataset.weaponId = weapon.id
    const canvas = createCadCanvas()
    const meta = document.createElement('span')
    meta.className = 's05-cad-meta'
    const code = document.createElement('span')
    code.className = 's05-cad-code'
    code.textContent = weapon.code
    const name = document.createElement('span')
    name.className = 's05-cad-name'
    name.textContent = weapon.cardTitle || weapon.name
    meta.append(code, name)
    const sub = document.createElement('span')
    sub.className = 's05-cad-sub'
    sub.textContent = weapon.cardSub || weapon.spec
    button.append(canvas, meta, sub)
    button.addEventListener('click', () => {
      if (current === weapon.id) return
      current = weapon.id
      sync()
      if (typeof onSelect === 'function') onSelect(weapon.id, weapon)
    })
    strip.appendChild(button)
    cards.push({ weapon, button, canvas })
  }

  function sync() {
    for (const card of cards) {
      const on = card.weapon.id === current
      card.button.setAttribute('aria-pressed', on ? 'true' : 'false')
      card.button.dataset.sel = on ? 'true' : 'false'
      paintCard(card)
    }
  }

  function repaint() {
    tokens = readH01Tokens(host)
    sync()
  }

  host._prismRepaint = repaint
  panel.repaint()
  sync()

  function update(patch = {}) {
    if (patch.selectedId && patch.selectedId !== current) {
      current = patch.selectedId
      sync()
    }
  }

  function dispose() {
    delete host._prismRepaint
    panel.dispose()
    host.remove()
  }

  return { element: host, update, repaint, dispose, getSelected: () => current }
}

/** 局内：武器托盘左侧的当前武器 CAD 轮廓（只读，无边框，底色由托盘提供）。 */
export function createWeaponCadCard({ root, weapons, dpr = 1, width = 168, height = 76 }) {
  ensureStyles()
  const host = mountHost(root, 's05-cad-single')
  const canvas = createCadCanvas()
  host.appendChild(canvas)

  let tokens = readH01Tokens(host)
  let weapon = weapons[0]
  let lastId = ''

  function paint() {
    drawWeaponCad(canvas, { width, height, weaponId: weapon.id, lineWidth: 1.3, padX: 6, padY: 8 }, tokens, dpr)
  }

  function repaint() {
    tokens = readH01Tokens(host)
    paint()
  }

  host._prismRepaint = repaint

  function update(patch = {}) {
    const id = patch.weaponId || weapon.id
    if (id === lastId) return
    lastId = id
    weapon = weapons.find(w => w.id === id) || weapons[0]
    paint()
  }

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, update, repaint, dispose }
}

/* ------------------------------------------------------------------ 4. 暖琥珀辉光管主弹药读数 */

const AMMO_W = 160
const AMMO_H = 88

function drawAmmoReadout(canvas, state, tokens, dpr) {
  const ctx = setupCanvas(canvas, AMMO_W, AMMO_H, dpr)
  if (!ctx) return
  const amber = tokens.rgb.accent
  const hot = tokens.rgb.focus
  const tx = 2
  const ty = 17
  const tw = 100
  const th = 66

  // 微标：弹仓 / 容量
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.font = '600 9px ' + tokens.monoFont
  ctx.fillStyle = rgbString(tokens.rgb.muted)
  ctx.fillText(state.caption, 3, 11)
  ctx.textAlign = 'right'
  ctx.fillStyle = rgbString(state.danger ? tokens.rgb.danger : tokens.rgb.muted)
  ctx.fillText(state.note, tw + 2, 11)

  // 辉光管玻璃壳
  const tube = ctx.createLinearGradient(0, ty, 0, ty + th)
  tube.addColorStop(0, rgbString(mixColor(amber, [24, 12, 4], 0.8), 0.74))
  tube.addColorStop(1, rgbString(mixColor(amber, [10, 5, 2], 0.9), 0.84))
  roundRectPath(ctx, tx + 0.5, ty + 0.5, tw - 1, th - 1, 5)
  ctx.fillStyle = tube
  ctx.fill()
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.66)
  ctx.lineWidth = 1
  ctx.stroke()
  // 灯丝
  ctx.strokeStyle = rgbString(amber, 0.34)
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(tx + 12, ty + 7)
  ctx.lineTo(tx + tw - 12, ty + 7)
  ctx.moveTo(tx + 12, ty + th - 7)
  ctx.lineTo(tx + tw - 12, ty + th - 7)
  ctx.stroke()

  // 主弹药（大号亮琥珀 + 辉光）
  ctx.save()
  ctx.shadowColor = rgbString(amber, 0.9)
  ctx.shadowBlur = 16
  ctx.font = '700 46px ' + tokens.fontFamily
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const grad = ctx.createLinearGradient(0, ty + 8, 0, ty + th - 8)
  grad.addColorStop(0, rgbString(hot))
  grad.addColorStop(0.55, rgbString(amber))
  grad.addColorStop(1, rgbString(mixColor(amber, [120, 40, 8], 0.32)))
  ctx.fillStyle = grad
  ctx.fillText(state.mainText, tx + tw / 2, ty + th - 13)
  ctx.restore()

  // 备弹（次号）
  ctx.save()
  ctx.shadowColor = rgbString(amber, 0.6)
  ctx.shadowBlur = 9
  ctx.font = '700 24px ' + tokens.fontFamily
  ctx.textAlign = 'left'
  ctx.fillStyle = rgbString(mixColor(amber, hot, 0.22))
  ctx.fillText(state.reserveText, tx + tw + 8, ty + th - 13)
  ctx.restore()
  ctx.strokeStyle = rgbString(tokens.rgb.border, 0.42)
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(tx + tw + 4, ty + 10)
  ctx.lineTo(tx + tw + 4, ty + th - 8)
  ctx.stroke()
}

export function createAmberAmmoReadout({ root, dpr = 1 }) {
  ensureStyles()
  const host = mountHost(root, 's05-ammo-read')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '辉光管主弹药读数')
  host.appendChild(canvas)

  let tokens = readH01Tokens(host)
  let state = { caption: '0/0', note: '', mainText: '00', reserveText: '00', danger: false }
  let lastKey = ''

  function paint() {
    drawAmmoReadout(canvas, state, tokens, dpr)
    canvas.setAttribute('aria-label', '弹药 ' + state.caption + ' · 主弹药 ' + state.mainText + ' · 备弹 ' + state.reserveText)
  }

  function repaint() {
    tokens = readH01Tokens(host)
    paint()
  }

  host._prismRepaint = repaint
  paint()

  function update(patch = {}) {
    const key = [patch.caption, patch.note, patch.mainText, patch.reserveText, patch.danger ? 1 : 0].join('|')
    if (key === lastKey) return
    lastKey = key
    state = {
      caption: patch.caption ?? state.caption,
      note: patch.note ?? state.note,
      mainText: patch.mainText ?? state.mainText,
      reserveText: patch.reserveText ?? state.reserveText,
      danger: !!patch.danger
    }
    paint()
  }

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, update, repaint, dispose }
}

/* ------------------------------------------------------------------ 5. 技能槽矢量图标 */

const ICON_SIZE = 40

function drawSkillIcon(canvas, kind, tokens, dpr) {
  const ctx = setupCanvas(canvas, ICON_SIZE, ICON_SIZE, dpr)
  if (!ctx) return
  const line = rgbString(mixColor(tokens.rgb.text, tokens.rgb.border, 0.35), 0.96)
  const brass = rgbString(tokens.rgb.border, 0.95)
  const hot = rgbString(tokens.rgb.focus, 0.95)
  const emerald = rgbString(mixColor(tokens.rgb.good, [180, 255, 220], 0.5), 0.95)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const poly = (pts, close) => {
    ctx.beginPath()
    pts.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(pt[0], pt[1])
      else ctx.lineTo(pt[0], pt[1])
    })
    if (close) ctx.closePath()
    ctx.stroke()
  }

  if (kind === 'prism') {
    // 入射光束
    ctx.strokeStyle = line
    ctx.lineWidth = 1.3
    poly([[3, 25], [14, 21]], false)
    poly([[3, 19], [13, 17]], false)
    // 棱镜
    ctx.strokeStyle = brass
    ctx.lineWidth = 1.5
    poly([[19, 6], [31, 32], [9, 32]], true)
    // 折光三束（翠绿 → 琥珀）
    ctx.strokeStyle = emerald
    ctx.lineWidth = 1.3
    poly([[24, 18], [38, 12]], false)
    ctx.strokeStyle = hot
    poly([[26, 22], [38, 20]], false)
    ctx.strokeStyle = rgbString(tokens.rgb.accent, 0.95)
    poly([[28, 26], [38, 28]], false)
    return
  }

  if (kind === 'gearlock') {
    // 齿轮
    const cx = 20
    const cy = 19
    const ro = 15
    const ri = 11.5
    ctx.strokeStyle = brass
    ctx.lineWidth = 1.4
    ctx.beginPath()
    const teeth = 8
    for (let i = 0; i < teeth * 4; i += 1) {
      const a = (i / (teeth * 4)) * Math.PI * 2
      const r = i % 4 < 2 ? ro : ri
      const x = cx + Math.cos(a) * r
      const y = cy + Math.sin(a) * r
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.stroke()
    // 锁芯
    ctx.strokeStyle = hot
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.arc(cx, cy - 1.5, 3.4, 0, Math.PI * 2)
    ctx.stroke()
    poly([[cx - 2.6, cy + 1.2], [cx - 3.4, cy + 7], [cx + 3.4, cy + 7], [cx + 2.6, cy + 1.2]], false)
    return
  }

  // 沙漏刃
  ctx.strokeStyle = brass
  ctx.lineWidth = 1.4
  poly([[11, 6], [29, 6], [29, 8.5], [22, 20], [29, 31.5], [29, 34], [11, 34], [11, 31.5], [18, 20], [11, 8.5]], true)
  ctx.strokeStyle = emerald
  ctx.lineWidth = 1.1
  poly([[15, 30], [20, 24], [25, 30]], false)
  ctx.strokeStyle = hot
  ctx.lineWidth = 1.5
  poly([[6, 31], [34, 9]], false)
}

/** 技能槽切角暗玻璃底框：画布绘制（零 clip-path），让槽内键帽可自由溢出到槽外。 */
export function createSkillSlotFrame({ root, size = 58, cut = 9, dpr = 1 }) {
  ensureStyles()
  const host = document.createElement('div')
  host.className = 's05-skill-frame'
  host.dataset.prismRepaint = '1'
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)
  root.appendChild(host)

  let tokens = readH01Tokens(host)

  function paint() {
    const ctx = setupCanvas(canvas, size, size, dpr)
    if (!ctx) return
    chamferPath(ctx, 0.5, 0.5, size - 1, size - 1, cut)
    const bg = ctx.createLinearGradient(0, 0, 0, size)
    bg.addColorStop(0, rgbString(mixColor(tokens.rgb.surface, [0, 0, 0], 0.08), 0.95))
    bg.addColorStop(1, rgbString(tokens.rgb.surface2, 0.97))
    ctx.fillStyle = bg
    ctx.fill()
    ctx.strokeStyle = brassGradient(ctx, 0, 0, size, size, tokens)
    ctx.lineWidth = 1
    ctx.stroke()
    chamferPath(ctx, 3.5, 3.5, size - 7, size - 7, Math.max(2, cut - 3))
    ctx.strokeStyle = rgbString(tokens.rgb.border, 0.24)
    ctx.lineWidth = 0.8
    ctx.stroke()
  }

  function repaint() {
    tokens = readH01Tokens(host)
    paint()
  }

  host._prismRepaint = repaint
  paint()

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, repaint, dispose }
}

export function createSkillIconOverlay({ root, kind, dpr = 1 }) {
  ensureStyles()
  const host = document.createElement('div')
  host.className = 's05-skill-ico'
  host.dataset.prismRepaint = '1'
  host.dataset.skillIcon = kind
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)
  root.appendChild(host)

  let tokens = readH01Tokens(host)

  function repaint() {
    tokens = readH01Tokens(host)
    drawSkillIcon(canvas, kind, tokens, dpr)
  }

  host._prismRepaint = repaint
  repaint()

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, repaint, dispose }
}

/* ------------------------------------------------------------------ 6. 主页 3D 武器工程引线标注 */

/** S08 rev1: 引线标注画布逻辑尺寸（主页 slot 为 zoom 1.3 坐标空间；830×620 逻辑 = 1079×806 设备像素 @1080p）。 */
export const CALLOUT_W = 830
export const CALLOUT_H = 620

/**
 * S08 rev1：两块文案并排固定在「罗盘之下 / 情报卡左侧 / 武器展示窗之上」的顶部留白带
 * （1080p 设备像素 y≈105–147、x≈880–1387），引线终点由 main.js 按真实转台顶点投影实时推送
 * （当前武器「转轴左半扫掠最高点」与「转轴右半扫掠最高点」，再各自上推 CALLOUT_GAP 像素）。
 * 几何保证：左块垂直段恒在文案右端 x（≈1091，转轴 1334 的左半区），右块垂直段恒在 rightX=430
 * 逻辑像素（≈1387 设备像素，转轴右半区、情报卡左缘 1435 之内）；两条水平段恒在各自锚点高度，
 * 而锚点高度 = 该半区最高点之上，因此垂直段与水平段全程位于枪体之上的绝对空域 ——
 * 任何转台角度都不压枪体，也不与中央陀飞轮圆球 / 左轨 UI / 右上情报卡 / 右下托盘打架。
 * elbow: 'right' = 下划线在文案下方、引线自右端垂直下行到锚点高度再水平行至锚点（锚点在下方）。
 * 文案块宽度按 measureText 动态计算（最长行约 180 逻辑像素），画布宽 830 逻辑像素，绝无文字截断。
 */
const CALLOUT_SETS = {
  prism: [
    { x: 40, y: 20, elbow: 'right', lines: ['PRISM CORE', '8-PELLET REFRACTION'] },
    { x: 248, y: 20, elbow: 'right', rightX: 430, lines: ['ROTARY BREECH', 'REFRACTION CHAMBER'] }
  ],
  nailer: [
    { x: 40, y: 20, elbow: 'right', lines: ['HAIRSPRING COIL', '320 RPM · 24-ROUND DRUM'] },
    { x: 248, y: 20, elbow: 'right', rightX: 430, lines: ['ESCAPEMENT FEED', 'WEAKPOINT NAIL'] }
  ],
  blade: [
    { x: 40, y: 20, elbow: 'right', lines: ['CRYSTAL TANG', 'PARRY WINDOW 0.18 S'] },
    { x: 248, y: 20, elbow: 'right', rightX: 430, lines: ['ESCAPEMENT FORK', 'EXECUTION EDGE'] }
  ]
}

/** 未收到实时锚点时的兜底锚点（画布逻辑坐标）：展示窗上缘的左 / 右两点。 */
const CALLOUT_FALLBACK = [
  { x: 300, y: 180 },
  { x: 480, y: 180 }
]

function drawCallouts(canvas, weaponId, tokens, dpr, anchors) {
  const ctx = setupCanvas(canvas, CALLOUT_W, CALLOUT_H, dpr)
  if (!ctx) return
  const set = CALLOUT_SETS[weaponId] || CALLOUT_SETS.prism
  const brass = rgbString(mixColor(tokens.rgb.border, tokens.rgb.focus, 0.45), 0.95)
  const text = rgbString(mixColor(tokens.rgb.text, tokens.rgb.focus, 0.2), 0.98)
  const shadow = 'rgba(6, 4, 2, 0.9)'
  ctx.lineJoin = 'miter'
  ctx.lineCap = 'butt'
  for (let i = 0; i < set.length; i++) {
    const item = set[i]
    const anchor = (anchors && anchors[i]) || CALLOUT_FALLBACK[i] || CALLOUT_FALLBACK[0]
    const lineH = 14
    const blockH = item.lines.length * lineH
    ctx.save()
    ctx.shadowColor = shadow
    ctx.shadowBlur = 4
    ctx.font = '600 11.5px ' + tokens.fontFamily
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0.9px'
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    ctx.fillStyle = text
    // 先量后画：右锚块（rightX）保证垂直引线段恒在固定 x（转轴右半区），与文案实际宽度无关
    let blockW = 10
    for (const l of item.lines) blockW = Math.max(blockW, ctx.measureText(l).width + 10)
    const rightX = item.rightX != null ? item.rightX : item.x + blockW
    const leftX = rightX - blockW
    item.lines.forEach((l, i) => {
      ctx.fillText(l, leftX, item.y + 10 + i * lineH)
    })
    const baseY = item.y + blockH + 4
    // 1px 工程引线 + 锚点
    ctx.shadowBlur = 2
    ctx.beginPath()
    if (item.elbow === 'down') {
      ctx.moveTo(item.x - 8, item.y - 6)
      ctx.lineTo(item.x + blockW, item.y - 6)
      ctx.moveTo(item.x - 8, item.y - 6)
      ctx.lineTo(anchor.x, anchor.y)
    } else if (item.elbow === 'up') {
      ctx.moveTo(item.x - 8, item.y - 6)
      ctx.lineTo(item.x + blockW, item.y - 6)
      ctx.moveTo(item.x + blockW, item.y - 6)
      ctx.lineTo(item.x + blockW, anchor.y)
      ctx.lineTo(anchor.x, anchor.y)
    } else {
      ctx.moveTo(leftX - 8, baseY)
      ctx.lineTo(rightX, baseY)
      ctx.moveTo(rightX, baseY)
      ctx.lineTo(rightX, anchor.y)
      ctx.lineTo(anchor.x, anchor.y)
    }
    // 先垫一条暗线，再压 1px 黄铜细线：亮金地面与暴雨天空上都清晰可读
    ctx.strokeStyle = 'rgba(6, 4, 2, 0.5)'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.strokeStyle = brass
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(anchor.x, anchor.y, 3.2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = rgbString(tokens.rgb.focus, 0.9)
    ctx.beginPath()
    ctx.arc(anchor.x, anchor.y, 1.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
}

export function createWeaponCallouts({ root, weaponId = 'prism', dpr = 1 }) {
  ensureStyles()
  const host = mountHost(root, 's05-callouts')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)

  let tokens = readH01Tokens(host)
  let current = weaponId
  // 实时锚点（画布逻辑坐标）：[0] = 上引线终点，[1] = 下引线终点；由 main.js 逐帧按真实顶点投影推送
  const anchors = [
    { x: CALLOUT_FALLBACK[0].x, y: CALLOUT_FALLBACK[0].y },
    { x: CALLOUT_FALLBACK[1].x, y: CALLOUT_FALLBACK[1].y }
  ]
  let rect = null
  let rectAt = -1e9

  function paint() {
    drawCallouts(canvas, current, tokens, dpr, anchors)
  }

  function repaint() {
    tokens = readH01Tokens(host)
    rect = null
    paint()
  }

  /**
   * 接收设备像素坐标的实时锚点（上 / 下），换算到画布逻辑坐标后按需重绘。
   * 画布矩形缓存 400ms（避免逐帧 getBoundingClientRect 分配）；位移阈值 1.1px 过滤无意义重绘。
   */
  function setAnchors(ax, ay, bx, by) {
    const now = performance.now()
    if (!rect || now - rectAt > 400) {
      rect = canvas.getBoundingClientRect()
      rectAt = now
    }
    if (rect.width <= 0 || rect.height <= 0) return
    const kx = CALLOUT_W / rect.width
    const ky = CALLOUT_H / rect.height
    const lx = (ax - rect.left) * kx
    const ly = (ay - rect.top) * ky
    const mx = (bx - rect.left) * kx
    const my = (by - rect.top) * ky
    if (
      Math.abs(lx - anchors[0].x) < 1.1 && Math.abs(ly - anchors[0].y) < 1.1 &&
      Math.abs(mx - anchors[1].x) < 1.1 && Math.abs(my - anchors[1].y) < 1.1
    ) return
    anchors[0].x = lx
    anchors[0].y = ly
    anchors[1].x = mx
    anchors[1].y = my
    paint()
  }

  host._prismRepaint = repaint
  paint()

  function update(patch = {}) {
    if (patch.weaponId && patch.weaponId !== current) {
      current = patch.weaponId
      paint()
    }
  }

  function dispose() {
    delete host._prismRepaint
    host.remove()
  }

  return { element: host, update, repaint, setAnchors, dispose }
}
