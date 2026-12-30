// 自我 PUA 督学 · 桌面版主进程入口
// 职责：单实例、初始化存储/凭据/配置、注册 IPC、创建主窗口/悬浮球/托盘（无 HTTP 服务、不监听端口）
const path = require('path');
const { app, Menu, dialog } = require('electron');

// 可选：用环境变量指定用户数据目录（便于测试与便携使用）；必须在 app ready 前设置
if (process.env.SPUA_USER_DATA) {
  try { app.setPath('userData', path.resolve(process.env.SPUA_USER_DATA)); } catch (_) {}
}

const logger = require('./logger');
const config = require('./config');
const secrets = require('./secrets');
const store = require('./store');
const ball = require('./ball');
const tray = require('./tray');
const windows = require('./windows');
const welcome = require('./welcome');
const updater = require('./updater');
const { registerIpc } = require('./ipc');
const { migrateLegacy } = require('./legacy');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { windows.showMain(); });

  app.whenReady().then(() => {
    const ud = app.getPath('userData');
    logger.init(path.join(ud, 'logs'));
    logger.info('app start v' + app.getVersion() + ' userData=' + ud);
    config.init();
    secrets.init(ud);
    store.init();
    try { migrateLegacy(); } catch (e) { logger.warn('legacy migrate failed: ' + e.message); }
    Menu.setApplicationMenu(null);
    registerIpc();
    ball.registerIpc();
    welcome.registerIpc();
    ball.onCommand(handleCommand);

    windows.createMainWindow();
    ball.onVisibilityChange(() => tray.refresh());
    ball.init();

    tray.create({
      onShowMain: () => windows.showMain(),
      isBallVisible: () => ((config.get() || {}).ball || {}).visible !== false,
      onToggleBall: v => { ball.setVisible(v); tray.refresh(); },
      onUrge: () => handleCommand({ type: 'urge' }),
      onSettings: () => windows.openSettings('model'),
      onQuit: () => quit(),
    });
    windows.setTrayAvailable(tray.exists);

    // 首次启动引导（引导中用户可跳过模型/仓库；直接关闭也会记为已完成）
    try { welcome.maybeOpen(); } catch (e) { logger.warn('welcome open failed: ' + e.message); }
    // 安装版延迟自动检查更新（开发运行/未配置更新源时自动跳过）
    try { updater.autoCheck(); } catch (e) { logger.warn('updater autoCheck failed: ' + e.message); }
  }).catch(e => {
    try { logger.error('startup failed: ' + ((e && e.stack) || e)); } catch (_) {}
    try { dialog.showErrorBox('启动失败', '应用启动失败：' + ((e && e.message) || e)); } catch (_) {}
    app.quit();
  });

  // 托盘常驻：所有窗口关闭事件由 windows / quit 统一管理，这里不自动退出
  app.on('window-all-closed', () => { /* no-op：退出统一走 quit() 或「关闭即退出」 */ });

  app.on('before-quit', () => { windows.setQuitting(true); });

  process.on('uncaughtException', e => { logger.error('uncaughtException: ' + ((e && e.stack) || e)); });
  process.on('unhandledRejection', e => { logger.error('unhandledRejection: ' + ((e && e.message) || e)); });
}

// 把托盘/悬浮球面板发来的命令转给主窗口渲染进程执行（任务/消息逻辑只在主窗口里）
function handleCommand(cmd) {
  if (!cmd || typeof cmd !== 'object' || !cmd.type) return;
  if (cmd.type === 'open-main') { windows.showMain(); return; }
  const w = windows.showMain();
  if (!w) return;
  const send = () => { if (w && !w.isDestroyed()) { try { w.webContents.send('spua:command', cmd); } catch (_) {} } };
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
}

function quit() {
  windows.setQuitting(true);
  try { ball.destroyAll(); } catch (_) {}
  try { tray.destroy(); } catch (_) {}
  app.quit();
}
