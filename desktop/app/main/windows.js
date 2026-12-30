// 窗口管理：主窗口（系统原生窗口框、bounds 记忆、关闭到托盘）与设置窗口（单实例）
const path = require('path');
const { BrowserWindow, screen, app } = require('electron');
const config = require('./config');
const logger = require('./logger');

const DEFAULT_W = 1120;
const DEFAULT_H = 740;
const MIN_W = 860;
const MIN_H = 560;

let win = null;
let settingsWin = null;
let quitting = false;
let trayAvailable = false;

const preloadMain = () => path.join(__dirname, '..', 'preload', 'preload-main.js');
const iconPath = () => path.join(__dirname, '..', 'assets', 'icon.png');
const renderer = (...p) => path.join(__dirname, '..', 'renderer', ...p);

function secure(w) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, url) => { if (!String(url).startsWith('file://')) e.preventDefault(); });
}

function visibleBounds(b) {
  if (!b || ![b.x, b.y, b.width, b.height].every(n => Number.isFinite(n))) return null;
  if (b.width < MIN_W || b.height < MIN_H) return null;
  try {
    const displays = screen.getAllDisplays();
    const ok = displays.some(d => {
      const a = d.workArea;
      const ix = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
      const iy = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
      return ix >= 120 && iy >= 80; // 至少露出一部分，避免窗口在已断开的显示器外
    });
    return ok ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } : null;
  } catch (_) { return null; }
}

function createMainWindow() {
  const saved = (config.get() || {}).window || {};
  const b = visibleBounds(saved.bounds);
  win = new BrowserWindow({
    width: b ? b.width : DEFAULT_W,
    height: b ? b.height : DEFAULT_H,
    ...(b ? { x: b.x, y: b.y } : {}),
    minWidth: MIN_W,
    minHeight: MIN_H,
    show: false,
    backgroundColor: '#f4f2ec',
    title: '自我 PUA 督学',
    icon: iconPath(),
    webPreferences: {
      preload: preloadMain(),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => { if (win && !win.isDestroyed()) win.show(); });

  let t = 0;
  const persist = () => {
    if (!win || win.isDestroyed()) return;
    try { config.setWindow(win.getNormalBounds(), win.isMaximized()); } catch (_) {}
  };
  const persistSoon = () => { clearTimeout(t); t = setTimeout(persist, 300); };
  ['resize', 'move', 'maximize', 'unmaximize'].forEach(ev => win.on(ev, persistSoon));
  win.on('close', e => {
    clearTimeout(t); persist();
    const closeToTray = ((config.get() || {}).general || {}).closeToTray !== false;
    logger.info('main window close requested quitting=' + quitting + ' closeToTray=' + closeToTray + ' tray=' + trayAvailable);
    if (!quitting && closeToTray && trayAvailable) {
      e.preventDefault();
      win.hide();
      logger.info('main window hidden to tray');
    }
  });
  win.on('closed', () => {
    win = null;
    // 非托盘常驻（「关闭即退出」）或托盘不可用：关闭主窗口即退出应用
    if (!quitting) app.quit();
  });

  secure(win);
  win.loadFile(renderer('main', 'index.html'));
  logger.info('main window created');
  return win;
}

function getMainWindow() { return win && !win.isDestroyed() ? win : null; }

// 显示并聚焦主窗口（托盘/悬浮球/第二实例统一入口）
function showMain() {
  let w = getMainWindow();
  if (!w) { w = createMainWindow(); }
  if (w.isMinimized()) w.restore();
  if (!w.isVisible()) w.show();
  try { w.focus(); } catch (_) {}
  return w;
}

function hideMain() { const w = getMainWindow(); if (w) w.hide(); }

/* ---------------- 设置窗口 ---------------- */
function openSettings(section) {
  const sec = String(section || '').replace(/[^a-z-]/gi, '');
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (sec) { try { settingsWin.webContents.send('settings:route', sec); } catch (_) {} }
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    try { settingsWin.focus(); } catch (_) {}
    return settingsWin;
  }
  settingsWin = new BrowserWindow({
    width: 760, height: 720, minWidth: 660, minHeight: 540,
    show: false, backgroundColor: '#f4f2ec', title: '设置 · 自我 PUA 督学', icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: { preload: preloadMain(), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  settingsWin.setMenuBarVisibility(false);
  secure(settingsWin);
  settingsWin.once('ready-to-show', () => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.show(); });
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.loadFile(renderer('settings', 'index.html'), sec ? { hash: sec } : undefined);
  logger.info('settings window opened' + (sec ? ' section=' + sec : ''));
  return settingsWin;
}

function getSettingsWindow() { return settingsWin && !settingsWin.isDestroyed() ? settingsWin : null; }

module.exports = {
  createMainWindow, getMainWindow, showMain, hideMain, openSettings, getSettingsWindow,
  setQuitting: v => { quitting = !!v; },
  isQuitting: () => quitting,
  setTrayAvailable: v => { trayAvailable = !!v; },
};
