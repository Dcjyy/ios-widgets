'use strict';

(function () {
  const REFRESH_MS = 5 * 60 * 1000;

  const listEl = document.getElementById('gamesList');
  const emptyEl = document.getElementById('emptyState');
  const countEl = document.getElementById('gamesCount');
  const emptyHintEl = document.getElementById('emptyHint');

  /* 首字母徽章配色 */
  const PALETTE = [
    ['#ff9f0a', '#ff453a'],
    ['#0a84ff', '#5e5ce6'],
    ['#30d158', '#0ac7a4'],
    ['#bf5af2', '#5e5ce6'],
    ['#ff375f', '#ff9f0a'],
    ['#64d2ff', '#0a84ff'],
    ['#ffd60a', '#ff9f0a'],
    ['#5e5ce6', '#32ade6']
  ];

  function hashName(name) {
    let hash = 0;
    const text = String(name || '');
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) % 2147483647;
      if (hash < 0) hash += 2147483647;
    }
    return hash;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        case "'":
          return '&#39;';
        default:
          return ch;
      }
    });
  }

  function initialOf(name) {
    const text = String(name || '').trim();
    if (!text) return '?';
    return text.charAt(0).toUpperCase();
  }

  function badgeStyle(name) {
    const colors = PALETTE[hashName(name) % PALETTE.length];
    return 'background-image:linear-gradient(135deg,' + colors[0] + ',' + colors[1] + ')';
  }

  function renderList(games) {
    if (!listEl || !emptyEl) return;

    if (!Array.isArray(games) || games.length === 0) {
      listEl.innerHTML = '';
      listEl.hidden = true;
      emptyEl.hidden = false;
      if (countEl) countEl.textContent = '';
      if (emptyHintEl) emptyHintEl.textContent = '未检测到 Steam / Epic 游戏库';
      return;
    }

    const html = games
      .map((game) => {
        const name = escapeHtml(game.name);
        const source = escapeHtml(game.source || '');
        return (
          '<li class="game-item">' +
          '<span class="game-badge" style="' + badgeStyle(game.name) + '">' + escapeHtml(initialOf(game.name)) + '</span>' +
          '<span class="game-name" title="' + name + '">' + name + '</span>' +
          (source ? '<span class="game-source">' + source + '</span>' : '') +
          '</li>'
        );
      })
      .join('');

    listEl.innerHTML = html;
    listEl.hidden = false;
    emptyEl.hidden = true;
    if (countEl) countEl.textContent = games.length + ' 个';
  }

  function renderError(message) {
    if (!listEl || !emptyEl) return;
    listEl.innerHTML = '';
    listEl.hidden = true;
    emptyEl.hidden = false;
    if (countEl) countEl.textContent = '';
    if (emptyHintEl) emptyHintEl.textContent = message || '扫描失败，5 分钟后自动重试';
  }

  async function load() {
    try {
      if (!window.api || typeof window.api.getGames !== 'function') {
        renderError('运行环境不支持游戏扫描');
        return;
      }
      const result = await window.api.getGames();
      if (!result || !result.ok) {
        renderError('扫描失败，5 分钟后自动重试');
        return;
      }
      renderList(result.games);
    } catch (err) {
      renderError('扫描失败，5 分钟后自动重试');
    }
  }

  load();
  setInterval(load, REFRESH_MS);
})();
