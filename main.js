'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  globalShortcut,
  shell,
  screen
} = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { execFile } = require('child_process');
const si = require('systeminformation');

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

const WIDGETS = {
  battery: { width: 190, height: 190 },
  weather: { width: 360, height: 190 },
  games: { width: 360, height: 280 }
};

const WIDGET_ORDER = ['battery', 'weather', 'games'];

const MIN_SIZE = 140;

/* 托盘图标（32x32 PNG，内联 base64，打包后不依赖外部文件） */
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAArUlEQVR4nOWXsQ6DMAxELydP8MntWD4ZVqpuCEESk9hWlbchJX4XgxEAo5NKC6bPvrcItnfKOpKVuDYIPeS5mvSQ52rTS37nIIKh5+mvXEQwHD6A1HRgfen6NC8db8GqlGv3CBo5n1YbmDDiF6QmDBEMhw8gVh2oHUVpFT0ZU9UzMCteKk/2SO+C/zsFW+HrtSdHFxEMjxceXTg7WFpgKb8MYBXirmaK/jXD8HwB5AY5sAyVy7IAAAAASUVORK5CYII=';

let tray = null;
let isQuitting = false;

/* ------------------------------------------------------------------ */
/* 状态持久化                                                          */
/* ------------------------------------------------------------------ */

let statePath = null;
let widgetState = {};
let saveTimer = null;

const windows = {};

function readState() {
  widgetState = {};
  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') widgetState = parsed;
  } catch (err) {
    widgetState = {};
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(statePath, JSON.stringify(widgetState, null, 2), 'utf8');
    } catch (err) {
      /* 忽略写入失败，不影响使用 */
    }
  }, 400);
}

function captureBounds(name, win) {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  const prev =
    widgetState[name] && typeof widgetState[name] === 'object' ? widgetState[name] : {};
  widgetState[name] = {
    ...prev,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height
  };
  scheduleSave();
}

/* 每个窗口的锁定 / 置顶偏好（持久化在 widgets-state.json 的同一条记录里） */
function widgetPrefs(name) {
  const saved = widgetState[name];
  const safe = saved && typeof saved === 'object' ? saved : {};
  return {
    locked: !!safe.locked,
    lockedSize: !!safe.lockedSize,
    onTop: !!safe.onTop
  };
}

function setPref(name, patch) {
  const prev =
    widgetState[name] && typeof widgetState[name] === 'object' ? widgetState[name] : {};
  widgetState[name] = { ...prev, ...patch };
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/* 默认位置：屏幕右侧纵向错开                                          */
/* ------------------------------------------------------------------ */

function defaultBounds(name) {
  const wa = screen.getPrimaryDisplay().workArea;
  const size = WIDGETS[name];
  const gap = 16;

  const x = Math.round(wa.x + wa.width - size.width - 24);

  let y = Math.round(wa.y + 120);
  if (name === 'weather') {
    y += WIDGETS.battery.height + gap;
  } else if (name === 'games') {
    y += WIDGETS.battery.height + gap + WIDGETS.weather.height + gap;
  }

  const maxY = wa.y + wa.height - size.height - 24;
  if (y > maxY) y = Math.max(wa.y + 24, maxY);

  return { x, y, width: size.width, height: size.height };
}

function isOnSomeDisplay(bounds) {
  if (!bounds || typeof bounds.x !== 'number' || typeof bounds.y !== 'number') {
    return false;
  }
  return screen.getAllDisplays().some((display) => {
    const wa = display.workArea;
    const cx = bounds.x + Math.max(1, Math.round((bounds.width || 0) / 2));
    const cy = bounds.y + Math.max(1, Math.round((bounds.height || 0) / 2));
    return cx >= wa.x && cx <= wa.x + wa.width && cy >= wa.y && cy <= wa.y + wa.height;
  });
}

/* ------------------------------------------------------------------ */
/* 窗口创建                                                            */
/* ------------------------------------------------------------------ */

function buildContextMenu(win) {
  if (!win || win.isDestroyed()) return;
  const name = win.__widgetName;
  const prefs = name ? widgetPrefs(name) : { locked: false, lockedSize: false };

  const menu = Menu.buildFromTemplate([
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: win.isAlwaysOnTop(),
      click: (item) => {
        if (win.isDestroyed()) return;
        win.setAlwaysOnTop(!!item.checked, 'floating');
        if (name) setPref(name, { onTop: !!item.checked });
      }
    },
    {
      label: '锁定位置',
      type: 'checkbox',
      checked: prefs.locked,
      click: (item) => {
        if (win.isDestroyed()) return;
        win.setMovable(!item.checked);
        if (name) setPref(name, { locked: !!item.checked });
        if (!win.isDestroyed()) {
          win.webContents.send('lock-changed', { locked: !!item.checked });
        }
      }
    },
    {
      label: '锁定大小',
      type: 'checkbox',
      checked: prefs.lockedSize,
      click: (item) => {
        if (win.isDestroyed()) return;
        win.setResizable(!item.checked);
        if (name) setPref(name, { lockedSize: !!item.checked });
        if (!win.isDestroyed()) {
          win.webContents.send('size-lock-changed', { locked: !!item.checked });
        }
      }
    },
    { type: 'separator' },
    {
      label: '显示所有小组件',
      click: () => showAllWidgets()
    },
    { type: 'separator' },
    {
      label: '退出所有小组件',
      click: () => quitApp()
    }
  ]);
  menu.popup({ window: win });
}

function createWidget(name) {
  const size = WIDGETS[name];
  const saved = isOnSomeDisplay(widgetState[name]) ? widgetState[name] : defaultBounds(name);

  const win = new BrowserWindow({
    x: Math.round(saved.x),
    y: Math.round(saved.y),
    width: Math.max(MIN_SIZE, Math.round(saved.width || size.width)),
    height: Math.max(MIN_SIZE, Math.round(saved.height || size.height)),
    minWidth: MIN_SIZE,
    minHeight: MIN_SIZE,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    acceptFirstMouse: true,
    show: false,
    title: 'iOS Widget',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  });

  win.__widgetName = name;
  win.__hiddenByUser = false;
  win.setMenuBarVisibility(false);

  const prefs = widgetPrefs(name);
  win.setMovable(!prefs.locked);
  win.setResizable(!prefs.lockedSize);
  if (prefs.onTop) win.setAlwaysOnTop(true, 'floating');

  /* 方案 A：拦截最小化（Win+D / 显示桌面 常走这条路径），立刻恢复 */
  win.on('minimize', (event) => {
    event.preventDefault();
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.showInactive();
  });

  /* 方案 A 兜底：一旦变成不可见/被最小化（部分 Win+D 路径不触发 minimize），拉回桌面 */
  win.on('blur', () => {
    if (isQuitting || win.isDestroyed() || win.__hiddenByUser) return;
    setTimeout(() => {
      if (isQuitting || win.isDestroyed() || win.__hiddenByUser) return;
      if (win.isMinimized() || !win.isVisible()) win.showInactive();
    }, 320);
  });

  win.loadFile(path.join(__dirname, 'widgets', name + '.html'));

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.showInactive();
    win.webContents.send('lock-changed', { locked: prefs.locked });
    win.webContents.send('size-lock-changed', { locked: prefs.lockedSize });
  });

  win.on('move', () => captureBounds(name, win));
  win.on('resize', () => captureBounds(name, win));
  win.on('closed', () => {
    if (windows[name] === win) delete windows[name];
  });

  win.webContents.on('context-menu', () => buildContextMenu(win));

  windows[name] = win;
  return win;
}

/* ------------------------------------------------------------------ */
/* HTTP 工具                                                           */
/* ------------------------------------------------------------------ */

function httpsGetJson(url, timeoutMs) {
  const limit = timeoutMs || 9000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    const request = https.get(
      url,
      {
        headers: {
          'User-Agent': 'iOSWidgets/1.0 (Electron)',
          Accept: 'application/json'
        }
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          httpsGetJson(res.headers.location, limit).then(
            (v) => done(resolve, v),
            (e) => done(reject, e)
          );
          return;
        }

        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            done(reject, new Error('HTTP ' + res.statusCode));
            return;
          }
          try {
            done(resolve, JSON.parse(raw));
          } catch (err) {
            done(reject, new Error('响应不是合法 JSON'));
          }
        });
      }
    );

    request.on('error', (err) => done(reject, err));
    request.setTimeout(limit, () => {
      request.destroy(new Error('请求超时'));
    });
  });
}

/* ------------------------------------------------------------------ */
/* 电池                                                                */
/* ------------------------------------------------------------------ */

/* 系统里那些不是“外设”的蓝牙条目（枚举器 / 协议服务 / 网卡自带蓝牙等） */
const PERIPHERAL_NOISE =
  /(枚举器|传输|服务|RFCOMM|TDI|Bluetooth Device|Microsoft|Intel\(R\)|Realtek|Qualcomm|Bluetooth\(R\))/i;

function classifyDevice(name) {
  if (/controller|gamepad|joystick|手柄|DualSense|DualShock|Xbox|Joy-?Con|Pro Controller/i.test(name)) {
    return '手柄';
  }
  if (/mouse|鼠标/i.test(name)) return '鼠标';
  if (/keyboard|键盘/i.test(name)) return '键盘';
  if (/buds|airpods|headset|headphone|earbud|耳机|音箱|speaker/i.test(name)) return '耳机';
  if (/watch|手表/i.test(name)) return '手表';
  if (/trackpad|触控板/i.test(name)) return '触控板';
  return '蓝牙设备';
}

function normalizePercent(value) {
  if (value === null || value === undefined || value === '') return null;
  const num =
    typeof value === 'number' ? value : parseInt(String(value).replace(/[^\d]/g, ''), 10);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return Math.round(num);
}

/* 可选兜底：Windows 只在部分 BLE HID 设备上发布 DEVPKEY_Bluetooth_Battery。
   systeminformation 在 Windows 分支里把 batteryPercent 写死为 null，
   所以这里用一次 PowerShell 读取该属性，读到就补进结果。 */
let pnpCache = { at: 0, map: new Map() };

function readPnpBattery() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    'Get-PnpDevice -Class Bluetooth -PresentOnly | ForEach-Object {',
    '  $id = $_.InstanceId; $n = $_.FriendlyName',
    "  $p = Get-PnpDeviceProperty -InstanceId $id -KeyName '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2'",
    '  if ($p -and $p.Data -ne $null) { "$n|$($p.Data)" }',
    '}'
  ].join('\n');

  return new Promise((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 9000 },
      (err, stdout) => {
        const map = new Map();
        if (!err && stdout) {
          for (const line of String(stdout).split(/\r?\n/)) {
            const at = line.lastIndexOf('|');
            if (at <= 0) continue;
            const key = line.slice(0, at).trim().toLowerCase();
            const percent = normalizePercent(line.slice(at + 1).trim());
            if (key && percent !== null) map.set(key, percent);
          }
        }
        resolve(map);
      }
    );
  });
}

/* 2.4G 无线接收器（罗技 Unifying/Bolt 等）不会出现在蓝牙列表里，
   Windows 也不暴露电量：HID++ 协议只有厂商软件能读。
   这里把它们单独列出来，避免用户以为“外设没被识别”。 */
let receiverCache = { at: 0, list: [] };

async function readWirelessReceivers() {
  if (Date.now() - receiverCache.at < 5 * 60 * 1000) return receiverCache.list;

  try {
    const devices = await si.usb();
    const seen = new Set();
    const list = [];

    for (const device of Array.isArray(devices) ? devices : []) {
      const text = String((device && device.vendor) || '') + ' ' + String((device && device.name) || '');
      if (!/logitech|罗技/i.test(text)) continue;
      if (!/receiver|接收器|unifying|bolt|wireless|nano/i.test(text)) continue;

      const key = String(device.name || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({
        name: String(device.name || '无线接收器'),
        type: 'USB 接收器',
        batteryPercent: null,
        connected: true,
        source: 'usb'
      });
    }

    receiverCache = { at: Date.now(), list: list.slice(0, 2) };
  } catch (err) {
    receiverCache = { at: Date.now(), list: [] };
  }

  return receiverCache.list;
}

ipcMain.handle('get-battery', async () => {
  let system = {
    hasBattery: false,
    percent: 0,
    isCharging: false,
    acConnected: false,
    timeRemaining: 0
  };

  try {
    const data = await si.battery();
    const pick = (camel, lower) => (data[camel] !== undefined ? data[camel] : data[lower]);
    system = {
      hasBattery: !!pick('hasBattery', 'hasbattery'),
      percent: Number(pick('percent', 'percent')) || 0,
      isCharging: !!pick('isCharging', 'ischarging'),
      acConnected: !!pick('acConnected', 'acconnected'),
      timeRemaining: Number(pick('timeRemaining', 'timeremaining')) || 0
    };
  } catch (err) {
    /* 系统电池读不到时保留默认值，不阻塞外设部分 */
  }

  let peripherals = [];

  try {
    const devices = await si.bluetoothDevices();
    if (Array.isArray(devices)) {
      const seen = new Set();
      for (const device of devices) {
        if (!device) continue;
        const name = String(device.name || '').trim();
        if (!name) continue;
        if (PERIPHERAL_NOISE.test(name)) continue;
        if (device.connected === false) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        peripherals.push({
          name,
          type: classifyDevice(name),
          batteryPercent: normalizePercent(device.batteryPercent),
          connected: device.connected !== false,
          source: 'bluetooth'
        });
      }
    }
  } catch (err) {
    peripherals = [];
  }

  /* 有设备读不到电量时，尝试补一次 PnP 属性（缓存 3 分钟，避免频繁起进程） */
  const missing = peripherals.some((p) => p.batteryPercent === null);
  if (missing && Date.now() - pnpCache.at > 3 * 60 * 1000) {
    try {
      pnpCache = { at: Date.now(), map: await readPnpBattery() };
    } catch (err) {
      pnpCache = { at: Date.now(), map: new Map() };
    }
  }
  if (missing && pnpCache.map.size) {
    for (const item of peripherals) {
      if (item.batteryPercent !== null) continue;
      const hit = pnpCache.map.get(item.name.toLowerCase());
      if (hit !== undefined) item.batteryPercent = hit;
    }
  }

  peripherals = peripherals.slice(0, 8);

  peripherals = peripherals.slice(0, 8);

  peripherals = peripherals.slice(0, 8);

  /* 再补上 2.4G 无线接收器（电量由厂商软件管理，这里只列名字） */
  if (peripherals.length < 8) {
    try {
      const receivers = await readWirelessReceivers();
      for (const item of receivers) {
        if (peripherals.some((p) => p.name.toLowerCase() === item.name.toLowerCase())) continue;
        peripherals.push(item);
        if (peripherals.length >= 8) break;
      }
    } catch (err) {
      /* 读不到接收器不影响已有列表 */
    }
  }

  return { ok: true, system, peripherals };
});

/* ------------------------------------------------------------------ */
/* 天气                                                                */
/* ------------------------------------------------------------------ */

/* 中文地名的常见后缀：Open-Meteo 的词库只认全称（“常州市”有、“常州”没有），
   所以先按原样查，再用补后缀 / 去后缀的变体逐个试。 */
const CITY_SUFFIXES = ['市', '县', '区', '州', '盟', '旗'];

function cityVariants(name) {
  const base = String(name || '')
    .replace(/[\s,，]+/g, '')
    .trim();
  if (!base) return [];

  const list = [base];
  for (const suffix of CITY_SUFFIXES) {
    if (!base.endsWith(suffix)) list.push(base + suffix);
  }
  for (const suffix of CITY_SUFFIXES) {
    if (base.endsWith(suffix) && base.length > suffix.length + 1) {
      list.push(base.slice(0, base.length - suffix.length));
    }
  }
  return Array.from(new Set(list)).slice(0, 6);
}

function pickBestPlace(results, query) {
  const hits = (Array.isArray(results) ? results : []).filter(
    (item) => item && typeof item.latitude === 'number' && typeof item.longitude === 'number'
  );
  if (!hits.length) return null;

  const isCN = (item) => item.country_code === 'CN' || item.country === '中国';
  const cn = hits.filter(isCN);
  const pool = cn.length ? cn : hits;

  const q = String(query || '').replace(/[市县区州盟旗]$/, '');
  const exact = pool.filter((item) => String(item.name || '').replace(/[市县区州盟旗]$/, '') === q);

  const best = exact[0] || pool[0];
  return {
    latitude: best.latitude,
    longitude: best.longitude,
    name: String(best.name || query).replace(/[市县区]$/, '') || query
  };
}

/* 兜底地理编码：Photon（OSM，免 key，支持中文与县区级） */
const PHOTON_OK_TYPES = /^(city|town|village|municipality|district|county|state|region|locality|administrative|borough)$/i;

async function geocodeByPhoton(city) {
  const url =
    'https://photon.komoot.io/api/?q=' + encodeURIComponent(city) + '&limit=8';
  const data = await httpsGetJson(url);
  const features = data && Array.isArray(data.features) ? data.features : [];
  const hasCJK = /[\u4e00-\u9fa5]/.test(city);

  for (const feature of features) {
    const coord = feature && feature.geometry && feature.geometry.coordinates;
    if (!Array.isArray(coord) || coord.length < 2) continue;

    const props = feature.properties || {};
    const kind = String(props.type || props.osm_value || '');
    if (kind && !PHOTON_OK_TYPES.test(kind)) continue; /* 过滤邮编/门牌等噪音结果 */

    const country = String(props.country || '');
    const code = String(props.countrycode || props.country_code || '').toUpperCase();
    if (hasCJK && country && !/中国|China/i.test(country) && code && code !== 'CN') {
      continue; /* 中文查询只接受中国境内结果 */
    }

    const name = String(props.name || props.city || props.district || city).trim();
    if (!name) continue;
    return {
      latitude: Number(coord[1]),
      longitude: Number(coord[0]),
      name: name.replace(/[市县区]$/, '') || city
    };
  }
  return null;
}

async function geocodeCity(city) {
  /* 1. Open-Meteo：词库较小，但结果干净；用变体name逐个试 */
  for (const variant of cityVariants(city)) {
    try {
      const url =
        'https://geocoding-api.open-meteo.com/v1/search?count=10&language=zh&format=json&name=' +
        encodeURIComponent(variant);
      const data = await httpsGetJson(url);
      const place = pickBestPlace(data && data.results, city);
      if (place) return place;
    } catch (err) {
      /* 换下一个变体 / 换兜底源 */
    }
  }

  /* 2. Photon 兜底：覆盖县区级地名 */
  try {
    const place = await geocodeByPhoton(city);
    if (place) return place;
  } catch (err) {
    /* 兜底也失败就返回 null，由上层给出“未找到该城市” */
  }

  return null;
}

async function locateByIp() {
  try {
    const data = await httpsGetJson('https://ipapi.co/json/');
    if (data && typeof data.latitude === 'number' && typeof data.longitude === 'number') {
      return {
        latitude: data.latitude,
        longitude: data.longitude,
        name: data.city || data.region || '当前位置'
      };
    }
  } catch (err) {
    /* 定位失败走默认城市 */
  }
  return null;
}

ipcMain.handle('get-weather', async (_event, city) => {
  const explicit = typeof city === 'string' ? city.trim() : '';

  try {
    let place = null;
    let usedExplicit = false;

    if (explicit) {
      try {
        place = await geocodeCity(explicit);
      } catch (err) {
        return {
          ok: false,
          error: '网络异常，暂时查不到天气：' + String((err && err.message) || err)
        };
      }
      if (!place) {
        return { ok: false, notFound: true, error: '未找到该城市：' + explicit };
      }
      usedExplicit = true;
    } else {
      /* 没有传城市：优先用上次记住的城市，再退回 IP 定位，最后北京 */
      const remembered =
        typeof widgetState.weatherCity === 'string' ? widgetState.weatherCity.trim() : '';
      if (remembered) {
        try {
          place = await geocodeCity(remembered);
        } catch (err) {
          place = null;
        }
      }
      if (!place) place = await locateByIp();
      if (!place) place = { latitude: 39.9042, longitude: 116.4074, name: '北京' };
    }

    const params = [
      'latitude=' + place.latitude,
      'longitude=' + place.longitude,
      'current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m',
      'daily=temperature_2m_max,temperature_2m_min',
      'timezone=auto',
      'forecast_days=1'
    ].join('&');

    const data = await httpsGetJson('https://api.open-meteo.com/v1/forecast?' + params);
    const current = (data && data.current) || {};
    const daily = (data && data.daily) || {};
    const maxArr = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
    const minArr = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];

    const cityName = place.name || explicit || '北京';

    /* 用户明确指定过城市，就记下来，下次启动不再被 IP 定位覆盖 */
    if (usedExplicit) {
      widgetState.weatherCity = cityName;
      scheduleSave();
    }

    return {
      ok: true,
      city: cityName,
      temp: Math.round(current.temperature_2m),
      feelsLike: Math.round(current.apparent_temperature),
      humidity: Math.round(current.relative_humidity_2m),
      wind: Math.round(current.wind_speed_10m),
      code: typeof current.weather_code === 'number' ? current.weather_code : 0,
      isDay: current.is_day === 1,
      max: Math.round(maxArr[0]),
      min: Math.round(minArr[0])
    };
  } catch (err) {
    return { ok: false, error: '天气服务请求失败：' + String((err && err.message) || err) };
  }
});

/* ------------------------------------------------------------------ */
/* 游戏扫描（Steam / Epic）                                            */
/* ------------------------------------------------------------------ */

function runCommand(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch (err) {
    return false;
  }
}

async function readSteamPathFromRegistry() {
  const out = await runCommand('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']);
  const match = out.match(/SteamPath\s+REG_SZ\s+(.+)/i);
  if (!match) return null;
  const value = match[1].trim().replace(/\//g, '\\');
  return value || null;
}

function parseLibraryFolders(vdfText) {
  const list = [];
  const re = /"path"\s+"([^"]+)"/g;
  let match;
  while ((match = re.exec(vdfText)) !== null) {
    const raw = match[1].replace(/\\\\/g, '\\');
    if (raw) list.push(raw);
  }
  return list;
}

function scanSteamLibrary(libraryRoot, out) {
  const appsDir = path.join(libraryRoot, 'steamapps');
  let entries = [];
  try {
    entries = fs.readdirSync(appsDir);
  } catch (err) {
    return;
  }

  for (const entry of entries) {
    const fileMatch = /^appmanifest_(\d+)\.acf$/i.exec(entry);
    if (!fileMatch) continue;
    const appId = fileMatch[1];

    let text = '';
    try {
      text = fs.readFileSync(path.join(appsDir, entry), 'utf8');
    } catch (err) {
      continue;
    }

    const nameMatch = text.match(/"name"\s+"([^"]*)"/i);
    if (!nameMatch) continue;

    const name = nameMatch[1].trim();
    if (!name) continue;
    if (/redistributable/i.test(name)) continue;
    if (/^proton\b/i.test(name)) continue;

    const dirMatch = text.match(/"installdir"\s+"([^"]*)"/i);
    const folder = dirMatch ? dirMatch[1].trim() : '';
    const installDir = folder ? path.join(appsDir, 'common', folder) : '';

    out.push({
      name,
      source: 'Steam',
      gameId: 'steam:' + appId,
      appId,
      installDir,
      launchPath: ''
    });
  }
}

function scanEpic(out) {
  const dir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.item'));
  } catch (err) {
    return;
  }

  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const name = String(data.DisplayName || '').trim();
      if (!name) continue;
      if (/^unreal engine/i.test(name)) continue;

      const installLocation = String(data.InstallLocation || '').trim();
      const rawExe = String(data.LaunchExecutable || '')
        .replace(/^["']|["']$/g, '')
        .replace(/\//g, '\\')
        .trim();

      let launchPath = '';
      if (rawExe) {
        launchPath = installLocation ? path.join(installLocation, rawExe) : rawExe;
      }

      out.push({
        name,
        source: 'Epic',
        gameId: 'epic:' + (String(data.AppName || '').trim() || name),
        appId: '',
        installDir: installLocation,
        launchPath
      });
    } catch (err) {
      /* 单个清单损坏不影响整体 */
    }
  }
}

/* ------------------------------------------------------------------ */
/* 游戏图标与启动                                                      */
/* ------------------------------------------------------------------ */

const iconCache = new Map(); /* gameId -> dataURL（'' 表示确实取不到） */

function existsFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch (err) {
    return false;
  }
}

function httpsGetBuffer(url, timeoutMs) {
  const limit = timeoutMs || 8000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    const request = https.get(
      url,
      { headers: { 'User-Agent': 'iOSWidgets/1.0 (Electron)' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          done(reject, new Error('HTTP ' + res.statusCode));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 4 * 1024 * 1024) {
            request.destroy();
            done(reject, new Error('图片过大'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => done(resolve, Buffer.concat(chunks)));
      }
    );

    request.on('error', (err) => done(reject, err));
    request.setTimeout(limit, () => {
      request.destroy(new Error('请求超时'));
    });
  });
}

function toIconDataUrl(image) {
  if (!image || image.isEmpty()) return '';
  const size = image.getSize();
  const width = size.width || 0;
  if (!width) return '';
  const resized = width > 128 ? image.resize({ width: 128 }) : image;
  try {
    return resized.toDataURL();
  } catch (err) {
    return '';
  }
}

function findSteamLocalIcon(appId, libraries) {
  for (const lib of libraries) {
    const base = path.join(lib, 'appcache', 'librarycache');
    for (const suffix of ['_icon.jpg', '_logo.png']) {
      const candidate = path.join(base, appId + suffix);
      if (existsFile(candidate)) return candidate;
    }
  }
  return '';
}

async function resolveIcon(game, libraries) {
  const key = game.gameId || game.name;
  if (iconCache.has(key)) return iconCache.get(key);

  let dataUrl = '';

  if (game.appId) {
    const local = findSteamLocalIcon(game.appId, libraries);
    if (local) {
      try {
        dataUrl = toIconDataUrl(nativeImage.createFromPath(local));
      } catch (err) {
        dataUrl = '';
      }
    }

    if (!dataUrl) {
      const cdnList = [
        'https://steamcdn-a.akamaihd.net/steam/apps/' + game.appId + '/logo.png',
        'https://cdn.cloudflare.steamstatic.com/steam/apps/' + game.appId + '/logo.png'
      ];
      for (const url of cdnList) {
        try {
          const buf = await httpsGetBuffer(url, 8000);
          dataUrl = toIconDataUrl(nativeImage.createFromBuffer(buf));
          if (dataUrl) break;
        } catch (err) {
          /* 换下一个图标源 */
        }
      }
    }
  }

  if (!dataUrl && game.launchPath && existsFile(game.launchPath)) {
    try {
      const image = await app.getFileIcon(game.launchPath, { size: 'normal' });
      dataUrl = toIconDataUrl(image);
    } catch (err) {
      dataUrl = '';
    }
  }

  iconCache.set(key, dataUrl);
  return dataUrl;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const runners = [];
  for (let i = 0; i < Math.min(limit, items.length); i += 1) runners.push(run());
  await Promise.all(runners);
  return results;
}

ipcMain.handle('get-games', async () => {
  try {
    const found = [];
    const libraryRoots = [];
    const visited = new Set();

    const registryPath = await readSteamPathFromRegistry();
    if (registryPath && isDirectory(registryPath)) libraryRoots.push(registryPath);

    for (const candidate of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) {
      if (isDirectory(candidate)) libraryRoots.push(candidate);
    }

    const known = new Set();
    for (const root of libraryRoots) {
      const key = root.toLowerCase();
      if (known.has(key)) continue;
      known.add(key);
      visited.add(root);
    }

    const extraLibraries = [];
    for (const root of Array.from(visited)) {
      try {
        const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
        for (const extra of parseLibraryFolders(vdf)) {
          const key = extra.toLowerCase();
          if (known.has(key)) continue;
          known.add(key);
          extraLibraries.push(extra);
        }
      } catch (err) {
        /* 没有 libraryfolders.vdf 就只扫描默认库 */
      }
    }

    const allLibraries = Array.from(visited).concat(extraLibraries);
    for (const library of allLibraries) scanSteamLibrary(library, found);

    scanEpic(found);

    const dedup = new Map();
    for (const game of found) {
      const key = game.name.toLowerCase();
      if (!dedup.has(key)) dedup.set(key, game);
    }

    const games = Array.from(dedup.values());
    games.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

    await mapLimit(games, 6, async (game) => {
      game.icon = await resolveIcon(game, allLibraries);
    });

    return { ok: true, games };
  } catch (err) {
    return { ok: false, games: [], error: String((err && err.message) || err) };
  }
});

ipcMain.handle('open-game', async (_event, game) => {
  const payload = game && typeof game === 'object' ? game : {};

  const appId = String(payload.appId || '').replace(/[^\d]/g, '');
  if (appId) {
    try {
      await shell.openExternal('steam://rungameid/' + appId);
      return { ok: true, via: 'steam' };
    } catch (err) {
      return { ok: false, error: 'Steam 启动失败：' + String((err && err.message) || err) };
    }
  }

  const launchPath = String(payload.launchPath || '').trim();
  if (launchPath && existsFile(launchPath)) {
    const message = await shell.openPath(launchPath);
    if (!message) return { ok: true, via: 'exe' };
    return { ok: false, error: '启动失败：' + message };
  }

  return { ok: false, error: '无法启动该游戏' };
});

/* ------------------------------------------------------------------ */
/* 窗口尺寸 / 置顶                                                     */
/* ------------------------------------------------------------------ */

ipcMain.on('set-size', (event, width, height) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;

  const display = screen.getDisplayMatching(win.getBounds());
  const wa = display.workArea;

  const targetW = Math.max(MIN_SIZE, Math.min(Math.round(Number(width) || 0), Math.round(wa.width)));
  const targetH = Math.max(MIN_SIZE, Math.min(Math.round(Number(height) || 0), Math.round(wa.height)));

  if (!Number.isFinite(targetW) || !Number.isFinite(targetH)) return;
  win.setSize(targetW, targetH, false);
});

ipcMain.on('set-always-on-top', (event, value) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(!!value, 'floating');
});

/* ------------------------------------------------------------------ */
/* 拖动：主进程按光标位置移动窗口                                       */
/* Windows 下 CSS 的 -webkit-app-region: drag 走 WM_NCHITTEST，           */
/* setMovable(false) 管不住它，所以拖动改成自己实现，锁定才真的生效。     */
/* ------------------------------------------------------------------ */

let dragSession = null;

function stopDrag() {
  if (!dragSession) return;
  const { timer, win, name } = dragSession;
  dragSession = null;
  if (timer) clearInterval(timer);
  if (win && !win.isDestroyed()) captureBounds(name, win);
}

ipcMain.on('drag-start', (event) => {
  stopDrag();

  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;

  const name = win.__widgetName || '';
  if (name && widgetPrefs(name).locked) return; /* 锁定的窗口不接受拖动 */

  const cursor = screen.getCursorScreenPoint();
  const [wx, wy] = win.getPosition();

  dragSession = {
    win,
    name,
    dx: cursor.x - wx,
    dy: cursor.y - wy,
    lastX: cursor.x,
    lastY: cursor.y,
    still: 0,
    timer: setInterval(() => {
      if (!dragSession || !dragSession.win || dragSession.win.isDestroyed()) {
        stopDrag();
        return;
      }
      const point = screen.getCursorScreenPoint();

      /* 光标停住 1.2 秒就认为拖拽结束（防止 mouseup 落在窗口外收不到） */
      if (point.x === dragSession.lastX && point.y === dragSession.lastY) {
        dragSession.still += 16;
        if (dragSession.still > 1200) {
          stopDrag();
          return;
        }
      } else {
        dragSession.still = 0;
        dragSession.lastX = point.x;
        dragSession.lastY = point.y;
      }

      try {
        dragSession.win.setPosition(point.x - dragSession.dx, point.y - dragSession.dy, false);
      } catch (err) {
        stopDrag();
      }
    }, 16)
  };
});

ipcMain.on('drag-end', () => stopDrag());

/* ------------------------------------------------------------------ */
/* 生命周期                                                            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 显示 / 隐藏 / 退出（托盘 + 快捷键恢复）                             */
/* ------------------------------------------------------------------ */

function ensureWidgets() {
  for (const name of WIDGET_ORDER) {
    const win = windows[name];
    if (!win || win.isDestroyed()) createWidget(name);
  }
}

function showAllWidgets() {
  ensureWidgets();
  for (const name of WIDGET_ORDER) {
    const win = windows[name];
    if (!win || win.isDestroyed()) continue;
    win.__hiddenByUser = false;
    if (win.isMinimized()) win.restore();
    win.setSkipTaskbar(true);
    win.showInactive();
  }
}

function hideAllWidgets() {
  for (const name of WIDGET_ORDER) {
    const win = windows[name];
    if (!win || win.isDestroyed()) continue;
    win.__hiddenByUser = true;
    win.hide();
  }
}

function toggleAllWidgets() {
  const anyVisible = WIDGET_ORDER.some((name) => {
    const win = windows[name];
    return win && !win.isDestroyed() && win.isVisible() && !win.__hiddenByUser;
  });
  if (anyVisible) hideAllWidgets();
  else showAllWidgets();
}

function quitApp() {
  isQuitting = true;
  try {
    globalShortcut.unregisterAll();
  } catch (err) {
    /* 忽略注销失败 */
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  app.quit();
}

function createTray() {
  const image = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
  tray = new Tray(image);
  tray.setToolTip('iOS 小组件（单击显示 / 隐藏）');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示所有小组件', click: () => showAllWidgets() },
      { label: '隐藏所有小组件', click: () => hideAllWidgets() },
      { type: 'separator' },
      { label: '退出', click: () => quitApp() }
    ])
  );
  tray.on('click', () => toggleAllWidgets());
  tray.on('double-click', () => showAllWidgets());
  return tray;
}

app.whenReady().then(() => {
  statePath = path.join(app.getPath('userData'), 'widgets-state.json');
  readState();

  for (const name of WIDGET_ORDER) createWidget(name);

  createTray();

  /* Ctrl+Alt+W：Win+D 之后一键把所有小组件拉回桌面 */
  globalShortcut.register('Control+Alt+W', () => toggleAllWidgets());

  app.on('activate', () => showAllWidgets());
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  try {
    globalShortcut.unregisterAll();
  } catch (err) {
    /* 忽略 */
  }
});

app.on('window-all-closed', () => {
  /* 托盘常驻：窗口全隐/全关时不自动退出，只有托盘“退出”才结束进程 */
  if (isQuitting) app.quit();
});
