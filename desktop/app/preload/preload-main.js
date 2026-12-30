// 预加载桥（主窗口 / 设置窗口）：暴露最小 IPC 接口 window.spua（contextIsolation + sandbox）
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  if (typeof cb !== 'function') return;
  ipcRenderer.on(channel, (_e, ...args) => { try { cb(...args); } catch (_) {} });
};

contextBridge.exposeInMainWorld('spua', {
  platform: process.platform,
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    save: v => ipcRenderer.invoke('config:save', v),
    test: v => ipcRenderer.invoke('config:test', v),
    clear: () => ipcRenderer.invoke('config:clear'),
    onChanged: cb => on('config:changed', cb),
  },
  chat: v => ipcRenderer.invoke('model:chat', v),
  obsidian: {
    record: v => ipcRenderer.invoke('obsidian:record', v),
    status: () => ipcRenderer.invoke('obsidian:status'),
    pickVault: () => ipcRenderer.invoke('obsidian:pick-vault'),
    setVault: p => ipcRenderer.invoke('obsidian:set-vault', p),
    clearVault: () => ipcRenderer.invoke('obsidian:clear-vault'),
    onChanged: cb => on('obsidian:changed', cb),
  },
  store: {
    load: () => ipcRenderer.invoke('store:load'),
    save: v => ipcRenderer.invoke('store:save', v),
    saveSync: v => ipcRenderer.sendSync('store:save-sync', v),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    open: section => ipcRenderer.invoke('settings:open', section),
    setGeneral: patch => ipcRenderer.invoke('settings:set-general', patch),
    setUpdate: patch => ipcRenderer.invoke('settings:set-update', patch),
    onRoute: cb => on('settings:route', cb),
  },
  update: {
    state: () => ipcRenderer.invoke('update:state'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: cb => on('update:status', cb),
  },
  welcome: {
    get: () => ipcRenderer.invoke('welcome:get'),
    finish: p => ipcRenderer.invoke('welcome:finish', p),
    open: () => ipcRenderer.invoke('welcome:open'),
  },
  ball: {
    setVisible: v => ipcRenderer.invoke('ball:set-visible', v),
    onVisibility: cb => on('ball:visibility', cb),
  },
  app: {
    info: () => ipcRenderer.invoke('app:info'),
    openPath: which => ipcRenderer.invoke('app:open-path', which),
  },
  // 主进程转发的命令（托盘 / 悬浮球面板）：生成清单、催我、打开任务详情等
  onCommand: cb => on('spua:command', cb),
});
