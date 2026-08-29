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

  /** 模拟弹道：统一走 Ballistics，与投掷物真实物理、玩家看到的预测线完全一致
   *  keepPts:false —— 搜索只看落点与最近距离，从不看中间轨迹，
   *  关掉后每次 search 少分配约 3 万个点对象（对决策结果零影响）。 */
  sim(G, sx, sy, vx, vy, opt, target, maxT) {
    /* 直接改写 opt，而不是每次 Object.assign 出一个新对象：一次决策要跑 1.2 万次，
     * 每次 new 一个十来个字段的对象纯属 GC 压力（实测 GC 占 5.2%）。
     * 唯一的调用方 search() 传的都是自己刚建好的临时 bopt，改写没有副作用。
     * 合并的语义与原来一致 —— target/maxT/keepPts 三个键同样以这里的值为准。 */
    const o = opt || {};
    o.target = target; o.maxT = maxT || 5; o.keepPts = false;
    const r = Ballistics.sim(G, sx, sy, vx, vy, o);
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
    const specR = weaponId && Weapons.SPEC[weaponId] && Weapons.SPEC[weaponId].r;
    const o = weaponId
      ? Weapons.spawnPos(shooter, ddx / dl, ddy / dl, specR)
      : { x: shooter.pos.x, y: shooter.pos.y };

    // 走位要用角色自身的空气阻力与半径，否则解算出的落点和实际不一致
    const bopt = weaponId
      ? Weapons.ballisticOpt(G, weaponId, { maxT: 6, step: 1 / 40 })
      // slide: 与 render.js 走位预测保持一致 —— 擦墙不等于落地，
      // 否则 AI 会以为这一跳稳稳落在坡上，实际贴着墙掉进海里。
      : { maxT: 6, step: 1 / 40, frictionAir: shooter.body.frictionAir, radius: shooter.r, slide: true };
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

  /* 爆炸衰减与 game.js explode() 同一公式。molotov 没有 SPEC.dmg，
   * 按火区几跳估算；cluster 主爆偏弱，补一截子弹药期望。 */
  _blastSpec(id) {
    const s = Weapons.SPEC[id] || {};
    if (id === 'molotov') return { radius: 64, dmg: 28 };
    if (id === 'boulder') return { radius: (s.r || 38) + 12, dmg: s.dmg || 40 };
    if (id === 'voodoo') return { radius: 22, dmg: 10 };
    return { radius: s.radius || 0, dmg: (s.dmg || 0) + (id === 'cluster' ? 18 : 0) };
  },

  /** 落点打到敌群值多少：斩杀 > 同一爆里多人 > 削残血。距离本身不加分。 */
  blastScore(land, foes, id) {
    const spec = this._blastSpec(id);
    if (!spec.radius || !land) return 0;
    let hits = 0, score = 0;
    for (let i = 0; i < foes.length; i++) {
      const f = foes[i];
      const d = dist(f.pos.x, f.pos.y, land.x, land.y);
      const reach = spec.radius + f.r;
      if (d >= reach) continue;
      const dealt = spec.dmg * clamp(1 - d / reach, 0.2, 1);
      hits++;
      if (dealt >= f.hp - 0.5) score += 56;            // 这发能收掉
      else {
        score += Math.min(dealt, 46) * 0.5;
        if (f.hp <= 36) score += 14;                   // 残血，值得补
      }
    }
    if (hits >= 2) score += (hits - 1) * 28;           // 群伤
    return score;
  },

  /** 走位 / 海鸥该盯谁：残血、扎堆、临海。不是离自己最近的那个。 */
  focusFoe(G, foes) {
    let best = foes[0], bestV = -1e9;
    for (let i = 0; i < foes.length; i++) {
      const f = foes[i];
      let v = (f.hp <= 34) ? 44 : (f.hp <= 48 ? 28 : (100 - f.hp) * 0.12);
      if (f.pos.y > G.waterY - 190) v += 16;
      for (let j = 0; j < foes.length; j++) {
        if (i !== j && dist(f.pos.x, f.pos.y, foes[j].pos.x, foes[j].pos.y) < 120) v += 24;
      }
      if (v > bestV) { bestV = v; best = f; }
    }
    return best;
  },

  /** 最大一伙敌人的几何中心。AoE 应对准堆心，而不是堆边那一个人。 */
  clusterCenter(foes, radius) {
    let best = null, n = 1;
    for (let i = 0; i < foes.length; i++) {
      let sx = 0, sy = 0, c = 0;
      for (let j = 0; j < foes.length; j++) {
        if (dist(foes[i].pos.x, foes[i].pos.y, foes[j].pos.x, foes[j].pos.y) < radius) {
          sx += foes[j].pos.x; sy += foes[j].pos.y; c++;
        }
      }
      if (c > n) { n = c; best = { x: sx / c, y: sy / c }; }
    }
    return best;
  },

  plan(G, team, opts) {
    opts = opts || {};
    let mine = G.pirates.filter(p => p.team === team && !p.dead);
    const foes = G.pirates.filter(p => p.team !== team && !p.dead);
    if (!mine.length || !foes.length) return null;
    if (opts.pirate) {
      if (opts.pirate.dead || opts.pirate.team !== team) return null;
      mine = mine.filter(p => p === opts.pirate);
      if (!mine.length) return null;
    }
    const has = (p, id) => ((p.inventory && p.inventory[id]) || 0) > 0;
    const holders = (id) => mine.filter(p => has(p, id));
    const cand = [];

    /* 1. 投掷：每个还活着的敌人都要解，不能按「离我最近的两个」裁掉。
     *    最近的不一定值得打 —— 远处残血能斩杀、三个人挤一堆一次炸完，都更优。
     *    距离只进 search 的命中项；战术分看落点（斩杀 / 群伤 / 残血）。 */
    const scoreThrow = (sh, aim, def, sol) => {
      let score = 170 - Math.min(sol.res.minD, 170);
      if (sol.res.water) score -= 240;
      if (def.id === 'bomb') score += 6;
      if (def.id === 'cluster') score += 11;
      if (def.id === 'banana') score += 13;
      if (def.id === 'molotov') score += 5;
      if (def.id === 'voodoo') score -= 34;
      if (def.id === 'parachute') score -= 22;
      if (def.id === 'boulder') score += 4;
      if (aim.y > G.waterY - 190) score += 24;
      const landPt = sol.res.land || aim;
      score += this.blastScore(landPt, foes, def.id);
      const blast = (Weapons.SPEC[def.id] && Weapons.SPEC[def.id].radius) || 90;
      for (const m of mine) {
        if (m === sh) continue;
        if (dist(m.pos.x, m.pos.y, aim.x, aim.y) < 100) score -= 60;
        // 注：试过再加一层「队友在水边就额外重罚」，结果对局从 109 回合涨到
        // 120 回合、误伤反而升到 10.9% —— 过度保守会让 AI 选到更差的方案，故不采用。
        if (dist(m.pos.x, m.pos.y, landPt.x, landPt.y) < blast * 0.8) score -= 110;
      }
      if (dist(sh.pos.x, sh.pos.y, aim.x, aim.y) < 80) score -= 45;
      if (dist(sh.pos.x, sh.pos.y, landPt.x, landPt.y) < blast * 0.8) score -= 85;
      cand.push({ score, kind: 'throw', weapon: def.id, pirate: sh, dirx: sol.dirx, diry: sol.diry, power: sol.power });
    };

    for (const sh of mine) {
      for (const foe of foes) {
        for (const def of Weapons.defs) {
          if (def.mode !== 'throw') continue;
          if (!has(sh, def.id)) continue;
          const sol = this.search(G, sh, foe.pos, pw => def.speed * (0.36 + 0.64 * pw), def.id);
          if (sol) scoreThrow(sh, foe.pos, def, sol);
        }
      }
    }

    /* 堆心多瞄一次：对准堆边那个人，爆炸中心会偏，另一侧吃不满。
     * 只对 AoE，且堆心离已有敌人够远才值得再 search。 */
    const hub = this.clusterCenter(foes, 130);
    if (hub) {
      const AOE = ['bomb', 'cluster', 'banana', 'molotov', 'parachute'];
      const onFoe = foes.some(f => dist(f.pos.x, f.pos.y, hub.x, hub.y) < 28);
      if (!onFoe) {
        for (const sh of mine) {
          for (const def of Weapons.defs) {
            if (!AOE.includes(def.id) || !has(sh, def.id)) continue;
            const sol = this.search(G, sh, hub, pw => def.speed * (0.36 + 0.64 * pw), def.id);
            if (sol) scoreThrow(sh, hub, def, sol);
          }
        }
      }
    }

    /* 2. 船锚（目标上方无遮挡） */
    const anchors = holders('anchor');
    if (anchors.length) {
      for (const foe of foes) {
        const sh = this.nearest(anchors, foe);
        if (Phys.blocked(foe.pos.x, foe.pos.y - 30, foe.pos.x, 20)) continue;
        cand.push({
          score: 108 + this.blastScore(foe.pos, foes, 'anchor'),
          kind: 'throw', weapon: 'anchor', pirate: sh, dirx: 0, diry: -1, power: 1, anchorX: foe.pos.x
        });
      }
    }

    /* 3. 巫毒（只用于把真正站在水边的敌人推下海） */
    const voodoos = holders('voodoo');
    if (voodoos.length) {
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
        const sh = this.nearest(voodoos, foe);
        cand.push({
          score: 150 + Math.min(60, bestGap / 6), kind: 'throw', weapon: 'voodoo', pirate: sh,
          dirx: dir * 0.9, diry: -0.42, power: rand(0.75, 0.95), voodoo: foe
        });
      }
    }

    /* 4. 海鸥：只需 dirx 的正负 —— weapons.js 里是 new Seagull(team, dx >= 0 ? 1 : -1)，
     *    海鸥从场外那一侧飞进来并横穿全场，所以「朝敌人飞」是错的判据，
     *    真正要优化的是「从离敌人更近的那侧入场」，才能早点飞到敌人头顶。
     *    原本写死 dirx:1（永远从左入场）—— 当前 AI 只当蓝方（敌人在左）恰好没错，
     *    换红方 AI 就会从自家头顶进场、白白多飞半张地图。 */
    const gulls = holders('gull');
    if (gulls.length && chance(0.6)) {
      const focus = this.focusFoe(G, foes);
      let clump = 0;
      for (const f of foes) if (Math.abs(f.pos.x - focus.pos.x) < 90) clump++;
      if (clump >= 2 || focus.hp <= 40 || foes.length >= 2) {
        const sh = this.nearest(gulls, focus);
        cand.push({
          score: 88 + clump * 16 + (focus.hp <= 40 ? 22 : 0),
          kind: 'throw', weapon: 'gull', pirate: sh,
          dirx: focus.pos.x < sh.pos.x ? 1 : -1, diry: -0.4, power: 1,
          gullY: clamp(focus.pos.y - 90, 50, G.waterY - 80)
        });
      }
    }

    /* 5. 海啸：全场 AoE，不分敌我，所以收益判据必须同时看「打死谁」
     *    只数「射程内人数」会误判 —— 实测出现过一次海啸淹死 1 个残血友军、
     *    对 4 个敌人打了 192 点却 0 击杀，旧判据(4>1)照样认为划算。
     *    海啸固定 48 伤害，因此「hp <= 48」即视为会被打死。 */
    const waves = holders('wave');
    if (waves.length) {
      const TH = G.waterY - 270;
      const WAVE_DMG = 48;
      const low = foes.filter(f => f.pos.y > TH);
      const myLow = mine.filter(f => f.pos.y > TH);
      const foeKill = low.filter(f => f.hp <= WAVE_DMG).length;
      const myKill = myLow.filter(f => f.hp <= WAVE_DMG).length;
      // 硬门槛：绝不放一个「淹死自己人比敌人多」的海啸
      if (low.length >= 1 && low.length > myLow.length && myKill <= foeKill) {
        cand.push({
          score: 136 + low.length * 24 - myLow.length * 44
                 + foeKill * 42 - myKill * 66,
          kind: 'throw', weapon: 'wave', pirate: waves[0], dirx: 0, diry: -1, power: 1
        });
      }
    }

    /* 6. 走位：朝战术价值最高的人靠（残血 / 扎堆 / 临海），不是离自己最近的。
     *    仍要求这一跳真的拉近，否则残局会互相挪远永远打不完。
     *    跳完后的补枪阶段禁止再跳（每回合最多一跳）。 */
    if (!opts.noMove) {
      const focus = this.focusFoe(G, foes);
      for (const sh of mine) {
        const nd = Math.abs(focus.pos.x - sh.pos.x);
        const sgn = Math.sign(focus.pos.x - sh.pos.x) || 1;
        for (const off of [110, 170, 240]) {
          const tgt = { x: focus.pos.x - sgn * off, y: focus.pos.y - 12 };
          const sol = this.search(G, sh, tgt, pw => Pirate.flingSpeed(pw), null);
          if (!sol || sol.res.water) continue;
          const landX = sol.res.land ? sol.res.land.x : sh.pos.x;
          const gain = nd - Math.abs(focus.pos.x - landX);
          if (gain < 20) continue;
          cand.push({
            score: 62 + Math.min(gain, 320) * 0.22 + rand(0, 8),
            kind: 'move', pirate: sh, dirx: sol.dirx, diry: sol.diry, power: sol.power
          });
        }
      }
    }

    /* 放置型武器（木箱 / 炸药桶改成点击放置后 mode 不再是 throw，
     * 若不单独处理 AI 会完全闲置它们）。
     * 只在「没有好的投掷方案」时才用：命中时投掷 score 接近 170，
     * 无条件给放置打高分会让 AI 放着桶不用炸弹。 */
    const bestThrow = cand.reduce((m, c) => (c.kind === 'throw' ? Math.max(m, c.score) : m), 0);
    if (bestThrow < 148) {
      const barrels = holders('barrel');
      if (barrels.length) {
        const mark = this.focusFoe(G, foes);
        const px = mark.pos.x + (mark.pos.x > G.worldW / 2 ? -74 : 74);
        cand.push({
          score: 150 + this.blastScore({ x: px, y: mark.pos.y }, foes, 'barrel') * 0.45 + rand(0, 8),
          kind: 'place', weapon: 'barrel',
          pirate: this.nearest(barrels, mark), x: px
        });
      }
    }

    /* 木箱：无伤害，不跟「有没有好枪」绑在一起。被贴身 / 残血时掩体
     * 要能赢过一轮平庸输出（~120），抢不过斩杀（blastScore 会把 throw 抬到 200+）。
     * 箱子挡在自己和威胁之间，不是往地图中心扔。 */
    const crates = holders('crate');
    if (crates.length) {
      const mark = this.focusFoe(G, foes);
      for (const sh of crates) {
        const press = this.cratePressure(G, sh, foes);
        if (press < 18) continue;
        const dir = Math.sign(mark.pos.x - sh.pos.x) || (sh.pos.x > G.worldW / 2 ? -1 : 1);
        cand.push({
          score: 112 + Math.min(press, 62) + rand(0, 6),
          kind: 'place', weapon: 'crate',
          pirate: sh, x: sh.pos.x + dir * 54
        });
      }
    }

    if (!cand.length) {
      if (opts.noMove) return null;
      const p = pick(mine);
      return { kind: 'move', pirate: p, dirx: pick([-1, 1]) * rand(0.3, 0.8), diry: -rand(0.4, 0.9), power: rand(0.3, 0.6) };
    }
    cand.sort((a, b) => b.score - a.score);
    const chosen = cand[0];
    return Object.assign({}, chosen, this.noise(chosen));
  },

  /** 自己人被压到什么程度：近敌、残血、临海。0 = 没人盯着，不必搭木箱。 */
  cratePressure(G, sh, foes) {
    let close = 0, mid = 0;
    for (let i = 0; i < foes.length; i++) {
      const d = dist(sh.pos.x, sh.pos.y, foes[i].pos.x, foes[i].pos.y);
      if (d < 190) close++;
      else if (d < 320) mid++;
    }
    if (!close && !mid) return 0;
    let p = 0;
    if (close) p += 36 + (close - 1) * 14;
    else p += 16;
    if (sh.hp <= 36) p += 28;
    else if (sh.hp <= 50) p += 14;
    if (sh.pos.y > G.waterY - 190) p += 16;
    return p;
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
