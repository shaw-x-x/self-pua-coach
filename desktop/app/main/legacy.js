// 旧版数据一次性导入（首次启动时执行一次，之后完全以应用内设置为准）：
// 1) 项目里浏览器版代理的 .workbuddy/model-config.json → 导入模型配置与 Key
// 2) Obsidian 全局配置里当前打开的库 → 写入仓库路径（原网页版是自动定位，桌面版改为用户显式选择，这里只做首次迁移）
const fs = require('fs');
const path = require('path');
const config = require('./config');
const secrets = require('./secrets');
const obsidian = require('./obsidian');
const logger = require('./logger');

function migrateLegacy() {
  if (config.get().legacyImported) return false;
  // 测试/排障开关：置 SPUA_SKIP_LEGACY=1 时模拟干净机器（不导入旧版网页配置）
  if (process.env.SPUA_SKIP_LEGACY === '1') { config.markLegacy(); return false; }
  let did = false;
  const candidates = [
    path.join(__dirname, '..', '..', '..', '.workbuddy', 'model-config.json'), // 开发目录：<工作区>/.workbuddy/model-config.json
  ];
  for (const f of candidates) {
    try {
      if (!fs.existsSync(f)) continue;
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const baseURL = String(j.baseURL || '').trim();
      const model = String(j.model || '').trim();
      const apiKey = String(j.apiKey || '').trim();
      const cur = config.get().model || {};
      if (/^https?:\/\//i.test(baseURL) && model && apiKey && !cur.baseURL && !cur.model) {
        secrets.setKey(apiKey);
        config.setModel(baseURL, model);
        logger.info('legacy model config imported from ' + f);
        did = true;
      }
    } catch (e) {
      logger.warn('legacy model import skipped: ' + e.message);
    }
  }
  try {
    const cur = config.get().obsidian || {};
    if (!cur.vaultPath) {
      const v = obsidian.detectLegacyVault();
      if (v) { config.setObsidianVault(v); logger.info('legacy obsidian vault imported: ' + v); did = true; }
    }
  } catch (e) { logger.warn('legacy vault import skipped: ' + e.message); }
  config.markLegacy();
  return did;
}

module.exports = { migrateLegacy };
