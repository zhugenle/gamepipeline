/**
 * S06 · 输入层（键盘 / 鼠标 / 指针锁定）
 * ---------------------------------------------------------------------------
 * 只负责采集状态与边沿事件，不含任何玩法逻辑；每帧末尾调用 endFrame() 清空边沿。
 */

export function createInput({ domElement } = {}) {
  const down = new Set()
  const pressed = new Set()
  const released = new Set()
  // 边沿队列：同一次按键必须恰好被消费一次。帧末清空的 Set 会把「同一帧内的两次按键」
  // 合并成一次（双击闪避在卡顿帧必失效），因此改用带时间戳的跨帧队列。
  const pressQueue = []
  const PRESS_TTL_MS = 250
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  const buttonsDown = [false, false, false, false, false]
  const buttonsPressed = new Set()
  const mouse = { dx: 0, dy: 0, wheel: 0 }
  let locked = false
  let everLocked = false
  let capture = false
  let lockListener = null

  const GAME_KEYS = new Set([
    'Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyF', 'KeyR', 'KeyV', 'KeyX', 'KeyC',
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'Digit1', 'Digit2', 'Digit3'
  ])

  function onKeyDown(e) {
    if (capture && GAME_KEYS.has(e.code)) e.preventDefault()
    if (e.repeat) return
    down.add(e.code)
    pressed.add(e.code)
    pressQueue.push({ code: e.code, t: now() })
  }

  function prunePressQueue(t) {
    while (pressQueue.length && t - pressQueue[0].t > PRESS_TTL_MS) pressQueue.shift()
  }

  function onKeyUp(e) {
    down.delete(e.code)
    released.add(e.code)
  }

  function onMouseDown(e) {
    if (e.button >= 0 && e.button < buttonsDown.length) {
      buttonsDown[e.button] = true
      buttonsPressed.add(e.button)
    }
    if (capture && e.target === domElement) e.preventDefault()
  }

  function onMouseUp(e) {
    if (e.button >= 0 && e.button < buttonsDown.length) buttonsDown[e.button] = false
  }

  function onMouseMove(e) {
    if (!locked) return
    mouse.dx += e.movementX || 0
    mouse.dy += e.movementY || 0
  }

  function onWheel(e) {
    if (!capture) return
    mouse.wheel += Math.sign(e.deltaY || 0)
  }

  function onContextMenu(e) {
    e.preventDefault()
  }

  function onBlur() {
    down.clear()
    for (let i = 0; i < buttonsDown.length; i++) buttonsDown[i] = false
  }

  function onPointerLockChange() {
    locked = typeof document !== 'undefined' && document.pointerLockElement === domElement
    if (locked) everLocked = true
    if (typeof lockListener === 'function') lockListener(locked)
  }

  function requestLock() {
    if (!domElement || typeof domElement.requestPointerLock !== 'function') return false
    if (typeof document !== 'undefined' && document.pointerLockElement === domElement) return true
    try {
      const p = domElement.requestPointerLock()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch {
      return false
    }
    return true
  }

  function exitLock() {
    if (typeof document !== 'undefined' && document.pointerLockElement === domElement) {
      try { document.exitPointerLock() } catch { /* ignore */ }
    }
  }

  function endFrame() {
    prunePressQueue(now())
    pressed.clear()
    released.clear()
    buttonsPressed.clear()
    mouse.dx = 0
    mouse.dy = 0
    mouse.wheel = 0
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('blur', onBlur)
    document.addEventListener('pointerlockchange', onPointerLockChange)
  }

  return {
    down,
    pressed,
    released,
    buttonsDown,
    buttonsPressed,
    mouse,
    get locked() { return locked },
    get everLocked() { return everLocked },
    setCapture(flag) { capture = Boolean(flag) },
    setLockListener(fn) { lockListener = fn },
    isDown: code => down.has(code),
    wasPressed: code => pressed.has(code),
    wasReleased: code => released.has(code),
    buttonDown: b => buttonsDown[b] === true,
    buttonPressed: b => buttonsPressed.has(b),
    /** 边沿只消费一次：按时间顺序取走队列中最早的一次按键，过期（>250ms）边沿自动丢弃 */
    consume(code) {
      prunePressQueue(now())
      for (let i = 0; i < pressQueue.length; i++) {
        if (pressQueue[i].code !== code) continue
        pressQueue.splice(i, 1)
        let pending = false
        for (let k = 0; k < pressQueue.length; k++) if (pressQueue[k].code === code) { pending = true; break }
        if (!pending) pressed.delete(code)
        return true
      }
      return false
    },
    consumeButton(b) {
      if (!buttonsPressed.has(b)) return false
      buttonsPressed.delete(b)
      return true
    },
    requestLock,
    exitLock,
    endFrame,
    dispose() {
      if (typeof window === 'undefined') return
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('pointerlockchange', onPointerLockChange)
    }
  }
}
