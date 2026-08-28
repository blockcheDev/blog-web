'use strict';
/* =========================================================================
 * fx.js : 粒子 / 冲击波 / 飘字 / 烟
 * ========================================================================= */
const FX = {
  parts: [], floaters: [], rings: [], MAX: 1100,

  reset() { this.parts.length = 0; this.floaters.length = 0; this.rings.length = 0; },

  particle(x, y, vx, vy, o = {}) {
    if (this.parts.length >= this.MAX) this.parts.shift();
    this.parts.push({
      x, y, vx, vy,
      life: o.life || 0.6, max: o.life || 0.6,
      size: o.size || 4, color: o.color || '#ffffff',
      grav: o.grav === undefined ? 1000 : o.grav,
      drag: o.drag === undefined ? 0.5 : o.drag,
      glow: !!o.glow, fade: o.fade !== false, water: false,
      shape: o.shape || 'rect'
    });
  },

  explosion(x, y, radius, big) {
    const n = Math.floor(22 + radius * 0.5);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), s = rand(70, 420) * (radius / 100);
      this.particle(x, y, Math.cos(a) * s, Math.sin(a) * s, {
        life: rand(0.28, 0.75), size: rand(4, 9 + radius / 34),
        color: pick(['#fff6d0', '#ffd45c', '#ff8b2a', '#ff4a1a', '#c9341a']),
        grav: rand(180, 720), glow: true
      });
    }
    for (let i = 0; i < n * 0.5; i++) {
      const a = rand(0, TAU), s = rand(20, 160);
      this.particle(x, y, Math.cos(a) * s, Math.sin(a) * s - rand(30, 100), {
        life: rand(0.7, 1.5), size: rand(8, 18), color: pick(['#6b7280', '#8b95a3', '#4b5563']), grav: -90, drag: 1.5
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = rand(0, TAU), s = rand(180, 480);
      this.particle(x, y, Math.cos(a) * s, Math.sin(a) * s, {
        life: rand(0.5, 1.1), size: rand(3, 6), color: pick(['#a06a33', '#6d4522', '#c08a4a']), grav: 1300
      });
    }
    this.ring(x, y, radius * 1.15, 0.34, '#fff6d0');
    if (big) this.ring(x, y, radius * 1.7, 0.5, '#ff8b2a');
    this.ring(x, y, radius * 0.6, 0.22, '#ffffff');
  },

  ring(x, y, r, life, color) { this.rings.push({ x, y, r0: 8, r1: r, life, max: life, color }); },

  splash(x, y, p = 1) {
    for (let i = 0; i < 30 * p; i++) {
      const a = rand(-Math.PI * 0.88, -Math.PI * 0.12);
      const s = rand(90, 380) * p;
      this.particle(x + rand(-16, 16), y, Math.cos(a) * s, Math.sin(a) * s, {
        life: rand(0.4, 0.95), size: rand(4, 8),
        color: pick(['#eafaff', '#7fd0ea', '#48a8d8', '#ffffff']), grav: 1200, drag: 0.3
      });
    }
    this.ring(x, y, 70 * p, 0.42, '#eafaff');
  },

  flame(x, y) {
    this.particle(x + rand(-8, 8), y + rand(-5, 5), rand(-30, 30), -rand(70, 200), {
      life: rand(0.3, 0.75), size: rand(5, 11),
      color: pick(['#ff4a1a', '#ff8b2a', '#ffd45c', '#fff6d0']), grav: -200, drag: 1.1, glow: true
    });
  },
  smoke(x, y) {
    this.particle(x + rand(-7, 7), y, rand(-24, 24), -rand(24, 80), {
      life: rand(0.6, 1.3), size: rand(7, 14), color: pick(['#7a8595', '#93a0b0', '#5f6b7a']), grav: -90, drag: 1.4
    });
  },
  dust(x, y, n) {
    for (let i = 0; i < (n || 7); i++) {
      this.particle(x + rand(-10, 10), y, rand(-90, 90), -rand(10, 90), {
        life: rand(0.22, 0.55), size: rand(3, 6),
        color: pick(['#f2dca8', '#d3ae6f', '#f6e7bd']), grav: 300, drag: 2
      });
    }
  },
  /** 扇风的气流：dir 为风吹的方向(+1 向右 / -1 向左)，画成横向掠过的细长气流 */
  wind(x, y, dir) {
    this.particle(x, y, dir * rand(220, 420), rand(-24, 24), {
      life: rand(0.18, 0.38), size: rand(2, 3.4),
      color: pick(['#eafaff', '#ffffff', '#cfeaf5']), grav: 0, drag: 0.6
    });
  },
  blood(x, y, color) {
    for (let i = 0; i < 12; i++) {
      const a = rand(0, TAU), s = rand(50, 260);
      this.particle(x, y, Math.cos(a) * s, Math.sin(a) * s, {
        life: rand(0.3, 0.75), size: rand(3, 6), color: color || '#ee5340', grav: 1000
      });
    }
  },
  feathers(x, y) {
    for (let i = 0; i < 12; i++) {
      const a = rand(0, TAU), s = rand(40, 170);
      this.particle(x, y, Math.cos(a) * s, Math.sin(a) * s, {
        life: rand(0.8, 1.6), size: rand(3, 5), color: '#ffffff', grav: 140, drag: 2
      });
    }
  },
  sparkle(x, y, color) {
    for (let i = 0; i < 16; i++) {
      const a = rand(0, TAU), s = rand(50, 240);
      this.particle(x, y, Math.cos(a) * s, Math.sin(a) * s - 50, {
        life: rand(0.35, 0.85), size: rand(3, 6), color: color || '#ffd45c', grav: 320, glow: true
      });
    }
  },
  float(x, y, str, color, size) {
    this.floaters.push({ x, y, text: str, color: color || '#fff', life: 1.15, max: 1.15, size: size || 22, vy: -52 });
  },

  update(dt, waterY) {
    const ps = this.parts;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.life -= dt;
      if (p.life <= 0) { ps.splice(i, 1); continue; }
      p.vy += p.grav * dt;
      if (p.drag) { const d = Math.max(0, 1 - p.drag * dt); p.vx *= d; p.vy *= d; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (waterY !== undefined && p.y > waterY && !p.water) { p.water = true; p.vy *= -0.22; p.vx *= 0.4; if (p.life > 0.22) p.life = 0.22; }
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.life -= dt; f.y += f.vy * dt; f.vy *= (1 - 1.5 * dt);
      if (f.life <= 0) this.floaters.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
  }
};
