// 学习数据存储：用户数据目录 data/state.json；写前备份（每日一份，保留最近 3 份）+ 原子写（.tmp + rename）
// 同时维护内存中的最近一份数据，供悬浮球等窗口派生摘要（store.summary()）
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

let dataDir = '';
let file = '';
let backupDir = '';
let last = null; // 最近一次加载/保存成功的数据

function init() {
  const { app } = require('electron');
  dataDir = path.join(app.getPath('userData'), 'data');
  file = path.join(dataDir, 'state.json');
  backupDir = path.join(dataDir, 'backup');
  const r = readFromDisk();
  last = r.ok && r.data ? r.data : null;
}

function valid(d) {
  return !!d && typeof d === 'object' && d.v === 1 && Array.isArray(d.KB) && Array.isArray(d.sessions) && d.state && typeof d.state === 'object';
}

function readFromDisk() {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return valid(d) ? { ok: true, data: d } : { ok: false, error: '数据文件格式无效' };
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, data: null };
    logger.warn('store load failed: ' + e.message);
    return { ok: false, error: e.message };
  }
}

function load() {
  const r = readFromDisk();
  if (r.ok) last = r.data || null;
  return r;
}

function backupIfNeeded() {
  try {
    if (!fs.existsSync(file)) return;
    const dstr = new Date().toISOString().slice(0, 10);
    fs.mkdirSync(backupDir, { recursive: true });
    const bak = path.join(backupDir, 'state.' + dstr + '.json');
    if (fs.existsSync(bak)) return;
    fs.copyFileSync(file, bak);
    const list = fs.readdirSync(backupDir).filter(f => /^state\.\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    while (list.length > 3) fs.unlinkSync(path.join(backupDir, list.shift()));
  } catch (e) { logger.warn('backup failed: ' + e.message); }
}

function save(d) {
  try {
    if (!valid(d)) return { ok: false, error: '数据格式无效' };
    const txt = JSON.stringify(d);
    if (txt.length > 2 * 1024 * 1024) return { ok: false, error: '数据过大' };
    fs.mkdirSync(dataDir, { recursive: true });
    backupIfNeeded();
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, txt, 'utf8');
    fs.renameSync(tmp, file);
    last = d;
    return { ok: true };
  } catch (e) {
    logger.error('store save failed: ' + e.message);
    return { ok: false, error: e.message };
  }
}

function reset() {
  try { if (fs.existsSync(file)) fs.unlinkSync(file); last = null; return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
}

// 由最近一份数据派生「今日」摘要（与原页面 renderFab 同口径：进度 = 今日已完成 / 当日额度）
function summarize(d) {
  d = d || last;
  if (!valid(d)) return null;
  const s = d.state || {};
  const simDate = String(s.simDate || '');
  const dt = new Date(simDate + 'T00:00:00');
  const dow = isNaN(dt.getTime()) ? 1 : dt.getDay();
  const isWe = dow === 0 || dow === 6;
  const budget = isWe ? 480 : (+s.weekdayBudget || 120);
  const list = (d.sessions || []).filter(x => x.date === simDate && x.status !== 'overdue').sort((a, b) => a.start - b.start);
  const done = list.filter(x => x.status === 'done').reduce((a, x) => a + (+x.dur || 0), 0);
  const plan = list.reduce((a, x) => a + (+x.dur || 0), 0);
  const debt = (d.sessions || []).filter(x => x.status === 'carried').reduce((a, x) => a + (+x.dur || 0), 0);
  const pct = budget ? Math.min(100, Math.round(done / budget * 100)) : 0;
  return {
    simDate, isWe, dow, budget, done, plan, debt, pct,
    streak: +s.streak || 0,
    items: list.map(x => ({ id: x.id, start: +x.start || 0, dur: +x.dur || 0, status: x.status, title: String(x.title || '') })),
  };
}

function summary() { return summarize(last); }

module.exports = {
  init, load, save, reset, summary, summarize,
  get file() { return file; },
  get dir() { return dataDir; },
  get backupDir() { return backupDir; },
};
