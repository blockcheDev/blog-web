'use strict';
/* 碰撞类别：双方角色各占一位，出手保护期只屏蔽己方，避免贴脸穿敌 */
/* 降落伞参数：entities.js(真实刚体) 与 ballistics.js(弹道预测) 共用，必须保持一致 */
const CHUTE_DELAY = 0.75;     // 投出后多久开始开伞(秒)
const CHUTE_OPEN = 0.5;       // 伞完全张开所需时间(秒)
const CHUTE_AIR = 0.105;      // 目标空气阻力
const CHUTE_MAX_VY = 105;     // 最大下落速度（越小滞空越久，玩家才有时间扇风引导）
const CHUTE_MAX_VX = 230;     // 最大水平速度（太小会让伞几乎垂直起落，够不着目标）
const FAN_ACCEL = 620;        // 扇风水平加速度(px/s²)：需能明显改变伞的落点，又不能一吹就飞出屏
/* 出手保护期：投掷物出手后这段时间穿过己方与自己，避免贴脸自爆；敌方照常碰撞。
 * entities.js(真实判定) 与 render.js(预测线) 共用 —— 预测线若在保护期内就被
 * 擦碰截断，那个落点是不会爆炸的，此时绝不能画出爆炸范围，否则是假情报。 */
const SHOT_ARM_T = 0.22;
/* 接触方向位掩码（配合 Phys.circleContact）。位 i = 角度 i*π/4，+y 向下：
 *   0=右 1=右下 2=下 3=左下 4=左 5=左上 6=上 7=右上
 * 「脚下三个方向有东西」才算落地；只擦到侧面或头顶时，角色不会停在那儿 ——
 * 它会贴着面继续往下掉，实测能差 200~270px。 */
const DIR_DOWN = (1 << 1) | (1 << 2) | (1 << 3);
const DIR_SIDE = (1 << 0) | (1 << 4);
const DIR_UP   = (1 << 5) | (1 << 6) | (1 << 7);
const GRID = 100;            // 地形空间索引网格边长(px)，用于加速 solid() 点查询
const TURN_LIMIT = 44;        // 回合上限：到点按剩余总血量判胜，防止残局无限僵持
const TURN_WARN = 32;        // 从此回合起提示「决战」
/* 海盗弹射：entities / AI / 预测线必须用同一对常数，否则「瞄准了却跳不到」。
 * 旧值 330+660 满蓄力约 990，高层木板几乎要贴着脚下才够得着。 */
const FLING_BASE = 400;
const FLING_GAIN = 860;      // 满蓄力 1260，方便跳上当前地图的高层平台
const CHEST_CHANCE = 0.55;   // 每回合结束后的空投概率（不是计时刷）
const CHEST_MAX = 2;         // 场上宝箱上限（含尚未落地的）
const CAT_TEAM0 = 0x0002;
const CAT_TEAM1 = 0x0004;
const CAT_PIRATE = CAT_TEAM0 | CAT_TEAM1;
const MASK_NO_PIRATE = 0xFFFFFFFF ^ CAT_PIRATE;
/** 出手保护：只穿过己方（含自己），敌方照常碰撞，避免贴脸弹体穿模 */
function maskIgnoreTeam(team) {
  if (team === 0) return 0xFFFFFFFF ^ CAT_TEAM0;
  if (team === 1) return 0xFFFFFFFF ^ CAT_TEAM1;
  return MASK_NO_PIRATE;
}
/* =========================================================================
 * core.js : 常量 / 调色板 / 数学工具
 * ========================================================================= */
const TAU = Math.PI * 2;

/* 明亮热带调色板（对齐 Nitrome 原版观感） */
const C = {
  ink: '#16202e', inkSoft: '#2b3846',
  sky1: '#37a8d8', sky2: '#6fc9e8', sky3: '#a8e0f0', sky4: '#cfe9e4',
  sun: '#fff6d0', cloud: '#ffffff', cloudShade: '#d9eef7',
  sea1: '#12456f', sea2: '#1a6796', sea3: '#2a8cc0', sea4: '#4fb0d8',
  foam: '#f0fbff',
  sand: '#f2dca8', sandDark: '#d3ae6f', sandEdge: '#b8905a',
  rock: '#bfa87f', rockMid: '#a08862', rockDark: '#7d6647',
  grass: '#5ed98c', grassDark: '#2f9c5f', grassLight: '#96f0b4',
  wood: '#d09a56', woodMid: '#a06a33', woodDark: '#6d4522', woodEdge: '#4a2d15',
  red: '#ee5340', redDark: '#b32a1f', redLight: '#ff9782',
  blue: '#4a94e8', blueDark: '#25599e', blueLight: '#93c9fa',
  gold: '#ffd45c', goldDark: '#c99b22',
  skin: '#f7cb9e', skinDark: '#d9a273',
  cloth: '#f2ece0', bone: '#f4f7f5',
  fire1: '#ffd34d', fire2: '#ff8b2a', fire3: '#ff4a1a',
  ui1: '#f7e3b8', ui2: '#e0c088'
};

const TEAM = [
  { id: 0, name: '红胡子军团', short: '红方', main: C.red, dark: C.redDark, light: C.redLight, band: '#ffe08a' },
  { id: 1, name: '蓝鲨鱼军团', short: '蓝方', main: C.blue, dark: C.blueDark, light: C.blueLight, band: '#cfe9ff' }
];

/* ------------------------------- 数学 ------------------------------- */
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => { if (b === undefined) { b = a === undefined ? 1 : a; a = 0; } return a + Math.random() * (b - a); };
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const chance = (p) => Math.random() < p;
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const dist2 = (ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay; return dx * dx + dy * dy; };
const smooth = (cur, tgt, rate, dt) => cur + (tgt - cur) * (1 - Math.pow(rate, dt));

/** 十六进制色明暗调整 */
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt / 255 * 1.6; g += (255 - g) * amt / 255 * 1.6; b += (255 - b) * amt / 255 * 1.6; }
  else { r *= 1 + amt / 255 * 1.6; g *= 1 + amt / 255 * 1.6; b *= 1 + amt / 255 * 1.6; }
  r = clamp(Math.round(r), 0, 255); g = clamp(Math.round(g), 0, 255); b = clamp(Math.round(b), 0, 255);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ---------------------------- 绘图小工具 ---------------------------- */
function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
/** 填充 + 描边 */
function fs(ctx, fill, stroke, w) {
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = w || 3; ctx.stroke(); }
}
function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.closePath(); }
function ellipse(ctx, x, y, rx, ry) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.closePath(); }

/** 带描边的文字 */
function text(ctx, str, x, y, opt = {}) {
  ctx.save();
  ctx.font = (opt.weight || 'bold') + ' ' + (opt.size || 16) + 'px ' + (opt.font || '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif');
  ctx.textAlign = opt.align || 'left';
  ctx.textBaseline = opt.baseline || 'alphabetic';
  if (opt.stroke !== null) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = opt.sw || 4;
    ctx.strokeStyle = opt.stroke || C.ink;
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = opt.color || '#fff';
  ctx.fillText(str, x, y);
  ctx.restore();
}
