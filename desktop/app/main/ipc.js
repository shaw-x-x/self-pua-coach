// IPC 路由：渲染进程经 preload 暴露的 window.spua / ballApi 调用；统一返回 {ok:true,...} / {ok:false,error}
const path = require('path');
const { ipcMain, app, dialog, shell, BrowserWindow } = require('electron');
const config = require('./config');
const secrets = require('./secrets');
const model = require('./model');
const obsidian = require('./obsidian');
const store = require('./store');
const ball = require('./ball');
const windows = require('./windows');
const updater = require('./updater');
const logger = require('./logger');

const APP_TITLE = '自我 PUA 督学';

function pubConfig() {
  const m = (config.get() || {}).model || {};
  return { baseURL: m.baseURL || '', model: m.model || '', hasKey: secrets.hasKey() };
}

function wrap(fn) {
  return async (_event, ...args) => {
    try { return await fn(...args); }
    catch (e) {
      const msg = (e && e.message) || '操作失败';
      logger.error('ipc error: ' + msg);
      return { ok: false, error: msg };
    }
  };
}

// 主窗口重新载入期间暂停接受保存：重载会触发旧页面 beforeunload 的同步保存，
// 若不暂停会把旧的内存数据（如示例数据）盖回刚写入的新数据
let saveHold = 0;
function holdSavesForReload(w) {
  let done = false;
  const release = () => { if (done) return; done = true; saveHold = Math.max(0, saveHold - 1); };
  saveHold++;
  if (w && !w.isDestroyed()) {
    w.webContents.once('did-finish-load', release);
  }
  const t = setTimeout(release, 5000);
  if (t && typeof t.unref === 'function') t.unref();
  return release;
}

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w && !w.isDestroyed() && !w.webContents.isLoading()) {
      try { w.webContents.send(channel, payload); } catch (_) {}
    }
  }
}

function applyAutoStart(on) {
  try {
    const opts = { openAtLogin: !!on };
    if (!app.isPackaged) { opts.path = process.execPath; opts.args = [path.resolve(__dirname, '..', '..')]; }
    app.setLoginItemSettings(opts);
    logger.info('autoStart set: ' + !!on);
  } catch (e) { logger.warn('autoStart set failed: ' + e.message); }
}

function settingsPayload() {
  const c = config.get() || {};
  const g = c.general || {};
  let autoStart = false;
  try { autoStart = !!app.getLoginItemSettings().openAtLogin; } catch (_) {}
  const ud = app.getPath('userData');
  return {
    ok: true,
    version: app.getVersion(),
    name: APP_TITLE,
    config: pubConfig(),
    obsidian: obsidian.status(),
    general: { closeToTray: g.closeToTray !== false, autoStart },
    ball: { visible: (c.ball || {}).visible !== false, zoom: ball.normZoom((c.ball || {}).zoom) },
    update: updater.getState(),
    paths: {
      userData: ud,
      dataDir: store.dir,
      stateFile: store.file,
      configFile: config.file,
      logsDir: path.join(ud, 'logs'),
    },
  };
}

function registerIpc() {
  // ---- 模型配置（Key 只留在主进程） ----
  ipcMain.handle('config:get', wrap(async () => ({ ok: true, config: pubConfig() })));

  ipcMain.handle('config:save', wrap(async v => {
    v = v || {};
    const baseURL = String(v.baseURL || '').trim().replace(/\/+$/, '');
    const modelName = String(v.model || '').trim();
    const keyIn = String(v.apiKey || '').trim();
    if (!/^https?:\/\//i.test(baseURL) || !modelName || (!keyIn && !secrets.hasKey())) {
      return { ok: false, error: 'Base URL（需 http/https）、API Key、模型名均为必填' };
    }
    if (keyIn && !secrets.setKey(keyIn)) return { ok: false, error: 'API Key 保存失败（系统凭据不可用）' };
    config.setModel(baseURL, modelName);
    logger.info('model config saved: ' + modelName + ' @ ' + baseURL);
    broadcast('config:changed', pubConfig());
    return { ok: true, config: pubConfig() };
  }));

  ipcMain.handle('config:test', wrap(async v => {
    v = v || {};
    const tmp = {
      baseURL: String(v.baseURL || '').trim().replace(/\/+$/, ''),
      apiKey: String(v.apiKey || '').trim() || secrets.getKey(),
      model: String(v.model || '').trim(),
    };
    if (!/^https?:\/\//i.test(tmp.baseURL) || !tmp.apiKey || !tmp.model) {
      return { ok: false, error: 'Base URL（需 http/https）、API Key、模型名均为必填' };
    }
    return await model.testConnection(tmp);
  }));

  ipcMain.handle('config:clear', wrap(async () => {
    config.setModel('', '');
    secrets.clear();
    logger.info('model config cleared');
    broadcast('config:changed', pubConfig());
    return { ok: true, config: pubConfig() };
  }));

  // ---- 模型对话 ----
  ipcMain.handle('model:chat', wrap(async v => {
    v = v || {};
    const m = (config.get() || {}).model || {};
    const c = { baseURL: m.baseURL || '', model: m.model || '', apiKey: secrets.getKey() };
    if (!/^https?:\/\//i.test(c.baseURL) || !c.apiKey || !c.model) {
      return { ok: false, error: '模型未配置，请先在「设置 → 模型」中保存' };
    }
    const sys = String(v.sys || ''), user = String(v.user || '');
    if (!user) return { ok: false, error: '缺少 user 内容' };
    const maxTokens = Math.max(1, Math.min(2000, Number(v.maxTokens) || 400));
    return await model.chat(c, { sys, user, maxTokens });
  }));

  // ---- Obsidian 掌握度台账（仓库路径由设置窗口选择/填写） ----
  ipcMain.handle('obsidian:record', wrap(async v => obsidian.record(v || {})));
  ipcMain.handle('obsidian:status', wrap(async () => obsidian.status()));

  const afterVault = res => {
    if (res && res.ok) broadcast('obsidian:changed', obsidian.status());
    return res;
  };
  ipcMain.handle('obsidian:pick-vault', wrap(async () => {
    const parent = windows.getSettingsWindow() || windows.getMainWindow();
    const cur = obsidian.status().configuredPath || '';
    const opts = { title: '选择 Obsidian 仓库文件夹', buttonLabel: '选择此文件夹', properties: ['openDirectory'], defaultPath: cur || app.getPath('documents') };
    const r = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true, error: '已取消选择' };
    return afterVault(obsidian.setVault(r.filePaths[0]));
  }));
  ipcMain.handle('obsidian:set-vault', wrap(async p => afterVault(obsidian.setVault(p))));
  ipcMain.handle('obsidian:clear-vault', wrap(async () => afterVault(obsidian.setVault(''))));

  // ---- 学习数据（首次引导完成前不接受主窗口的自动保存，避免示例数据在用户选择前落盘） ----
  const onboarded = () => !!((config.get() || {}).general || {}).onboarded;
  ipcMain.handle('store:load', wrap(async () => store.load()));
  ipcMain.handle('store:save', wrap(async d => {
    if (!onboarded() || saveHold > 0) return { ok: true, skipped: true };
    const r = store.save(d);
    if (r.ok) ball.broadcastSummary();
    return r;
  }));
  ipcMain.on('store:save-sync', (e, d) => {
    try {
      if (!onboarded() || saveHold > 0) { e.returnValue = { ok: true, skipped: true }; return; }
      const r = store.save(d);
      e.returnValue = r;
      if (r && r.ok) setImmediate(() => ball.broadcastSummary());
    } catch (err) { e.returnValue = { ok: false, error: err && err.message || '保存失败' }; }
  });

  // ---- 设置窗口数据与通用设置 ----
  ipcMain.handle('settings:get', wrap(async () => settingsPayload()));
  ipcMain.handle('settings:open', wrap(async section => { windows.openSettings(section || ''); return { ok: true }; }));
  ipcMain.handle('settings:set-general', wrap(async patch => {
    patch = patch || {};
    const out = {};
    if ('closeToTray' in patch) { const v = !!patch.closeToTray; config.setGeneral({ closeToTray: v }); out.closeToTray = v; }
    if ('autoStart' in patch) { const v = !!patch.autoStart; applyAutoStart(v); config.setGeneral({ autoStart: v }); out.autoStart = v; }
    logger.info('general settings updated: ' + JSON.stringify(out));
    return { ok: true, ...out };
  }));

  // ---- 悬浮球显隐（设置窗口/托盘共用 ball.setVisible） ----
  ipcMain.handle('ball:set-visible', wrap(async v => {
    const r = ball.setVisible(v);
    broadcast('ball:visibility', { visible: r.visible });
    return r;
  }));

  // ---- 打开固定目录（不接收任意路径） ----
  const dirOf = { userData: () => app.getPath('userData'), data: () => store.dir, logs: () => path.join(app.getPath('userData'), 'logs') };
  ipcMain.handle('app:open-path', wrap(async which => {
    const fn = dirOf[String(which || '')];
    if (!fn) return { ok: false, error: '不支持的目录' };
    const dir = fn();
    const err = await shell.openPath(dir);
    return err ? { ok: false, error: err } : { ok: true };
  }));

  // ---- 更新检查与安装（electron-updater；开发运行/未配置更新源时给出提示） ----
  updater.onState(s => broadcast('update:status', s));
  ipcMain.handle('update:state', wrap(async () => ({ ok: true, ...updater.getState() })));
  ipcMain.handle('update:check', wrap(async () => {
    await updater.check();
    return { ok: true, ...updater.getState() };
  }));
  ipcMain.handle('update:install', wrap(async () => updater.install()));
  ipcMain.handle('settings:set-update', wrap(async patch => {
    patch = patch || {};
    const out = {};
    if ('autoCheck' in patch) { const v = !!patch.autoCheck; config.setUpdate({ autoCheck: v }); out.autoCheck = v; }
    if ('feedURL' in patch) {
      const u = String(patch.feedURL || '').trim();
      if (u && !/^https?:\/\//i.test(u)) return { ok: false, error: '更新源地址需为 http/https 开头的静态目录地址' };
      config.setUpdate({ feedURL: u.replace(/\/+$/, '') });
      out.feedURL = (config.get().update || {}).feedURL || '';
    }
    logger.info('update settings updated: ' + JSON.stringify(out));
    return { ok: true, ...out };
  }));

  // ---- 应用信息 ----
  ipcMain.handle('app:info', wrap(async () => ({ ok: true, version: app.getVersion(), name: APP_TITLE })));
}

module.exports = { registerIpc, holdSavesForReload };
