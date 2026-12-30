'use strict';
/* 设置窗口：模型配置（测试/保存/清除）· Obsidian 仓库选择 · 数据与存储位置 · 通用（关闭行为/开机自启/悬浮球）· 关于 */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const api = window.spua;

const MODEL_PRESETS = [
  { name: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: '通义千问（兼容模式）', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { name: 'Kimi（Moonshot）', baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { name: '智谱 GLM', baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { name: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
];

let modelCfg = { baseURL: '', apiKey: '', hasKey: false, model: '' };
let info = null;

function toast(t, ty) {
  const el = document.createElement('div');
  el.className = 'toast ' + (ty || '');
  el.textContent = t;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ty === 'warn' ? 3200 : 2200);
}

/* ---------------- 模型配置 ---------------- */
const preSel = $('#md-preset');
MODEL_PRESETS.forEach((p, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = p.name; preSel.appendChild(o); });

const url = $('#md-url'), key = $('#md-key'), mod = $('#md-model'), eye = $('#md-eye'), note = $('#md-note');
const setNote = (t, cls) => { note.className = 'note' + (cls ? ' ' + cls : ''); note.textContent = t; };
const clearErr = el => { el.classList.remove('field-err'); el.removeAttribute('aria-invalid'); };
[url, key, mod].forEach(el => el.addEventListener('input', () => clearErr(el)));

function applyPubCfg(c) {
  modelCfg = { baseURL: (c && c.baseURL) || '', model: (c && c.model) || '', hasKey: !!(c && c.hasKey), apiKey: '' };
  if (!url.value) url.value = modelCfg.baseURL;
  if (!mod.value) mod.value = modelCfg.model;
  key.placeholder = modelCfg.hasKey ? '已保存，留空则保持不变' : 'sk-...';
  if (modelCfg.hasKey) setNote('已检测到已保存的 API Key（系统凭据加密）；留空保存则保持原 Key 不变。', null);
  else if (!note.classList.contains('err') && !note.classList.contains('open')) setNote('接口需兼容 OpenAI：POST {Base URL}/chat/completions。API Key 由系统凭据（DPAPI）加密保存于本机，仅主进程可读。', null);
}

preSel.addEventListener('change', () => {
  const p = MODEL_PRESETS[+preSel.value];
  if (!p) return;
  url.value = p.baseURL; mod.value = p.model;
  clearErr(url); clearErr(mod);
  if (!modelCfg.hasKey && !key.value) key.focus();
  setNote(`已填入「${p.name}」的接口地址与默认模型${modelCfg.hasKey ? '（API Key 沿用已保存的值）' : '，请补充 API Key 后保存'}。`, null);
});
eye.addEventListener('click', () => { const show = key.type === 'password'; key.type = show ? 'text' : 'password'; eye.textContent = show ? '隐藏' : '显示'; });

const readForm = () => ({ baseURL: url.value.trim().replace(/\/+$/, ''), apiKey: key.value.trim(), model: mod.value.trim() });
const savedKey = () => !!modelCfg.hasKey;
function checkForm(v, testing) {
  let ok = true;
  if (!/^https?:\/\//i.test(v.baseURL)) { url.classList.add('field-err'); url.setAttribute('aria-invalid', 'true'); ok = false; }
  if (!v.apiKey && !savedKey()) { key.classList.add('field-err'); key.setAttribute('aria-invalid', 'true'); ok = false; }
  if (!v.model) { mod.classList.add('field-err'); mod.setAttribute('aria-invalid', 'true'); ok = false; }
  if (!ok) toast(testing ? '请先填写 Base URL、API Key 与模型名' : 'Base URL（需 http/https）、API Key、模型名均为必填', 'warn');
  return ok;
}

const testBtn = $('#md-test'), saveBtn = $('#md-save');
let testing = false, saving = false;
testBtn.addEventListener('click', async () => {
  if (testing) return;
  const v = readForm();
  if (!/^https?:\/\//i.test(v.baseURL) || !v.model || (!v.apiKey && !savedKey())) { checkForm(v, true); return; }
  testing = true; testBtn.disabled = true; testBtn.classList.add('loading');
  setNote(`正在测试连接 ${v.baseURL} …`, null);
  let r;
  try { const j = await api.config.test(v); r = j && j.ok ? { ok: true, text: j.text || '' } : { ok: false, err: (j && j.error) || '测试失败' }; }
  catch (e) { r = { ok: false, err: (e && e.message) || '主进程不可用' }; }
  testing = false; testBtn.disabled = false; testBtn.classList.remove('loading');
  if (r.ok) setNote(`连接成功：模型 ${v.model} 已响应${r.text ? '（' + r.text.slice(0, 20) + '）' : ''}。保存后即可用于清单与督学语气。`, 'open');
  else setNote(`连接失败：${r.err}。请检查地址、Key 与模型名；保存后也可继续使用本地模板。`, 'err');
});
saveBtn.addEventListener('click', async () => {
  if (saving) return;
  const v = readForm();
  if (!/^https?:\/\//i.test(v.baseURL) || !v.model || (!v.apiKey && !savedKey())) { checkForm(v, false); return; }
  saving = true; saveBtn.disabled = true;
  try {
    const j = await api.config.save(v);
    if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
    url.value = j.config.baseURL; mod.value = j.config.model; key.value = '';
    applyPubCfg(j.config);
    setNote(`已保存模型配置：${j.config.model}（${j.config.baseURL}）。主窗口会自动同步并开始使用模型。`, 'open');
    toast(`已保存模型配置：${j.config.model}`, 'ok');
  } catch (e) {
    setNote(`保存失败：${(e && e.message) || '主进程不可用'}。`, 'err');
    toast('保存失败：' + ((e && e.message) || '主进程不可用'), 'warn');
  } finally { saving = false; saveBtn.disabled = false; }
});
$('#md-clear').addEventListener('click', async () => {
  try {
    const j = await api.config.clear();
    if (!j || !j.ok) throw new Error((j && j.error) || '清除失败');
    key.value = ''; applyPubCfg(j.config);
    setNote('已清除模型配置，主窗口回退本地模板生成清单与督学语气。', null);
    toast('已清除模型配置，回退本地规则', 'ok');
  } catch (e) { toast('清除失败：' + ((e && e.message) || '主进程不可用'), 'warn'); }
});

/* ---------------- 知识库（Obsidian 仓库） ---------------- */
const vaultBox = $('#vault-status'), vaultPath = $('#vault-path');
function renderVault(st) {
  if (!st) return;
  if (st.ready) {
    vaultBox.className = 'vault-box ok';
    vaultBox.innerHTML = `<b>已连接</b><div>仓库：${esc(st.vault)}${st.configured ? '' : '（来自环境变量 OBSIDIAN_VAULT，未在设置中固定）'}</div>
      <div>台账：${esc(st.file)}（${st.ledgerExists ? '已存在' : '首次回写时自动创建'}）</div>`;
  } else {
    vaultBox.className = 'vault-box';
    vaultBox.innerHTML = '<b>未配置</b><div>反馈提交后掌握度只会更新在本地，不会写入 Obsidian。请选择仓库文件夹并保存路径。</div>';
  }
  if (document.activeElement !== vaultPath) vaultPath.value = st.configuredPath || st.vault || '';
}
const vaultNote = $('#vault-note');
const setVaultNote = (t, cls) => { vaultNote.className = 'note' + (cls ? ' ' + cls : ''); vaultNote.textContent = t; };
$('#vault-pick').addEventListener('click', async () => {
  try {
    const j = await api.obsidian.pickVault();
    if (j && j.canceled) return;
    if (!j || !j.ok) { setVaultNote(`选择失败：${(j && j.error) || '未知错误'}`, 'err'); toast('选择失败：' + ((j && j.error) || '未知错误'), 'warn'); return; }
    renderVault(j);
    setVaultNote('已保存仓库路径，之后提交反馈会自动回写台账。', 'open');
    toast('已选择 Obsidian 仓库', 'ok');
  } catch (e) { setVaultNote('选择失败：主进程不可用', 'err'); toast('选择失败：' + (e && e.message), 'warn'); }
});
$('#vault-save').addEventListener('click', async () => {
  const p = vaultPath.value.trim();
  if (!p) { vaultPath.classList.add('field-err'); toast('请填写或选择仓库文件夹', 'warn'); return; }
  try {
    const j = await api.obsidian.setVault(p);
    if (!j || !j.ok) { vaultPath.classList.add('field-err'); setVaultNote(`保存失败：${(j && j.error) || '目录不存在'}`, 'err'); toast('保存失败：' + ((j && j.error) || '目录不存在'), 'warn'); return; }
    vaultPath.classList.remove('field-err');
    renderVault(j);
    setVaultNote('已保存仓库路径，之后提交反馈会自动回写台账。', 'open');
    toast('仓库路径已保存', 'ok');
  } catch (e) { toast('保存失败：' + (e && e.message), 'warn'); }
});
$('#vault-clear').addEventListener('click', async () => {
  try {
    const j = await api.obsidian.clearVault();
    if (j && j.ok) { renderVault(j); vaultPath.value = ''; setVaultNote('已清除仓库路径：反馈只更新本地掌握度，不再写 Obsidian。', null); toast('已清除仓库路径', 'ok'); }
  } catch (e) { toast('清除失败：' + (e && e.message), 'warn'); }
});
vaultPath.addEventListener('input', () => { vaultPath.classList.remove('field-err'); });

/* ---------------- 数据与存储 ---------------- */
$$('[data-open]').forEach(b => b.addEventListener('click', async () => {
  try { const j = await api.app.openPath(b.dataset.open); if (!j || !j.ok) toast('打开失败：' + ((j && j.error) || '目录不存在'), 'warn'); }
  catch (e) { toast('打开失败：' + (e && e.message), 'warn'); }
}));

/* ---------------- 通用 ---------------- */
const closeSel = $('#st-close'), autoChk = $('#st-auto'), ballChk = $('#st-ball');
closeSel.addEventListener('change', async () => {
  const v = closeSel.value === '1';
  try {
    const j = await api.settings.setGeneral({ closeToTray: v });
    if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
    toast(v ? '关闭主窗口后将最小化到托盘' : '关闭主窗口将直接退出程序', 'ok');
  } catch (e) { closeSel.value = v ? '0' : '1'; toast('保存失败：' + (e && e.message), 'warn'); }
});
autoChk.addEventListener('change', async () => {
  const v = autoChk.checked;
  try {
    const j = await api.settings.setGeneral({ autoStart: v });
    if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
    autoChk.checked = !!j.autoStart;
    toast(j.autoStart ? '已开启开机自启（当前用户）' : '已关闭开机自启', 'ok');
  } catch (e) { autoChk.checked = !v; toast('设置失败：' + (e && e.message), 'warn'); }
});
ballChk.addEventListener('change', async () => {
  const v = ballChk.checked;
  try {
    const j = await api.ball.setVisible(v);
    if (!j || !j.ok) throw new Error((j && j.error) || '切换失败');
    ballChk.checked = !!j.visible;
    toast(v ? '悬浮球已显示' : '悬浮球已隐藏（可从托盘菜单重新显示）', 'ok');
  } catch (e) { ballChk.checked = !v; toast('切换失败：' + (e && e.message), 'warn'); }
});

/* ---------------- 更新与关于 ---------------- */
const upAuto = $('#up-auto'), upFeed = $('#up-feed'), upFeedSave = $('#up-feed-save'), upStatus = $('#up-status'), upCheck = $('#up-check'), upInstall = $('#up-install');
function renderUpdate(u) {
  if (!u) return;
  upAuto.checked = u.autoCheck !== false;
  if (document.activeElement !== upFeed) upFeed.value = u.feedURL || '';
  const cur = u.current || '';
  const msg = {
    idle: '尚未检查更新。',
    checking: '正在检查更新…',
    available: `发现新版本 v${u.version || ''}，正在后台下载…`,
    downloading: u.message || '正在下载更新…',
    downloaded: u.message || `新版本 v${u.version || ''} 已下载完成`,
    none: u.message || `当前已是最新版本 v${cur}`,
    dev: u.message,
    nofeed: u.message,
    error: u.message || '检查更新失败',
  };
  upStatus.textContent = msg[u.state] || u.message || '尚未检查更新。';
  upStatus.className = 'note' + (u.state === 'downloaded' ? ' open' : (u.state === 'error' || u.state === 'nofeed' || u.state === 'dev' ? ' err' : ''));
  upInstall.hidden = !(u.state === 'downloaded' && u.canInstall);
  upCheck.disabled = u.state === 'checking' || u.state === 'downloading' || u.state === 'available';
}
upAuto.addEventListener('change', async () => {
  const v = upAuto.checked;
  try {
    const j = await api.settings.setUpdate({ autoCheck: v });
    if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
    toast(v ? '已开启启动后自动检查更新' : '已关闭自动检查更新', 'ok');
  } catch (e) { upAuto.checked = !v; toast('保存失败：' + ((e && e.message) || '主进程不可用'), 'warn'); }
});
upFeedSave.addEventListener('click', async () => {
  try {
    const j = await api.settings.setUpdate({ feedURL: upFeed.value.trim() });
    if (!j || !j.ok) { upFeed.classList.add('field-err'); toast('保存失败：' + ((j && j.error) || '地址无效'), 'warn'); return; }
    upFeed.classList.remove('field-err');
    upFeed.value = j.feedURL || '';
    toast(j.feedURL ? '已保存更新源地址' : '已清空更新源地址（改用安装包内置更新源）', 'ok');
  } catch (e) { toast('保存失败：' + ((e && e.message) || '主进程不可用'), 'warn'); }
});
upFeed.addEventListener('input', () => upFeed.classList.remove('field-err'));
let checkingUp = false;
upCheck.addEventListener('click', async () => {
  if (checkingUp) return;
  checkingUp = true; upCheck.disabled = true; upCheck.classList.add('loading');
  try {
    const j = await api.update.check();
    if (j) renderUpdate(j);
    const st = j && j.state;
    if (st === 'none') toast('当前已是最新版本', 'ok');
    else if (st === 'dev' || st === 'nofeed' || st === 'error') toast((j && j.message) || '检查更新未完成', 'warn');
    else if (st === 'checking' || st === 'available' || st === 'downloading') toast('正在检查或下载更新…', 'ok');
  } catch (e) { toast('检查更新失败：' + ((e && e.message) || '主进程不可用'), 'warn'); }
  finally { checkingUp = false; upCheck.classList.remove('loading'); upCheck.disabled = false; }
});
upInstall.addEventListener('click', async () => {
  try {
    const j = await api.update.install();
    if (!j || !j.ok) toast((j && j.error) || '安装更新失败', 'warn');
  } catch (e) { toast('安装更新失败：' + ((e && e.message) || '主进程不可用'), 'warn'); }
});
if (api.update && api.update.onStatus) api.update.onStatus(u => renderUpdate(u));

/* ---------------- 加载与路由 ---------------- */
function applySettings(r) {
  info = r;
  $('#ver').textContent = 'v' + r.version;
  $('#ab-ver').textContent = '版本 ' + r.version + ' · Windows x64 桌面版' + (r.update && r.update.packaged ? '' : ' · 开发运行');
  $('#ab-name').textContent = r.name || '自我 PUA 督学';
  applyPubCfg(r.config);
  renderVault(r.obsidian);
  closeSel.value = r.general.closeToTray ? '1' : '0';
  autoChk.checked = !!r.general.autoStart;
  ballChk.checked = !!r.ball.visible;
  renderUpdate(r.update);
  $('#p-userData').textContent = r.paths.userData;
  $('#p-state').textContent = r.paths.stateFile;
  $('#p-config').textContent = r.paths.configFile;
  $('#p-logs').textContent = r.paths.logsDir;
}
async function loadAll() {
  try { const r = await api.settings.get(); if (r && r.ok) applySettings(r); }
  catch (e) { toast('读取设置失败：' + (e && e.message), 'warn'); }
}

const ROUTES = { model: 'model', vault: 'vault', obsidian: 'vault', data: 'data', storage: 'data', general: 'general', about: 'about' };
function goto(sec) {
  const key2 = ROUTES[String(sec || '').toLowerCase()] || '';
  if (!key2) return;
  $$('.set-nav button').forEach(b => b.classList.toggle('on', b.dataset.go === key2));
  const el = document.getElementById('sec-' + key2);
  if (el) el.scrollIntoView({ block: 'start', behavior: 'auto' });
}
$$('.set-nav button').forEach(b => b.addEventListener('click', () => goto(b.dataset.go)));
const mainEl = $('#main');
mainEl.addEventListener('scroll', () => {
  const base = mainEl.offsetTop;
  const top = mainEl.scrollTop + 60;
  let cur = '';
  for (const b of $$('.set-nav button')) {
    const el = document.getElementById('sec-' + b.dataset.go);
    if (el && el.offsetTop - base <= top) cur = b.dataset.go;
  }
  if (cur) $$('.set-nav button').forEach(b => b.classList.toggle('on', b.dataset.go === cur));
}, { passive: true });

api.config.onChanged(c => { applyPubCfg(c); });
api.obsidian.onChanged(st => renderVault(st));
api.ball.onVisibility(v => { ballChk.checked = !!(v && v.visible); });
if (api.settings.onRoute) api.settings.onRoute(sec => goto(sec));

(async () => {
  await loadAll();
  const h = decodeURIComponent((location.hash || '').replace(/^#/, ''));
  if (h) setTimeout(() => goto(h), 30);
})();
