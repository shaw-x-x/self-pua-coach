// 首次启动引导窗口：① 是否载入示例数据 ② 可选配置模型（可跳过） ③ 可选选择 Obsidian 仓库（可跳过）
// 完成后写 config.general.onboarded=true；不载入示例数据且当前无学习数据时写入空白初始数据并让主窗口重新载入
const path = require('path');
const { BrowserWindow, ipcMain, app } = require('electron');
const config = require('./config');
const store = require('./store');
const windows = require('./windows');
const ipc = require('./ipc');
const ball = require('./ball');
const logger = require('./logger');

let win = null;
let finished = false;

const renderer = (...p) => path.join(__dirname, '..', 'renderer', ...p);
const preload = () => path.join(__dirname, '..', 'preload', 'preload-main.js');
const iconPath = () => path.join(__dirname, '..', 'assets', 'icon.png');

function todayLocal() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function emptyState() {
  return {
    v: 1,
    KB: [],
    sessions: [],
    feed: [],
    state: { simDate: todayLocal(), weekdayBudget: 120, streak: 0 },
    seq: 0,
    viewOffset: 0,
  };
}

function markOnboarded() {
  try { config.setGeneral({ onboarded: true }); } catch (_) {}
}

function open() {
  if (win && !win.isDestroyed()) { try { win.show(); win.focus(); } catch (_) {} return win; }
  finished = false;
  win = new BrowserWindow({
    width: 780, height: 600, minWidth: 720, minHeight: 540, resizable: false, maximizable: false, fullscreenable: false,
    show: false, center: true, backgroundColor: '#f4f2ec', title: '欢迎使用 · 自我 PUA 督学', icon: iconPath(),
    webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!String(url).startsWith('file://')) e.preventDefault(); });
  win.once('ready-to-show', () => { if (win && !win.isDestroyed()) { win.show(); try { win.focus(); } catch (_) {} } });
  // 直接点窗口关闭按钮也视为完成引导，下次不再弹出
  win.on('close', () => { if (!finished) { finished = true; markOnboarded(); logger.info('welcome closed without finish'); } });
  win.on('closed', () => { win = null; });
  win.loadFile(renderer('welcome', 'index.html'));
  logger.info('welcome window opened');
  return win;
}

function maybeOpen() {
  const g = (config.get() || {}).general || {};
  if (g.onboarded === true) return null;
  return open();
}

function registerIpc() {
  ipcMain.handle('welcome:get', async () => ({ ok: true, version: app.getVersion(), name: '自我 PUA 督学' }));
  ipcMain.handle('welcome:finish', async (_e, payload) => {
    payload = payload || {};
    const sample = payload.sample !== false;
    finished = true;
    markOnboarded();
    let reloaded = false;
    if (!sample) {
      let hasData = false;
      try { const cur = store.load(); hasData = !!(cur && cur.ok && cur.data); } catch (_) {}
      if (!hasData) {
        const w = windows.getMainWindow();
        const canReload = !!(w && !w.isDestroyed());
        // 先暂停保存：reload 时旧页面 beforeunload 会同步保存内存里的示例数据，必须挡掉
        const release = canReload ? ipc.holdSavesForReload(w) : null;
        const r = store.save(emptyState());
        if (r && r.ok) {
          if (canReload) { w.webContents.reload(); reloaded = true; }
          else if (release) release();
          setImmediate(() => { try { ball.broadcastSummary(); } catch (_) {} });
        } else {
          if (release) release();
          logger.warn('welcome empty state save failed: ' + ((r && r.error) || ''));
        }
      }
    }
    logger.info('welcome finished sample=' + sample + ' reload=' + reloaded);
    if (win && !win.isDestroyed()) win.close();
    return { ok: true, sample, reloaded };
  });
  ipcMain.handle('welcome:open', async () => { open(); return { ok: true }; });
}

module.exports = { open, maybeOpen, registerIpc };
