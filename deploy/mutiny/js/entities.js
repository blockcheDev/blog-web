'use strict';
/* =========================================================================
 * entities.js : 海盗 / 投掷物 / 道具 / 火焰 / 海鸥 / 海啸
 * ========================================================================= */

const PIRATE_FRICTION = 0.4;
const PIRATE_FRICTION_STATIC = 0.7;
const PIRATE_HOP_DAMP = 3.2;
const PIRATE_HOP_KEEP = 0.65;

/* ================================ 海盗 ================================ */
class Pirate {
  constructor(x, y, team, index) {
    this.team = team;
    this.index = index;
    this.maxHp = 100;
    this.hp = 100;
    this.dead = false;
    this.drowned = false;
    this.pose = 'idle';
    this.facing = team === 0 ? 1 : -1;
    this.seed = Math.random();
    this.hurtT = 0;
    this.rollAngle = 0;
    this.burning = 0;
    this.stunT = 0;
    this.frictionTmp = 0;
    this.hopping = false;
    this.hopAirVx = 0;
    this.launchHold = null;
    this.acted = false;
    this.inventory = {};

    const R = 17;
    this.r = R;
    this.body = Phys.circle(x, y, R, {
      friction: PIRATE_FRICTION, frictionStatic: PIRATE_FRICTION_STATIC,
      frictionAir: 0.005, restitution: 0.02, density: 0.0022,
      label: 'pirate', sleepThreshold: 60, inertiaScale: 16
    });
    // 角色独占一个碰撞类别：投掷物在出手保护期内可临时「穿过」角色，
    // 否则大体积弹体（滚石/木箱/炸药桶）一出膛就会撞到身旁队友，弹道被打乱。
    this.body.collisionFilter.category = this.team === 1 ? CAT_TEAM1 : CAT_TEAM0;
    this.body.gameData = { kind: 'pirate', ref: this };
    this.vel = { x: 0, y: 0 };
  }
  get pos() { return this.body.position; }
  get alive() { return !this.dead; }
  get speed() { return Phys.speed(this.body); }
  get grounded() { return this.body.isSleeping || Phys.grounded(this.body, this.r + 5); }

  damage(amount, sx, sy, kind) {
    if (this.dead) return 0;
    amount = Math.max(1, Math.round(amount));
    this.hp -= amount;
    this.hurtT = 0.45;
    FX.float(this.pos.x + rand(-5, 5), this.pos.y - this.r - 26, '-' + amount, '#ff6a5a', 22);
    FX.blood(this.pos.x, this.pos.y - 4, TEAM[this.team].main);
    SFX.hurt();
    if (sx !== undefined) this.facing = this.pos.x - sx > 0 ? -1 : 1;
    if (this.hp <= 0) { this.hp = 0; this.die(kind || 'hit'); }
    return amount;
  }
  heal(n) {
    if (this.dead) return;
    this.hp = Math.min(this.maxHp, this.hp + n);
    FX.float(this.pos.x, this.pos.y - this.r - 26, '+' + n, '#7ce87c', 22);
    FX.sparkle(this.pos.x, this.pos.y - 8, '#8ef08e');
  }
  stun(t) { this.stunT = Math.max(this.stunT, t); }

  die(kind) {
    if (this.dead) return;
    this.dead = true;
    this.hp = 0;
    SFX.die();
    FX.dust(this.pos.x, this.pos.y + this.r, 16);
    Phys.remove(this.body);
    if (G) G.onPirateDead(this, kind);
  }
  drown() {
    if (this.dead) return;
    this.drowned = true;
    FX.splash(this.pos.x, Math.min(this.pos.y, G.waterY), 1.5);
    SFX.splash();
    this.die('drown');
  }

  static flingSpeed(power) { return FLING_BASE + power * FLING_GAIN; }

  fling(dx, dy, power) {
    const sp = Pirate.flingSpeed(power);
    Phys.setVel(this.body, dx * sp, dy * sp);
    this.pose = 'fly';
    this.hopping = true;
    this.hopAirVx = 0;
    this.body.friction = 0;
    this.body.frictionStatic = 0;
    this.facing = dx > 0 ? 1 : -1;
    SFX.launch();
    FX.dust(this.pos.x, this.pos.y + this.r, 10);
  }

  update(dt) {
    if (this.dead) return;
    this.vel = Phys.getVel(this.body);
    if (this.hurtT > 0) this.hurtT -= dt;
    if (this.stunT > 0) this.stunT -= dt;
    // 强制维持初速度若干帧（保证被真正抛飞，不被接触摩擦吃掉）
    if (this.launchHold && this.launchHold.t > 0) {
      const lh = this.launchHold;
      lh.t -= dt;
      lh.vy += Phys.g() * dt;
      Phys.setVel(this.body, lh.vx, lh.vy);
    }
    if (this.frictionTmp > 0) {
      this.frictionTmp -= dt;
      this.body.friction = 0.05;
      this.body.frictionStatic = 0.12;
    } else if (this.hopping) {
      // 圆刚体第一次碰地会吃掉横向速度，看起来像钉住。
      // 跳的时候关掉摩擦，落地把空中的 vx 留一截，再按指数收掉。
      this.body.friction = 0;
      this.body.frictionStatic = 0;
      if (!this.grounded) {
        this.hopAirVx = this.vel.x;
      } else {
        if (this.hopAirVx) {
          const vx = this.hopAirVx * PIRATE_HOP_KEEP;
          Phys.setVel(this.body, vx, this.vel.y);
          this.vel.x = vx;
          this.hopAirVx = 0;
        } else {
          Phys.setVel(this.body, this.vel.x * Math.exp(-PIRATE_HOP_DAMP * dt), this.vel.y);
        }
        if (Math.abs(this.vel.x) < 14) this.hopping = false;
      }
    } else {
      this.body.friction = PIRATE_FRICTION;
      this.body.frictionStatic = PIRATE_FRICTION_STATIC;
    }
    if (this.burning > 0) {
      this.burning -= dt;
      if (Math.random() < 0.7) FX.flame(this.pos.x + rand(-7, 7), this.pos.y + rand(-9, 9));
    }
    if (Math.abs(this.vel.x) > 40) this.facing = this.vel.x > 0 ? 1 : -1;

    const g = this.grounded;
    const sp = this.speed;
    if (this.pose === 'fly') {
      if (g) { this.pose = 'roll'; this.rollT = 0.42; }
    } else if (this.pose === 'roll') {
      this.rollT -= dt;
      this.rollAngle = Math.sin((1 - this.rollT / 0.42) * Math.PI) * 0.6 * this.facing;
      if (this.rollT <= 0 && g) { this.pose = 'idle'; this.rollAngle = 0; }
    } else {
      this.pose = this.hurtT > 0 ? 'hurt' : (G && G.aiming && G.activePirate === this ? 'aim' : 'idle');
    }

    if (this.pos.y > G.waterY + 6) { this.drown(); return; }
    if (this.pos.x < -160 || this.pos.x > G.worldW + 160 || this.pos.y > G.worldH + 260) this.die('void');
  }

  settled() {
    if (this.dead) return true;
    if (this.hopping && this.speed > 16) return false;
    if (this.body.isSleeping) return true;
    return this.speed < 34 && (this.grounded || this.pose === 'roll');
  }
}

/* ============================== 投掷物 ============================== */
class Shot {
  constructor(type, x, y, opt = {}) {
    this.type = type;
    this.team = opt.team === undefined ? -1 : opt.team;
    this.owner = opt.owner || null;
    this.fuse = opt.fuse === undefined ? 3 : opt.fuse;
    this.dmg = opt.dmg || 30;
    this.radius = opt.radius || 90;
    this.force = opt.force || 520;
    this.big = !!opt.big;
    this.bounces = 0;
    this.maxBounces = opt.maxBounces || 0;
    this.explodeOnImpact = opt.explodeOnImpact !== false;
    this.armT = SHOT_ARM_T;        // 出手保护（需飞离队友与自身，否则贴脸自爆）
    this.dead = false;
    this.exploded = false;
    this.victim = opt.target || null;
    this.anchorTargetX = opt.anchorX;
    this.chute = !!opt.chute;
    this.chuteT = 0;
    this.settleT = 0;
    this.hitCd = 0;
    this.trail = [];
    this.trailT = 0;
    this.steerable = !!opt.chute;
    this.propW = opt.propW;
    this.propH = opt.propH;
    this.rolling = opt.rolling !== false;
    this.drawScale = opt.drawScale || 1;
    this.rollVx = opt.vx || 0;       // 滚石：记住水平速度，防止地形静摩擦落地刹死
    this.spawnPos = { x, y };        // 出生点：巫毒按「娃娃飞了多远」同步牵引目标

    // 矩形道具（木箱/桶/宝箱）没有 r，默认 8 会让 grounded 的探测深度严重不足，
    // 导致明明落地了却被判为悬空。按半高作为等效半径。
    const r = (opt.propH ? opt.propH / 2 : (opt.r || 8));
    this.r = r;
    if (type === 'crate' || type === 'barrel' || type === 'chest') {
      this.body = Phys.rect(x, y, (opt.propW || 34), (opt.propH || 34), {
        friction: 0.8, frictionStatic: 1.0, frictionAir: 0.008,
        restitution: opt.restitution !== undefined ? opt.restitution : 0.04,
        density: opt.density || 0.0016,
        chamfer: 2, label: 'shot'
      });
    } else {
      this.body = Phys.circle(x, y, r, {
        friction: opt.friction !== undefined ? opt.friction : 0.3,
        frictionStatic: opt.frictionStatic !== undefined ? opt.frictionStatic : 0.5,
        frictionAir: opt.frictionAir !== undefined ? opt.frictionAir : 0.004,
        restitution: opt.restitution !== undefined ? opt.restitution : 0.3,
        density: opt.density || 0.0018,
        sleepThreshold: opt.sleepThreshold,
        label: 'shot'
      });
    }
    this.body.gameData = { kind: 'shot', ref: this };
    if (this.armT > 0) this.body.collisionFilter.mask = maskIgnoreTeam(this.team);
    // 兼容两种写法：SPEC 里统一用 gs，也接受 gravityScale
    const gsc = opt.gravityScale !== undefined ? opt.gravityScale : opt.gs;
    if (gsc !== undefined) this.body.gravityScale = gsc;
    if (opt.vx !== undefined || opt.vy !== undefined) Phys.setVel(this.body, opt.vx || 0, opt.vy || 0);
  }
  get pos() { return this.body.position; }
  get speed() { return Phys.speed(this.body); }

  /** 出手保护期内：己方与地形不结算；敌方照常（否则贴脸滚石会穿人） */
  armedIgnore(otherBody) {
    if (this.armT <= 0) return false;
    const gd = otherBody.gameData;
    if (gd && gd.kind === 'pirate' && this.team >= 0 && gd.ref.team !== this.team) return false;
    return true;
  }

  crushPirate(p) {
    if (!p || p.dead || this.hitCd > 0) return false;
    if (this.armT > 0 && this.team >= 0 && p.team === this.team) return false;
    const spd = Math.max(this.speed, Math.abs(this.rollVx || 0));
    if (spd < 55) return false;
    this.hitCd = 0.42;
    const v = Phys.getVel(this.body);
    const dir = Math.sign(v.x || this.rollVx || 1) || 1;
    p.damage(this.dmg, this.pos.x, this.pos.y, 'crush');
    Phys.addVel(p.body, dir * 420, -280);
    p.pose = 'fly';
    p.stun(0.45);
    SFX.hit();
    return true;
  }

  /** 由 game.js 在碰撞事件里调用 */
  onImpact(otherBody, impactSpeed) {
    if (this.dead || this.armedIgnore(otherBody)) return;
    if (this.type === 'boulder') {
      const gd = otherBody.gameData;
      if (gd && gd.kind === 'pirate') this.crushPirate(gd.ref);
      else if (gd && gd.kind === 'prop' && !gd.ref.dead) gd.ref.damage(80);
      return;
    }
    if (this.type === 'anchor') { this.smashAnchor(); return; }
    if (this.type === 'voodoo') { this.detonate(); return; }
    if (this.type === 'crate' || this.type === 'chest') return;
    if (this.type === 'barrel') {
      // 撞击不引爆 —— 炸药桶要由别的炸弹/火焰/连锁爆炸来触发，
      // 撞到人或摔在地上都只是被推挤，本身不响。
      // （引爆走 game.js explode() 与 FireZone，那里会 detonate / destroy）
      return;
    }
    if (this.type === 'banana') {
      this.bounces++;
      SFX.bounce();
      if (this.bounces >= 3) this.detonate();
      return;
    }
    if (this.type === 'molotov') { this.detonate(); return; }
    if (this.explodeOnImpact) this.detonate();
  }

  detonate() {
    if (this.exploded || this.dead) return;
    this.exploded = true;
    this.dead = true;
    const x = this.pos.x, y = this.pos.y;
    switch (this.type) {
      case 'bomb': case 'bomblet': case 'gullbomb':
        G.explode(x, y, this.radius, this.dmg, this.force, { big: this.big }); break;
      case 'cluster':
        G.explode(x, y, this.radius * 0.55, this.dmg * 0.5, this.force * 0.45, {});
        G.splitCluster(this); break;
      case 'banana':
        G.explode(x, y, this.radius, this.dmg, this.force, { big: true }); break;
      case 'parachute':
        G.explode(x, y, this.radius, this.dmg, this.force, {}); break;
      case 'molotov':
        G.addFire(x, y + 8, 58, 6.0); SFX.fire(); break;
      case 'barrel':
        G.explode(x, y, 150, 58, 860, { big: true }); break;
      case 'anchor':
        this.exploded = false;
        this.dead = false;
        this.smashAnchor();
        return;
      case 'voodoo':
        G.applyVoodoo(this); break;
      case 'crate': case 'chest':
        G.freezeShot(this); return;
    }
  }

  update(dt) {
    if (this.dead) return;
    if (this.armT > 0) {
      this.armT -= dt;
      if (this.armT <= 0) this.body.collisionFilter.mask = 0xFFFFFFFF;
    }
    if (this.hitCd > 0) this.hitCd -= dt;
    if (this.fuse > 0 && !(this.type === 'anchor' && this.smashed)) {
      this.fuse -= dt;
      if (this.fuse <= 0) {
        if (this.type === 'boulder') {
          if (this.grounded()) G.freezeShot(this);
          else { this.dead = true; this.exploded = true; }
          return;
        }
        if (this.type === 'anchor') { this.smashAnchor(); return; }
        this.detonate();
        return;
      }
    }
    if (this.type === 'boulder') {
      this.updateBoulder(dt);
      if (this.dead) return;
    }
    if (this.type === 'anchor' && this.smashed) {
      if (this.grounded() && this.speed < 55) {
        this.settleT += dt;
        if (this.settleT > 0.12) { G.freezeShot(this); return; }
      } else this.settleT = 0;
    }
    if (this.chute) {
      this.chuteT += dt;
      // 降落伞：加大空气阻力，缓降
      // 延迟开伞：投出后前 CHUTE_DELAY 秒仍是正常弹道，之后伞才逐渐张开。
      // 若一投出就上大阻力，弹体会瞬间减速（实测 0.2s 内 -629→-173），
      // 既飞不高也飘不久，玩家根本没时间用鼠标牵引。
      const open = clamp((this.chuteT - CHUTE_DELAY) / CHUTE_OPEN, 0, 1);
      const target = lerp(0.004, CHUTE_AIR, open);
      this.body.frictionAir = lerp(this.body.frictionAir, target, 1 - Math.pow(0.02, dt));
      const v = Phys.getVel(this.body);
      Phys.addVel(this.body, G.wind * 30 * dt, 0);
      // 只有「当前由玩家操控的一方」才能扇风，否则 AI 投的伞会被玩家鼠标带跑偏。
      const steerableNow = this.steerable && this.team >= 0 && !G.isAITeam(this.team);
      if (steerableNow && G.fan && G.fan.shot === this && G.fan.dir) {
        // 扇风：按/点在炸弹哪一侧，风就从哪一侧吹来，把炸弹推向相反方向
        Phys.addVel(this.body, G.fan.dir * FAN_ACCEL * dt, 0);
        if (Math.random() < 0.55) FX.wind(this.pos.x - G.fan.dir * 46, this.pos.y + rand(-14, 14), G.fan.dir);
      }
      const vv = Phys.getVel(this.body);
      if (vv.y > CHUTE_MAX_VY) Phys.setVel(this.body, vv.x, CHUTE_MAX_VY);
      // 水平限速只在开伞后生效。若一开始就按伞的飘移速度限速，
      // 初速 770 会被瞬间压到 230，伞根本飞不到目标跟前。
      if (open > 0) {
        const maxVx = lerp(1200, CHUTE_MAX_VX, open);
        if (vv.x > maxVx) Phys.setVel(this.body, maxVx, vv.y);
        if (vv.x < -maxVx) Phys.setVel(this.body, -maxVx, vv.y);
      }
    }
    // 拖尾
    this.trailT -= dt;
    if (this.trailT <= 0) {
      this.trailT = 0.025;
      this.trail.push({ x: this.pos.x, y: this.pos.y });
      if (this.trail.length > 14) this.trail.shift();
      if (this.type === 'molotov') FX.flame(this.pos.x, this.pos.y);
      if (this.type === 'boulder' && this.speed > 120) FX.dust(this.pos.x, this.pos.y, 1);
    }
    // 入水 / 出界
    if (this.pos.y > G.waterY) {
      if (this.type === 'voodoo') { FX.splash(this.pos.x, G.waterY, 0.9); SFX.splash(); this.detonate(); return; }
      FX.splash(this.pos.x, G.waterY, 0.8); SFX.splash();
      this.dead = true; this.exploded = true; return;
    }
    if (this.pos.x < -300 || this.pos.x > G.worldW + 300 || this.pos.y > G.worldH + 300) {
      // 飞出世界的巫毒娃娃诅咒依旧生效（把娃娃丢下海，敌人也跟着跳）
      if (this.type === 'voodoo') this.detonate();
      this.dead = true; this.exploded = true; return;
    }

    // 木箱/桶/宝箱：停稳后固化
    if (this.type === 'crate' || this.type === 'barrel' || this.type === 'chest') {
      // 停稳（着地且慢）就固化；若卡在半空不动，也给个超时兜底，
      // 否则会永远悬在那里既落不了地也固不了化。
      // 注意：别拿 grounded() 当"踏实了"来收紧这里。实测 62 个落点，
      // 收紧后只有 1 个变好（离地 8px→4px）、61 个完全没变化 —— 因为实际
      // 触发固化的绝大多数是下面 2.5s 的兜底，不是这个判定。而且"箱子悬空"
      // 基本是测量错觉：Phys.solid 只查静态体，看不見角色，站在海盗头上的
      // 箱子会被量成"离地 33px"。别再为这个加代码了。
      if (this.speed < 32) {
        this.settleT += dt;
        if (this.grounded() && this.settleT > 0.3) { G.freezeShot(this); return; }
        if (this.settleT > 2.5) { G.freezeShot(this); return; }
      } else this.settleT = 0;
    }
  }
  grounded() { return this.body.isSleeping || Phys.grounded(this.body, this.r + 5); }
  destroy() { this.dead = true; Phys.remove(this.body); }

  /** 先炸一圈，本体继续往下落地再固化。撞上当帧就冻会悬在半空。 */
  smashAnchor() {
    if (this.smashed || this.dead) return;
    this.smashed = true;
    this.explodeOnImpact = false;
    this.armT = 0;
    this.body.collisionFilter.mask = 0xFFFFFFFF;
    G.explode(this.pos.x, this.pos.y, this.radius || 118, this.dmg, this.force || 470, { shock: true });
    const v = Phys.getVel(this.body);
    Phys.setVel(this.body, v.x * 0.2, Math.min(v.y, 260));
  }

  /** 大滚石：落地后自己维持前滚，直到阻力 / 上坡 / 撞墙把速度吃完 */
  updateBoulder(dt) {
    const v = Phys.getVel(this.body);
    const contact = Phys.circleContact(this.pos.x, this.pos.y, this.r + 3);
    const onGround = !!(contact & DIR_DOWN) || this.grounded();
    const dir = Math.sign(this.rollVx || v.x) || 1;
    // 探头略高于圆心，避免把缓坡当成墙，但竖直面能挡住
    const wallAhead = Phys.solid(this.pos.x + dir * (this.r + 2), this.pos.y - this.r * 0.2);
    const sideHit = wallAhead ||
      (this.rollVx > 30 && (contact & (1 << 0))) ||
      (this.rollVx < -30 && (contact & (1 << 4)));

    if (!onGround) {
      this.rollVx = v.x;
    } else if (sideHit && Math.abs(this.rollVx) > 40) {
      this.rollVx = v.x * 0.15;
      Phys.setVel(this.body, this.rollVx, v.y);
    } else {
      // 地形 frictionStatic 取双方最大值，落地常把水平速度刹没。
      // 自己留一份 rollVx，只按滚动阻力衰减，上坡则跟 Matter 的减速走。
      let vx = v.x;
      if (Math.abs(vx) < Math.abs(this.rollVx) * 0.7 && Math.abs(this.rollVx) > 18) {
        vx = this.rollVx;
      }
      const resist = 36;
      const next = vx - Math.sign(vx) * resist * dt;
      vx = (Math.sign(next) !== Math.sign(vx)) ? 0 : next;
      this.rollVx = vx;
      if (Math.abs(vx) > 1) {
        Phys.setVel(this.body, vx, v.y);
        this.body.friction = 0.04;
        this.body.frictionStatic = 0.01;
      } else {
        this.body.friction = 0.5;
        this.body.frictionStatic = 0.8;
      }
    }

    if (this.r > 0) Phys.setAngVel(this.body, this.body.velocity.x / this.r);
    if (Math.abs(this.rollVx) > 16 || this.speed > 16) Phys.wake(this.body);

    if (this.hitCd <= 0) {
      for (const p of G.pirates) {
        if (p.dead) continue;
        if (dist(p.pos.x, p.pos.y, this.pos.x, this.pos.y) < this.r + p.r - 1) {
          if (this.crushPirate(p)) break;
        }
      }
    }

    if (onGround && this.speed < 22 && Math.abs(this.rollVx) < 22) {
      this.settleT += dt;
      if (this.settleT > 0.45) G.freezeShot(this);
    } else this.settleT = 0;
  }
}

/* ============================== 固化道具 ============================== */
class Prop {
  /** @param cx,cy 刚体中心（与 Matter 一致）。矩形道具另存 pos = 底部中心供渲染。 */
  constructor(type, cx, cy, w, h, opt) {
    opt = opt || {};
    this.type = type;
    this.w = w; this.h = h;
    this.r = opt.r || 0;
    this.angle = opt.angle || 0;
    this.hp = type === 'crate' ? 48
      : type === 'barrel' ? 26
      : type === 'boulder' ? 88
      : type === 'anchor' ? 72
      : 22;
    this.maxHp = this.hp;
    this.dead = false;
    this.opened = false;
    this.flash = 0;
    if (this.r) {
      this.body = Phys.staticCircle(cx, cy, this.r, { angle: this.angle, label: 'prop' });
      this.w = this.r * 2;
      this.h = this.r * 2;
      this.pos = { x: cx, y: cy };
    } else {
      this.body = Phys.staticRect(cx, cy, w, h, { label: 'prop' });
      this.pos = { x: cx, y: cy + h / 2 };
    }
    // 必须加入物理世界：否则木箱/炸药桶/宝箱只是「看得见摸不着」的图形，
    // 既挡不住人也站不上去、还叠不起来。
    Phys.add(this.body);
    this.body.gameData = { kind: 'prop', ref: this };
  }
  damage(n) {
    if (this.dead) return;
    this.hp -= n;
    this.flash = 0.16;
    if (this.hp <= 0) this.destroy();
  }
  destroy() {
    if (this.dead) return;
    this.dead = true;
    if (typeof Phys.unindexStatic === 'function') Phys.unindexStatic(this.body);
    Phys.remove(this.body);
    FX.dust(this.pos.x, this.pos.y, 14);
    const col = this.type === 'boulder' ? C.rockMid
      : this.type === 'anchor' ? '#7d8b9c'
      : C.woodMid;
    for (let i = 0; i < 10; i++) {
      const a = rand(0, TAU);
      FX.particle(this.pos.x, this.pos.y, Math.cos(a) * rand(60, 300), Math.sin(a) * rand(-300, -60),
        { life: rand(0.4, 0.9), size: rand(3, 6), color: col, grav: 1200 });
    }
    SFX.hit();
  }
}

/* ============================== 火焰区 ============================== */
class FireZone {
  constructor(x, y, r, life) {
    // 兜底：life 缺省会变成 NaN，而 NaN <= 0 恒为 false，
    // 于是火区永远不消失、每帧还照常喷 3 个粒子 —— 这是个会拖垮帧率的泄漏。
    // r 同理：undefined 会让伤害判定恒假，火区看着在烧其实打不到人。
    this.x = x; this.y = y;
    this.r = (isFinite(r) && r > 0) ? r : 58;
    this.life = (isFinite(life) && life > 0) ? life : 6;
    this.max = this.life;
    this.tick = 0; this.dead = false;
  }
  update(dt) {
    this.life -= dt;
    if (this.life <= 0) { this.dead = true; return; }
    for (let i = 0; i < 3; i++) FX.flame(this.x + rand(-this.r * 0.75, this.r * 0.75), this.y);
    if (Math.random() < 0.3) SFX.burn();
    this.tick -= dt;
    if (this.tick <= 0) {
      this.tick = 0.42;
      for (const p of G.pirates) {
        if (p.dead) continue;
        if (dist(p.pos.x, p.pos.y, this.x, this.y - 10) < this.r + p.r) {
          p.damage(8, this.x, this.y, 'fire');
          p.burning = 1.3;
          Phys.addVel(p.body, rand(-110, 110), -rand(80, 180));
          p.pose = 'fly';
        }
      }
      for (const pr of G.props) {
        if (!pr.dead && pr.type === 'barrel' && dist(pr.pos.x, pr.pos.y, this.x, this.y) < this.r + 30) pr.damage(100);
      }
    }
  }
}

/* ============================== 海鸥 ============================== */
class Seagull {
  static LOAD = 5;
  constructor(team, dir, y) {
    this.team = team; this.dir = dir;
    this.x = dir > 0 ? -70 : G.worldW + 70;
    // 高度跟点击（或 AI 指定）走，不再写死在天空一条带子上。
    const lo = 36, hi = G.waterY - 52;
    this.y = (y != null && isFinite(y)) ? clamp(y, lo, hi) : rand(110, 190);
    this.vx = 400 * dir;               // 飞得快些，别让玩家干等
    this.left = Seagull.LOAD;
    this.queued = 0;
    this.t = 0; this.dead = false; this.dropCd = 0; this.cryCd = 0.4;
  }
  update(dt) {
    this.t += dt;
    this.x += this.vx * dt;
    this.y += Math.sin(this.t * 2) * 12 * dt;
    if (this.dropCd > 0) this.dropCd -= dt;
    this.flushQueue();
    this.cryCd -= dt;
    if (this.cryCd <= 0) { this.cryCd = 2.2; SFX.seagull(); }
    if ((this.dir > 0 && this.x > G.worldW + 40) || (this.dir < 0 && this.x < -40)) this.dead = true;
  }
  /** 玩家连点：冷却只拉开落点，不吞点击。每只带 5 颗，扔完就停。 */
  queueBomb() {
    if (this.dead || this.left <= 0) return false;
    if (this.queued >= this.left) return false;
    this.queued++;
    this.flushQueue();
    return true;
  }
  dropBomb() {
    if (this.dead || this.dropCd > 0 || this.left <= 0) return false;
    if (!this.spawnBomb()) return false;
    this.dropCd = 0.18;
    return true;
  }
  flushQueue() {
    if (this.queued <= 0 || this.dropCd > 0) return;
    this.queued--;
    if (!this.spawnBomb()) { this.queued = 0; return; }
    this.dropCd = 0.05;
  }
  spawnBomb() {
    if (this.left <= 0) return false;
    this.left--;
    const s = new Shot('gullbomb', this.x, this.y + 12, {
      r: 7, fuse: 4, dmg: 36, radius: 78, force: 540, team: this.team,
      restitution: 0.05, vx: this.vx * 0.3, vy: 70
    });
    Phys.add(s.body); G.shots.push(s);
    SFX.throwW();
    return true;
  }
}

/* ============================== 海啸 ============================== */
class TidalWave {
  constructor(team) {
    this.team = team;
    this.t = 0; this.maxT = 3.4; this.dead = false;
    this.height = 0; this.hit = false;
    SFX.wave();
  }
  update(dt) {
    this.t += dt;
    this.height = Math.min(290, this.height + dt * 300);
    if (this.t > 0.9 && !this.hit) {
      this.hit = true;
      SFX.waveCrash();
      const th = G.waterY - 270;
      for (const p of G.pirates) {
        if (p.dead) continue;
        if (p.pos.y > th) {
          p.damage(48, p.pos.x, p.pos.y + 40, 'wave');
          Phys.addVel(p.body, (p.pos.x < G.worldW / 2 ? -1 : 1) * rand(230, 420), -rand(200, 360));
          p.pose = 'fly'; p.stun(0.7);
        } else Phys.addVel(p.body, 0, -70);
      }
      for (const pr of G.props) if (!pr.dead && pr.pos.y > th) pr.damage(50);
      for (let i = 0; i < 80; i++) {
        FX.particle(rand(0, G.worldW), G.waterY, rand(-140, 140), -rand(120, 460),
          { life: rand(0.6, 1.5), size: rand(4, 9), color: pick(['#eafaff', '#7fd0ea', '#48a8d8', '#ffffff']), grav: 900 });
      }
    }
    if (this.t > 1.5) this.height = Math.max(0, this.height - dt * 260);
    if (this.t > this.maxT) this.dead = true;
  }
}
