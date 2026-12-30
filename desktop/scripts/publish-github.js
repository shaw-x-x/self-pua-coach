// 手动发布到 GitHub Releases（不依赖 electron-builder 的 github publisher 及其上传器）：
//   1) 读取已构建的 dist/自我PUA督学-Setup-<ver>.exe（及 .blockmap、latest.yml）
//   2) 创建（或复用）GitHub Release 并上传安装包、blockmap、latest.yml
// 需要环境变量 GH_TOKEN（或 GITHUB_TOKEN，至少具备目标仓库 Contents 写权限）。
// 用法：node scripts/publish-github.js owner/repo [--draft]
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const args = process.argv.slice(2);
const draft = args.includes('--draft');
const repoArg = args.find(a => !a.startsWith('--')) || process.env.SPUA_GH_REPO || '';
const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repoArg);
if (!m) { console.error('用法：node scripts/publish-github.js owner/repo [--draft]'); process.exit(1); }
const owner = m[1], repo = m[2];
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
if (!token) { console.error('需要环境变量 GH_TOKEN（或 GITHUB_TOKEN，需目标仓库 Contents 写权限）'); process.exit(1); }

const tpl = ((pkg.build || {}).win || {}).artifactName || 'Setup-${version}.${ext}';
const tubeName = tpl.replace(/\$\{version\}/g, version).replace(/\$\{ext\}/g, 'exe');
const files = [tubeName, tubeName + '.blockmap', 'latest.yml'].map(n => path.join(DIST, n)).filter(f => fs.existsSync(f));
if (!files.length || !fs.existsSync(path.join(DIST, 'latest.yml'))) {
  console.error('dist 下缺少产物，请先执行 npm run dist'); process.exit(1);
}
const tag = 'v' + version;
const API = 'https://api.github.com';
const headers = { Authorization: 'Bearer ' + token, 'User-Agent': 'self-pua-coach-release', Accept: 'application/vnd.github+json' };

async function api(method, p, body) {
  const r = await fetch(API + p, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (_) {}
  if (!r.ok) { const e = new Error('GitHub API ' + r.status + ': ' + ((j && j.message) || txt.slice(0, 200))); e.status = r.status; throw e; }
  return j;
}

(async () => {
  const repoInfo = await api('GET', `/repos/${owner}/${repo}`);
  console.log('仓库: ' + repoInfo.full_name + ' (' + (repoInfo.private ? 'private' : 'public') + ')');
  let rel = null;
  try { rel = await api('GET', `/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`); }
  catch (e) { if (e.status !== 404) throw e; }
  if (!rel) {
    rel = await api('POST', `/repos/${owner}/${repo}/releases`, {
      tag_name: tag, name: '自我PUA督学 ' + tag, body: '自我 PUA 督学 ' + version + ' 桌面版（Windows x64）。\n\n下载 `自我PUA督学-Setup-' + version + '.exe` 安装即可；应用内「设置 → 更新与关于」可检查更新。', draft, prerelease: false,
    });
    console.log('已创建 Release: ' + rel.html_url);
  } else {
    console.log('复用已有 Release: ' + rel.html_url);
  }
  for (const f of files) {
    const name = path.basename(f);
    // GitHub 上传接口会丢弃非 ASCII 文件名（中文会被剥掉）→ 附件统一用 ASCII 名；latest.yml 内的 url 由 electron-builder 生成为 ASCII（slug 化）名
    const slug = String(pkg.name || 'app').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const ascii = name === 'latest.yml' ? name : name.replace(/^.*?-Setup-/i, slug + '-setup-').replace(/[^\x20-\x7e]/g, '');
    const buf = fs.readFileSync(f);
    // 已存在同名 asset（重跑发布）→ 先删除再上传
    const old = (rel.assets || []).find(a => a.name === ascii);
    if (old) { await api('DELETE', `/repos/${owner}/${repo}/releases/assets/${old.id}`); console.log('  - 覆盖已有 ' + ascii); }
    const upUrl = String(rel.upload_url).replace(/\{.*$/, '') + '?name=' + encodeURIComponent(ascii);
    const r = await fetch(upUrl, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.length) }, body: buf });
    const txt = await r.text();
    if (!r.ok) throw new Error('上传 ' + ascii + ' 失败: ' + r.status + ' ' + txt.slice(0, 200));
    const aj = JSON.parse(txt);
    console.log('  + ' + ascii + ' (' + buf.length + ' bytes) ' + (aj.browser_download_url || ''));
  }
  console.log('发布完成: ' + rel.html_url);
})().catch(e => { console.error(e.message || e); process.exit(1); });
