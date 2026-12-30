/**
 * ISO-RING 07 · S05A Bespoke UI Primitives (Knowledge de-SDK mode · zero private UI SDK)
 *
 * Pure native HTML/CSS + inline SVG + Canvas 2D primitives shared by `hud_controller.js`
 * and `custom_widgets.js`. No framework, no local UI SDK, no naked native form controls.
 *
 * Craft DNA (from .context/ui_slice/ui__style__amber_telemetry_wire + S02A ui_layout_spec):
 *   - 1px hairline wireframes, 8px 45deg chamfered panels, 5px chamfered controls
 *   - smoke-titanium frosted glass (--ui-bg-glass) + amber hairline borders
 *   - tabular lining numerals, relay-snap 110ms transitions, dirty-checked updates
 */
import { ICONS } from './icon_library.js'

/** S02A concept_manifest.json#ui_layout_spec.design_tokens (authoritative palette). */
export const UI_TOKENS = {
  '--ui-bg-glass': 'rgba(14, 18, 22, 0.82)',
  '--ui-bg-elevated': 'rgba(22, 28, 34, 0.9)',
  '--ui-border-hairline': 'rgba(255, 178, 58, 0.34)',
  '--ui-border-rim': 'rgba(216, 222, 228, 0.4)',
  '--ui-text-primary': '#F2F5F7',
  '--ui-text-muted': '#8E9AA6',
  '--ui-accent-amber': '#FFB23A',
  '--ui-accent-cyan': '#39E6D8',
  '--ui-accent-bio': '#7CFF5A',
  '--ui-accent-danger': '#FF2E3D',
  '--ui-accent-nebula': '#4AA8FF'
}

export function installUiTheme(tokens = UI_TOKENS) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const [key, value] of Object.entries(tokens)) root.style.setProperty(key, value)
}

/** Minimal value-change gate: high-frequency HUD fields never touch DOM when unchanged. */
export function createDirtyGate() {
  const last = new Map()
  return {
    changed(key, value) {
      const prev = last.get(key)
      if (Object.is(prev, value)) return false
      last.set(key, value)
      return true
    },
    peek(key) {
      return last.get(key)
    },
    reset() {
      last.clear()
    }
  }
}

export function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

export function html(markup) {
  const tpl = document.createElement('template')
  tpl.innerHTML = String(markup || '').trim()
  return tpl.content.firstElementChild
}

export function svgIcon(name, className = 'fps-icon') {
  const body = ICONS[name] || ICONS.dot
  return html(`<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`)
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

export function setText(node, value) {
  const next = value === undefined || value === null ? '' : String(value)
  if (node.textContent !== next) node.textContent = next
}

export function setClass(node, name, on) {
  node.classList.toggle(name, Boolean(on))
}

/** Chamfered amber keycap (S02A components sheet module 02). */
export function createKeycap(label, { wide = false, tone = 'amber' } = {}) {
  const node = el('kbd', `fps-kbd${wide ? ' is-wide' : ''} tone-${tone}`, label)
  node.setAttribute('data-keycap', label)
  return node
}

/**
 * Precision slider: custom track + knob + tick scale (zero native <input type="range">).
 * Pointer drag previews, release commits; keyboard arrows / Home / End supported.
 */
export function createCustomSlider({
  label,
  min = 0,
  max = 100,
  step = 1,
  value = min,
  defaultValue,
  unit = '',
  format = null,
  disabled = false,
  onInput = () => {},
  onChange = () => {}
}) {
  const root = el('div', 'fps-slider')
  if (disabled) root.classList.add('is-disabled')
  const head = el('div', 'fps-slider-head')
  const labelEl = el('span', 'fps-slider-label', label)
  const valueEl = el('span', 'fps-slider-value')
  head.append(labelEl, valueEl)
  const track = el('div', 'fps-slider-track')
  track.setAttribute('role', 'slider')
  track.setAttribute('tabindex', disabled ? '-1' : '0')
  track.setAttribute('aria-label', label)
  track.setAttribute('aria-valuemin', String(min))
  track.setAttribute('aria-valuemax', String(max))
  const fill = el('div', 'fps-slider-fill')
  const ticks = el('div', 'fps-slider-ticks')
  const knob = el('div', 'fps-slider-knob')
  track.append(fill, ticks, knob)
  root.append(head, track)

  const tickCount = Math.min(21, Math.max(2, Math.round((max - min) / Math.max(1, step)) + 1))
  for (let i = 0; i < tickCount; i++) ticks.appendChild(el('i', i % 5 === 0 ? 'is-major' : ''))

  let current = clamp(Number(value) || 0, min, max)
  let dragging = false

  const formatValue = v => (format ? format(v) : `${Math.round(v * 100) / 100}${unit}`)

  function render() {
    const ratio = max > min ? (current - min) / (max - min) : 0
    fill.style.width = `${(ratio * 100).toFixed(2)}%`
    knob.style.left = `${(ratio * 100).toFixed(2)}%`
    setText(valueEl, formatValue(current))
    track.setAttribute('aria-valuenow', String(current))
    track.setAttribute('aria-valuetext', formatValue(current))
  }

  function snap(raw) {
    const stepped = Math.round((raw - min) / step) * step + min
    return clamp(Math.round(stepped * 1000) / 1000, min, max)
  }

  function setFromPointer(clientX, commit) {
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
    const next = snap(min + ratio * (max - min))
    if (next === current) return
    current = next
    render()
    onInput(current)
    if (commit) onChange(current)
  }

  const onPointerDown = e => {
    if (disabled) return
    dragging = true
    root.classList.add('is-dragging')
    try {
      track.setPointerCapture(e.pointerId)
    } catch {}
    setFromPointer(e.clientX, false)
  }
  const onPointerMove = e => {
    if (!dragging) return
    setFromPointer(e.clientX, false)
  }
  const onPointerUp = e => {
    if (!dragging) return
    dragging = false
    root.classList.remove('is-dragging')
    setFromPointer(e.clientX, true)
    onChange(current)
  }
  const onKeyDown = e => {
    if (disabled) return
    let next = null
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = snap(current - step)
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = snap(current + step)
    else if (e.key === 'Home') next = min
    else if (e.key === 'End') next = max
    else if (e.key === 'PageDown') next = snap(current - step * 10)
    else if (e.key === 'PageUp') next = snap(current + step * 10)
    if (next === null) return
    e.preventDefault()
    if (next === current) return
    current = next
    render()
    onInput(current)
    onChange(current)
  }

  track.addEventListener('pointerdown', onPointerDown)
  track.addEventListener('pointermove', onPointerMove)
  track.addEventListener('pointerup', onPointerUp)
  track.addEventListener('pointercancel', onPointerUp)
  track.addEventListener('keydown', onKeyDown)
  render()

  return {
    el: root,
    get value() {
      return current
    },
    setValue(v, silent = true) {
      current = clamp(Number(v) || 0, min, max)
      render()
      if (!silent) onChange(current)
    },
    setDisabled(flag) {
      disabled = Boolean(flag)
      root.classList.toggle('is-disabled', disabled)
      track.setAttribute('tabindex', disabled ? '-1' : '0')
    },
    dispose() {
      track.removeEventListener('pointerdown', onPointerDown)
      track.removeEventListener('pointermove', onPointerMove)
      track.removeEventListener('pointerup', onPointerUp)
      track.removeEventListener('pointercancel', onPointerUp)
      track.removeEventListener('keydown', onKeyDown)
    }
  }
}

/** Mechanical toggle switch (S02A components sheet module 04). */
export function createCustomToggle({ label, description = '', checked = false, onLabel = 'ON', offLabel = 'OFF', onChange = () => {} }) {
  const root = el('button', 'fps-toggle')
  root.type = 'button'
  root.setAttribute('role', 'switch')
  const text = el('span', 'fps-toggle-text')
  text.append(el('span', 'fps-toggle-label', label))
  if (description) text.append(el('span', 'fps-toggle-desc', description))
  const track = el('span', 'fps-toggle-track')
  const thumb = el('span', 'fps-toggle-thumb')
  track.appendChild(thumb)
  const state = el('span', 'fps-toggle-state')
  root.append(text, track, state)
  let value = Boolean(checked)

  function render() {
    root.setAttribute('aria-checked', value ? 'true' : 'false')
    root.classList.toggle('is-on', value)
    setText(state, value ? onLabel : offLabel)
  }
  const onClick = () => {
    value = !value
    render()
    onChange(value)
  }
  root.addEventListener('click', onClick)
  render()

  return {
    el: root,
    get value() {
      return value
    },
    setValue(v) {
      value = Boolean(v)
      render()
    },
    dispose() {
      root.removeEventListener('click', onClick)
    }
  }
}

/** Numeric stepper with chamfered +/- keys (S02A module 05). */
export function createOptionStepper({ label, min = 0, max = 100, step = 1, value = 0, unit = '', format = null, onChange = () => {} }) {
  const root = el('div', 'fps-stepper')
  const labelEl = el('span', 'fps-stepper-label', label)
  const minus = el('button', 'fps-stepper-btn', '-')
  minus.type = 'button'
  const readout = el('span', 'fps-stepper-value')
  const plus = el('button', 'fps-stepper-btn', '+')
  plus.type = 'button'
  root.append(labelEl, minus, readout, plus)
  let current = clamp(Number(value) || 0, min, max)
  const fmt = v => (format ? format(v) : `${v}${unit}`)

  function render() {
    setText(readout, fmt(current))
    minus.disabled = current <= min
    plus.disabled = current >= max
  }
  const bump = delta => {
    const next = clamp(current + delta, min, max)
    if (next === current) return
    current = next
    render()
    onChange(current)
  }
  const onMinus = () => bump(-step)
  const onPlus = () => bump(step)
  minus.addEventListener('click', onMinus)
  plus.addEventListener('click', onPlus)
  render()

  return {
    el: root,
    get value() {
      return current
    },
    setValue(v) {
      current = clamp(Number(v) || 0, min, max)
      render()
    },
    dispose() {
      minus.removeEventListener('click', onMinus)
      plus.removeEventListener('click', onPlus)
    }
  }
}

/**
 * Segmented option group (difficulty / tabs). Buttons expose aria-pressed + is-active so
 * the S05A interactive smoke test can verify real state changes.
 */
export function createSegmentedControl({ options = [], value, className = '', itemClass = '', onChange = () => {}, ariaLabel = 'options' }) {
  const root = el('div', `fps-seg ${className}`.trim())
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', ariaLabel)
  const buttons = new Map()
  let current = value !== undefined ? value : options[0]?.value

  for (const opt of options) {
    const btn = el('button', `fps-seg-btn ${itemClass}`.trim())
    btn.type = 'button'
    btn.setAttribute('aria-pressed', 'false')
    btn.setAttribute('data-value', String(opt.value))
    if (opt.dataset) {
      for (const [k, v] of Object.entries(opt.dataset)) btn.setAttribute(`data-${k}`, String(v))
    }
    if (opt.label) btn.appendChild(el('span', 'fps-seg-label', opt.label))
    if (opt.subLabel) btn.appendChild(el('span', 'fps-seg-sub', opt.subLabel))
    const onClick = () => {
      if (opt.disabled) return
      setValue(opt.value)
      onChange(opt.value)
    }
    btn.addEventListener('click', onClick)
    buttons.set(opt.value, { btn, onClick, opt })
    root.appendChild(btn)
  }

  function setValue(next) {
    current = next
    for (const [val, entry] of buttons) {
      const active = val === current
      entry.btn.classList.toggle('is-active', active)
      entry.btn.setAttribute('aria-pressed', active ? 'true' : 'false')
      entry.btn.setAttribute('aria-selected', active ? 'true' : 'false')
      if (active) entry.btn.setAttribute('data-active', 'true')
      else entry.btn.removeAttribute('data-active')
    }
  }
  setValue(current)

  return {
    el: root,
    get value() {
      return current
    },
    setValue,
    dispose() {
      for (const entry of buttons.values()) entry.btn.removeEventListener('click', entry.onClick)
    }
  }
}

/**
 * Modal frame with scrim. The close button is always the FIRST button inside the panel
 * so automated smoke tests resolve the intended close control.
 */
export function createModalFrame({ id, title, subtitle = '', tone = 'amber', wide = false, onClose = () => {} }) {
  const root = el('div', `fps-modal${wide ? ' is-wide' : ''}`)
  root.setAttribute('data-modal', id)
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', title)
  root.hidden = true

  const scrim = el('div', 'fps-modal-scrim')
  const panel = el('div', `fps-modal-panel tone-${tone}`)
  const head = el('header', 'fps-modal-head')
  const closeBtn = el('button', 'fps-modal-close', 'CLOSE')
  closeBtn.type = 'button'
  closeBtn.setAttribute('data-action', 'close')
  const titles = el('div', 'fps-modal-titles')
  titles.append(el('div', 'fps-modal-kicker', `ISO-RING 07 // ${id.toUpperCase()}`))
  titles.append(el('h2', 'fps-modal-title', title))
  if (subtitle) titles.append(el('div', 'fps-modal-sub', subtitle))
  head.append(closeBtn, titles)
  const body = el('div', 'fps-modal-body')
  const foot = el('footer', 'fps-modal-foot')
  panel.append(head, body, foot)
  root.append(scrim, panel)

  const onCloseClick = () => {
    setOpen(false)
    onClose()
  }
  closeBtn.addEventListener('click', onCloseClick)

  let lastFocus = null
  function setOpen(open) {
    const next = Boolean(open)
    if (next === !root.hidden) return
    root.hidden = !next
    root.classList.toggle('is-open', next)
    if (next) {
      lastFocus = document.activeElement
      const first = panel.querySelector('[data-autofocus]') || closeBtn
      try {
        first.focus({ preventScroll: true })
      } catch {}
    } else if (lastFocus && typeof lastFocus.focus === 'function') {
      try {
        lastFocus.focus({ preventScroll: true })
      } catch {}
      lastFocus = null
    }
  }

  return {
    el: root,
    panel,
    body,
    foot,
    setOpen,
    get isOpen() {
      return !root.hidden
    },
    dispose() {
      closeBtn.removeEventListener('click', onCloseClick)
      root.remove()
    }
  }
}

/** Edge toast stack (pointer-transparent, outside center 30%). */
export function createToastStack({ parent, max = 4 }) {
  const root = el('div', 'fps-toasts')
  root.setAttribute('aria-live', 'polite')
  parent.appendChild(root)
  const items = []

  function push({ message, tone = 'info', durationMs = 2600, key = null } = {}) {
    if (!message) return null
    const node = el('div', `fps-toast tone-${tone}`)
    node.appendChild(svgIcon(tone === 'danger' ? 'alert' : tone === 'warn' ? 'warning' : 'info', 'fps-toast-icon'))
    node.appendChild(el('span', 'fps-toast-text', message))
    root.appendChild(node)
    const item = { node, timer: 0 }
    items.push(item)
    while (items.length > max) {
      const old = items.shift()
      clearTimeout(old.timer)
      old.node.remove()
    }
    item.timer = setTimeout(() => {
      node.classList.add('is-leaving')
      setTimeout(() => {
        node.remove()
        const i = items.indexOf(item)
        if (i >= 0) items.splice(i, 1)
      }, 260)
    }, durationMs)
    return node
  }

  return {
    el: root,
    push,
    clear() {
      for (const item of items) {
        clearTimeout(item.timer)
        item.node.remove()
      }
      items.length = 0
    },
    dispose() {
      this.clear()
      root.remove()
    }
  }
}

/** Bridge to the static 100% opaque boot splash rendered by workspace/index.html. */
export function createBootSplashBridge(selector = '#fps-boot-splash') {
  const node = typeof document !== 'undefined' ? document.querySelector(selector) : null
  const bar = node ? node.querySelector('[data-boot-progress]') : null
  const stage = node ? node.querySelector('[data-boot-stage]') : null
  const pct = node ? node.querySelector('[data-boot-pct]') : null
  return {
    node,
    setProgress(p, text) {
      if (!node) return
      const anim = window.__FPS_BOOT_ANIM__
      if (anim && typeof anim.stop === 'function') anim.stop()
      const clamped = clamp(Number(p) || 0, 0, 100)
      if (bar) bar.style.width = `${clamped.toFixed(1)}%`
      if (pct) setText(pct, `${Math.round(clamped)}%`)
      if (text && stage) setText(stage, text)
    },
    hide() {
      if (!node) return
      node.classList.add('is-hidden')
      setTimeout(() => node.remove(), 420)
    }
  }
}
