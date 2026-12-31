'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 订阅主进程推送：返回取消订阅函数，避免渲染层重复绑定。
 */
function on(channel, handler) {
  const listener = (_event, payload) => {
    try {
      handler(payload);
    } catch (err) {
      /* 渲染层异常不外抛，避免影响窗口 */
    }
  };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  getBattery: () => ipcRenderer.invoke('get-battery'),
  getWeather: (city) => ipcRenderer.invoke('get-weather', typeof city === 'string' ? city : ''),
  getGames: () => ipcRenderer.invoke('get-games'),
  openGame: (game) => ipcRenderer.invoke('open-game', game),
  setSize: (width, height) => ipcRenderer.send('set-size', width, height),
  setAlwaysOnTop: (value) => ipcRenderer.send('set-always-on-top', !!value),

  /* 拖动窗口（由主进程按光标移动，锁定时主进程直接忽略） */
  startDrag: () => ipcRenderer.send('drag-start'),
  stopDrag: () => ipcRenderer.send('drag-end'),

  /* 锁定状态变化（右键菜单 → 主进程 → 渲染层） */
  onLockChange: (handler) => on('lock-changed', handler),
  onSizeLockChange: (handler) => on('size-lock-changed', handler)
});
