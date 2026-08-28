'use strict';
/* =========================================================================
 * game.js : 主控 —— 回合状态机 / 输入 / 爆炸结算
 * ========================================================================= */
const G = {
  VW: 1600, VH: 900,               // 渲染分辨率
  canvas: null, ctx: null,
  worldW: Terrain.worldW, worldH: Terrain.worldH, waterY: Terrain.waterY,

  pirates: [], shots: [], props: [], fires: [], birds: [], waves: [], pending: [],
  terrainShapes: [],
  inventory: [{}, {}],

  mode: 'sp',                       // sp | local
  phase: 'menu',                    // menu | turnstart | aim | resolve | gameover
  currentTeam: 0, turnNo: 1,
  activePirate: null, hoverPirate: null,
  selectedWeapon: null, weaponTip: null,
  aiming: false, aimOrigin: null,
  mouse: { x: 0, y: 0, wx: 0, wy: 0, down: false },
  fan: null,                   // 降落伞扇风：{ dir:+1/-1, shot }
  placing: null,               // 放置模式：{ id, left, total, used }
  downPos: { x: 0, y: 0 },      // mousedown 时的屏幕逻辑坐标（用于区分点击/拖拽）
  cam: { x: 0, y: 0, shake: 0 },
  time: 0, last: 0,
  banner: null, turnTimer: 0, resolveT: 0, settleHold: 0,
  wind: 0, chestTimer: 16,
  aiPlan: null, aiTimer: 0, aiShowAim: false,
  winner: -1, pendingOver: 0, pendingWinner: -1,
  paused: true,
  anchorTargetX: null, voodooTarget: null,

  /* ============================== 初始化 ============================== */
  init() {
    this.canvas = document.getElementById('game');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.canvas.width = this.VW;
    this.canvas.height = this.VH;
    this.ctx.imageSmoothingEnabled = true;
    this.pixelScale = 1;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
    this.last = performance.now();
    const loop = (t) => {
      let dt = (t - this.last) / 1000;
      this.last = t;
      if (dt > 0.05) dt = 0.05;
      this.update(dt);
      Render.frame(this);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  /** 按显示尺寸与设备像素比设置实际画布分辨率（保持 1600x900 逻辑坐标不变） */
  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = Math.min(r.width / this.VW, r.height / this.VH);
    const w = Math.max(640, Math.round(this.VW * s * dpr));
    const h = Math.max(360, Math.round(this.VH * s * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }
    this.pixelScale = w / this.VW;
    this.ctx.imageSmoothingEnabled = true;
  },

  /* ============================== 开局 ============================== */
  newGame(mode) {
    SFX.init(); SFX.resume();
    this.mode = mode;
    Phys.init();
    this.terrainShapes = Terrain.build();
    Phys.refreshStatics();          // 地形建完再缓存静态体，否则弹道预测查不到地形
    this.pirates = []; this.shots = []; this.props = [];
    this.fires = []; this.birds = []; this.waves = []; this.pending = [];
    FX.reset();
    this.inventory = [Weapons.startAmmo(), Weapons.startAmmo()];
    // 后手优势补偿：回合制里先行动的一方会先暴露站位，实测同水平对局
    // 后手方胜率约 2:1。单人模式给玩家（先手）多带一格补给拉平。
    if (mode === 'sp') {
      for (const k in this.inventory[0]) {
        if (this.inventory[0][k] !== Infinity) this.inventory[0][k] += 1;
      }
    }

    const sp = Terrain.spawns();
    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < sp[t].length; i++) {
        const p = new Pirate(sp[t][i].x, sp[t][i].y, t, i);
        this.pirates.push(p);
        Phys.add(p.body);
      }
    }
    this.turnNo = 1; this.winner = -1;
    this.pendingOver = 0; this.pendingWinner = -1;
    this.time = 0; this.chestTimer = 11;
    this.selectedWeapon = null; this.voodooTarget = null; this.anchorTargetX = null;
    this.paused = false;
    this.collisions();
    this.startTurn(0);
    UI.hideAll();
  },

  isAITeam(t) { return this.mode === 'sp' && t === 1; },
  piratesOf(t) { return this.pirates.filter(p => p.team === t); },

  /* ============================== 碰撞事件 ============================== */
  collisions() {
    Events.on(Phys.engine, 'collisionStart', (ev) => {
      for (const pair of ev.pairs) {
        const a = pair.bodyA, b = pair.bodyB;
        const ga = a.gameData, gb = b.gameData;
        // 投掷物撞击
        for (const [x, y] of [[a, b], [b, a]]) {
          const gx = x.gameData, gy = y.gameData;
          if (gx && gx.kind === 'shot') {
            const s = gx.ref;
            if (s.dead) continue;
            // 相对撞击速度
            const va = Phys.getVel(x), vb = Phys.getVel(y);
            const impact = Math.hypot(va.x - vb.x, va.y - vb.y);
            s.onImpact(y, impact);
          }
        }
      }
    });
  },

  /* ============================== 回合 ============================== */
  startTurn(team) {
    this.currentTeam = team;
    this.phase = 'turnstart';
    this.turnTimer = 0.75;
    this.selectedWeapon = null;
    this.voodooTarget = null;
    this.aiming = false;
    this.fan = null;
    this.placing = null;
    const alive = this.piratesOf(team).filter(p => !p.dead);
    this.activePirate = alive.length ? alive[0] : null;
    this.banner = {
      text: TEAM[team].name + ' 回合',
      sub: this.isAITeam(team) ? '电脑正在计算弹道…' : '点击海盗并反向拖拽蓄力，或选择武器',
      color: TEAM[team].band, life: 1.4, max: 1.4
    };
    SFX.turn(team);
    // 临近回合上限时提示，避免玩家对「突然结束」感到困惑
    if (this.turnNo >= TURN_WARN && !this.isAITeam(team)) {
      const left = TURN_LIMIT - this.turnNo;
      this.banner = {
        text: left > 0 ? '决战! 还剩 ' + left + ' 回合' : '最终回合!',
        sub: '回合用尽后按剩余总血量判定胜负',
        color: C.gold, life: 1.6, max: 1.6
      };
    }
    this.aiPlan = null; this.aiPlanPending = false; this.aiTimer = 0; this.aiShowAim = false;
    // AI 解算要几百毫秒，留到回合切换动画的后半段再算，避免开场卡一帧
    if (this.isAITeam(team) && alive.length) { this.aiPlanPending = true; this.aiTimer = 1.5; }
  },

  endTurn() {
    if (this.phase === 'gameover') return;
    const a0 = this.piratesOf(0).filter(p => !p.dead).length;
    const a1 = this.piratesOf(1).filter(p => !p.dead).length;
    if (a0 === 0 || a1 === 0) { this.gameOver(a0 === 0 ? (a1 === 0 ? -1 : 1) : 0); return; }
    // 僵持兜底：双方各剩少数人且互相够不着时，AI 会一直移动拖到天荒地老。
    // 到上限就按剩余总血量判定，保证一局一定能打完。
    if (this.turnNo >= TURN_LIMIT) {
      const hp0 = this.piratesOf(0).reduce((s, p) => s + Math.max(0, p.hp), 0);
      const hp1 = this.piratesOf(1).reduce((s, p) => s + Math.max(0, p.hp), 0);
      this.gameOver(hp0 === hp1 ? -1 : (hp0 > hp1 ? 0 : 1));
      return;
    }
    this.turnNo++;
    this.startTurn(1 - this.currentTeam);
  },

  gameOver(winner) {
    this.phase = 'gameover';
    this.winner = winner;
    this.aiming = false;
    if (winner === -1) SFX.lose(); else SFX.win();
    UI.showGameOver(winner, this.mode);
  },

  beginResolve() {
    this.phase = 'resolve';
    this.resolveT = 0; this.settleHold = 0;
    this.selectedWeapon = null; this.aiming = false; this.voodooTarget = null; this.fan = null;
  },

  allSettled() {
    for (const s of this.shots) {
      if (s.dead) continue;
      if (s.type === 'chest') continue;        // 空投宝箱不阻塞回合结算
      if (s.type === 'banana') return false;
      if (s.grounded() && s.speed < 40) continue;
      return false;
    }
    for (const p of this.pirates) if (!p.dead && !p.settled()) return false;
    // 海鸥：还有未投的炸弹才阻塞（投完后它自己加速离场，不必等它飞出屏幕）
    for (const b of this.birds) if (!b.dead && b.bombs > 0) return false;
    for (const w of this.waves) if (!w.dead) return false;
    if (this.pending.length) return false;
    return true;
  },

  /* ============================== 更新 ============================== */
  update(dt) {
    if (this.paused) { this.time += dt; return; }
    this.time += dt;
    this.wind = Math.sin(this.time * 0.11) * 0.9 + Math.sin(this.time * 0.37 + 1.2) * 0.35;
    if (this.banner) { this.banner.life -= dt; if (this.banner.life <= 0) this.banner = null; }

    if (this.phase === 'turnstart') {
      this.turnTimer -= dt;
      if (this.aiPlanPending && this.turnTimer < 0.42) {
        this.aiPlanPending = false;
        this.aiPlan = AI.plan(this, this.currentTeam);
      }
      if (this.turnTimer <= 0) this.phase = 'aim';
    } else if (this.phase === 'resolve') {
      this.resolveT += dt;
      if (this.allSettled()) {
        this.settleHold += dt;
        if (this.settleHold > 0.45) this.endTurn();
      } else this.settleHold = 0;
      if (this.resolveT > 13) this.endTurn();
    }

    // AI 行动
    if (this.phase === 'aim' && this.isAITeam(this.currentTeam)) {
      if (this.aiPlan) {
        this.aiTimer -= dt;
        if (this.aiTimer < 0.9) this.aiShowAim = true;
        if (this.aiTimer <= 0) { const pl = this.aiPlan; this.aiPlan = null; this.aiShowAim = false; this.executePlan(pl); }
      } else { this.aiPlan = AI.plan(this, this.currentTeam); this.aiTimer = 1.5; }
    }

    // 胜负延迟结算
    if (this.pendingOver > 0) {
      this.pendingOver -= dt;
      if (this.pendingOver <= 0 && this.phase !== 'gameover') this.gameOver(this.pendingWinner);
    }

    // 物理
    // 上一帧未着地的物体禁止休眠，否则会在半空静止卡住回合
    for (const p of this.pirates) if (!p.dead && !p.grounded) Phys.wake(p.body);
    for (const s of this.shots) if (!s.dead && !s.grounded()) Phys.wake(s.body);
    Phys.step(dt);

    for (const p of this.pirates) p.update(dt);

    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      if (!s.dead) s.update(dt);
      if (s.dead) {
        if (!s.frozen) Phys.remove(s.body);
        this.shots.splice(i, 1);
      }
    }

    // 连锁爆炸队列
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const e = this.pending[i];
      e.t -= dt;
      if (e.t <= 0) { this.pending.splice(i, 1); this.explode(e.x, e.y, e.r, e.dmg, e.force, { big: true }); }
    }

    // 道具
    for (let i = this.props.length - 1; i >= 0; i--) {
      const pr = this.props[i];
      if (pr.flash > 0) pr.flash -= dt;
      if (pr.dead) {
        if (pr.type === 'barrel' && !pr.chained) {
          pr.chained = true;
          this.pending.push({ x: pr.pos.x, y: pr.pos.y, r: 158, dmg: 58, force: 880, t: 0.12 });
        }
        this.props.splice(i, 1);
        continue;
      }
      if (pr.type === 'chest' && !pr.opened) {
        for (const p of this.pirates) {
          if (p.dead) continue;
          // 判定放宽到 58：海盗半径 17 + 宝箱半宽 23 ≈ 40，44 的阈值几乎没有容错，
          // 玩家要几乎完全重叠才拿得到，手感很差。
          if (dist(p.pos.x, p.pos.y, pr.pos.x, pr.pos.y) < 58) { this.openChest(pr, p); break; }
        }
      }
    }

    for (let i = this.fires.length - 1; i >= 0; i--) { this.fires[i].update(dt); if (this.fires[i].dead) this.fires.splice(i, 1); }
    for (let i = this.birds.length - 1; i >= 0; i--) {
      const bd = this.birds[i];
      bd.update(dt);
      // AI 操控的海鸥：飞到敌人上方自动投弹（否则白白掠过还拖慢节奏）
      if (!bd.dead && bd.bombs > 0 && this.isAITeam(bd.team)) {
        const foes = this.piratesOf(1 - bd.team).filter(p => !p.dead);
        const t = foes.reduce((best, f) => {
          const d = Math.abs(f.pos.x - bd.x);
          return (!best || d < best.d) ? { f, d } : best;
        }, null);
        // 命中提前量：炸弹下落需要时间，提前一点投
        if (t && Math.abs(t.f.pos.x - (bd.x + bd.vx * 0.62)) < 26) bd.dropBomb();
        else if (t && t.f.pos.x < bd.x - 30 && bd.bombs > 0 && bd.t > 2.4) bd.dropBomb();
      }
      if (bd.dead) this.birds.splice(i, 1);
    }
    for (let i = this.waves.length - 1; i >= 0; i--) { this.waves[i].update(dt); if (this.waves[i].dead) this.waves.splice(i, 1); }

    // 空投
    this.chestTimer -= dt;
    if (this.chestTimer <= 0) {
      this.chestTimer = rand(12, 18);
      if (this.props.filter(p => p.type === 'chest').length < 2 && this.phase !== 'gameover') this.spawnChest();
    }

    FX.update(dt, this.waterY);
    // 相机移动后同步鼠标的世界坐标（否则瞄准点会随镜头漂移）
    this.mouse.wx = this.mouse.x + this.cam.x;
    this.mouse.wy = this.mouse.y + this.cam.y;
    this.camera(dt);
    this.hover();
  },

  camera(dt) {
    let tx = this.activePirate ? this.activePirate.pos.x - this.VW / 2 : this.worldW / 2 - this.VW / 2;
    let ty = this.activePirate ? this.activePirate.pos.y - this.VH / 2 + 70 : 300;
    if (this.phase === 'aim' && this.activePirate && !this.activePirate.dead) {
      const me = this.activePirate;
      // 瞄准时把最近的敌人一起纳入视野：只以自己为中心的话，敌人会落在屏幕外，
      // 玩家既看不到目标，也没法点击巫毒娃娃的目标 / 目测距离。
      let foe = null, fd = 1e9;
      for (const q of this.pirates) {
        if (q.dead || q.team === me.team) continue;
        const d = Math.abs(q.pos.x - me.pos.x);
        if (d < fd) { fd = d; foe = q; }
      }
      const cx = foe ? (me.pos.x + foe.pos.x) / 2 : me.pos.x;
      tx = cx - this.VW / 2;
      ty = me.pos.y - this.VH / 2 + 70;
    } else {
      let best = null, bs = 70;
      for (const s of this.shots) { if (s.dead) continue; const sp = s.speed; if (sp > bs) { bs = sp; best = s; } }
      for (const p of this.pirates) { if (p.dead) continue; const sp = p.speed; if (sp > bs) { bs = sp; best = p; } }
      if (best) { tx = best.pos.x - this.VW / 2; ty = best.pos.y - this.VH / 2 + 50; }
      else if (this.birds.length) { tx = this.birds[0].x - this.VW / 2; ty = this.birds[0].y - this.VH / 2 + 130; }
      else if (this.activePirate) { tx = this.activePirate.pos.x - this.VW / 2; ty = this.activePirate.pos.y - this.VH / 2 + 70; }
    }
    if (this.waves.length) { tx = this.worldW / 2 - this.VW / 2; ty = this.waterY - this.VH / 2 + 150; }
    tx = clamp(tx, 0, this.worldW - this.VW);
    ty = clamp(ty, 0, this.worldH - this.VH);
    this.cam.x = smooth(this.cam.x, tx, 0.0008, dt);
    this.cam.y = smooth(this.cam.y, ty, 0.0008, dt);
    if (this.cam.shake > 0) this.cam.shake = Math.max(0, this.cam.shake - dt * 46);
  },

  hover() {
    this.hoverPirate = null;
    if (this.phase !== 'aim') return;
    let best = null, bd = 34;
    for (const p of this.pirates) {
      if (p.dead || p.team !== this.currentTeam) continue;
      const d = dist(this.mouse.wx, this.mouse.wy, p.pos.x, p.pos.y);
      if (d < bd) { bd = d; best = p; }
    }
    this.hoverPirate = best;
    if (this.selectedWeapon === 'voodoo') {
      let vb = null, vd = 110;   // 判定放宽：角色画出来约 40px 宽，90 太苛刻
      for (const p of this.pirates) {
        if (p.dead || p.team === this.currentTeam) continue;
        const d = dist(this.mouse.wx, this.mouse.wy, p.pos.x, p.pos.y);
        if (d < vd) { vd = d; vb = p; }
      }
      this.voodooTarget = vb;
    }
  },

  /* ============================== 爆炸 ============================== */
  explode(x, y, radius, dmg, force, opt = {}) {
    SFX.explode(opt.big);
    FX.explosion(x, y, radius, opt.big);
    this.cam.shake = Math.min(34, this.cam.shake + (opt.big ? 22 : 12));

    for (const p of this.pirates) {
      if (p.dead) continue;
      const d = dist(p.pos.x, p.pos.y, x, y);
      if (d < radius + p.r) {
        const f = clamp(1 - d / (radius + p.r), 0.2, 1);
        p.damage(dmg * f, x, y, 'blast');
        const nx = (p.pos.x - x) / (d || 1), ny = (p.pos.y - y) / (d || 1);
        Phys.addVel(p.body, nx * force * f, ny * force * f - 260 * f);
        p.pose = 'fly';
        p.frictionTmp = 0.9;
        p.stun(0.5);
      }
    }
    for (const s of this.shots) {
      if (s.dead) continue;
      const d = dist(s.pos.x, s.pos.y, x, y);
      if (d < radius + s.r) {
        const f = clamp(1 - d / (radius + s.r), 0.22, 1);
        const nx = (s.pos.x - x) / (d || 1), ny = (s.pos.y - y) / (d || 1);
        Phys.addVel(s.body, nx * force * f * 0.6, ny * force * f * 0.6 - 80 * f);
        if (s.type === 'barrel') s.detonate();
        else if (s.type === 'banana' && chance(0.4)) s.detonate();
        else if (['bomb', 'cluster', 'parachute', 'gullbomb'].includes(s.type) && s.fuse > 0.3) s.fuse = Math.min(s.fuse, rand(0.08, 0.3));
      }
    }
    for (const pr of this.props) {
      if (pr.dead) continue;
      const d = dist(pr.pos.x, pr.pos.y, x, y);
      if (d >= radius + 30) continue;
      // 炸药桶被爆炸波及就立刻连锁引爆。若只按血量扣，普通炸弹打不掉它 26 点血，
      // 连锁效果等于不存在。
      if (pr.type === 'barrel') pr.destroy();
      else pr.damage(dmg * clamp(1 - d / (radius + 30), 0.22, 1) * 1.35);
    }
    if (y > this.waterY - 40) { FX.splash(x, this.waterY, 1.1); SFX.splash(); }
  },

  addFire(x, y, r, life) { this.fires.push(new FireZone(x, y, r, life)); },

  splitCluster(parent) {
    for (let i = 0; i < 5; i++) {
      const a = rand(-Math.PI * 0.88, -Math.PI * 0.12);
      const s = rand(240, 500);
      const b = new Shot('bomblet', parent.pos.x, parent.pos.y, {
        r: 7, fuse: rand(0.7, 1.5), dmg: 20, radius: 58, force: 380,
        team: parent.team, owner: parent.owner, restitution: 0.3,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s
      });
      Phys.add(b.body);
      this.shots.push(b);
    }
    FX.sparkle(parent.pos.x, parent.pos.y, C.gold);
  },

  freezeShot(s) {
    if (s.frozen) return;
    s.frozen = true;
    s.dead = true;
    Phys.remove(s.body);
    const w = s.propW || 38, h = s.propH || 38;
    const prop = new Prop(s.type, s.pos.x, s.pos.y, w, h);
    this.props.push(prop);
    Phys.refreshStatics();          // 新障碍要进入地形索引，弹道预测才会绕开它
    FX.dust(s.pos.x, s.pos.y, 8);
    SFX.bounce();
  },

  applyVoodoo(s) {
    let v = s.victim;
    if (!v || v.dead) {
      let bd = 1e9;
      for (const p of this.pirates) {
        if (p.dead || p.team === s.team) continue;
        const d = dist(p.pos.x, p.pos.y, s.pos.x, s.pos.y);
        if (d < bd) { bd = d; v = p; }
      }
    }
    if (!v || v.dead) return;
    FX.sparkle(v.pos.x, v.pos.y, '#c58cf0');
    SFX.voodoo();
    v.damage(10, s.pos.x, s.pos.y, 'voodoo');

    /* 原版机制：目标「同步复刻」娃娃从出手到落点的位移，而不是被狠甩一记。
     * 这样把娃娃丢进海里，目标就跟着跳进海里 —— 策略性保留，且不会把人甩出地图。 */
    let dx = s.pos.x - s.spawnPos.x;
    let dy = s.pos.y - s.spawnPos.y;
    // 上限保护：避免极端弹道把目标瞬移出世界
    const MAXD = 420;
    const dl0 = Math.hypot(dx, dy);
    if (dl0 > MAXD) { dx = dx / dl0 * MAXD; dy = dy / dl0 * MAXD; }
    if (dl0 < 24) { dx = 0; dy = 0; }

    // 用固定飞行时间反解初速度，让目标沿抛物线「跳」到对应的相对落点
    const T = 0.85, g = Phys.g();
    const vx = dx / T;
    const vy = dy / T - 0.5 * g * T;

    Matter.Body.setPosition(v.body, { x: v.pos.x, y: v.pos.y - 8 });
    v.launchHold = { vx, vy, t: 0.28 };
    Phys.setVel(v.body, vx, vy);
    v.pose = 'fly';
    v.frictionTmp = 1.2;
    v.stun(0.6);
    FX.float(v.pos.x, v.pos.y - 50, '诅咒!', '#c58cf0', 24);
    FX.ring(s.pos.x, s.pos.y, 48, 0.42, '#c58cf0');
  },

  spawnChest() {
    // 落点筛选：① 避开角色（否则会砸进两名海盗中间的缝里悬空卡住，
    // 既落不了地也固不了化，变成永远悬在半空的摆设）；② 挑平坦处，
    // 落在陡坡/海沟上宝箱会一路滑进海里，玩家白等一场。
    const flatness = (cx) => {
      const gy = (x) => { for (let y = 380; y < G.waterY; y++) if (Phys.solid(x, y)) return y; return -1; };
      const a = gy(cx - 34), b = gy(cx), c = gy(cx + 34);
      if (a < 0 || b < 0 || c < 0) return -1;         // 有一侧是水
      return Math.max(Math.abs(a - b), Math.abs(b - c));
    };
    let x = rand(520, this.worldW - 520), bestScore = -1;
    for (let i = 0; i < 20; i++) {
      const cx = rand(520, this.worldW - 520);
      const fl = flatness(cx);
      if (fl < 0) continue;
      let gap = 1e9;
      for (const p of this.pirates) {
        if (p.dead) continue;
        gap = Math.min(gap, Math.abs(p.pos.x - cx));
      }
      const score = Math.min(gap, 160) - fl * 4;      // 离人远、地形平 → 分数高
      if (score > bestScore) { bestScore = score; x = cx; }
      if (bestScore > 140) break;
    }
    const s = new Shot('chest', x, -60, {
      propW: 46, propH: 38, fuse: 40, chute: true, restitution: 0.05,
      friction: 0.8, vx: rand(-20, 20), vy: 70
    });
    Phys.add(s.body);
    this.shots.push(s);
    SFX.horn();
    this.banner = { text: '空投补给!', sub: '宝箱正在降落 — 让海盗去拾取', color: C.gold, life: 2.2, max: 2.2 };
  },

  openChest(prop, pirate) {
    prop.opened = true;
    prop.dead = true;
    Phys.remove(prop.body);
    SFX.chest();
    FX.sparkle(prop.pos.x, prop.pos.y, C.gold);
    const sup = Weapons.randomSupply();
    this.inventory[pirate.team][sup.id] = (this.inventory[pirate.team][sup.id] || 0) + sup.n;
    FX.float(prop.pos.x, prop.pos.y - 40, Weapons.byId(sup.id).name + ' +' + sup.n, C.gold, 24);
    if (chance(0.4)) pirate.heal(20);
  },

  onPirateDead(p, kind) {
    FX.float(p.pos.x, p.pos.y - 40, kind === 'drown' ? '溺亡!' : '阵亡!',
      kind === 'drown' ? '#7fd0ea' : '#ff6a5a', 26);
    if (this.activePirate === p) {
      const alive = this.piratesOf(p.team).filter(x => !x.dead);
      this.activePirate = alive.length ? alive[0] : null;
    }
    const n0 = this.piratesOf(0).filter(x => !x.dead).length;
    const n1 = this.piratesOf(1).filter(x => !x.dead).length;
    if (n0 === 0 || n1 === 0) {
      this.pendingWinner = n0 === 0 ? (n1 === 0 ? -1 : 1) : 0;
      this.pendingOver = 1.2;
    }
  },

  /* ============================== 输入 ============================== */
  bindInput() {
    const cv = this.canvas;
    const toCv = (e) => {
      const r = cv.getBoundingClientRect();
      // object-fit: contain 的实际绘制区域
      const s = Math.min(r.width / this.VW, r.height / this.VH);
      const dw = this.VW * s, dh = this.VH * s;
      const ox = r.left + (r.width - dw) / 2, oy = r.top + (r.height - dh) / 2;
      return { x: (e.clientX - ox) / s, y: (e.clientY - oy) / s };
    };
    cv.addEventListener('mousemove', (e) => {
      const c = toCv(e);
      this.mouse.x = c.x; this.mouse.y = c.y;
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      if (this.aiming && Math.random() < 0.22) SFX.charge(this.dragVec().power);
      const slot = Render.slotAt(c.x, c.y);
      this.weaponTip = slot >= 0 ? Weapons.defs[slot] : null;
    });
    cv.addEventListener('mousedown', (e) => {
      SFX.init(); SFX.resume();
      if (this.paused) return;
      const c = toCv(e);
      this.mouse.x = c.x; this.mouse.y = c.y;
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      this.mouse.down = true;
      this.downPos = { x: c.x, y: c.y };
      this.onDown(c.x, c.y, e.button);
      e.preventDefault();
    });
    window.addEventListener('mouseup', (e) => {
      if (!this.mouse.down) return;
      this.mouse.down = false;
      const c = toCv(e);
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      this.onUp(c.x, c.y);
    });
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.placing) { this.cancelPlacing(); return; }
      if (this.selectedWeapon) { this.selectedWeapon = null; SFX.click(); }
    });

    /* ---- 触屏：把 touch 事件映射到同一套 onDown / onUp ----
     * 原本只监听鼠标，手机上能进游戏却完全点不动。 */
    const touchPos = (t) => ({ clientX: t.clientX, clientY: t.clientY });
    cv.addEventListener('touchstart', (e) => {
      SFX.init(); SFX.resume();
      if (this.paused) return;
      if (!e.touches.length) return;
      const c = toCv(touchPos(e.touches[0]));
      this.mouse.x = c.x; this.mouse.y = c.y;
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      this.mouse.down = true;
      this.downPos = { x: c.x, y: c.y };
      this.onDown(c.x, c.y, 0);
      e.preventDefault();
    }, { passive: false });

    cv.addEventListener('touchmove', (e) => {
      if (!e.touches.length) return;
      const c = toCv(touchPos(e.touches[0]));
      this.mouse.x = c.x; this.mouse.y = c.y;
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      const slot = Render.slotAt(c.x, c.y);
      this.weaponTip = slot >= 0 ? Weapons.defs[slot] : null;
      e.preventDefault();          // 防止页面滚动 / 双指缩放
    }, { passive: false });

    const endTouch = (e) => {
      if (!this.mouse.down) return;
      this.mouse.down = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const c = toCv(touchPos(t));
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      this.onUp(c.x, c.y);
      e.preventDefault();
    };
    cv.addEventListener('touchend', endTouch, { passive: false });
    cv.addEventListener('touchcancel', endTouch, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (this.paused) return;
      const k = e.key.toLowerCase();
      const keys = '1234567890qwe';
      const idx = keys.indexOf(k);
      if (idx >= 0 && idx < Weapons.defs.length) { this.selectWeapon(Weapons.defs[idx].id); e.preventDefault(); return; }
      if (k === ' ') { this.skipTurn(); e.preventDefault(); }
      if (k === 'escape') { if (this.placing) this.cancelPlacing(); else { this.selectedWeapon = null; this.aiming = false; } }
    });
  },

  onDown(x, y, button) {
    // 香蕉手雷手动引爆
    const ban = this.shots.find(s => s.type === 'banana' && !s.dead);
    if (ban && this.phase !== 'aim') { ban.detonate(); SFX.click(); return; }
    // 海鸥投弹
    if (this.birds.length && this.phase !== 'aim') { if (this.birds[0].dropBomb()) return; }
    // 降落伞扇风：按住炸弹的某一侧，风从该侧吹来把炸弹推向反方向。
    // 点哪一侧 = 在哪一侧扇风，所以推力方向与点击侧相反。
    const chute = this.shots.find(s => s.type === 'parachute' && !s.dead && s.chute);
    if (chute && this.phase !== 'aim' && !this.isAITeam(chute.team)) {
      this.fan = { dir: this.mouse.wx < chute.pos.x ? 1 : -1, shot: chute };
      return;
    }
    if (this.phase !== 'aim') return;

    const slot = Render.slotAt(x, y);
    if (slot >= 0) { this.selectWeapon(Weapons.defs[slot].id); return; }
    if (this.isAITeam(this.currentTeam)) return;

    if (this.selectedWeapon) {
      const def = Weapons.byId(this.selectedWeapon);
      // 放置型：点地图任意处直接在该处上方生成一个，随重力落下
      if (def.mode === 'place') { this.placeAt(this.mouse.wx, this.mouse.wy); return; }
      if (def.mode === 'point') {
        this.anchorTargetX = clamp(this.mouse.wx, 40, this.worldW - 40);
        if (this.activePirate && (this.inventory[this.currentTeam][this.selectedWeapon] || 0) > 0) {
          this.useWeapon(this.activePirate, this.selectedWeapon, 0, -1, 1);
        }
        return;
      }
      if (def.mode === 'instant' || def.mode === 'summon') return;
    }

    let clicked = null, bd = 40;
    for (const p of this.pirates) {
      if (p.dead || p.team !== this.currentTeam) continue;
      const d = dist(this.mouse.wx, this.mouse.wy, p.pos.x, p.pos.y);
      if (d < bd) { bd = d; clicked = p; }
    }
    if (clicked) { this.activePirate = clicked; SFX.select(); }
    if (this.activePirate && !this.activePirate.dead) {
      this.aiming = true;
      this.aimOrigin = { x: this.activePirate.pos.x, y: this.activePirate.pos.y };
    }
  },

  /** 放置一个放置型道具（木箱 / 炸药桶），用完配额则结束回合 */
  placeAt(wx, wy) {
    const id = this.selectedWeapon;
    const def = Weapons.byId(id);
    const pl = this.placing;
    // 弹药在 selectWeapon 进入放置模式时已扣，这里不能再查 ——
    // 否则一次使用扣光后，后续每一次放置都会被弹药检查拒掉。
    if (!def || def.mode !== 'place' || !pl || pl.left <= 0) return;

    Weapons.place(this, id, wx, wy, this.currentTeam);
    pl.left--;
    pl.used++;
    if (pl.left <= 0) {
      this.selectedWeapon = null;
      this.placing = null;
      this.beginResolve();
    }
  },

  /** 取消放置：一个都没放则退回弹药（不消耗回合），已经放了就结束回合 */
  cancelPlacing() {
    const pl = this.placing;
    if (!pl) return;
    if (pl.used > 0) {
      this.selectedWeapon = null; this.placing = null;
      this.beginResolve();
    } else {
      if (pl.charged) {
        const inv = this.inventory[this.currentTeam];
        if (inv[pl.id] !== Infinity) inv[pl.id] = (inv[pl.id] || 0) + 1;      // 退还弹药
      }
      this.selectedWeapon = null; this.placing = null;
      SFX.click();
    }
  },

  onUp(x, y) {
    this.fan = null;              // 松开鼠标即停止扇风
    if (!this.aiming) return;
    this.aiming = false;
    // 点击 ≠ 拖拽：必须真的拖动过才发射。
    // 否则「点选角色」时只要鼠标偏离角色中心十几像素，就会被当成蓄力弹射打出去。
    const moved = Math.hypot(x - this.downPos.x, y - this.downPos.y);
    if (moved < 16) return;
    const d = this.dragVec();
    if (!this.activePirate || this.activePirate.dead) return;
    if (d.power < 0.07) return;
    if (this.selectedWeapon) {
      const inv = this.inventory[this.currentTeam];
      if ((inv[this.selectedWeapon] || 0) <= 0) { this.selectedWeapon = null; return; }
      this.useWeapon(this.activePirate, this.selectedWeapon, d.dx, d.dy, d.power);
    } else {
      this.activePirate.fling(d.dx, d.dy, d.power);
      this.beginResolve();
    }
  },

  dragVec() {
    if (!this.aimOrigin || !this.activePirate) return { dx: 0, dy: -1, power: 0 };
    let dx = this.aimOrigin.x - this.mouse.wx, dy = this.aimOrigin.y - this.mouse.wy;
    const len = Math.hypot(dx, dy);
    const power = clamp(len / 250, 0, 1);
    if (len < 0.001) return { dx: 0, dy: -1, power: 0 };
    return { dx: dx / len, dy: dy / len, power };
  },

  useWeapon(p, id, dx, dy, power) {
    if (!Weapons.use(this, p, id, dx, dy, power)) return false;
    const inv = this.inventory[p.team];
    if (inv[id] !== Infinity) inv[id] = Math.max(0, (inv[id] || 0) - 1);
    this.beginResolve();
    return true;
  },

  executePlan(plan) {
    const p = plan.pirate;
    if (!p || p.dead) { this.endTurn(); return; }
    this.activePirate = p;
    if (plan.anchorX !== undefined) this.anchorTargetX = plan.anchorX;
    if (plan.voodoo) this.voodooTarget = plan.voodoo;
    if (plan.kind === 'place') {
      // 放置型：进入放置模式后连放完整个配额（木箱 ×3 / 炸药桶 ×2）
      this.selectedWeapon = plan.weapon;
      this.placing = null;
      this.selectWeapon(plan.weapon);
      if (this.placing) {
        const x = plan.x;
        const n = this.placing.left;
        for (let i = 0; i < n; i++) {
          // 多个就横向错开一点，免得摞在同一个点上
          this.placeAt(x + (i - (n - 1) / 2) * 74, G.waterY - 420);
          if (!this.placing) break;
        }
      }
      if (this.placing) { this.selectedWeapon = null; this.placing = null; this.beginResolve(); }
      return;
    }
    if (plan.kind === 'move') { p.fling(plan.dirx, plan.diry, plan.power); this.beginResolve(); }
    else if (!this.useWeapon(p, plan.weapon, plan.dirx, plan.diry, plan.power)) {
      p.fling(plan.dirx, plan.diry, plan.power); this.beginResolve();
    }
  },

  skipTurn() {
    if (this.phase !== 'aim' && this.phase !== 'turnstart') return;
    if (this.isAITeam(this.currentTeam)) return;
    if (this.activePirate) FX.float(this.activePirate.pos.x, this.activePirate.pos.y - 60, '跳过回合', '#fff', 22);
    this.beginResolve();
  },

  selectWeapon(id) {
    const inv = this.inventory[this.currentTeam];
    if ((inv[id] || 0) <= 0) { SFX.hit(); return; }
    const def = Weapons.byId(id);
    if (this.phase !== 'aim' || !this.activePirate) return;
    if (def.mode === 'instant') { this.selectedWeapon = id; this.useWeapon(this.activePirate, id, 0, -1, 1); return; }
    if (def.mode === 'summon') { this.selectedWeapon = id; this.useWeapon(this.activePirate, id, this.activePirate.facing, -0.4, 1); return; }
    // 放置型：进入放置模式，可连续点击 def.place 次
    if (def.mode === 'place') {
      if (this.selectedWeapon === id && this.placing) { this.cancelPlacing(); return; }
      // 一次使用 = 放完整个配额，所以进入放置模式时就扣弹药。
      // 若改成「第一次放置时才扣」，扣完弹药立刻变 0，后面几次会被
      // placeAt 的弹药检查拒掉，结果只能放得出 1 个。
      if (inv[id] !== Infinity) inv[id] = Math.max(0, (inv[id] || 0) - 1);
      this.selectedWeapon = id;
      this.placing = { id, left: def.place || 1, total: def.place || 1, used: 0, charged: true };
      this.aiming = false;
      SFX.select();
      return;
    }
    this.placing = null;
    this.selectedWeapon = (this.selectedWeapon === id) ? null : id;
    SFX.select();
    if (this.selectedWeapon === 'voodoo') this.voodooTarget = null;
  }
};
