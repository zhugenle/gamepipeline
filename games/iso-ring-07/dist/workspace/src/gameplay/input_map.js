/**
 * Single-source key binding map (S06)
 *
 * Built from `design/controls_onboarding.json#keybindings` (S01 Pillar 1) so the runtime never
 * hardcodes a second key table. Falls back to the documented default bindings when the JSON is
 * unavailable (offline dist without design/).
 */

const CODE_ALIASES = {
  W: 'KeyW',
  A: 'KeyA',
  S: 'KeyS',
  D: 'KeyD',
  C: 'KeyC',
  R: 'KeyR',
  Q: 'KeyQ',
  E: 'KeyE',
  F: 'KeyF',
  H: 'KeyH',
  V: 'KeyV',
  X: 'KeyX',
  Z: 'KeyZ',
  G: 'KeyG',
  SHIFT: 'ShiftLeft',
  CTRL: 'ControlLeft',
  ALT: 'AltLeft',
  SPACE: 'Space',
  TAB: 'Tab',
  ESC: 'Escape',
  ENTER: 'Enter',
  LMB: 'Mouse0',
  MMB: 'Mouse1',
  RMB: 'Mouse2',
  '1': 'Digit1',
  '2': 'Digit2',
  '3': 'Digit3',
  '4': 'Digit4'
}

const DEFAULT_BINDINGS = [
  { action_id: 'move', keys: ['W', 'A', 'S', 'D'] },
  { action_id: 'sprint_jump', keys: ['Shift', 'Space'] },
  { action_id: 'crouch', keys: ['C'] },
  { action_id: 'fire', keys: ['LMB'] },
  { action_id: 'ads', keys: ['RMB'] },
  { action_id: 'reload', keys: ['R'] },
  { action_id: 'weapon_switch', keys: ['1', '2', '3'] },
  { action_id: 'tracker_ping', keys: ['Q'] },
  { action_id: 'sentry_quick', keys: ['E'] },
  { action_id: 'stock_bash', keys: ['F'] },
  { action_id: 'objective_panel', keys: ['TAB'] },
  { action_id: 'controls_help', keys: ['H'] },
  { action_id: 'pause_settings', keys: ['ESC'] }
]

function toCode(raw) {
  const key = String(raw || '').trim().toUpperCase()
  if (!key) return null
  if (CODE_ALIASES[key]) return CODE_ALIASES[key]
  if (/^KEY[A-Z]$/.test(key)) return key
  if (/^DIGIT\d$/.test(key)) return key
  if (/^MOUSE\d$/.test(key)) return key
  if (key.length === 1 && /[A-Z]/.test(key)) return 'Key' + key
  return null
}

function addCodes(target, name, rawKeys) {
  const list = Array.isArray(rawKeys) ? rawKeys : [rawKeys]
  for (const raw of list) {
    const code = toCode(raw)
    if (!code) continue
    if (!target[name]) target[name] = new Set()
    target[name].add(code)
    if (code === 'ShiftLeft') target[name].add('ShiftRight')
    if (code === 'ControlLeft') target[name].add('ControlRight')
  }
}

/**
 * @param {Array} keybindings S01 `controls_onboarding.json#keybindings`
 * @returns {Record<string, Set<string>>} action name -> KeyboardEvent.code / Mouse<n> set
 */
export function buildKeymap(keybindings = null) {
  const source = Array.isArray(keybindings) && keybindings.length > 0 ? keybindings : DEFAULT_BINDINGS
  const map = {}
  for (const entry of source) {
    const action = String(entry?.action_id || entry?.action || '').trim()
    const keys = entry?.keys || entry?.key || entry?.codes
    if (!action || !keys) continue
    switch (action) {
      case 'move':
        for (const raw of Array.isArray(keys) ? keys : [keys]) {
          const k = String(raw).trim().toUpperCase()
          if (k === 'W') addCodes(map, 'forward', [raw])
          else if (k === 'S') addCodes(map, 'back', [raw])
          else if (k === 'A') addCodes(map, 'left', [raw])
          else if (k === 'D') addCodes(map, 'right', [raw])
        }
        break
      case 'sprint_jump':
        for (const raw of Array.isArray(keys) ? keys : [keys]) {
          const k = String(raw).trim().toUpperCase()
          if (k === 'SPACE') addCodes(map, 'jump', [raw])
          else addCodes(map, 'sprint', [raw])
        }
        break
      case 'weapon_switch': {
        const list = Array.isArray(keys) ? keys : [keys]
        for (let i = 0; i < list.length; i++) addCodes(map, 'weapon' + (i + 1), [list[i]])
        break
      }
      case 'fire':
        addCodes(map, 'fire', keys)
        break
      case 'ads':
        addCodes(map, 'ads', keys)
        break
      case 'reload':
        addCodes(map, 'reload', keys)
        break
      case 'tracker_ping':
        addCodes(map, 'tracker', keys)
        break
      case 'sentry_quick':
        addCodes(map, 'sentry', keys)
        break
      case 'stock_bash':
        addCodes(map, 'bash', keys)
        break
      case 'crouch':
        addCodes(map, 'crouch', keys)
        break
      case 'objective_panel':
        addCodes(map, 'objective', keys)
        break
      case 'controls_help':
        addCodes(map, 'help', keys)
        break
      case 'pause_settings':
        addCodes(map, 'pause', keys)
        break
      default:
        addCodes(map, action, keys)
    }
  }
  const fallback = {
    forward: ['KeyW'],
    back: ['KeyS'],
    left: ['KeyA'],
    right: ['KeyD'],
    sprint: ['ShiftLeft'],
    jump: ['Space'],
    crouch: ['KeyC'],
    fire: ['Mouse0'],
    ads: ['Mouse2'],
    reload: ['KeyR'],
    weapon1: ['Digit1'],
    weapon2: ['Digit2'],
    weapon3: ['Digit3'],
    tracker: ['KeyQ'],
    sentry: ['KeyE'],
    bash: ['KeyF'],
    objective: ['Tab'],
    help: ['KeyH'],
    pause: ['Escape']
  }
  for (const [name, codes] of Object.entries(fallback)) {
    if (!map[name] || map[name].size === 0) addCodes(map, name, codes)
  }
  return map
}

export function keymapHas(keymap, action, code) {
  const set = keymap?.[action]
  return set ? set.has(code) : false
}

/** Human-readable label for a keybinding entry (used by prompts / QA snapshots). */
export function keyLabel(entry) {
  const keys = entry?.keys || entry?.key || []
  const list = Array.isArray(keys) ? keys : [keys]
  return list.map(k => String(k).trim().toUpperCase()).filter(Boolean).join(' / ')
}
