'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getBattery: () => ipcRenderer.invoke('get-battery'),
  getWeather: (city) => ipcRenderer.invoke('get-weather', typeof city === 'string' ? city : ''),
  getGames: () => ipcRenderer.invoke('get-games'),
  setSize: (width, height) => ipcRenderer.send('set-size', width, height),
  setAlwaysOnTop: (value) => ipcRenderer.send('set-always-on-top', !!value)
});
