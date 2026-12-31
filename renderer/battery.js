'use strict';

(function () {
  const RADIUS = 42;
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
  const REFRESH_MS = 30000;

  const ring = document.getElementById('ring');
  const percentEl = document.getElementById('percent');
  const statusEl = document.getElementById('status');
  const listEl = document.getElementById('periphList');
  const emptyEl = document.getElementById('periphEmpty');
  const noteEl = document.getElementById('periphNote');

  const COLOR_LOW = '#ff453a';
  const COLOR_CHARGING = '#30d158';
  const COLOR_NORMAL = '#0a84ff';
  const COLOR_NONE = 'rgba(255, 255, 255, 0.18)';

  if (ring) {
    ring.style.strokeDasharray = CIRCUMFERENCE.toFixed(2);
    ring.style.strokeDashoffset = CIRCUMFERENCE.toFixed(2);
  }

  function setRing(percent, color) {
    if (!ring) return;
    const clamped = Math.max(0, Math.min(100, percent));
    const offset = CIRCUMFERENCE * (1 - clamped / 100);
    ring.style.strokeDashoffset = offset.toFixed(2);
    ring.style.stroke = color;
  }

  function formatRemaining(minutes) {
    const total = Number(minutes);
    if (!Number.isFinite(total) || total <= 0 || total >= 600) return '';
    const hours = Math.floor(total / 60);
    const mins = Math.round(total % 60);
    if (hours <= 0) return mins + ' 分钟';
    if (mins <= 0) return hours + ' 小时';
    return hours + ' 小时 ' + mins + ' 分';
  }

  /* 上半部分：系统电池 */
  function renderSystem(system) {
    const data = system || {};

    if (!data.hasBattery) {
      if (percentEl) percentEl.textContent = '--';
      if (statusEl) statusEl.textContent = '未检测到电池';
      setRing(0, COLOR_NONE);
      return;
    }

    const percent = Math.round(Number(data.percent) || 0);

    if (percentEl) percentEl.textContent = percent + '%';

    let color;
    if (data.isCharging) {
      color = COLOR_CHARGING;
    } else if (percent <= 20) {
      color = COLOR_LOW;
    } else {
      color = COLOR_NORMAL;
    }
    setRing(percent, color);

    if (statusEl) {
      if (data.isCharging) {
        const remaining = formatRemaining(data.timeRemaining);
        statusEl.textContent = remaining ? '充电中 · ' + remaining : '充电中';
      } else if (data.acConnected) {
        statusEl.textContent = percent <= 20 ? '电量偏低 · 已接通电源' : '已接通电源';
      } else {
        statusEl.textContent = percent <= 20 ? '电量偏低' : '电池供电';
      }
    }
  }

  /* 下半部分：蓝牙外设电量 */
  function renderPeripherals(peripherals) {
    if (!listEl || !emptyEl) return;

    const items = Array.isArray(peripherals) ? peripherals : [];
    listEl.textContent = '';

    if (!items.length) {
      listEl.hidden = true;
      emptyEl.hidden = false;
      emptyEl.textContent = '未检测到无线外设';
      if (noteEl) noteEl.hidden = true;
      return;
    }

    let hasUnknown = false;

    items.forEach((item) => {
      const row = document.createElement('li');
      row.className = 'periph-item';

      const nameEl = document.createElement('span');
      nameEl.className = 'periph-name';
      nameEl.textContent = String((item && item.name) || '未知设备');
      nameEl.title = String((item && item.name) || '');
      nameEl.style.webkitAppRegion = 'no-drag';

      const typeEl = document.createElement('span');
      typeEl.className = 'periph-type';
      typeEl.textContent = String((item && item.type) || '蓝牙设备');

      const pctEl = document.createElement('span');
      pctEl.className = 'periph-pct';

      const raw = item ? item.batteryPercent : null;
      const value = raw === null || raw === undefined ? NaN : Number(raw);

      if (!Number.isFinite(value)) {
        pctEl.classList.add('unknown');
        pctEl.textContent = '不可读';
        hasUnknown = true;
      } else {
        const percent = Math.max(0, Math.min(100, Math.round(value)));
        pctEl.textContent = percent + '%';
        pctEl.classList.add(percent <= 20 ? 'low' : percent <= 50 ? 'mid' : 'high');
      }

      row.appendChild(nameEl);
      row.appendChild(typeEl);
      row.appendChild(pctEl);
      listEl.appendChild(row);
    });

    listEl.hidden = false;
    emptyEl.hidden = true;
    if (noteEl) noteEl.hidden = !hasUnknown;
  }

  async function update() {
    try {
      if (!window.api || typeof window.api.getBattery !== 'function') return;
      const data = await window.api.getBattery();

      if (data && data.system) {
        renderSystem(data.system);
        renderPeripherals(data.peripherals);
      } else {
        /* 兼容旧结构（扁平字段） */
        renderSystem(data);
        renderPeripherals([]);
      }
    } catch (err) {
      if (percentEl) percentEl.textContent = '--';
      if (statusEl) statusEl.textContent = '读取失败';
      setRing(0, COLOR_NONE);
      renderPeripherals([]);
    }
  }

  update();
  setInterval(update, REFRESH_MS);
})();
