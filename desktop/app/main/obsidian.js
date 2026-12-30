// Obsidian 掌握度台账：仓库路径由用户在设置中选择（config.obsidian.vaultPath，其次 OBSIDIAN_VAULT 环境变量供测试/便携使用）
// 仅读写仓库内 10-索引层/记录/掌握度台账.md 一个文件，不触碰仓库其他内容
const fs = require('fs');
const path = require('path');
const os = require('os');
const config = require('./config');
const logger = require('./logger');

const LEDGER_REL = '10-索引层/记录/掌握度台账.md'; // 相对仓库根的台账文件

function isDir(p) {
  try { return !!p && fs.statSync(p).isDirectory(); } catch (_) { return false; }
}

function findVault() {
  const configured = ((config.get() || {}).obsidian || {}).vaultPath;
  const cands = [];
  if (configured) cands.push(configured);
  if (process.env.OBSIDIAN_VAULT) cands.push(process.env.OBSIDIAN_VAULT);
  for (const p of cands) if (isDir(p)) return p;
  return '';
}

// 从 Obsidian 全局配置里找当前打开的库（仅用于首次启动时导入旧版自动定位结果，之后完全以用户选择为准）
function detectLegacyVault() {
  if (process.env.OBSIDIAN_VAULT) return ''; // 测试/便携模式由环境变量指定仓库，不做自动导入
  try {
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const j = JSON.parse(fs.readFileSync(path.join(appdata, 'obsidian', 'obsidian.json'), 'utf8'));
    const list = Object.values(j.vaults || {});
    const v = list.find(x => x && x.open) || list[0];
    if (v && isDir(v.path)) return v.path;
  } catch (_) {}
  return '';
}

// 设置仓库路径（空字符串=清除）。目录不存在/不是目录时拒绝
function setVault(p) {
  const raw = String(p == null ? '' : p).trim();
  if (!raw) {
    config.setObsidianVault('');
    logger.info('obsidian vault cleared');
    return { ok: true, ...status() };
  }
  if (!isDir(raw)) return { ok: false, error: '目录不存在或不是文件夹：' + raw };
  config.setObsidianVault(path.resolve(raw));
  logger.info('obsidian vault set: ' + path.resolve(raw));
  return { ok: true, ...status() };
}

function ledgerFile() {
  const v = findVault();
  return v ? path.join(v, ...LEDGER_REL.split('/')) : '';
}

const p2 = n => String(n).padStart(2, '0');
const stampNow = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
const oneLine = s => String(s == null ? '' : s).replace(/\r?\n/g, ' ').trim();
const mdEsc = s => oneLine(s).replace(/\|/g, '\\|');
const mdUnesc = s => String(s || '').replace(/\\\|/g, '|').trim();

// 更新台账：当前掌握度总览（按知识点合并）+ 反馈流水（追加）
function updateLedger(file, rec) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) {}
  const today = rec.stamp.slice(0, 10);
  const rows = [];
  let flow = '';
  if (text) {
    const tm = text.match(/## 当前掌握度[^\n]*\n([\s\S]*?)(?=\n## |$)/);
    if (tm) tm[1].split(/\r?\n/).forEach(line => {
      const s = line.trim();
      if (!s.startsWith('|') || /^\|\s*-/.test(s) || /^\|\s*知识点/.test(s)) return;
      const cells = s.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(mdUnesc);
      if (cells.length >= 5) rows.push({ title: cells[0], type: cells[1], mastery: parseInt(cells[2], 10) || 0, last: cells[3], count: parseInt(cells[4], 10) || 0 });
    });
    const fm = text.match(/## 反馈流水[^\n]*\n([\s\S]*)$/);
    if (fm) flow = fm[1].trim();
  }
  const hit = rows.find(r => r.title === rec.kb.title);
  if (hit) { hit.type = rec.kb.type || hit.type; hit.mastery = rec.mastery.now; hit.last = today; hit.count += 1; }
  else rows.push({ title: rec.kb.title, type: rec.kb.type || '', mastery: rec.mastery.now, last: today, count: 1 });
  let entry = `- ${rec.stamp} · **${oneLine(rec.kb.title)}** · 任务：${oneLine(rec.task.title) || '—'} · 完成度 ${rec.fb.done}% · 实耗 ${rec.fb.actual}′ · 自评「${oneLine(rec.fb.level) || '—'}」 · 掌握度 ${rec.mastery.old}% → ${rec.mastery.now}%`;
  if (rec.kb.source) entry += ` · 来源：${oneLine(rec.kb.source)}`;
  if (rec.q) entry += `\n  - 疑问：${oneLine(rec.q)}`;
  const out = [
    '---', 'tags: [记录, 掌握度]', `updated: ${today}`, '---', '',
    '# 掌握度台账', '',
    '> 由「自我 PUA 督学」Agent 自动维护：每次提交学习反馈后，更新下方「当前掌握度」并追加「反馈流水」。', '',
    '## 当前掌握度', '',
    '| 知识点 | 类型 | 当前掌握度 | 最近学习 | 学习次数 |',
    '|---|---|---|---|---|',
    ...rows.map(r => `| ${mdEsc(r.title)} | ${mdEsc(r.type)} | ${r.mastery}% | ${r.last} | ${r.count} |`),
    '',
    '## 反馈流水', '',
    flow ? flow + '\n' + entry : entry,
    ''
  ].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, out, 'utf8');
  fs.renameSync(tmp, file);
  return out;
}

function record(payload) {
  const file = ledgerFile();
  if (!file) return { ok: false, error: '未配置 Obsidian 仓库（请在「设置 → 知识库」中选择仓库文件夹）' };
  const kb = payload.kb || {}, task = payload.task || {}, fb = payload.fb || {}, ms = payload.mastery || {};
  if (!kb.title) return { ok: false, error: '缺少知识点标题' };
  const now = Number.isFinite(+ms.now) ? Math.max(0, Math.min(100, Math.round(+ms.now))) : 0;
  const old = Number.isFinite(+ms.old) ? Math.max(0, Math.min(100, Math.round(+ms.old))) : now;
  try {
    updateLedger(file, {
      stamp: stampNow(),
      kb: { title: oneLine(kb.title), type: oneLine(kb.type), source: oneLine(kb.source) },
      task: { title: oneLine(task.title) },
      fb: { done: Math.round(+fb.done) || 0, actual: Math.round(+fb.actual) || 0, level: oneLine(fb.level) },
      mastery: { old, now },
      q: oneLine(payload.q || ''),
    });
    const vault = findVault();
    logger.info('obsidian ledger updated: ' + kb.title + ' ' + old + '% -> ' + now + '%');
    return { ok: true, file: path.relative(vault, file).split(path.sep).join('/') };
  } catch (e) {
    logger.error('obsidian record failed: ' + e.message);
    return { ok: false, error: '写入台账失败：' + e.message };
  }
}

function status() {
  const cfgPath = ((config.get() || {}).obsidian || {}).vaultPath || '';
  const vault = findVault();
  const file = ledgerFile();
  return {
    ok: true,
    ready: !!file,
    configured: !!cfgPath,
    configuredPath: cfgPath,
    vault: vault || '',
    file: file ? path.relative(vault, file).split(path.sep).join('/') : '',
    ledgerExists: file ? fs.existsSync(file) : false,
  };
}

module.exports = { findVault, detectLegacyVault, setVault, ledgerFile, updateLedger, record, status, LEDGER_REL };
