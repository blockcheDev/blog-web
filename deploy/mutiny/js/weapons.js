'use strict';
/* =========================================================================
 * weapons.js : 12 种武器
 * ========================================================================= */
const Weapons = {
  /* 弹体物理参数：实际生成（use）与弹道预测（Ballistics）共用同一份，
   * 避免「预测用的参数」和「真实生成的参数」两处不一致导致玩家瞄准落空。 */
  SPEC: {
    bomb: { r: 9, fuse: 2.8, dmg: 34, radius: 92, force: 560, restitution: 0.24 },
    boulder: {
      r: 38, fuse: 24, dmg: 40, restitution: 0.05,
      friction: 0.08, frictionStatic: 0.02, density: 0.0075,
      frictionAir: 0.0005, sleepThreshold: 120
    },
    cluster: { r: 10, fuse: 2.2, dmg: 22, radius: 78, force: 400, restitution: 0.3 },
    molotov: { r: 8, fuse: 3.4, restitution: 0.05 },
    // 弹性/弹跳次数下调：0.72 会让香蕉即使正中目标也一路弹飞出去
    banana: { r: 9, fuse: 4.6, maxBounces: 2, dmg: 48, radius: 128, force: 760, restitution: 0.42, friction: 0.2 },
    // gs: 降落伞受重力大幅削弱，才能真正「飘」下来给玩家留出鼠标牵引的时间
    parachute: { r: 9, fuse: 9, dmg: 44, radius: 106, force: 580, chute: true, restitution: 0.1, gs: 0.78 },
    crate: { propW: 38, propH: 38, fuse: 30, restitution: 0.04, friction: 0.85 },
    barrel: { propW: 34, propH: 42, fuse: 30, dmg: 58, radius: 150, force: 880, restitution: 0.05, friction: 0.8 },
    voodoo: { r: 9, fuse: 3.6, dmg: 10, restitution: 0.2 },
    anchor: { r: 36, fuse: 6, dmg: 46, radius: 118, force: 470, restitution: 0.02, density: 0.02, frictionAir: 0.001, rolling: false, vy: 240, gs: 1.5 }
  },

  /** 供 Ballistics 使用的弹道参数（与 SPEC 同源） */
  ballisticOpt(G, id, extra) {
    const s = this.SPEC[id];
    if (!s) return Object.assign({ maxT: 3 }, extra || {});
    return Object.assign({
      fuse: s.fuse !== undefined ? s.fuse : 3,
      frictionAir: s.frictionAir !== undefined ? s.frictionAir : 0.004,
      gs: s.gs !== undefined ? s.gs : 1,
      chute: !!s.chute,
      wind: s.chute ? G.wind : 0,
      radius: s.r || ((s.propW || 0) / 2),   // 弹体碰撞半径（注意不是爆炸半径）
      restitution: s.restitution || 0,
      maxBounces: s.maxBounces || 0,
      maxT: 6
    }, extra || {});
  },

  defs: [
    // ammo = 每名海盗的开局数量。强力武器开局为 0，只能从空投宝箱拿到。
    { id: 'bomb', name: '基础炸弹', ammo: Infinity, mode: 'throw', speed: 1150, desc: '标准抛物线，触地爆炸' },
    { id: 'boulder', name: '大滚石', ammo: 0, mode: 'throw', speed: 820, desc: '落地持续前滚，停下后留在场上' },
    { id: 'cluster', name: '连环炸药包', ammo: 0, mode: 'throw', speed: 1080, desc: '分裂 5 枚子弹药' },
    { id: 'molotov', name: '燃烧瓶', ammo: 0, mode: 'throw', speed: 1020, desc: '地面持续燃烧区' },
    { id: 'banana', name: '香蕉手雷', ammo: 0, mode: 'throw', speed: 1060, desc: '连续弹跳，点击引爆' },
    { id: 'parachute', name: '降落伞炸弹', ammo: 0, mode: 'throw', speed: 1080, desc: '缓降飘落，点击两侧扇风' },
    // place：不是投掷，而是点击地图任意处直接生成、随重力落下
    { id: 'crate', name: '防御木箱', ammo: 0, mode: 'place', place: 3, speed: 0, desc: '点击放置 ×3，可堆叠搭桥' },
    { id: 'barrel', name: '炸药桶', ammo: 0, mode: 'place', place: 2, speed: 0, desc: '点击放置 ×2，连锁爆炸' },
    { id: 'gull', name: '飞鸟轰炸', ammo: 0, mode: 'summon', speed: 0, desc: '点击指定高度掠过，飞过时连点投弹，每只 5 颗' },
    { id: 'anchor', name: '天降船锚', ammo: 0, mode: 'point', speed: 0, desc: '指定点砸下，留下锚当障碍' },
    { id: 'voodoo', name: '巫毒娃娃', ammo: 0, mode: 'throw', speed: 1020, desc: '悬停敌人锁定，娃娃落点即牵引' },
    { id: 'wave', name: '巨浪海啸', ammo: 0, mode: 'instant', speed: 0, desc: '低地势全场重创冲刷' }
  ],
  byId(id) { return this.defs.find(d => d.id === id); },
  startAmmo() { const a = {}; for (const d of this.defs) a[d.id] = d.ammo; return a; },
  randomSupply() {
    const pool = this.defs.filter(d => d.ammo !== Infinity);
    const w = pick(pool);
    return { id: w.id, n: w.id === 'wave' ? 1 : randInt(1, 2) };
  },

  /** 出手点（统一供弹道解算与实际投掷使用） */
  spawnPos(p, dx, dy, shotR) {
    let ox = p.pos.x + dx * (p.r + 12);
    let oy = p.pos.y - 14 + dy * (p.r + 12);
    const blocked = (x, y) => shotR ? Phys.circleSolid(x, y, shotR) : Phys.solid(x, y);
    for (let i = 0; i < 12 && blocked(ox, oy); i++) oy -= 9;
    return { x: ox, y: oy };
  },

  use(G, p, id, dx, dy, power) {
    const def = this.byId(id);
    if (!def) return false;
    const speed = def.speed * (0.36 + 0.64 * power);
    const specR = (this.SPEC[id] && this.SPEC[id].r) || 0;
    const sp = this.spawnPos(p, dx, dy, specR);
    const mk = (type, opt) => {
      opt.team = p.team; opt.owner = p;
      opt.vx = dx * speed; opt.vy = dy * speed;
      const s = new Shot(type, sp.x, sp.y, opt);
      Phys.add(s.body);
      G.shots.push(s);
      return s;
    };

    switch (id) {
      case 'bomb':
        mk('bomb', this.SPEC.bomb); SFX.throwW(); break;
      case 'boulder':
        mk('boulder', this.SPEC.boulder); SFX.throwW(); break;
      case 'cluster':
        mk('cluster', this.SPEC.cluster); SFX.throwW(); break;
      case 'molotov':
        mk('molotov', this.SPEC.molotov); SFX.throwW(); break;
      case 'banana':
        mk('banana', this.SPEC.banana); SFX.throwW(); break;
      case 'parachute':
        mk('parachute', this.SPEC.parachute); SFX.throwW(); break;
      case 'crate':
        mk('crate', this.SPEC.crate); SFX.throwW(); break;
      case 'barrel':
        mk('barrel', this.SPEC.barrel); SFX.throwW(); break;
      case 'gull':
        G.birds.push(new Seagull(p.team, dx >= 0 ? 1 : -1, G.gullTargetY)); SFX.seagull(); break;
      case 'anchor': {
        const tx = clamp(G.anchorTargetX !== null ? G.anchorTargetX : p.pos.x + dx * 220, 40, G.worldW - 40);
        const s = new Shot('anchor', tx, -90, Object.assign({}, this.SPEC.anchor, { team: p.team, owner: p }));
        s.body.gravityScale = this.SPEC.anchor.gs;
        Phys.add(s.body); G.shots.push(s);
        SFX.anchor(); break;
      }
      case 'voodoo':
        // 诅咒位移走 applyVoodoo 的「出手点 → 落点」实际位移，不记录抛掷参数
        mk('voodoo', Object.assign({}, this.SPEC.voodoo, { target: G.voodooTarget }));
        SFX.voodoo(); break;
      case 'wave':
        G.waves.push(new TidalWave(p.team)); break;
    }
    return true;
  },

  /** 放置型道具：就在点击的位置出现，然后随重力自然落下（不是投掷，也不是从天上掉） */
  place(G, id, x, y, team) {
    const spec = this.SPEC[id];
    if (!spec) return null;
    // clamp 对 NaN 无效（Math.min/Math.max 遇 NaN 一律返回 NaN），
    // 脏坐标会一路带进刚体位置，整个物理世界随之被污染成 NaN。这里先兜住。
    if (!isFinite(x)) x = G.worldW / 2;
    if (!isFinite(y)) y = G.waterY - 300;
    const px = clamp(x, 30, G.worldW - 30);
    let py = clamp(y, -30, G.worldH - 60);
    // 点在地形内部时向上找空位，否则会卡在山体里
    const half = Math.max(spec.propW || 38, spec.propH || 38) / 2;
    for (let i = 0; i < 40 && Phys.solid(px, py); i++) py -= half * 0.7;
    const s = new Shot(id, px, py, Object.assign({}, spec, { team: team }));
    Phys.add(s.body);
    G.shots.push(s);
    SFX.throwW();
    return s;
  }
};
