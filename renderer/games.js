'use strict';

(function () {
  const REFRESH_MS = 5 * 60 * 1000;

  const listEl = document.getElementById('gamesList');
  const emptyEl = document.getElementById('emptyState');
  const countEl = document.getElementById('gamesCount');
  const emptyHintEl = document.getElementById('emptyHint');
  const toastEl = document.getElementById('gamesToast');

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

  let currentGames = [];
  let toastTimer = null;
  let launching = false;

  function hashName(name) {
    let hash = 0;
    const text = String(name || '');
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) % 2147483647;
      if (hash < 0) hash += 2147483647;
    }
    return hash;
  }

  function initialOf(name) {
    const text = String(name || '').trim();
    if (!text) return '?';
    return text.charAt(0).toUpperCase();
  }

  function gradientOf(name) {
    const colors = PALETTE[hashName(name) % PALETTE.length];
    return 'linear-gradient(135deg,' + colors[0] + ',' + colors[1] + ')';
  }

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, 2800);
  }

  /* 用 DOM 构建，避免游戏名/图标串进 innerHTML */
  function buildItem(game, index) {
    const item = document.createElement('li');
    item.className = 'game-item';
    item.dataset.index = String(index);
    item.title = (game.name || '') + ' · 点击启动';
    item.style.webkitAppRegion = 'no-drag';

    const badge = document.createElement('span');
    badge.className = 'game-badge';
    badge.style.backgroundImage = gradientOf(game.name);

    const letter = document.createElement('span');
    letter.className = 'game-letter';
    letter.textContent = initialOf(game.name);
    badge.appendChild(letter);

    if (game.icon) {
      const img = document.createElement('img');
      img.className = 'game-icon';
      img.alt = '';
      img.decoding = 'async';
      img.src = game.icon;
      img.addEventListener('error', () => {
        img.remove();
        badge.classList.remove('has-icon');
      });
      badge.appendChild(img);
      badge.classList.add('has-icon');
    }

    const name = document.createElement('span');
    name.className = 'game-name';
    name.textContent = game.name || '未知游戏';

    const source = document.createElement('span');
    source.className = 'game-source';
    source.textContent = game.source || '';

    item.appendChild(badge);
    item.appendChild(name);
    if (game.source) item.appendChild(source);

    return item;
  }

  function renderList(games) {
    if (!listEl || !emptyEl) return;

    currentGames = Array.isArray(games) ? games : [];

    if (!currentGames.length) {
      listEl.textContent = '';
      listEl.hidden = true;
      emptyEl.hidden = false;
      if (countEl) countEl.textContent = '';
      if (emptyHintEl) emptyHintEl.textContent = '未检测到 Steam / Epic 游戏库';
      return;
    }

    const fragment = document.createDocumentFragment();
    currentGames.forEach((game, index) => fragment.appendChild(buildItem(game, index)));

    listEl.textContent = '';
    listEl.appendChild(fragment);
    listEl.hidden = false;
    emptyEl.hidden = true;
    if (countEl) countEl.textContent = currentGames.length + ' 个';
  }

  function renderError(message) {
    if (!listEl || !emptyEl) return;
    listEl.textContent = '';
    listEl.hidden = true;
    emptyEl.hidden = false;
    if (countEl) countEl.textContent = '';
    if (emptyHintEl) emptyHintEl.textContent = message || '扫描失败，5 分钟后自动重试';
  }

  async function launch(game) {
    if (!game || launching) return;
    if (!window.api || typeof window.api.openGame !== 'function') {
      showToast('无法启动该游戏');
      return;
    }

    launching = true;
    try {
      const result = await window.api.openGame(game);
      if (!result || !result.ok) {
        showToast((result && result.error) || '无法启动该游戏');
        return;
      }
      showToast('正在启动 ' + (game.name || '游戏') + '…');
    } catch (err) {
      showToast('启动失败：' + String((err && err.message) || err));
    } finally {
      launching = false;
    }
  }

  if (listEl) {
    listEl.addEventListener('click', (event) => {
      const target = event.target;
      if (!target || !target.closest) return;
      const item = target.closest('.game-item');
      if (!item) return;
      const index = Number(item.dataset.index);
      if (!Number.isInteger(index) || !currentGames[index]) return;
      launch(currentGames[index]);
    });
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
