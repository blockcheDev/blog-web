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
   *   slide        角色走位专用：撞到侧面/天花板时不终止，而是清掉撞进去的
   *                那个速度分量、贴着面继续走（默认 false，即弹体撞到即停）
   *   keepPts      是否收集轨迹点（默认 true）。AI 搜索时只要落点与最近距离、
   *                从来看中间轨迹，关掉能省掉每次搜索上万次对象分配。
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
    const slide = !!opt.slide;
    let bounces = 0, slides = 0;
    let fa = opt.frictionAir !== undefined ? opt.frictionAir : 0.004;
    const maxT = opt.maxT || 6;

    const pts = [];
    const keepPts = opt.keepPts !== false;
    /* dt 与 fa 都固定时的衰减系数是常数，没必要每步重算 Math.pow。
     * AI 一次决策要跑约 1.6 万条弹道 × 每条 240 步 = 390 万步，
     * 省掉这一步的 pow 是单次优化里收益最大的一处（数值完全等价）。 */
    const chuteLerp = chute ? 1 - Math.pow(0.02, dt) : 0;
    let damp = Math.pow(1 - fa, 60 * dt);
    let minD = 1e9, water = false, land = null, t = 0;
    for (; t < maxT; t += dt) {
      vy += g * gs * dt;

      let chuteOpen = 0;
      if (chute) {
        // 与 entities.js 的延迟开伞保持一致
        chuteOpen = Math.max(0, Math.min(1, (t - CHUTE_DELAY) / CHUTE_OPEN));
        const target = 0.004 + (this.CHUTE_AIR - 0.004) * chuteOpen;
        fa = fa + (target - fa) * chuteLerp;
        vx += wind * 30 * dt;
        damp = Math.pow(1 - fa, 60 * dt);   // 开伞期间 fa 在变，必须重算
      }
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
      if (keepPts) pts.push({ x, y });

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
        // 角色走位（slide）：侧面擦墙 / 头顶撞板都不等于落地。
        // 实测 71 发走位里，终止在「地面」的 48 发误差全部 <100px（平均 21px），
        // 而终止在墙面/天花板的 23 发有一半误差 >100px、最高 269px ——
        // 预测线说「你停在这儿」，人实际贴着墙又掉下去两百多像素。
        // 真实物理里撞墙只清掉撞进去的那个速度分量，人继续沿面下滑。
        if (slide && slides < 64) {
          const m = Phys.circleContact(x, y, r + 2.5);
          if (m & DIR_DOWN) { land = { x, y }; break; }   // 脚下有东西：真落地
          if (m === 0) { land = { x, y }; break; }        // 方向不明（线段穿过薄障碍）：保守按落地算
          slides++;
          if (m & DIR_SIDE) {
            // 还在上升时擦到棱角：Matter 会顺着棱角把角色顶上台面（mantle），
            // 实测 1650 那一带 5 发都是这个情况，落点比接触点还高一点 ——
            // 这时「停在接触点」才是对的，清零水平速度反而会让它掉回台阶下面。
            if (vy < 0) { land = { x, y }; break; }
            x = px; vx = 0;                               // 已在下落：贴墙下滑
          } else if (vy < 0) {                            // 撞顶：上升速度归零，开始掉
            y = py; vy = 0;
          }
          if (keepPts) { const last = pts[pts.length - 1]; last.x = x; last.y = y; }  // 修正刚推进去的那一点
          continue;
        }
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
