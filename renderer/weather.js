'use strict';

(function () {
  const REFRESH_MS = 10 * 60 * 1000;

  /* WMO 天气代码 -> 中文描述 + 图标类型 */
  const WMO = {
    0: { text: '晴', icon: 'clear' },
    1: { text: '晴间多云', icon: 'partly' },
    2: { text: '多云', icon: 'partly' },
    3: { text: '阴', icon: 'cloud' },
    45: { text: '有雾', icon: 'fog' },
    48: { text: '雾凇', icon: 'fog' },
    51: { text: '小毛毛雨', icon: 'drizzle' },
    53: { text: '毛毛雨', icon: 'drizzle' },
    55: { text: '大毛毛雨', icon: 'drizzle' },
    56: { text: '冻毛毛雨', icon: 'drizzle' },
    57: { text: '强冻毛毛雨', icon: 'drizzle' },
    61: { text: '小雨', icon: 'rain' },
    63: { text: '中雨', icon: 'rain' },
    65: { text: '大雨', icon: 'rain' },
    66: { text: '冻雨', icon: 'rain' },
    67: { text: '强冻雨', icon: 'rain' },
    71: { text: '小雪', icon: 'snow' },
    73: { text: '中雪', icon: 'snow' },
    75: { text: '大雪', icon: 'snow' },
    77: { text: '米雪', icon: 'snow' },
    80: { text: '阵雨', icon: 'rain' },
    81: { text: '强阵雨', icon: 'rain' },
    82: { text: '暴雨', icon: 'rain' },
    85: { text: '阵雪', icon: 'snow' },
    86: { text: '强阵雪', icon: 'snow' },
    95: { text: '雷阵雨', icon: 'thunder' },
    96: { text: '雷阵雨伴冰雹', icon: 'thunder' },
    99: { text: '强雷阵雨伴冰雹', icon: 'thunder' }
  };

  const $ = (id) => document.getElementById(id);
  const cityEl = $('city');
  const tempEl = $('temp');
  const iconEl = $('icon');
  const descEl = $('desc');
  const rangeEl = $('range');
  const metaEl = $('meta');
  const formEl = $('cityForm');
  const inputEl = $('cityInput');
  const editBtn = $('editBtn');
  const toastEl = $('toast');
  const hourlyEl = $('hourly');
  const dailyEl = $('daily');

  let currentCity = '';
  let loading = false;

  /* ---------------- 图标 ---------------- */

  const CLOUD_PATH =
    'M19.35 10.04A7.49 7.49 0 0 0 12 4 7.5 7.5 0 0 0 5.35 8.04 5.99 5.99 0 0 0 6 20h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z';

  function svg(body) {
    return (
      '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      body +
      '</svg>'
    );
  }

  function sunBody() {
    return (
      '<circle cx="12" cy="12" r="4.5" fill="#ffd60a"/>' +
      '<g stroke="#ffd60a" stroke-width="1.6" stroke-linecap="round">' +
      '<path d="M12 2.4v2.2M12 19.4v2.2M2.4 12h2.2M19.4 12h2.2"/>' +
      '<path d="M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/>' +
      '</g>'
    );
  }

  function moonBody() {
    return '<path d="M20.6 14.5A8.7 8.7 0 0 1 9.5 3.4a8.7 8.7 0 1 0 11.1 11.1z" fill="#e5e5ea"/>';
  }

  function iconSvg(kind, isDay) {
    const day = isDay !== false;

    if (kind === 'clear') return svg(day ? sunBody() : moonBody());

    if (kind === 'partly') {
      const top = day ? '<circle cx="9.2" cy="8.4" r="3.6" fill="#ffd60a"/>' : '<path d="M16.4 10.6A5.6 5.6 0 0 1 9.6 3.9a5.6 5.6 0 1 0 6.8 6.7z" fill="#e5e5ea"/>';
      return svg(
        top +
          '<path d="' + CLOUD_PATH + '" fill="#d1d1d6" transform="translate(3.2 6.2) scale(0.72)"/>'
      );
    }

    if (kind === 'cloud') {
      return svg('<path d="' + CLOUD_PATH + '" fill="#c7c7cc"/>');
    }

    if (kind === 'fog') {
      return svg(
        '<path d="' + CLOUD_PATH + '" fill="#c7c7cc" transform="translate(0 -3.2) scale(1 0.86)"/>' +
          '<g stroke="#d1d1d6" stroke-width="1.6" stroke-linecap="round">' +
          '<path d="M5.5 18.4h13M7.5 21.4h10"/>' +
          '</g>'
      );
    }

    if (kind === 'drizzle') {
      return svg(
        '<path d="' + CLOUD_PATH + '" fill="#c7c7cc" transform="translate(0 -2.4)"/>' +
          '<g stroke="#64d2ff" stroke-width="1.6" stroke-linecap="round">' +
          '<path d="M9 18.4l-0.9 2.6M14.8 18.4l-0.9 2.6"/>' +
          '</g>'
      );
    }

    if (kind === 'rain') {
      return svg(
        '<path d="' + CLOUD_PATH + '" fill="#b8b8c0" transform="translate(0 -2.4)"/>' +
          '<g stroke="#64d2ff" stroke-width="1.7" stroke-linecap="round">' +
          '<path d="M7.4 17.8l-1 3.2M12 17.8l-1 3.2M16.6 17.8l-1 3.2"/>' +
          '</g>'
      );
    }

    if (kind === 'snow') {
      return svg(
        '<path d="' + CLOUD_PATH + '" fill="#d1d1d6" transform="translate(0 -2.4)"/>' +
          '<g fill="#eaf6ff">' +
          '<circle cx="7.2" cy="19" r="1.15"/><circle cx="12" cy="20.2" r="1.15"/><circle cx="16.8" cy="19" r="1.15"/>' +
          '</g>'
      );
    }

    if (kind === 'thunder') {
      return svg(
        '<path d="' + CLOUD_PATH + '" fill="#9a9aa4" transform="translate(0 -3.2)"/>' +
          '<path d="M13.4 14.2l-4.2 5.1h2.9l-1.2 3.9 4.9-5.6h-3l1.6-3.4z" fill="#ffd60a"/>'
      );
    }

    return svg(day ? sunBody() : moonBody());
  }

  /* ---------------- 渲染 ---------------- */

  function safeRound(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  function esc(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clearForecast() {
    if (hourlyEl) {
      hourlyEl.hidden = true;
      hourlyEl.innerHTML = '';
    }
    if (dailyEl) {
      dailyEl.hidden = true;
      dailyEl.innerHTML = '';
    }
  }

  /* 逐小时：现在 / 18:00 / 19:00 … 每格 = 时间 + 小图标 + 温度（降水概率 >= 20% 才显示） */
  function renderHourly(list) {
    if (!hourlyEl) return;
    if (!Array.isArray(list) || !list.length) {
      hourlyEl.hidden = true;
      hourlyEl.innerHTML = '';
      return;
    }
    hourlyEl.innerHTML = list
      .map((h, index) => {
        const meta = WMO[h.code] || { icon: 'clear' };
        const t = safeRound(h.temp);
        const label = index === 0 ? '现在' : h.time || '';
        const pop =
          typeof h.pop === 'number' && h.pop >= 20
            ? '<div class="hour-pop">' + h.pop + '%</div>'
            : '';
        return (
          '<div class="hour-cell">' +
          '<div class="hour-time">' +
          esc(label) +
          '</div>' +
          '<div class="hour-icon">' +
          iconSvg(meta.icon, h.isDay) +
          '</div>' +
          '<div class="hour-temp">' +
          (t === null ? '--' : t + '°') +
          '</div>' +
          pop +
          '</div>'
        );
      })
      .join('');
    hourlyEl.hidden = false;
  }

  /* 7 天预报：今天 / 明天 / 周几 + 图标 + 最低温 —— 区间条 —— 最高温 */
  function renderDaily(list) {
    if (!dailyEl) return;
    if (!Array.isArray(list) || !list.length) {
      dailyEl.hidden = true;
      dailyEl.innerHTML = '';
      return;
    }

    const values = [];
    list.forEach((d) => {
      const mx = safeRound(d.max);
      const mn = safeRound(d.min);
      if (mx !== null) values.push(mx);
      if (mn !== null) values.push(mn);
    });
    const low = values.length ? Math.min.apply(null, values) : 0;
    const high = values.length ? Math.max.apply(null, values) : 1;
    const span = Math.max(1, high - low);

    dailyEl.innerHTML = list
      .map((d) => {
        const meta = WMO[d.code] || { icon: 'clear' };
        const mx = safeRound(d.max);
        const mn = safeRound(d.min);

        let bar = '';
        if (mx !== null && mn !== null) {
          const left = Math.min(88, Math.max(0, Math.round(((mn - low) / span) * 100)));
          const width = Math.max(10, Math.round(((mx - mn) / span) * 100));
          bar =
            '<span class="day-bar-fill" style="left:' +
            left +
            '%;width:' +
            Math.min(100 - left, width) +
            '%"></span>';
        }

        return (
          '<div class="day-row">' +
          '<span class="day-label">' +
          esc(d.label || '') +
          '</span>' +
          '<span class="day-icon">' +
          iconSvg(meta.icon, true) +
          '</span>' +
          '<span class="day-min">' +
          (mn === null ? '--' : mn + '°') +
          '</span>' +
          '<span class="day-bar">' +
          bar +
          '</span>' +
          '<span class="day-max">' +
          (mx === null ? '--' : mx + '°') +
          '</span>' +
          '</div>'
        );
      })
      .join('');
    dailyEl.hidden = false;
  }

  function renderFailure(data) {
    const info = data || {};
    const notFound = !!info.notFound;

    if (cityEl) cityEl.textContent = currentCity || '天气';
    if (tempEl) tempEl.innerHTML = '--<span class="unit">°</span>';
    if (iconEl) iconEl.innerHTML = '';
    if (descEl) {
      descEl.textContent = notFound ? '未找到该城市' : '天气获取失败';
      descEl.classList.add('weather-error');
    }
    if (rangeEl) rangeEl.textContent = '';
    if (metaEl) {
      metaEl.style.display = '';
      metaEl.textContent = notFound
        ? '试试全称：常州市 / 江油市 / 平武县'
        : '检查网络后重试，或点“编辑”更换城市';
    }
    clearForecast();
  }

  function render(data) {
    if (!data || !data.ok) {
      renderFailure(data);
      return;
    }

    if (descEl) descEl.classList.remove('weather-error');

    const meta = WMO[data.code] || { text: '未知天气', icon: 'clear' };
    const kind = meta.icon;
    const temp = safeRound(data.temp);
    const max = safeRound(data.max);
    const min = safeRound(data.min);
    const feels = safeRound(data.feelsLike);
    const humidity = safeRound(data.humidity);
    const wind = safeRound(data.wind);

    if (cityEl) cityEl.textContent = data.city || currentCity || '当前位置';
    if (tempEl) {
      tempEl.innerHTML = (temp === null ? '--' : String(temp)) + '<span class="unit">°</span>';
    }
    if (iconEl) iconEl.innerHTML = iconSvg(kind, data.isDay);
    if (descEl) descEl.textContent = meta.text;
    if (rangeEl) {
      rangeEl.textContent =
        max === null || min === null ? '' : '最高 ' + max + '° 最低 ' + min + '°';
    }
    if (metaEl) {
      const parts = [];
      if (feels !== null) parts.push('体感 ' + feels + '°');
      if (humidity !== null) parts.push('湿度 ' + humidity + '%');
      if (wind !== null) parts.push('风 ' + wind + ' km/h');
      metaEl.textContent = parts.join(' · ');
      metaEl.style.display = parts.length ? '' : 'none';
    }

    renderHourly(data.hourly);
    renderDaily(data.daily);
  }

  function readStoredCity() {
    try {
      return window.localStorage.getItem('ios-widgets-city') || '';
    } catch (err) {
      return '';
    }
  }

  function storeCity(value) {
    try {
      if (value) window.localStorage.setItem('ios-widgets-city', value);
      else window.localStorage.removeItem('ios-widgets-city');
    } catch (err) {
      /* 忽略存储失败 */
    }
  }

  let loadedCity = '';
  let toastTimer = null;

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, 2600);
  }

  async function load(cityName, options) {
    const explicit = !!(options && options.explicit);
    if (typeof cityName === 'string') currentCity = cityName.trim();
    if (loading && !explicit) return;

    loading = true;
    if (descEl) {
      descEl.classList.remove('weather-error');
      descEl.textContent = '加载中…';
    }

    try {
      if (!window.api || typeof window.api.getWeather !== 'function') {
        renderFailure({ error: '渲染进程接口不可用' });
        if (explicit) showToast('读取接口不可用');
        return;
      }

      const data = await window.api.getWeather(currentCity);

      if (data && data.ok) {
        render(data);
        if (data.city) {
          currentCity = data.city;
          loadedCity = data.city;
          storeCity(currentCity);
          if (editBtn) editBtn.textContent = '编辑';
        }
        if (explicit) showToast('已切换到 ' + (data.city || currentCity));
        return;
      }

      renderFailure(data);
      if (explicit) showToast((data && data.error) || '加载失败');
    } catch (err) {
      renderFailure({ error: String((err && err.message) || err) });
      if (explicit) showToast('加载失败：' + String((err && err.message) || err));
    } finally {
      loading = false;
    }
  }

  /* ---------------- 交互 ---------------- */

  function showForm() {
    if (!formEl || !inputEl) return;
    formEl.classList.add('show');
    inputEl.value = currentCity;
    inputEl.focus();
    inputEl.select();
  }

  function hideForm() {
    if (!formEl) return;
    formEl.classList.remove('show');
  }

  function submitCity() {
    const value = inputEl ? String(inputEl.value || '').trim() : '';

    if (!value) {
      showToast('请输入城市名');
      if (inputEl) inputEl.focus();
      return;
    }

    hideForm();

    if (value === loadedCity) {
      showToast('当前已经是 ' + value);
      return;
    }

    currentCity = value;
    storeCity(value);
    load(value, { explicit: true });
  }

  if (editBtn) {
    editBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      showForm();
    });
  }

  if (formEl) {
    formEl.addEventListener('submit', (event) => {
      event.preventDefault();
      submitCity();
    });
  }

  if (inputEl) {
    inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitCity();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        hideForm();
      }
    });

    /* Enter 之外再补两次机会：change 和 blur，避免某些情况下回车不生效 */
    inputEl.addEventListener('change', () => {
      if (inputEl.value.trim()) submitCity();
    });

    inputEl.addEventListener('blur', () => {
      if (!formEl || !formEl.classList.contains('show')) return;
      if (inputEl.value.trim()) submitCity();
      else hideForm();
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideForm();
  });

  /* ---------------- 启动 ---------------- */

  currentCity = readStoredCity();
  if (editBtn) editBtn.textContent = currentCity ? '编辑' : '设置城市';
  load(currentCity);
  setInterval(() => load(currentCity), REFRESH_MS);
})();
