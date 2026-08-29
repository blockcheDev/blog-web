'use strict';
/* =========================================================================
 * art.js : 全部程序化美术（矢量卡通风格，粗描边 + 高光，对齐 Nitrome 观感）
 * 所有绘制都以「世界坐标 + 相机」为前提，由 render.js 统一平移
 * ========================================================================= */
const Art = {
  /* ============================ 海鸥 ============================ */
  gull(ctx, x, y, dir, flap, s = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir * s, s);
    const w = Math.sin(flap) * 12;
    // 身体
    ctx.beginPath();
    ctx.ellipse(0, 0, 15, 8, -0.12, 0, TAU);
    fs(ctx, '#ffffff', C.ink, 2.5);
    // 翅膀
    ctx.beginPath();
    ctx.moveTo(-2, -3);
    ctx.quadraticCurveTo(-16, -10 - w, -30, -4 - w * 1.4);
    ctx.quadraticCurveTo(-16, 2 - w * 0.5, -2, 2);
    fs(ctx, '#eef6fa', C.ink, 2.5);
    ctx.beginPath();
    ctx.moveTo(2, -3);
    ctx.quadraticCurveTo(14, -14 + w, 26, -10 + w * 1.3);
    ctx.quadraticCurveTo(14, -2 + w * 0.4, 2, 1);
    fs(ctx, '#ffffff', C.ink, 2.5);
    // 头 + 喙
    circle(ctx, 13, -4, 6.5); fs(ctx, '#ffffff', C.ink, 2.5);
    ctx.beginPath();
    ctx.moveTo(18, -5); ctx.lineTo(28, -3); ctx.lineTo(18, -1);
    fs(ctx, '#ffb43c', C.ink, 2);
    circle(ctx, 14, -6, 1.6); fs(ctx, C.ink);
    ctx.restore();
  },

  /* ============================ 海盗 ============================
   * 原点 = 脚底中心；总高约 58px；facing=1 右 / -1 左
   * pose: 'idle' | 'aim' | 'fly' | 'hurt' | 'roll'
   * ============================================================== */
  pirate(ctx, p, time) {
    const t = p.team, T = TEAM[t];
    const pose = p.pose || 'idle';
    const f = p.facing || 1;
    const breathe = Math.sin(time * 2.4 + p.seed * 6) * 1.2;
    const H = 58;

    ctx.save();
    // 脚底对齐碰撞体底部，整体放大到约 70px 高
    ctx.translate(p.pos.x, p.pos.y + (p.r || 16) - 2);
    ctx.scale(1.2, 1.2);

    if (pose === 'roll' || pose === 'fly') {
      const a = pose === 'roll' ? p.rollAngle : clamp(p.vel.x / 900, -0.7, 0.7);
      ctx.rotate(a);
    }
    ctx.scale(f, 1);

    const hurt = pose === 'hurt';
    if (hurt && Math.floor(time * 22) % 2 === 0) ctx.globalAlpha = 0.72;

    const INK = C.ink, LW = 3;
    const lean = pose === 'aim' ? -1.5 : 0;

    // ---------- 腿 / 靴 ----------
    const legSwing = pose === 'fly' ? Math.sin(time * 12) * 5 : 0;
    for (const dx of [-6, 6]) {
      ctx.save();
      ctx.translate(dx, -20);
      ctx.rotate((dx < 0 ? legSwing : -legSwing) * 0.02);
      roundRect(ctx, -4.5, 0, 9, 15, 3.5);
      fs(ctx, dx < 0 ? '#3f5a7a' : '#4a688a', INK, LW);
      // 靴
      roundRect(ctx, -6, 13, 13, 7, 3);
      fs(ctx, '#4a3120', INK, LW);
      ctx.restore();
    }

    // ---------- 身体（条纹上衣） ----------
    ctx.save();
    ctx.translate(0, -20 + breathe * 0.2);
    const bodyTop = -26 + lean;
    ctx.beginPath();
    ctx.moveTo(-11, bodyTop + 26);
    ctx.lineTo(-12.5, bodyTop + 4);
    ctx.quadraticCurveTo(-12.5, bodyTop - 2, -6, bodyTop - 3);
    ctx.lineTo(6, bodyTop - 3);
    ctx.quadraticCurveTo(12.5, bodyTop - 2, 12.5, bodyTop + 4);
    ctx.lineTo(11, bodyTop + 26);
    ctx.closePath();
    fs(ctx, T.main, INK, LW);
    // 条纹
    ctx.save();
    ctx.clip();
    ctx.fillStyle = rgba(C.cloth, 0.95);
    for (let i = 0; i < 5; i++) ctx.fillRect(-14, bodyTop + 2 + i * 6, 28, 2.6);
    ctx.restore();
    // 高光
    ctx.beginPath();
    ctx.moveTo(-9, bodyTop + 24); ctx.lineTo(-10.5, bodyTop + 6);
    ctx.strokeStyle = rgba('#ffffff', 0.35); ctx.lineWidth = 3; ctx.stroke();
    ctx.restore();

    // ---------- 腰带 ----------
    roundRect(ctx, -12, -22 + breathe * 0.2, 24, 6, 2);
    fs(ctx, '#3a2a1c', INK, 2.5);
    roundRect(ctx, -3.5, -22.5 + breathe * 0.2, 7, 7, 2);
    fs(ctx, C.gold, INK, 2);

    // ---------- 手臂 ----------
    const armA = pose === 'aim' ? -2.25 : (pose === 'fly' ? -1.2 : (Math.sin(time * 2.4 + p.seed * 6) * 0.06));
    const armB = pose === 'aim' ? -0.7 : 0.28;
    this._arm(ctx, -11, -42 + lean, armA, T, INK, LW, true);
    this._arm(ctx, 11, -42 + lean, armB, T, INK, LW, false);

    // ---------- 头 ----------
    ctx.save();
    ctx.translate(0, -47 + lean + breathe * 0.3);
    // 脖子
    roundRect(ctx, -4, 4, 8, 6, 2); fs(ctx, C.skinDark, INK, 2.5);
    // 脸
    circle(ctx, 0, 0, 11.5); fs(ctx, C.skin, INK, LW);
    // 头巾/帽子
    ctx.beginPath();
    ctx.moveTo(-12, -3);
    ctx.quadraticCurveTo(-13, -15, 0, -15.5);
    ctx.quadraticCurveTo(13, -15, 12, -3);
    ctx.quadraticCurveTo(0, -8.5, -12, -3);
    ctx.closePath();
    fs(ctx, T.main, INK, LW);
    // 头巾结
    ctx.beginPath();
    ctx.moveTo(-12, -4); ctx.lineTo(-19, -8); ctx.lineTo(-16, -1); ctx.lineTo(-12, 1);
    fs(ctx, T.main, INK, 2.5);
    // 骷髅标
    circle(ctx, 4.5, -8.5, 3.4); fs(ctx, C.bone, null);
    ctx.fillStyle = INK;
    ctx.fillRect(3.2, -9.2, 1.1, 1.3); ctx.fillRect(5.4, -9.2, 1.1, 1.3);
    ctx.fillRect(3.4, -6.6, 2.6, 1);
    // 眼罩
    ctx.beginPath();
    ctx.moveTo(-10, -4.5); ctx.lineTo(10.5, -1.5); ctx.lineTo(10.5, -7.5); ctx.lineTo(-10, -9.5);
    fs(ctx, INK, null);
    circle(ctx, -6.2, -5.2, 2.6); fs(ctx, '#ffffff', null);
    circle(ctx, -6.8, -5.2, 1.2); fs(ctx, INK);
    // 眼睛（露出的那只）
    circle(ctx, 4.6, -1.6, 2.3); fs(ctx, '#ffffff', null);
    circle(ctx, 5.4, -1.6, 1.1); fs(ctx, INK);
    // 胡子
    ctx.beginPath();
    ctx.moveTo(-7, 3); ctx.quadraticCurveTo(0, 10, 8, 3);
    ctx.quadraticCurveTo(4, 7.5, 0, 7.5); ctx.quadraticCurveTo(-4, 7.5, -7, 3);
    fs(ctx, '#6b4a2c', INK, 2);
    ctx.restore();

    ctx.restore();
  },

  _arm(ctx, x, y, ang, T, INK, LW, back) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    if (back) ctx.globalAlpha *= 0.92;
    roundRect(ctx, -3.6, -2, 7.2, 17, 3.4);
    fs(ctx, back ? T.dark : T.main, INK, LW);
    circle(ctx, 0, 16, 4.2);
    fs(ctx, C.skin, INK, LW);
    ctx.restore();
  },

  /* ============================ 骷髅（阵亡） ============================ */
  skull(ctx, x, y, s = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.rotate(-0.12);
    // 交叉骨
    ctx.strokeStyle = C.ink; ctx.lineWidth = 8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-16, 0); ctx.lineTo(16, -6); ctx.moveTo(-16, -6); ctx.lineTo(16, 0); ctx.stroke();
    ctx.strokeStyle = C.bone; ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.moveTo(-16, 0); ctx.lineTo(16, -6); ctx.moveTo(-16, -6); ctx.lineTo(16, 0); ctx.stroke();
    // 头骨
    ctx.beginPath();
    ctx.moveTo(-12, -6);
    ctx.quadraticCurveTo(-13, -20, 0, -20);
    ctx.quadraticCurveTo(13, -20, 12, -6);
    ctx.quadraticCurveTo(8, -1, 5, -2);
    ctx.lineTo(-5, -2);
    ctx.quadraticCurveTo(-8, -1, -12, -6);
    ctx.closePath();
    fs(ctx, C.bone, C.ink, 3);
    // 眼窝
    circle(ctx, -4.6, -11, 3.2); fs(ctx, C.ink);
    circle(ctx, 4.6, -11, 3.2); fs(ctx, C.ink);
    // 鼻 + 牙
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(-1.8, -4.5); ctx.lineTo(1.8, -4.5); fs(ctx, C.ink);
    ctx.fillStyle = C.ink;
    for (let i = -2; i <= 2; i++) ctx.fillRect(i * 2.6 - 0.6, -2.6, 1.4, 3.4);
    ctx.restore();
  },

  /* ============================ 投掷物 ============================ */
  bomb(ctx, x, y, r, ang, fuse, scale = 1) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang); ctx.scale(scale, scale);
    // 引线
    ctx.strokeStyle = C.ink; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r - 1);
    ctx.quadraticCurveTo(6, -r - 8, 3, -r - 14);
    ctx.stroke();
    // 火花
    if (Math.floor(fuse * 12) % 2 === 0 || fuse < 1) {
      circle(ctx, 3, -r - 15, 3.6); fs(ctx, C.fire1, null);
      circle(ctx, 3, -r - 15, 2); fs(ctx, '#fff', null);
    }
    // 弹体
    circle(ctx, 0, 0, r); fs(ctx, '#3a4a5c', C.ink, 3);
    circle(ctx, -r * 0.32, -r * 0.34, r * 0.28); fs(ctx, rgba('#ffffff', 0.75));
    // 高光边
    ctx.beginPath(); ctx.arc(0, 0, r - 1.5, Math.PI * 1.05, Math.PI * 1.6);
    ctx.strokeStyle = rgba('#ffffff', 0.3); ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  },

  boulder(ctx, x, y, r, ang) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * TAU;
      const rr = r * (0.86 + 0.16 * Math.sin(i * 2.7));
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    fs(ctx, '#8e93a0', C.ink, 3.5);
    ctx.save(); ctx.clip();
    ctx.fillStyle = rgba('#ffffff', 0.22);
    ctx.beginPath(); ctx.ellipse(-r * 0.3, -r * 0.4, r * 0.5, r * 0.32, -0.4, 0, TAU); ctx.fill();
    ctx.fillStyle = rgba(C.ink, 0.22);
    ctx.beginPath(); ctx.ellipse(r * 0.35, r * 0.4, r * 0.45, r * 0.3, 0.3, 0, TAU); ctx.fill();
    ctx.fillStyle = rgba(C.ink, 0.3);
    for (let i = 0; i < 4; i++) {
      const a = i * 1.9;
      ctx.beginPath(); ctx.ellipse(Math.cos(a) * r * 0.35, Math.sin(a) * r * 0.35, r * 0.16, r * 0.1, a, 0, TAU); ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  },

  banana(ctx, x, y, ang, s = 1) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang); ctx.scale(s, s);
    ctx.beginPath();
    ctx.moveTo(-13, 5);
    ctx.quadraticCurveTo(-2, 14, 12, 6);
    ctx.quadraticCurveTo(0, 10, -11, 1);
    ctx.closePath();
    fs(ctx, '#ffd93d', C.ink, 3);
    ctx.beginPath();
    ctx.moveTo(-13, 5); ctx.quadraticCurveTo(-2, 13, 11, 6);
    ctx.strokeStyle = rgba('#ffffff', 0.5); ctx.lineWidth = 2; ctx.stroke();
    // 小引线
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(10, 6); ctx.lineTo(15, 1); ctx.stroke();
    ctx.restore();
  },

  molotov(ctx, x, y, ang) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    // 瓶身
    ctx.beginPath();
    ctx.moveTo(-4, -6); ctx.lineTo(-6.5, 2);
    ctx.quadraticCurveTo(-8, 12, 0, 13);
    ctx.quadraticCurveTo(8, 12, 6.5, 2);
    ctx.lineTo(4, -6);
    ctx.closePath();
    fs(ctx, rgba('#bfe8f5', 0.9), C.ink, 2.6);
    ctx.save(); ctx.clip();
    ctx.fillStyle = '#ff8b2a';
    ctx.fillRect(-9, 3, 18, 12);
    ctx.fillStyle = rgba('#ffffff', 0.4);
    ctx.fillRect(-5, -6, 2.4, 18);
    ctx.restore();
    // 瓶口 + 燃烧布
    roundRect(ctx, -3.6, -10, 7.2, 5, 1.5); fs(ctx, '#8a6a3a', C.ink, 2.4);
    ctx.beginPath();
    ctx.moveTo(-2, -10); ctx.quadraticCurveTo(-6, -16, 0, -15);
    ctx.quadraticCurveTo(3, -17, 2, -10);
    fs(ctx, C.fire2, C.ink, 2);
    ctx.restore();
  },

  crate(ctx, x, y, w, h) {
    ctx.save();
    ctx.translate(x, y);
    roundRect(ctx, -w / 2, -h, w, h, 3);
    fs(ctx, C.wood, C.ink, 3.5);
    // 木板
    ctx.strokeStyle = rgba(C.woodDark, 0.8); ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 2, -h * 0.68); ctx.lineTo(w / 2 - 2, -h * 0.68);
    ctx.moveTo(-w / 2 + 2, -h * 0.34); ctx.lineTo(w / 2 - 2, -h * 0.34);
    ctx.stroke();
    // X 加固
    ctx.strokeStyle = C.woodMid; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 4, -h + 4); ctx.lineTo(w / 2 - 4, -4);
    ctx.moveTo(w / 2 - 4, -h + 4); ctx.lineTo(-w / 2 + 4, -4);
    ctx.stroke();
    // 高光
    ctx.fillStyle = rgba('#ffffff', 0.28);
    ctx.fillRect(-w / 2 + 3, -h + 3, w - 6, 2.5);
    ctx.restore();
  },

  barrel(ctx, x, y, w, h) {
    ctx.save();
    ctx.translate(x, y);
    const r = w / 2;
    ctx.beginPath();
    ctx.moveTo(-r + 2, 0);
    ctx.quadraticCurveTo(-r - 2, -h / 2, -r + 2, -h);
    ctx.lineTo(r - 2, -h);
    ctx.quadraticCurveTo(r + 2, -h / 2, r - 2, 0);
    ctx.closePath();
    fs(ctx, '#a06a33', C.ink, 3.5);
    // 铁箍
    ctx.fillStyle = '#5a6675';
    ctx.fillRect(-r - 1.5, -h * 0.78, w + 3, 5);
    ctx.fillRect(-r - 1.5, -h * 0.26, w + 3, 5);
    // TNT 标
    ctx.fillStyle = C.gold;
    ctx.fillRect(-r + 4, -h * 0.66, w - 8, h * 0.34);
    ctx.fillStyle = C.ink;
    ctx.font = 'bold 11px system-ui,sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TNT', 0, -h * 0.4);
    // 高光
    ctx.fillStyle = rgba('#ffffff', 0.3);
    ctx.fillRect(-r + 5, -h + 4, 4, h - 12);
    ctx.restore();
  },

  chest(ctx, x, y, w, h, open) {
    ctx.save();
    ctx.translate(x, y);
    const r = w / 2;
    if (open) { ctx.globalAlpha = 0.25; }
    // 箱体
    roundRect(ctx, -r, -h * 0.62, w, h * 0.62, 3);
    fs(ctx, '#a06a33', C.ink, 3.5);
    // 盖子
    ctx.beginPath();
    ctx.moveTo(-r, -h * 0.62);
    ctx.quadraticCurveTo(0, -h * 1.5, r, -h * 0.62);
    ctx.closePath();
    fs(ctx, '#c08a4a', C.ink, 3.5);
    // 金边
    ctx.fillStyle = C.gold;
    ctx.fillRect(-r, -h * 0.68, w, 5);
    ctx.fillStyle = C.goldDark;
    ctx.fillRect(-r, -h * 0.06, w, 4);
    // 锁
    roundRect(ctx, -5, -h * 0.62, 10, 11, 2);
    fs(ctx, C.gold, C.ink, 2.5);
    circle(ctx, 0, -h * 0.52, 2); fs(ctx, C.ink);
    ctx.restore();
  },

  /** r 是碰撞半径。钩底路径在本地 y=22，按 r/22 缩放，钩子坐在圆底上。 */
  anchor(ctx, x, y, ang, r = 16) {
    const s = (r || 16) / 22;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang || 0); ctx.scale(s, s);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 9; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -14); ctx.lineTo(0, 14);
    ctx.moveTo(-11, -8); ctx.lineTo(11, -8);
    ctx.moveTo(-12, 6); ctx.quadraticCurveTo(0, 22, 12, 6);
    ctx.stroke();
    ctx.strokeStyle = '#7d8b9c'; ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, -14); ctx.lineTo(0, 14);
    ctx.moveTo(-11, -8); ctx.lineTo(11, -8);
    ctx.moveTo(-12, 6); ctx.quadraticCurveTo(0, 22, 12, 6);
    ctx.stroke();
    circle(ctx, 0, -17, 5); fs(ctx, '#7d8b9c', C.ink, 3);
    ctx.restore();
  },

  voodoo(ctx, x, y, ang) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    // 身体
    ctx.beginPath();
    ctx.moveTo(-7, 8); ctx.lineTo(-6, -6);
    ctx.quadraticCurveTo(0, -10, 6, -6);
    ctx.lineTo(7, 8); ctx.closePath();
    fs(ctx, '#c9a06a', C.ink, 3);
    // 头
    circle(ctx, 0, -12, 7); fs(ctx, '#e8c89a', C.ink, 3);
    // X 眼
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-4, -14); ctx.lineTo(-1, -11); ctx.moveTo(-1, -14); ctx.lineTo(-4, -11);
    ctx.moveTo(1, -14); ctx.lineTo(4, -11); ctx.moveTo(4, -14); ctx.lineTo(1, -11);
    ctx.stroke();
    // 心 + 针
    ctx.fillStyle = C.red;
    ctx.beginPath();
    ctx.moveTo(0, 2); ctx.quadraticCurveTo(-5, -3, -2, -5);
    ctx.quadraticCurveTo(0, -3.5, 0, -1);
    ctx.quadraticCurveTo(0, -3.5, 2, -5);
    ctx.quadraticCurveTo(5, -3, 0, 2);
    fs(ctx, C.red, C.ink, 2);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(6, -2); ctx.lineTo(11, -8); ctx.stroke();
    ctx.restore();
  },

  cluster(ctx, x, y, ang) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    circle(ctx, 0, 0, 11); fs(ctx, '#c9a227', C.ink, 3);
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * TAU - 0.4;
      circle(ctx, Math.cos(a) * 6.5, Math.sin(a) * 6.5, 3.4);
      fs(ctx, '#3a4a5c', C.ink, 2);
    }
    circle(ctx, -3.5, -4, 3); fs(ctx, rgba('#ffffff', 0.6));
    ctx.restore();
  },

  parachute(ctx, x, y, sway) {
    ctx.save();
    ctx.translate(x, y);
    // 伞绳
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-20, -30); ctx.lineTo(-3, -4);
    ctx.moveTo(20, -30); ctx.lineTo(3, -4);
    ctx.stroke();
    // 伞面
    ctx.beginPath();
    ctx.moveTo(-26, -30);
    ctx.quadraticCurveTo(-26 + sway, -52, 0, -52);
    ctx.quadraticCurveTo(26 + sway, -52, 26, -30);
    ctx.quadraticCurveTo(13, -24, 0, -30);
    ctx.quadraticCurveTo(-13, -24, -26, -30);
    ctx.closePath();
    fs(ctx, '#f4f7fb', C.ink, 3);
    ctx.fillStyle = rgba(C.red, 0.85);
    ctx.beginPath();
    ctx.moveTo(-26, -30); ctx.quadraticCurveTo(-26 + sway, -52, -8, -50);
    ctx.lineTo(-8, -28); ctx.quadraticCurveTo(-17, -26, -26, -30);
    ctx.fill();
    ctx.restore();
  },

  /* ============================ 云 / 棕榈 / 船 ============================ */
  cloud(ctx, x, y, s, t) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s, s);
    const blobs = [[-34, 4, 20], [-12, -6, 26], [14, 2, 22], [32, 8, 16], [0, 10, 22]];
    ctx.beginPath();
    for (const b of blobs) { ctx.moveTo(b[0] + b[2], b[1]); ctx.arc(b[0], b[1], b[2], 0, TAU); }
    fs(ctx, '#ffffff', null);
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    for (const b of blobs) { if (b[1] > 0) { ctx.moveTo(b[0] + b[2], b[1] + 5); ctx.arc(b[0], b[1] + 5, b[2] * 0.72, 0, TAU); } }
    ctx.fillStyle = C.cloudShade; ctx.fill();
    ctx.restore();
  },

  palm(ctx, x, y, s, t) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s, s);
    const sway = Math.sin(t * 1.1 + x * 0.01) * 4;
    // 树干
    ctx.beginPath();
    ctx.moveTo(-5, 0);
    ctx.quadraticCurveTo(-2 + sway * 0.5, -40, sway, -74);
    ctx.lineTo(sway + 8, -74);
    ctx.quadraticCurveTo(6 + sway * 0.5, -40, 5, 0);
    ctx.closePath();
    fs(ctx, '#a87c4a', C.ink, 3);
    ctx.strokeStyle = rgba('#6b4322', 0.7); ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      const yy = -12 - i * 13;
      ctx.beginPath(); ctx.moveTo(-4 + sway * i * 0.1, yy); ctx.lineTo(4 + sway * i * 0.1, yy - 2); ctx.stroke();
    }
    // 叶
    const cx = sway + 4, cy = -76;
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI + i * (Math.PI / 6) + Math.sin(t * 1.4 + i) * 0.05;
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(20, -10, 42, 0);
      ctx.quadraticCurveTo(20, 8, 0, 0);
      ctx.closePath();
      fs(ctx, i % 2 ? C.grass : C.grassDark, C.ink, 2.5);
      ctx.restore();
    }
    // 椰子
    circle(ctx, cx - 4, cy + 5, 4.5); fs(ctx, '#6b4a2c', C.ink, 2);
    circle(ctx, cx + 5, cy + 7, 4); fs(ctx, '#6b4a2c', C.ink, 2);
    ctx.restore();
  },

  ship(ctx, x, y, s, t) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s, s);
    const bob = Math.sin(t * 0.9) * 3;
    ctx.translate(0, bob);
    // 船体
    ctx.beginPath();
    ctx.moveTo(-70, 0); ctx.lineTo(70, 0);
    ctx.quadraticCurveTo(52, 30, 0, 32);
    ctx.quadraticCurveTo(-54, 30, -70, 0);
    ctx.closePath();
    fs(ctx, '#8a5a30', C.ink, 3.5);
    ctx.fillStyle = rgba('#5a3418', 0.6);
    ctx.fillRect(-66, 8, 132, 4);
    // 桅杆
    ctx.fillStyle = '#6b4322';
    ctx.fillRect(-30, -96, 6, 96);
    ctx.fillRect(22, -72, 5, 72);
    // 帆
    ctx.beginPath();
    ctx.moveTo(-30, -92); ctx.quadraticCurveTo(-70, -50, -66, -14); ctx.lineTo(-30, -14);
    fs(ctx, '#f2ece0', C.ink, 3);
    ctx.beginPath();
    ctx.moveTo(24, -68); ctx.quadraticCurveTo(60, -34, 56, -12); ctx.lineTo(24, -12);
    fs(ctx, '#e2d6c2', C.ink, 3);
    // 骷髅旗
    ctx.save();
    ctx.translate(-30, -96);
    const f = Math.sin(t * 2.6) * 3;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(30 + f, 5); ctx.lineTo(27 + f, 20); ctx.lineTo(0, 14);
    fs(ctx, C.ink, null);
    circle(ctx, 12, 9, 4); fs(ctx, C.bone);
    ctx.fillStyle = C.ink; ctx.fillRect(9, 12, 6, 2);
    ctx.restore();
    ctx.restore();
  }
};
