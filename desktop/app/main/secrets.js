// 凭据：API Key 用 Electron safeStorage（Windows 下为 DPAPI）加密后写入用户数据目录 secret.bin；仅主进程可读
const fs = require('fs');
const path = require('path');
const logger = require('./logger');

let file = '';
let key = null; // null = 尚未从磁盘读取

function init(dir) { file = path.join(dir, 'secret.bin'); key = null; }

function encAvailable() {
  try { const { safeStorage } = require('electron'); return !!safeStorage.isEncryptionAvailable(); } catch (_) { return false; }
}

function getKey() {
  if (key !== null) return key;
  try {
    const buf = fs.readFileSync(file);
    const { safeStorage } = require('electron');
    key = encAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
  } catch (_) { key = ''; }
  return key;
}

function hasKey() { return !!getKey(); }

function setKey(k) {
  key = String(k || '').trim();
  if (!key) { try { fs.unlinkSync(file); } catch (_) {} return true; }
  try {
    const { safeStorage } = require('electron');
    const enc = encAvailable();
    const buf = enc ? safeStorage.encryptString(key) : Buffer.from(key, 'utf8');
    fs.writeFileSync(file, buf, { mode: 0o600 });
    if (!enc) logger.warn('safeStorage 不可用，API Key 以明文写入 secret.bin');
    return true;
  } catch (e) {
    logger.error('secret save failed: ' + e.message);
    return false;
  }
}

function clear() { return setKey(''); }

module.exports = { init, getKey, hasKey, setKey, clear, encAvailable };
