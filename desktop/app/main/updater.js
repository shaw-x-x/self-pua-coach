// 应用内更新（electron-updater）：检查 → 后台下载 → 提示重启安装
// 仅在安装版（app.isPackaged）且配置了更新源（config.update.feedURL 或安装包内置 app-update.yml）时联网；
// 开发运行 / 未配置更新源时给出明确提示，不联网、不影响当前版本使用。
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const config = require('./config');
const logger = require('./logger');

let autoUpdater = null;
let inited = false;
let listeners = [];
let st = { state: 'idle', message: '', version: '', progress: 0, canInstall: false };

function feedURL() { return String(((config.get() || {}).update || {}).feedURL || '').trim(); }
function hasBuildFeed() {
  try { return !!process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')); }
  catch (_) { return false; }
}

// 未内置 app-update.yml（未配置 publish 的构建）时，electron-updater 仍会读取它来取 updaterCacheDirName；
// 这里按用户填写的更新源生成一份最小配置，并让 updater 指向它，保证「手动填更新源地址」可用
function writeManualConfig(url) {
  try {
    const dir = app.getPath('userData');
    const file = path.join(dir, 'update-config.yml');
    fs.writeFileSync(file, 'provider: generic\nurl: ' + JSON.stringify(url) + '\nupdaterCacheDirName: self-pua-coach-updater\n', 'utf8');
    return file;
  } catch (e) {
    logger.warn('update config write failed: ' + e.message);
    return '';
  }
}

function setState(patch) {
  st = { ...st, ...patch };
  const snap = { ok: true, ...st };
  for (const fn of listeners) { try { fn(snap); } catch (_) {} }
  return snap;
}

function ensure() {
  if (inited) return autoUpdater;
  const { autoUpdater: au } = require('electron-updater');
  autoUpdater = au;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: m => logger.info('updater: ' + m),
    warn: m => logger.warn('updater: ' + m),
    error: m => logger.warn('updater: ' + m),
    debug: () => {},
  };
  autoUpdater.on('checking-for-update', () => setState({ state: 'checking', message: '正在检查更新…', progress: 0, canInstall: false }));
  autoUpdater.on('update-available', info => setState({ state: 'available', version: String((info && info.version) || ''), progress: 0, canInstall: false, message: '发现新版本 v' + ((info && info.version) || '') + '，正在后台下载…' }));
  autoUpdater.on('update-not-available', () => setState({ state: 'none', version: app.getVersion(), progress: 0, canInstall: false, message: '当前已是最新版本 v' + app.getVersion() }));
  autoUpdater.on('download-progress', p => {
    const pct = Math.max(0, Math.min(100, Math.round((p && p.percent) || 0)));
    setState({ state: 'downloading', progress: pct, message: '正在下载更新 ' + pct + '%…' });
  });
  autoUpdater.on('update-downloaded', info => {
    const v = String((info && info.version) || '');
    setState({ state: 'downloaded', version: v, progress: 100, canInstall: true, message: '新版本 v' + v + ' 已下载完成，点击「重启并安装」完成更新' });
  });
  autoUpdater.on('error', err => setState({ state: 'error', canInstall: false, message: '检查更新失败：' + ((err && err.message) || '网络错误') }));
  inited = true;
  return autoUpdater;
}

function getState() {
  const u = (config.get() || {}).update || {};
  return {
    ...st,
    current: app.getVersion(),
    packaged: app.isPackaged,
    feedURL: feedURL(),
    autoCheck: u.autoCheck !== false,
    hasBuildFeed: hasBuildFeed(),
  };
}

async function check() {
  setState({ message: '正在检查更新…' });
  if (!app.isPackaged) {
    return setState({ state: 'dev', message: '当前为开发运行模式，自动更新仅在安装版生效；打包安装后可在安装版内检查并安装新版本', progress: 0, canInstall: false });
  }
  const url = feedURL();
  if (!url && !hasBuildFeed()) {
    return setState({ state: 'nofeed', message: '未配置更新源，请手动下载新安装包覆盖安装（当前版本 v' + app.getVersion() + '）', progress: 0, canInstall: false });
  }
  try {
    const au = ensure();
    if (url) {
      const builtin = hasBuildFeed();
      if (builtin) {
        au.setFeedURL({ provider: 'generic', url });
      } else {
        const cfg = writeManualConfig(url);
        if (cfg) au.updateConfigPath = cfg;
        else au.setFeedURL({ provider: 'generic', url });
      }
      logger.info('update check feed=' + url);
    }
    setState({ state: 'checking', message: '正在检查更新…', progress: 0, canInstall: false });
    await au.checkForUpdates();
    return { ok: true, ...getState() };
  } catch (e) {
    const msg = (e && e.message) || '网络错误';
    logger.warn('update check failed: ' + msg);
    return setState({ state: 'error', canInstall: false, message: '检查更新失败：' + msg });
  }
}

function install() {
  if (st.state !== 'downloaded' || !autoUpdater) return { ok: false, error: '没有已下载的更新' };
  logger.info('update install: quit and install v' + st.version);
  setImmediate(() => { try { autoUpdater.quitAndInstall(); } catch (e) { logger.warn('quitAndInstall failed: ' + e.message); } });
  return { ok: true };
}

// 启动后延迟检查（仅安装版 + 开启自动检查 + 存在更新源）
function autoCheck() {
  const u = (config.get() || {}).update || {};
  if (u.autoCheck === false || !app.isPackaged) return;
  if (!feedURL() && !hasBuildFeed()) return;
  const t = setTimeout(() => { check().catch(() => {}); }, 6000);
  if (t.unref) t.unref();
}

function onState(fn) { if (typeof fn === 'function') listeners.push(fn); }

module.exports = { ensure, getState, check, install, autoCheck, onState };
