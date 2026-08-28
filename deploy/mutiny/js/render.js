'use strict';
/* =========================================================================
 * render.js : 场景 + HUD 绘制
 * ========================================================================= */
const Render = {
  WB: { w: 62, h: 62, gap: 6, y: 812 },      // 武器栏（1600x900 布局）
  RADAR: { x: 18, y: 18, w: 252, h: 148 },
  KEYS: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'Q', 'W'],

  barW() { const n = Weapons.defs.length; return n * this.WB.w + (n - 1) * this.WB.gap; },
  barX0() { return (1600 - this.barW()) / 2; },
  slotAt(mx, my) {
    const y0 = this.WB.y, x0 = this.barX0(), n = Weapons.defs.length;
    if (my < y0 || my > y0 + this.WB.h) return -1;
    for (let i = 0; i < n; i++) {
      const sx = x0 + i * (this.WB.w + this.WB.gap);
      if (mx >= sx && mx <= sx + this.WB.w) return i;
    }
    return -1;
  },

  /* ============================== 主入口 ============================== */
  frame(G) {
    const ctx = G.ctx, W = G.VW, H = G.VH;
    // 逻辑分辨率 1600x900，按实际画布像素缩放（高分屏下更清晰）
    ctx.setTransform(G.pixelScale || 1, 0, 0, G.pixelScale || 1, 0, 0);
    this.sky(ctx, G);
    if (G.phase === 'menu') { this.vignette(ctx, G); return; }

    const sh = G.cam.shake;
    const ox = sh > 0 ? rand(-sh, sh) : 0, oy = sh > 0 ? rand(-sh, sh) : 0;
    ctx.save();
    ctx.translate(Math.round(-G.cam.x + ox), Math.round(-G.cam.y + oy));
    this.farBg(ctx, G);
    this.terrain(ctx, G);
    this.water(ctx, G);
    this.decor(ctx, G);
    this.props(ctx, G);
    this.fires(ctx, G);
    this.pirates(ctx, G);
    this.shots(ctx, G);
    this.chuteFanHint(ctx, G);
    this.birds(ctx, G);
    this.particles(ctx, G);
    this.floaters(ctx, G);
    this.waves(ctx, G);
    this.aim(ctx, G);
    ctx.restore();

    this.hud(ctx, G);
    this.vignette(ctx, G);
  },

  /* ============================== 天空 ============================== */
  sky(ctx, G) {
    const g = ctx.createLinearGradient(0, 0, 0, G.VH);
    g.addColorStop(0.00, C.sky1);
    g.addColorStop(0.34, C.sky2);
    g.addColorStop(0.62, C.sky3);
    g.addColorStop(0.86, C.sky4);
    g.addColorStop(1.00, '#f9dcae');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, G.VW, G.VH);
  },

  /* ============================== 远景视差 ============================== */
  farBg(ctx, G) {
    const d = Terrain.decor();
    const px = G.cam.x, py = G.cam.y;

    // 太阳
    ctx.save();
    const sx = 1900 - px * 0.06, sy = 210 - py * 0.06;
    const gg = ctx.createRadialGradient(sx, sy, 10, sx, sy, 130);
    gg.addColorStop(0, rgba(C.sun, 0.95));
    gg.addColorStop(0.35, rgba(C.sun, 0.35));
    gg.addColorStop(1, rgba(C.sun, 0));
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(sx, sy, 130, 0, TAU); ctx.fill();
    circle(ctx, sx, sy, 42); fs(ctx, C.sun, null);
    ctx.restore();

    // 云
    for (const c of d.clouds) {
      let x = (c.x + G.time * c.sp) % 3000;
      if (x < -400) x += 3000;
      Art.cloud(ctx, x - px * 0.45, c.y - py * 0.45, c.s, G.time);
    }
    // 远岛
    ctx.save();
    ctx.globalAlpha = 0.55;
    for (const is of d.far) {
      const x = is.x - px * 0.62, y = is.y - py * 0.62;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + is.w * 0.3, y - is.h, x + is.w * 0.58, y - is.h * 0.42);
      ctx.quadraticCurveTo(x + is.w * 0.78, y - is.h * 0.75, x + is.w, y);
      ctx.closePath();
      fs(ctx, '#3f7fa8', null);
    }
    ctx.restore();
    // 远景飞鸟
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = '#2c5a72';
    ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const bx = ((G.time * (14 + i * 5) + i * 520) % 3400) - 200 - px * 0.5;
      const by = 150 + i * 46 + Math.sin(G.time * 0.7 + i) * 12 - py * 0.5;
      const w2 = 9 + (i % 3) * 3;
      const f = Math.sin(G.time * 5 + i * 2) * 4;
      ctx.beginPath();
      ctx.moveTo(bx - w2, by + f);
      ctx.quadraticCurveTo(bx - w2 * 0.4, by - 4 + f, bx, by);
      ctx.quadraticCurveTo(bx + w2 * 0.4, by - 4 + f, bx + w2, by + f);
      ctx.stroke();
    }
    ctx.restore();
    // 沉船
    Art.ship(ctx, d.ship.x - px * 0.78, d.ship.y - py * 0.78, d.ship.s, G.time);
  },

  /* ============================== 地形 ============================== */
  terrain(ctx, G) {
    for (const s of G.terrainShapes) {
      const pts = s.pts;
      if (s.style === 'wood') this.woodPlatform(ctx, pts, s);
      else if (s.style === 'rock') this.rock(ctx, pts, s);
      else this.island(ctx, pts, s);
    }
  },

  /** 为地形生成确定性装饰（草叶/沙粒/裂纹），只计算一次避免闪烁 */
  _decor(pts) {
    const dec = { grass: [], sand: [], cracks: [] };
    let seed = 0;
    for (const p of pts) seed += p.x * 0.37 + p.y * 0.71;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ex = b.x - a.x, ey = b.y - a.y, L = Math.hypot(ex, ey) || 1;
      if (-ex / L >= -0.5) continue;                 // 只为朝上的地表生成
      const n = Math.max(2, Math.floor(L / 13));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const x = a.x + ex * t, y = a.y + ey * t;
        const r1 = Math.sin(seed + k * 2.7 + i * 5.1) * 0.5 + 0.5;
        const r2 = Math.sin(seed + k * 5.9 + i * 1.7) * 0.5 + 0.5;
        dec.grass.push({ x, y: y - 16, h: 4 + r1 * 7, lean: (r2 - 0.5) * 5 });
        if (k % 2 === 0) dec.sand.push({ x: x + (r2 - 0.5) * 22, y: y + 1 + r1 * 7, s: 1.4 + r2 * 1.6 });
      }
    }
    // 岩壁裂纹
    for (let i = 0; i < 7; i++) {
      const r1 = Math.sin(seed * 2 + i * 3.3) * 0.5 + 0.5;
      const r2 = Math.cos(seed + i * 7.1) * 0.5 + 0.5;
      dec.cracks.push({ x: pts[0].x + r1 * 620, y: pts[0].y + 40 + r2 * 240, w: 16 + r1 * 40, a: (r2 - 0.5) * 0.9 });
    }
    return dec;
  },

  island(ctx, pts, shape) {
    // 主体
    poly(ctx, pts.map(p => [p.x, p.y]));
    const y0 = Math.min(...pts.map(p => p.y));
    const g = ctx.createLinearGradient(0, y0, 0, y0 + 340);
    g.addColorStop(0, '#c69a6a');
    g.addColorStop(0.22, C.rock);
    g.addColorStop(0.6, C.rockMid);
    g.addColorStop(1, C.rockDark);
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.clip();
    // 岩层
    ctx.fillStyle = rgba('#5c4630', 0.16);
    for (let y = Math.floor(y0 / 16) * 16; y < y0 + 420; y += 16) ctx.fillRect(0, y, 3000, 3);
    // 斑点
    const seed = pts[0].x + pts[0].y;
    for (let i = 0; i < 26; i++) {
      const rx = pts[0].x + ((Math.sin(seed * 0.7 + i * 12.9) * 0.5 + 0.5) * 700);
      const ry = y0 + 20 + ((Math.cos(seed * 0.3 + i * 8.3) * 0.5 + 0.5) * 320);
      ctx.fillStyle = i % 2 ? rgba('#ffffff', 0.07) : rgba('#3b2a1a', 0.16);
      ctx.beginPath(); ctx.ellipse(rx, ry, 8, 5, 0, 0, TAU); ctx.fill();
    }
    ctx.restore();
    // 顶面草皮 + 沙
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const L = Math.hypot(ex, ey) || 1;
      const ny = -ex / L;
      if (ny < -0.5) {
        ctx.save();
        poly(ctx, pts.map(p => [p.x, p.y])); ctx.clip();
        // 沙层
        ctx.strokeStyle = C.sandDark; ctx.lineWidth = 26; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y - 3); ctx.lineTo(b.x, b.y - 3); ctx.stroke();
        ctx.strokeStyle = C.sand; ctx.lineWidth = 17;
        ctx.beginPath(); ctx.moveTo(a.x, a.y - 1); ctx.lineTo(b.x, b.y - 1); ctx.stroke();
        // 草
        ctx.strokeStyle = C.grassDark; ctx.lineWidth = 14;
        ctx.beginPath(); ctx.moveTo(a.x, a.y - 12); ctx.lineTo(b.x, b.y - 12); ctx.stroke();
        ctx.strokeStyle = C.grass; ctx.lineWidth = 10;
        ctx.beginPath(); ctx.moveTo(a.x, a.y - 13); ctx.lineTo(b.x, b.y - 13); ctx.stroke();
        ctx.strokeStyle = C.grassLight; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(a.x, a.y - 16); ctx.lineTo(b.x, b.y - 16); ctx.stroke();
        ctx.restore();
      }
    }
    // 草叶 / 沙粒 / 裂纹
    const dec = shape.__decor || (shape.__decor = this._decor(pts));
    ctx.save();
    poly(ctx, pts.map(p => [p.x, p.y])); ctx.clip();
    ctx.lineCap = 'round';
    for (const g of dec.grass) {
      ctx.strokeStyle = C.grassDark; ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y);
      ctx.quadraticCurveTo(g.x + g.lean * 0.5, g.y - g.h * 0.6, g.x + g.lean, g.y - g.h);
      ctx.stroke();
      ctx.strokeStyle = C.grassLight; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y - 1);
      ctx.quadraticCurveTo(g.x + g.lean * 0.5, g.y - g.h * 0.55, g.x + g.lean * 0.9, g.y - g.h + 1);
      ctx.stroke();
    }
    ctx.fillStyle = rgba(C.sandEdge, 0.55);
    for (const sd of dec.sand) { ctx.beginPath(); ctx.arc(sd.x, sd.y, sd.s, 0, TAU); ctx.fill(); }
    ctx.strokeStyle = rgba('#3b2a1a', 0.28); ctx.lineWidth = 3;
    for (const c of dec.cracks) {
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(c.x + c.w, c.y + Math.tan(c.a) * c.w);
      ctx.stroke();
    }
    ctx.restore();
    // 底部暗部（体积感）
    ctx.save();
    poly(ctx, pts.map(p => [p.x, p.y])); ctx.clip();
    const gy1 = Math.max(...pts.map(p => p.y));
    const dg = ctx.createLinearGradient(0, gy1 - 260, 0, gy1);
    dg.addColorStop(0, 'rgba(10,25,40,0)');
    dg.addColorStop(1, 'rgba(10,25,40,0.42)');
    ctx.fillStyle = dg;
    ctx.fillRect(0, gy1 - 260, 4000, 300);
    ctx.restore();
    // 描边
    poly(ctx, pts.map(p => [p.x, p.y]));
    ctx.strokeStyle = C.ink; ctx.lineWidth = 4.5; ctx.lineJoin = 'round'; ctx.stroke();
  },

  rock(ctx, pts) {
    poly(ctx, pts.map(p => [p.x, p.y]));
    const y0 = Math.min(...pts.map(p => p.y));
    const g = ctx.createLinearGradient(0, y0, 0, y0 + 80);
    g.addColorStop(0, C.rock); g.addColorStop(1, C.rockDark);
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.fillStyle = rgba('#3b2a1a', 0.2);
    for (let y = Math.floor(y0 / 12) * 12; y < y0 + 90; y += 12) ctx.fillRect(0, y, 3000, 2.5);
    ctx.restore();
    poly(ctx, pts.map(p => [p.x, p.y]));
    ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.stroke();
  },

  woodPlatform(ctx, pts) {
    const x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x));
    const y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
    const h = y1 - y0;
    // 木板主体
    roundRect(ctx, x0, y0, x1 - x0, h, 5);
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, C.wood); g.addColorStop(0.5, C.woodMid); g.addColorStop(1, C.woodDark);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = C.woodEdge; ctx.lineWidth = 4; ctx.stroke();
    // 木纹
    ctx.save(); roundRect(ctx, x0, y0, x1 - x0, h, 5); ctx.clip();
    ctx.strokeStyle = rgba(C.woodEdge, 0.55); ctx.lineWidth = 2.5;
    for (let x = x0 + 26; x < x1; x += 52) { ctx.beginPath(); ctx.moveTo(x, y0 + 2); ctx.lineTo(x, y1 - 2); ctx.stroke(); }
    ctx.strokeStyle = rgba('#ffffff', 0.2); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x0 + 6, y0 + 5); ctx.lineTo(x1 - 6, y0 + 5); ctx.stroke();
    ctx.restore();
    // 顶部草/沙（可站立面）
    ctx.fillStyle = C.grass; ctx.fillRect(x0 + 2, y0 - 5, x1 - x0 - 4, 6);
    ctx.fillStyle = C.grassLight; ctx.fillRect(x0 + 2, y0 - 5, x1 - x0 - 4, 2.5);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 3.5;
    roundRect(ctx, x0, y0, x1 - x0, h, 5); ctx.stroke();
  },

  /* ============================== 海水 ============================== */
  /** 水面竖向渐变（不随时间变化，缓存复用） */
  _seaGrad(ctx, top, bot) {
    if (this.__seaGrad) return this.__seaGrad;
    const g = ctx.createLinearGradient(0, top, 0, bot);
    g.addColorStop(0, rgba(C.sea4, 0.94));
    g.addColorStop(0.18, rgba(C.sea3, 0.96));
    g.addColorStop(0.55, rgba(C.sea2, 0.98));
    g.addColorStop(1, rgba(C.sea1, 1));
    this.__seaGrad = g;
    return g;
  },

  water(ctx, G) {
    const wy = G.waterY, H = G.worldH;
    const top = wy, bot = H + 300;
    ctx.fillStyle = this._seaGrad(ctx, top, bot);
    ctx.fillRect(-300, top, G.worldW + 600, bot - top);

    // 波浪只画可见区域（原本铺满 2500px，而屏幕只有 1600px，白算了一大截）
    const x0 = G.cam.x - 80, x1 = G.cam.x + G.VW + 80;
    for (let layer = 0; layer < 3; layer++) {
      const amp = 6 - layer * 1.4;
      const sp = 30 + layer * 18;
      ctx.beginPath();
      ctx.moveTo(x0, top + layer * 7);
      for (let x = x0; x <= x1; x += 20) {
        ctx.lineTo(x, top + layer * 7 + Math.sin((x + G.time * sp) * 0.016 + layer * 1.7) * amp);
      }
      ctx.lineTo(x1, top + 70);
      ctx.lineTo(x0, top + 70);
      ctx.closePath();
      ctx.fillStyle = [rgba(C.foam, 0.55), rgba(C.sea4, 0.5), rgba(C.sea3, 0.5)][layer];
      ctx.fill();
    }
    // 泡沫线
    ctx.strokeStyle = rgba(C.foam, 0.85); ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += 18) {
      const y = top + Math.sin(x * 0.016 + G.time * 30) * 6;
      if (x === x0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // 阳光反射带
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = C.sun;
    for (let i = 0; i < 7; i++) {
      const yy = top + 26 + i * 26;
      const w2 = 130 + Math.sin(G.time * 0.9 + i * 1.7) * 60 + i * 24;
      ctx.fillRect(700 + Math.sin(G.time * 0.5 + i) * 180 - w2 / 2, yy, w2, 5);
    }
    ctx.restore();
    // 水下光带
    ctx.save();
    ctx.globalAlpha = 0.16; ctx.fillStyle = C.foam;
    for (let i = 0; i < 14; i++) {
      const y = top + 20 + i * 20;
      const w = 70 + Math.sin(G.time * 1.4 + i) * 50 + i * 14;
      ctx.fillRect(((i * 173 + G.time * 16) % (G.worldW + 400)) - 200, y, w, 4);
    }
    ctx.restore();
  },

  decor(ctx, G) {
    for (const p of Terrain.decor().palms) Art.palm(ctx, p.x, p.y, p.s, G.time);
  },

  /* ============================== 实体 ============================== */
  props(ctx, G) {
    for (const pr of G.props) {
      if (pr.dead) continue;
      ctx.save();
      ctx.globalAlpha = 0.24;
      ellipse(ctx, pr.pos.x, pr.pos.y + 1, pr.w * 0.52, pr.w * 0.17); fs(ctx, '#0d1420', null);
      ctx.restore();
      if (pr.type === 'crate') Art.crate(ctx, pr.pos.x, pr.pos.y, pr.w, pr.h);
      else if (pr.type === 'barrel') Art.barrel(ctx, pr.pos.x, pr.pos.y, pr.w, pr.h);
      else Art.chest(ctx, pr.pos.x, pr.pos.y, pr.w, pr.h, pr.opened);
      if (pr.flash > 0) {
        ctx.save(); ctx.globalAlpha = pr.flash * 3;
        roundRect(ctx, pr.pos.x - pr.w / 2, pr.pos.y - pr.h, pr.w, pr.h, 4);
        fs(ctx, rgba('#ffffff', 0.6), null);
        ctx.restore();
      }
    }
  },

  fires(ctx, G) {
    for (const f of G.fires) {
      const a = clamp(f.life / 1.2, 0, 1);
      ctx.save();
      ctx.globalAlpha = 0.3 * a;
      ellipse(ctx, f.x, f.y, f.r, f.r * 0.4);
      fs(ctx, C.fire2, null);
      ctx.globalAlpha = 0.9 * a;
      ctx.strokeStyle = C.fire1; ctx.lineWidth = 3;
      ellipse(ctx, f.x, f.y, f.r * 0.82, f.r * 0.33); ctx.stroke();
      ctx.restore();
    }
  },

  pirates(ctx, G) {
    const list = G.pirates.slice().sort((a, b) => a.pos.y - b.pos.y);
    for (const p of list) {
      if (p.dead) { Art.skull(ctx, p.pos.x, p.pos.y + 16, 0.95); continue; }
      // 影子
      ctx.save();
      ctx.globalAlpha = 0.26;
      ellipse(ctx, p.pos.x, p.pos.y + p.r - 1, 19, 6); fs(ctx, '#0d1420', null);
      ctx.restore();
      // 选中/悬停指示
      if (p === G.activePirate && G.phase === 'aim' && !G.isAITeam(G.currentTeam)) {
        const pu = 0.5 + 0.28 * Math.sin(G.time * 6);
        ctx.save();
        ctx.globalAlpha = pu;
        ctx.strokeStyle = TEAM[p.team].band; ctx.lineWidth = 3;
        ellipse(ctx, p.pos.x, p.pos.y + p.r - 1, 24 + Math.sin(G.time * 5) * 2, 7.5); ctx.stroke();
        ctx.restore();
      } else if (p === G.hoverPirate && G.phase === 'aim') {
        ctx.save(); ctx.globalAlpha = 0.6;
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
        ellipse(ctx, p.pos.x, p.pos.y + p.r - 1, 20, 6.5); ctx.stroke();
        ctx.restore();
      }
      Art.pirate(ctx, p, G.time);
      // 血条
      const showBar = p.hp < p.maxHp || p === G.activePirate;
      if (showBar) {
        const w = 38, h = 7, bx = p.pos.x - w / 2, by = p.pos.y - 82;
        roundRect(ctx, bx - 2, by - 2, w + 4, h + 4, 3); fs(ctx, C.ink, null);
        roundRect(ctx, bx, by, w, h, 2); fs(ctx, '#5a2b2b', null);
        const f = clamp(p.hp / p.maxHp, 0, 1);
        roundRect(ctx, bx, by, w * f, h, 2);
        fs(ctx, f > 0.5 ? '#5ddc5d' : (f > 0.25 ? C.gold : '#ee5340'), null);
      }
      if (p.burning > 0) {
        ctx.save(); ctx.globalAlpha = 0.5;
        ctx.strokeStyle = C.fire2; ctx.lineWidth = 2.5;
        circle(ctx, p.pos.x, p.pos.y - 10, 22 + Math.sin(G.time * 12) * 2); ctx.stroke();
        ctx.restore();
      }
    }
  },

  shots(ctx, G) {
    for (const s of G.shots) {
      if (s.dead) continue;
      const x = s.pos.x, y = s.pos.y;
      // 拖尾
      if (s.trail.length > 2 && ['bomb', 'bomblet', 'cluster', 'gullbomb', 'parachute'].includes(s.type)) {
        ctx.save();
        ctx.strokeStyle = rgba(C.gold, 0.4); ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(s.trail[0].x, s.trail[0].y);
        for (const t of s.trail) ctx.lineTo(t.x, t.y);
        ctx.stroke(); ctx.restore();
      }
      if (s.chute) Art.parachute(ctx, x, y, Math.sin(s.chuteT * 2.6) * 8);
      switch (s.type) {
        case 'bomb': Art.bomb(ctx, x, y, 10, s.body.angle, s.fuse, 1); break;
        case 'bomblet': Art.bomb(ctx, x, y, 7, s.body.angle, s.fuse, 0.75); break;
        case 'gullbomb': Art.bomb(ctx, x, y, 8, s.body.angle, s.fuse, 0.85); break;
        case 'cluster': Art.cluster(ctx, x, y, s.body.angle); break;
        case 'boulder': Art.boulder(ctx, x, y, 18, s.body.angle); break;
        case 'molotov': Art.molotov(ctx, x, y, s.body.angle); break;
        case 'banana': Art.banana(ctx, x, y, s.body.angle, 1.35); break;
        case 'parachute': Art.bomb(ctx, x, y, 9, s.body.angle, s.fuse, 0.95); break;
        case 'crate': Art.crate(ctx, x, y, s.propW, s.propH); break;
        case 'barrel': Art.barrel(ctx, x, y, s.propW, s.propH); break;
        case 'chest': Art.chest(ctx, x, y, s.propW, s.propH, false); break;
        case 'anchor': Art.anchor(ctx, x, y, s.body.angle); break;
        case 'voodoo': Art.voodoo(ctx, x, y, s.body.angle); break;
      }
    }
  },

  /** 降落伞在天上时：左右两侧画出可扇风区域，并标出会把炸弹吹向哪边 */
  chuteFanHint(ctx, G) {
    if (G.phase === 'aim' || G.paused) return;
    const s = G.shots.find(x => x.type === 'parachute' && !x.dead && x.chute);
    if (!s || G.isAITeam(s.team)) return;
    const R = 62, gap = 46;
    ctx.save();
    for (const side of [-1, 1]) {
      const cx = s.pos.x + side * gap;
      const hover = G.mouse.wx && Math.abs(G.mouse.wx - cx) < 90;
      ctx.globalAlpha = hover ? 0.85 : 0.42;
      ctx.strokeStyle = C.gold; ctx.lineWidth = hover ? 3.5 : 2.5;
      ctx.setLineDash([6, 6]); ctx.lineDashOffset = -G.time * 26 * side;
      circle(ctx, cx, s.pos.y, R * (hover ? 1.12 : 1)); ctx.stroke();
      ctx.setLineDash([]);
      // 箭头：风从这个区域吹向炸弹（推向相反方向）
      const dir = -side;
      const ax = cx + dir * 24, ay = s.pos.y;
      ctx.strokeStyle = hover ? '#fff6d0' : rgba(C.gold, 0.8);
      ctx.lineWidth = hover ? 4 : 3;
      ctx.beginPath();
      ctx.moveTo(ax - dir * 13, ay); ctx.lineTo(ax + dir * 11, ay);
      ctx.moveTo(ax + dir * 11, ay); ctx.lineTo(ax + dir * 2, ay - 8);
      ctx.moveTo(ax + dir * 11, ay); ctx.lineTo(ax + dir * 2, ay + 8);
      ctx.stroke();
      text(ctx, '扇风', cx, s.pos.y + R + 20,
        { size: 15, align: 'center', color: hover ? '#fff6d0' : C.gold, sw: 4 });
    }
    text(ctx, '按住左/右侧扇风，把炸弹吹向另一边', s.pos.x, s.pos.y - 52,
      { size: 16, align: 'center', color: C.gold, sw: 5 });
    ctx.restore();
  },

  birds(ctx, G) {
    for (const b of G.birds) {
      Art.gull(ctx, b.x, b.y, b.dir, b.t * 9, 1);
      text(ctx, '×' + b.bombs, b.x, b.y - 30, { size: 15, align: 'center', color: C.gold, sw: 4 });
      // 投弹落点预测：海鸥高度与顶层平台重叠，不看落点的话炸弹会砸在平台上，
      // 玩家完全是在碰运气。画出「现在投弹会落在哪」，让空袭变成可控操作。
      if (b.bombs > 0 && G.phase !== 'aim') this.gullTarget(ctx, G, b);
    }
  },

  /** 放置模式：鼠标处的落点预览 + 剩余次数 + 扇风提示 */
  placeGuide(ctx, G) {
    const pl = G.placing;
    const def = Weapons.byId(pl.id);
    if (!def) return;
    const spec = Weapons.SPEC[pl.id] || {};
    const w = spec.propW || 38, h = spec.propH || 38;
    const x = clamp(G.mouse.wx, 30, G.worldW - 30);
    // 生成点就在鼠标处（不是从天上掉下来），顺带避开地形内部
    let y0 = clamp(G.mouse.wy, -30, G.worldH - 60);
    for (let i = 0; i < 40 && Phys.solid(x, y0); i++) y0 -= Math.max(w, h) * 0.35;

    // 从生成点到落点的下落预测
    const pts = Ballistics.sim(G, x, y0, 0, 0,
      { maxT: 6, frictionAir: 0.004, radius: Math.max(w, h) / 2 }).pts;
    const land = pts.length ? pts[pts.length - 1] : { x, y: G.waterY };

    ctx.save();
    // 下落虚线
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = C.gold; ctx.lineWidth = 2;
    ctx.setLineDash([5, 8]); ctx.lineDashOffset = -G.time * 30;
    ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(land.x, land.y); ctx.stroke();
    ctx.setLineDash([]);
    // 地面落点框
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = C.gold; ctx.lineWidth = 3;
    roundRect(ctx, land.x - w / 2, land.y - h, w, h, 3); ctx.stroke();
    ctx.fillStyle = rgba(C.gold, 0.18); ctx.fill();
    ctx.restore();

    // 剩余次数
    const n = pl.left, tot = pl.total;
    text(ctx, def.name + '  剩余 ' + n + '/' + tot, G.mouse.x, G.mouse.y - 64,
      { size: 20, align: 'center', color: C.gold, sw: 5 });
    text(ctx, '点击放置 · 右键/Esc 取消', G.mouse.x, G.mouse.y - 40,
      { size: 15, align: 'center', color: '#fff6d0', sw: 4 });
  },

  /** 海鸥在当前位置投弹的落点预测
   *  海鸥匀速直线飞行，落点随位置线性变化 —— 每移动 24px 重算一次即可，
   *  中间帧复用缓存（准星半径 39px，这点误差看不出来），省掉逐帧的弹道积分。 */
  gullTarget(ctx, G, b) {
    const key = Math.round(b.x / 24);
    if (!this.__gull || this.__gull.key !== key) {
      const pts = Ballistics.sim(G, b.x, b.y + 12, b.vx * 0.3, 70, {
        r: 7, frictionAir: 0.004, fuse: 4, maxT: 4
      }).pts;
      this.__gull = { key, e: pts.length ? pts[pts.length - 1] : null };
    }
    const e = this.__gull.e;
    if (!e) return;
    const pulse = 1 + Math.sin(G.time * 7) * 0.12;
    ctx.save();
    ctx.strokeStyle = C.gold; ctx.lineWidth = 3;
    ctx.setLineDash([7, 6]); ctx.lineDashOffset = -G.time * 22;
    circle(ctx, e.x, e.y, 39 * pulse);            // 爆炸范围（radius 78 的半径）
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = rgba(C.fire2, 0.16);
    circle(ctx, e.x, e.y, 39); ctx.fill();
    ctx.strokeStyle = C.gold; ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(e.x - 9, e.y); ctx.lineTo(e.x + 9, e.y);
    ctx.moveTo(e.x, e.y - 9); ctx.lineTo(e.x, e.y + 9);
    ctx.stroke();
    // 从海鸥到落点的引导虚线
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 9]);
    ctx.beginPath(); ctx.moveTo(b.x, b.y + 12); ctx.lineTo(e.x, e.y); ctx.stroke();
    ctx.restore();
  },

  waves(ctx, G) {
    for (const w of G.waves) {
      const top = G.waterY - w.height, W = G.worldW;
      ctx.save();
      const g = ctx.createLinearGradient(0, top, 0, G.waterY + 60);
      g.addColorStop(0, rgba(C.foam, 0.92));
      g.addColorStop(0.45, rgba(C.sea4, 0.9));
      g.addColorStop(1, rgba(C.sea2, 0.95));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-300, G.waterY + 80);
      for (let x = -300; x <= W + 300; x += 18) {
        ctx.lineTo(x, top + Math.sin(x * 0.014 + G.time * 5) * 14 + Math.sin(x * 0.005 - G.time * 3) * 20);
      }
      ctx.lineTo(W + 300, G.waterY + 80);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.9); ctx.lineWidth = 5;
      ctx.beginPath();
      for (let x = -300; x <= W + 300; x += 18) {
        const y = top + Math.sin(x * 0.014 + G.time * 5) * 14 + Math.sin(x * 0.005 - G.time * 3) * 20;
        if (x === -300) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }
  },

  particles(ctx) {
    for (const p of FX.parts) {
      const t = p.life / p.max;
      ctx.save();
      ctx.globalAlpha = clamp(t * 1.35, 0, 1);
      if (p.glow) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha *= 0.85;
      }
      ctx.fillStyle = p.color;
      const s = p.size * (0.45 + t * 0.55);
      if (p.shape === 'circle') { circle(ctx, p.x, p.y, s / 2); ctx.fill(); }
      else ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      ctx.restore();
    }
    for (const r of FX.rings) {
      const t = 1 - r.life / r.max;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.8;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 5 * (1 - t) + 1.5;
      circle(ctx, r.x, r.y, r.r0 + (r.r1 - r.r0) * t); ctx.stroke();
      ctx.restore();
    }
  },

  floaters(ctx) {
    for (const f of FX.floaters) {
      const t = f.life / f.max;
      ctx.save();
      ctx.globalAlpha = clamp(t * 1.7, 0, 1);
      text(ctx, f.text, f.x, f.y, { size: f.size, align: 'center', color: f.color, sw: 5 });
      ctx.restore();
    }
  },

  /* ============================== 瞄准 UI ============================== */
  /** 弹道预测：统一走 Ballistics，与投掷物的真实物理保持一致 */
  simulate(G, x, y, vx, vy, opt) {
    return Ballistics.sim(G, x, y, vx, vy, opt).pts;
  },

  aim(ctx, G) {
    // 放置模式：显示落点预览与剩余次数（木箱 / 炸药桶是点击生成，不画弹弓和轨迹）
    if (G.placing) { this.placeGuide(ctx, G); return; }
    // AI 瞄准预览
    if (G.aiShowAim && G.aiPlan && G.aiPlan.pirate && !G.aiPlan.pirate.dead) {
      const p = G.aiPlan.pirate;
      const def = G.aiPlan.kind === 'throw' ? Weapons.byId(G.aiPlan.weapon) : null;
      const sp = def ? def.speed * (0.36 + 0.64 * G.aiPlan.power) : (330 + G.aiPlan.power * 660);
      const o = Weapons.spawnPos(p, G.aiPlan.dirx, G.aiPlan.diry);
      const pts = this.simulate(G, o.x, o.y, G.aiPlan.dirx * sp, G.aiPlan.diry * sp,
        Weapons.ballisticOpt(G, G.aiPlan.kind === 'throw' ? G.aiPlan.weapon : null, { maxT: 4 }));
      ctx.save();
      ctx.setLineDash([9, 10]);
      ctx.strokeStyle = rgba('#ff4a1a', 0.8); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(o.x, o.y);
      for (const q of pts) ctx.lineTo(q.x, q.y);
      ctx.stroke(); ctx.setLineDash([]);
      if (pts.length) { circle(ctx, pts[pts.length - 1].x, pts[pts.length - 1].y, 7); fs(ctx, rgba('#ff4a1a', 0.9), null); }
      ctx.restore();
    }
    if (!G.aiming || !G.activePirate || G.activePirate.dead) return;
    const p = G.activePirate, d = G.dragVec();
    if (d.power <= 0.01) return;
    const ox = p.pos.x, oy = p.pos.y;
    const mx = G.mouse.wx, my = G.mouse.wy;

    // 弹弓皮筋
    ctx.save();
    ctx.strokeStyle = C.woodEdge; ctx.lineWidth = 8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(mx, my); ctx.stroke();
    ctx.strokeStyle = C.wood; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(mx, my); ctx.stroke();
    // 力度方向箭头
    const ax = ox + d.dx * 86 * d.power, ay = oy + d.dy * 86 * d.power;
    const ang = Math.atan2(d.dy, d.dx);
    ctx.strokeStyle = C.gold; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ax, ay); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax + Math.cos(ang) * 15, ay + Math.sin(ang) * 15);
    ctx.lineTo(ax + Math.cos(ang + 2.5) * 13, ay + Math.sin(ang + 2.5) * 13);
    ctx.lineTo(ax + Math.cos(ang - 2.5) * 13, ay + Math.sin(ang - 2.5) * 13);
    ctx.closePath(); fs(ctx, C.gold, C.ink, 2);
    ctx.restore();

    // 轨迹预测
    const wid = G.selectedWeapon;
    const def = wid ? Weapons.byId(wid) : null;
    const sp = def ? def.speed * (0.36 + 0.64 * d.power) : (330 + d.power * 660);
    // 走位（不拿武器）时有三处与弹体不同，照搬弹体参数会让预测线比真实轨迹
    // 飞得更远、更高 —— 玩家会觉得「明明瞄准了却跳不到」：
    //   ① 起点是角色自身位置，不是弹体的出手点（spawnPos 会往前偏约 29px）
    //   ② 角色空气阻力 0.008，弹体默认 0.004
    //   ③ 碰撞半径取角色半径，否则擦不到地形
    const o = def ? Weapons.spawnPos(p, d.dx, d.dy) : { x: p.pos.x, y: p.pos.y };
    const bopt = def
      ? Weapons.ballisticOpt(G, def.id, { maxT: 6 })
      : { maxT: 6, frictionAir: p.body.frictionAir, radius: p.r };
    const pts = this.simulate(G, o.x, o.y, d.dx * sp, d.dy * sp, bopt);
    ctx.save();
    for (let i = 0; i < pts.length; i += 3) {
      const t = i / pts.length;
      ctx.globalAlpha = 0.92 - t * 0.7;
      const s = 6 - t * 3.4;
      circle(ctx, pts[i].x, pts[i].y, s); fs(ctx, def ? C.gold : '#eafaff', null);
    }
    if (pts.length) {
      const e = pts[pts.length - 1];
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = def ? C.gold : '#eafaff'; ctx.lineWidth = 2.5;
      circle(ctx, e.x, e.y, def ? 12 : 8); ctx.stroke();
      if (def) { ctx.globalAlpha = 0.14; circle(ctx, e.x, e.y, def.radius || 90); fs(ctx, C.fire2, null); }
    }
    ctx.restore();

    // 力度环
    ctx.save();
    ctx.translate(ox, oy);
    ctx.strokeStyle = rgba(C.ink, 0.75); ctx.lineWidth = 8;
    ctx.beginPath(); ctx.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + TAU); ctx.stroke();
    ctx.strokeStyle = d.power > 0.85 ? C.fire3 : (d.power > 0.5 ? C.gold : '#5ddc5d');
    ctx.lineWidth = 5.5;
    ctx.beginPath(); ctx.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + TAU * d.power); ctx.stroke();
    ctx.restore();

    const deg = Math.round(-Math.atan2(d.dy, d.dx) * 180 / Math.PI);
    text(ctx, Math.round(d.power * 100) + '%' + (deg > 0 ? ' ↑' : ' ↓') + Math.abs(deg) + '°',
      ox, oy - 56, { size: 17, align: 'center', color: '#fff', sw: 5 });

    // 船锚落点
    if (wid === 'anchor') {
      ctx.save();
      ctx.setLineDash([10, 8]); ctx.lineWidth = 3; ctx.strokeStyle = rgba(C.gold, 0.85);
      ctx.beginPath(); ctx.moveTo(G.mouse.wx, -100); ctx.lineTo(G.mouse.wx, G.waterY); ctx.stroke();
      ctx.setLineDash([]);
      circle(ctx, G.mouse.wx, G.mouse.wy, 13); ctx.stroke();
      ctx.restore();
    }
    // 巫毒目标
    if (wid === 'voodoo' && G.voodooTarget && !G.voodooTarget.dead) {
      ctx.save();
      ctx.strokeStyle = '#c58cf0'; ctx.lineWidth = 3.5;
      circle(ctx, G.voodooTarget.pos.x, G.voodooTarget.pos.y, 32); ctx.stroke();
      text(ctx, '诅咒目标', G.voodooTarget.pos.x, G.voodooTarget.pos.y - 46,
        { size: 16, align: 'center', color: '#c58cf0', sw: 4 });
      ctx.restore();
    }
  },

  /* ============================== HUD ============================== */
  panel(ctx, x, y, w, h, o = {}) {
    ctx.save();
    roundRect(ctx, x, y, w, h, o.r || 10);
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, o.top || '#e0b071');
    g.addColorStop(0.5, o.mid || '#b8823f');
    g.addColorStop(1, o.bot || '#8a5a2a');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = C.ink; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = rgba('#ffffff', 0.28); ctx.lineWidth = 2;
    roundRect(ctx, x + 4, y + 4, w - 8, h - 8, (o.r || 10) - 3); ctx.stroke();
    if (o.rivets !== false) {
      ctx.fillStyle = rgba('#fff6d0', 0.8);
      for (const rp of [[x + 12, y + 12], [x + w - 12, y + 12], [x + 12, y + h - 12], [x + w - 12, y + h - 12]]) {
        circle(ctx, rp[0], rp[1], 3.4); ctx.fill();
      }
    }
    ctx.restore();
  },

  hud(ctx, G) {
    this.radar(ctx, G);
    this.teamBars(ctx, G);
    this.weaponBar(ctx, G);
    this.banner(ctx, G);
    this.wind(ctx, G);
    this.tips(ctx, G);
  },

  teamBars(ctx, G) {
    const bw = 430, bh = 40, y = 20;
    for (let t = 0; t < 2; t++) {
      const x = t === 0 ? 300 : 1600 - 300 - bw;
      this.panel(ctx, x, y, bw, bh, {});
      const list = G.piratesOf(t);
      const alive = list.filter(p => !p.dead);
      const cur = alive.reduce((s, p) => s + p.hp, 0);
      const f = clamp(cur / (list.length * 100), 0, 1);
      const ix = x + 14, iy = y + 12, iw = bw - 28, ih = bh - 24;
      roundRect(ctx, ix, iy, iw, ih, 5); fs(ctx, '#4a2f1c', null);
      ctx.save();
      roundRect(ctx, ix, iy, iw, ih, 5); ctx.clip();
      const g = ctx.createLinearGradient(0, iy, 0, iy + ih);
      g.addColorStop(0, TEAM[t].light); g.addColorStop(0.55, TEAM[t].main); g.addColorStop(1, TEAM[t].dark);
      ctx.fillStyle = g; ctx.fillRect(ix, iy, iw * f, ih);
      ctx.fillStyle = rgba('#ffffff', 0.35); ctx.fillRect(ix, iy, iw * f, 4);
      // 分段
      ctx.strokeStyle = rgba(C.ink, 0.55); ctx.lineWidth = 2.5;
      for (let i = 1; i < list.length; i++) {
        ctx.beginPath(); ctx.moveTo(ix + iw * i / list.length, iy); ctx.lineTo(ix + iw * i / list.length, iy + ih); ctx.stroke();
      }
      ctx.restore();
      text(ctx, TEAM[t].name + '  ' + alive.length + '/' + list.length, ix + 8, y + bh / 2 + 6,
        { size: 17, color: '#fff6d0', sw: 4 });
      text(ctx, String(Math.ceil(cur)), ix + iw - 8, y + bh / 2 + 6,
        { size: 17, color: '#fff6d0', sw: 4, align: 'right' });
      if (G.currentTeam === t && G.phase !== 'gameover') {
        ctx.save();
        ctx.fillStyle = TEAM[t].band;
        const ax = t === 0 ? x - 20 : x + bw + 20;
        ctx.beginPath();
        ctx.moveTo(ax + (t === 0 ? -13 : 13), y + bh / 2);
        ctx.lineTo(ax + (t === 0 ? 5 : -5), y + 8);
        ctx.lineTo(ax + (t === 0 ? 5 : -5), y + bh - 8);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = C.ink; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.restore();
      }
    }
    text(ctx, '第 ' + G.turnNo + ' 回合', 800, 44, { size: 22, align: 'center', color: '#fff6d0', sw: 6 });
  },

  radar(ctx, G) {
    const R = this.RADAR;
    this.panel(ctx, R.x, R.y, R.w, R.h, {});
    const pad = 12;
    const iw = R.w - pad * 2, ih = R.h - pad * 2 - 14;
    const sc = Math.min(iw / G.worldW, ih / G.worldH);
    const ox = R.x + pad + (iw - G.worldW * sc) / 2;
    const oy = R.y + pad + 14 + (ih - G.worldH * sc) / 2;
    const TX = x => ox + x * sc, TY = y => oy + y * sc;
    ctx.save();
    roundRect(ctx, R.x + pad, R.y + pad + 10, iw, ih, 5); ctx.clip();
    ctx.fillStyle = rgba(C.sky3, 0.9); ctx.fillRect(TX(0), TY(0), G.worldW * sc, G.worldH * sc);
    ctx.fillStyle = rgba(C.sea2, 0.95);
    ctx.fillRect(TX(0), TY(G.waterY), G.worldW * sc, (G.worldH - G.waterY) * sc);
    for (const s of G.terrainShapes) {
      poly(ctx, s.pts.map(p => [TX(p.x), TY(p.y)]));
      fs(ctx, s.style === 'wood' ? C.woodMid : C.grassDark, null);
    }
    // 视野框
    ctx.strokeStyle = rgba('#ffffff', 0.55); ctx.lineWidth = 1.5;
    ctx.strokeRect(TX(G.cam.x), TY(G.cam.y), G.VW * sc, G.VH * sc);
    // 单位
    for (const p of G.pirates) {
      if (p.dead) continue;
      const s = p === G.activePirate ? 6 : 5;
      circle(ctx, TX(p.pos.x), TY(p.pos.y), s / 2 + 1); fs(ctx, TEAM[p.team].main, C.ink, 1.5);
      if (p === G.activePirate) { circle(ctx, TX(p.pos.x), TY(p.pos.y), s / 2 + 4); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    for (const pr of G.props) if (!pr.dead && pr.type === 'chest') {
      ctx.fillStyle = C.gold;
      ctx.fillRect(TX(pr.pos.x) - 3, TY(pr.pos.y) - 3, 6, 6);
    }
    for (const s of G.shots) if (!s.dead && s.type === 'chest') {
      ctx.fillStyle = '#fff6d0'; ctx.fillRect(TX(s.pos.x) - 2.5, TY(s.pos.y) - 2.5, 5, 5);
    }
    ctx.restore();
    text(ctx, '战局雷达', R.x + 14, R.y + 22, { size: 14, color: '#fff6d0', sw: 4 });
  },

  weaponBar(ctx, G) {
    const n = Weapons.defs.length, x0 = this.barX0(), y0 = this.WB.y;
    this.panel(ctx, x0 - 12, y0 - 12, this.barW() + 24, this.WB.h + 24, {});
    const inv = G.inventory[G.currentTeam];
    for (let i = 0; i < n; i++) {
      const def = Weapons.defs[i];
      const sx = x0 + i * (this.WB.w + this.WB.gap);
      const ammo = inv[def.id] || 0;
      const sel = G.selectedWeapon === def.id;
      const empty = ammo <= 0;
      ctx.save();
      roundRect(ctx, sx, y0, this.WB.w, this.WB.h, 8);
      // 三种格子样式固定，缓存渐变（原本每帧重建 12 个）
      const gk = sel ? 'sel' : (empty ? 'empty' : 'norm');
      if (!this.__wbGrad) this.__wbGrad = {};
      if (!this.__wbGrad[gk]) {
        const g = ctx.createLinearGradient(0, y0, 0, y0 + this.WB.h);
        if (sel) { g.addColorStop(0, '#ffe9a8'); g.addColorStop(1, '#e0a94a'); }
        else if (empty) { g.addColorStop(0, '#5b4a38'); g.addColorStop(1, '#3a2e20'); }
        else { g.addColorStop(0, '#eec489'); g.addColorStop(1, '#b8823f'); }
        this.__wbGrad[gk] = g;
      }
      ctx.fillStyle = this.__wbGrad[gk]; ctx.fill();
      ctx.strokeStyle = sel ? '#fff6d0' : C.ink;
      ctx.lineWidth = sel ? 4.5 : 3; ctx.stroke();
      ctx.globalAlpha = empty ? 0.35 : 1;
      this.weaponIcon(ctx, def.id, sx + this.WB.w / 2, y0 + this.WB.h / 2 + 2, 1.35);
      ctx.globalAlpha = 1;
      text(ctx, ammo === Infinity ? '∞' : String(ammo), sx + this.WB.w - 6, y0 + this.WB.h - 6,
        { size: 15, align: 'right', color: empty ? '#8a7a6a' : '#fff6d0', sw: 4 });
      text(ctx, this.KEYS[i] || '', sx + 6, y0 + 17, { size: 14, color: rgba('#fff6d0', 0.85), sw: 3.5 });
      ctx.restore();
    }
    if (G.weaponTip) {
      const def = G.weaponTip;
      const w = 340, h = 62;
      const bx = clamp(G.mouse.x - w / 2, 12, 1600 - w - 12), by = y0 - h - 14;
      this.panel(ctx, bx, by, w, h, {});
      text(ctx, def.name, bx + 16, by + 27, { size: 19, color: C.gold, sw: 4 });
      text(ctx, def.desc, bx + 16, by + 50, { size: 15, color: '#4a2f1c', sw: 0, stroke: null });
    }
  },

  weaponIcon(ctx, id, x, y, s) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(s, s);
    ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
    switch (id) {
      case 'bomb':
        circle(ctx, 0, 2, 11); fs(ctx, '#3a4a5c', C.ink);
        ctx.strokeStyle = C.ink; ctx.beginPath(); ctx.moveTo(3, -8); ctx.lineTo(8, -15); ctx.stroke();
        circle(ctx, 8, -17, 3); fs(ctx, C.fire1, C.ink, 1.5);
        break;
      case 'boulder':
        ctx.beginPath();
        for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, r = 12 * (0.85 + 0.15 * Math.sin(i * 2.3)); const p = [Math.cos(a) * r, Math.sin(a) * r + 2]; i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
        ctx.closePath(); fs(ctx, '#8e93a0', C.ink);
        break;
      case 'cluster':
        circle(ctx, 0, 0, 12); fs(ctx, C.gold, C.ink);
        for (let i = 0; i < 5; i++) { const a = i / 5 * TAU - 0.4; circle(ctx, Math.cos(a) * 6.5, Math.sin(a) * 6.5, 3.4); fs(ctx, '#3a4a5c', C.ink, 1.5); }
        break;
      case 'molotov':
        ctx.beginPath(); ctx.moveTo(-3, -6); ctx.lineTo(-6, 4); ctx.quadraticCurveTo(-7, 13, 0, 14);
        ctx.quadraticCurveTo(7, 13, 6, 4); ctx.lineTo(3, -6); ctx.closePath();
        fs(ctx, rgba('#bfe8f5', 0.95), C.ink);
        ctx.fillStyle = C.fire2; ctx.fillRect(-6, 4, 12, 10);
        ctx.beginPath(); ctx.moveTo(-2, -8); ctx.quadraticCurveTo(-6, -15, 0, -14);
        ctx.quadraticCurveTo(3, -16, 2, -8); fs(ctx, C.fire1, C.ink, 1.5);
        break;
      case 'banana':
        ctx.beginPath(); ctx.moveTo(-13, 5); ctx.quadraticCurveTo(-2, 15, 12, 6);
        ctx.quadraticCurveTo(0, 11, -11, 1); fs(ctx, '#ffd93d', C.ink);
        break;
      case 'parachute':
        ctx.beginPath(); ctx.moveTo(-14, -2); ctx.quadraticCurveTo(-14, -18, 0, -18);
        ctx.quadraticCurveTo(14, -18, 14, -2); ctx.quadraticCurveTo(7, 3, 0, -2);
        ctx.quadraticCurveTo(-7, 3, -14, -2); fs(ctx, '#f4f7fb', C.ink);
        ctx.strokeStyle = C.ink; ctx.beginPath(); ctx.moveTo(-12, -1); ctx.lineTo(-3, 10);
        ctx.moveTo(12, -1); ctx.lineTo(3, 10); ctx.stroke();
        circle(ctx, 0, 14, 5); fs(ctx, '#3a4a5c', C.ink);
        break;
      case 'crate':
        roundRect(ctx, -13, -12, 26, 26, 3); fs(ctx, C.wood, C.ink);
        ctx.strokeStyle = C.woodMid; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.moveTo(-9, -8); ctx.lineTo(9, 8); ctx.moveTo(9, -8); ctx.lineTo(-9, 8); ctx.stroke();
        break;
      case 'barrel':
        roundRect(ctx, -10, -14, 20, 28, 4); fs(ctx, '#a06a33', C.ink);
        ctx.fillStyle = '#5a6675'; ctx.fillRect(-10, -9, 20, 4); ctx.fillRect(-10, 3, 20, 4);
        ctx.fillStyle = C.gold; ctx.fillRect(-6, -3, 12, 7);
        break;
      case 'gull':
        Art.gull(ctx, 0, 2, 1, 0.5, 0.62);
        break;
      case 'anchor':
        Art.anchor(ctx, 0, 0, 0);
        ctx.scale(0.85, 0.85);
        break;
      case 'voodoo':
        Art.voodoo(ctx, 0, 2, 0);
        ctx.scale(0.9, 0.9);
        break;
      case 'wave':
        ctx.strokeStyle = C.sea2; ctx.lineWidth = 5; ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(-14, -6 + i * 8);
          ctx.quadraticCurveTo(-7, -12 + i * 8, 0, -6 + i * 8);
          ctx.quadraticCurveTo(7, 0 + i * 8, 14, -6 + i * 8);
          ctx.stroke();
        }
        break;
    }
    ctx.restore();
  },

  banner(ctx, G) {
    if (!G.banner) return;
    const b = G.banner;
    const t = 1 - b.life / b.max;
    const a = b.life < 0.35 ? b.life / 0.35 : Math.min(1, t * 7);
    ctx.save();
    ctx.globalAlpha = clamp(a, 0, 1);
    const slide = (1 - Math.min(1, t * 6)) * 70;
    text(ctx, b.text, 800 + slide, 168, { size: 54, align: 'center', color: b.color || C.gold, sw: 10 });
    text(ctx, b.sub, 800 + slide, 206, { size: 21, align: 'center', color: '#fff6d0', sw: 6 });
    ctx.restore();
  },

  wind(ctx, G) {
    const w = G.wind;
    const x = 800, y = 92;
    ctx.save();
    ctx.globalAlpha = 0.9;
    text(ctx, '风力', x - 78, y, { size: 16, align: 'right', color: '#fff6d0', sw: 4 });
    const dir = w >= 0 ? 1 : -1;
    const len = 20 + Math.abs(w) * 40;
    ctx.strokeStyle = '#fff6d0'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x - len / 2, y - 5); ctx.lineTo(x + len / 2, y - 5); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + len / 2, y - 5);
    ctx.lineTo(x + len / 2 - dir * 8, y - 10);
    ctx.moveTo(x + len / 2, y - 5);
    ctx.lineTo(x + len / 2 - dir * 8, y);
    ctx.stroke();
    ctx.restore();
  },

  tips(ctx, G) {
    ctx.save();
    ctx.globalAlpha = 0.92;
    const lines = G.phase === 'resolve'
      ? (G.birds.length ? '海鸥飞行中 —— 点击屏幕投下炸弹'
        : (G.shots.some(s => s.type === 'banana') ? '点击屏幕可提前引爆香蕉手雷' : '结算中…'))
      : '左键按住海盗 → 反向拖拽 → 松手弹射   |   1-9/0/Q/W 选武器   |   空格 跳过   |   右键 取消';
    text(ctx, lines, 800, 782, { size: 17, align: 'center', color: '#fff6d0', sw: 5 });
    ctx.restore();
  },

  vignette(ctx, G) {
    ctx.save();
    const g = ctx.createRadialGradient(G.VW / 2, G.VH / 2, G.VH * 0.42, G.VW / 2, G.VH / 2, G.VH * 0.92);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(10,20,35,0.34)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, G.VW, G.VH);
    ctx.restore();
  }
};
