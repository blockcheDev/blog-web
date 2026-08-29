'use strict';
/* =========================================================================
 * maps.js : 可扩展地图系统
 *
 * 加一张新图只需 Maps.add({ ... })，不必改主循环。每张图自己决定：
 *   - 地形 / 出生点（人数 = 出生点数量，左右镜像）
 *   - 开局武器（全员同一套，或按编号发不同背包）
 *   - 回合间随机事件（可空，不写就不掷）
 *
 * 设计约束（所有地图都要守）：
 *  1. 完全左右对称，否则先手/地形会系统性偏袒。
 *  2. 出生点正上方约 300px 内不要放平台，免得开局炸到自己头顶。
 *  3. 两岛之间留海沟，落水必须是真威胁。
 *  4. 两队内侧出生点间距落在基础炸弹射程内（v²/g ≈ 940px），
 *     否则开局互相够不着，AI 只会来回跳。
 * ========================================================================= */

const DEFAULT_CLOUDS = [
  { x: 120, y: 110, s: 1.25, sp: 7 }, { x: 380, y: 200, s: 0.85, sp: 13 },
  { x: 620, y: 70, s: 1.15, sp: 11 }, { x: 880, y: 165, s: 0.75, sp: 15 },
  { x: 1100, y: 90, s: 1.5, sp: 5 }, { x: 1320, y: 190, s: 0.9, sp: 12 },
  { x: 1580, y: 75, s: 1.2, sp: 9 }, { x: 1820, y: 205, s: 0.8, sp: 14 },
  { x: 2020, y: 130, s: 1.35, sp: 6 }
];

/* ----------------------------- 建造工具 ----------------------------- */
function MapKit(map) {
  this.map = map;
  this.W = map.worldW || 2200;
  this.H = map.worldH || 1100;
  this.waterY = map.waterY || 760;
  this.axis = map.axis != null ? map.axis : this.W / 2;
  this.shapes = [];
}

MapKit.prototype.add = function (pts, style) {
  const v = pts.map(p => ({ x: p[0], y: p[1] }));
  if (typeof Phys !== 'undefined' && Phys.add) {
    Phys.add(Phys.staticPoly(v, { friction: 0.95, restitution: 0.04 }));
  }
  this.shapes.push({ pts: v, style: style || 'island' });
  return v;
};

MapKit.prototype.mirrorPts = function (pts) {
  const W = this.W;
  return pts.map(p => [W - p[0], p[1]]).reverse();
};

/** 左岸一块 + 右岸镜像。自身对称的中岛请用 add，不要 pair。 */
MapKit.prototype.pair = function (pts, style) {
  this.add(pts, style);
  this.add(this.mirrorPts(pts), style);
};

MapKit.prototype.plank = function (x, y, w) {
  this.add([[x, y], [x + w, y], [x + w, y + 22], [x, y + 22]], 'wood');
};

MapKit.prototype.plankPair = function (x, y, w) {
  this.plank(x, y, w);
  this.plank(this.W - x - w, y, w);
};

MapKit.prototype.mirrorSpawns = function (red) {
  const W = this.W;
  const blue = red.map(p => ({ x: W - p.x, y: p.y })).reverse();
  return [red, blue];
};

MapKit.prototype.decor = function (opt) {
  opt = opt || {};
  return {
    clouds: opt.clouds || DEFAULT_CLOUDS,
    far: opt.far || [],
    palms: opt.palms || [],
    ship: opt.ship || { x: this.axis, y: this.waterY + 32, s: 0.85 }
  };
};

/* ----------------------------- 注册表 ----------------------------- */
const Maps = {
  list: [],
  byId: {},
  current: null,
  selectedId: 'twin-isles',

  THEME: {
    tropic: {
      id: 'tropic',
      sky: ['#37a8d8', '#6fc9e8', '#a8e0f0', '#cfe9e4', '#f9dcae'],
      sun: '#fff6d0', far: '#3f7fa8',
      sea: ['#4fb0d8', '#2a8cc0', '#1a6796', '#12456f']
    },
    cove: {
      id: 'cove',
      sky: ['#2a86b8', '#4eb4d4', '#8ad4e6', '#c4e8e2', '#f0d8b0'],
      sun: '#fff4c8', far: '#2a6888',
      sea: ['#3aa0c8', '#1f7aa8', '#15587e', '#0d3a58']
    },
    mesa: {
      id: 'mesa',
      sky: ['#7a9cbc', '#c4b090', '#e0c8a0', '#f0d4a8', '#e8b878'],
      sun: '#ffe0a0', far: '#8a6a48',
      sea: ['#3a8898', '#246070', '#184048', '#102028']
    },
    storm: {
      id: 'storm',
      sky: ['#2a4a68', '#3d6a88', '#6a90a8', '#8aa8b8', '#6a8490'],
      sun: '#d0dce8', far: '#2a4a62',
      sea: ['#3a88b0', '#1a5a80', '#124060', '#0a2840']
    },
    dusk: {
      id: 'dusk',
      sky: ['#c45a3a', '#e88850', '#f0b070', '#f8d090', '#f8c080'],
      sun: '#ffd090', far: '#8a4a40',
      sea: ['#d07850', '#8a4838', '#5a2830', '#2a1820']
    }
  },

  add(def) {
    if (!def || !def.id) throw new Error('地图缺少 id');
    if (this.byId[def.id]) throw new Error('地图 id 重复: ' + def.id);
    def.worldW = def.worldW || 2200;
    def.worldH = def.worldH || 1100;
    def.waterY = def.waterY || 760;
    def.axis = def.axis != null ? def.axis : def.worldW / 2;
    def.theme = def.theme || this.THEME.tropic;
    def.events = def.events || {};
    this.list.push(def);
    this.byId[def.id] = def;
    if (!this.current) this.current = def;
    return def;
  },

  get(id) { return this.byId[id] || this.list[0]; },

  info(id) {
    const m = this.get(id);
    const kit = new MapKit(m);
    const n = m.spawns(kit)[0].length;
    return { id: m.id, name: m.name, icon: m.icon || '☠', blurb: m.blurb || '', count: n };
  },

  select(id) {
    const m = this.get(id);
    this.selectedId = m.id;
    this.current = m;
    try { localStorage.setItem('mutiny.map', m.id); } catch (e) { /* 隐私模式 */ }
    if (typeof Render !== 'undefined' && Render.onMapChange) Render.onMapChange();
    return m;
  },

  /** 开局采用。之后 Terrain / G 都读 current。 */
  use(id) {
    this.current = this.get(id || this.selectedId);
    this.selectedId = this.current.id;
    return this.current;
  },

  /** 某名海盗的开局背包：基础弹药 + 地图覆盖。 */
  ammoFor(team, index) {
    const a = Weapons.startAmmo();
    const m = this.current;
    if (!m) return a;
    let extra = null;
    if (typeof m.loadoutFor === 'function') extra = m.loadoutFor(team, index);
    else if (m.loadouts && m.loadouts[index]) extra = m.loadouts[index];
    else if (m.loadout) extra = m.loadout;
    if (extra) {
      for (const k of Object.keys(extra)) a[k] = extra[k];
    }
    return a;
  },

  groundY(x) {
    const y0 = Math.max(60, (G.waterY || 760) - 560);
    const y1 = G.waterY || 760;
    for (let y = y0; y < y1; y += 3) if (Phys.solid(x, y)) return y;
    return -1;
  }
};

/* 读上次选的图。无效 id 就回落到第一张。 */
try {
  const saved = localStorage.getItem('mutiny.map');
  if (saved) Maps.selectedId = saved;
} catch (e) { /* ignore */ }

/* ----------------------------- 随机事件 -----------------------------
 * 每回合最多触发一件。破坏性事件（海啸 / 流星 / 野海鸥）会先演完再让
 * 下一名玩家瞄准，避免「正在拉弓却被砸中」。空投、阵风、地火不打断。
 * 某张图 events.extra 留空 = 只有空投，和旧版行为一致。
 * ------------------------------------------------------------------- */
const MapEvents = {
  defs: {
    gust: {
      chance: 0.14,
      wreck: false,
      run(G) {
        G.windScale = 2.35;
        G.windBoostTurns = 2;
        return { title: '狂风骤起!', sub: '风力加大，降落伞和弹道都会被吹偏', color: '#cfe9ff', block: false };
      }
    },
    ember: {
      chance: 0.18,
      wreck: false,
      run(G) {
        let n = 0;
        for (let i = 0; i < 18 && n < 2; i++) {
          const x = rand(240, G.worldW - 240);
          const y = Maps.groundY(x);
          if (y < 0 || y > G.waterY - 20) continue;
          let near = false;
          for (const p of G.pirates) {
            if (!p.dead && dist(p.pos.x, p.pos.y, x, y) < 90) { near = true; break; }
          }
          if (near) continue;
          G.addFire(x, y - 6, rand(48, 70), rand(10, 16));
          n++;
        }
        if (!n) return null;
        return { title: '岩缝喷火!', sub: '地面燃起火带 — 别站上去', color: C.fire2, block: false };
      }
    },
    gull: {
      chance: 0.14,
      wreck: true,
      run(G) {
        const dir = chance(0.5) ? 1 : -1;
        const b = new Seagull(-1, dir, rand(88, 210));
        b.wild = true;
        G.birds.push(b);
        SFX.seagull();
        return { title: '野海鸥来袭!', sub: '它会朝人多的地方扔炸弹', color: C.gold, block: true };
      }
    },
    surge: {
      chance: 0.08,
      wreck: true,
      run(G) {
        G.waves.push(new TidalWave(-1));
        return { title: '暗涌来袭!', sub: '低处的人会被巨浪冲走', color: '#7fd0ea', block: true };
      }
    },
    rocks: {
      chance: 0.10,
      wreck: true,
      run(G) {
        const n = randInt(2, 3);
        for (let i = 0; i < n; i++) {
          const x = rand(260, G.worldW - 260);
          const s = new Shot('bomb', x, -40 - i * 36, Object.assign({}, Weapons.SPEC.bomb, {
            fuse: rand(2.4, 3.4), vx: rand(-50, 50), vy: 80
          }));
          Phys.add(s.body);
          G.shots.push(s);
        }
        SFX.horn();
        return { title: '流星坠石!', sub: '天上砸下来炸弹 — 看好落点', color: C.fire2, block: true };
      }
    }
  },

  /** 残局别用毁灭性事件收掉最后一个人，那不像天气，像裁判作弊。 */
  canWreck(G) {
    if (G.turnNo <= 2) return false;
    if (G.turnNo >= TURN_WARN) return false;
    const a0 = G.piratesOf(0).filter(p => !p.dead).length;
    const a1 = G.piratesOf(1).filter(p => !p.dead).length;
    return a0 >= 2 && a1 >= 2;
  },

  try(G) {
    const m = Maps.current;
    const ev = (m && m.events) || {};
    const extras = ev.extra || [];
    const skipWreck = !!G.lastEventBlock;
    G.lastEventBlock = false;
    if (extras.length && G.turnNo > 2) {
      const wreckOk = this.canWreck(G) && !skipWreck;
      const pool = extras.filter(id => {
        const d = this.defs[id];
        if (!d) return false;
        if (d.wreck && !wreckOk) return false;
        return true;
      });
      for (let i = 0; i < pool.length; i++) {
        const d = this.defs[pool[i]];
        if (!chance(d.chance)) continue;
        const info = d.run(G);
        if (!info) continue;
        G.lastEventId = pool[i];
        G.lastEventBlock = !!info.block;
        return info;
      }
    }
    if (G.tryDropChest()) {
      return { title: '空投补给!', sub: '宝箱正在降落 — 让海盗去拾取', color: C.gold, block: false };
    }
    return null;
  }
};

/* =========================================================================
 * 地图定义
 * ========================================================================= */

Maps.add({
  id: 'twin-isles',
  name: '双岛对峙',
  icon: '⚔',
  blurb: '4v4 · 经典对阵，开局只有炸弹',
  theme: Maps.THEME.tropic,
  events: { chestChance: 0.55, chestMax: 2 },
  build(kit) {
    kit.pair([[300, 1100], [300, 740], [420, 626], [800, 618], [880, 742], [900, 1100]], 'island');
    kit.pair([[560, 562], [800, 562], [820, 618], [560, 622]], 'island');
    kit.pair([[800, 618], [880, 582], [880, 742]], 'island');
    kit.pair([[370, 540], [452, 540], [462, 624], [360, 624]], 'rock');
    kit.add([[980, 1100], [980, 862], [1030, 706], [1170, 706], [1220, 862], [1220, 1100]], 'island');
    kit.add([[1070, 628], [1130, 628], [1136, 702], [1064, 702]], 'rock');
    kit.plankPair(380, 300, 180);
    kit.plankPair(380, 200, 220);
    kit.plank(900, 330, 400);
    kit.plank(1020, 500, 160);
    kit.plankPair(840, 120, 200);
  },
  spawns(kit) {
    return kit.mirrorSpawns([
      { x: 590, y: 520 }, { x: 650, y: 520 }, { x: 710, y: 520 }, { x: 770, y: 500 }
    ]);
  },
  decor(kit) {
    return kit.decor({
      far: [
        { x: 310, y: 800, w: 300, h: 140 }, { x: 700, y: 812, w: 220, h: 90 },
        { x: 960, y: 792, w: 280, h: 160 },
        { x: 1280, y: 812, w: 220, h: 90 }, { x: 1590, y: 800, w: 300, h: 140 }
      ],
      palms: [
        { x: 380, y: 742, s: 1.0 }, { x: 830, y: 742, s: 0.85 },
        { x: 1035, y: 862, s: 0.7 }, { x: 1165, y: 862, s: 0.7 },
        { x: 1370, y: 742, s: 0.85 }, { x: 1820, y: 742, s: 1.0 }
      ],
      ship: { x: 1100, y: 792, s: 0.85 }
    });
  }
});

Maps.add({
  id: 'duel-cove',
  name: '决斗石柱',
  icon: '🗡',
  blurb: '2v2 · 两根细塔立在空海里，两人一上一下，开局武器不同',
  theme: Maps.THEME.cove,
  events: { chestChance: 0.72, chestMax: 2 },
  loadouts: [
    { banana: 1, crate: 1 },
    { cluster: 1, barrel: 1 }
  ],
  build(kit) {
    // 细塔身 + 顶上丁字台 + 缝里一层矮台。两人一上一下，不是并排站岗。
    kit.pair([[900, 1100], [908, 500], [922, 438], [988, 436], [1002, 510], [1010, 1100]], 'rock');
    kit.pair([[820, 398], [1010, 398], [1018, 436], [812, 440]], 'rock');
    kit.pair([[988, 538], [1072, 538], [1080, 572], [980, 576]], 'rock');
    kit.plankPair(1010, 398, 20);
    kit.add([[1064, 1100], [1072, 728], [1090, 692], [1110, 692], [1128, 728], [1136, 1100]], 'rock');
  },
  spawns(kit) {
    return kit.mirrorSpawns([
      { x: 880, y: 356 }, { x: 1050, y: 496 }
    ]);
  },
  decor(kit) {
    return kit.decor({
      far: [
        { x: 80, y: 900, w: 140, h: 40 }, { x: 1980, y: 900, w: 140, h: 40 }
      ],
      palms: [],
      ship: { x: 200, y: 880, s: 0.4 }
    });
  }
});

Maps.add({
  id: 'high-mesa',
  name: '悬崖高台',
  icon: '🏔',
  blurb: '3v3 · 三级台阶悬崖，人站在不同高度，中间是深渊',
  theme: Maps.THEME.mesa,
  events: { chestChance: 0.45, chestMax: 2, extra: ['gust'] },
  loadout: { crate: 1 },
  build(kit) {
    // 三层叠上去的台阶，剪影是楼梯不是平顶桌子。中间不放木板。
    kit.pair([[250, 1100], [270, 500], [295, 408], [880, 402], [920, 530], [940, 1100]], 'cliff');
    kit.pair([[250, 510], [268, 330], [292, 264], [700, 258], [735, 370], [755, 510]], 'cliff');
    kit.pair([[250, 340], [268, 188], [292, 132], [500, 128], [540, 230], [560, 340]], 'cliff');
    kit.pair([[198, 360], [278, 360], [286, 392], [190, 396]], 'rock');
  },
  spawns(kit) {
    return kit.mirrorSpawns([
      { x: 390, y: 90 }, { x: 630, y: 222 }, { x: 815, y: 366 }
    ]);
  },
  decor(kit) {
    return kit.decor({
      far: [
        { x: 40, y: 900, w: 180, h: 260 }, { x: 1980, y: 900, w: 180, h: 260 }
      ],
      palms: [],
      ship: { x: 1100, y: 920, s: 0.32 }
    });
  }
});

Maps.add({
  id: 'storm-keys',
  name: '群岛风暴',
  icon: '🌩',
  blurb: '4v4 · 八座高低错落的礁石，跳岛打仗，开局有降落伞',
  theme: Maps.THEME.storm,
  events: { chestChance: 0.40, chestMax: 2, extra: ['gull', 'surge', 'gust'] },
  loadout: { parachute: 1 },
  build(kit) {
    // 每座礁石中间留出水缝，高低差拉开，缩小时也是八个点不是两堵墙。
    kit.pair([[160, 1100], [175, 400], [200, 312], [330, 304], [350, 420], [362, 1100]], 'rock');
    kit.pair([[200, 298], [330, 298], [338, 332], [192, 336]], 'island');
    kit.pair([[440, 1100], [450, 720], [475, 646], [610, 646], [632, 735], [642, 1100]], 'island');
    kit.pair([[720, 1100], [730, 530], [750, 418], [850, 410], [870, 545], [880, 1100]], 'rock');
    kit.pair([[750, 406], [850, 406], [858, 440], [742, 444]], 'island');
    kit.pair([[950, 1100], [958, 640], [972, 556], [1040, 556], [1058, 655], [1068, 1100]], 'island');
  },
  spawns(kit) {
    return kit.mirrorSpawns([
      { x: 265, y: 256 },
      { x: 542, y: 604 },
      { x: 800, y: 364 },
      { x: 1006, y: 514 }
    ]);
  },
  decor(kit) {
    return kit.decor({
      far: [
        { x: 90, y: 880, w: 120, h: 50 }, { x: 480, y: 900, w: 80, h: 30 },
        { x: 1640, y: 900, w: 80, h: 30 }, { x: 1990, y: 880, w: 120, h: 50 }
      ],
      palms: [
        { x: 520, y: 646, s: 0.55 }, { x: 1680, y: 646, s: 0.55 }
      ],
      ship: { x: 1100, y: 800, s: 0.75 }
    });
  }
});

Maps.add({
  id: 'cinder-ridge',
  name: '火山岩脊',
  icon: '🌋',
  blurb: '3v3 · 一座火山，人站在山坡上，开局有燃烧瓶',
  theme: Maps.THEME.dusk,
  events: { chestChance: 0.38, chestMax: 1, extra: ['ember', 'rocks'] },
  loadout: { molotov: 1 },
  build(kit) {
    // 一座山：山脚、半山、近峰三级台。往外掉落海，往里砸顺着坡滑到对面。
    kit.pair([[140, 1100], [165, 760], [250, 700], [480, 628], [530, 720], [550, 1100]], 'lava');
    kit.pair([[460, 628], [560, 500], [760, 458], [800, 560], [820, 628]], 'lava');
    kit.pair([[740, 458], [860, 300], [1000, 298], [1020, 458]], 'lava');
    kit.add([[980, 300], [1040, 130], [1100, 45], [1160, 130], [1220, 300]], 'lava');
    kit.pair([[300, 620], [490, 620], [498, 652], [292, 656]], 'lava');
    kit.pair([[560, 452], [760, 452], [768, 486], [552, 490]], 'lava');
    kit.pair([[860, 288], [1000, 288], [1006, 318], [854, 322]], 'lava');
  },
  spawns(kit) {
    return kit.mirrorSpawns([
      { x: 395, y: 578 }, { x: 660, y: 410 }, { x: 930, y: 246 }
    ]);
  },
  decor(kit) {
    return kit.decor({
      far: [
        { x: 80, y: 900, w: 160, h: 80 }, { x: 1960, y: 900, w: 160, h: 80 }
      ],
      palms: [],
      ship: { x: 180, y: 880, s: 0.32 }
    });
  }
});

if (!Maps.byId[Maps.selectedId]) Maps.selectedId = Maps.list[0].id;
Maps.current = Maps.get(Maps.selectedId);

/* Terrain：旧接口的薄封装，渲染 / 开局继续叫这几个名字即可。 */
const Terrain = {
  get worldW() { return Maps.current.worldW; },
  get worldH() { return Maps.current.worldH; },
  get waterY() { return Maps.current.waterY; },
  get axis() { return Maps.current.axis; },
  build() {
    const m = Maps.current;
    const kit = new MapKit(m);
    m.build(kit);
    return kit.shapes;
  },
  spawns() {
    const m = Maps.current;
    return m.spawns(new MapKit(m));
  },
  decor() {
    const m = Maps.current;
    if (m._decor) return m._decor;
    return (m._decor = m.decor(new MapKit(m)));
  }
};
