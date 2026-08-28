'use strict';
/* =========================================================================
 * ui.js : 主菜单 / 结算界面
 * ========================================================================= */
const UI = {
  el: {},
  init() {
    this.el.overlay = document.getElementById('overlay');
    this.el.menu = document.getElementById('menu');
    this.el.over = document.getElementById('gameover');
    this.el.help = document.getElementById('help');
    this.el.overTitle = document.getElementById('over-title');
    this.el.overSub = document.getElementById('over-sub');
    document.getElementById('btn-sp').onclick = () => { SFX.init(); SFX.resume(); G.newGame('sp'); };
    document.getElementById('btn-local').onclick = () => { SFX.init(); SFX.resume(); G.newGame('local'); };
    document.getElementById('btn-help').onclick = () => { this.el.help.classList.toggle('hidden'); SFX.click(); };
    document.getElementById('btn-again').onclick = () => this.restart();
    document.getElementById('btn-menu').onclick = () => this.showMenu();
    this.showMenu();
  },
  showMenu() {
    G.phase = 'menu'; G.paused = true;
    if (!this.el.overlay) return;
    this.el.overlay.classList.remove('hidden');
    this.el.menu.classList.remove('hidden');
    this.el.over.classList.add('hidden');
  },
  hideAll() {
    if (!this.el.overlay) return;
    this.el.overlay.classList.add('hidden');
    this.el.menu.classList.add('hidden');
    this.el.over.classList.add('hidden');
  },
  showGameOver(winner, mode) {
    if (!this.el.overlay) return;
    this.el.overlay.classList.remove('hidden');
    this.el.menu.classList.add('hidden');
    this.el.over.classList.remove('hidden');
    if (winner === -1) {
      this.el.overTitle.textContent = '同归于尽!';
      this.el.overTitle.style.color = '#ffd45c';
      this.el.overSub.textContent = '两支舰队全军覆没 — 宝藏归大海所有';
    } else {
      this.el.overTitle.textContent = TEAM[winner].name + ' 获胜!';
      this.el.overTitle.style.color = TEAM[winner].band;
      if (mode === 'sp') this.el.overSub.textContent = winner === 0 ? '你击败了电脑 AI，宝藏归你!' : '电脑 AI 夺走了宝藏，再来一局?';
      else this.el.overSub.textContent = TEAM[winner].name + ' 赢得胜利!';
    }
  },
  restart() { const m = G.mode; this.hideAll(); G.newGame(m); }
};
