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
  mapId: '', mapName: '',
  windScale: 1, windBoostTurns: 0,
  eventResolve: false, lastEventBlock: false, lastEventId: null,

  mode: 'sp',                       // sp | local
  pendingMode: 'sp',
  phase: 'menu',                    // menu | mapselect | turnstart | aim | resolve | gameover
  currentTeam: 0, turnNo: 1,
  activePirate: null, hoverPirate: null,
  selectedWeapon: null, weaponTip: null,
  aiming: false, aimOrigin: null,
  mouse: { x: 0, y: 0, wx: 0, wy: 0, down: false },
  fan: null,                   // 降落伞扇风：{ dir:+1/-1, shot }
  placing: null,               // 放置模式：{ id, left, total, used }
  downPos: { x: 0, y: 0 },      // mousedown 时的屏幕逻辑坐标（用于区分点击/拖拽）
  cam: { x: 0, y: 0, shake: 0, hold: 0, follow: null, manual: false, panning: false, radarPan: false, didPan: false, keys: { l: 0, r: 0, u: 0, d: 0 }, homeX: 0, homeY: 0, frameAll: true },
  time: 0, last: 0,
  banner: null, turnTimer: 0, resolveT: 0, settleHold: 0,
  wind: 0,
  aiPlan: null, aiTimer: 0, aiShowAim: false,
  winner: -1, pendingOver: 0, pendingWinner: -1,
  overReason: 'wipe',               // wipe = 打光对手 / timeout = 回合用尽按血量判
  paused: true,
  anchorTargetX: null, voodooTarget: null, gullTargetY: null,
  hoppedThisTurn: false,            // 本回合已经跳过一次（每回合最多一跳）
  hopPirate: null,                  // 跳完的那名海盗：落地后只能由他再攻击
  resolveKind: null,                // hop = 跳跃结算后回到瞄准；其余结算结束回合
  devMode: false,                   // 单人暂停口令：己方武器无限，仅本局
  pauseCheat: { buf: '', at: 0 },

  /* ============================== 初始化 ============================== */
  init() {
    this.canvas = document.getElementById('game');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.canvas.width = this.VW;
    this.canvas.height = this.VH;
    this.ctx.imageSmoothingEnabled = true;
    this.pixelScale = 1;
    this.cssW = 1600;
    this.cssH = 900;
    this.coarse = false;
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
      if (Render.onMapChange) Render.onMapChange();
    }
    this.pixelScale = w / this.VW;
    this.cssW = r.width;
    this.cssH = r.height;
    this.coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    this.ctx.imageSmoothingEnabled = true;
  },

  /** 窄屏或触屏：武器栏改两行、提示加大。逻辑坐标仍是 1600×900。 */
  compactHud() {
    const w = this.cssW || (this.canvas && this.canvas.getBoundingClientRect().width) || 1600;
    return w < 820 || (this.coarse && w < 1100);
  },

  /** 竖着塞进 16:9 画布只剩一条带子，栏再大也救不了。 */
  portraitHud() {
    const w = this.cssW || 1600, h = this.cssH || 900;
    return h > w * 1.08;
  },

  inMatch() {
    return this.phase !== 'menu' && this.phase !== 'mapselect' && this.phase !== 'gameover';
  },

  pauseGame() {
    if (!this.inMatch() || this.paused) return;
    this.paused = true;
    this.aiming = false;
    this.fan = null;
    this.clearPauseCheat();
    UI.showPause();
  },

  resumeGame() {
    if (!this.inMatch() || this.phase === 'menu') return;
    this.paused = false;
    this.clearPauseCheat();
    UI.hidePause();
  },

  clearPauseCheat() {
    this.pauseCheat.buf = '';
    this.pauseCheat.at = 0;
  },

  resetDevMode() {
    this.devMode = false;
    this.clearPauseCheat();
  },

  /** 暂停界面听口令。表里加一行就能接新作弊，不要在瞄准阶段再挂键盘。 */
  PAUSE_CHEATS: {
    anonchan() { G.grantDevLoadout(); }
  },

  notePauseCheat(e) {
    if (!this.inMatch() || this.mode !== 'sp') return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const now = performance.now();
    if (now - this.pauseCheat.at > 2000) this.pauseCheat.buf = '';
    this.pauseCheat.at = now;
    if (e.key === 'Backspace') {
      this.pauseCheat.buf = this.pauseCheat.buf.slice(0, -1);
      return;
    }
    if (e.key.length !== 1) return;
    const ch = e.key.toLowerCase();
    if (ch < 'a' || ch > 'z') return;
    this.pauseCheat.buf = (this.pauseCheat.buf + ch).slice(-32);
    const codes = Object.keys(this.PAUSE_CHEATS);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (this.pauseCheat.buf.endsWith(code)) {
        this.pauseCheat.buf = '';
        this.PAUSE_CHEATS[code]();
        return;
      }
    }
  },

  grantDevLoadout() {
    this.devMode = true;
    for (const p of this.piratesOf(0)) {
      if (!p.inventory) p.inventory = {};
      for (const d of Weapons.defs) p.inventory[d.id] = Infinity;
    }
    UI.syncPauseCopy();
    SFX.chest();
  },

  /* Esc：先消放置 / 武器，再暂停；暂停里再按一次是继续，回菜单要点按钮。 */
  onEscape() {
    if (this.phase === 'mapselect') { UI.showMenu(); return; }
    if (this.phase === 'menu' || this.phase === 'gameover') return;
    if (this.paused) { this.resumeGame(); return; }
    if (this.placing) { this.cancelPlacing(); return; }
    if (this.selectedWeapon || this.aiming) {
      this.selectedWeapon = null;
      this.aiming = false;
      return;
    }
    this.pauseGame();
  },

  /* ============================== 开局 ============================== */
  /** 建地形 + 放海盗。选图预览和正式开局共用，避免两套出生逻辑。 */
  loadWorld(id) {
    const map = Maps.use(id);
    this.mapId = map.id;
    this.mapName = map.name;
    this.worldW = map.worldW;
    this.worldH = map.worldH;
    this.waterY = map.waterY;
    this.windScale = 1;
    this.windBoostTurns = 0;
    this.eventResolve = false;
    this.lastEventBlock = false;
    this.lastEventId = null;
    this.selectedWeapon = null;
    this.voodooTarget = null;
    this.anchorTargetX = null;
    this.gullTargetY = null;
    this.aiming = false;
    this.fan = null;
    this.placing = null;
    this.hoppedThisTurn = false;
    this.hopPirate = null;
    this.resolveKind = null;
    this.banner = null;
    this.cam.shake = 0;
    this.cam.x = 0;
    this.cam.y = 0;
    this.cam.manual = false;
    this.cam.panning = false;
    this.cam.keys = { l: 0, r: 0, u: 0, d: 0 };
    if (Render.onMapChange) Render.onMapChange();
    Phys.init();
    this.terrainShapes = Terrain.build();
    Phys.refreshStatics();
    this.pirates = []; this.shots = []; this.props = [];
    this.fires = []; this.birds = []; this.waves = []; this.pending = [];
    FX.reset();
    const sp = Terrain.spawns();
    for (let t = 0; t < 2; t++) {
      for (let i = 0; i < sp[t].length; i++) {
        const p = new Pirate(sp[t][i].x, sp[t][i].y, t, i);
        p.inventory = Maps.ammoFor(t, i);
        this.pirates.push(p);
        Phys.add(p.body);
      }
    }
  },

  /** 选图界面：整张画布换成这座岛，海盗落在出生台上。 */
  showPreview(id) {
    SFX.init(); SFX.resume();
    this.loadWorld(id || Maps.selectedId);
    this.phase = 'mapselect';
    this.paused = false;
    this.time = 0;
  },

  newGame(mode) {
    SFX.init(); SFX.resume();
    this.mode = mode || this.pendingMode || 'sp';
    this.resetDevMode();
    this.loadWorld(Maps.selectedId);
    this.turnNo = 1; this.winner = -1; this.overReason = 'wipe';
    this.pendingOver = 0; this.pendingWinner = -1;
    this.time = 0;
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
    this.gullTargetY = null;
    this.aiming = false;
    this.fan = null;
    this.placing = null;
    this.hoppedThisTurn = false;
    this.hopPirate = null;
    this.resolveKind = null;
    const alive = this.piratesOf(team).filter(p => !p.dead);
    this.activePirate = alive.length ? alive[0] : null;
    this.banner = {
      text: TEAM[team].name + ' 回合',
      sub: this.isAITeam(team) ? '电脑正在计算弹道…' : '点选一名海盗：直接攻击则结束回合，先跳落地后还能再打一枪',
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
    if (this.windBoostTurns > 0) {
      this.windBoostTurns--;
      if (this.windBoostTurns <= 0) this.windScale = 1;
    }
    this.aiPlan = null; this.aiPlanPending = false; this.aiTimer = 0; this.aiShowAim = false;
    this.cam.hold = 0;
    this.cam.manual = false;
    this.cam.panning = false;
    this.cam.radarPan = false;
    this.refreshHome(team);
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
      this.gameOver(hp0 === hp1 ? -1 : (hp0 > hp1 ? 0 : 1), { reason: 'timeout', hp0: hp0, hp1: hp1 });
      return;
    }
    this.turnNo++;
    const next = 1 - this.currentTeam;
    this.startTurn(next);
    const ev = MapEvents.try(this);
    if (ev) {
      this.banner = { text: ev.title, sub: ev.sub, color: ev.color || C.gold, life: 2.2, max: 2.2 };
      if (ev.block) {
        this.eventResolve = true;
        this.phase = 'resolve';
        this.resolveT = 0;
        this.settleHold = 0;
        this.aiPlan = null;
        this.aiPlanPending = false;
        this.aiShowAim = false;
      }
    }
  },

  /** 结算结束：世界事件演完就回到本回合瞄准；跳跃落地后给同一名海盗补一枪；否则切下一家。 */
  finishResolve() {
    if (this.eventResolve) {
      this.eventResolve = false;
      this.phase = 'aim';
      this.refreshHome(this.currentTeam);
      this.cam.manual = false;
      this.cam.hold = 0;
      const alive = this.piratesOf(this.currentTeam).filter(p => !p.dead);
      this.banner = {
        text: TEAM[this.currentTeam].name + ' 回合',
        sub: this.isAITeam(this.currentTeam) ? '电脑正在计算弹道…' : '天气过了，该你出手',
        color: TEAM[this.currentTeam].band, life: 1.3, max: 1.3
      };
      if (this.isAITeam(this.currentTeam) && alive.length) {
        this.aiPlan = AI.plan(this, this.currentTeam);
        this.aiTimer = 1.2;
        this.aiShowAim = false;
      }
      return;
    }
    if (this.resolveKind === 'hop') {
      this.continueAfterHop();
      return;
    }
    this.endTurn();
  },

  /** 跳完落地：没死就回到瞄准，锁住这名海盗再打一枪；已死或分出胜负则结束回合。 */
  continueAfterHop() {
    this.resolveKind = null;
    const a0 = this.piratesOf(0).filter(p => !p.dead).length;
    const a1 = this.piratesOf(1).filter(p => !p.dead).length;
    if (a0 === 0 || a1 === 0) { this.endTurn(); return; }
    const p = this.hopPirate;
    if (!p || p.dead) { this.endTurn(); return; }
    this.hoppedThisTurn = true;
    this.activePirate = p;
    this.selectedWeapon = null;
    this.voodooTarget = null;
    this.gullTargetY = null;
    this.aiming = false;
    this.fan = null;
    this.placing = null;
    this.phase = 'aim';
    this.cam.follow = null;
    this.cam.manual = false;
    this.cam.hold = 0;
    this.cam.homeX = clamp(p.pos.x - this.VW / 2, 0, this.worldW - this.VW);
    this.cam.homeY = clamp(p.pos.y - this.VH / 2 + 40, 0, this.worldH - this.VH);
    this.banner = {
      text: '还可以打一枪',
      sub: this.isAITeam(this.currentTeam) ? '电脑正在瞄准…' : '只能用刚跳完的这名海盗攻击，用完武器后结束回合',
      color: TEAM[this.currentTeam].band, life: 1.6, max: 1.6
    };
    if (this.isAITeam(this.currentTeam)) {
      this.aiPlan = AI.plan(this, this.currentTeam, { pirate: p, noMove: true });
      this.aiPlanPending = false;
      this.aiShowAim = false;
      this.aiTimer = this.aiPlan ? 1.2 : 0;
      if (!this.aiPlan) this.endTurn();
    }
  },

  /** 本回合已跳过：不能再换人，也不能再跳。 */
  pirateLocked() {
    return !!(this.hoppedThisTurn && this.hopPirate && !this.hopPirate.dead);
  },

  gameOver(winner, info) {
    this.exitPlacing();               // 结算画面上不该还挂着放置模式的准星
    this.paused = false;
    this.phase = 'gameover';
    this.winner = winner;
    this.overReason = (info && info.reason) || 'wipe';
    this.aiming = false;
    if (winner === -1) SFX.lose(); else SFX.win();
    UI.showGameOver(winner, this.mode, info);
  },

  beginResolve(kind) {
    // 兜底：任何绕过 cancelPlacing 直接结算的路径（跳过回合 / 外部调用）都必须
    // 先退掉放置模式。placing 残留到下一回合的话，下回合第一次点地图会被当成
    // 「继续放置」，凭空多生成一个道具。exitPlacing 内部不会再调 beginResolve。
    this.exitPlacing();
    this.resolveKind = kind || 'action';
    this.phase = 'resolve';
    this.resolveT = 0; this.settleHold = 0;
    this.selectedWeapon = null; this.aiming = false; this.voodooTarget = null; this.fan = null;
    this.cam.manual = false;
    this.cam.follow = null;
    this.cam.hold = 0;
  },

  /** 发起本回合唯一一次跳跃。失败（已跳过 / 人没了）返回 false。 */
  startHop(p, dx, dy, power) {
    if (!p || p.dead || this.hoppedThisTurn) return false;
    this.activePirate = p;
    this.hopPirate = p;
    this.hoppedThisTurn = true;
    p.fling(dx, dy, power);
    this.beginResolve('hop');
    return true;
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
    // 海鸥：飞过期间都能点，必须等它飞出屏幕，否则回合会提前切走
    for (const b of this.birds) if (!b.dead) return false;
    for (const w of this.waves) if (!w.dead) return false;
    if (this.pending.length) return false;
    return true;
  },

  /* ============================== 更新 ============================== */
  update(dt) {
    if (this.paused && this.phase !== 'mapselect') return;          // 时间也停：否则继续后风力按新 time 重算，空中的伞会换风向
    if (this.phase === 'mapselect') {
      this.time += dt;
      this.wind = Math.sin(this.time * 0.11) * 0.9 + Math.sin(this.time * 0.37 + 1.2) * 0.35;
      for (const p of this.pirates) if (!p.dead && (!p.grounded || p.hopping)) Phys.wake(p.body);
      Phys.step(dt);
      for (const p of this.pirates) p.update(dt);
      return;
    }
    this.time += dt;
    this.wind = (Math.sin(this.time * 0.11) * 0.9 + Math.sin(this.time * 0.37 + 1.2) * 0.35) * (this.windScale || 1);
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
        if (this.settleHold > 0.45) this.finishResolve();
      } else this.settleHold = 0;
      if (this.resolveT > 13) {
        const rolling = this.shots.some(s => !s.dead && s.type === 'boulder' && s.speed > 36);
        if (!rolling || this.resolveT > 26) this.finishResolve();
      }
    }

    // AI 行动
    if (this.phase === 'aim' && this.isAITeam(this.currentTeam)) {
      if (this.aiPlan) {
        this.aiTimer -= dt;
        if (this.aiTimer < 0.9) this.aiShowAim = true;
        if (this.aiTimer <= 0) { const pl = this.aiPlan; this.aiPlan = null; this.aiShowAim = false; this.executePlan(pl); }
      } else {
        const pl = this.pirateLocked()
          ? AI.plan(this, this.currentTeam, { pirate: this.hopPirate, noMove: true })
          : AI.plan(this, this.currentTeam);
        /* plan 只在「某一方全灭」或「跳完后没有可打的武器」时返回 null。
         * 不加兜底的话 aiPlan 会一直是 null，下一帧再算一次 —— 每次约 64ms，
         * 等于把游戏卡死在 AI 回合。这里宁可结束回合，让上层流程去判胜负。 */
        if (pl) { this.aiPlan = pl; this.aiTimer = 1.5; }
        else this.endTurn();
      }
    }

    // 胜负延迟结算
    if (this.pendingOver > 0) {
      this.pendingOver -= dt;
      if (this.pendingOver <= 0 && this.phase !== 'gameover') this.gameOver(this.pendingWinner);
    }

    // 物理
    // 上一帧未着地的物体禁止休眠，否则会在半空静止卡住回合
    for (const p of this.pirates) if (!p.dead && (!p.grounded || p.hopping)) Phys.wake(p.body);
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
      if (!bd.dead && (this.isAITeam(bd.team) || bd.wild)) {
        const foes = (bd.wild ? this.pirates : this.piratesOf(1 - bd.team)).filter(p => !p.dead);
        const t = foes.reduce((best, f) => {
          const d = Math.abs(f.pos.x - bd.x);
          return (!best || d < best.d) ? { f, d } : best;
        }, null);
        // 命中提前量：炸弹下落需要时间，提前一点投
        if (t && Math.abs(t.f.pos.x - (bd.x + bd.vx * 0.62)) < 26) bd.dropBomb();
        else if (t && t.f.pos.x < bd.x - 30 && bd.t > 2.4) bd.dropBomb();
      }
      if (bd.dead) this.birds.splice(i, 1);
    }
    for (let i = this.waves.length - 1; i >= 0; i--) { this.waves[i].update(dt); if (this.waves[i].dead) this.waves.splice(i, 1); }

    FX.update(dt, this.waterY);
    // 相机移动后同步鼠标的世界坐标（否则瞄准点会随镜头漂移）
    this.mouse.wx = this.mouse.x + this.cam.x;
    this.mouse.wy = this.mouse.y + this.cam.y;
    this.camera(dt);
    this.hover();
  },

  /** 把镜头对准世界坐标（雷达点击 / Tab 切人）。instant 则当场到位。 */
  lookAt(wx, wy, instant) {
    const tx = clamp(wx - this.VW / 2, 0, this.worldW - this.VW);
    const ty = clamp(wy - this.VH / 2 + 40, 0, this.worldH - this.VH);
    this.cam.tx = tx; this.cam.ty = ty;
    this.markManual();
    // 瞄准阶段会锁手动镜头，不即时到位的话 lookAt 只写目标、camera() 却直接 return。
    if (instant || this.cam.manual) { this.cam.x = tx; this.cam.y = ty; }
  },

  /** 瞄准阶段手挪镜头后锁住，避免自动跟拍把人再甩出画面。结算阶段只暂扣几秒。 */
  markManual() {
    if (this.phase === 'aim' || this.phase === 'turnstart') {
      this.cam.manual = true;
      this.cam.hold = 0;
    } else {
      this.cam.hold = 2.8;
    }
  },

  camClamp() {
    this.cam.x = clamp(this.cam.x, 0, this.worldW - this.VW);
    this.cam.y = clamp(this.cam.y, 0, this.worldH - this.VH);
  },

  refreshHome(team) {
    const fr = this.framePirates(team != null ? team : this.currentTeam);
    this.cam.homeX = fr.tx;
    this.cam.homeY = fr.ty;
  },

  /** 开回合用的落点：框得下就看全员，框不下就看当前队。带滞回，避免卡在阈值上来回翻。 */
  framePirates(preferTeam) {
    const all = this.pirates.filter(p => !p.dead);
    if (!all.length) return { tx: this.worldW / 2 - this.VW / 2, ty: 220 };
    const box = (list) => {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.pos.x < x0) x0 = p.pos.x; if (p.pos.x > x1) x1 = p.pos.x;
        if (p.pos.y < y0) y0 = p.pos.y; if (p.pos.y > y1) y1 = p.pos.y;
      }
      return { x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    };
    const pad = 90;
    const fits = (b, slack) =>
      (b.x1 - b.x0 + pad * 2) < this.VW + slack && (b.y1 - b.y0 + pad * 2) < this.VH + slack;
    const allB = box(all);
    if (this.cam.frameAll) {
      if (!fits(allB, 80)) this.cam.frameAll = false;
    } else if (fits(allB, -140)) {
      this.cam.frameAll = true;
    }
    const mine = all.filter(p => p.team === preferTeam);
    const b = (this.cam.frameAll || !mine.length) ? allB : box(mine);
    return {
      tx: clamp(b.cx - this.VW / 2, 0, this.worldW - this.VW),
      ty: clamp(b.cy - this.VH / 2 + 40, 0, this.worldH - this.VH)
    };
  },

  /** 结算只粘一个目标。空投不抢。已经在跟的要跟到落地停稳，不能速度一掉就松。 */
  pickFollow() {
    const alive = (o) => o && !o.dead;
    const ignore = (s) => !s || s.type === 'chest' || s.type === 'crate' || s.type === 'barrel';
    const keepShot = (s) => {
      if (!alive(s) || ignore(s)) return false;
      if (s.type === 'banana' || s.chute) return true;
      if (s.speed > 18) return true;
      return !s.grounded();
    };
    const keepPirate = (p) => {
      if (!alive(p)) return false;
      if (p.speed > 18) return true;
      return !p.grounded && p.speed > 8;
    };
    const startShot = (s) => {
      if (!keepShot(s)) return false;
      if (s.type === 'banana' || s.chute) return true;
      return s.speed > 170;
    };
    const cur = this.cam.follow;
    if (cur && cur.kind === 'shot' && keepShot(cur.ref)) return cur;
    if (cur && cur.kind === 'pirate' && keepPirate(cur.ref)) return cur;
    if (cur && cur.kind === 'bird' && alive(cur.ref)) return cur;
    if (cur && cur.kind === 'wave' && this.waves.length) return cur;

    let best = null, bs = 170;
    for (const s of this.shots) {
      if (!startShot(s)) continue;
      if (s.speed > bs) { bs = s.speed; best = { kind: 'shot', ref: s }; }
    }
    if (best) return best;
    for (const p of this.pirates) {
      if (!keepPirate(p) || p.speed < 140) continue;
      if (!best || p.speed > bs) { bs = p.speed; best = { kind: 'pirate', ref: p }; }
    }
    if (best) return best;
    for (const b of this.birds) {
      if (alive(b)) return { kind: 'bird', ref: b };
    }
    if (this.waves.length) return { kind: 'wave', ref: this.waves[0] };
    return null;
  },

  followPoint(f) {
    if (!f) return null;
    if (f.kind === 'shot' || f.kind === 'pirate') {
      return { x: f.ref.pos.x - this.VW / 2, y: f.ref.pos.y - this.VH / 2 + 50 };
    }
    if (f.kind === 'bird') return { x: f.ref.x - this.VW / 2, y: f.ref.y - this.VH / 2 + 130 };
    if (f.kind === 'wave') {
      return { x: this.worldW / 2 - this.VW / 2, y: this.waterY - this.VH / 2 + 150 };
    }
    return null;
  },

  decayShake(dt) {
    if (this.cam.shake > 0) this.cam.shake = Math.max(0, this.cam.shake - dt * 46);
  },

  /** 死区 + 每帧位移上限。跟拍时死区要几乎为 0，不然人还在滑镜头已经不动了。 */
  applyCam(tx, ty, rate, dt, maxStep, dead) {
    tx = clamp(tx, 0, this.worldW - this.VW);
    ty = clamp(ty, 0, this.worldH - this.VH);
    const jump = Math.hypot(tx - this.cam.x, ty - this.cam.y);
    if (jump < (dead != null ? dead : 12)) return;
    let nx = smooth(this.cam.x, tx, rate, dt);
    let ny = smooth(this.cam.y, ty, rate, dt);
    const dx = nx - this.cam.x, dy = ny - this.cam.y;
    const d = Math.hypot(dx, dy);
    if (maxStep > 0 && d > maxStep) {
      nx = this.cam.x + dx / d * maxStep;
      ny = this.cam.y + dy / d * maxStep;
    }
    this.cam.x = nx;
    this.cam.y = ny;
  },

  camera(dt) {
    const k = this.cam.keys;
    const kx = (k.r ? 1 : 0) - (k.l ? 1 : 0);
    const ky = (k.d ? 1 : 0) - (k.u ? 1 : 0);
    if (kx || ky) {
      this.cam.x += kx * 780 * dt;
      this.cam.y += ky * 780 * dt;
      this.camClamp();
      this.markManual();
      this.decayShake(dt);
      return;
    }
    if (this.cam.panning || this.cam.radarPan) {
      this.decayShake(dt);
      return;
    }
    if (this.cam.manual && (this.phase === 'aim' || this.phase === 'turnstart')) {
      this.decayShake(dt);
      return;
    }
    if (this.cam.hold > 0) this.cam.hold -= dt;

    const step = 22 * (dt / 0.016);
    if (this.cam.hold > 0 && this.cam.tx !== undefined) {
      this.applyCam(this.cam.tx, this.cam.ty, 0.004, dt, step);
    } else if (this.phase === 'turnstart') {
      const f = this.pickFollow();
      this.cam.follow = f;
      const pt = this.followPoint(f);
      if (pt) this.applyCam(pt.x, pt.y, 0.008, dt, 32 * (dt / 0.016), 1);
      else this.applyCam(this.cam.homeX, this.cam.homeY, 0.0008, dt, 40 * (dt / 0.016));
    } else if (this.phase === 'aim') {
      // 瞄准时停在开回合算好的 home，不再每帧追包围盒 —— 人微滑、全员/本队翻转都会抽。
      this.applyCam(this.cam.homeX, this.cam.homeY, 0.02, dt, step);
    } else if (this.phase === 'resolve') {
      const f = this.pickFollow();
      this.cam.follow = f;
      const pt = this.followPoint(f);
      if (pt) this.applyCam(pt.x, pt.y, 0.008, dt, 32 * (dt / 0.016), 1);
      // 没东西可跟就停住，不要再拉回全景框。
    }
    this.decayShake(dt);
  },

  hover() {
    this.hoverPirate = null;
    if (this.phase !== 'aim') return;
    let best = null, bd = 34;
    for (const p of this.pirates) {
      if (p.dead || p.team !== this.currentTeam) continue;
      if (this.pirateLocked() && p !== this.hopPirate) continue;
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
      // 只在真的悬停到敌人时才更新 —— 选中即锁定。
      // 原来这里每帧无条件赋值，而发射要按住海盗反向拖拽、鼠标必然离开敌人，
      // 于是松手瞬间目标已被清成 null：玩家永远选不到人，
      // 只能靠 applyVoodoo 的「离落点最近」兜底，界面上那个诅咒圆环一拖就消失。
      if (vb) this.voodooTarget = vb;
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
      if (s.type === 'anchor' && s.smashed) continue;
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
      const reach = radius + (pr.r || 30);
      const d = dist(pr.pos.x, pr.pos.y, x, y);
      if (d >= reach) continue;
      // 炸药桶被爆炸波及就立刻连锁引爆。若只按血量扣，普通炸弹打不掉它 26 点血，
      // 连锁效果等于不存在。
      if (pr.type === 'barrel') pr.destroy();
      else pr.damage(dmg * clamp(1 - d / reach, 0.22, 1) * 1.35);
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
    const x = s.pos.x, y = s.pos.y;
    const ang = s.body ? s.body.angle : 0;
    const r = s.r;
    if (s.body) Phys.remove(s.body);
    let prop;
    if (s.type === 'boulder') {
      prop = new Prop('boulder', x, y, 0, 0, { r: r || 38, angle: ang });
    } else if (s.type === 'anchor') {
      prop = new Prop('anchor', x, y + 2, 0, 0, { r: r || 36, angle: 0 });
    } else {
      prop = new Prop(s.type, x, y, s.propW || 38, s.propH || 38);
    }
    this.props.push(prop);
    Phys.indexStatic(prop.body);    // 补丁进网格，别整表重建（空投落地会卡一帧）
    FX.dust(prop.pos.x, prop.pos.y, 8);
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
      const gy = (x) => {
      const y0 = Math.max(60, G.waterY - 560);
      for (let y = y0; y < G.waterY; y++) if (Phys.solid(x, y)) return y;
      return -1;
    };
      const a = gy(cx - 34), b = gy(cx), c = gy(cx + 34);
      if (a < 0 || b < 0 || c < 0) return -1;         // 有一侧是水
      return Math.max(Math.abs(a - b), Math.abs(b - c));
    };
    const pad = (Maps.current && Maps.current.chestPad) || 420;
    let x = rand(pad, this.worldW - pad), bestScore = -1;
    for (let i = 0; i < 20; i++) {
      const cx = rand(pad, this.worldW - pad);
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
  },

  chestCount() {
    // 上限要把「空中的」宝箱也算进来：spawnChest 生成的是 Shot，落地才转 prop。
    return this.props.filter(p => p.type === 'chest' && !p.dead).length
         + this.shots.filter(s => !s.dead && s.type === 'chest').length;
  },

  /** 每回合结束后掷一次：命中且场上未满才生成。不按现实时间刷。 */
  tryDropChest() {
    if (this.phase === 'gameover') return false;
    const ev = Maps.current && Maps.current.events;
    const max = (ev && ev.chestMax != null) ? ev.chestMax : CHEST_MAX;
    const p = (ev && ev.chestChance != null) ? ev.chestChance : CHEST_CHANCE;
    if (this.chestCount() >= max) return false;
    if (!chance(p)) return false;
    this.spawnChest();
    return true;
  },

  /** 当前海盗的背包。没有选中人时给空对象，避免武器栏 / 热键读到 undefined。 */
  invOf(p) {
    return (p && p.inventory) || {};
  },

  openChest(prop, pirate) {
    prop.opened = true;
    prop.dead = true;
    Phys.unindexStatic(prop.body);
    Phys.remove(prop.body);
    SFX.chest();
    FX.sparkle(prop.pos.x, prop.pos.y, C.gold);
    const sup = Weapons.randomSupply();
    const inv = this.invOf(pirate);
    inv[sup.id] = (inv[sup.id] || 0) + sup.n;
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
      if (this.cam.panning && this.cam.panFrom) {
        this.cam.x -= (c.x - this.cam.panFrom.x);
        this.cam.y -= (c.y - this.cam.panFrom.y);
        this.camClamp();
        if (Math.hypot(c.x - this.downPos.x, c.y - this.downPos.y) > 5) this.cam.didPan = true;
        this.cam.panFrom = { x: c.x, y: c.y };
        this.markManual();
      } else if (this.cam.radarPan) {
        const rh = Render.radarHit(c.x, c.y);
        if (rh) this.lookAt(rh.wx, rh.wy, true);
      } else if (this.aiming && Math.random() < 0.22) SFX.charge(this.dragVec().power);
      const slot = Render.slotAt(c.x, c.y);
      this.weaponTip = slot >= 0 ? Weapons.defs[slot] : null;
      cv.style.cursor = this.cam.panning ? 'grabbing' : (Render.radarHit(c.x, c.y) ? 'pointer' : '');
    });
    cv.addEventListener('mousedown', (e) => {
      SFX.init(); SFX.resume();
      if (this.paused || this.phase === 'mapselect') return;
      const c = toCv(e);
      this.mouse.x = c.x; this.mouse.y = c.y;
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      this.downPos = { x: c.x, y: c.y };
      // 右键 / 中键拖地图。右键单击（没拖）仍走 contextmenu 取消武器，不会先 placeAt。
      if (e.button === 1 || e.button === 2) {
        this.cam.panning = true;
        this.cam.didPan = false;
        this.cam.panFrom = { x: c.x, y: c.y };
        e.preventDefault();
        return;
      }
      if (e.button !== 0) return;
      this.mouse.down = true;
      this.onDown(c.x, c.y, e.button);
      e.preventDefault();
    });
    window.addEventListener('mouseup', (e) => {
      if (this.cam.panning || this.cam.radarPan) {
        this.cam.panning = false;
        this.cam.radarPan = false;
        this.cam.panFrom = null;
        if (this.cam.didPan) this.markManual();
      }
      if (!this.mouse.down) return;
      this.mouse.down = false;
      const c = toCv(e);
      this.mouse.wx = c.x + this.cam.x; this.mouse.wy = c.y + this.cam.y;
      this.onUp(c.x, c.y);
    });
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.cam.didPan) { this.cam.didPan = false; return; }
      if (this.placing) { this.cancelPlacing(); return; }
      if (this.selectedWeapon) { this.selectedWeapon = null; SFX.click(); }
    });
    cv.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

    /* ---- 触屏：把 touch 事件映射到同一套 onDown / onUp ----
     * 原本只监听鼠标，手机上能进游戏却完全点不动。 */
    const touchPos = (t) => ({ clientX: t.clientX, clientY: t.clientY });
    cv.addEventListener('touchstart', (e) => {
      SFX.init(); SFX.resume();
      if (this.paused || this.phase === 'mapselect') return;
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
      if (this.cam.radarPan) {
        const rh = Render.radarHit(c.x, c.y);
        if (rh) this.lookAt(rh.wx, rh.wy, true);
      }
      const slot = Render.slotAt(c.x, c.y);
      this.weaponTip = slot >= 0 ? Weapons.defs[slot] : null;
      e.preventDefault();          // 防止页面滚动 / 双指缩放
    }, { passive: false });

    const endTouch = (e) => {
      if (this.cam.radarPan) {
        this.cam.radarPan = false;
        this.markManual();
      }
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
      const k = e.key.toLowerCase();
      if (k === 'escape') { this.onEscape(); e.preventDefault(); return; }
      if (this.phase === 'mapselect') {
        if (k === 'arrowleft') { UI.cycleMap(-1); e.preventDefault(); return; }
        if (k === 'arrowright') { UI.cycleMap(1); e.preventDefault(); return; }
        if (k === 'enter' || k === ' ') { UI.confirmMap(); e.preventDefault(); return; }
        return;
      }
      if (this.paused) {
        if (this.inMatch()) this.notePauseCheat(e);
        return;
      }
      if (k === 'arrowleft' || k === 'arrowright' || k === 'arrowup' || k === 'arrowdown') {
        if (k === 'arrowleft') this.cam.keys.l = 1;
        if (k === 'arrowright') this.cam.keys.r = 1;
        if (k === 'arrowup') this.cam.keys.u = 1;
        if (k === 'arrowdown') this.cam.keys.d = 1;
        e.preventDefault();
        return;
      }
      if (k === 'tab') { this.cyclePirate(); e.preventDefault(); return; }
      const keys = '1234567890qwe';
      const idx = keys.indexOf(k);
      if (idx >= 0 && idx < Weapons.defs.length) { this.selectWeapon(Weapons.defs[idx].id); e.preventDefault(); return; }
      if (k === ' ') { this.skipTurn(); e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft') this.cam.keys.l = 0;
      if (k === 'arrowright') this.cam.keys.r = 0;
      if (k === 'arrowup') this.cam.keys.u = 0;
      if (k === 'arrowdown') this.cam.keys.d = 0;
    });
    window.addEventListener('blur', () => {
      this.cam.keys = { l: 0, r: 0, u: 0, d: 0 };
    });
  },

  cyclePirate() {
    const team = this.mode === 'sp' ? 0 : this.currentTeam;
    if (this.phase === 'aim' && team === this.currentTeam && this.pirateLocked()) {
      this.lookAt(this.hopPirate.pos.x, this.hopPirate.pos.y, false);
      return;
    }
    const alive = this.piratesOf(team).filter(p => !p.dead);
    if (!alive.length) return;
    const inView = (p) =>
      p.pos.x >= this.cam.x + 50 && p.pos.x <= this.cam.x + this.VW - 50 &&
      p.pos.y >= this.cam.y + 50 && p.pos.y <= this.cam.y + this.VH - 50;
    const cur = (this.activePirate && !this.activePirate.dead && this.activePirate.team === team)
      ? this.activePirate : alive[0];
    // 当前选中的人在画面外时，先对准他，再往后切。
    if (cur && !inView(cur)) {
      if (this.phase === 'aim' && !this.isAITeam(this.currentTeam) && team === this.currentTeam) {
        this.setActivePirate(cur);
      }
      this.lookAt(cur.pos.x, cur.pos.y, false);
      return;
    }
    let i = alive.indexOf(cur);
    i = (i + 1 + alive.length) % alive.length;
    if (this.phase === 'aim' && !this.isAITeam(this.currentTeam) && team === this.currentTeam) {
      if (this.setActivePirate(alive[i])) SFX.select();
    }
    this.lookAt(alive[i].pos.x, alive[i].pos.y, false);
  },

  /** 换人时带上他的背包。放置放到一半换人 = 这回合已经用掉。 */
  setActivePirate(p) {
    if (!p || p.dead || p.team !== this.currentTeam) return false;
    if (this.activePirate === p) return true;
    if (this.pirateLocked() && p !== this.hopPirate) return false;
    if (this.placing) {
      if (this.exitPlacing()) { this.beginResolve('attack'); return false; }
    }
    this.activePirate = p;
    if (this.selectedWeapon && (this.invOf(p)[this.selectedWeapon] || 0) <= 0) {
      this.selectedWeapon = null;
      this.voodooTarget = null;
    }
    return true;
  },

  onDown(x, y, button) {
    const rh = Render.radarHit(x, y);
    if (rh) {
      this.cam.radarPan = true;
      this.lookAt(rh.wx, rh.wy, true);
      if (this.phase === 'aim' && !this.isAITeam(this.currentTeam)) {
        let best = null, bd = 120;
        for (const p of this.pirates) {
          if (p.dead || p.team !== this.currentTeam) continue;
          const d = dist(rh.wx, rh.wy, p.pos.x, p.pos.y);
          if (d < bd) { bd = d; best = p; }
        }
        if (best && this.setActivePirate(best)) SFX.select();
        else if (best && this.pirateLocked() && best !== this.hopPirate) SFX.hit();
      }
      return;
    }
    // 香蕉手雷手动引爆
    const ban = this.shots.find(s => s.type === 'banana' && !s.dead);
    if (ban && this.phase !== 'aim') { ban.detonate(); SFX.click(); return; }
    // 海鸥投弹
    if (this.birds.length && this.phase !== 'aim') {
      const bird = this.birds.find(b => !b.dead && !b.wild);
      if (bird && bird.queueBomb()) return;
    }
    // 降落伞扇风：按住炸弹的某一侧，风从该侧吹来把炸弹推向反方向。
    // 点哪一侧 = 在哪一侧扇风，所以推力方向与点击侧相反。
    const chute = this.shots.find(s => s.type === 'parachute' && !s.dead && s.chute);
    if (chute && this.phase !== 'aim' && !this.isAITeam(chute.team)) {
      this.fan = { dir: this.mouse.wx < chute.pos.x ? 1 : -1, shot: chute };
      return;
    }
    if (this.phase !== 'aim') return;

    /* AI 回合一律不接受点击。这道闸必须在武器栏判定之前 —— 否则单人模式下玩家
     * 能在 AI 的回合里点武器栏：放置型武器一进放置模式就扣弹药，扣的是
     * 当前选中海盗的背包（AI 那一侧）；instant 类更直接，会替 AI 把武器放出去。 */
    if (this.isAITeam(this.currentTeam)) return;

    const slot = Render.slotAt(x, y);
    if (slot >= 0) { this.selectWeapon(Weapons.defs[slot].id); return; }

    if (this.selectedWeapon) {
      const def = Weapons.byId(this.selectedWeapon);
      // 放置型：点地图任意处直接在该处上方生成一个，随重力落下
      if (def.mode === 'place') { this.placeAt(this.mouse.wx, this.mouse.wy); return; }
      if (def.mode === 'point') {
        this.anchorTargetX = clamp(this.mouse.wx, 40, this.worldW - 40);
        if (this.activePirate && (this.invOf(this.activePirate)[this.selectedWeapon] || 0) > 0) {
          this.useWeapon(this.activePirate, this.selectedWeapon, 0, -1, 1);
        }
        return;
      }
      if (def.mode === 'summon') {
        this.gullTargetY = clamp(this.mouse.wy, 36, this.waterY - 52);
        if (this.activePirate && (this.invOf(this.activePirate)[this.selectedWeapon] || 0) > 0) {
          const dirx = this.mouse.wx >= this.activePirate.pos.x ? 1 : -1;
          this.useWeapon(this.activePirate, this.selectedWeapon, dirx, 0, 1);
        }
        return;
      }
      if (def.mode === 'instant') return;
    }

    let clicked = null, bd = 40;
    for (const p of this.pirates) {
      if (p.dead || p.team !== this.currentTeam) continue;
      const d = dist(this.mouse.wx, this.mouse.wy, p.pos.x, p.pos.y);
      if (d < bd) { bd = d; clicked = p; }
    }
    if (clicked) {
      if (this.setActivePirate(clicked)) SFX.select();
      else if (this.pirateLocked() && clicked !== this.hopPirate) {
        SFX.hit();
        FX.float(clicked.pos.x, clicked.pos.y - 60, '只能用刚跳完的海盗攻击', '#fff6d0', 20);
        return;
      }
    }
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
    // 配额放完 → 结算。走 beginResolve 而不是手工置 null，
    // 由 exitPlacing 统一判定（此时 used>0，弹药不退，符合预期）。
    if (pl.left <= 0) this.beginResolve('attack');
  },

  /** 退出放置模式（不碰回合流程，纯状态清理 + 退弹药）。
   *  进入放置模式时就扣过一发弹药，所以「一个都没放」必须退回去 ——
   *  木箱 / 炸药桶各只有 1 发，玩家选错了换个武器不该永久损失道具。
   *  @return true  = 已经放出去过东西，回合已经用掉了，调用方必须 beginResolve
   *          false = 一件都没放（或本来就不在放置模式），可以继续做别的事 */
  exitPlacing() {
    const pl = this.placing;
    if (!pl) return false;
    this.placing = null;
    this.selectedWeapon = null;
    if (pl.used > 0) return true;                 // 已放置 → 本次使用成立，不退弹药
    if (pl.charged) {
      const inv = this.invOf(pl.pirate);
      if (inv[pl.id] !== Infinity) inv[pl.id] = (inv[pl.id] || 0) + 1;
    }
    return false;
  },

  /** 取消放置（右键 / Esc / 再点一次同武器）：已放置则结束回合，否则退回弹药 */
  cancelPlacing() {
    if (!this.placing) return;
    if (this.exitPlacing()) this.beginResolve('attack');
    else SFX.click();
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
      const inv = this.invOf(this.activePirate);
      if ((inv[this.selectedWeapon] || 0) <= 0) { this.selectedWeapon = null; return; }
      this.useWeapon(this.activePirate, this.selectedWeapon, d.dx, d.dy, d.power);
    } else if (this.hoppedThisTurn) {
      SFX.hit();
      FX.float(this.activePirate.pos.x, this.activePirate.pos.y - 60, '这回合已经跳过了，选武器攻击', '#fff6d0', 20);
    } else {
      this.startHop(this.activePirate, d.dx, d.dy, d.power);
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
    // 弹药检查在这里做最后一道兜底。正常链路（onUp / selectWeapon / AI 决策）
    // 各自都查过了，但 useWeapon 是唯一的发射出口，少了这一句，
    // 任何新增调用点都能在弹药为 0 时凭空变出一发（实测 12 种武器全部可白嫖）。
    const inv0 = this.invOf(p);
    if (inv0[id] !== Infinity && (inv0[id] || 0) <= 0) return false;
    if (!Weapons.use(this, p, id, dx, dy, power)) return false;
    const inv = inv0;
    if (inv[id] !== Infinity) inv[id] = Math.max(0, (inv[id] || 0) - 1);
    this.beginResolve('attack');
    return true;
  },

  executePlan(plan) {
    const p = plan.pirate;
    if (!p || p.dead) { this.endTurn(); return; }
    if (this.pirateLocked() && p !== this.hopPirate) { this.endTurn(); return; }
    this.activePirate = p;
    if (plan.anchorX !== undefined) this.anchorTargetX = plan.anchorX;
    if (plan.voodoo) this.voodooTarget = plan.voodoo;
    if (plan.gullY !== undefined) this.gullTargetY = plan.gullY;
    if (plan.kind === 'place') {
      // 放置型：进入放置模式后连放完整个配额（木箱 ×3 / 炸药桶 ×2）
      this.selectedWeapon = plan.weapon;
      this.exitPlacing();                  // 用 exitPlacing 而不是直接置 null，避免吞掉上一件的弹药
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
      if (this.placing) this.cancelPlacing();   // 配额没放完（不该发生），走正常收尾
      return;
    }
    if (plan.kind === 'move') {
      if (!this.startHop(p, plan.dirx, plan.diry, plan.power)) this.endTurn();
    } else if (!this.useWeapon(p, plan.weapon, plan.dirx, plan.diry, plan.power)) {
      if (!this.startHop(p, plan.dirx, plan.diry, plan.power)) this.endTurn();
    }
  },

  skipTurn() {
    if (this.phase !== 'aim' && this.phase !== 'turnstart') return;
    if (this.isAITeam(this.currentTeam)) return;
    if (this.activePirate) FX.float(this.activePirate.pos.x, this.activePirate.pos.y - 60, '跳过回合', '#fff', 22);
    this.beginResolve('skip');
  },

  selectWeapon(id) {
    if (this.phase !== 'aim' || !this.activePirate) return;

    // 放置模式下点武器，必须先处理「退出 / 切换」，再查弹药。
    // 顺序不能反：进入放置模式时弹药已经扣成 0 了，若先查弹药，
    // 「再点一次木箱取消」会被 (inv <= 0) 拦下变成一声错误提示音，
    // 玩家只能靠右键或 Esc 才能退出放置模式。
    // 另外切换时必须走 exitPlacing 退弹药 —— 以前这里是直接 this.placing = null
    // （普通武器分支）或直接覆盖 placing（换另一个放置型），扣的那一发就凭空
    // 消失了。木箱/炸药桶各只有 1 发，「选错了换个武器」= 永久损失一件道具。
    if (this.placing) {
      const same = this.selectedWeapon === id;
      // 放了一半改主意也算用掉了这次使用，回合照常结束（否则一回合能又放木箱又开炮）
      if (this.exitPlacing()) { this.beginResolve('attack'); return; }
      if (same) { SFX.click(); return; }        // 再点一次同一个武器 = 单纯取消
    }

    const inv = this.invOf(this.activePirate);
    if ((inv[id] || 0) <= 0) { SFX.hit(); return; }
    const def = Weapons.byId(id);
    if (def.mode === 'instant') { this.selectedWeapon = id; this.useWeapon(this.activePirate, id, 0, -1, 1); return; }
    if (def.mode === 'summon') {
      this.selectedWeapon = (this.selectedWeapon === id) ? null : id;
      this.gullTargetY = null;
      SFX.select();
      return;
    }
    // 放置型：进入放置模式，可连续点击 def.place 次
    if (def.mode === 'place') {
      // 一次使用 = 放完整个配额，所以进入放置模式时就扣弹药。
      // 若改成「第一次放置时才扣」，扣完弹药立刻变 0，后面几次会被
      // placeAt 的弹药检查拒掉，结果只能放得出 1 个。
      if (inv[id] !== Infinity) inv[id] = Math.max(0, (inv[id] || 0) - 1);
      this.selectedWeapon = id;
      this.placing = { id, left: def.place || 1, total: def.place || 1, used: 0, charged: true, pirate: this.activePirate };
      this.aiming = false;
      SFX.select();
      return;
    }
    this.selectedWeapon = (this.selectedWeapon === id) ? null : id;
    SFX.select();
    if (this.selectedWeapon === 'voodoo') this.voodooTarget = null;
  }
};
