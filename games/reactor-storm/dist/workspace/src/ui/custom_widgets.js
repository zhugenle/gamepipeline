/**
 * Style-Native Custom FPS Widgets — 核堆暴雨 · REACTOR STORM (S05 · 3A 视觉重构)
 *
 * 延展自锁定套件 ui-kits/A06@0.4.0（工业危区巨石），严格遵守 Prism-UI-Component-Standard §3.4 七条红线：
 * 1. 主题色一律经 getThemeTokens() / getComputedStyle() 动态读取，零硬编码旧套件色
 * 2. 零裸露原生 checkbox / radio / range / select 控件（全部走套件工厂或自绘轨道）
 * 3. 零 Unicode 占位图标 —— 图标均为内联 SVG 原创矢量线稿 / 填充矢量或 Canvas 2D
 * 4. 继承套件字体族与字重（Bahnschrift / Cascadia Mono）
 * 5. 统一「切角深暗半透明玻璃 + 1px 精密发丝线 + 克制发光点缀」现代 3A FUI 语言
 * 6. Canvas 2D 仅在真实状态或主题变化时重绘（脏值闸门），零 60Hz 强制重排
 * 7. 每个含 Canvas 的节点均注册 dataset.prismRepaint = '1' 与 _prismRepaint 动态换色回调
 *
 * 视觉基准：concept/ui_main_menu_concept.png + concept/ui_gameplay_hud_concept.png
 * （仅参照 UI 布局与样式；3D 模型与场景严格沿用 S03/S04 实机资产）
 */

import { getThemeTokens } from 'ui-kits/A06@0.4.0'

const STYLE_ID = 'fps-ui-kit-style'
const SVG_NS = 'http://www.w3.org/2000/svg'

/** art_bible.color_script.accent_10「反应堆青」—— 仅用于 Canvas 重绘元素，不覆盖 A06 主题变量 */
const REACTOR_CYAN = '#39e6ff'

/* ------------------------------------------------------------------ 原创矢量线稿 */

/** 三把出战武器的 1.3px 工程线稿（枪口朝左，viewBox 160x56，stroke-only，严禁实心白块） */
export const WEAPON_ART = {
  rifle: [
    'M3 18h7v18H3z',
    'M10 21h82v4H10z',
    'M10 29h82v4H10z',
    'M14 25v4M22 25v4M30 25v4M38 25v4M46 25v4M54 25v4M62 25v4M70 25v4M78 25v4M86 25v4',
    'M92 16h36v21H92z',
    'M97 9h23v7H97z',
    'M94 10.5h3v4h-3z',
    'M120 11h4v3h-4z',
    'M128 20l27-3v21l-27-3z',
    'M103 37l7 15h9l-5-15z',
    'M119 37v13h11V37',
    'M108 37q4 7 10 0'
  ],
  shotgun: [
    'M4 22h72v6H4z',
    'M4 30h72v4H4z',
    'M28 26h32v10H28z',
    'M34 26v10M40 26v10M46 26v10M52 26v10',
    'M76 18h34v20H76z',
    'M110 21l44-3v20l-44-3z',
    'M88 38l5 13h8l-4-13z',
    'M79 38q3 6 9 0',
    'M72 22h4v12h-4z'
  ],
  blade: [
    'M4 28L78 20v16L4 28z',
    'M12 28h62',
    'M78 15h7v26h-7z',
    'M85 23h36v10H85z',
    'M121 21h12v14h-12z',
    'M91 23v10M97 23v10M103 23v10M109 23v10M115 23v10'
  ]
}
export const WEAPON_VIEWBOX = '0 0 160 56'

/** 击杀流敌人线稿小图标（viewBox 24x24） */
export const ENEMY_ART = {
  wasp: 'M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM3 6.5h6.5M14.5 6.5H21M9.5 6.5v3.5M14.5 6.5v3.5M9 15.5l-2.5 3.5M15 15.5l2.5 3.5M12 14.5v5',
  trooper: 'M12 3.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM7.5 8.5h9v7h-9zM7.5 10.5h-3v5h3M16.5 10.5h3v5h-3M10 15.5v5M14 15.5v5M8.5 20.5h3M12.5 20.5h3',
  crawler: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM8.5 10l-4-3M8 12H3.5M8.5 14l-4 3M15.5 10l4-3M16 12h4.5M15.5 14l4 3',
  bulwark: 'M12 3l7 3v6c0 4.4-3 7.4-7 9-4-1.6-7-4.6-7-9V6zM8 10.5h8M8 13.5h8',
  boss: 'M4 19h16M5 19V9.5l3.5 4L12 6l3.5 7.5L19 9.5V19M9 21.5h6'
}
export const ENEMY_VIEWBOX = '0 0 24 24'

/** 技能徽章填充矢量图标（viewBox 32x32） */
export const SKILL_ART = {
  bolt: ['M19 3L8 18h6.5L12 29l12-17h-7z'],
  nova: [
    'M16 4a12 12 0 1 0 0 24a12 12 0 1 0 0-24zm0 3.4a8.6 8.6 0 1 1 0 17.2a8.6 8.6 0 1 1 0-17.2z',
    'M15 1h2v6h-2zM15 25h2v6h-2zM1 15h6v2H1zM25 15h6v2h-6z',
    'M16 13.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 1 0 0-4.8z'
  ],
  flame: ['M16 3c4 5 8.5 8.5 8.5 14.5A8.5 8.5 0 0 1 16 26a8.5 8.5 0 0 1-8.5-8.5c0-3.5 2-5.5 3.2-7.8.8 2.2 2 3.6 3.3 3.6 0-4 1-7 2-10.3z']
}
export const SKILL_VIEWBOX = '0 0 32 32'

/* ------------------------------------------------------------------ 样式 */

/** 技能 id / 图标名 → 矢量图标键（兼容 S08 运行时传入的 drone 等别名） */
const SKILL_ICON_ALIAS = { overcharge: 'bolt', arc_nova: 'nova', meltdown: 'flame', drone: 'nova', bolt: 'bolt', nova: 'nova', flame: 'flame' }

export function ensureUiStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
/* ===== 基础层：切角深暗半透明玻璃 + 1px 发丝线 + 克制发光点缀 ===== */
.fps-ui-layer{position:relative;width:100%;height:100%;pointer-events:none;overflow:hidden;
  color:var(--a06-text,#f3f4f0);
  --fps-cyan:#39e6ff;--fps-ice:#9fe4ff;--fps-amber:#ffb020;
  --fps-hair:rgba(214,228,240,.18);--fps-hair-strong:rgba(214,228,240,.38);
  --fps-glass:rgba(9,13,19,.62);--fps-glass-2:rgba(14,20,28,.72);
  --fps-mono:"Cascadia Mono",Consolas,monospace;
  font-family:Bahnschrift,"DIN Alternate","Segoe UI","Microsoft YaHei UI","PingFang SC",system-ui,sans-serif}
.fps-ui-layer *{box-sizing:border-box}
.fps-reticle-layer{pointer-events:none!important}
.fps-ui-layer .a06-monolith,.fps-ui-layer .a06-plate,.fps-ui-layer .a06-x-panel{
  background:var(--fps-glass-2);border:1px solid var(--fps-hair);border-radius:0;
  box-shadow:0 12px 30px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,255,255,.06)}
.fps-ui-layer .a06-x-panel{padding:14px 16px 12px;backdrop-filter:blur(9px) saturate(120%)}

/* ===== Gameplay HUD ===== */
.fps-hud{position:absolute;inset:0;pointer-events:none}
.fps-hud [data-hud-slot]{gap:10px}
.fps-hud [data-hud-slot="top-center"]{gap:9px;align-items:center}
.fps-hud [data-hud-slot="top-left"],.fps-hud [data-hud-slot="top-right"]{width:340px}
.fps-hud [data-hud-slot="bottom-center"]{padding-bottom:8px}
.fps-hud [data-hud-slot="bottom-right"],.fps-hud [data-hud-slot="bottom-left"]{padding-bottom:6px}

/* --- 顶中：无框极简刻度罗盘 --- */
.fps-cmp{position:relative;width:560px;height:54px}
.fps-cmp-win{position:absolute;left:0;right:0;overflow:hidden}
.fps-cmp-lb-win{top:0;height:30px;
  -webkit-mask-image:linear-gradient(90deg,transparent 0,#000 13%,#000 calc(50% - 54px),transparent calc(50% - 46px),transparent calc(50% + 46px),#000 calc(50% + 54px),#000 87%,transparent 100%);
  mask-image:linear-gradient(90deg,transparent 0,#000 13%,#000 calc(50% - 54px),transparent calc(50% - 46px),transparent calc(50% + 46px),#000 calc(50% + 54px),#000 87%,transparent 100%)}
.fps-cmp-tk-win{top:33px;height:13px;
  -webkit-mask-image:linear-gradient(90deg,transparent 0,#000 13%,#000 87%,transparent 100%);
  mask-image:linear-gradient(90deg,transparent 0,#000 13%,#000 87%,transparent 100%)}
.fps-cmp-strip{position:absolute;left:0;top:0;width:0;height:100%;will-change:transform}
.fps-cmp-lb{position:absolute;top:7px;transform:translateX(-50%);font-size:12px;font-weight:700;letter-spacing:.08em;
  color:rgba(255,255,255,.68);text-shadow:0 1px 3px rgba(0,0,0,.85);white-space:nowrap}
.fps-cmp-lb[data-card="1"]{color:#fff;font-size:14px;font-weight:800;top:5px}
.fps-cmp-tick{position:absolute;bottom:0;width:1px;background:rgba(255,255,255,.4)}
.fps-cmp-tick[data-lv="1"]{height:4px}
.fps-cmp-tick[data-lv="2"]{height:7px;background:rgba(255,255,255,.6)}
.fps-cmp-tick[data-lv="3"]{height:11px;background:rgba(255,255,255,.86)}
.fps-cmp-head{position:absolute;left:50%;top:0;transform:translateX(-50%);font-size:28px;font-weight:800;line-height:30px;
  letter-spacing:.04em;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.9),0 0 18px rgba(120,220,255,.35);font-variant-numeric:tabular-nums}
.fps-cmp-tri{position:absolute;left:50%;top:48px;width:0;height:0;transform:translateX(-50%);
  border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid #fff;
  filter:drop-shadow(0 1px 2px rgba(0,0,0,.85))}

/* --- 顶中：CORE 完整度 4px 极细发光条 --- */
.fps-core{display:grid;gap:5px;width:380px}
.fps-core-hd{display:flex;align-items:baseline;gap:8px;font-family:var(--fps-mono);font-size:11px;font-weight:700;letter-spacing:.2em}
.fps-core-lb{color:rgba(226,236,244,.74)}
.fps-core-val{color:#e8fbff;font-weight:800;text-shadow:0 0 10px rgba(57,230,255,.6)}
.fps-core[data-critical=true] .fps-core-val{color:#ff5a4d;text-shadow:0 0 10px rgba(255,80,60,.7)}
.fps-core-bar{position:relative;height:4px;background:rgba(214,228,240,.16);overflow:hidden}
.fps-core-bar i{position:absolute;inset:0 auto 0 0;display:block}
.fps-core-ghost{background:rgba(255,255,255,.3)}
.fps-core-fill{background:linear-gradient(90deg,#39e6ff,#c8f6ff);box-shadow:0 0 10px rgba(57,230,255,.85)}
.fps-core[data-critical=true] .fps-core-fill{background:linear-gradient(90deg,#ff3b30,#ff8a70);box-shadow:0 0 10px rgba(255,70,50,.85)}

/* --- 顶中：Boss 斜切八角深红暗玻璃血条 --- */
.fps-boss{width:620px}
.fps-boss-frame{position:relative;padding:9px 24px 11px;
  clip-path:polygon(16px 0,calc(100% - 16px) 0,100% 16px,100% calc(100% - 16px),calc(100% - 16px) 100%,16px 100%,0 calc(100% - 16px),0 16px);
  background:linear-gradient(180deg,rgba(255,62,52,.92),rgba(255,62,52,.62))}
.fps-boss-frame::before{content:"";position:absolute;inset:1px;z-index:-1;
  clip-path:polygon(16px 0,calc(100% - 16px) 0,100% 16px,100% calc(100% - 16px),calc(100% - 16px) 100%,16px 100%,0 calc(100% - 16px),0 16px);
  background:linear-gradient(180deg,rgba(58,10,15,.56),rgba(14,4,8,.64));box-shadow:inset 0 1px 0 rgba(255,170,158,.18)}
.fps-boss-name{display:flex;align-items:baseline;gap:10px;font-size:13px;font-weight:800;letter-spacing:.16em;color:#fff;
  text-shadow:0 1px 4px rgba(0,0,0,.85)}
.fps-boss-tt{color:rgba(255,216,212,.88);font-weight:700}
.fps-boss-bar{position:relative;height:6px;margin-top:7px;background:rgba(255,255,255,.14);overflow:hidden}
.fps-boss-bar i{position:absolute;inset:0 auto 0 0;display:block}
.fps-boss-ghost{background:rgba(255,196,186,.42)}
.fps-boss-fill{background:linear-gradient(90deg,#ff2a2a,#ff6d5c);box-shadow:0 0 12px rgba(255,60,50,.95)}
.fps-boss-segs{position:absolute;inset:0;pointer-events:none}
.fps-boss-segs i{position:absolute;top:0;bottom:0;width:1px;background:rgba(12,4,6,.8);display:block}

/* --- 左上：切角任务卡 + 3px 发光琥珀竖条 --- */
.fps-obj{position:relative;width:300px;padding:12px 18px 11px 21px;
  clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,0 100%);
  background:linear-gradient(135deg,rgba(214,228,240,.32),rgba(214,228,240,.10))}
.fps-obj::before{content:"";position:absolute;inset:1px;z-index:-1;
  clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,0 100%);
  background:linear-gradient(135deg,rgba(15,21,29,.76),rgba(7,11,16,.68))}
.fps-obj-bar{position:absolute;left:0;top:0;bottom:0;width:3px;display:block;
  background:linear-gradient(180deg,#ffb020,#ff7a18);box-shadow:0 0 12px rgba(255,160,32,.9)}
.fps-obj-title{font-size:19px;font-weight:800;letter-spacing:.1em;color:#fff;line-height:1.15;text-shadow:0 1px 4px rgba(0,0,0,.85)}
.fps-obj-wave{margin-top:3px;font-size:13px;font-weight:700;letter-spacing:.14em;color:rgba(255,214,150,.96)}
.fps-obj-prog{position:relative;height:2px;margin-top:8px;background:rgba(214,228,240,.16)}
.fps-obj-prog i{position:absolute;inset:0 auto 0 0;background:#ffb020;box-shadow:0 0 8px rgba(255,176,32,.85);display:block}
.fps-obj-code{margin-top:7px;font-family:var(--fps-mono);font-size:10px;font-weight:700;letter-spacing:.16em;color:rgba(214,228,240,.46)}

/* --- 右上：击杀流微切条 --- */
.fps-kf{display:grid;gap:6px;justify-items:end;width:340px}
.fps-kf-row{display:flex;align-items:center;gap:9px;width:100%;padding:6px 12px 6px 12px;
  background:linear-gradient(90deg,rgba(9,13,19,.38),rgba(9,13,19,.74));
  border-right:1px solid rgba(57,230,255,.55);
  clip-path:polygon(10px 0,100% 0,100% 100%,0 100%,0 10px)}
.fps-kf-row[data-crit=true]{border-right-color:rgba(255,80,64,.85)}
.fps-kf-ico{width:44px;height:16px;flex:none;color:rgba(255,255,255,.94)}
.fps-kf-eico{width:15px;height:15px;flex:none;color:rgba(168,232,255,.92)}
.fps-kf-k{font-size:12px;font-weight:800;letter-spacing:.1em;color:#fff;white-space:nowrap}
.fps-kf-sep{font-size:11px;font-weight:700;color:rgba(214,228,240,.5)}
.fps-kf-v{font-size:12px;font-weight:700;letter-spacing:.1em;color:rgba(214,228,240,.8);white-space:nowrap}
.fps-kf-dia{margin-left:auto;width:7px;height:7px;flex:none;background:#39e6ff;transform:rotate(45deg);
  box-shadow:0 0 8px rgba(57,230,255,.95)}
.fps-kf-row[data-crit=true] .fps-kf-dia{background:#ff5040;box-shadow:0 0 8px rgba(255,80,64,.95)}

/* --- 左下：45° 斜切体征仓 --- */
.fps-vt{position:relative;width:296px;height:106px;padding:13px 20px 0 22px;
  clip-path:polygon(0 0,calc(100% - 22px) 0,100% 22px,100% 100%,0 100%);
  background:linear-gradient(135deg,rgba(214,228,240,.36),rgba(214,228,240,.10))}
.fps-vt::before{content:"";position:absolute;inset:1px;z-index:-1;
  clip-path:polygon(0 0,calc(100% - 22px) 0,100% 22px,100% 100%,0 100%);
  background:linear-gradient(135deg,rgba(17,24,33,.78),rgba(7,11,16,.70))}
.fps-vt-dot{position:absolute;left:15px;top:11px;width:7px;height:7px;border-radius:50%;background:#ff3b30;
  box-shadow:0 0 8px rgba(255,59,48,.95);display:block}
.fps-vt-num{padding-left:16px;font-size:48px;font-weight:800;line-height:.92;letter-spacing:.01em;color:#fff;
  text-shadow:0 2px 10px rgba(0,0,0,.75);font-variant-numeric:tabular-nums}
.fps-vt-bars{position:absolute;left:22px;right:20px;bottom:34px;display:flex;align-items:center;gap:10px}
.fps-vt-hp{position:relative;flex:1;height:5px;background:rgba(214,228,240,.16);overflow:hidden}
.fps-vt-hp i{position:absolute;inset:0 auto 0 0;display:block}
.fps-vt-ghost{background:rgba(255,214,160,.38)}
.fps-vt-fill{background:linear-gradient(90deg,#fff4de,#ffb020);box-shadow:0 0 8px rgba(255,190,90,.75)}
.fps-vt[data-critical=true] .fps-vt-fill{background:linear-gradient(90deg,#ff5a4d,#ff2a2a);box-shadow:0 0 8px rgba(255,70,50,.85)}
.fps-vt-arm{display:flex;gap:3px;flex:none}
.fps-vt-arm i{width:9px;height:5px;background:rgba(57,230,255,.2);display:block}
.fps-vt-arm i[data-on="1"]{background:#39e6ff;box-shadow:0 0 6px rgba(57,230,255,.85)}
.fps-vt-label{position:absolute;left:22px;bottom:11px;font-family:var(--fps-mono);font-size:10px;font-weight:700;
  letter-spacing:.18em;color:rgba(214,228,240,.64)}

/* --- 右下：45° 斜切弹药仓 --- */
.fps-am{position:relative;width:352px;padding:12px 20px 12px 22px;
  clip-path:polygon(22px 0,100% 0,100% 100%,0 100%,0 22px);
  background:linear-gradient(225deg,rgba(214,228,240,.36),rgba(214,228,240,.10))}
.fps-am::before{content:"";position:absolute;inset:1px;z-index:-1;
  clip-path:polygon(22px 0,100% 0,100% 100%,0 100%,0 22px);
  background:linear-gradient(225deg,rgba(17,24,33,.78),rgba(7,11,16,.70))}
.fps-am-corner{position:absolute;left:11px;top:11px;width:32px;height:3px;margin:-1.5px 0 0 -16px;display:block;
  transform:rotate(-45deg);background:#ffb020;box-shadow:0 0 8px rgba(255,176,32,.95)}
.fps-am-row{display:flex;align-items:center;gap:12px}
.fps-am-art{width:150px;height:53px;flex:none;color:#fff;opacity:.96}
.fps-am-num{margin-left:auto;display:flex;align-items:baseline;gap:8px}
.fps-am-num b{font-size:44px;font-weight:800;line-height:.86;color:#fff;text-shadow:0 2px 10px rgba(0,0,0,.75);
  font-variant-numeric:tabular-nums}
.fps-am-num span{font-family:var(--fps-mono);font-size:17px;font-weight:700;color:rgba(214,228,240,.55)}
.fps-am-charge{position:relative;height:3px;margin-top:8px;background:rgba(214,228,240,.16);overflow:hidden}
.fps-am-charge i{position:absolute;inset:0 auto 0 0;display:block;
  background:linear-gradient(90deg,#39e6ff,#c8f6ff);box-shadow:0 0 8px rgba(57,230,255,.9)}
.fps-am-foot{display:flex;align-items:center;justify-content:space-between;margin-top:7px}
.fps-am-mode{font-size:11px;font-weight:700;letter-spacing:.2em;color:rgba(160,236,255,.94)}
.fps-am-slots{display:flex;gap:10px;font-family:var(--fps-mono);font-size:11px;font-weight:700;color:rgba(214,228,240,.42)}
.fps-am-slots i{font-style:normal}
.fps-am-slots i[data-on="1"]{color:#fff}

/* --- 底中：3 枚高质感矢量技能徽章 --- */
.fps-sk{display:flex;gap:18px;align-items:flex-start}
.fps-sk-slot{display:grid;justify-items:center;gap:7px;--sk-ico:#5ff0ff;--sk-glow:rgba(57,230,255,.34)}
.fps-sk-slot[data-k="E"]{--sk-ico:#a8d8ff;--sk-glow:rgba(140,200,255,.32)}
.fps-sk-slot[data-k="F"]{--sk-ico:#ffb648;--sk-glow:rgba(255,160,40,.34)}
.fps-sk-badge{position:relative;width:62px;height:62px;display:grid;place-items:center;
  background:linear-gradient(180deg,rgba(20,28,38,.78),rgba(8,12,18,.84));
  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
  border:1px solid rgba(214,228,240,.24);
  box-shadow:0 10px 24px rgba(0,0,0,.45),inset 0 0 24px var(--sk-glow)}
.fps-sk-badge svg{width:32px;height:32px;color:var(--sk-ico);filter:drop-shadow(0 0 8px var(--sk-glow))}
.fps-sk-bar{position:absolute;left:7px;right:7px;bottom:5px;height:2px;background:rgba(214,228,240,.18)}
.fps-sk-bar i{position:absolute;inset:0 auto 0 0;display:block;background:var(--sk-ico);box-shadow:0 0 8px var(--sk-glow)}
.fps-sk-key{font-family:var(--fps-mono);font-size:12px;font-weight:700;letter-spacing:.12em;color:rgba(255,255,255,.88);
  text-shadow:0 1px 4px rgba(0,0,0,.9)}
.fps-sk-slot[data-st="cooldown"] .fps-sk-badge{opacity:.62}
.fps-sk-slot[data-st="cooldown"] .fps-sk-key{color:rgba(214,228,240,.6)}
.fps-sk-cd{position:absolute;inset:0;display:grid;place-items:center;font-family:var(--fps-mono);font-size:14px;
  font-weight:800;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.9)}

/* --- 中心：准星 / 光学外环 / 受击弧（全部 reticle 语义层） --- */
.fps-hud-center{position:absolute;left:50%;top:50%;width:0;height:0}
/* 套件 .rt / .di0 / .ct0 自带 top/margin 规则会与 0x0 中心容器叠加出偏移：全部强制归零并居中 */
.fps-hud-center>*{position:absolute!important;left:0!important;top:0!important;margin:0!important;transform:translate(-50%,-50%)!important}
.fps-hud-center .rt,.fps-hud-center .di0,.fps-hud-center .ct0{position:absolute!important;left:0!important;top:0!important;margin:0!important;transform:translate(-50%,-50%)!important}
.fps-optic{width:300px;height:300px;color:rgba(255,255,255,.55)}
.fps-threat{width:300px;height:300px;opacity:0;transition:opacity 180ms linear}
.fps-threat[data-on=true]{filter:drop-shadow(0 0 5px rgba(255,48,36,.7))}
/* 套件画布在 0 宽容器内会左对齐溢出：统一居中，保证准星 / 受击弧 / 战斗文字都落在屏幕中心 */
.fps-hud-center .rt canvas,.fps-hud-center .di0 canvas,.fps-hud-center .ct0 canvas{position:absolute!important;left:50%!important;top:50%!important;margin:0!important;transform:translate(-50%,-50%)!important}
.fps-banner-slot{position:absolute;left:50%;top:196px;transform:translateX(-50%);width:min(420px,34vw)}
.fps-ui-layer .bn{width:100%;border:1px solid var(--fps-hair);background:var(--fps-glass-2);
  box-shadow:0 12px 30px rgba(0,0,0,.4);backdrop-filter:blur(8px)}
.fps-wheel-slot{position:absolute;inset:0;display:none;place-items:center;pointer-events:none}
.fps-wheel-slot[data-open=true]{display:grid}
.fps-ui-layer .a06-nts{max-width:100%}
.fps-ui-layer .a06-nts .nt{background:var(--fps-glass);border:1px solid var(--fps-hair);border-left:3px solid var(--a06-accent);
  padding:5px 10px;font-size:11px;backdrop-filter:blur(8px)}

/* ===== Main Menu（全屏 3D 舞台，零厚重黑框） ===== */
.fps-menu{position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(90deg,rgba(6,10,16,.84) 0%,rgba(6,10,16,.44) 30%,rgba(6,10,16,0) 58%),
             linear-gradient(0deg,rgba(6,10,16,.58) 0%,rgba(6,10,16,0) 26%)}
.fps-menu>*{pointer-events:none}
.fps-menu button,.fps-menu .pa,.fps-menu .a06-bt,.fps-menu .a06-ms,.fps-menu .a06-x{pointer-events:auto}

.fps-menu-title{position:absolute;left:72px;top:54px;display:grid;gap:13px;justify-items:start}
.fps-ui-layer .fps-menu-title .a06-ti{background:none;border:0;box-shadow:none;padding:0;gap:13px;display:grid}
.fps-ui-layer .fps-menu-title .a06-ti .tt{flex-direction:column;align-items:flex-start;gap:5px}
.fps-ui-layer .fps-menu-title .a06-ti .tm{font-size:78px;font-weight:800;line-height:1;letter-spacing:.12em;text-transform:uppercase;
  background:linear-gradient(180deg,#fbfdff 0%,#e2e9f0 22%,#7a8793 50%,#d0d9e1 72%,#6c7884 100%);
  -webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 2px 0 rgba(0,0,0,.62)) drop-shadow(0 5px 16px rgba(0,0,0,.74))}
.fps-ui-layer .fps-menu-title .a06-ti .ts{color:rgba(238,244,249,.96);font-size:40px;font-weight:700;line-height:1.2;
  letter-spacing:.34em;text-shadow:0 2px 8px rgba(0,0,0,.75);
  font-family:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Source Han Sans SC",system-ui,sans-serif}
.fps-ui-layer .fps-menu-title .a06-ti .tk{align-items:center;justify-content:flex-start;gap:15px;font-size:14px;letter-spacing:.2em;margin-top:3px}
.fps-ui-layer .fps-menu-title .a06-ti .tk>span:first-of-type{color:rgba(226,236,244,.88);
  font-family:var(--fps-mono);font-weight:700;font-size:14px;letter-spacing:.2em}
.fps-ui-layer .fps-menu-title .a06-ti .tk>span:first-of-type::after{content:"";display:inline-block;width:7px;height:7px;
  border-radius:50%;background:var(--a06-accent);margin-left:13px;vertical-align:middle;box-shadow:0 0 8px var(--a06-accent)}
.fps-ui-layer .fps-menu-title .a06-ti .tst{display:none}
.fps-ui-layer .fps-menu-title .a06-ti>canvas{display:none}
.fps-hazard-chip{display:flex;align-items:center;flex:none}

.fps-menu-nav{position:absolute;left:72px;top:350px;display:grid;gap:23px;width:416px}
.fps-ui-layer .fps-menu-nav .a06-bt{background:none;border:0;box-shadow:none;min-height:39px;padding:3px 23px 3px 21px;
  justify-content:flex-start;gap:23px;font-size:27px;font-weight:700;letter-spacing:.2em;
  color:rgba(222,232,242,.74);text-shadow:0 1px 3px rgba(0,0,0,.92),0 0 14px rgba(0,0,0,.62);
  border-left:4px solid transparent;position:relative}
.fps-ui-layer .fps-menu-nav .a06-bt .bi{color:rgba(214,226,236,.42);border-right:0;padding-right:0;font-size:18px;font-weight:700;letter-spacing:.1em}
.fps-ui-layer .fps-menu-nav .a06-bt .bled,.fps-ui-layer .fps-menu-nav .a06-bt .bc{display:none}
.fps-ui-layer .fps-menu-nav .a06-bt:hover:not(:disabled){color:#fff;
  background:linear-gradient(90deg,rgba(255,255,255,.09),rgba(255,255,255,0) 78%)}
.fps-ui-layer .fps-menu-nav .a06-bt[data-nav-active=true]{color:#fff;border-left-color:var(--a06-accent);
  background:linear-gradient(90deg,rgba(245,197,24,.22) 0%,rgba(245,197,24,.07) 46%,rgba(6,10,16,0) 88%);
  box-shadow:-4px 0 18px -2px rgba(245,197,24,.75)}
.fps-ui-layer .fps-menu-nav .a06-bt[data-nav-active=true] .bi{color:var(--a06-accent)}

.fps-menu-ctl{position:absolute;left:72px;bottom:98px;display:grid;gap:21px;justify-items:start}
.fps-ui-layer .fps-menu-diff .xtabs{background:none;border:0;box-shadow:none;padding:0;width:auto;gap:0}
.fps-ui-layer .fps-menu-diff .xtl{gap:0}
.fps-ui-layer .fps-menu-diff .xtab{min-height:52px;padding:0 34px;font-size:18px;font-weight:700;letter-spacing:.18em;
  background:rgba(8,12,18,.58);border:1px solid var(--fps-hair);border-right-width:0;
  color:rgba(214,226,236,.64);backdrop-filter:blur(8px)}
.fps-ui-layer .fps-menu-diff .xtab:last-child{border-right-width:1px}
.fps-ui-layer .fps-menu-diff .xtab:hover:not(:disabled){color:#fff;background:rgba(18,25,33,.66)}
.fps-ui-layer .fps-menu-diff .xtab[data-on=true]{color:#fff;border-color:rgba(255,190,60,.9);
  background:linear-gradient(180deg,rgba(255,176,32,.17),rgba(10,14,20,.66));
  box-shadow:inset 0 0 18px rgba(255,176,32,.12),0 0 12px rgba(255,176,32,.18)}
.fps-ui-layer .fps-menu-diff .xtab[data-on=true]::after{display:none}
.fps-diff-note{display:none}

.fps-ui-layer .fps-menu-cta .a06-bt{position:relative;width:390px;min-height:82px;padding:0 34px;font-size:28px;font-weight:800;
  letter-spacing:.24em;clip-path:polygon(0 0,calc(100% - 21px) 0,100% 21px,100% 100%,21px 100%,0 calc(100% - 21px));
  background:linear-gradient(135deg,rgba(255,190,60,.95),rgba(255,150,40,.6));
  border:0;box-shadow:0 14px 34px rgba(0,0,0,.5)}
.fps-ui-layer .fps-menu-cta .a06-bt::before{content:"";position:absolute;inset:1px;z-index:-1;
  clip-path:polygon(0 0,calc(100% - 21px) 0,100% 21px,100% 100%,21px 100%,0 calc(100% - 21px));
  background:linear-gradient(180deg,rgba(19,26,35,.92),rgba(7,11,16,.94))}
.fps-ui-layer .fps-menu-cta .a06-bt::after{content:"";width:0;height:0;border-left:17px solid var(--a06-accent);
  border-top:12px solid transparent;border-bottom:12px solid transparent;margin-left:auto;
  filter:drop-shadow(0 0 8px rgba(245,197,24,.8))}
.fps-ui-layer .fps-menu-cta .a06-bt:hover:not(:disabled)::before{
  background:linear-gradient(180deg,rgba(28,37,48,.94),rgba(12,17,24,.94))}
.fps-ui-layer .fps-menu-cta .a06-bt .bled,.fps-ui-layer .fps-menu-cta .a06-bt .bc{display:none}
.fps-ui-layer .fps-menu-cta .a06-bt .bl{font-weight:800;color:#fff}

.fps-menu-weapons{position:absolute;right:72px;bottom:100px;display:grid;gap:13px;justify-items:end}
.fps-wslots{display:grid;grid-auto-flow:column;gap:13px}
.fps-wslot{position:relative;width:278px;height:153px;padding:16px 18px 13px;display:grid;grid-template-rows:auto 1fr;
  text-align:left;cursor:pointer;color:var(--a06-text);font-family:inherit;
  background:rgba(10,14,20,.64);backdrop-filter:blur(8px) saturate(120%);
  border:1px solid rgba(190,214,232,.22);box-shadow:0 12px 28px rgba(0,0,0,.42);
  transition:border-color 120ms,box-shadow 120ms}
.fps-wslot:hover{border-color:rgba(214,228,240,.42)}
.fps-wslot[aria-pressed=true]{border-color:rgba(255,190,60,.92);
  box-shadow:0 0 0 1px rgba(255,190,60,.28),0 12px 30px rgba(0,0,0,.5),inset 0 0 26px rgba(255,176,32,.09)}
.fps-wslot::before,.fps-wslot::after{content:"";position:absolute;width:17px;height:17px;pointer-events:none;opacity:0;
  border:1px solid transparent}
.fps-wslot[aria-pressed=true]::before{opacity:1;left:-1px;top:-1px;border-left-color:var(--a06-accent);border-top-color:var(--a06-accent)}
.fps-wslot[aria-pressed=true]::after{opacity:1;right:-1px;bottom:-1px;border-right-color:var(--a06-accent);border-bottom-color:var(--a06-accent)}
.fps-wslot-hd{display:flex;align-items:baseline;gap:10px;font-size:17px;letter-spacing:.12em}
.fps-wslot-idx{color:rgba(214,228,240,.5);font-family:var(--fps-mono);font-weight:700;font-size:14px}
.fps-wslot[aria-pressed=true] .fps-wslot-idx{color:var(--a06-accent)}
.fps-wslot-name{font-weight:800;color:#fff}
.fps-wslot-art{width:100%;height:100%;min-height:0;color:#fff;opacity:.94;align-self:center}
/* 卡片放大 1.3x 后线稿仍保持 1.3px 细腻工程线宽（不随 viewBox 放大变粗） */
.fps-ui-layer .fps-wslot-art path{vector-effect:non-scaling-stroke}
.fps-wslot-meta{position:absolute;left:18px;bottom:10px;color:rgba(214,228,240,.42);
  font-family:var(--fps-mono);font-weight:700;font-size:12px;letter-spacing:.14em}
.fps-wslot-key{position:absolute;right:13px;top:12px;color:rgba(214,228,240,.46);
  font-family:var(--fps-mono);font-weight:700;font-size:12px;border:1px solid var(--fps-hair);padding:3px 7px}

.fps-menu-weather{position:absolute;right:72px;top:54px;display:grid;gap:8px;justify-items:end}
.fps-weather{display:grid;grid-template-columns:auto auto;align-items:center;gap:13px;padding:8px 0 10px;
  border-top:1px solid var(--fps-hair-strong);min-width:278px}
.fps-weather canvas{width:39px;height:39px}
.fps-weather-txt{display:grid;gap:2px;text-align:right}
.fps-weather-t1{font-size:16px;letter-spacing:.14em;font-weight:800;color:#fff}
.fps-weather-t2{color:rgba(214,228,240,.62);font-family:var(--fps-mono);font-weight:700;font-size:13px;letter-spacing:.14em}

.fps-menu-callouts{position:absolute;inset:0;transition:opacity 160ms linear}
.fps-menu-callouts[data-hidden=true]{opacity:0}
.fps-callouts-cv{position:absolute;inset:0;width:100%;height:100%}
.fps-callout{position:absolute;display:grid;gap:3px;white-space:nowrap;transform:translate(-50%,-50%)}
.fps-callout-lb{font-family:var(--fps-mono);font-size:14px;font-weight:700;letter-spacing:.2em;color:#fff;
  text-shadow:0 0 10px rgba(57,230,255,.8),0 1px 3px rgba(0,0,0,.95)}
.fps-callout-val{font-family:var(--fps-mono);font-size:13px;font-weight:700;letter-spacing:.16em;color:rgba(160,236,255,.88);
  text-shadow:0 1px 3px rgba(0,0,0,.95)}

.fps-menu-footer{position:absolute;left:72px;right:72px;bottom:30px;display:grid;grid-template-columns:1fr auto 1fr;
  align-items:end;gap:16px;color:rgba(214,228,240,.6);font-family:var(--fps-mono);font-weight:700;font-size:13px;
  letter-spacing:.14em;line-height:1.5}
.fps-menu-footer>div:last-child{justify-self:end;display:flex;align-items:center;gap:8px}
.fps-menu-footer-row{display:flex;align-items:center;gap:8px}
.fps-menu-footer .fps-kh{border:1px solid var(--fps-hair-strong);background:rgba(8,11,14,.6);padding:2px 8px;color:var(--a06-text)}
.fps-menu-footer-center{justify-self:center;color:rgba(214,228,240,.76);border-bottom:1px solid var(--fps-hair);padding-bottom:4px}

.fps-menu-panel{position:absolute;right:72px;top:160px;width:min(430px,34vw);display:none;pointer-events:auto;
  transform:scale(1.2);transform-origin:top right}
.fps-menu-panel[data-open=true]{display:grid}
.fps-ui-layer .fps-menu-panel .xcards,.fps-ui-layer .fps-menu-panel .xset,.fps-ui-layer .fps-menu-panel .xstat{width:100%}
.fps-ui-layer .fps-menu-panel .a06-x-panel{background:linear-gradient(180deg,rgba(14,19,24,.9),rgba(7,10,13,.86));
  backdrop-filter:blur(9px) saturate(120%)}

/* ===== 暂停 / 设置 / 结算 / 载入 ===== */
.fps-overlay{position:absolute;inset:0;display:none;place-items:center;pointer-events:auto}
.fps-overlay[data-open=true]{display:grid}
.fps-ui-layer .a06-dsc{position:relative;inset:auto;width:100%;height:100%;background:rgba(5,8,11,.62);backdrop-filter:blur(5px)}
.fps-ui-layer .a06-dsc .dlg{width:min(430px,86vw);background:linear-gradient(180deg,rgba(16,22,28,.94),rgba(8,11,14,.92));
  border:1px solid var(--fps-hair-strong)}
.fps-ui-layer .a06-ar{width:min(460px,88vw);background:linear-gradient(180deg,rgba(16,22,28,.94),rgba(8,11,14,.92))}
.fps-ui-layer .a06-ar .arti{font-size:19px}
`
  document.head.appendChild(style)
  // 套件样式表在组件创建时才注入，可能晚于本表；改用 ID 作用域提升特异性，
  // 确保与套件同特异性的覆盖规则稳定胜出，不依赖注入顺序
  style.textContent = style.textContent.replace(/\.fps-ui-layer/g, '#fps-ui-layer')
}

/* ------------------------------------------------------------------ 工具 */

function el(doc, tag, cls, text) {
  const node = doc.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = String(text)
  return node
}

function canvas2d(doc, w, h, dpr) {
  const cv = doc.createElement('canvas')
  const scale = Math.max(1, Math.min(3, Math.round(dpr || 1)))
  cv.width = Math.max(1, Math.round(w * scale))
  cv.height = Math.max(1, Math.round(h * scale))
  cv.style.width = w + 'px'
  cv.style.height = h + 'px'
  const ctx = cv.getContext('2d')
  if (ctx) ctx.setTransform(scale, 0, 0, scale, 0, 0)
  return { cv, ctx, w, h, scale }
}

function readTokens(node) {
  return getThemeTokens(node)
}

function svgNode(doc, tag, attrs) {
  const node = doc.createElementNS(SVG_NS, tag)
  if (attrs) for (const key in attrs) node.setAttribute(key, attrs[key])
  return node
}

/** 内联 SVG 线稿 / 填充矢量（stroke-only 或 fill-only，绝不混用） */
function createArt(doc, viewBox, paths, cls, opts = {}) {
  const svg = svgNode(doc, 'svg', { viewBox, class: cls, 'aria-hidden': 'true', focusable: 'false' })
  const list = Array.isArray(paths) ? paths : [paths]
  list.forEach(d => {
    const attrs = opts.fill
      ? { d, fill: 'currentColor', 'fill-rule': 'evenodd' }
      : {
          d,
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': String(opts.strokeWidth || 1.3),
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        }
    svg.appendChild(svgNode(doc, 'path', attrs))
  })
  return svg
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0))
}

function setWidth(node, ratio) {
  node.style.width = (clamp01(ratio) * 100).toFixed(1) + '%'
}

/**
 * 中心 30% 瞄准区只允许准星 / 命中反馈层存在：统一打上 reticle 语义类并强制指针透传。
 */
export function markReticleLayer(node) {
  if (!node) return node
  node.classList.add('fps-reticle-layer')
  node.querySelectorAll('canvas,svg,img').forEach(child => child.classList.add('fps-reticle-layer'))
  return node
}

/* ------------------------------------------------- 1. 标题斜纹警示带（概念图 ///// 芯片） */

export function createHazardChip({ root }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-hazard-chip')
  host.dataset.prismRepaint = '1'
  const { cv, ctx, w, h } = canvas2d(doc, 57, 13, 2)
  host.appendChild(cv)
  root.appendChild(host)

  function repaint() {
    if (!ctx) return
    const tk = readTokens(host)
    ctx.clearRect(0, 0, w, h)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    ctx.fillStyle = '#0b0d0f'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = tk.accent
    for (let x = -h; x < w + h; x += 10) {
      ctx.beginPath()
      ctx.moveTo(x, h)
      ctx.lineTo(x + 5, h)
      ctx.lineTo(x + 5 + h, 0)
      ctx.lineTo(x + h, 0)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
  }
  host._prismRepaint = repaint
  repaint()
  return { element: host, repaint, dispose: () => host.remove() }
}

/* ------------------------------------------------- 2. 顶中无框刻度罗盘（概念图 300 320 340 N 274 20 40 60 80） */

const CARDINALS = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }

export function createCompass({ root, heading = 180, width = 560, pxPerDeg = 3.6 }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-cmp')
  host.setAttribute('role', 'img')

  const lbWin = el(doc, 'div', 'fps-cmp-win fps-cmp-lb-win')
  const tkWin = el(doc, 'div', 'fps-cmp-win fps-cmp-tk-win')
  const lbStrip = el(doc, 'div', 'fps-cmp-strip')
  const tkStrip = el(doc, 'div', 'fps-cmp-strip')
  lbWin.appendChild(lbStrip)
  tkWin.appendChild(tkStrip)

  // 0..720° 双向环绕的刻度与标签条（一次性构建，之后只写 transform）
  for (let pass = -1; pass <= 1; pass++) {
    for (let d = 0; d < 360; d += 5) {
      const x = (pass * 360 + d) * pxPerDeg
      const tick = el(doc, 'i', 'fps-cmp-tick')
      tick.style.left = x + 'px'
      tick.dataset.lv = d % 20 === 0 ? '3' : (d % 10 === 0 ? '2' : '1')
      tkStrip.appendChild(tick)
      if (d % 20 === 0) {
        const card = CARDINALS[d]
        const lb = el(doc, 'span', 'fps-cmp-lb', card || String(d))
        lb.style.left = x + 'px'
        if (card) lb.dataset.card = '1'
        lbStrip.appendChild(lb)
      }
    }
  }

  const head = el(doc, 'div', 'fps-cmp-head', String(Math.round(heading)))
  const tri = el(doc, 'i', 'fps-cmp-tri')
  host.append(lbWin, tkWin, head, tri)
  root.appendChild(host)

  let lastKey = ''
  let current = heading

  function update(patch = {}) {
    const raw = Number(patch.heading ?? current)
    const h = ((raw % 360) + 360) % 360
    current = h
    const key = String(Math.round(h))
    if (key === lastKey) return
    lastKey = key
    const tx = (width / 2 - h * pxPerDeg).toFixed(1)
    lbStrip.style.transform = 'translateX(' + tx + 'px)'
    tkStrip.style.transform = 'translateX(' + tx + 'px)'
    head.textContent = key
    host.setAttribute('aria-label', '航向 ' + key + ' 度')
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 3. 反应堆完整度（CORE 96% + 4px 极细青白发光条） */

export function createReactorIntegrity({ root, label = 'CORE', value = 0.96, critical = 0.3 }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-core')
  const hd = el(doc, 'div', 'fps-core-hd')
  const lb = el(doc, 'span', 'fps-core-lb', label)
  const val = el(doc, 'span', 'fps-core-val', '96%')
  hd.append(lb, val)
  const bar = el(doc, 'div', 'fps-core-bar')
  const ghost = el(doc, 'i', 'fps-core-ghost')
  const fill = el(doc, 'i', 'fps-core-fill')
  bar.append(ghost, fill)
  host.append(hd, bar)
  root.appendChild(host)

  let ratio = value
  let lastKey = ''

  function update(patch = {}) {
    const next = clamp01(patch.value ?? ratio)
    const pct = Math.round(next * 100)
    const key = pct + '|' + (patch.label || label)
    ratio = next
    if (key === lastKey) return
    lastKey = key
    if (patch.label) lb.textContent = patch.label
    val.textContent = pct + '%'
    host.dataset.critical = String(next <= critical)
    setWidth(fill, next)
    setWidth(ghost, next)
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 4. Boss 斜切八角深红暗玻璃血条 */

export function createBossBar({ root }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-boss')
  const frame = el(doc, 'div', 'fps-boss-frame')
  const nameRow = el(doc, 'div', 'fps-boss-name')
  const nm = el(doc, 'span', 'fps-boss-nm', 'MELTDOWN OVERSEER')
  const tt = el(doc, 'span', 'fps-boss-tt', '// PHASE II')
  nameRow.append(nm, tt)
  const bar = el(doc, 'div', 'fps-boss-bar')
  const ghost = el(doc, 'i', 'fps-boss-ghost')
  const fill = el(doc, 'i', 'fps-boss-fill')
  const segs = el(doc, 'div', 'fps-boss-segs')
  bar.append(ghost, fill, segs)
  frame.append(nameRow, bar)
  host.append(frame)
  root.appendChild(host)

  let lastKey = ''

  function update(patch = {}) {
    if (patch.visible === false) {
      host.hidden = true
      lastKey = 'hidden'
      return
    }
    host.hidden = false
    const max = Math.max(1, Number(patch.maxHp ?? 1))
    const hp = Math.max(0, Math.min(max, Number(patch.hp ?? max)))
    const gh = Math.max(hp, Math.min(max, Number(patch.ghostHp ?? hp)))
    const phases = Math.max(1, Math.min(6, Math.round(Number(patch.totalPhases ?? 3))))
    const key = [patch.name, patch.title, Math.round(hp), Math.round(max), Math.round(gh), phases].join('/')
    if (key === lastKey) return
    lastKey = key
    if (patch.name) nm.textContent = patch.name
    if (patch.title != null) tt.textContent = patch.title
    setWidth(fill, hp / max)
    setWidth(ghost, gh / max)
    segs.replaceChildren()
    for (let i = 1; i < phases; i++) {
      const mark = el(doc, 'i')
      mark.style.left = ((i / phases) * 100).toFixed(1) + '%'
      segs.appendChild(mark)
    }
    host.setAttribute('aria-label', (patch.name || 'BOSS') + ' ' + Math.round(hp) + '/' + Math.round(max))
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 5. 左上切角任务卡 */

export function createMissionCard({ root }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-obj')
  const bar = el(doc, 'i', 'fps-obj-bar')
  const title = el(doc, 'div', 'fps-obj-title', 'HOLD REACTOR CORE')
  const wave = el(doc, 'div', 'fps-obj-wave', 'WAVE 03 / 06')
  const prog = el(doc, 'div', 'fps-obj-prog')
  const fill = el(doc, 'i')
  prog.appendChild(fill)
  const code = el(doc, 'div', 'fps-obj-code', 'FC - 5.02 // 7A - 9B')
  host.append(bar, title, wave, prog, code)
  root.appendChild(host)

  let lastKey = ''

  function update(patch = {}) {
    const waveNo = Math.max(1, Math.round(Number(patch.wave ?? 3)))
    const total = Math.max(1, Math.round(Number(patch.totalWaves ?? 6)))
    const key = [patch.objective, waveNo, total, patch.code].join('/')
    if (key === lastKey) return
    lastKey = key
    if (patch.objective) title.textContent = patch.objective
    wave.textContent = 'WAVE ' + String(waveNo).padStart(2, '0') + ' / ' + String(total).padStart(2, '0')
    setWidth(fill, waveNo / total)
    if (patch.code) code.textContent = patch.code
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 6. 右上击杀流（武器 / 敌人线稿 + 青蓝菱形微灯） */

export function createKillFeed({ root, maxRows = 4 }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-kf')
  host.setAttribute('role', 'log')
  root.appendChild(host)

  let sig = ''

  function update(patch = {}) {
    const entries = Array.isArray(patch.entries) ? patch.entries.slice(-maxRows) : []
    const next = entries.map(e => [e.killer, e.victim, e.weaponIcon, e.enemyIcon, e.crit ? 1 : 0].join('|')).join('||')
    if (next === sig) return
    sig = next
    host.replaceChildren()
    entries.forEach(entry => {
      const row = el(doc, 'div', 'fps-kf-row')
      row.dataset.crit = entry.crit ? 'true' : 'false'
      row.appendChild(createArt(doc, WEAPON_VIEWBOX, WEAPON_ART[entry.weaponIcon] || WEAPON_ART.rifle, 'fps-kf-ico'))
      row.appendChild(el(doc, 'span', 'fps-kf-k', entry.killer || ''))
      row.appendChild(el(doc, 'span', 'fps-kf-sep', '//'))
      row.appendChild(createArt(doc, ENEMY_VIEWBOX, ENEMY_ART[entry.enemyIcon] || ENEMY_ART.wasp, 'fps-kf-eico'))
      row.appendChild(el(doc, 'span', 'fps-kf-v', entry.victim || ''))
      row.appendChild(el(doc, 'i', 'fps-kf-dia'))
      host.appendChild(row)
    })
  }

  host._prismRepaint = () => {}
  update({ entries: [] })
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 7. 左下 45° 斜切体征仓 */

export function createVitalsPod({ root, plates = 6 }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-vt')
  const dot = el(doc, 'i', 'fps-vt-dot')
  const num = el(doc, 'div', 'fps-vt-num', '100')
  const bars = el(doc, 'div', 'fps-vt-bars')
  const hp = el(doc, 'div', 'fps-vt-hp')
  const ghost = el(doc, 'i', 'fps-vt-ghost')
  const fill = el(doc, 'i', 'fps-vt-fill')
  hp.append(ghost, fill)
  const arm = el(doc, 'div', 'fps-vt-arm')
  const ticks = []
  for (let i = 0; i < plates; i++) {
    const tick = el(doc, 'i')
    tick.dataset.on = '1'
    arm.appendChild(tick)
    ticks.push(tick)
  }
  bars.append(hp, arm)
  const label = el(doc, 'div', 'fps-vt-label', 'VITALS // ARMOR')
  host.append(dot, num, bars, label)
  root.appendChild(host)

  let lastKey = ''

  function update(patch = {}) {
    const maxHp = Math.max(1, Math.round(Number(patch.maxHp ?? 100)))
    const hpNow = Math.max(0, Math.min(maxHp, Math.round(Number(patch.hp ?? maxHp))))
    const gh = Math.max(hpNow, Math.min(maxHp, Math.round(Number(patch.ghostHp ?? hpNow))))
    const armor = Math.max(0, Math.min(100, Number(patch.armor ?? 100)))
    const lit = Math.round((armor / 100) * plates)
    const key = [hpNow, maxHp, gh, lit].join('/')
    if (key === lastKey) return
    lastKey = key
    num.textContent = String(hpNow)
    setWidth(fill, hpNow / maxHp)
    setWidth(ghost, gh / maxHp)
    host.dataset.critical = String(hpNow / maxHp <= 0.3)
    ticks.forEach((tick, i) => { tick.dataset.on = i < lit ? '1' : '0' })
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 8. 右下 45° 斜切弹药仓（1.3px 白色工程线稿） */

export function createAmmoPod({ root }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-am')
  const corner = el(doc, 'i', 'fps-am-corner')
  const row = el(doc, 'div', 'fps-am-row')
  const art = createArt(doc, WEAPON_VIEWBOX, WEAPON_ART.rifle, 'fps-am-art')
  const numWrap = el(doc, 'div', 'fps-am-num')
  const num = el(doc, 'b', null, '40')
  const reserve = el(doc, 'span', null, '/ 240')
  numWrap.append(num, reserve)
  row.append(art, numWrap)
  const charge = el(doc, 'div', 'fps-am-charge')
  const chargeFill = el(doc, 'i')
  charge.appendChild(chargeFill)
  const foot = el(doc, 'div', 'fps-am-foot')
  const mode = el(doc, 'span', 'fps-am-mode', 'AUTO')
  const slots = el(doc, 'div', 'fps-am-slots')
  const slotNodes = [1, 2, 3].map(n => {
    const node = el(doc, 'i', null, String(n))
    slots.appendChild(node)
    return node
  })
  foot.append(mode, slots)
  host.append(corner, row, charge, foot)
  root.appendChild(host)

  let lastKey = ''
  let lastArt = ''

  function update(patch = {}) {
    const ammo = Math.max(0, Math.round(Number(patch.ammo ?? 0)))
    const res = Math.max(0, Math.round(Number(patch.reserve ?? 0)))
    const key = [patch.icon, ammo, res, patch.fireMode, Math.round(clamp01(patch.charge ?? 0) * 100), patch.slot].join('/')
    if (key === lastKey) return
    lastKey = key
    const icon = WEAPON_ART[patch.icon] ? patch.icon : 'rifle'
    if (icon !== lastArt) {
      lastArt = icon
      art.replaceChildren()
      WEAPON_ART[icon].forEach(d => {
        art.appendChild(svgNode(doc, 'path', {
          d, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        }))
      })
    }
    num.textContent = String(ammo)
    reserve.textContent = '/ ' + res
    mode.textContent = String(patch.fireMode || 'AUTO').toUpperCase()
    setWidth(chargeFill, patch.charge ?? 0)
    const active = Math.max(0, Math.min(2, Math.round(Number(patch.slot ?? 0))))
    slotNodes.forEach((node, i) => { node.dataset.on = i === active ? '1' : '0' })
    host.dataset.ammoState = ammo <= 0 ? 'empty' : 'normal'
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 9. 底中 3 枚高质感矢量技能徽章 */

export function createSkillBar({ root, slots = [] }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-sk')
  host.setAttribute('role', 'group')
  root.appendChild(host)

  const nodes = []

  function build(slot, index) {
    const wrap = el(doc, 'div', 'fps-sk-slot')
    wrap.dataset.k = slot.binding || 'Q'
    wrap.dataset.i = String(index)
    const badge = el(doc, 'div', 'fps-sk-badge')
    const artKey = SKILL_ICON_ALIAS[slot.id] || SKILL_ICON_ALIAS[slot.icon] || slot.icon
    const art = createArt(doc, SKILL_VIEWBOX, SKILL_ART[artKey] || SKILL_ART.bolt, null, { fill: true })
    const bar = el(doc, 'div', 'fps-sk-bar')
    const fill = el(doc, 'i')
    bar.appendChild(fill)
    const cd = el(doc, 'div', 'fps-sk-cd')
    badge.append(art, bar, cd)
    const key = el(doc, 'div', 'fps-sk-key', '[' + (slot.binding || '') + ']')
    wrap.append(badge, key)
    return { wrap, fill, cd, sig: '' }
  }

  function update(patch = {}) {
    const list = Array.isArray(patch.slots) ? patch.slots : slots
    while (nodes.length < list.length) {
      const node = build(list[nodes.length], nodes.length)
      host.appendChild(node.wrap)
      nodes.push(node)
    }
    list.forEach((slot, i) => {
      const node = nodes[i]
      const state = slot.state || 'ready'
      const ratio = state === 'cooldown'
        ? 1 - clamp01(Number(slot.remainingMs || 0) / Math.max(1, Number(slot.totalMs || 1)))
        : clamp01(slot.chargeRatio ?? 1)
      const sig = [state, Math.round(ratio * 100), Math.round(Number(slot.remainingMs || 0) / 100)].join('/')
      if (sig === node.sig) return
      node.sig = sig
      node.wrap.dataset.st = state
      setWidth(node.fill, ratio)
      node.cd.textContent = state === 'cooldown' && Number(slot.remainingMs) > 0
        ? (Number(slot.remainingMs) / 1000).toFixed(1)
        : ''
    })
  }

  host._prismRepaint = () => {}
  update({})
  return { element: host, update, dispose: () => host.remove() }
}

/* ------------------------------------------------- 10. 中心极淡大半径光学外环（reticle 语义层） */

export function createOpticRing({ root, size = 300 }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-optic')
  const svg = svgNode(doc, 'svg', { viewBox: '0 0 300 300', width: String(size), height: String(size), 'aria-hidden': 'true' })
  const c = 150
  const R = 118
  const arcs = []
  // 四个 68° 弧段，留出正上/正下/正左/正右缺口
  for (let q = 0; q < 4; q++) {
    const mid = (q * 90 + 45) * Math.PI / 180
    const half = 34 * Math.PI / 180
    const a1 = mid - half
    const a2 = mid + half
    arcs.push('M' + (c + Math.cos(a1) * R).toFixed(2) + ' ' + (c + Math.sin(a1) * R).toFixed(2) +
      'A' + R + ' ' + R + ' 0 0 1 ' + (c + Math.cos(a2) * R).toFixed(2) + ' ' + (c + Math.sin(a2) * R).toFixed(2))
  }
  // 四个正交方向的短刻度
  const ticks = [0, 90, 180, 270].map(deg => {
    const a = deg * Math.PI / 180
    return 'M' + (c + Math.cos(a) * (R + 6)).toFixed(2) + ' ' + (c + Math.sin(a) * (R + 6)).toFixed(2) +
      'L' + (c + Math.cos(a) * (R + 18)).toFixed(2) + ' ' + (c + Math.sin(a) * (R + 18)).toFixed(2)
  })
  svg.appendChild(svgNode(doc, 'path', {
    d: arcs.join(''), fill: 'none', stroke: 'currentColor', 'stroke-width': '1', 'stroke-linecap': 'round', opacity: '0.55'
  }))
  svg.appendChild(svgNode(doc, 'path', {
    d: ticks.join(''), fill: 'none', stroke: 'currentColor', 'stroke-width': '1', 'stroke-linecap': 'round', opacity: '0.7'
  }))
  svg.appendChild(svgNode(doc, 'circle', {
    cx: String(c), cy: String(c), r: '96', fill: 'none', stroke: 'currentColor', 'stroke-width': '1', opacity: '0.16'
  }))
  host.appendChild(svg)
  root.appendChild(host)
  markReticleLayer(host)
  return { element: host, dispose: () => host.remove() }
}

/* ------------------------------------------------- 10b. 顶部红警受击弧（reticle 语义层） */

/**
 * 中心顶部红警受击弧：极淡大半径红弧 + 顶部小折角，指示正前方（BOSS）威胁方向。
 * 独立 SVG 实现（零 Canvas 依赖）；真实受击命中正前方时由控制器提高强度。
 */
export function createThreatArc({ root, size = 300 }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-threat')
  const svg = svgNode(doc, 'svg', { viewBox: '0 0 300 300', width: String(size), height: String(size), 'aria-hidden': 'true', focusable: 'false' })
  const c = 150
  const R = 134
  const half = 27 * Math.PI / 180
  const a0 = -Math.PI / 2 - half
  const a1 = -Math.PI / 2 + half
  const arc = 'M' + (c + Math.cos(a0) * R).toFixed(2) + ' ' + (c + Math.sin(a0) * R).toFixed(2) +
    'A' + R + ' ' + R + ' 0 0 1 ' + (c + Math.cos(a1) * R).toFixed(2) + ' ' + (c + Math.sin(a1) * R).toFixed(2)
  const defs = svgNode(doc, 'defs')
  const grad = svgNode(doc, 'linearGradient', { id: 'fps-threat-grad', x1: '0', y1: '0', x2: '1', y2: '0' })
  grad.appendChild(svgNode(doc, 'stop', { offset: '0', 'stop-color': '#ff2a22', 'stop-opacity': '0' }))
  grad.appendChild(svgNode(doc, 'stop', { offset: '0.5', 'stop-color': '#ff4438', 'stop-opacity': '1' }))
  grad.appendChild(svgNode(doc, 'stop', { offset: '1', 'stop-color': '#ff2a22', 'stop-opacity': '0' }))
  defs.appendChild(grad)
  svg.appendChild(defs)
  svg.appendChild(svgNode(doc, 'path', { d: arc, fill: 'none', stroke: 'url(#fps-threat-grad)', 'stroke-width': '12', 'stroke-linecap': 'round', opacity: '0.18' }))
  svg.appendChild(svgNode(doc, 'path', { d: arc, fill: 'none', stroke: 'url(#fps-threat-grad)', 'stroke-width': '6', 'stroke-linecap': 'round', opacity: '0.32' }))
  svg.appendChild(svgNode(doc, 'path', { d: arc, fill: 'none', stroke: 'url(#fps-threat-grad)', 'stroke-width': '3', 'stroke-linecap': 'round' }))
  const top = c - R
  svg.appendChild(svgNode(doc, 'path', {
    d: 'M' + (c - 10) + ' ' + (top + 8) + 'L' + c + ' ' + (top - 4) + 'L' + (c + 10) + ' ' + (top + 8),
    fill: 'none', stroke: '#ff4438', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
  }))
  host.appendChild(svg)
  root.appendChild(host)
  markReticleLayer(host)
  let level = 0
  function update({ visible = false, intensity = 0.62 } = {}) {
    level = visible ? Math.max(0, Math.min(1, Number(intensity) || 0)) : 0
    host.dataset.on = level > 0 ? 'true' : 'false'
    host.style.opacity = level.toFixed(3)
  }
  update({ visible: false })
  return { element: host, update, getLevel: () => level, dispose: () => host.remove() }
}

/* ------------------------------------------------- 11. 主菜单右下 3 槽磨砂玻璃蓝图卡（真实可点） */

export function createWeaponSlotStrip({ root, items = [], onSelect = () => {} }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-wslots')
  host.setAttribute('role', 'group')
  host.setAttribute('aria-label', '出战武器切换')
  const cards = items.map((item, index) => {
    const btn = el(doc, 'button', 'fps-wslot')
    btn.type = 'button'
    btn.dataset.i = String(index)
    btn.setAttribute('aria-pressed', index === 0 ? 'true' : 'false')
    const hd = el(doc, 'div', 'fps-wslot-hd')
    hd.append(el(doc, 'span', 'fps-wslot-idx', String(index + 1).padStart(2, '0')), el(doc, 'span', 'fps-wslot-name', item.name))
    const art = createArt(doc, WEAPON_VIEWBOX, WEAPON_ART[item.icon] || WEAPON_ART.rifle, 'fps-wslot-art')
    btn.append(hd, art, el(doc, 'span', 'fps-wslot-meta', item.meta || ''), el(doc, 'span', 'fps-wslot-key', String(index + 1)))
    btn.addEventListener('click', () => onSelect(index, item, { source: 'pointer' }))
    host.appendChild(btn)
    return { btn, item }
  })
  root.appendChild(host)

  let selected = 0

  /** 仅同步选中态视觉（不回调），由控制器统一派发 onMenuWeaponChange，避免递归 */
  function select(index) {
    if (index < 0 || index >= cards.length) return
    selected = index
    cards.forEach((card, i) => card.btn.setAttribute('aria-pressed', i === index ? 'true' : 'false'))
  }

  return {
    element: host,
    select,
    getSelected: () => selected,
    dispose: () => host.remove()
  }
}

/* ------------------------------------------------- 12. 3D 展示台 1px 工程引出线 + 纯无框发光微标 */

export function createMenuCallouts({ root, items = [] }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-menu-callouts')
  host.dataset.prismRepaint = '1'
  const { cv, ctx } = canvas2d(doc, 1, 1, 1)
  cv.className = 'fps-callouts-cv'
  // canvas2d 会写入 1px 内联尺寸（内联优先于类规则），必须改回 100% 才能铺满引出线画布
  cv.style.width = '100%'
  cv.style.height = '100%'
  host.appendChild(cv)
  const nodes = items.map(item => {
    const node = el(doc, 'div', 'fps-callout')
    node.append(el(doc, 'span', 'fps-callout-lb', item.label), el(doc, 'span', 'fps-callout-val', item.value || ''))
    host.appendChild(node)
    return node
  })
  root.appendChild(host)

  let rect = null
  let rectKey = ''
  let data = items.slice()
  host.dataset.hidden = 'true'

  function resize() {
    const w = host.clientWidth || 1920
    const h = host.clientHeight || 1080
    const dpr = Math.max(1, Math.min(3, Math.round(window.devicePixelRatio || 1)))
    const pw = Math.round(w * dpr)
    const ph = Math.round(h * dpr)
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw
      cv.height = ph
    }
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    return { w, h }
  }

  function repaint() {
    if (!ctx) return
    const { w, h } = resize()
    ctx.clearRect(0, 0, w, h)
    if (!rect) return
    data.forEach((item, i) => {
      const ax = rect.x + rect.w * item.anchor[0]
      const ay = rect.y + rect.h * item.anchor[1]
      const lx = rect.x + rect.w * item.pos[0]
      const ly = rect.y + rect.h * item.pos[1]
      const node = nodes[i]
      if (!node) return
      node.style.left = lx.toFixed(1) + 'px'
      node.style.top = ly.toFixed(1) + 'px'
      // 引导线：从标签外缘出发（不压文字）→ 暗色托底 + 1px 亮线；锚点处 3px 实心点 + 11px 细环
      const nw = node.offsetWidth || 0
      const nh = node.offsetHeight || 0
      let sx = lx
      let sy = ly
      const dx = ax - lx
      const dy = ay - ly
      if (nw > 0 && nh > 0 && (dx !== 0 || dy !== 0)) {
        const kx = dx !== 0 ? (nw / 2 + 7) / Math.abs(dx) : Infinity
        const ky = dy !== 0 ? (nh / 2 + 5) / Math.abs(dy) : Infinity
        const k = Math.min(kx, ky, 1)
        sx = lx + dx * k
        sy = ly + dy * k
      }
      const x0 = Math.round(sx) + 0.5
      const y0 = Math.round(sy) + 0.5
      const x1 = Math.round(ax) + 0.5
      const y1 = Math.round(ay) + 0.5
      ctx.lineCap = 'butt'
      ctx.strokeStyle = 'rgba(4,8,12,0.42)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(214,250,255,0.98)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
      ctx.fillStyle = '#39e6ff'
      ctx.fillRect(Math.round(ax) - 1.5, Math.round(ay) - 1.5, 3, 3)
      ctx.strokeStyle = 'rgba(57,230,255,0.9)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(Math.round(ax) + 0.5, Math.round(ay) + 0.5, 5.5, 0, Math.PI * 2)
      ctx.stroke()
    })
  }

  /** rect 为屏幕像素；scale 为 UI 层缩放（设计稿 1920x1080 → 实际视口） */
  function layout(nextRect, scale = 1) {
    const k = scale > 0 ? scale : 1
    const next = nextRect && nextRect.w > 4 && nextRect.h > 4
      ? { x: nextRect.x / k, y: nextRect.y / k, w: nextRect.w / k, h: nextRect.h / k }
      : null
    const key = next ? [next.x, next.y, next.w, next.h].map(v => Math.round(v)).join(',') : 'none'
    if (key === rectKey) return
    rectKey = key
    rect = next
    host.dataset.hidden = next ? 'false' : 'true'
    repaint()
  }

  function setItems(next) {
    data = next.slice()
    data.forEach((item, i) => {
      if (!nodes[i]) return
      nodes[i].firstChild.textContent = item.label
      nodes[i].lastChild.textContent = item.value || ''
    })
    repaint()
  }

  host._prismRepaint = repaint
  return { element: host, layout, setItems, repaint, dispose: () => host.remove() }
}

/* ------------------------------------------------- 13. 右上气象状态芯片（原创矢量图标） */

export function createWeatherChip({ root, title = 'WEATHER CONTROL', sub = 'STORM FRONT' }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-weather')
  host.dataset.prismRepaint = '1'
  const { cv, ctx, w, h } = canvas2d(doc, 30, 30, 3)
  // 菜单整体放大 1.3x：图标逻辑坐标仍为 30x30，只放大显示尺寸（内联尺寸优先于类规则）
  cv.style.width = '39px'
  cv.style.height = '39px'
  const txt = el(doc, 'div', 'fps-weather-txt')
  const t1 = el(doc, 'span', 'fps-weather-t1', title)
  const t2 = el(doc, 'span', 'fps-weather-t2', sub)
  txt.append(t1, t2)
  host.append(cv, txt)
  root.appendChild(host)

  function repaint() {
    if (!ctx) return
    const tk = readTokens(host)
    ctx.clearRect(0, 0, w, h)
    ctx.strokeStyle = tk.text
    ctx.lineWidth = 1.3
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(8, 14)
    ctx.arc(8.6, 11.4, 3.2, Math.PI * 0.5, Math.PI * 1.5)
    ctx.arc(14.2, 9.2, 4.4, Math.PI * 1.05, Math.PI * 1.95)
    ctx.arc(20.2, 11.6, 3.2, Math.PI * 1.5, Math.PI * 0.5)
    ctx.closePath()
    ctx.stroke()
    ctx.strokeStyle = REACTOR_CYAN
    ctx.lineWidth = 1.4
    for (let i = 0; i < 3; i++) {
      const x = 9.5 + i * 5
      ctx.beginPath()
      ctx.moveTo(x, 19)
      ctx.lineTo(x - 2, 24.5)
      ctx.stroke()
    }
  }

  function update(patch = {}) {
    if (patch.title) t1.textContent = patch.title
    if (patch.sub) t2.textContent = patch.sub
  }

  host._prismRepaint = repaint
  repaint()
  return { element: host, update, repaint, dispose: () => host.remove() }
}

/* ------------------------------------------------- 14. 菜单页脚（键帽提示） */

export function createMenuFooter({ root, left = [], center = '', right = [] }) {
  const doc = root.ownerDocument || document
  const host = el(doc, 'div', 'fps-menu-footer')
  const l = el(doc, 'div', 'fps-menu-footer-left')
  left.forEach(line => {
    const row = el(doc, 'div', 'fps-menu-footer-row')
    if (typeof line === 'string') {
      row.appendChild(el(doc, 'span', null, line))
    } else {
      row.appendChild(el(doc, 'span', null, line.text || ''))
      if (line.key) row.appendChild(el(doc, 'span', 'fps-kh', line.key))
    }
    l.appendChild(row)
  })
  const c = el(doc, 'div', 'fps-menu-footer-center', center)
  const r = el(doc, 'div', 'fps-menu-footer-right')
  right.forEach(part => {
    r.appendChild(el(doc, 'span', null, part.text))
    if (part.key) r.appendChild(el(doc, 'span', 'fps-kh', part.key))
  })
  host.append(l, c, r)
  root.appendChild(host)
  return { element: host, dispose: () => host.remove() }
}
