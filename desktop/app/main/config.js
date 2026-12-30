// 配置：用户数据目录 config.json（非敏感设置：模型地址/模型名、Obsidian 仓库路径、窗口位置、悬浮球位置/缩放、通用选项、迁移标记；不含 API Key）
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

let dir = '';
let file = '';
let cfg = null;

function defaults() {
  return {
    version: 1,
    model: { baseURL: '', model: '' },
    obsidian: { vaultPath: '' },
    window: { bounds: null, maximized: false },
    ball: { x: null, y: null, zoom: 74, visible: true },   // zoom 为百分比（64–100 档位见 ball.js）
    general: { closeToTray: true, autoStart: false, onboarded: false },
    update: { autoCheck: true, feedURL: '' },
    legacyImported: false,
  };
}

function init() {
  const { app } = require('electron');
  dir = app.getPath('userData');
  file = path.join(dir, 'config.json');
  cfg = load();
  return cfg;
}

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const d = defaults();
    return {
      ...d,
      ...j,
      model: { ...d.model, ...((j && j.model) || {}) },
      obsidian: { ...d.obsidian, ...((j && j.obsidian) || {}) },
      window: { ...d.window, ...((j && j.window) || {}) },
      ball: { ...d.ball, ...((j && j.ball) || {}) },
      general: { ...d.general, ...((j && j.general) || {}) },
      update: { ...d.update, ...((j && j.update) || {}) },
    };
  } catch (e) {
    if (e.code !== 'ENOENT') logger.warn('config load failed: ' + e.message);
    return defaults();
  }
}

function save() {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    logger.error('config save failed: ' + e.message);
    return false;
  }
}

function get() { return cfg; }
function setModel(baseURL, model) { cfg.model = { baseURL: String(baseURL || '').trim(), model: String(model || '').trim() }; save(); }
function setWindow(bounds, maximized) { cfg.window = { bounds: bounds || null, maximized: !!maximized }; save(); }
function setObsidianVault(p) { cfg.obsidian = { vaultPath: String(p || '') }; save(); }
function setBall(patch) { cfg.ball = { ...cfg.ball, ...(patch || {}) }; save(); }
function setGeneral(patch) { cfg.general = { ...cfg.general, ...(patch || {}) }; save(); }
function setUpdate(patch) { cfg.update = { ...cfg.update, ...(patch || {}) }; save(); }
function markLegacy() { cfg.legacyImported = true; save(); }

module.exports = {
  init, get, save, defaults, setModel, setWindow, setObsidianVault, setBall, setGeneral, setUpdate, markLegacy,
  get dir() { return dir; },
  get file() { return file; },
};
