// 独立悬浮球：无边框透明置顶窗（ball）+ 缩放条窗（zoom）+ 今日督学面板窗（panel）
// 职责：窗口创建与定位（多显示器/高 DPI）、跨屏拖拽、缩放档位持久化、与主窗口数据联动（store.summary 广播）
const path = require('path');
const { BrowserWindow, screen, ipcMain, app } = require('electron');
const config = require('./config');
const store = require('./store');
const logger = require('./logger');

const BASE = 84;                       // 100% 时球体像素直径
const PAD = 10;                        // 球窗口四周透明留白（容纳阴影）
const ZOOMS = [64, 74, 84, 94, 100];   // 缩放档位（%），步进 10
const ZOOM_W = 128, ZOOM_H = 44;       // 缩放条窗口尺寸（含阴影留白）
const PANEL_W = 304;                   // 面板窗口宽
let panelH = 360;

let ballWin = null, zoomWin = null, panelWin = null;
let drag = null;
let hoverTimer = 0, zoomWatch = 0, zoomOutside = 0;
let lastPanelBlurAt = 0;
let visibilityCb = null;

const preload = () => path.join(__dirname, '..', 'preload', 'preload-ball.js');
const iconPath = () => path.join(__dirname, '..', 'assets', 'icon.png');
const renderer = (...p) => path.join(__dirname, '..', 'renderer', ...p);

function normZoom(z) {
  const n = +z;
  if (!Number.isFinite(n)) return 74;
  let best = ZOOMS[1];
  for (const v of ZOOMS) if (Math.abs(v - n) < Math.abs(best - n)) best = v;
  return best;
}
const winSize = zoom => Math.round(BASE * normZoom(zoom) / 100) + 2 * PAD;

function secure(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!String(url).startsWith('file://')) e.preventDefault(); });
}

function nearestDisplay(x, y) {
  try { return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }); }
  catch (_) { return screen.getPrimaryDisplay(); }
}

// 把窗口位置夹取到最近显示器的工作区内（pad 为窗口内的透明留白，保证可见球体不越界）
function clampWin(x, y, w, h, pad) {
  const d = nearestDisplay(x + w / 2, y + h / 2);
  const wa = d.workArea;
  const minX = wa.x - pad, maxX = wa.x + wa.width - w + pad;
  const minY = wa.y - pad, maxY = wa.y + wa.height - h + pad;
  return {
    x: Math.round(Math.min(Math.max(maxX, minX), Math.max(minX, Math.min(maxX, x)))),
    y: Math.round(Math.min(Math.max(maxY, minY), Math.max(minY, Math.min(maxY, y)))),
  };
}

function defaultBallPos(zoom) {
  let wa;
  try { wa = screen.getPrimaryDisplay().workArea; } catch (_) { return { x: 100, y: 100 }; }
  const size = winSize(zoom);
  return { x: Math.round(wa.x + wa.width - 20 - (size - PAD)), y: Math.round(wa.y + wa.height - 20 - (size - PAD)) };
}

function initialBallPos(zoom) {
  const b = (config.get().ball || {});
  const size = winSize(zoom);
  if (Number.isFinite(b.x) && Number.isFinite(b.y)) return clampWin(b.x, b.y, size, size, PAD);
  return defaultBallPos(zoom);
}

function getSummary() {
  const s = store.summary() || { empty: true };
  return { ...s, zoom: normZoom((config.get().ball || {}).zoom), visible: !!(ballWin && !ballWin.isDestroyed() && ballWin.isVisible()) };
}

function broadcastSummary() {
  const s = getSummary();
  for (const w of [ballWin, panelWin, zoomWin]) {
    if (w && !w.isDestroyed() && !w.webContents.isLoading()) {
      try { w.webContents.send('ball:summary', s); } catch (_) {}
    }
  }
}

/* ---------------- 悬浮球窗口 ---------------- */
function createBallWindow() {
  if (ballWin && !ballWin.isDestroyed()) return ballWin;
  const zoom = normZoom((config.get().ball || {}).zoom);
  const size = winSize(zoom);
  const pos = initialBallPos(zoom);
  ballWin = new BrowserWindow({
    width: size, height: size, x: pos.x, y: pos.y,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false,
    show: false, title: '今日督学', icon: iconPath(),
    webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  try { ballWin.setAlwaysOnTop(true, 'floating'); } catch (_) {}
  try { ballWin.setVisibleOnAllWorkspaces(true); } catch (_) {}
  ballWin.setMenuBarVisibility(false);
  secure(ballWin);
  ballWin.once('ready-to-show', () => { if (ballWin && !ballWin.isDestroyed()) ballWin.showInactive(); });
  ballWin.on('closed', () => { ballWin = null; stopZoomWatch(); });
  ballWin.loadFile(renderer('ball', 'index.html'));
  logger.info('ball window created zoom=' + zoom + ' pos=' + pos.x + ',' + pos.y);
  return ballWin;
}

/* ---------------- 缩放条窗口 ---------------- */
function ensureZoomWindow() {
  if (zoomWin && !zoomWin.isDestroyed()) return zoomWin;
  zoomWin = new BrowserWindow({
    width: ZOOM_W, height: ZOOM_H, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false,
    show: false, title: '悬浮球缩放',
    webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  });
  try { zoomWin.setAlwaysOnTop(true, 'floating'); } catch (_) {}
  zoomWin.setMenuBarVisibility(false);
  secure(zoomWin);
  zoomWin.on('closed', () => { zoomWin = null; });
  zoomWin.loadFile(renderer('ball', 'zoom.html'));
  return zoomWin;
}

function placeZoom() {
  if (!zoomWin || !ballWin) return;
  const b = ballWin.getBounds();
  const d = screen.getDisplayMatching(b);
  const wa = d.workArea;
  let x = b.x + b.width / 2 - ZOOM_W / 2;
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - ZOOM_W));
  let y = b.y + PAD - ZOOM_H + 14; // 贴在球视觉上方
  if (y < wa.y) y = b.y + b.height - PAD - 14; // 顶部放不下 → 放到球下方
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - ZOOM_H));
  zoomWin.setBounds({ x: Math.round(x), y: Math.round(y), width: ZOOM_W, height: ZOOM_H });
}

function startZoomWatch() {
  stopZoomWatch();
  zoomOutside = 0;
  zoomWatch = setInterval(() => {
    if (!zoomWin || !zoomWin.isVisible() || !ballWin) { stopZoomWatch(); return; }
    let c;
    try { c = screen.getCursorScreenPoint(); } catch (_) { return; }
    const inBall = hit(ballWin.getBounds(), handleBounds(ballWin), c);
    const inZoom = hit(zoomWin.getBounds(), handleBounds(zoomWin), c);
    if (inBall || inZoom || (panelWin && panelWin.isVisible())) zoomOutside = 0;
    else if (++zoomOutside >= 3) hideZoom();
  }, 160);
}
function stopZoomWatch() { if (zoomWatch) { clearInterval(zoomWatch); zoomWatch = 0; } }
// 球与缩放条窗口自身无边框透明；直接以窗口 bounds 作为命中区（留白仅 6–10px，可忽略）
function handleBounds(w) { return w.getBounds(); }
function hit(b, _b2, p) { return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height; }

function showZoom() {
  if (!ballWin || !(config.get().ball || {}).visible) return;
  const z = ensureZoomWindow();
  const doShow = () => {
    if (!zoomWin || !ballWin) return;
    zoomWin.webContents.send('ball:summary', getSummary());
    placeZoom();
    zoomWin.showInactive();
    startZoomWatch();
  };
  if (z.webContents.isLoading()) z.webContents.once('did-finish-load', doShow); else doShow();
}

function hideZoom() {
  stopZoomWatch();
  clearTimeout(hoverTimer); hoverTimer = 0;
  if (zoomWin && !zoomWin.isDestroyed() && zoomWin.isVisible()) zoomWin.hide();
}

/* ---------------- 今日督学面板窗口 ---------------- */
function ensurePanelWindow() {
  if (panelWin && !panelWin.isDestroyed()) return panelWin;
  panelWin = new BrowserWindow({
    width: PANEL_W, height: panelH, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: true,
    show: false, title: '今日督学',
    webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  try { panelWin.setAlwaysOnTop(true, 'floating'); } catch (_) {}
  panelWin.setMenuBarVisibility(false);
  secure(panelWin);
  panelWin.on('blur', () => { if (panelWin && panelWin.isVisible()) hidePanel(); });
  panelWin.on('closed', () => { panelWin = null; });
  panelWin.loadFile(renderer('ball', 'panel.html'));
  return panelWin;
}

function placePanel() {
  if (!panelWin || !ballWin) return;
  const b = ballWin.getBounds();
  const d = screen.getDisplayMatching(b);
  const wa = d.workArea;
  const gap = 10;
  let x = b.x + b.width - PAD + gap; // 优先放球右侧
  if (x + PANEL_W > wa.x + wa.width) x = b.x + PAD - gap - PANEL_W; // 右侧不够 → 放左侧
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - PANEL_W));
  let y = Math.round(b.y + b.height / 2 - panelH / 2);
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - panelH));
  panelWin.setBounds({ x, y, width: PANEL_W, height: Math.max(120, Math.min(panelH, wa.height)) });
}

function showPanel() {
  if (!ballWin) return;
  hideZoom();
  const p = ensurePanelWindow();
  const doShow = () => {
    if (!panelWin || !ballWin) return;
    panelWin.webContents.send('ball:summary', getSummary());
    placePanel();
    panelWin.show();
    try { panelWin.focus(); } catch (_) {}
    if (!ballWin.isDestroyed()) { try { ballWin.webContents.send('ball:active', true); } catch (_) {} }
    logger.info('panel shown');
  };
  if (p.webContents.isLoading()) p.webContents.once('did-finish-load', doShow); else doShow();
}

function hidePanel() {
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) {
    lastPanelBlurAt = Date.now();
    panelWin.hide();
    if (ballWin && !ballWin.isDestroyed()) { try { ballWin.webContents.send('ball:active', false); } catch (_) {} }
    logger.info('panel hidden');
  }
}

function onBallClick() {
  if (panelWin && panelWin.isVisible()) { hidePanel(); return; }
  if (Date.now() - lastPanelBlurAt < 350) { hidePanel(); return; } // 刚好因点击悬浮球导致面板失焦收起 → 本次点击视为关闭
  showPanel();
}

/* ---------------- 拖拽（主进程读取真实光标，跨显示器/高 DPI 稳定） ---------------- */
function dragStart() {
  if (!ballWin) return;
  hidePanel(); hideZoom();
  try { drag = { cursor: screen.getCursorScreenPoint(), bounds: ballWin.getBounds(), timer: 0 }; } catch (_) { drag = null; }
}
function dragMove() {
  if (!drag || drag.timer) return;
  drag.timer = setInterval(() => {
    if (!drag || !ballWin || ballWin.isDestroyed()) return;
    let c; try { c = screen.getCursorScreenPoint(); } catch (_) { return; }
    const b = drag.bounds;
    ballWin.setBounds({ x: Math.round(b.x + (c.x - drag.cursor.x)), y: Math.round(b.y + (c.y - drag.cursor.y)), width: b.width, height: b.height });
  }, 15);
}
function dragEnd() {
  if (!drag) return;
  clearInterval(drag.timer);
  drag = null;
  if (!ballWin || ballWin.isDestroyed()) return;
  const b = ballWin.getBounds();
  const p = clampWin(b.x, b.y, b.width, b.height, PAD);
  if (p.x !== b.x || p.y !== b.y) ballWin.setBounds({ x: p.x, y: p.y, width: b.width, height: b.height });
  config.setBall({ x: p.x, y: p.y });
}

/* ---------------- 缩放 ---------------- */
function setZoom(zoom) {
  zoom = normZoom(zoom);
  const cur = normZoom((config.get().ball || {}).zoom);
  if (zoom === cur && ballWin) return;
  let p = null;
  if (ballWin && !ballWin.isDestroyed()) {
    const b = ballWin.getBounds();
    const size = winSize(zoom);
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    p = clampWin(cx - size / 2, cy - size / 2, size, size, PAD);
    ballWin.setBounds({ x: p.x, y: p.y, width: size, height: size });
  }
  config.setBall(p ? { zoom, x: p.x, y: p.y } : { zoom });
  broadcastSummary();
  if (panelWin && panelWin.isVisible()) placePanel();
  if (zoomWin && zoomWin.isVisible()) placeZoom();
  logger.info('ball zoom=' + zoom);
}
function stepZoom(dir) {
  const cur = normZoom((config.get().ball || {}).zoom);
  const i = ZOOMS.indexOf(cur);
  const ni = Math.max(0, Math.min(ZOOMS.length - 1, i + (dir > 0 ? 1 : -1)));
  setZoom(ZOOMS[ni]);
}

/* ---------------- 显隐 ---------------- */
function setVisible(v) {
  v = !!v;
  config.setBall({ visible: v });
  if (v) {
    if (ballWin && !ballWin.isDestroyed()) { ballWin.showInactive(); broadcastSummary(); }
    else createBallWindow();
  } else {
    hidePanel(); hideZoom();
    if (ballWin && !ballWin.isDestroyed()) ballWin.hide();
  }
  if (typeof visibilityCb === 'function') { try { visibilityCb(v); } catch (_) {} }
  logger.info('ball visible=' + v);
  return { ok: true, visible: v };
}

function init() {
  if ((config.get().ball || {}).visible === false) return;
  createBallWindow();
}

function destroyAll() {
  hideZoom();
  for (const w of [panelWin, zoomWin, ballWin]) { try { if (w && !w.isDestroyed()) w.destroy(); } catch (_) {} }
  panelWin = zoomWin = ballWin = null;
}

/* ---------------- IPC（仅接受悬浮球相关窗口发来的消息） ---------------- */
function fromBallWin(e) { return ballWin && !ballWin.isDestroyed() && e.sender === ballWin.webContents; }
function fromPanel(e) { return panelWin && !panelWin.isDestroyed() && e.sender === panelWin.webContents; }
function fromZoom(e) { return zoomWin && !zoomWin.isDestroyed() && e.sender === zoomWin.webContents; }

function registerIpc() {
  ipcMain.handle('ball:summary', () => getSummary());

  ipcMain.on('ball:drag-start', e => { if (fromBallWin(e)) dragStart(); });
  ipcMain.on('ball:drag-move', e => { if (fromBallWin(e)) dragMove(); });
  ipcMain.on('ball:drag-end', e => { if (fromBallWin(e)) dragEnd(); });

  ipcMain.on('ball:click', e => { if (fromBallWin(e)) onBallClick(); });
  ipcMain.on('ball:context', e => {
    if (!fromBallWin(e)) return;
    if (zoomWin && !zoomWin.isDestroyed() && zoomWin.isVisible()) hideZoom(); else showZoom();
  });
  ipcMain.on('ball:hover', e => {
    if (!fromBallWin(e)) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hoverTimer = 0;
      if (!ballWin) return;
      try {
        const c = screen.getCursorScreenPoint(), b = ballWin.getBounds();
        if (c.x >= b.x && c.x <= b.x + b.width && c.y >= b.y && c.y <= b.y + b.height) showZoom();
      } catch (_) {}
    }, 380);
  });
  ipcMain.on('ball:hover-end', e => { if (fromBallWin(e)) { clearTimeout(hoverTimer); hoverTimer = 0; } });

  ipcMain.on('ball:zoom-step', (e, dir) => { if (fromZoom(e)) stepZoom(+dir || 0); });

  ipcMain.on('panel:resize', (e, h) => {
    if (!fromPanel(e)) return;
    const nh = Math.max(150, Math.min(620, Math.round(+h) || 300));
    if (Math.abs(nh - panelH) < 2) return;
    panelH = nh;
    if (panelWin.isVisible()) placePanel();
  });
  ipcMain.on('panel:hide', e => { if (fromPanel(e)) hidePanel(); });
  ipcMain.on('panel:command', (e, cmd) => { if (fromPanel(e)) { hidePanel(); emitCommand(cmd); } });
}

// 由 index.js 注入：把面板/托盘命令转发给主窗口（避免循环依赖）
let commandHandler = null;
function onCommand(fn) { commandHandler = fn; }
function emitCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return;
  if (typeof commandHandler === 'function') { try { commandHandler(cmd); } catch (err) { logger.warn('command failed: ' + err.message); } }
  else if (cmd.type === 'open-main') { /* 无主窗口时忽略 */ }
}

module.exports = {
  init, destroyAll, registerIpc, broadcastSummary, getSummary, setVisible, setZoom, stepZoom, normZoom,
  onCommand, onVisibilityChange: fn => { visibilityCb = fn; },
  get ballWindow() { return ballWin; },
  get panelWindow() { return panelWin; },
  get zoomWindow() { return zoomWin; },
};
