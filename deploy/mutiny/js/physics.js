'use strict';
/* =========================================================================
 * physics.js : Matter.js 封装
 *  - 稳定刚体（自带 sleeping，彻底解决斜坡缓慢滑移）
 *  - 地形 = 静态凸多边形；角色/投掷物 = 动态刚体
 *  - 爆炸冲击波统一入口
 * ========================================================================= */
const { Engine, World: MWorld, Bodies, Body: MBody, Composite, Events, Sleeping, Vector, Query, Vertices } = Matter;

/* Vertices.contains 需要一个 point 对象。solid() 每帧被调用上万次，
 * 每次 new 一个 {x,y} 就是上万次分配 —— 复用同一个可变对象即可。 */
const _pt = { x: 0, y: 0 };

/* circleSolid / circleContact 每次要沿 8 个方向取单位向量，角度恒为 i*π/4，
 * 是常数 —— 预计算一次就够。一次 AI 决策要跑约 400 万步弹道，每步 16 次
 * sin/cos 是纯浪费。用与原来完全相同的表达式生成，保证逐位一致。 */
const DIR8 = [];
for (let _i = 0; _i < 8; _i++) DIR8.push(Math.cos(_i * Math.PI / 4), Math.sin(_i * Math.PI / 4));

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
    /* 静态体的网格索引。原来用 Map<key, body[]>，每次 solid() 都要做一次哈希；
     * 改成扁平数组后按 (gy-gy0)*gw + (gx-gx0) 直接寻址，省掉哈希与装箱。
     * 世界 2200×1100 / GRID 100 → 最多约 22×11 格，内存可以忽略。 */
    this._cells = null;
    this._gw = 0; this._gh = 0;
    this._gx0 = 0; this._gx1 = -1;
    this._gy0 = 0; this._gy1 = -1;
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
      /* 这里不能走 addVel —— addVel 内部会 Sleeping.set(b,false)，而那会把
       * sleepCounter 清零。每帧清零一次，带 gravityScale 的物体（降落伞 0.78、
       * 船锚 1.5）就永远攒不满 sleepCounter，再也睡不着 —— 与上面两行
       * 「isSleeping 就跳过」的意图正好相反。直接改速度即可。 */
      MBody.setVelocity(b, { x: b.velocity.x, y: b.velocity.y + g * (gs - 1) / 3600 });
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

  staticCircle(x, y, r, opt = {}) {
    const b = Bodies.circle(x, y, r, {
      isStatic: true,
      friction: opt.friction !== undefined ? opt.friction : 0.85,
      frictionStatic: 0.9,
      restitution: opt.restitution !== undefined ? opt.restitution : 0.05,
      angle: opt.angle || 0,
      label: opt.label || 'prop'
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
    if (opt.inertiaScale && opt.inertiaScale !== 1) {
      MBody.setInertia(b, b.inertia * opt.inertiaScale);
    }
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
    // 实测一次 AI 决策要查询约 409 万次，所以这个函数里每一行都得数着花。
    const cells = this._cells;
    if (!cells) return false;
    /* 越界判断绝不能省 —— V8 读数组「负下标」要走慢路径，实测 33ns，而合法下标
     * 只要 0.98ns，差 34 倍；弹道在地形上方和界外的采样点全是负下标。
     * 试过用 (gx>>>0)>=gw 的无符号写法少两次比较，实测反而慢 5ms/次决策 ——
     * >>> 要先把 double 转 uint32，比两次浮点比较贵。老老实实比。 */
    const gx = Math.floor(x / GRID), gy = Math.floor(y / GRID);
    if (gx < this._gx0 || gx > this._gx1 || gy < this._gy0 || gy > this._gy1) return false;
    const cell = cells[(gy - this._gy0) * this._gw + (gx - this._gx0)];
    if (!cell) return false;
    _pt.x = x; _pt.y = y;
    for (let i = 0; i < cell.length; i++) {
      const b = cell[i];
      const bd = b.bounds;
      if (x < bd.min.x || x > bd.max.x || y < bd.min.y || y > bd.max.y) continue;
      if (Vertices.contains(b.vertices, _pt)) return true;
    }
    return false;
  },

  /** 地形增删后调用，刷新静态体缓存与网格索引 */
  refreshStatics() {
    this._statics = Composite.allBodies(this.world).filter(b => b.isStatic);
    const n = this._statics.length;
    if (n === 0) {
      this._cells = null; this._gw = 0; this._gh = 0;
      this._gx0 = 0; this._gx1 = -1; this._gy0 = 0; this._gy1 = -1;
      return 0;
    }
    // 第一遍：求所有静态体的网格包围盒，一次性分配扁平数组
    let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const bd = this._statics[i].bounds;
      const a = Math.floor(bd.min.x / GRID), c = Math.floor(bd.max.x / GRID);
      const d = Math.floor(bd.min.y / GRID), e = Math.floor(bd.max.y / GRID);
      if (a < gx0) gx0 = a;
      if (c > gx1) gx1 = c;
      if (d < gy0) gy0 = d;
      if (e > gy1) gy1 = e;
    }
    const gw = gx1 - gx0 + 1, gh = gy1 - gy0 + 1;
    const cells = new Array(gw * gh).fill(null);
    // 第二遍：把每个静态体登记进它包围盒覆盖的所有格子
    for (let i = 0; i < n; i++) {
      const b = this._statics[i], bd = b.bounds;
      const a = Math.floor(bd.min.x / GRID), c = Math.floor(bd.max.x / GRID);
      const d = Math.floor(bd.min.y / GRID), e = Math.floor(bd.max.y / GRID);
      for (let gx = a; gx <= c; gx++) {
        for (let gy = d; gy <= e; gy++) {
          const k = (gy - gy0) * gw + (gx - gx0);
          let arr = cells[k];
          if (!arr) { arr = []; cells[k] = arr; }
          arr.push(b);
        }
      }
    }
    this._cells = cells;
    this._gw = gw; this._gh = gh;
    this._gx0 = gx0; this._gx1 = gx1;
    this._gy0 = gy0; this._gy1 = gy1;
    return n;
  },

  /** 增删单个静态障碍时补丁网格，避免整表重建卡一帧。出格则退回全量刷新。 */
  indexStatic(b) {
    if (!b || !b.isStatic) return;
    if (!this._cells) { this.refreshStatics(); return; }
    const bd = b.bounds;
    const a = Math.floor(bd.min.x / GRID), c = Math.floor(bd.max.x / GRID);
    const d = Math.floor(bd.min.y / GRID), e = Math.floor(bd.max.y / GRID);
    if (a < this._gx0 || c > this._gx1 || d < this._gy0 || e > this._gy1) {
      this.refreshStatics();
      return;
    }
    this._statics.push(b);
    for (let gx = a; gx <= c; gx++) {
      for (let gy = d; gy <= e; gy++) {
        const k = (gy - this._gy0) * this._gw + (gx - this._gx0);
        let arr = this._cells[k];
        if (!arr) { arr = []; this._cells[k] = arr; }
        arr.push(b);
      }
    }
  },

  unindexStatic(b) {
    if (!b || !this._cells) return;
    const i = this._statics.indexOf(b);
    if (i >= 0) this._statics.splice(i, 1);
    const bd = b.bounds;
    const a = Math.max(this._gx0, Math.floor(bd.min.x / GRID));
    const c = Math.min(this._gx1, Math.floor(bd.max.x / GRID));
    const d = Math.max(this._gy0, Math.floor(bd.min.y / GRID));
    const e = Math.min(this._gy1, Math.floor(bd.max.y / GRID));
    for (let gx = a; gx <= c; gx++) {
      for (let gy = d; gy <= e; gy++) {
        const arr = this._cells[(gy - this._gy0) * this._gw + (gx - this._gx0)];
        if (!arr) continue;
        const j = arr.indexOf(b);
        if (j >= 0) arr.splice(j, 1);
      }
    }
  },

  /** 半径为 r 的圆是否与实体地形相交（弹道预测用：不能把弹体当质点，
   *  否则弹体会从 22px 厚的木板边缘「擦过去」，而实际是撞上了） */
  circleSolid(x, y, r) {
    if (this.solid(x, y)) return true;
    if (r <= 0) return false;
    /* 中心不在实体内。8 个采样点全都落在 [x-r,x+r]×[y-r,y+r] 这个小方框里，
     * 如果这个方框没有跨出中心所在的那个「空格子」，那 8 次查询必然全 false，
     * 可以一次判空 —— 省掉 8 次点查询（16 次除法）。
     * 实测 solid() 有 71.7% 的调用落在空格子上，这一步能挡掉其中大部分。
     * 只在中心格子为空时成立：格子非空说明附近有地形，必须老实逐点查。 */
    const cells = this._cells;
    if (cells) {
      const cgx = Math.floor(x / GRID), cgy = Math.floor(y / GRID);
      if (!cells[(cgy - this._gy0) * this._gw + (cgx - this._gx0)]) {
        const lx = cgx * GRID, ly = cgy * GRID;
        if (x - r >= lx && x + r <= lx + GRID && y - r >= ly && y + r <= ly + GRID) return false;
      }
    }
    for (let i = 0; i < 8; i++) {
      if (this.solid(x + DIR8[i << 1] * r, y + DIR8[(i << 1) + 1] * r)) return true;
    }
    return false;
  },

  /** 半径为 r 的圆，8 个采样方向里哪些方向探进了地形。返回位掩码，
   *  位 i 对应角度 i*π/4（屏幕坐标系，+y 向下）：
   *    0=右  1=右下  2=下  3=左下  4=左  5=左上  6=上  7=右上
   *  弹道预测靠它区分「脚下有地面」和「侧面擦到墙」—— 后者对角色来说
   *  不是落地，人还会贴着墙继续往下掉几百像素。
   *  与 circleSolid 用同一组采样点，两者结论不会互相打架。 */
  circleContact(x, y, r) {
    let m = 0;
    for (let i = 0; i < 8; i++) {
      if (this.solid(x + DIR8[i << 1] * r, y + DIR8[(i << 1) + 1] * r)) m |= (1 << i);
    }
    return m;
  },

  /** 线段是否被地形挡住（AI 视线/船锚落点判定） */
  blocked(x0, y0, x1, y1, step = 18) {
    const dx = x1 - x0, dy = y1 - y0;
    /* 一步走不满 step 时 n<=1，循环体一次都不会执行 —— 提前返回，省掉一次 hypot。
     * 降落伞这类慢速运动几乎每步都是这种情况。
     * 留 1e-12 的相对余量，避免浮点误差把「刚好等于 step」误判成提前返回。 */
    if (dx * dx + dy * dy <= step * step * (1 - 1e-12)) return false;
    const n = Math.ceil(Math.hypot(dx, dy) / step);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (this.solid(x0 + dx * t, y0 + dy * t)) return true;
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
  setAngVel(body, w) {
    MBody.setAngularVelocity(body, w);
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
