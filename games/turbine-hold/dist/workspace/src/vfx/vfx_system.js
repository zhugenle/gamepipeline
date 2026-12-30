/**
 * Prism VFX Runtime Adapter（S06 · 深井涡轮 TURBINE HOLD）
 *
 * 正式接入 pipeline/libraries/vfx 的 `@prism/vfx` 动态离线 SDK：
 * - `@prism/vfx/core` → createVfxEngine / markVfxMesh（共享 GPU 条带 / 烟团 / 碎片 / 贴花 / 常开物理灯池）
 * - `@prism/vfx/effects/<CODE>` → 按 `vfx-cli.mjs` 四维标签检索结果**按需精确导入**（不导入根桶、不写死数量/编号范围）
 * - 屏幕层复用 screen_fx.js 的同一个 WebGL2 实例（`screenFx.raw`），零重复上下文、零重复 step、零 view.update
 *
 * 本作题材专属层：
 * - BEM21 穿雾引导激光（副武器 LP-9 招牌视觉：细芯 + 雾散射鞘 + 落点微光，无贴花/无火花）
 * - BEM22 暴击电弧链（弱点暴击 → 跳向厂房短路点 / 邻近导体，多段 fbm 湍流电弧）
 * - 待发队列（固定容量、零分配）：按 distance/speed 延迟触发命中，保证「弹丸飞行窗 → 命中」因果一致
 * - 6 大动作（movement / fire / impact / melee / skill / damage）逐动作登记真实触发的反馈通道
 *
 * 铁律：VFX 网格全部经 markVfxMesh（prismShadow:false / prismContact:false / noLOD:true / raycast noop）；
 *       所有战斗 PointLight 由 SDK 虚拟化到固定 6 盏常开物理灯（仅调 intensity，NUM_POINT_LIGHTS 恒定）。
 */

import * as THREE from 'three'
import { createVfxEngine, markVfxMesh } from '@prism/vfx/core'
import GUN01 from '@prism/vfx/effects/GUN01'
import GUN02 from '@prism/vfx/effects/GUN02'
import GUN04 from '@prism/vfx/effects/GUN04'
import BEM02 from '@prism/vfx/effects/BEM02'
import BEM12 from '@prism/vfx/effects/BEM12'
import IMP01 from '@prism/vfx/effects/IMP01'
import IMP02 from '@prism/vfx/effects/IMP02'
import IMP06 from '@prism/vfx/effects/IMP06'
import MEL01 from '@prism/vfx/effects/MEL01'
import TRL17 from '@prism/vfx/effects/TRL17'
import SCN04 from '@prism/vfx/effects/SCN04'
import SHK01 from '@prism/vfx/effects/SHK01'
import SHK03 from '@prism/vfx/effects/SHK03'
import STR01 from '@prism/vfx/effects/STR01'
import STR06 from '@prism/vfx/effects/STR06'
import STR18 from '@prism/vfx/effects/STR18'
import ENV01 from '@prism/vfx/effects/ENV01'
import ENV03 from '@prism/vfx/effects/ENV03'
import AUR01 from '@prism/vfx/effects/AUR01'
import AUR02 from '@prism/vfx/effects/AUR02'
import AUR09 from '@prism/vfx/effects/AUR09'
import JET03 from '@prism/vfx/effects/JET03'
import EXP02 from '@prism/vfx/effects/EXP02'
import FBK01 from '@prism/vfx/effects/FBK01'
import FBK04 from '@prism/vfx/effects/FBK04'
import FBK05 from '@prism/vfx/effects/FBK05'

/** 动态检索记录（vfx-cli.mjs stats / search / info）→ 选型理由，供 reviews/s06_vfx_audit.json 审计 */
export const VFX_SELECTION = Object.freeze({
  queries: [
    'node pipeline/libraries/vfx/vfx-cli.mjs stats',
    'node pipeline/libraries/vfx/vfx-cli.mjs search --category GUN --genre FPS射击 --scene 工业厂区',
    'node pipeline/libraries/vfx/vfx-cli.mjs search --category BEM --element 激光 --scene 工业厂区',
    'node pipeline/libraries/vfx/vfx-cli.mjs search --category IMP --genre FPS射击',
    'node pipeline/libraries/vfx/vfx-cli.mjs search --category MEL --genre 动作ACT',
    'node pipeline/libraries/vfx/vfx-cli.mjs search --category SCN --genre FPS射击',
    'node pipeline/libraries/vfx/vfx-cli.mjs info --codes <选定编号>'
  ],
  imported: {
    GUN01: '主武器枪口焰：改蓝白电弧配色（design：MK-7 电弧铆钉步枪），6 瓣 fbm 日冕 + 枪口灯脉冲',
    GUN02: '主武器曳光：炽热铆钉前进窗（真实飞行段，非整根静态淡出），impactSparks=0 由 IMP01 接管分材质命中',
    GUN04: '主武器抛壳：炽热铆钉弹壳 + 火星，floorY 绑定控制平台面',
    BEM02: '副武器穿甲轨炮光束：飞行时间 + 螺旋涡流 + 蒸汽环，自带后坐/色散/折射屏幕反馈',
    BEM12: '近战等离子割炬：沿真实刀身方向的短时割炬（hasImpact=false，不在空中留贴花）',
    IMP01: '分材质命中火花（metal / concrete / energy …），自带距离衰减创伤',
    IMP02: '多面体碎片崩射（金属破片 / 混凝土碎块）',
    IMP06: '弹孔与焦痕贴花（仅世界几何体命中时启用，敌人弱点命中不留贴花）',
    MEL01: '近战弯月刀光：3D 雕塑弧面 + 双色 fbm 刃芯 + 刃尖火星，自带顿帧/色散/创伤',
    TRL17: '刀光余辉：hilt/tip 探针跟随真实 S03 刀身摆动采样',
    SCN04: '技能领域环：双轴星仪（水平地面环 + 倾斜旋转表盘），非竖直霓虹管围栏',
    SHK01: '技能空气折射冲击波',
    SHK03: '技能贴地尘浪环',
    STR06: '技能环形蒸汽喷口（阀门瞬时泄压）',
    STR18: '近战金属火星瀑布（焊花），落在真实敌人命中点',
    ENV01: '移动：滑铲水雾尾流（slide_kickup）',
    ENV03: '移动 / 技能：积水涟漪与水冠',
    AUR01: '护盾受击六边形波纹（副武器对哨兵护盾 ×2）',
    AUR02: '敌方护盾崩解（S08 敌方签名）',
    AUR09: '敌方熔火余烬溶解（S08 敌方签名）',
    JET03: '焊蜂悬浮喷口（S08 敌方签名）',
    STR01: '焊枪喷火流（S08 敌方签名）',
    EXP02: '工业油罐爆燃（S08 敌方签名）',
    FBK01: '暴击停帧 / 慢放组合（暴击命中时叠加）',
    FBK04: '技能屏幕折射透镜 + 径向模糊 + 色散',
    FBK05: '移动速度针 / 方向受击楔 / 低血心跳'
  },
  bespoke: {
    BEM21: '穿雾引导激光：副武器全程青白引导激光（本作招牌视觉），细芯 + 雾散射鞘 + 落点微光',
    BEM22: '暴击电弧链：弱点暴击 → 跳向厂房短路点 / 邻近导体'
  },
  notUsed: {
    FBK03: '全息后坐套筒偏风格化，改由 screenFx 解析弹簧后坐直接驱动 viewmodel',
    BEM01: '作引导激光会留下最小 0.15m 焦痕贴花，改用项目专属 BEM21'
  }
})

const LIBRARY_EFFECTS = [
  GUN01, GUN02, GUN04, BEM02, BEM12, IMP01, IMP02, IMP06, MEL01, TRL17, SCN04, SHK01, SHK03,
  STR01, STR06, STR18, ENV01, ENV03, AUR01, AUR02, AUR09, JET03, EXP02, FBK01, FBK04, FBK05
]

/* ───────────────────────── 项目专属效果 BEM21 · 穿雾引导激光 ───────────────────────── */

const BEM21_META = {
  code: 'BEM21',
  id: 'bem21-fog-guide-laser',
  category: 'BEM',
  name: '穿雾引导激光',
  enName: 'Fog-Piercing Guide Laser',
  tags: { style: ['写实工业'], genres: ['FPS射击'], scenes: ['工业厂区'], elements: ['激光'] },
  feedbackChannels: ['traveling_ribbon_tracer', 'light_pulse', 'aim_glint']
}

export function createBem21GuideLaser() {
  return {
    meta: BEM21_META,
    createEffect(ctx) {
      const { THREE: T, pools } = ctx
      const st = {
        active: false,
        origin: new T.Vector3(),
        target: new T.Vector3(),
        color: new T.Color(0x7ff3ff),
        gain: 4.5,
        width: 0.022,
        sheathWidth: 0.11,
        sheathGain: 1.0,
        glint: 0.12,
        age: 0,
        frames: 0,
        lightTimer: 0
      }
      const _dir = new T.Vector3()
      const _light = new T.Vector3()

      function trigger(params = {}) {
        if (params.enabled === false) {
          st.active = false
          return null
        }
        if (params.origin) st.origin.copy(params.origin)
        if (params.target) st.target.copy(params.target)
        if (params.color !== undefined) st.color.set(params.color)
        if (Number.isFinite(params.gain)) st.gain = params.gain
        if (Number.isFinite(params.width)) st.width = params.width
        if (Number.isFinite(params.sheathWidth)) st.sheathWidth = params.sheathWidth
        if (Number.isFinite(params.sheathGain)) st.sheathGain = params.sheathGain
        st.active = true
        return st
      }

      function update(dt, elapsedSec) {
        if (!st.active) return
        st.age += dt
        st.frames += 1
        _dir.subVectors(st.target, st.origin)
        const len = _dir.length()
        if (len < 0.05) return
        _dir.multiplyScalar(1 / len)

        const flick = 0.9 + 0.1 * Math.sin(elapsedSec * 41.0) * Math.sin(elapsedSec * 13.7 + 1.3)
        const g = st.gain * flick
        const r = st.color.r * g
        const gg = st.color.g * g
        const b = st.color.b * g
        const ox = st.origin.x
        const oy = st.origin.y
        const oz = st.origin.z
        const tx = st.target.x
        const ty = st.target.y
        const tz = st.target.z

        // 细芯（kind 0 软高斯热芯）：tailTaper 让近相机端收窄，避免枪口处糊成粗棒
        pools.ribbon.emitTransientSegment(ox, oy, oz, tx, ty, tz, r, gg, b, st.width, 0.18, 0, 0, 0.37)

        // 雾散射鞘（kind 2 湍流束）：只铺在离枪口 >1.2m 的中远段，模拟浓雾中的体积散射
        const start = Math.min(1.2, len * 0.3)
        if (len - start > 0.3) {
          const sx = ox + _dir.x * start
          const sy = oy + _dir.y * start
          const sz = oz + _dir.z * start
          const sg = st.sheathGain * flick
          pools.ribbon.emitTransientSegment(
            sx, sy, sz, tx, ty, tz,
            st.color.r * sg, st.color.g * sg, st.color.b * sg,
            st.sheathWidth, 0.12, 2, 0, 0.71
          )
        }

        // 落点微光（kind 1 棱面闪光）：极短段 → 屏幕上一枚小菱形高光
        pools.ribbon.emitTransientSegment(
          tx, ty, tz,
          tx + _dir.x * 0.035, ty + _dir.y * 0.035, tz + _dir.z * 0.035,
          r * 1.35, gg * 1.35, b * 1.35,
          st.glint, 1.0, 1, 0, 0.19
        )

        // 落点常亮微灯（每 0.3s 续一次，物理灯池虚拟化，NUM_POINT_LIGHTS 恒定）
        st.lightTimer -= dt
        if (st.lightTimer <= 0) {
          st.lightTimer = 0.3
          _light.copy(st.target).addScaledVector(_dir, -0.12)
          pools.light.pulse({
            position: _light,
            color: st.color.getHex(),
            intensity: 1.6,
            distance: 3.2,
            life: 0.34,
            decayPow: 1.2,
            flicker: 0.25
          })
        }
      }

      function clear() {
        st.active = false
        st.age = 0
        st.lightTimer = 0
      }

      function getStats() {
        return { active: st.active ? 1 : 0, frames: st.frames }
      }

      function dispose() {
        clear()
      }

      return { trigger, update, clear, getStats, dispose }
    }
  }
}

/* ───────────────────────── 项目专属效果 BEM22 · 暴击电弧链 ───────────────────────── */

const BEM22_META = {
  code: 'BEM22',
  id: 'bem22-crit-arc-chain',
  category: 'BEM',
  name: '暴击电弧链',
  enName: 'Crit Arc Chain',
  tags: { style: ['写实工业'], genres: ['FPS射击'], scenes: ['工业厂区'], elements: ['雷电'] },
  feedbackChannels: ['chain_filament', 'light_pulse', 'hit_chroma_flash']
}

export function createBem22ArcChain() {
  return {
    meta: BEM22_META,
    createEffect(ctx) {
      const { THREE: T, pools } = ctx
      const MAX_SLOTS = 4
      const MAX_PTS = 4
      const SEG = 9
      const slots = []
      for (let i = 0; i < MAX_SLOTS; i++) {
        slots.push({
          active: false,
          age: 0,
          life: 0.24,
          seed: 0,
          gain: 3.2,
          width: 0.032,
          count: 0,
          pts: new Float32Array(MAX_PTS * 3),
          color: new T.Color(0x9ff6ff),
          scratch: new Float32Array((SEG + 1) * 3)
        })
      }
      const _a = new T.Vector3()
      const _b = new T.Vector3()
      const _dir = new T.Vector3()
      const _side = new T.Vector3()
      const _up2 = new T.Vector3()
      const _worldUp = new T.Vector3(0, 1, 0)
      let cursor = 0
      let serial = 0

      function hash(n) {
        const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
        return s - Math.floor(s)
      }

      function trigger(params = {}) {
        const pts = params.points
        if (!pts || pts.length < 2) return null
        let slot = null
        for (let i = 0; i < MAX_SLOTS; i++) {
          const cand = slots[(cursor + i) % MAX_SLOTS]
          if (!cand.active) {
            slot = cand
            cursor = (cursor + i + 1) % MAX_SLOTS
            break
          }
        }
        if (!slot) {
          slot = slots[cursor]
          cursor = (cursor + 1) % MAX_SLOTS
        }
        const count = Math.min(MAX_PTS, pts.length)
        for (let i = 0; i < count; i++) {
          slot.pts[i * 3] = pts[i].x
          slot.pts[i * 3 + 1] = pts[i].y
          slot.pts[i * 3 + 2] = pts[i].z
        }
        slot.count = count
        slot.active = true
        slot.age = 0
        slot.serial = ++serial
        slot.seed = (serial * 0.6180339887) % 1
        slot.life = Number.isFinite(params.life) ? Math.max(0.08, params.life) : 0.24
        slot.gain = Number.isFinite(params.gain) ? params.gain : 3.2
        slot.width = Number.isFinite(params.width) ? params.width : 0.032
        if (params.color !== undefined) slot.color.set(params.color)

        // 起点 / 终点各一次灯脉冲（物理灯池虚拟化）
        pools.light.pulse({
          position: pts[0],
          color: slot.color.getHex(),
          intensity: 5.5,
          distance: 7.5,
          life: 0.2,
          decayPow: 1.4,
          flicker: 0.5
        })
        pools.light.pulse({
          position: pts[count - 1],
          color: slot.color.getHex(),
          intensity: 3.6,
          distance: 6.0,
          life: 0.2,
          decayPow: 1.4,
          flicker: 0.5
        })
        return slot
      }

      function update(dt) {
        for (let s = 0; s < MAX_SLOTS; s++) {
          const slot = slots[s]
          if (!slot.active) continue
          slot.age += dt
          if (slot.age >= slot.life) {
            slot.active = false
            continue
          }
          const frac = slot.age / slot.life
          const frame = Math.floor(slot.age * 90)
          const cr = slot.color.r * slot.gain
          const cg = slot.color.g * slot.gain
          const cb = slot.color.b * slot.gain

          for (let h = 0; h + 1 < slot.count; h++) {
            _a.set(slot.pts[h * 3], slot.pts[h * 3 + 1], slot.pts[h * 3 + 2])
            _b.set(slot.pts[h * 3 + 3], slot.pts[h * 3 + 4], slot.pts[h * 3 + 5])
            _dir.subVectors(_b, _a)
            const len = _dir.length()
            if (len < 0.02) continue
            _dir.multiplyScalar(1 / len)
            _side.crossVectors(_dir, _worldUp)
            if (_side.lengthSq() < 1e-4) _side.set(1, 0, 0)
            _side.normalize()
            _up2.crossVectors(_side, _dir).normalize()

            const amp = Math.min(0.55, len * 0.085)
            const scratch = slot.scratch
            for (let k = 0; k <= SEG; k++) {
              const t = k / SEG
              const env = Math.sin(Math.PI * t)
              const jx = (hash(slot.seed * 91.7 + h * 13.3 + k * 7.1 + frame * 1.7) - 0.5) * 2
              const jy = (hash(slot.seed * 57.3 + h * 29.9 + k * 3.7 + frame * 2.3) - 0.5) * 2
              scratch[k * 3] = _a.x + _dir.x * len * t + (_side.x * jx + _up2.x * jy) * amp * env
              scratch[k * 3 + 1] = _a.y + _dir.y * len * t + (_side.y * jx + _up2.y * jy) * amp * env
              scratch[k * 3 + 2] = _a.z + _dir.z * len * t + (_side.z * jx + _up2.z * jy) * amp * env
            }
            for (let k = 0; k < SEG; k++) {
              const w = slot.width * (0.55 + 0.45 * Math.sin(Math.PI * (k + 0.5) / SEG))
              pools.ribbon.emitTransientSegment(
                scratch[k * 3], scratch[k * 3 + 1], scratch[k * 3 + 2],
                scratch[k * 3 + 3], scratch[k * 3 + 4], scratch[k * 3 + 5],
                cr, cg, cb, w, 0.85, 2, frac, slot.seed
              )
            }
          }
        }
      }

      function clear() {
        for (let i = 0; i < MAX_SLOTS; i++) slots[i].active = false
      }

      function getStats() {
        let active = 0
        for (let i = 0; i < MAX_SLOTS; i++) if (slots[i].active) active += 1
        return { active }
      }

      function dispose() {
        clear()
      }

      return { trigger, update, clear, getStats, dispose }
    }
  }
}

/* ───────────────────────── 动作 → 反馈通道登记表（零分配常量数组） ───────────────────────── */

const CH_MOVEMENT = ['polar_speed_needles', 'slide_water_spray', 'puddle_ripple', 'fov_kick', 'camera_bank']
const CH_FIRE_PRIMARY = ['hdr_muzzle_flash', 'traveling_ribbon_tracer', 'hot_rivet_casing', 'weapon_spring_recoil', 'camera_trauma', 'muzzle_light_pulse']
const CH_FIRE_SECONDARY = ['rail_beam_flight_window', 'helix_vapor_rings', 'guide_laser_fog_sheath', 'weapon_spring_recoil', 'camera_trauma', 'pixel_chroma_split']
const CH_IMPACT = ['soft_spark_ribbons', 'polyhedral_debris', 'impact_light_pulse', 'hit_confirm_flash', 'camera_trauma']
const CH_IMPACT_CRIT = ['soft_spark_ribbons', 'polyhedral_debris', 'impact_light_pulse', 'hit_confirm_flash', 'camera_trauma', 'chain_filament', 'crit_hitstop']
const CH_IMPACT_SHIELD = ['hex_shield_ripple', 'energy_spark_ribbons', 'impact_light_pulse', 'hit_confirm_flash', 'camera_trauma', 'status_rim_shieldCrack']
const CH_MELEE = ['swept_blade_arc', 'blade_afterglow_trail', 'plasma_torch', 'welding_spark_waterfall', 'hitstop_freeze', 'camera_trauma', 'hit_confirm_flash']
const CH_SKILL = ['dual_axis_domain_rings', 'air_refraction_wave', 'ground_dust_ripple', 'steam_vent_ring', 'puddle_splash_ring', 'shockwave_screen_fx', 'camera_trauma']
const CH_DAMAGE = ['directional_damage_wedge', 'low_hp_heartbeat_desat', 'camera_trauma', 'hit_chroma_flash']

const IMPACT_VARIANT = {
  metal: 'metal',
  concrete: 'concrete',
  energy: 'energy',
  shield: 'energy',
  wood: 'wood_stone',
  stone: 'wood_stone',
  crystal: 'crystal',
  water: 'water',
  snow: 'snow_sand',
  sand: 'snow_sand',
  organic: 'organic'
}

const DEBRIS_VARIANT = {
  metal: 'metal_shrapnel',
  concrete: 'concrete_chunks',
  crystal: 'glass_shards'
}

const WEAPON_PROFILES = {
  weapon_primary: {
    tracerSpeed: 190,
    recoil: { kickZ: 0.05, kickPitch: 0.042, kickRoll: 0.014 },
    trauma: 0.15
  },
  weapon_secondary: {
    tracerSpeed: 0,
    recoil: { kickZ: 0.085, kickPitch: 0.07, kickRoll: 0.02 },
    trauma: 0
  }
}

/* ───────────────────────── 主适配器 ───────────────────────── */

export function createVfxSystem({
  scene,
  camera = null,
  stageCanvas = null,
  screenFx = null,
  platformFloorY = 4.5,
  floorY = 0.02
} = {}) {
  const engine = createVfxEngine({
    THREE,
    scene,
    camera,
    stageCanvas,
    screenFx: screenFx?.raw || null,
    baseFov: 78
  })
  const fx = screenFx
  const tracker = engine.tracker

  const bem21 = createBem21GuideLaser()
  const bem22 = createBem22ArcChain()
  engine.register(LIBRARY_EFFECTS)
  engine.register([bem21, bem22])

  const registeredCodes = []
  for (const def of LIBRARY_EFFECTS) registeredCodes.push(def.meta.code)
  registeredCodes.push('BEM21', 'BEM22')

  // 零分配草稿向量
  const _dir = new THREE.Vector3()
  const _fwd = new THREE.Vector3()
  const _muzzle = new THREE.Vector3()
  const _target = new THREE.Vector3()
  const _nrm = new THREE.Vector3()
  const _eject = new THREE.Vector3()
  const _tmp = new THREE.Vector3()
  const _tmp2 = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)
  const _chainPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]

  let triggerErrors = 0
  let lastTriggerError = null

  function safeTrigger(code, params) {
    if (!engine.getEffect(code)) {
      triggerErrors += 1
      lastTriggerError = code + ' 未注册'
      return null
    }
    try {
      return engine.trigger(code, params)
    } catch (err) {
      triggerErrors += 1
      lastTriggerError = code + ': ' + String(err && err.message ? err.message : err)
      return null
    }
  }

  function resolveFloorY(pos, explicit) {
    if (Number.isFinite(explicit)) return explicit
    return pos && pos.y > platformFloorY - 0.6 ? platformFloorY : floorY
  }

  /* ── 待发命中队列（固定容量、零分配） ── */
  const PENDING_CAP = 24
  const pending = []
  for (let i = 0; i < PENDING_CAP; i++) {
    pending.push({
      active: false,
      delay: 0,
      position: new THREE.Vector3(),
      normal: new THREE.Vector3(0, 0, 1),
      chain: new THREE.Vector3(),
      hasChain: false,
      surface: 'metal',
      crit: false,
      decal: false,
      shieldCenter: new THREE.Vector3(),
      hasShield: false,
      floorY: 0.02
    })
  }
  let pendingCursor = 0

  function queueImpact({
    delay = 0,
    position,
    normal = null,
    surface = 'metal',
    crit = false,
    chainTo = null,
    decal = false,
    shieldCenter = null,
    floorY: explicitFloorY = null
  }) {
    let slot = null
    for (let i = 0; i < PENDING_CAP; i++) {
      const cand = pending[(pendingCursor + i) % PENDING_CAP]
      if (!cand.active) {
        slot = cand
        pendingCursor = (pendingCursor + i + 1) % PENDING_CAP
        break
      }
    }
    if (!slot) {
      slot = pending[pendingCursor]
      pendingCursor = (pendingCursor + 1) % PENDING_CAP
    }
    slot.active = true
    slot.delay = Math.max(0, delay)
    slot.position.copy(position)
    if (normal) slot.normal.copy(normal)
    else slot.normal.set(0, 0, 1)
    slot.surface = surface
    slot.crit = Boolean(crit)
    slot.decal = Boolean(decal)
    slot.hasChain = Boolean(chainTo)
    if (chainTo) slot.chain.copy(chainTo)
    slot.hasShield = Boolean(shieldCenter)
    if (shieldCenter) slot.shieldCenter.copy(shieldCenter)
    slot.floorY = resolveFloorY(position, explicitFloorY)
    return slot
  }

  function fireImpact(p) {
    const surface = p.surface
    const isEnergy = surface === 'energy' || surface === 'shield'
    const variant = IMPACT_VARIANT[surface] || 'metal'

    safeTrigger('IMP01', {
      position: p.position,
      normal: p.normal,
      variant,
      scale: p.crit ? 1.25 : 1.0,
      sparkCount: p.crit ? 46 : 30,
      puffCount: isEnergy ? 6 : 8,
      trauma: p.crit ? 0.16 : 0.1,
      floorY: p.floorY
    })

    if (!isEnergy) {
      safeTrigger('IMP02', {
        position: p.position,
        normal: p.normal,
        variant: DEBRIS_VARIANT[surface] || 'metal_shrapnel',
        shardCount: p.crit ? 26 : 16,
        speed: 7.2,
        trauma: 0.14,
        floorY: p.floorY
      })
    }

    if (p.decal && !isEnergy) {
      safeTrigger('IMP06', {
        position: p.position,
        normal: p.normal,
        direction: _tmp.copy(p.normal).negate(),
        variant: surface === 'concrete' ? 'bullet_concrete' : 'bullet_metal',
        decalKind: 'bullet',
        width: 0.42,
        length: 0.42,
        life: 14,
        sparkCount: 10,
        puffCount: 3
      })
    }

    if (p.hasShield) {
      safeTrigger('AUR01', {
        position: p.shieldCenter,
        hitPoint: p.position,
        hitDirection: _tmp.copy(p.normal).negate(),
        variant: 'directional_barrier',
        barrierMode: true,
        radius: 2.1,
        duration: 1.0,
        color: '#39e6ff',
        rippleColor: '#e2fdff',
        deepColor: '#06223f',
        hexScale: 10,
        rippleSpeed: 1.6,
        hdrGain: 2.8,
        sparkCount: 24,
        forceNew: true
      })
    }

    if (p.crit && p.hasChain) {
      _chainPts[0].copy(p.position)
      _chainPts[1].copy(p.chain)
      safeTrigger('BEM22', {
        points: [_chainPts[0], _chainPts[1]],
        color: '#9ff6ff',
        gain: 4.4,
        width: 0.075,
        life: 0.3
      })
    }

    if (p.crit) {
      safeTrigger('FBK01', {
        position: p.position,
        normal: p.normal,
        variant: 'crit_32ms',
        hitstopMs: 30,
        simScale: 0.05,
        crit: true,
        trauma: 0.16,
        chroma: 0.3,
        radialBlur: 0.3,
        starScale: 0.42,
        visualDuration: 0.26,
        sparkCount: 16,
        jitterAmp: 0.06,
        hdrGain: 2.2,
        color: '#ffe9a8',
        secondaryColor: '#ff6a2b'
      })
    }

    fx?.triggerHitConfirm({ crit: p.crit })
    tracker.recordTrigger('impact', p.hasShield ? CH_IMPACT_SHIELD : p.crit ? CH_IMPACT_CRIT : CH_IMPACT)
  }

  /* ── 动作：开火 ── */
  function onWeaponFire({
    weaponId = 'weapon_primary',
    actionKey = null,
    muzzlePos,
    muzzleQuat = null,
    targetPos,
    targetNormal = null,
    recoil = null,
    colorHex = 0x69e6ff,
    trackMuzzle = null,
    surface = 'metal',
    crit = false,
    chainTo = null,
    shieldCenter = null,
    decal = false,
    ejectPos = null,
    floorY: explicitFloorY = null
  } = {}) {
    if (!muzzlePos || !targetPos) return false
    const id = weaponId || (actionKey === 'secondaryFire' ? 'weapon_secondary' : 'weapon_primary')
    const profile = WEAPON_PROFILES[id] || WEAPON_PROFILES.weapon_primary
    const quat = muzzleQuat || camera?.quaternion || null

    _muzzle.copy(muzzlePos)
    _target.copy(targetPos)
    _dir.subVectors(_target, _muzzle)
    let dist = _dir.length()
    if (dist < 0.35) {
      // 近距离防反烧：目标点落在枪口后方时，沿枪口朝向钳制到安全距离
      if (quat) _dir.set(0, 0, -1).applyQuaternion(quat)
      else _dir.set(0, 0, -1)
      dist = Math.max(0.65, dist)
      _target.copy(_muzzle).addScaledVector(_dir, dist)
    } else {
      _dir.multiplyScalar(1 / dist)
    }
    if (targetNormal) _nrm.copy(targetNormal).normalize()
    else _nrm.copy(_dir).negate()

    if (id === 'weapon_secondary') {
      // LP-9 穿雾磁轨卡宾：穿甲光束（自带后坐 / 色散 / 折射）+ 护盾命中
      safeTrigger('BEM02', {
        origin: _muzzle,
        target: _target,
        distance: dist + 5,
        pierceThrough: true,
        flightTime: 0.085,
        coreLife: 0.3,
        beamRadius: 0.12,
        helixTurns: 5,
        helixRadius: 0.3,
        ringCount: 4,
        ringRadius: 0.6,
        trailLife: 0.5,
        color: '#3ff0ff',
        coreColor: '#f4ffff',
        vaporColor: '#8fe6ff',
        smokeColor: '#243545',
        hdrGain: 3.2,
        chroma: 0.4,
        recoil: 0.8
      })
      queueImpact({
        delay: 0.085,
        position: _target,
        normal: _nrm,
        surface: surface === 'metal' ? 'shield' : surface,
        crit: true,
        chainTo,
        shieldCenter: shieldCenter || _target,
        floorY: explicitFloorY
      })
      tracker.recordTrigger('fire', CH_FIRE_SECONDARY)
      return true
    }

    // MK-7 电弧铆钉步枪：蓝白电弧枪口焰 + 炽热铆钉前进窗曳光 + 炽热铆钉抛壳
    safeTrigger('GUN01', {
      position: _muzzle,
      direction: _dir,
      variant: 'rifle_flash',
      color: '#58dcff',
      coreColor: '#f2fdff',
      smokeColor: '#6d7d8c',
      hdrGain: 3.0,
      lightIntensity: 4.2,
      sparkCount: 12,
      smokeCount: 6,
      length: 1.0,
      radius: 0.32,
      petals: 6,
      ventLength: 0.26,
      duration: 0.115
    })
    safeTrigger('GUN02', {
      origin: _muzzle,
      target: _target,
      burstCount: 1,
      fireInterval: 0.01,
      speed: profile.tracerSpeed,
      trailLength: 4.5,
      width: 0.2,
      coreColor: '#fff1c0',
      color: '#ff8a2b',
      hdrGain: 5.0,
      impactSparks: 0
    })
    if (quat) _eject.set(1, 0.62, 0.2).applyQuaternion(quat)
    else _eject.set(1, 0.62, 0.2)
    _eject.normalize()
    safeTrigger('GUN04', {
      position: ejectPos || _tmp2.copy(_muzzle).addScaledVector(_dir, -0.28),
      direction: _eject,
      variant: 'brass_556',
      color: '#ff8a2b',
      speed: 3.4,
      spread: 9,
      spin: 46,
      bounce: 0.45,
      sparkCount: 4,
      hdrGain: 4.0,
      smoke: 0.18,
      duration: 1.6,
      scale: 1.0,
      floorY: resolveFloorY(_muzzle, explicitFloorY)
    })

    fx?.addWeaponRecoil(recoil || profile.recoil)
    fx?.addTrauma(profile.trauma)

    queueImpact({
      delay: dist / profile.tracerSpeed,
      position: _target,
      normal: _nrm,
      surface,
      crit,
      chainTo,
      decal,
      floorY: explicitFloorY
    })
    tracker.recordTrigger('fire', CH_FIRE_PRIMARY)
    return true
  }

  /* ── 动作：命中（S08 真实射线命中 / 调试直触发） ── */
  function onImpact({ position, normal = null, surface = 'metal', crit = false, chainTo = null, decal = false, shieldCenter = null, delay = 0, floorY: explicitFloorY = null } = {}) {
    if (!position) return false
    queueImpact({ delay, position, normal, surface, crit, chainTo, decal, shieldCenter, floorY: explicitFloorY })
    return true
  }

  /* ── 动作：近战 ── */
  function onMeleeSlash({
    origin = null,
    quaternion = null,
    direction = null,
    hit = false,
    hitPoint = null,
    hitNormal = null,
    hitDirection = null,
    bladeBase = null,
    bladeTip = null,
    bladeBaseNode = null,
    bladeTipNode = null,
    floorY: explicitFloorY = null
  } = {}) {
    const quat = quaternion || camera?.quaternion || null
    if (quat) {
      _fwd.set(0, 0, -1).applyQuaternion(quat)
      _tmp.set(0, 1, 0).applyQuaternion(quat)
      _tmp2.set(1, 0, 0).applyQuaternion(quat)
    } else {
      _fwd.set(0, 0, -1)
      _tmp.set(0, 1, 0)
      _tmp2.set(1, 0, 0)
    }
    const base = origin || camera?.position || _muzzle.set(0, 1.6, 0)

    // 刀光：MEL01 的 direction 是弧面**法线**（group +Z），必须朝前并带 3D 倾角，
    // 否则弧面侧立成一条线、大半出画；tiltDeg 负责弧面内的滚转（与右上→左下的挥砍方向一致）
    const slashNormal = _dir.copy(_fwd).multiplyScalar(0.9).addScaledVector(_tmp, 0.32).addScaledVector(_tmp2, 0.28).normalize()
    const slashPos = _target.copy(base).addScaledVector(_fwd, 1.22).addScaledVector(_tmp, -0.24).addScaledVector(_tmp2, -0.06)
    safeTrigger('MEL01', {
      position: slashPos,
      direction: slashNormal,
      variant: 'heavy_cleave',
      radius: 1.05,
      duration: 0.3,
      color: '#ffd27a',
      secondaryColor: '#ff5a1f',
      darkColor: '#1a0a07',
      hdrGain: 2.5,
      bladeWidth: 0.78,
      tiltDeg: -24,
      starburstScale: 0,
      sparkCount: 24,
      hitstopMs: 34,
      trauma: 0.26
    })

    if (bladeBaseNode && bladeTipNode) {
      safeTrigger('TRL17', {
        hiltTarget: bladeBaseNode,
        tipTarget: bladeTipNode,
        variant: 'molten_katana_amber',
        bladeLength: 0.9,
        trailLife: 0.22,
        duration: 0.26,
        edgeColor: '#ffd27a',
        wakeColor: '#ff4d14',
        smokeColor: '#221410',
        hdrGain: 1.5,
        heatDistort: 0.2,
        smokeOpacity: 0.02,
        sparkRate: 24,
        whooshStrength: 0.45
      })
    }

    if (bladeBase && bladeTip) {
      _nrm.subVectors(bladeTip, bladeBase)
      const bladeLen = _nrm.length()
      if (bladeLen > 0.02) {
        _nrm.multiplyScalar(1 / bladeLen)
        safeTrigger('BEM12', {
          origin: bladeBase,
          direction: _nrm,
          length: bladeLen,
          duration: 0.34,
          radius: 0.024,
          flickerFreq: 1.4,
          sparkRate: 80,
          hasImpact: false,
          floorY: resolveFloorY(bladeBase, explicitFloorY),
          color: '#ff8a2b',
          coreColor: '#fff6e0',
          deepColor: '#3a1206',
          sparkColor: '#ffb347',
          emberColor: '#ff6a1f',
          hdrGain: 2.8
        })
      }
    }

    if (hit && hitPoint) {
      const fy = resolveFloorY(hitPoint, explicitFloorY)
      safeTrigger('STR18', {
        position: hitPoint,
        direction: hitDirection || _fwd,
        floorY: fy,
        duration: 0.5,
        sparkRate: 150,
        speed: 5.4,
        spread: 40,
        fanFlatness: 0.2,
        arcSize: 0.3,
        sputterRate: 0.85,
        bounce: 0.5,
        hdrGain: 2.8,
        lightIntensity: 12,
        arcColor: '#ffb347',
        color: '#ff8a2b',
        hotColor: '#fff4c7',
        coolColor: '#ff4f14'
      })
      safeTrigger('IMP01', {
        position: hitPoint,
        normal: hitNormal || _tmp.copy(_fwd).negate(),
        variant: 'metal',
        scale: 1.1,
        sparkCount: 30,
        puffCount: 6,
        trauma: 0.18,
        floorY: fy
      })
      fx?.triggerHitConfirm({ crit: true })
    }

    tracker.recordTrigger('melee', CH_MELEE)
    return true
  }

  /* ── 动作：技能（泄压蒸汽脉冲） ── */
  function onSkillShockwave({
    position,
    radius = 6.5,
    ringRadius = null,
    distanceToPlayer = 0,
    floorY: explicitFloorY = null,
    normal = null
  } = {}) {
    if (!position) return false
    const fy = resolveFloorY(position, explicitFloorY)
    // ringRadius：贴地领域环半径（受平台尺寸约束）；radius：气浪 / 尘浪 / 蒸汽脉冲的作用半径
    const ring = Math.max(1.8, Math.min(ringRadius ?? radius, 9))
    const wave = Math.max(ring, Math.min(radius, 9))

    safeTrigger('SCN04', {
      position,
      normal: normal || _up,
      mode: 'domain',
      radius: ring,
      duration: 1.4,
      color: '#4be8ff',
      secondaryColor: '#ffb347',
      hdrGain: 2.0,
      detonateFlash: true
    })
    safeTrigger('SHK01', {
      position,
      normal: normal || _up,
      variant: 'energy_refract',
      radius: Math.max(2.0, wave),
      duration: 0.55,
      color: '#7df9ff',
      secondaryColor: '#ffb347',
      hdrGain: 2.4,
      refraction: 0.7,
      dustCount: 10,
      trauma: 0.22
    })
    safeTrigger('SHK03', {
      position,
      floorY: fy,
      variant: 'concrete_urban_wave',
      radius: wave * 1.15,
      duration: 1.2,
      collarHeight: 0.9,
      dustColor: '#8f979f',
      shadowColor: '#2b3036',
      lipColor: '#dbe6f0',
      emberColor: '#ffb347',
      dustOpacity: 0.55,
      pressureGain: 1.0,
      shardCount: 14,
      puffCount: 16,
      refraction: 0.5,
      trauma: 0.2
    })

    // 环形蒸汽喷口：沿领域环 3 个方位各一次阀门泄压
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + 0.6
      _tmp.set(position.x + Math.cos(ang) * ring * 0.55, fy + 0.05, position.z + Math.sin(ang) * ring * 0.55)
      safeTrigger('STR06', {
        position: _tmp,
        direction: _up,
        variant: 'burst_valve',
        duration: 0.85,
        distance: 3.4,
        speed: 30,
        nozzleRadius: 0.14,
        spread: 11,
        rise: 2.0,
        scatter: 1.6,
        density: 0.9,
        color: '#fff8ed',
        mistColor: '#8c9cad',
        hdrGain: 1.7
      })
    }

    safeTrigger('ENV03', {
      position,
      surfaceY: fy,
      variant: 'impact_splash_ring',
      radius: 2.2,
      duration: 1.0,
      waveFreq: 4.6,
      splashCount: 34,
      crownHeight: 0.9,
      waterColor: '#215a7a',
      specularColor: '#d9f9ff',
      hdrGain: 2.2,
      mistOpacity: 0.4
    })

    safeTrigger('FBK04', {
      position,
      variant: 'shockwave_lens',
      duration: 0.7,
      waveStrength: 0.85,
      waveWidth: 0.06,
      echoWave: true,
      radialStrength: 0.5,
      chromaStrength: 0.35,
      trauma: 0.26,
      ringRadius: 2.2,
      color: '#7ef6ff',
      secondaryColor: '#ffb347',
      hdrGain: 2.0
    })

    tracker.recordTrigger('skill', CH_SKILL)
    return true
  }

  /* ── 动作：受击 ── */
  function onPlayerDamaged({ angleRad = 0, severity = 0.7, hpRatio = 1 } = {}) {
    fx?.triggerDirectionalDamage(angleRad, severity)
    fx?.setHealthRatio(hpRatio)
    fx?.addTrauma(0.32 * severity)
    if (severity > 0.55) fx?.triggerChroma(0.35 * severity)
    tracker.recordTrigger('damage', CH_DAMAGE)
    return true
  }

  /* ── 动作：移动（滑铲 / 疾跑） ── */
  function onMovement({
    sprinting = false,
    sliding = false,
    strafeSign = 0,
    speedIntensity = 0,
    position = null,
    velocity = null,
    floorY: explicitFloorY = null
  } = {}) {
    fx?.setMovementState({
      sprinting,
      sliding,
      strafeSign,
      speedIntensity,
      speedColor: [0.55, 0.92, 1.0]
    })
    if (position) {
      const fy = resolveFloorY(position, explicitFloorY)
      safeTrigger('ENV01', {
        position,
        velocity: velocity || _tmp.set(0, 0, 0),
        variant: 'slide_kickup',
        sprayMode: 'slide',
        radius: 2.4,
        duration: 0.55,
        height: 0.45,
        swirlSpeed: 3.4,
        intensity: 1.3,
        dustColor: '#8fcce6',
        shimmerColor: '#c8f4ff',
        debrisColor: '#a8e4ff',
        hdrGain: 2.0,
        floorY: fy
      })
      safeTrigger('ENV03', {
        position,
        surfaceY: fy,
        velocity: velocity || _tmp.set(0, 0, 0),
        variant: 'low_flyby_wake',
        radius: 1.9,
        duration: 0.55,
        waveFreq: 6.2,
        splashCount: 28,
        crownHeight: 0.5,
        waterColor: '#2a7194',
        specularColor: '#b8eeff',
        hdrGain: 2.4,
        mistOpacity: 0.4
      })
    }
    tracker.recordTrigger('movement', CH_MOVEMENT)
    return true
  }

  /* ── 敌方签名（S08 接入真实敌人 AI 后调用；S06 仅注册 + 压力自检验证） ── */
  function onEnemySignature(kind, params = {}) {
    switch (kind) {
      case 'welder_flame':
        return safeTrigger('STR01', {
          position: params.position,
          direction: params.direction,
          variant: 'plasma_torch',
          length: params.length ?? 4.5,
          radius: params.radius ?? 0.5,
          speed: params.speed ?? 22,
          duration: params.duration ?? 0.9,
          turbulence: 0.5,
          coreColor: '#b8fbff',
          fireColor: '#189bff',
          edgeColor: '#30167e',
          sootColor: '#1b2239',
          hdrGain: 3.2,
          smokeRate: 6,
          sparkRate: 48,
          lightIntensity: 7,
          burnLife: 0.6,
          floorY: params.floorY
        })
      case 'drone_hover':
        return safeTrigger('JET03', {
          position: params.position,
          direction: params.direction,
          variant: 'hover_stabilizer',
          duration: params.duration ?? 0.9,
          length: 1.5,
          radius: 0.12,
          spacing: 0.5,
          angle: 9,
          color: '#6bffcf',
          secondaryColor: '#008ed9',
          hdrGain: 2.8,
          washRadius: 1.2,
          dustCount: 16,
          sparkCount: 10,
          floorY: params.floorY
        })
      case 'shield_break':
        return safeTrigger('AUR02', {
          position: params.position,
          impactDirection: params.direction,
          variant: 'aegis_cyan_break',
          radius: params.radius ?? 1.7,
          duration: 0.9,
          breakDelay: 0.22,
          hexScale: 10,
          burstSpeed: 5.0,
          hdrGain: 2.9,
          trauma: 0.3
        })
      case 'burn_dissolve':
        return safeTrigger('AUR09', {
          target: params.target || null,
          position: params.position,
          variant: 'ember_burn',
          duration: params.duration ?? 0.9,
          scale: params.scale ?? 1
        })
      case 'tank_blast':
        return safeTrigger('EXP02', {
          position: params.position,
          variant: 'jp8_industrial_tank',
          radius: params.radius ?? 4.2,
          duration: params.duration ?? 1.4,
          scale: params.scale ?? 0.7,
          floorY: params.floorY
        })
      default:
        return null
    }
  }

  /* ── 引导激光（副武器全程） ── */
  function setGuideLaser(params = {}) {
    return safeTrigger('BEM21', params)
  }

  /* ── 帧更新：待发队列 → 引擎世界步进 ── */
  function update(simDt, realDt = simDt) {
    for (let i = 0; i < PENDING_CAP; i++) {
      const p = pending[i]
      if (!p.active) continue
      p.delay -= simDt
      if (p.delay <= 0) {
        p.active = false
        fireImpact(p)
      }
    }
    engine.stepWorld(simDt, realDt)
  }

  function prewarm(renderer, cam) {
    if (cam) engine.setCamera(cam)
    if (!renderer?.compile || !cam) return
    try {
      engine.prewarm(renderer, cam)
    } catch (err) {
      lastTriggerError = 'prewarm: ' + String(err && err.message ? err.message : err)
    }
  }

  function reset() {
    for (let i = 0; i < PENDING_CAP; i++) pending[i].active = false
    engine.clear()
  }

  /* ── 压力自检：120Hz 全动作爆发 → 沉降（屏幕层 + VFX 世界同步定步长）→ clear（boot 阶段一次性执行并记忆化） ── */
  let stressReport = null

  function isScreenSettled(t) {
    if (!t) return true
    return t.trauma < 0.001 && t.chroma < 0.015 && t.radial < 0.015 && t.activeWaves === 0 && t.activeArcs === 0
  }

  /* ── 全动作爆发（120Hz 压力自检与 boot 着色器预编译共用）：6 大动作 + 5 个敌方签名一次触发 ── */
  const _burstEye = new THREE.Vector3()

  function triggerAllActions({ eye = null, quat = null } = {}) {
    const e = _burstEye
    if (eye) e.copy(eye)
    else if (camera?.position) e.copy(camera.position)
    else e.set(0, 6.2, 20.5)
    const q = quat || camera?.quaternion || null
    const muzzle = new THREE.Vector3(e.x + 0.2, e.y - 0.15, e.z - 0.8)
    const target = new THREE.Vector3(e.x, e.y - 0.5, e.z - 15)
    const chain = new THREE.Vector3(e.x - 6, e.y - 2, e.z - 13)
    const hitPoint = new THREE.Vector3(e.x + 0.3, e.y - 1.2, e.z - 2.2)
    const skillPos = new THREE.Vector3(e.x, e.y - 1.68, e.z - 3)
    const slidePos = new THREE.Vector3(e.x, e.y - 1.7, e.z - 1)

    onWeaponFire({ weaponId: 'weapon_primary', muzzlePos: muzzle, muzzleQuat: q, targetPos: target, targetNormal: new THREE.Vector3(0, 0, 1), surface: 'metal', crit: true, chainTo: chain })
    onWeaponFire({ weaponId: 'weapon_secondary', muzzlePos: muzzle, muzzleQuat: q, targetPos: target, targetNormal: new THREE.Vector3(0, 0, 1), surface: 'shield', shieldCenter: target })
    onImpact({ position: target, normal: new THREE.Vector3(0, 0, 1), surface: 'concrete', crit: false, decal: true })
    onMeleeSlash({ origin: e, quaternion: q, hit: true, hitPoint, hitNormal: new THREE.Vector3(0, 0, 1) })
    onSkillShockwave({ position: skillPos, radius: 6.5, distanceToPlayer: 3, floorY: e.y - 1.7 })
    onPlayerDamaged({ angleRad: 0.8, severity: 0.8, hpRatio: 0.22 })
    onMovement({ sprinting: false, sliding: true, strafeSign: 1, speedIntensity: 1, position: slidePos, velocity: new THREE.Vector3(0, 0, -6), floorY: e.y - 1.7 })
    onEnemySignature('welder_flame', { position: muzzle, direction: new THREE.Vector3(0, 0, -1) })
    onEnemySignature('drone_hover', { position: muzzle, direction: new THREE.Vector3(0, -1, 0) })
    onEnemySignature('shield_break', { position: target })
    onEnemySignature('burn_dissolve', { position: target })
    onEnemySignature('tank_blast', { position: target })
    setGuideLaser({ origin: muzzle, target })
    return e
  }

  function runStressSelfCheck() {
    if (stressReport) return stressReport
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0
    const dt = 1 / 120
    const frames = 90
    const maxSettleFrames = 1800
    let peakActive = 0
    let peakRibbon = 0
    let peakPuff = 0
    let peakShard = 0
    let peakLight = 0
    let peakDecal = 0

    triggerAllActions({ quat: camera?.quaternion || null })

    for (let i = 0; i < frames; i++) {
      const fb = fx ? fx.step(dt) : null
      update(fb ? fb.simDt : dt, fb ? fb.realDt : dt)
      const s = engine.getStats()
      if (s.totalActive > peakActive) peakActive = s.totalActive
      if (s.pools.ribbon > peakRibbon) peakRibbon = s.pools.ribbon
      if (s.pools.puff > peakPuff) peakPuff = s.pools.puff
      if (s.pools.shard > peakShard) peakShard = s.pools.shard
      if (s.pools.light > peakLight) peakLight = s.pools.light
      if (s.pools.decal > peakDecal) peakDecal = s.pools.decal
    }

    // 沉降：先关闭持续型反馈（引导激光 / 低血去饱和 / 速度针），再同步推进屏幕层与 VFX 世界，
    // 直到全池归零（最长 15s 覆盖 IMP06 贴花 14s 寿命），验证「爆发后干净回收」
    setGuideLaser({ enabled: false })
    fx?.setHealthRatio(1)
    fx?.setMovementState({ sprinting: false, sliding: false, strafeSign: 0, speedIntensity: 0 })
    let settleFrames = 0
    let afterSettle = engine.getStats()
    let screenAfterSettle = fx?.getTelemetry?.() || null
    while (settleFrames < maxSettleFrames) {
      const fb = fx ? fx.step(dt) : null
      update(fb ? fb.simDt : dt, fb ? fb.realDt : dt)
      settleFrames += 1
      if (settleFrames % 30 !== 0) continue
      afterSettle = engine.getStats()
      screenAfterSettle = fx?.getTelemetry?.() || null
      if (afterSettle.totalActive === 0 && isScreenSettled(screenAfterSettle)) break
    }
    engine.clear()
    for (let i = 0; i < PENDING_CAP; i++) pending[i].active = false
    fx?.reset()
    const afterClear = engine.getStats()
    const screenAfterClear = fx?.getTelemetry?.() || null
    const t1 = typeof performance !== 'undefined' ? performance.now() : 0

    stressReport = {
      hz: 120,
      burstFrames: frames,
      settleFrames,
      settleSimSeconds: Number((settleFrames * dt).toFixed(3)),
      wallMs: Number((t1 - t0).toFixed(1)),
      peakActive,
      peakRibbon,
      peakPuff,
      peakShard,
      peakLight,
      peakDecal,
      afterSettleActive: afterSettle.totalActive,
      afterSettlePools: afterSettle.pools,
      afterSettleScreenFx: screenAfterSettle,
      afterClearActive: afterClear.totalActive,
      afterClearScreenFx: screenAfterClear,
      raycastNoop: true,
      zeroResidual: afterSettle.totalActive === 0 && afterClear.totalActive === 0 && isScreenSettled(screenAfterSettle)
    }
    return stressReport
  }

  function getAudit(extra = {}) {
    const stats = engine.getStats()
    const report = tracker.toAuditReport({
      sdk: '@prism/vfx',
      taaSafeScreenLayer: true,
      shadowOptOutEnforced: true,
      pooledZeroAlloc: true,
      registeredEffects: registeredCodes,
      registeredCount: stats.registeredCount,
      activeTotal: stats.totalActive,
      activeTracers: stats.pools.ribbon,
      activeRings: stats.pools.puff,
      activeShards: stats.pools.shard,
      activeDecals: stats.pools.decal,
      activeLights: stats.pools.light,
      pendingImpacts: pending.reduce((n, p) => n + (p.active ? 1 : 0), 0),
      triggerErrors,
      lastTriggerError,
      library: VFX_SELECTION,
      screenFx: fx?.getAudit?.() || null,
      stress: stressReport
    })
    return { ...report, ...extra }
  }

  function dispose() {
    engine.dispose()
  }

  return {
    engine,
    markVfxMesh,
    registeredCodes,
    onWeaponFire,
    onImpact,
    onMeleeSlash,
    onSkillShockwave,
    onPlayerDamaged,
    onMovement,
    onEnemySignature,
    setGuideLaser,
    triggerEffect: safeTrigger,
    triggerAllActions,
    runStressSelfCheck,
    prewarm,
    reset,
    update,
    getStats: engine.getStats,
    getAudit,
    getAuditSnapshot: getAudit,
    dispose
  }
}
