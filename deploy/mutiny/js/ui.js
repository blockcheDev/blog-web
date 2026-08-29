'use strict';
/* =========================================================================
 * ui.js : 主菜单 / 选图 / 结算界面
 * ========================================================================= */
const UI = {
  el: {},
  init() {
    this.el.overlay = document.getElementById('overlay');
    this.el.menu = document.getElementById('menu');
    this.el.over = document.getElementById('gameover');
    this.el.pause = document.getElementById('pause');
    this.el.pauseSub = document.getElementById('pause-sub');
    this.el.mapselect = document.getElementById('mapselect');
    this.el.help = document.getElementById('help');
    this.el.hudBtn = document.getElementById('btn-hud-menu');
    this.el.overTitle = document.getElementById('over-title');
    this.el.overSub = document.getElementById('over-sub');
    this.el.mapTitle = document.getElementById('map-title');
    this.el.mapBlurb = document.getElementById('map-blurb');
    this.el.mapMode = document.getElementById('map-mode');
    this.buildMapDock();
    document.getElementById('btn-sp').onclick = () => { SFX.init(); SFX.resume(); SFX.click(); this.showMapSelect('sp'); };
    document.getElementById('btn-local').onclick = () => { SFX.init(); SFX.resume(); SFX.click(); this.showMapSelect('local'); };
    document.getElementById('btn-help').onclick = () => { this.el.help.classList.toggle('hidden'); SFX.click(); };
    document.getElementById('btn-again').onclick = () => this.restart();
    document.getElementById('btn-menu').onclick = () => this.showMenu();
    document.getElementById('btn-resume').onclick = () => { SFX.click(); G.resumeGame(); };
    document.getElementById('btn-leave').onclick = () => { SFX.click(); this.showMenu(); };
    const back = document.getElementById('btn-map-back');
    const go = document.getElementById('btn-map-go');
    if (back) back.onclick = () => { SFX.click(); this.showMenu(); };
    if (go) go.onclick = () => { SFX.click(); this.confirmMap(); };
    if (this.el.hudBtn) this.el.hudBtn.onclick = () => { SFX.init(); SFX.click(); G.pauseGame(); };
    this.showMenu();
  },
  buildMapDock() {
    const box = document.getElementById('map-dock');
    if (!box || typeof Maps === 'undefined') return;
    box.innerHTML = '';
    for (const m of Maps.list) {
      const info = Maps.info(m.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-tab' + (m.id === Maps.selectedId ? ' on' : '');
      btn.dataset.id = m.id;
      btn.innerHTML = '<span class="n"><span class="i">' + (info.icon || '') + '</span>' + info.name + '</span>'
        + '<span class="m">' + info.count + 'v' + info.count + '</span>';
      btn.onclick = () => this.pickMap(m.id);
      box.appendChild(btn);
    }
  },
  pickMap(id) {
    if (!id || (Maps.current && Maps.current.id === id && G.phase === 'mapselect')) {
      this.syncMapDock();
      return;
    }
    SFX.click();
    Maps.select(id);
    G.showPreview(id);
    this.refreshMapChrome();
    this.syncMapDock();
  },
  cycleMap(dir) {
    if (typeof Maps === 'undefined' || !Maps.list.length) return;
    const i = Math.max(0, Maps.list.findIndex(m => m.id === Maps.selectedId));
    const n = Maps.list.length;
    this.pickMap(Maps.list[(i + dir + n) % n].id);
  },
  confirmMap() {
    const mode = G.pendingMode || 'sp';
    this.hideAll();
    G.newGame(mode);
  },
  syncMapDock() {
    const box = document.getElementById('map-dock');
    if (!box) return;
    let on = null;
    box.querySelectorAll('.map-tab').forEach(el => {
      const sel = el.dataset.id === Maps.selectedId;
      el.classList.toggle('on', sel);
      if (sel) on = el;
    });
    if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  },
  refreshMapChrome() {
    const info = (typeof Maps !== 'undefined') ? Maps.info(Maps.selectedId) : null;
    if (this.el.mapTitle) this.el.mapTitle.textContent = info ? info.name : '';
    if (this.el.mapBlurb) this.el.mapBlurb.textContent = info ? info.blurb : '';
    if (this.el.mapMode) {
      this.el.mapMode.textContent = (G.pendingMode === 'local') ? '双人同屏' : '单人挑战';
    }
    this.syncMapDock();
  },
  showHudBtn(on) {
    if (!this.el.hudBtn) return;
    this.el.hudBtn.classList.toggle('hidden', !on);
  },
  setOverlayBare(on) {
    if (!this.el.overlay) return;
    this.el.overlay.classList.toggle('bare', !!on);
  },
  hideSheets() {
    if (this.el.menu) this.el.menu.classList.add('hidden');
    if (this.el.over) this.el.over.classList.add('hidden');
    if (this.el.pause) this.el.pause.classList.add('hidden');
    if (this.el.mapselect) this.el.mapselect.classList.add('hidden');
  },
  showMenu() {
    G.resetDevMode();
    G.phase = 'menu'; G.paused = true;
    if (!this.el.overlay) return;
    this.el.overlay.classList.remove('hidden');
    this.setOverlayBare(false);
    this.hideSheets();
    this.el.menu.classList.remove('hidden');
    this.showHudBtn(false);
  },
  showMapSelect(mode) {
    G.pendingMode = mode;
    if (!this.el.overlay || !this.el.mapselect) return;
    this.el.overlay.classList.remove('hidden');
    this.setOverlayBare(true);
    this.hideSheets();
    this.el.mapselect.classList.remove('hidden');
    this.showHudBtn(false);
    this.refreshMapChrome();
    G.showPreview(Maps.selectedId);
  },
  hideAll() {
    if (!this.el.overlay) return;
    this.el.overlay.classList.add('hidden');
    this.setOverlayBare(false);
    this.hideSheets();
    this.showHudBtn(true);
  },
  showPause() {
    if (!this.el.overlay || !this.el.pause) return;
    this.el.overlay.classList.remove('hidden');
    this.setOverlayBare(false);
    this.hideSheets();
    this.el.pause.classList.remove('hidden');
    this.showHudBtn(false);
    this.syncPauseCopy();
  },
  syncPauseCopy() {
    if (!this.el.pauseSub) return;
    this.el.pauseSub.textContent = G.devMode
      ? '开发者已开启 — 己方武器无限'
      : '继续打，或返回主菜单重开';
  },
  hidePause() {
    if (!this.el.pause) return;
    this.el.pause.classList.add('hidden');
    if (this.el.menu.classList.contains('hidden') && this.el.over.classList.contains('hidden')
        && (!this.el.mapselect || this.el.mapselect.classList.contains('hidden'))) {
      this.el.overlay.classList.add('hidden');
    }
    this.showHudBtn(G.inMatch());
  },
  /**
   * @param winner 0/1 = 队伍，-1 = 平局
   * @param mode   'sp' | 'local'
   * @param info   { reason:'wipe'|'timeout', hp0, hp1 } —— 缺省按 wipe 处理
   *
   * 平局有两种完全不同的成因，文案必须区分：
   *   wipe    双方同时全灭 → 同归于尽
   *   timeout 回合用尽且血量相等 → 势均力敌（此时场上可能站着 8 个满血海盗，
   *           写「全军覆没」是明显的事实错误）
   */
  showGameOver(winner, mode, info) {
    if (!this.el.overlay) return;
    this.el.overlay.classList.remove('hidden');
    this.setOverlayBare(false);
    this.hideSheets();
    this.el.over.classList.remove('hidden');
    this.showHudBtn(false);
    const reason = (info && info.reason) || 'wipe';
    const hp = info && info.hp0 !== undefined ? info.hp0 + ' : ' + info.hp1 : null;
    if (winner === -1) {
      if (reason === 'timeout') {
        this.el.overTitle.textContent = '势均力敌!';
        this.el.overTitle.style.color = '#ffd45c';
        this.el.overSub.textContent = '回合用尽，双方剩余血量相同' + (hp ? '（' + hp + '）' : '') + ' — 宝藏留在岛上';
      } else {
        this.el.overTitle.textContent = '同归于尽!';
        this.el.overTitle.style.color = '#ffd45c';
        this.el.overSub.textContent = '两支舰队全军覆没 — 宝藏归大海所有';
      }
    } else {
      this.el.overTitle.textContent = TEAM[winner].name + ' 获胜!';
      this.el.overTitle.style.color = TEAM[winner].band;
      if (reason === 'timeout') {
        // 靠血量判赢和打光对手是两种体验，别都说成「击败」
        const self = mode === 'sp' ? (winner === 0 ? '你' : '电脑 AI') : TEAM[winner].name;
        // 「你」后面不空格，「电脑 AI」后面要空格，否则中英文之间会粘在一起
        const sp2 = /[A-Za-z0-9]$/.test(self) ? ' ' : '';
        this.el.overSub.textContent = '回合用尽，' + self + sp2 + '以剩余血量'
          + (hp ? ' ' + hp + ' ' : '') + '胜出';
      } else if (mode === 'sp') {
        this.el.overSub.textContent = winner === 0 ? '你击败了电脑 AI，宝藏归你!' : '电脑 AI 夺走了宝藏，再来一局?';
      } else {
        this.el.overSub.textContent = TEAM[winner].name + ' 赢得胜利!';
      }
    }
  },
  restart() { const m = G.mode; this.hideAll(); G.newGame(m); }
};
