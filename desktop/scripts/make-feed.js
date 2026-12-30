// 生成更新源清单 dist/latest.yml（electron-updater generic 源格式）
// 发布时把 安装包 + .blockmap + latest.yml 一并上传到同一个 HTTPS 静态目录即可；
// 用户在「设置 → 更新与关于」填写该目录地址（或安装包内置 GitHub Releases 更新源时无需填写）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const distDir = path.join(ROOT, 'dist');
const tpl = ((pkg.build || {}).win || {}).artifactName || 'Setup-${version}.${ext}';
const exeName = tpl.replace(/\$\{version\}/g, version).replace(/\$\{ext\}/g, 'exe');
const exeFile = path.join(distDir, exeName);

if (!fs.existsSync(exeFile)) {
  console.error('未找到安装包: ' + exeFile + '（请先执行 npm run dist）');
  process.exit(1);
}
const buf = fs.readFileSync(exeFile);
const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
const blockmap = exeFile + '.blockmap';
if (!fs.existsSync(blockmap)) console.warn('提示：未找到 .blockmap（增量更新可用，但不影响检查更新）: ' + blockmap);

const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const lines = [
  'version: ' + version,
  'files:',
  '  - url: ' + q(exeName),
  '    sha512: ' + q(sha512),
  '    size: ' + buf.length,
  'path: ' + q(exeName),
  'sha512: ' + q(sha512),
  'releaseDate: ' + q(new Date().toISOString()),
  '',
];
const out = path.join(distDir, 'latest.yml');
fs.writeFileSync(out, lines.join('\n'), 'utf8');
console.log('latest.yml written: ' + out + ' (version ' + version + ', size ' + buf.length + ')');
