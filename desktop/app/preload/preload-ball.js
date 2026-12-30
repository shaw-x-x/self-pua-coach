// 预加载桥（悬浮球 / 缩放条 / 今日督学面板）：只暴露悬浮球所需的最小集合 window.ballApi
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ballApi', {
  summary: () => ipcRenderer.invoke('ball:summary'),
  onSummary: cb => { if (typeof cb === 'function') ipcRenderer.on('ball:summary', (_e, s) => { try { cb(s); } catch (_) {} }); },
  onActive: cb => { if (typeof cb === 'function') ipcRenderer.on('ball:active', (_e, v) => { try { cb(!!v); } catch (_) {} }); },
  dragStart: () => ipcRenderer.send('ball:drag-start'),
  dragMove: () => ipcRenderer.send('ball:drag-move'),
  dragEnd: () => ipcRenderer.send('ball:drag-end'),
  click: () => ipcRenderer.send('ball:click'),
  context: () => ipcRenderer.send('ball:context'),
  hover: () => ipcRenderer.send('ball:hover'),
  hoverEnd: () => ipcRenderer.send('ball:hover-end'),
  zoomStep: dir => ipcRenderer.send('ball:zoom-step', dir),
  hidePanel: () => ipcRenderer.send('panel:hide'),
  resizePanel: h => ipcRenderer.send('panel:resize', h),
  command: cmd => ipcRenderer.send('panel:command', cmd),
});
