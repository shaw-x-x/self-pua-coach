// 用当前 GH_TOKEN 做权限自检：账号、目标仓库访问与（可选）管理权限、能否创建 Release
// 用法：node scripts/gh-check.js [owner/repo]
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const repo = process.argv[2] || '';
const H = { Authorization: 'Bearer ' + token, 'User-Agent': 'self-pua-coach-release', Accept: 'application/vnd.github+json' };
async function call(method, p, body) {
  const r = await fetch('https://api.github.com' + p, { method, headers: body ? { ...H, 'Content-Type': 'application/json' } : H, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (_) {}
  return { status: r.status, j, txt };
}
(async () => {
  if (!token) { console.log('NO_TOKEN'); process.exit(1); }
  const me = await call('GET', '/user');
  console.log('token 有效: ' + (me.status === 200 ? '是，账号 ' + me.j.login : '否（' + me.status + '）'));
  if (me.status !== 200) process.exit(1);
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repo);
  if (!m) return;
  const r = await call('GET', '/repos/' + repo);
  if (r.status !== 200) { console.log('仓库 ' + repo + ': 不可访问（' + r.status + ' ' + (r.j && r.j.message) + '）'); return; }
  const p = r.j.permissions || {};
  console.log('仓库 ' + r.j.full_name + ': ' + (r.j.private ? '私有' : '公开') + '，权限 push=' + !!p.push + ' admin=' + !!p.admin + ' maintain=' + !!p.maintain);
  const rels = await call('GET', '/repos/' + repo + '/releases?per_page=1');
  console.log('读取 Releases: ' + (rels.status === 200 ? '可以' : '失败 ' + rels.status));
  // 只读探测写权限：尝试创建一个 draft（若成功立即删除）
  const t = await call('POST', '/repos/' + repo + '/releases', { tag_name: 'perm-probe', name: 'perm-probe', draft: true });
  if (t.status === 201) { await call('DELETE', '/repos/' + repo + '/releases/' + t.j.id); console.log('创建 Release 权限: 可以（探测 Release 已删除）'); }
  else console.log('创建 Release 权限: 不可以（' + t.status + ' ' + (t.j && t.j.message) + '）');
})().catch(e => { console.log('ERR ' + (e.message || e)); process.exit(1); });
