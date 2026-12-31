'use strict';

const { app, BrowserWindow, ipcMain, Menu, screen } = require('electron');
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
  widgetState[name] = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height
  };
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
  const menu = Menu.buildFromTemplate([
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: win.isAlwaysOnTop(),
      click: (item) => {
        if (win.isDestroyed()) return;
        win.setAlwaysOnTop(!!item.checked, 'floating');
      }
    },
    { type: 'separator' },
    {
      label: '退出所有小组件',
      click: () => {
        app.quit();
      }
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

  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'widgets', name + '.html'));

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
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

ipcMain.handle('get-battery', async () => {
  try {
    const data = await si.battery();
    const pick = (camel, lower) => (data[camel] !== undefined ? data[camel] : data[lower]);
    return {
      hasBattery: !!pick('hasBattery', 'hasbattery'),
      percent: Number(pick('percent', 'percent')) || 0,
      isCharging: !!pick('isCharging', 'ischarging'),
      acConnected: !!pick('acConnected', 'acconnected'),
      timeRemaining: Number(pick('timeRemaining', 'timeremaining')) || 0
    };
  } catch (err) {
    return {
      hasBattery: false,
      percent: 0,
      isCharging: false,
      acConnected: false,
      timeRemaining: 0
    };
  }
});

/* ------------------------------------------------------------------ */
/* 天气                                                                */
/* ------------------------------------------------------------------ */

async function geocodeCity(city) {
  const url =
    'https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&format=json&name=' +
    encodeURIComponent(city);
  const data = await httpsGetJson(url);
  const hit = data && Array.isArray(data.results) ? data.results[0] : null;
  if (!hit || typeof hit.latitude !== 'number' || typeof hit.longitude !== 'number') {
    return null;
  }
  return {
    latitude: hit.latitude,
    longitude: hit.longitude,
    name: hit.name || city
  };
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
  try {
    const query = typeof city === 'string' ? city.trim() : '';

    let place = null;
    if (query) place = await geocodeCity(query);
    if (!place) place = await locateByIp();
    if (!place) place = { latitude: 39.9042, longitude: 116.4074, name: '北京' };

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

    return {
      ok: true,
      city: place.name || query || '北京',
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
    return { ok: false, error: String((err && err.message) || err) };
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
    if (!/^appmanifest_\d+\.acf$/i.test(entry)) continue;

    let text = '';
    try {
      text = fs.readFileSync(path.join(appsDir, entry), 'utf8');
    } catch (err) {
      continue;
    }

    const match = text.match(/"name"\s+"([^"]*)"/i);
    if (!match) continue;

    const name = match[1].trim();
    if (!name) continue;
    if (/redistributable/i.test(name)) continue;
    if (/^proton\b/i.test(name)) continue;

    out.push({ name, source: 'Steam' });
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
      out.push({ name, source: 'Epic' });
    } catch (err) {
      /* 单个清单损坏不影响整体 */
    }
  }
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

    return { ok: true, games };
  } catch (err) {
    return { ok: false, games: [], error: String((err && err.message) || err) };
  }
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
/* 生命周期                                                            */
/* ------------------------------------------------------------------ */

app.whenReady().then(() => {
  statePath = path.join(app.getPath('userData'), 'widgets-state.json');
  readState();

  for (const name of WIDGET_ORDER) createWidget(name);

  app.on('activate', () => {
    for (const name of WIDGET_ORDER) {
      if (!windows[name]) createWidget(name);
    }
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
