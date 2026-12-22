'use strict';

const { contextBridge, ipcRenderer } = require('electron');

if (location.pathname.endsWith('/locked.html')) {
  contextBridge.exposeInMainWorld('gate', Object.freeze({
    list: () => ipcRenderer.invoke('duo:people'),
    unlock: (id, pin) => ipcRenderer.invoke('duo:unlock', { id, pin }),
    recover: (id, code, next, confirm) => ipcRenderer.invoke('duo:recover', { id, code, next, confirm }),
    onReset: callback => ipcRenderer.on('duo:clear-pin', () => callback())
  }));
} else {
  ipcRenderer.on('duo:cover', () => { document.documentElement.hidden = true; });
  contextBridge.exposeInMainWorld('duo', Object.freeze({
    profile: (action, data) => ipcRenderer.invoke('duo:profile', action, data),
    lock: id => ipcRenderer.invoke('duo:lock', id),
    platform: process.platform,
    update: () => ipcRenderer.invoke('duo:update'),
    answerPrompt: (id, accepted) => ipcRenderer.invoke('duo:answer-prompt', id, accepted),
    getState: () => ipcRenderer.invoke('duo:state'),
    switchWorkspace: (id) => ipcRenderer.invoke('duo:workspace', id),
    setNotifications: (enabled, id) => ipcRenderer.invoke('duo:notifications', enabled, id),
    switchAccount: (id) => ipcRenderer.invoke('duo:switch', id),
    reorder: (ids) => ipcRenderer.invoke('duo:reorder', ids),
    setGroupApps: (enabled) => ipcRenderer.invoke('duo:group-apps', enabled),
    setMemorySaver: enabled => ipcRenderer.invoke('duo:memory-saver', enabled),
    sleepBackgroundApps: () => ipcRenderer.invoke('duo:sleep-background'),
    setMode: mode => ipcRenderer.invoke('duo:set-mode', mode),
    modeMenu: x => ipcRenderer.invoke('duo:mode-menu', x),
    onModeMenu: callback => { ipcRenderer.on('duo:mode-menu', (_, payload) => callback(payload)); },
    chooseMode: (mode, focus) => ipcRenderer.send('duo:mode-choice', mode, focus),
    reload: () => ipcRenderer.invoke('duo:reload'),
    browse: (offset) => ipcRenderer.invoke('duo:browse', offset),
    go: (text) => ipcRenderer.invoke('duo:go', text),
    history: (action, value) => ipcRenderer.invoke('duo:history', action, value),
    signedIn: () => ipcRenderer.invoke('duo:signed-in'),
    onFocusAddress: (callback) => { ipcRenderer.on('duo:focus-address', () => callback()); },
    zoom: (step) => ipcRenderer.invoke('duo:zoom', step),
    help: () => ipcRenderer.invoke('duo:help'),
    menu: () => ipcRenderer.invoke('duo:menu'),
    tabMenu: (id) => ipcRenderer.invoke('duo:tab-menu', id),
    edit: (editing, page) => ipcRenderer.invoke('duo:edit', editing, page),
    setAI: (field, value) => ipcRenderer.invoke('duo:ai', field, value),
    connectAI: client => ipcRenderer.invoke('duo:connect-ai', client),
    loginAI: client => ipcRenderer.invoke('duo:login-ai', client),
    copyAI: key => ipcRenderer.invoke('duo:copy-ai', key),
    setTheme: (id) => ipcRenderer.invoke('duo:theme', id),
    setThemeSchedule: (schedule) => ipcRenderer.invoke('duo:theme-schedule', schedule),
    setSiteMode: (mode) => ipcRenderer.invoke('duo:site-mode', mode),
    setThemeMotion: (enabled) => ipcRenderer.invoke('duo:theme-motion', enabled),
    setOnBar: (id, onBar) => ipcRenderer.invoke('duo:on-bar', id, onBar),
    // The window's page says which tooltip to show (null hides it); tip.html draws it.
    tip: (tip) => ipcRenderer.invoke('duo:tip', tip),
    // tip.html answers with the place of the bubble it drew.
    tipDrawn: (bubble) => ipcRenderer.send('duo:tip-drawn', bubble),
    onTip: (callback) => { ipcRenderer.on('duo:tip', (_event, tip) => callback(tip)); },
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('duo:state', listener);
      return () => ipcRenderer.removeListener('duo:state', listener);
    }
  }));
}
