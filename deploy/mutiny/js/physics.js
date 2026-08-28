'use strict';
/* =========================================================================
 * physics.js : Matter.js 封装
 *  - 稳定刚体（自带 sleeping，彻底解决斜坡缓慢滑移）
 *  - 地形 = 静态凸多边形；角色/投掷物 = 动态刚体
 *  - 爆炸冲击波统一入口
 * ========================================================================= */
const { Engine, World: MWorld, Bodies, Body: MBody, Composite, Events, Sleeping, Vector, Query, Vertices } = Matter;

const Phys = {
  engine: null,
  world: null,
  GRAV_Y: 1.45,          // Matter 重力（≈1450 px/s² @60fps）
  SCALE: 0.001,          // Matter 默认重力缩放

  init() {
    this.engine = Engine.create({
      enableSleeping: true,
      gravity: { x: 0, y: this.GRAV_Y, scale: this.SCALE }
    });
    this.world = this.engine.world;
    // 提高求解器迭代，减少穿透
    this.engine.positionIterations = 8;
    this.engine.velocityIterations = 6;
    this.engine.constraintIterations = 3;
    this._statics = [];
    this._grid = new Map();
    // Matter 只认 engine.gravity.scale，**不认 body.gravityScale**。
    // 不手动补偿的话，船锚的 1.5 倍重力、降落伞的 0.55 倍重力全是摆设。
    Events.on(this.engine, 'beforeUpdate', () => this.applyGravityScale());
    return this;
  },

  /** 手动补齐 body.gravityScale（Matter 原生不支持） */
  applyGravityScale() {
    const g = this.g();
    const bodies = Composite.allBodies(this.world);
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.isStatic || b.isSleeping) continue;
      const gs = b.gravityScale;
      if (gs === undefined || gs === 1) continue;
      this.addVel(b, 0, g * (gs - 1) / 60);
    }
  },

  _acc: 0,
  /** 固定步长推进（保证物理稳定，与帧率解耦） */
  step(dt) {
    const FIXED = 1000 / 60;
    this._acc += Math.min(dt * 1000, 100);
    let n = 0;
    while (this._acc >= FIXED && n < 4) {
      Engine.update(this.engine, FIXED);
      this._acc -= FIXED;
      n++;
    }
    if (n === 4) this._acc = 0;
  },

  add(b) { Composite.add(this.world, b); return b; },
  remove(b) { if (b) Composite.remove(this.world, b); },

  /** 重力加速度（px/s²）——弹道解算用 */
  g() { return this.GRAV_Y * this.SCALE * 1e6; },

  /* ------------------------- 构造体 ------------------------- */
  staticPoly(pts, opt = {}) {
    const verts = pts.map(p => ({ x: p.x, y: p.y }));
    const c = Vertices.centre(verts);
    const b = Bodies.fromVertices(c.x, c.y, [verts], {
      isStatic: true,
      friction: opt.friction !== undefined ? opt.friction : 0.85,
      frictionStatic: 0.9,
      restitution: opt.restitution !== undefined ? opt.restitution : 0.05,
      label: opt.label || 'terrain'
    }, true);
    b.gameData = opt.gameData || null;
    return b;
  },

  staticRect(cx, cy, w, h, opt = {}) {
    const b = Bodies.rectangle(cx, cy, w, h, {
      isStatic: true,
      friction: 0.9, frictionStatic: 1.2, restitution: 0.05,
      angle: opt.angle || 0,
      label: opt.label || 'terrain'
    });
    b.gameData = opt.gameData || null;
    return b;
  },

  circle(x, y, r, opt = {}) {
    const b = Bodies.circle(x, y, r, {
      friction: opt.friction !== undefined ? opt.friction : 0.5,
      frictionStatic: opt.frictionStatic !== undefined ? opt.frictionStatic : 0.8,
      frictionAir: opt.frictionAir !== undefined ? opt.frictionAir : 0.006,
      restitution: opt.restitution !== undefined ? opt.restitution : 0.12,
      density: opt.density !== undefined ? opt.density : 0.0016,
      label: opt.label || 'obj',
      sleepThreshold: opt.sleepThreshold || 40
    });
    b.gameData = opt.gameData || null;
    if (opt.velocity) MBody.setVelocity(b, opt.velocity);
    if (opt.angle) MBody.setAngle(b, opt.angle);
    return b;
  },

  rect(x, y, w, h, opt = {}) {
    const b = Bodies.rectangle(x, y, w, h, {
      friction: opt.friction !== undefined ? opt.friction : 0.6,
      frictionStatic: 0.9,
      frictionAir: opt.frictionAir !== undefined ? opt.frictionAir : 0.008,
      restitution: opt.restitution !== undefined ? opt.restitution : 0.05,
      density: opt.density !== undefined ? opt.density : 0.0014,
      chamfer: opt.chamfer !== undefined ? opt.chamfer : 3,
      label: opt.label || 'obj',
      sleepThreshold: 50
    });
    b.gameData = opt.gameData || null;
    if (opt.velocity) MBody.setVelocity(b, opt.velocity);
    return b;
  },

  /* ------------------------- 查询 ------------------------- */
  /** 某点是否在实体地形内 */
  solid(x, y) {
    // 静态体列表 + 网格索引双缓存：地形几乎不变，而 solid 被弹道预测以每帧上万次的
    // 频率调用，每次重建数组并遍历全部地形是最大的性能瓶颈。
    const cell = this._grid.get((Math.floor(x / GRID) << 12) ^ Math.floor(y / GRID));
    if (!cell) return false;
    for (let i = 0; i < cell.length; i++) {
      const b = cell[i];
      const bd = b.bounds;
      if (x < bd.min.x || x > bd.max.x || y < bd.min.y || y > bd.max.y) continue;
      if (Matter.Vertices.contains(b.vertices, { x, y })) return true;
    }
    return false;
  },

  /** 地形增删后调用，刷新静态体缓存与网格索引 */
  refreshStatics() {
    this._statics = Composite.allBodies(this.world).filter(b => b.isStatic);
    this._grid = new Map();
    for (const b of this._statics) {
      const x0 = Math.floor(b.bounds.min.x / GRID), x1 = Math.floor(b.bounds.max.x / GRID);
      const y0 = Math.floor(b.bounds.min.y / GRID), y1 = Math.floor(b.bounds.max.y / GRID);
      for (let gx = x0; gx <= x1; gx++) {
        for (let gy = y0; gy <= y1; gy++) {
          const k = (gx << 12) ^ gy;
          let arr = this._grid.get(k);
          if (!arr) { arr = []; this._grid.set(k, arr); }
          arr.push(b);
        }
      }
    }
    return this._statics.length;
  },

  /** 半径为 r 的圆是否与实体地形相交（弹道预测用：不能把弹体当质点，
   *  否则弹体会从 22px 厚的木板边缘「擦过去」，而实际是撞上了） */
  circleSolid(x, y, r) {
    if (this.solid(x, y)) return true;
    if (r <= 0) return false;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      if (this.solid(x + Math.cos(a) * r, y + Math.sin(a) * r)) return true;
    }
    return false;
  },

  /** 线段是否被地形挡住（AI 视线/船锚落点判定） */
  blocked(x0, y0, x1, y1, step = 18) {
    const d = dist(x0, y0, x1, y1);
    const n = Math.ceil(d / step);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.solid(lerp(x0, x1, t), lerp(y0, y1, t))) return true;
    }
    return false;
  },

  /** 把冲量/速度施加到刚体（px/s 直觉单位） */
  addVel(body, vx, vy) {
    // Matter 速度单位 = px / step(16.67ms) → px/s ÷ 60
    MBody.setVelocity(body, { x: body.velocity.x + vx / 60, y: body.velocity.y + vy / 60 });
    Sleeping.set(body, false);
  },
  setVel(body, vx, vy) {
    MBody.setVelocity(body, { x: vx / 60, y: vy / 60 });
    Sleeping.set(body, false);
  },
  getVel(body) {
    return { x: body.velocity.x * 60, y: body.velocity.y * 60 };
  },
  speed(body) { return Math.hypot(body.velocity.x, body.velocity.y) * 60; },

  /** 唤醒（防止空中悬停） */
  wake(b) { if (b && b.isSleeping) Sleeping.set(b, false); },

  /** 是否静止（含 sleeping 判定） */
  still(body, thresh = 26) {
    return body.isSleeping || (Math.abs(body.velocity.x) * 60 < thresh && Math.abs(body.velocity.y) * 60 < thresh);
  },

  /** 是否踩在东西上：脚下三点 × 多层深度采样（斜坡也稳定） */
  grounded(body, r) {
    if (body.isStatic) return true;
    const d = r || 14;
    const x = body.position.x, y = body.position.y;
    for (let i = -1; i <= 1; i++) {
      const px = x + i * d * 0.62;
      for (let dy = d - 4; dy <= d + 10; dy += 4) {
        if (this.solid(px, y + dy)) return true;
      }
    }
    return false;
  }
};
