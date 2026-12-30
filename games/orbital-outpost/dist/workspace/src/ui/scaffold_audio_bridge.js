/**
 * S05A · 脚手架音频桥（Adapter Only · 零副作用）
 * --------------------------------------------------------------------------
 * 背景：当前 `src/main.js`（S04 脚手架 / S06 合龙前的过渡入口）按旧接口调用音频引擎：
 *   audio.ensureContext() / audio.updateListener() / audio.playSpatialSfx() /
 *   audio.playWeaponFire() / audio.playExplosion() / audio.setCombatMusicState()
 * 而 S02B 交付的 `src/audio/audio_engine.js` 实际导出的是：
 *   resume() / setListener() / playAt() / play() / fireWeapon() / setBgmState() / getState()
 * 两者不匹配会让 DEPLOY 冒烟与 playing 帧循环在第一帧抛 TypeError。
 *
 * S05A 无权修改 `src/audio/*` 与 `src/main.js`，因此通过 `index.html` 的 importmap 把
 * `main.js` 的 `./audio/audio_engine.js` 说明符重映射到本文件；本文件再以 `?real` 查询串
 * （与 importmap key 不同 URL，避免自映射死循环）导入真实引擎，逐属性复制后补齐别名。
 *
 * 约束：
 *   - 只做「同名别名转发」，不改写任何真实引擎行为，不主动 load() 音频资源；
 *   - 真实引擎的全部方法 / getter（manifest、context）原样保留；
 *   - S06 合龙后可直接删除本文件与 index.html 中对应的一条 importmap 映射。
 */

import { createAudioEngine as createRealAudioEngine } from '../audio/audio_engine.js?real'

export function createAudioEngine(options = {}) {
  const engine = createRealAudioEngine(options)
  const bridged = {}
  for (const key of Object.getOwnPropertyNames(engine)) {
    Object.defineProperty(bridged, key, Object.getOwnPropertyDescriptor(engine, key))
  }

  // 首次用户手势：创建 / 恢复 AudioContext（无 WebAudio 环境时静默降级，绝不阻断 DEPLOY）
  bridged.ensureContext = () => {
    try {
      const result = engine.resume()
      if (result && typeof result.catch === 'function') result.catch(() => {})
      return result
    } catch {
      return null
    }
  }
  bridged.updateListener = (position, forward, up) => engine.setListener(position, forward, up)
  bridged.playSpatialSfx = (eventId, position, gain = 1) =>
    position ? engine.playAt(eventId, position, { gain }) : engine.play(eventId, { gain })
  bridged.playWeaponFire = (weaponId, opts) => engine.fireWeapon(weaponId, opts)
  bridged.playExplosion = (eventId, position, opts) => engine.playAt(eventId, position, opts)
  bridged.setCombatMusicState = (state, opts) => engine.setBgmState(state, opts)
  bridged.getAudit = () => engine.getState()
  return bridged
}

export default createAudioEngine
