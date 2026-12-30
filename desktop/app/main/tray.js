// 系统托盘：打开主窗口 / 显示悬浮球（复选）/ 立即催我 / 设置 / 退出
const path = require('path');
const { Tray, Menu, nativeImage } = require('electron');
const logger = require('./logger');

let tray = null;
let hooks = {};

function create(h) {
  hooks = h || {};
  if (tray) return tray;
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
    if (img.isEmpty()) logger.warn('tray icon image empty');
    tray = new Tray(img);
    tray.setToolTip('自我 PUA 督学');
    tray.on('click', () => { if (hooks.onShowMain) hooks.onShowMain(); });
    tray.on('double-click', () => { if (hooks.onShowMain) hooks.onShowMain(); });
    refresh();
    logger.info('tray created');
  } catch (e) {
    logger.warn('tray create failed: ' + e.message);
    tray = null;
  }
  return tray;
}

function refresh() {
  if (!tray) return;
  const ballVisible = hooks.isBallVisible ? !!hooks.isBallVisible() : true;
  const menu = Menu.buildFromTemplate([
    { label: '打开主窗口', click: () => { if (hooks.onShowMain) hooks.onShowMain(); } },
    { label: '显示悬浮球', type: 'checkbox', checked: ballVisible, click: item => { if (hooks.onToggleBall) hooks.onToggleBall(!!item.checked); } },
    { label: '立即催我', click: () => { if (hooks.onUrge) hooks.onUrge(); } },
    { type: 'separator' },
    { label: '设置…', click: () => { if (hooks.onSettings) hooks.onSettings(); } },
    { type: 'separator' },
    { label: '退出', click: () => { if (hooks.onQuit) hooks.onQuit(); } },
  ]);
  tray.setContextMenu(menu);
}

function destroy() {
  if (tray) { try { tray.destroy(); } catch (_) {} tray = null; }
}

module.exports = { create, refresh, destroy, get exists() { return !!tray; } };
