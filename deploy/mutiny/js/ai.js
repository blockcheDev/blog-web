'use strict';
/* =========================================================================
 * ai.js : 电脑对手 —— 弹道解算 + 局势评估
 * ========================================================================= */
const AI = {
  skill: 0.8,

  /** 解析法求抛射角（无阻力） */
  solveAngle(sx, sy, tx, ty, v, g) {
    const dx = tx - sx, dy = sy - ty;
    const s = dx >= 0 ? 1 : -1;
    const adx = Math.abs(dx);
    const v2 = v * v;
    const disc = v2 * v2 - g * (g * adx * adx + 2 * dy * v2);
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    if (adx < 0.5) return { dirx: 0, diry: -1 };
    const th = Math.atan2(v2 - sq, g * adx);      // 低抛解
    return { dirx: s * Math.cos(th), diry: -Math.sin(th) };
  },

  /** 模拟弹道：统一走 Ballistics，与投掷物真实物理、玩家看到的预测线完全一致 */
  sim(G, sx, sy, vx, vy, opt, target, maxT) {
    const r = Ballistics.sim(G, sx, sy, vx, vy,
      Object.assign({}, opt || {}, { target, maxT: maxT || 5 }));
    return { minD: r.minD, water: r.water, land: r.land };
  },

  /** 搜索最佳力度/角度
   *  注意：解析解假设无空气阻力，而刚体带 frictionAir，两者混用会产生系统性偏差
   *  （表现为 AI 总是打远）。这里改为纯数值搜索：用与刚体一致的阻力模型直接扫。 */
  search(G, shooter, target, speedFn, weaponId) {
    let best = null;
    const ddx = target.x - shooter.pos.x, ddy = target.y - shooter.pos.y;
    const dl = Math.hypot(ddx, ddy) || 1;
    // 走位时起点是角色自身；投掷才是弹体出手点
    const o = weaponId
      ? Weapons.spawnPos(shooter, ddx / dl, ddy / dl)
      : { x: shooter.pos.x, y: shooter.pos.y };

    // 走位要用角色自身的空气阻力与半径，否则解算出的落点和实际不一致
    const bopt = weaponId
      ? Weapons.ballisticOpt(G, weaponId, { maxT: 6, step: 1 / 40 })
      : { maxT: 6, step: 1 / 40, frictionAir: shooter.body.frictionAir, radius: shooter.r };
    const evalShot = (power, ang) => {
      const v = speedFn(power);
      const r = this.sim(G, o.x, o.y, Math.cos(ang) * v, Math.sin(ang) * v, bopt, target, 6);
      const score = r.minD + (r.water ? 320 : 0);
      return { score, power, dirx: Math.cos(ang), diry: Math.sin(ang), res: r };
    };

    // 一级：粗扫（力度 7 档 × 角度 13 档）
    let cAng = 0, cPow = 0.5, cScore = 1e9;
    for (let pi = 5; pi <= 12; pi++) {
      const power = pi / 12;
      for (let ai = 0; ai <= 12; ai++) {
        const ang = -Math.PI * (0.06 + 0.88 * ai / 12);   // -11° .. -169°
        const c = evalShot(power, ang);
        if (c.score < cScore) { cScore = c.score; cAng = ang; cPow = power; best = c; }
      }
    }
    // 二级：在最优解附近细化，把命中误差压下去
    const step = Math.PI * 0.88 / 12;
    for (let dp = -1; dp <= 1; dp++) {
      const power = clamp(cPow + dp / 24, 0.2, 1);
      for (let da = -4; da <= 4; da++) {
        const ang = clamp(cAng + step * da / 4, -Math.PI * 0.97, -Math.PI * 0.03);
        const c = evalShot(power, ang);
        if (c.score < best.score) best = c;
      }
    }
    return best;
  },

  noise(plan) {
    const e = (1 - this.skill);
    const ang = Math.atan2(plan.diry, plan.dirx) + rand(-0.1, 0.1) * e * 3;
    const p = clamp(plan.power + rand(-0.08, 0.08) * e * 3, 0.12, 1);
    return { dirx: Math.cos(ang), diry: Math.sin(ang), power: p };
  },

  plan(G, team) {
    const mine = G.pirates.filter(p => p.team === team && !p.dead);
    const foes = G.pirates.filter(p => p.team !== team && !p.dead);
    if (!mine.length || !foes.length) return null;
    const inv = G.inventory[team];
    const cand = [];

    /* 1. 投掷武器直击 */
    for (const sh of mine) {
      for (const foe of foes) {
        for (const def of Weapons.defs) {
          if (def.mode !== 'throw') continue;
          if ((inv[def.id] || 0) <= 0) continue;
          if (def.id === 'crate') continue;
          const sol = this.search(G, sh, foe.pos, pw => def.speed * (0.36 + 0.64 * pw), def.id);
          if (!sol) continue;
          let score = 170 - Math.min(sol.res.minD, 170);
          if (sol.res.water) score -= 240;
          if (def.id === 'bomb') score += 6;
          if (def.id === 'cluster') score += 11;
          if (def.id === 'banana') score += 13;
          if (def.id === 'molotov') score += 5;
          if (def.id === 'barrel') score -= 14;
          if (def.id === 'voodoo') score -= 34;
          if (def.id === 'parachute') score -= 22;
          if (def.id === 'boulder') score += 4;
          if (foe.pos.y > G.waterY - 190) score += 24;      // 靠水面的目标价值高
          // 误伤规避：真正的风险来自「弹道落点」而不是目标位置 ——
          // 落点常因弹道误差偏离目标，只看队友与目标的间距会漏判。
          const landPt = sol.res.land || foe.pos;
          const blast = (Weapons.SPEC[def.id] && Weapons.SPEC[def.id].radius) || 90;
          for (const m of mine) {
            if (m === sh) continue;
            if (dist(m.pos.x, m.pos.y, foe.pos.x, foe.pos.y) < 100) score -= 60;
            // 注：试过再加一层「队友在水边就额外重罚」，结果对局从 109 回合涨到
            // 120 回合、误伤反而升到 10.9% —— 过度保守会让 AI 选到更差的方案，故不采用。
            if (dist(m.pos.x, m.pos.y, landPt.x, landPt.y) < blast * 0.8) score -= 110;
          }
          if (dist(sh.pos.x, sh.pos.y, foe.pos.x, foe.pos.y) < 80) score -= 45;
          if (dist(sh.pos.x, sh.pos.y, landPt.x, landPt.y) < blast * 0.8) score -= 85;
          cand.push({ score, kind: 'throw', weapon: def.id, pirate: sh, dirx: sol.dirx, diry: sol.diry, power: sol.power });
        }
      }
    }

    /* 2. 船锚（目标上方无遮挡） */
    if ((inv['anchor'] || 0) > 0) {
      for (const foe of foes) {
        const sh = this.nearest(mine, foe);
        if (Phys.blocked(foe.pos.x, foe.pos.y - 30, foe.pos.x, 20)) continue;
        cand.push({ score: 108 + (foe.hp < 45 ? 30 : 0), kind: 'throw', weapon: 'anchor', pirate: sh, dirx: 0, diry: -1, power: 1, anchorX: foe.pos.x });
      }
    }

    /* 3. 巫毒（只用于把真正站在水边的敌人推下海） */
    if ((inv['voodoo'] || 0) > 0) {
      for (const foe of foes) {
        // 找出「把敌人往这个方向推就能落水」的方向：左右各探 400px，
        // 要求该水平区间内、敌人脚下的纵深是空的（是海），否则推了也白推。
        // 必须是「脚下一直到水面都空」才算临海，否则站在高台上会被误判
        let dir = 0, bestGap = 0;
        for (const sgn of [-1, 1]) {
          let clear = 0;
          for (let d = 60; d <= 420; d += 60) {
            const px = foe.pos.x + sgn * d;
            if (px < 24 || px > G.worldW - 24) { clear = d; break; }   // 大陆外侧即海
            if (Phys.blocked(px, foe.pos.y + 12, px, G.waterY - 6)) break;  // 下方有地 → 不是海
            clear = d;
          }
          if (clear > bestGap) { bestGap = clear; dir = sgn; }
        }
        if (!dir || bestGap < 200) continue;      // 站在内陆，巫毒没有价值
        const sh = this.nearest(mine, foe);
        cand.push({
          score: 150 + Math.min(60, bestGap / 6), kind: 'throw', weapon: 'voodoo', pirate: sh,
          dirx: dir * 0.9, diry: -0.42, power: rand(0.75, 0.95), voodoo: foe
        });
      }
    }

    /* 4. 海鸥 */
    if ((inv['gull'] || 0) > 0 && foes.length >= 2 && chance(0.6)) {
      cand.push({ score: 100, kind: 'throw', weapon: 'gull', pirate: mine[0], dirx: 1, diry: -0.4, power: 1 });
    }

    /* 5. 海啸 */
    if ((inv['wave'] || 0) > 0) {
      const low = foes.filter(f => f.pos.y > G.waterY - 270);
      const myLow = mine.filter(f => f.pos.y > G.waterY - 270);
      if (low.length >= 1 && low.length > myLow.length) {
        cand.push({ score: 136 + low.length * 24 - myLow.length * 44, kind: 'throw', weapon: 'wave', pirate: mine[0], dirx: 0, diry: -1, power: 1 });
      }
    }

    /* 6. 走位：只在「确实能拉近与敌人距离」时才值得走，
     *    否则 AI 会把角色越挪越远，最后双方都超出射程，残局永远打不完。 */
    for (const sh of mine) {
      let near = null, nd = 1e9;
      for (const foe of foes) {
        const d = Math.abs(foe.pos.x - sh.pos.x);
        if (d < nd) { nd = d; near = foe; }
      }
      if (!near) continue;
      const sgn = Math.sign(near.pos.x - sh.pos.x) || 1;
      for (const off of [110, 170, 240]) {
        const tgt = { x: near.pos.x - sgn * off, y: near.pos.y - 12 };
        const sol = this.search(G, sh, tgt, pw => 330 + pw * 660, null);
        if (!sol || sol.res.water) continue;
        // 用落点（而不是目标点）估算走位后的实际距离
        const landX = sol.res.land ? sol.res.land.x : sh.pos.x;
        const gain = nd - Math.abs(near.pos.x - landX);
        if (gain < 20) continue;                       // 越走越远，不值得
        cand.push({
          score: 62 + Math.min(gain, 320) * 0.22 + rand(0, 8),
          kind: 'move', pirate: sh, dirx: sol.dirx, diry: sol.diry, power: sol.power
        });
      }
    }

    /* 放置型武器（木箱 / 炸药桶改成点击放置后 mode 不再是 throw，
     * 若不单独处理 AI 会完全闲置它们）。
     * 只在「没有好的投掷方案」时才用：命中时投掷 score 接近 170，
     * 无条件给放置打高分会让 AI 放着桶不用炸弹。 */
    const bestThrow = cand.reduce((m, c) => (c.kind === 'throw' ? Math.max(m, c.score) : m), 0);
    if (bestThrow < 148) {
      if ((inv['barrel'] || 0) > 0) {
        for (const foe of foes) {
          const px = foe.pos.x + (foe.pos.x > G.worldW / 2 ? -74 : 74);
          cand.push({
            score: 150 + rand(0, 8), kind: 'place', weapon: 'barrel',
            pirate: this.nearest(mine, foe), x: px
          });
        }
      }
      if ((inv['crate'] || 0) > 0 && bestThrow < 110) {
        // 木箱本身没有伤害，只在自己人被压制时当掩体，门槛更低
        for (const sh of mine) {
          const exposed = foes.some(f => Math.abs(f.pos.x - sh.pos.x) < 300);
          if (!exposed) continue;
          cand.push({
            score: 96 + rand(0, 8), kind: 'place', weapon: 'crate',
            pirate: sh, x: sh.pos.x + (sh.pos.x > G.worldW / 2 ? -52 : 52)
          });
        }
      }
    }

    if (!cand.length) {
      const p = pick(mine);
      return { kind: 'move', pirate: p, dirx: pick([-1, 1]) * rand(0.3, 0.8), diry: -rand(0.4, 0.9), power: rand(0.3, 0.6) };
    }
    cand.sort((a, b) => b.score - a.score);
    const chosen = cand[0];
    return Object.assign({}, chosen, this.noise(chosen));
  },

  nearest(list, ref) {
    let best = null, bd = 1e9;
    for (const p of list) {
      const d = dist(p.pos.x, p.pos.y, ref.pos.x, ref.pos.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
};
