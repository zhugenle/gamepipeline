/**
 * S05A · 无 UI-Kits 从头定制 —— 全组件交互基元（零皮肤锁定逻辑 + 语义 Token 基础样式）
 * --------------------------------------------------------------------------
 * 视觉圣经：concept/ui_components_sheet.png（切角按钮 + 3px 左色条、键帽、三色无框 toast、
 * 航电滑动开关、刻度尺滑块 + 空心菱形游标、步进器、L 角标弹窗 + 警示斜纹、结算卡）。
 *
 * 约定：
 *   - 全部尺寸以 em 表达，1em = 100vh / 67.5（1080p 时恰为 16px），720p 等比缩放；
 *   - 颜色只走 :root --ui-* 语义 Token；
 *   - 零裸露原生 <select> / <input type=checkbox|radio|range>，全部为定制 DOM + 内联 SVG；
 *   - 零 Unicode 占位图标。
 */

import { createSvgIcon, hasUiIcon, UI_ICON_NAMES } from './ui_icons.js'

export { createSvgIcon, hasUiIcon, UI_ICON_NAMES }

const STYLE_ID = 'fps-bespoke-theme'

export const ORBITAL_TOKENS = {
  carbon: '#11161A',
  olive: '#384439',
  titanium: '#8E9EA8',
  cyan: '#5CEEFF',
  amber: '#FF9D2E',
  crimson: '#FF3B30',
  ink: '#EAF2F8'
}

/** 语义 Token 默认值（项目皮肤可覆盖） */
export const BASE_TOKENS = {
  'carbon': ORBITAL_TOKENS.carbon,
  'olive': ORBITAL_TOKENS.olive,
  'titanium': ORBITAL_TOKENS.titanium,
  'cyan': ORBITAL_TOKENS.cyan,
  'amber': ORBITAL_TOKENS.amber,
  'crimson': ORBITAL_TOKENS.crimson,
  'ink': ORBITAL_TOKENS.ink,
  'ink-dim': 'rgba(234, 242, 248, 0.66)',
  'ink-mute': 'rgba(234, 242, 248, 0.40)',
  'glass': 'rgba(15, 20, 24, 0.66)',
  'glass-strong': 'rgba(11, 15, 19, 0.88)',
  'line': 'rgba(142, 158, 168, 0.26)',
  'line-strong': 'rgba(142, 158, 168, 0.52)',
  'font-display': "'Bahnschrift', 'DIN Alternate', 'Oswald', 'Arial Narrow', 'Segoe UI', sans-serif",
  'font-mono': "'Cascadia Mono', 'Consolas', 'SFMono-Regular', ui-monospace, monospace",
  'font-cjk': "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', sans-serif"
}

// ---------------------------------------------------------------- 脏值门控
/**
 * 轻量脏值门控：值未变则不触碰 DOM / Canvas（1080p P95 帧率保障）。
 */
export function createDirtyGate() {
  const last = new Map()
  return {
    changed(key, value) {
      if (last.get(key) === value) return false
      last.set(key, value)
      return true
    },
    peek(key) {
      return last.get(key)
    },
    reset(key) {
      if (key === undefined) last.clear()
      else last.delete(key)
    }
  }
}

// ---------------------------------------------------------------- 主题注入
function tokenBlock(tokens) {
  const rows = []
  for (const [key, value] of Object.entries(tokens)) {
    rows.push('  --ui-' + key + ': ' + value + ';')
  }
  return ':root {\n' + rows.join('\n') + '\n}'
}

/**
 * 注入 / 覆盖语义 Token + 基础组件样式 + 项目皮肤 CSS。
 */
export function installBespokeBaseTheme(tokens = {}, customCss = '') {
  if (typeof document === 'undefined') return null
  let style = document.getElementById(STYLE_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = tokenBlock({ ...BASE_TOKENS, ...tokens }) + '\n' + BASE_CSS + '\n' + customCss
  return style
}

// ---------------------------------------------------------------- 小工具
function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

export function createKeycap(label, className = '') {
  const cap = el('span', 'fps-keycap' + (className ? ' ' + className : ''))
  cap.textContent = String(label)
  return cap
}

// ---------------------------------------------------------------- 按钮
/**
 * 切角动作按钮：左上 / 右下切角 + 3px 左色条 + 主副标题 + 矢量图标。
 * variant: primary | secondary | danger | ghost | locked
 */
export function createActionButton({
  root,
  label,
  subLabel = '',
  icon = '',
  variant = 'secondary',
  action = '',
  onClick = () => {},
  disabled = false,
  className = '',
  dataset = null
} = {}) {
  const btn = el('button', 'fps-btn fps-btn--' + variant + (className ? ' ' + className : ''))
  btn.type = 'button'
  if (action) btn.dataset.action = action
  if (dataset) for (const [k, v] of Object.entries(dataset)) btn.dataset[k] = String(v)

  const bar = el('span', 'fps-btn__bar')
  const main = el('span', 'fps-btn__main')
  const labelEl = el('span', 'fps-btn__label', label)
  main.appendChild(labelEl)
  if (subLabel) main.appendChild(el('span', 'fps-btn__sub', subLabel))
  btn.append(bar, main)

  if (icon) {
    const iconWrap = el('span', 'fps-btn__icon')
    iconWrap.appendChild(createSvgIcon(icon, 18))
    btn.appendChild(iconWrap)
  }

  const onClickInternal = ev => {
    if (btn.disabled) return
    onClick(ev)
  }
  btn.addEventListener('click', onClickInternal)
  if (disabled) btn.disabled = true
  if (root) root.appendChild(btn)

  return {
    el: btn,
    setDisabled(flag) {
      btn.disabled = Boolean(flag)
    },
    setLabel(text) {
      labelEl.textContent = String(text)
    },
    setVariant(next) {
      btn.className = 'fps-btn fps-btn--' + next + (className ? ' ' + className : '')
    },
    dispose() {
      btn.removeEventListener('click', onClickInternal)
      btn.remove()
    }
  }
}

// ---------------------------------------------------------------- 分段器
/**
 * 分段选择器（难度 / 武器槽位）。options: [{ value, label, subLabel }]
 */
export function createSegmentedControl({
  root,
  ariaLabel = '',
  options = [],
  value = null,
  itemClass = '',
  dataAttr = 'value',
  onChange = () => {}
} = {}) {
  const wrap = el('div', 'fps-seg')
  wrap.setAttribute('role', 'radiogroup')
  if (ariaLabel) wrap.setAttribute('aria-label', ariaLabel)
  const items = []
  let current = value !== null ? value : options[0] ? options[0].value : null

  function paint() {
    for (const item of items) {
      const on = item.value === current
      item.btn.classList.toggle('is-active', on)
      item.btn.setAttribute('aria-checked', on ? 'true' : 'false')
    }
  }

  for (const opt of options) {
    const btn = el('button', 'fps-seg__item' + (itemClass ? ' ' + itemClass : ''))
    btn.type = 'button'
    btn.setAttribute('role', 'radio')
    btn.dataset[dataAttr] = String(opt.value)
    btn.appendChild(el('span', 'fps-seg__label', opt.label))
    if (opt.subLabel) btn.appendChild(el('span', 'fps-seg__sub', opt.subLabel))
    btn.addEventListener('click', () => {
      if (current === opt.value) return
      current = opt.value
      paint()
      onChange(opt.value, items.findIndex(i => i.value === opt.value))
    })
    wrap.appendChild(btn)
    items.push({ btn, value: opt.value })
  }
  paint()
  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    getValue: () => current,
    setValue(next, silent = true) {
      if (current === next) return
      current = next
      paint()
      if (!silent) onChange(next, items.findIndex(i => i.value === next))
    },
    dispose() {
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------- 刻度尺滑块
/**
 * 刻度尺滑块 + 空心菱形游标（零原生 range）。
 */
export function createCustomSlider({
  root,
  label,
  min = 0,
  max = 100,
  step = 1,
  value = 0,
  unit = '',
  format = null,
  onChange = () => {}
} = {}) {
  const wrap = el('div', 'fps-slider')
  const head = el('div', 'fps-slider__head')
  head.appendChild(el('span', 'fps-slider__label', label))
  const valueEl = el('span', 'fps-slider__value')
  head.appendChild(valueEl)

  const track = el('div', 'fps-slider__track')
  track.setAttribute('role', 'slider')
  track.setAttribute('tabindex', '0')
  track.setAttribute('aria-label', String(label))
  track.setAttribute('aria-valuemin', String(min))
  track.setAttribute('aria-valuemax', String(max))
  const ruler = el('div', 'fps-slider__ruler')
  const fill = el('div', 'fps-slider__fill')
  const cursor = el('div', 'fps-slider__cursor')
  track.append(ruler, fill, cursor)
  wrap.append(head, track)

  let current = clamp(Number(value) || 0, min, max)
  const fmt = v => (format ? String(format(v)) : String(Math.round(v)) + unit)

  function paint() {
    const ratio = max > min ? (current - min) / (max - min) : 0
    const pct = (ratio * 100).toFixed(2) + '%'
    fill.style.width = pct
    cursor.style.left = pct
    valueEl.textContent = fmt(current)
    track.setAttribute('aria-valuenow', String(current))
    track.setAttribute('aria-valuetext', fmt(current))
  }

  function setFromClientX(clientX) {
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
    const raw = min + ratio * (max - min)
    const snapped = clamp(Math.round(raw / step) * step, min, max)
    const next = Number(snapped.toFixed(4))
    if (next === current) return
    current = next
    paint()
    onChange(current)
  }

  let dragging = false
  const onDown = ev => {
    dragging = true
    track.setPointerCapture?.(ev.pointerId)
    setFromClientX(ev.clientX)
    ev.preventDefault()
  }
  const onMove = ev => {
    if (dragging) setFromClientX(ev.clientX)
  }
  const onUp = ev => {
    dragging = false
    track.releasePointerCapture?.(ev.pointerId)
  }
  const onKey = ev => {
    let delta = 0
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') delta = -step
    else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') delta = step
    else if (ev.key === 'Home') delta = min - current
    else if (ev.key === 'End') delta = max - current
    if (!delta) return
    const next = clamp(Number((current + delta).toFixed(4)), min, max)
    if (next === current) return
    current = next
    paint()
    onChange(current)
    ev.preventDefault()
  }
  track.addEventListener('pointerdown', onDown)
  track.addEventListener('pointermove', onMove)
  track.addEventListener('pointerup', onUp)
  track.addEventListener('pointercancel', onUp)
  track.addEventListener('keydown', onKey)

  paint()
  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    getValue: () => current,
    setValue(next) {
      const v = clamp(Number(next) || 0, min, max)
      if (v === current) return
      current = v
      paint()
    },
    dispose() {
      track.removeEventListener('pointerdown', onDown)
      track.removeEventListener('pointermove', onMove)
      track.removeEventListener('pointerup', onUp)
      track.removeEventListener('pointercancel', onUp)
      track.removeEventListener('keydown', onKey)
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------- 航电开关
/**
 * 航电滑动开关（ON 青色 LED / DISABLED 琥珀），零原生 checkbox。
 */
export function createCustomToggle({
  root,
  label,
  checked = false,
  disabled = false,
  onChange = () => {}
} = {}) {
  const wrap = el('div', 'fps-toggle')
  wrap.appendChild(el('span', 'fps-toggle__label', label))
  const ctl = el('div', 'fps-toggle__ctl')
  const led = el('span', 'fps-toggle__led')
  const sw = el('button', 'fps-toggle__switch')
  sw.type = 'button'
  sw.setAttribute('role', 'switch')
  sw.setAttribute('aria-label', String(label))
  sw.appendChild(el('span', 'fps-toggle__knob'))
  const state = el('span', 'fps-toggle__state')
  ctl.append(led, sw, state)
  wrap.appendChild(ctl)

  let on = Boolean(checked)
  function paint() {
    sw.setAttribute('aria-checked', on ? 'true' : 'false')
    sw.disabled = Boolean(disabled)
    wrap.classList.toggle('is-on', on)
    wrap.classList.toggle('is-disabled', Boolean(disabled))
    state.textContent = disabled ? 'DISABLED' : on ? 'ON' : 'OFF'
  }
  const onClick = () => {
    if (disabled) return
    on = !on
    paint()
    onChange(on)
  }
  sw.addEventListener('click', onClick)
  paint()
  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    getValue: () => on,
    setValue(next) {
      on = Boolean(next)
      paint()
    },
    dispose() {
      sw.removeEventListener('click', onClick)
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------- 步进器
/**
 * 选项步进器（- 04 +），零原生 select。
 */
export function createOptionStepper({
  root,
  label,
  options = [],
  value = null,
  onChange = () => {}
} = {}) {
  const wrap = el('div', 'fps-stepper')
  wrap.appendChild(el('span', 'fps-stepper__label', label))
  const ctl = el('div', 'fps-stepper__ctl')
  const prev = el('button', 'fps-stepper__btn')
  prev.type = 'button'
  prev.setAttribute('aria-label', 'Previous ' + String(label))
  prev.appendChild(createSvgIcon('minus', 14))
  const valueEl = el('span', 'fps-stepper__value')
  const next = el('button', 'fps-stepper__btn')
  next.type = 'button'
  next.setAttribute('aria-label', 'Next ' + String(label))
  next.appendChild(createSvgIcon('plus', 14))
  ctl.append(prev, valueEl, next)
  wrap.appendChild(ctl)

  let index = Math.max(0, options.indexOf(value))
  function paint() {
    valueEl.textContent = String(options[index] ?? '')
    wrap.dataset.value = String(options[index] ?? '')
  }
  const step = dir => {
    const nextIndex = (index + dir + options.length) % options.length
    if (nextIndex === index) return
    index = nextIndex
    paint()
    onChange(options[index])
  }
  prev.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  paint()
  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    getValue: () => options[index],
    setValue(v) {
      const i = options.indexOf(v)
      if (i < 0 || i === index) return
      index = i
      paint()
    },
    dispose() {
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------- 弹窗
/**
 * L 角标弹窗：橄榄标题带 + 琥珀警示斜纹 + 四角标 + 定制关闭钮。
 */
export function createModalFrame({
  root,
  id = 'modal',
  title = '',
  subtitle = '',
  closable = true,
  tone = 'olive',
  width = '',
  onClose = () => {}
} = {}) {
  const wrap = el('div', 'fps-modal fps-modal--' + tone)
  wrap.dataset.modal = id
  const scrim = el('div', 'fps-modal__scrim')
  const frame = el('div', 'fps-modal__frame')
  frame.setAttribute('role', 'dialog')
  frame.setAttribute('aria-modal', 'true')
  frame.setAttribute('aria-label', String(title))
  if (width) frame.style.width = width

  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    frame.appendChild(el('span', 'fps-modal__corner fps-modal__corner--' + corner))
  }

  const band = el('div', 'fps-modal__band')
  const bandText = el('div', 'fps-modal__bandtext')
  bandText.appendChild(el('div', 'fps-modal__title', title))
  if (subtitle) bandText.appendChild(el('div', 'fps-modal__sub', subtitle))
  band.appendChild(bandText)
  if (closable) {
    const close = el('button', 'fps-modal__close')
    close.type = 'button'
    close.setAttribute('aria-label', 'Close')
    close.appendChild(createSvgIcon('close', 14))
    close.addEventListener('click', () => {
      setOpen(false)
      onClose()
    })
    band.appendChild(close)
  }
  const hazard = el('div', 'fps-modal__hazard')
  const body = el('div', 'fps-modal__body')
  const footer = el('div', 'fps-modal__footer')
  frame.append(band, hazard, body, footer)
  wrap.append(scrim, frame)

  function setOpen(flag) {
    wrap.classList.toggle('is-open', Boolean(flag))
  }
  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    body,
    footer,
    setOpen,
    isOpen: () => wrap.classList.contains('is-open'),
    dispose() {
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------- Toast
/**
 * 无框三色 toast 栈（cyan / amber / crimson）。
 */
export function createToastStack({ root } = {}) {
  const stack = el('div', 'fps-toasts')
  if (root) root.appendChild(stack)
  const timers = new Set()

  function push({ title = '', detail = '', tone = 'cyan', ttl = 2600 } = {}) {
    const node = el('div', 'fps-toast fps-toast--' + tone)
    node.appendChild(el('span', 'fps-toast__bar'))
    const main = el('div', 'fps-toast__main')
    main.appendChild(el('div', 'fps-toast__title', title))
    if (detail) main.appendChild(el('div', 'fps-toast__detail', detail))
    node.appendChild(main)
    stack.appendChild(node)
    while (stack.children.length > 3) stack.firstElementChild.remove()
    const timer = setTimeout(() => {
      node.classList.add('is-out')
      timers.delete(timer)
      setTimeout(() => node.remove(), 220)
    }, ttl)
    timers.add(timer)
    return node
  }

  return {
    el: stack,
    push,
    clear() {
      for (const t of timers) clearTimeout(t)
      timers.clear()
      stack.replaceChildren()
    },
    dispose() {
      for (const t of timers) clearTimeout(t)
      timers.clear()
      stack.remove()
    }
  }
}

// ---------------------------------------------------------------- 结算卡
/**
 * 胜负结算卡：标题带 + TIME / KILLS / ACCURACY 三格 + 六边形评级徽章。
 */
export function createResultArchiveCard({ root, onRetry = () => {}, onReturnMenu = () => {} } = {}) {
  const wrap = el('div', 'fps-result')
  wrap.dataset.outcome = 'victory'
  const scrim = el('div', 'fps-result__scrim')
  const frame = el('div', 'fps-result__frame')
  frame.setAttribute('role', 'dialog')
  frame.setAttribute('aria-modal', 'true')
  frame.setAttribute('aria-label', 'Mission result')
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    frame.appendChild(el('span', 'fps-result__corner fps-result__corner--' + corner))
  }
  const band = el('div', 'fps-result__band')
  const titleEl = el('div', 'fps-result__title', 'MISSION COMPLETE')
  const subEl = el('div', 'fps-result__sub', 'ENGINE IGNITION SEQUENCE LOCKED')
  band.append(titleEl, subEl)
  const hazard = el('div', 'fps-result__hazard')

  const grid = el('div', 'fps-result__grid')
  const cells = {}
  for (const [key, label] of [['time', 'TIME'], ['kills', 'KILLS'], ['accuracy', 'ACCURACY']]) {
    const cell = el('div', 'fps-result__cell')
    cell.appendChild(el('div', 'fps-result__celllabel', label))
    const val = el('div', 'fps-result__cellvalue', '--')
    cell.appendChild(val)
    grid.appendChild(cell)
    cells[key] = val
  }

  const rankWrap = el('div', 'fps-result__rank')
  rankWrap.appendChild(el('div', 'fps-result__ranklabel', 'RANK'))
  const badge = el('div', 'fps-result__badge')
  const rankLetter = el('span', 'fps-result__rankletter', 'S')
  badge.appendChild(rankLetter)
  rankWrap.appendChild(badge)

  const detail = el('div', 'fps-result__detail', '')
  const footer = el('div', 'fps-result__footer')
  const retry = createActionButton({
    root: footer,
    label: 'REDEPLOY',
    subLabel: 'RESTART MISSION',
    icon: 'restart',
    variant: 'primary',
    action: 'retry',
    onClick: () => onRetry()
  })
  const menu = createActionButton({
    root: footer,
    label: 'MAIN MENU',
    subLabel: 'RETURN TO OUTPOST',
    icon: 'abort',
    variant: 'secondary',
    action: 'return-menu',
    onClick: () => onReturnMenu()
  })

  frame.append(band, hazard, grid, rankWrap, detail, footer)
  wrap.append(scrim, frame)

  function update({ outcome = 'victory', time = '--', kills = '--', accuracy = '--', rank = 'S', detailText = '' } = {}) {
    const win = outcome !== 'defeat'
    wrap.dataset.outcome = win ? 'victory' : 'defeat'
    titleEl.textContent = win ? 'MISSION COMPLETE' : 'OUTPOST LOST'
    subEl.textContent = win ? 'ENGINE IGNITION SEQUENCE LOCKED' : 'ENGINE CHARGE COLLAPSED'
    cells.time.textContent = String(time)
    cells.kills.textContent = String(kills)
    cells.accuracy.textContent = String(accuracy)
    rankLetter.textContent = String(rank)
    detail.textContent = String(detailText)
  }

  function setOpen(flag) {
    wrap.classList.toggle('is-open', Boolean(flag))
  }

  if (root) root.appendChild(wrap)

  return {
    el: wrap,
    update,
    setOpen,
    isOpen: () => wrap.classList.contains('is-open'),
    dispose() {
      retry.dispose()
      menu.dispose()
      wrap.remove()
    }
  }
}

// ---------------------------------------------------------------- 加载幕桥
/**
 * 加载幕桥：只驱动 #fps-boot-splash 内的进度条与阶段文案（显隐归 main.js）。
 */
export function createBootSplashBridge(selector = '#fps-boot-splash') {
  const node = typeof document !== 'undefined' ? document.querySelector(selector) : null
  const bar = node ? node.querySelector('[data-boot-progress]') : null
  const stage = node ? node.querySelector('[data-boot-stage]') : null
  const pctEl = node ? node.querySelector('[data-boot-pct]') : null
  return {
    el: node,
    setProgress(pct, text) {
      // 外部（S06 / main.js）接管进度后，index.html 内置的启动进度动画立即让位
      if (typeof window !== 'undefined') window.__FPS_BOOT_EXTERNAL__ = true
      const v = clamp(Number(pct) || 0, 0, 100)
      if (bar) bar.style.width = v.toFixed(1) + '%'
      if (pctEl) pctEl.textContent = String(Math.round(v)).padStart(3, '0') + '%'
      if (text && stage) stage.textContent = String(text)
    },
    hide() {
      if (node) node.classList.add('is-hidden')
    }
  }
}

// ---------------------------------------------------------------- 基础样式
const BASE_CSS = `  .fps-bespoke-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    font-size: calc(100vh / 67.5);
    font-family: var(--ui-font-display);
    font-stretch: 92%;
    font-weight: 600;
    line-height: 1.1;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--ui-ink);
    pointer-events: none;
    -webkit-font-smoothing: antialiased;
    --ui-chamfer: polygon(0.85em 0, 100% 0, 100% calc(100% - 0.85em), calc(100% - 0.85em) 100%, 0 100%, 0 0.85em);
    --ui-chamfer-sm: polygon(0.5em 0, 100% 0, 100% calc(100% - 0.5em), calc(100% - 0.5em) 100%, 0 100%, 0 0.5em);
  }
  .fps-bespoke-layer *,
  .fps-bespoke-layer *::before,
  .fps-bespoke-layer *::after { box-sizing: border-box; }
  .fps-bespoke-layer button {
    font: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
    color: inherit;
    cursor: pointer;
    pointer-events: auto;
  }
  .fps-bespoke-layer button:focus { outline: none; }

  /* ---- 键帽 ---- */
  .fps-keycap {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.55em;
    height: 1.55em;
    padding: 0 0.35em;
    font-family: var(--ui-font-mono);
    font-size: 0.72em;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: var(--ui-ink);
    background: rgba(17, 22, 26, 0.92);
    border: 1px solid var(--ui-line-strong);
    border-bottom-width: 2px;
  }

  /* ---- 切角按钮 ---- */
  .fps-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.9em;
    min-width: 16.5em;
    min-height: 3em;
    padding: 0 1.1em 0 1.35em;
    background: var(--ui-line);
    border: 0;
    clip-path: var(--ui-chamfer);
    text-align: left;
    transition: transform 90ms ease, filter 120ms ease;
  }
  .fps-btn::before {
    content: '';
    position: absolute;
    inset: 1px;
    background: linear-gradient(90deg, rgba(17, 22, 26, 0.94) 0%, rgba(17, 22, 26, 0.72) 100%);
    clip-path: var(--ui-chamfer);
  }
  .fps-btn::after {
    content: '';
    position: absolute;
    inset: 1px;
    box-shadow: inset 0 0 0 1px transparent;
    clip-path: var(--ui-chamfer);
    transition: box-shadow 120ms ease;
  }
  .fps-btn > * { position: relative; z-index: 1; }
  .fps-btn__bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--ui-titanium);
  }
  .fps-btn__main { display: flex; flex-direction: column; gap: 0.16em; flex: 1 1 auto; min-width: 0; }
  .fps-btn__label { font-size: 1.02em; font-weight: 700; letter-spacing: 0.14em; }
  .fps-btn__sub { font-size: 0.62em; font-weight: 600; letter-spacing: 0.2em; color: var(--ui-ink-mute); }
  .fps-btn__icon { display: inline-flex; align-items: center; justify-content: center; color: var(--ui-titanium); }
  .fps-btn:hover { filter: brightness(1.18); }
  .fps-btn:active { transform: translateY(1px); }
  .fps-btn:focus-visible::after { box-shadow: inset 0 0 0 1px var(--ui-cyan); }
  .fps-btn:disabled { cursor: not-allowed; filter: saturate(0.4) brightness(0.8); }
  .fps-btn--primary { background: var(--ui-amber); }
  .fps-btn--primary::before { background: linear-gradient(90deg, #ffb04a 0%, #ff9d2e 62%, #f08a1c 100%); }
  .fps-btn--primary .fps-btn__bar { background: #11161a; }
  .fps-btn--primary .fps-btn__label { color: #11161a; font-weight: 800; letter-spacing: 0.18em; }
  .fps-btn--primary .fps-btn__sub { color: rgba(17, 22, 26, 0.72); }
  .fps-btn--primary .fps-btn__icon { color: #11161a; }
  .fps-btn--danger .fps-btn__bar { background: var(--ui-crimson); }
  .fps-btn--danger .fps-btn__label { color: #ffd9d6; }
  .fps-btn--danger .fps-btn__icon { color: var(--ui-crimson); }
  .fps-btn--ghost { background: transparent; }
  .fps-btn--ghost::before { background: rgba(17, 22, 26, 0.34); }
  .fps-btn--locked { background: var(--ui-line); }
  .fps-btn--locked::before {
    background: repeating-linear-gradient(-45deg, rgba(255, 157, 46, 0.16) 0 0.42em, rgba(17, 22, 26, 0.9) 0.42em 0.84em);
  }
  .fps-btn--locked .fps-btn__bar { background: var(--ui-amber); }
  .fps-btn--locked .fps-btn__icon { color: var(--ui-amber); }

  /* ---- 分段器 ---- */
  .fps-seg { display: inline-flex; background: var(--ui-line); clip-path: var(--ui-chamfer-sm); }
  .fps-seg__item {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.1em;
    min-width: 7.4em;
    padding: 0.52em 0.9em;
    background: rgba(17, 22, 26, 0.9);
    border: 0;
    border-left: 1px solid rgba(142, 158, 168, 0.18);
    color: var(--ui-ink-dim);
    text-align: left;
    transition: background 120ms ease, color 120ms ease;
  }
  .fps-seg__item:first-child { border-left: 0; }
  .fps-seg__item::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: transparent;
    transition: background 120ms ease;
  }
  .fps-seg__label { font-size: 0.8em; font-weight: 700; letter-spacing: 0.16em; }
  .fps-seg__sub { font-family: var(--ui-font-mono); font-size: 0.6em; letter-spacing: 0.1em; color: var(--ui-ink-mute); }
  .fps-seg__item:hover { color: var(--ui-ink); background: rgba(28, 36, 42, 0.94); }
  .fps-seg__item.is-active { color: var(--ui-ink); background: rgba(56, 68, 57, 0.92); }
  .fps-seg__item.is-active::after { background: var(--ui-amber); }

  /* ---- 刻度尺滑块 ---- */
  .fps-slider { display: flex; flex-direction: column; gap: 0.5em; padding: 0.55em 0; }
  .fps-slider__head { display: flex; align-items: baseline; justify-content: space-between; gap: 1em; }
  .fps-slider__label { font-size: 0.72em; font-weight: 700; letter-spacing: 0.2em; color: var(--ui-ink-dim); }
  .fps-slider__value { font-family: var(--ui-font-mono); font-size: 0.86em; font-weight: 700; color: var(--ui-amber); letter-spacing: 0.06em; }
  .fps-slider__track {
    position: relative;
    height: 1.7em;
    background: rgba(17, 22, 26, 0.72);
    border: 1px solid var(--ui-line);
    cursor: ew-resize;
    pointer-events: auto;
    touch-action: none;
  }
  .fps-slider__ruler {
    position: absolute;
    inset: 0;
    background-image:
      repeating-linear-gradient(90deg, rgba(142, 158, 168, 0.34) 0 1px, transparent 1px 6.25%),
      repeating-linear-gradient(90deg, rgba(142, 158, 168, 0.58) 0 1px, transparent 1px 25%);
    background-size: 100% 46%, 100% 78%;
    background-position: 0 100%, 0 100%;
    background-repeat: repeat-x;
  }
  .fps-slider__fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: linear-gradient(90deg, rgba(255, 157, 46, 0.1), rgba(255, 157, 46, 0.34));
  }
  .fps-slider__cursor {
    position: absolute;
    top: 50%;
    width: 0.92em;
    height: 0.92em;
    transform: translate(-50%, -50%) rotate(45deg);
    background: rgba(17, 22, 26, 0.94);
    border: 1.5px solid var(--ui-amber);
  }
  .fps-slider__track:focus-visible { box-shadow: inset 0 0 0 1px var(--ui-cyan); }

  /* ---- 航电开关 ---- */
  .fps-toggle { display: flex; align-items: center; justify-content: space-between; gap: 1em; padding: 0.5em 0; }
  .fps-toggle__label { font-size: 0.72em; font-weight: 700; letter-spacing: 0.2em; color: var(--ui-ink-dim); }
  .fps-toggle__ctl { display: inline-flex; align-items: center; gap: 0.6em; }
  .fps-toggle__led { width: 0.42em; height: 0.42em; background: rgba(234, 242, 248, 0.2); }
  .fps-toggle.is-on .fps-toggle__led { background: var(--ui-cyan); box-shadow: 0 0 0.5em rgba(92, 238, 255, 0.8); }
  .fps-toggle.is-disabled .fps-toggle__led { background: var(--ui-amber); }
  .fps-toggle__switch {
    position: relative;
    width: 3.5em;
    height: 1.5em;
    padding: 0;
    background: rgba(17, 22, 26, 0.92);
    border: 1px solid var(--ui-line-strong);
    clip-path: var(--ui-chamfer-sm);
  }
  .fps-toggle__knob {
    position: absolute;
    top: 2px;
    bottom: 2px;
    left: 2px;
    width: 1.35em;
    background: var(--ui-titanium);
    transition: transform 140ms ease, background 140ms ease;
  }
  .fps-toggle.is-on .fps-toggle__knob { transform: translateX(1.85em); background: var(--ui-cyan); }
  .fps-toggle__state {
    min-width: 3.6em;
    font-family: var(--ui-font-mono);
    font-size: 0.66em;
    letter-spacing: 0.14em;
    color: var(--ui-ink-mute);
    text-align: right;
  }
  .fps-toggle.is-on .fps-toggle__state { color: var(--ui-cyan); }
  .fps-toggle.is-disabled .fps-toggle__state { color: var(--ui-amber); }

  /* ---- 步进器 ---- */
  .fps-stepper { display: flex; align-items: center; justify-content: space-between; gap: 1em; padding: 0.5em 0; }
  .fps-stepper__label { font-size: 0.72em; font-weight: 700; letter-spacing: 0.2em; color: var(--ui-ink-dim); }
  .fps-stepper__ctl { display: inline-flex; align-items: center; gap: 0.5em; }
  .fps-stepper__btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2em;
    height: 1.8em;
    padding: 0;
    background: rgba(17, 22, 26, 0.92);
    border: 1px solid var(--ui-line-strong);
    color: var(--ui-titanium);
  }
  .fps-stepper__btn:hover { color: var(--ui-ink); border-color: var(--ui-cyan); }
  .fps-stepper__value {
    min-width: 7.2em;
    font-family: var(--ui-font-mono);
    font-size: 0.78em;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-align: center;
    color: var(--ui-ink);
  }

  /* ---- 弹窗 ---- */
  .fps-modal { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; }
  .fps-modal.is-open { display: flex; }
  .fps-modal__scrim {
    position: absolute;
    inset: 0;
    background: radial-gradient(ellipse at 50% 46%, rgba(8, 11, 14, 0.58) 0%, rgba(5, 7, 10, 0.86) 100%);
    pointer-events: auto;
  }
  .fps-modal__frame {
    position: relative;
    width: 33em;
    max-width: 92vw;
    padding: 0 0 1.1em;
    background: var(--ui-glass-strong);
    border: 1px solid var(--ui-line-strong);
    clip-path: polygon(1.1em 0, 100% 0, 100% calc(100% - 1.1em), calc(100% - 1.1em) 100%, 0 100%, 0 1.1em);
    pointer-events: auto;
  }
  .fps-modal__corner { position: absolute; width: 0.9em; height: 0.9em; border: 2px solid var(--ui-cyan); }
  .fps-modal__corner--tl { left: 0.5em; top: 0.5em; border-right: 0; border-bottom: 0; }
  .fps-modal__corner--tr { right: 0.5em; top: 0.5em; border-left: 0; border-bottom: 0; }
  .fps-modal__corner--bl { left: 0.5em; bottom: 0.5em; border-right: 0; border-top: 0; }
  .fps-modal__corner--br { right: 0.5em; bottom: 0.5em; border-left: 0; border-top: 0; }
  .fps-modal__band {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1em;
    padding: 1.05em 1.4em 0.8em;
    background: linear-gradient(90deg, rgba(56, 68, 57, 0.96) 0%, rgba(40, 50, 42, 0.9) 100%);
    border-bottom: 1px solid rgba(142, 158, 168, 0.3);
  }
  .fps-modal__bandtext { display: flex; flex-direction: column; gap: 0.28em; }
  .fps-modal__title { font-size: 1.28em; font-weight: 800; letter-spacing: 0.2em; }
  .fps-modal__sub { font-size: 0.66em; font-weight: 600; letter-spacing: 0.24em; color: var(--ui-titanium); }
  .fps-modal__close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2em;
    height: 2em;
    padding: 0;
    background: rgba(17, 22, 26, 0.8);
    border: 1px solid var(--ui-line-strong);
    color: var(--ui-titanium);
  }
  .fps-modal__close:hover { color: var(--ui-ink); border-color: var(--ui-cyan); }
  .fps-modal__hazard {
    height: 0.42em;
    background: repeating-linear-gradient(-45deg, var(--ui-amber) 0 0.42em, rgba(17, 22, 26, 0.92) 0.42em 0.84em);
  }
  .fps-modal__body { display: flex; flex-direction: column; gap: 0.2em; padding: 0.9em 1.4em 0.4em; }
  .fps-modal__footer { display: flex; flex-wrap: wrap; gap: 0.7em; padding: 0.9em 1.4em 0; }
  .fps-modal__footer .fps-btn { min-width: 11.5em; }

  /* ---- Toast ---- */
  .fps-toasts {
    position: absolute;
    left: 50%;
    top: 21%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5em;
  }
  .fps-toast { display: flex; align-items: stretch; gap: 0.7em; padding: 0.42em 0.9em 0.42em 0; animation: fps-toast-in 160ms ease-out; }
  .fps-toast.is-out { opacity: 0; transition: opacity 200ms ease; }
  .fps-toast__bar { width: 3px; background: var(--ui-cyan); }
  .fps-toast--amber .fps-toast__bar { background: var(--ui-amber); }
  .fps-toast--crimson .fps-toast__bar { background: var(--ui-crimson); }
  .fps-toast__main { display: flex; flex-direction: column; gap: 0.12em; }
  .fps-toast__title { font-size: 0.82em; font-weight: 700; letter-spacing: 0.2em; text-shadow: 0 1px 6px rgba(0, 0, 0, 0.75); }
  .fps-toast__detail { font-family: var(--ui-font-mono); font-size: 0.62em; letter-spacing: 0.12em; color: var(--ui-ink-dim); }
  @keyframes fps-toast-in { from { opacity: 0; transform: translateY(-0.4em); } to { opacity: 1; transform: none; } }

  /* ---- 结算卡 ---- */
  .fps-result { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; }
  .fps-result.is-open { display: flex; }
  .fps-result__scrim {
    position: absolute;
    inset: 0;
    background: radial-gradient(ellipse at 50% 46%, rgba(8, 11, 14, 0.62) 0%, rgba(5, 7, 10, 0.9) 100%);
    pointer-events: auto;
  }
  .fps-result__frame {
    position: relative;
    width: 37em;
    max-width: 92vw;
    padding: 0 0 1.2em;
    background: var(--ui-glass-strong);
    border: 1px solid var(--ui-line-strong);
    clip-path: polygon(1.1em 0, 100% 0, 100% calc(100% - 1.1em), calc(100% - 1.1em) 100%, 0 100%, 0 1.1em);
    pointer-events: auto;
  }
  .fps-result__corner { position: absolute; width: 0.9em; height: 0.9em; border: 2px solid var(--ui-cyan); }
  .fps-result__corner--tl { left: 0.5em; top: 0.5em; border-right: 0; border-bottom: 0; }
  .fps-result__corner--tr { right: 0.5em; top: 0.5em; border-left: 0; border-bottom: 0; }
  .fps-result__corner--bl { left: 0.5em; bottom: 0.5em; border-right: 0; border-top: 0; }
  .fps-result__corner--br { right: 0.5em; bottom: 0.5em; border-left: 0; border-top: 0; }
  .fps-result__band {
    display: flex;
    flex-direction: column;
    gap: 0.3em;
    padding: 1.1em 1.5em 0.85em;
    background: linear-gradient(90deg, rgba(56, 68, 57, 0.96) 0%, rgba(40, 50, 42, 0.9) 100%);
  }
  .fps-result[data-outcome='defeat'] .fps-result__band {
    background: linear-gradient(90deg, rgba(84, 26, 24, 0.96) 0%, rgba(48, 18, 18, 0.9) 100%);
  }
  .fps-result__title { font-size: 1.42em; font-weight: 800; letter-spacing: 0.22em; }
  .fps-result__sub { font-size: 0.66em; letter-spacing: 0.24em; color: var(--ui-titanium); }
  .fps-result__hazard {
    height: 0.42em;
    background: repeating-linear-gradient(-45deg, var(--ui-amber) 0 0.42em, rgba(17, 22, 26, 0.92) 0.42em 0.84em);
  }
  .fps-result__grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.8em; padding: 1.1em 1.5em 0.4em; }
  .fps-result__cell {
    display: flex;
    flex-direction: column;
    gap: 0.3em;
    padding: 0.6em 0.75em;
    background: rgba(17, 22, 26, 0.72);
    border-left: 2px solid var(--ui-line-strong);
  }
  .fps-result__celllabel { font-size: 0.6em; letter-spacing: 0.24em; color: var(--ui-ink-mute); }
  .fps-result__cellvalue { font-family: var(--ui-font-mono); font-size: 1.3em; font-weight: 700; letter-spacing: 0.06em; }
  .fps-result__rank { display: flex; align-items: center; justify-content: space-between; padding: 0.5em 1.5em 0.2em; }
  .fps-result__ranklabel { font-size: 0.68em; letter-spacing: 0.28em; color: var(--ui-ink-mute); }
  .fps-result__badge {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 4.4em;
    height: 4.4em;
    background: linear-gradient(150deg, #ffd27a 0%, #ff9d2e 55%, #c96a12 100%);
    clip-path: polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%);
  }
  .fps-result__rankletter { font-size: 2.1em; font-weight: 800; color: #11161a; letter-spacing: 0; }
  .fps-result__detail { padding: 0.2em 1.5em 0; font-size: 0.68em; letter-spacing: 0.16em; color: var(--ui-ink-dim); }
  .fps-result__footer { display: flex; gap: 0.8em; padding: 1em 1.5em 0; }
  .fps-result__footer .fps-btn { min-width: 13em; }
`
