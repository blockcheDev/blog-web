'use strict';
/* =========================================================================
 * ballistics.js : 统一弹道预测模型
 *
 * 由来：原先 AI 解算（AI.sim）与玩家看到的预测线（Render.simulate）是两套
 * 各自独立、且都不完整的积分器 —— 没有引信、没有风、没有速度上限，
 * 导致预测线与实际弹道偏差最高达 968px，玩家"明明瞄准了却打不中"。
 *
 * 这里把它们合并为唯一的一套模型，并与 Shot 的实际物理逐项对齐：
 *   · 基础空气阻力 frictionAir（默认 0.004）
 *   · 降落伞：frictionAir 按 lerp 逼近 0.075、受风、速度上限
 *   · 引信 fuse：到期即空爆/分裂，预测在此截断
 *   · 撞地形 / 入水 / 出界即终止
 * ========================================================================= */
const Ballistics = {
  // 用 core.js 的共享常量，保证与真实刚体完全一致
  CHUTE_AIR: CHUTE_AIR,
  CHUTE_MAX_VY: CHUTE_MAX_VY,
  CHUTE_MAX_VX: CHUTE_MAX_VX,

  /**
   * @param {object} G
   * @param {number} x,y,vx,vy 起点与初速
   * @param {object} opt
   *   frictionAir  基础空气阻力（默认 0.004）
   *   gs           重力缩放（默认 1）
   *   fuse         引信秒数，到期截断（默认不截断）
   *   chute        是否降落伞
   *   wind         风力（G.wind）
   *   maxT         最长模拟时间（默认 6）
   *   target       若给定，额外计算与该点的最近距离 minD
   *   step         dt（默认 1/40）
   * @returns {{pts, minD, water, land, t}}
   */
  sim(G, x, y, vx, vy, opt = {}) {
    const dt = opt.step || 1 / 60;   // 与物理步长一致，避免擦边判定差之毫厘
    const g = Phys.g();
    const gs = opt.gs !== undefined ? opt.gs : 1;
    const fuse = opt.fuse !== undefined ? opt.fuse : Infinity;
    const wind = opt.wind || 0;
    const chute = !!opt.chute;
    const r = opt.radius !== undefined ? opt.radius : 0;   // 弹体半径（碰撞体，非爆炸半径）
    const restitution = opt.restitution !== undefined ? opt.restitution : 0;
    const maxBounces = opt.maxBounces || 0;
    const bouncy = maxBounces > 0 && restitution > 0.3;
    let bounces = 0;
    let fa = opt.frictionAir !== undefined ? opt.frictionAir : 0.004;
    const maxT = opt.maxT || 6;

    const pts = [];
    let minD = 1e9, water = false, land = null, t = 0;
    for (; t < maxT; t += dt) {
      vy += g * gs * dt;

      let chuteOpen = 0;
      if (chute) {
        // 与 entities.js 的延迟开伞保持一致
        chuteOpen = Math.max(0, Math.min(1, (t - CHUTE_DELAY) / CHUTE_OPEN));
        const target = 0.004 + (this.CHUTE_AIR - 0.004) * chuteOpen;
        fa = fa + (target - fa) * (1 - Math.pow(0.02, dt));
        vx += wind * 30 * dt;
      }
      const damp = Math.pow(1 - fa, 60 * dt);
      vx *= damp; vy *= damp;

      if (chute) {
        if (vy > this.CHUTE_MAX_VY) vy = this.CHUTE_MAX_VY;
        if (chuteOpen > 0) {                       // 开伞前不限水平速度
          const maxVx = 1200 + (this.CHUTE_MAX_VX - 1200) * chuteOpen;
          if (vx > maxVx) vx = maxVx;
          if (vx < -maxVx) vx = -maxVx;
        }
      }

      // 运动一步（用线段检测，避免高速弹体在稀采样下穿过 22px 厚的木板平台）
      const px = x, py = y;
      x += vx * dt; y += vy * dt;
      pts.push({ x, y });

      if (opt.target) {
        const d = Math.hypot(x - opt.target.x, y - opt.target.y);
        if (d < minD) minD = d;
      }
      if (t >= fuse) break;                       // 引信到期：空爆 / 分裂
      if (y > G.waterY) { water = true; land = { x, y }; break; }
      // 线段 + 终点双重检测：blocked 不检查端点，单用它会漏掉「终点刚好落在障碍内」
      // 用 circleSolid 而非 solid：把弹体半径算进去，否则会擦着障碍飞过去
      // +2.5 容差：圆顶恰好与障碍底边相切时，边界判定会漏掉这次擦碰
      if (Phys.circleSolid(x, y, r + 2.5) || Phys.blocked(px, py, x, y, 6)) {
        // 弹跳类武器（香蕉手雷）：继续模拟反弹，否则预测线只到第一次落点，
        // 与真实落点会差出几百像素，玩家完全无法预判。
        if (bouncy && bounces < maxBounces) {
          // 只有撞在「顶面」（弹体下方是实体）才垂直反弹；撞在侧面/底面就停。
          // 否则简化模型会把侧向撞击误算成继续前弹，预测能差出上千像素。
          if (!Phys.solid(x, y + r + 3)) { land = { x, y }; break; }
          vy = -Math.abs(vy) * restitution;
          vx *= 0.72;
          bounces++;
          y -= (r + 2);
          if (Math.abs(vy) < 45) { land = { x, y }; break; }
        } else { land = { x, y }; break; }
      }
      if (x < -120 || x > G.worldW + 120) break;
    }
    return { pts, minD, water, land, t };
  }
};
