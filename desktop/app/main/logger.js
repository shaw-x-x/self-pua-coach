// 日志：写入用户数据目录 logs/main.log，超过 5MB 轮转（不记录 API Key 与完整对话）
const fs = require('fs');
const path = require('path');

let file = '';

function init(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'main.log');
    rotate();
  } catch (_) { file = ''; }
}

function rotate() {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size <= 5 * 1024 * 1024) return;
    for (let i = 3; i >= 2; i--) {
      const a = file + '.' + (i - 1);
      const b = file + '.' + i;
      if (fs.existsSync(a)) fs.renameSync(a, b);
    }
    fs.renameSync(file, file + '.1');
  } catch (_) {}
}

function write(level, msg) {
  if (!file) return;
  try { fs.appendFileSync(file, '[' + new Date().toISOString() + '] [' + level + '] ' + msg + '\n', 'utf8'); } catch (_) {}
}

module.exports = {
  init,
  info: m => write('INFO', m),
  warn: m => write('WARN', m),
  error: m => write('ERROR', m),
  get file() { return file; },
};
