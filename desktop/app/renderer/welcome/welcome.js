'use strict';
/* 首次启动引导：① 载入示例数据 ② 模型（可跳过） ③ Obsidian 仓库（可跳过） */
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

function toast(t, ty) {
  const el = document.createElement('div');
  el.className = 'toast ' + (ty || '');
  el.textContent = t;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ty === 'warn' ? 3200 : 2200);
}

/* ---------- 步骤切换 ---------- */
let cur = 1, finishing = false;
const backBtn = $('#ob-back'), skipBtn = $('#ob-skip'), nextBtn = $('#ob-next');
function goto(n) {
  cur = Math.max(1, Math.min(3, n));
  [1, 2, 3].forEach(i => { const el = document.getElementById('step-' + i); if (el) el.hidden = i !== cur; });
  $$('#ob-steps li').forEach(li => {
    const s = +li.dataset.s;
    li.classList.toggle('on', s === cur);
    li.classList.toggle('done', s < cur);
  });
  backBtn.hidden = cur === 1;
  skipBtn.hidden = cur === 1;
  skipBtn.textContent = cur === 3 ? '跳过，暂不连接' : '跳过此步';
  nextBtn.textContent = cur === 3 ? '开始使用' : '下一步';
  try { const h = document.querySelector('#step-' + cur + ' h1'); if (h) h.focus(); } catch (_) {}
}

/* ---------- 步骤 1：示例数据 ---------- */
const sampleChk = $('#ob-sample');

/* ---------- 步骤 2：模型（可选） ---------- */
const preSel = $('#ob-preset');
MODEL_PRESETS.forEach((p, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = p.name; preSel.appendChild(o); });
const url = $('#ob-url'), key = $('#ob-key'), mod = $('#ob-model'), eye = $('#ob-eye'), mnote = $('#ob-mnote');
const setMNote = (t, cls) => { mnote.className = 'note' + (cls ? ' ' + cls : ''); mnote.textContent = t; };
const clearErr = el => { el.classList.remove('field-err'); el.removeAttribute('aria-invalid'); };
[url, key, mod].forEach(el => el.addEventListener('input', () => clearErr(el)));
let hasKey = false;
preSel.addEventListener('change', () => {
  const p = MODEL_PRESETS[+preSel.value];
  if (!p) return;
  url.value = p.baseURL; mod.value = p.model;
  clearErr(url); clearErr(mod);
  if (!hasKey && !key.value) key.focus();
  setMNote(`已填入「${p.name}」的接口地址与默认模型${hasKey ? '（API Key 沿用已保存的值）' : '，请补充 API Key 后继续'}。`, null);
});
eye.addEventListener('click', () => { const show = key.type === 'password'; key.type = show ? 'text' : 'password'; eye.textContent = show ? '隐藏' : '显示'; });
const readForm = () => ({ baseURL: url.value.trim().replace(/\/+$/, ''), apiKey: key.value.trim(), model: mod.value.trim() });
function checkForm(v) {
  let ok = true;
  if (!/^https?:\/\//i.test(v.baseURL)) { url.classList.add('field-err'); url.setAttribute('aria-invalid', 'true'); ok = false; }
  if (!v.apiKey && !hasKey) { key.classList.add('field-err'); key.setAttribute('aria-invalid', 'true'); ok = false; }
  if (!v.model) { mod.classList.add('field-err'); mod.setAttribute('aria-invalid', 'true'); ok = false; }
  if (!ok) toast('请先填写 Base URL、API Key 与模型名，或点「跳过此步」稍后在设置中配置', 'warn');
  return ok;
}
const testBtn = $('#ob-test');
let testing = false;
testBtn.addEventListener('click', async () => {
  if (testing) return;
  const v = readForm();
  if (!/^https?:\/\//i.test(v.baseURL) || !v.model || (!v.apiKey && !hasKey)) { checkForm(v); return; }
  testing = true; testBtn.disabled = true; testBtn.classList.add('loading');
  setMNote(`正在测试连接 ${v.baseURL} …`, null);
  let r;
  try { const j = await api.config.test(v); r = j && j.ok ? { ok: true, text: j.text || '' } : { ok: false, err: (j && j.error) || '测试失败' }; }
  catch (e) { r = { ok: false, err: (e && e.message) || '主进程不可用' }; }
  testing = false; testBtn.disabled = false; testBtn.classList.remove('loading');
  if (r.ok) setMNote(`连接成功：模型 ${v.model} 已响应${r.text ? '（' + r.text.slice(0, 20) + '）' : ''}。点「下一步」保存即可生效。`, 'open');
  else setMNote(`连接失败：${r.err}。请检查地址、Key 与模型名；也可以先跳过，之后在设置中再配置。`, 'err');
});

/* ---------- 步骤 3：Obsidian 仓库（可选） ---------- */
const vaultInput = $('#ob-vault'), vaultBox = $('#ob-vstatus');
let savedVault = '';
function renderVault(st) {
  if (!st) return;
  if (st.ready) {
    vaultBox.className = 'vault-box ok';
    vaultBox.innerHTML = `<b>已连接</b><div>仓库：${esc(st.vault || st.configuredPath || '')}</div><div>台账：${esc(st.file || '10-索引层/记录/掌握度台账.md')}（${st.ledgerExists ? '已存在' : '首次回写时自动创建'}）</div>`;
  } else {
    vaultBox.className = 'vault-box';
    vaultBox.textContent = '未选择仓库：反馈只更新本地掌握度（之后可在「设置 → 知识库」中再选择）。';
  }
  if (document.activeElement !== vaultInput) vaultInput.value = st.configuredPath || st.vault || '';
}
vaultInput.addEventListener('input', () => vaultInput.classList.remove('field-err'));
$('#ob-vpick').addEventListener('click', async () => {
  try {
    const j = await api.obsidian.pickVault();
    if (j && j.canceled) return;
    if (!j || !j.ok) { vaultInput.classList.add('field-err'); toast('选择失败：' + ((j && j.error) || '未知错误'), 'warn'); return; }
    savedVault = j.vault || vaultInput.value.trim();
    vaultInput.classList.remove('field-err');
    renderVault(j);
    toast('已选择 Obsidian 仓库', 'ok');
  } catch (e) { toast('选择失败：' + ((e && e.message) || '主进程不可用'), 'warn'); }
});

/* ---------- 完成 ---------- */
async function finish() {
  if (finishing) return;
  finishing = true;
  try {
    if (nextBtn) nextBtn.disabled = true;
    const r = await api.welcome.finish({ sample: sampleChk.checked });
    if (!r || !r.ok) throw new Error((r && r.error) || '保存失败');
    /* 主进程随后关闭引导窗口 */
  } catch (e) {
    finishing = false;
    if (nextBtn) nextBtn.disabled = false;
    toast('完成引导失败：' + ((e && e.message) || '未知错误'), 'warn');
  }
}

backBtn.addEventListener('click', () => goto(cur - 1));
skipBtn.addEventListener('click', () => { if (cur === 2) goto(3); else if (cur === 3) finish(); });
nextBtn.addEventListener('click', async () => {
  if (cur === 1) { goto(2); return; }
  if (cur === 2) {
    const v = readForm();
    const filled = v.baseURL || v.model || v.apiKey;
    if (filled) {
      if (!/^https?:\/\//i.test(v.baseURL) || !v.model || (!v.apiKey && !hasKey)) { checkForm(v); return; }
      nextBtn.disabled = true; nextBtn.classList.add('loading');
      try {
        const j = await api.config.save(v);
        if (!j || !j.ok) throw new Error((j && j.error) || '保存失败');
        hasKey = !!(j.config && j.config.hasKey);
        toast('模型配置已保存', 'ok');
      } catch (e) {
        setMNote('保存失败：' + ((e && e.message) || '主进程不可用'), 'err');
        toast('保存失败：' + ((e && e.message) || '主进程不可用'), 'warn');
        return;
      } finally { nextBtn.disabled = false; nextBtn.classList.remove('loading'); }
    }
    goto(3);
    return;
  }
  // 步骤 3
  const p = vaultInput.value.trim();
  if (p && p !== savedVault) {
    nextBtn.disabled = true;
    try {
      const j = await api.obsidian.setVault(p).catch(() => null);
      if (!j || !j.ok) {
        vaultInput.classList.add('field-err');
        toast('仓库路径无效：' + ((j && j.error) || '目录不存在'), 'warn');
        return;
      }
      savedVault = (j.configuredPath || p);
      vaultInput.classList.remove('field-err');
      renderVault(j);
    } finally { nextBtn.disabled = false; }
  }
  await finish();
});

/* ---------- 初始化 ---------- */
(async () => {
  goto(1);
  try {
    const info = await api.welcome.get();
    if (info && info.ok) $('#ob-ver').textContent = 'v' + info.version;
  } catch (_) {}
  try {
    const st = await api.obsidian.status();
    if (st && st.ok) { savedVault = st.configuredPath || ''; if (st.ready || st.configured) renderVault(st); }
  } catch (_) {}
  try {
    const c = await api.config.get();
    if (c && c.ok && c.config && c.config.hasKey) {
      hasKey = true;
      key.placeholder = '已保存，留空则保持不变';
      if (c.config.baseURL) url.value = c.config.baseURL;
      if (c.config.model) mod.value = c.config.model;
      if (c.config.baseURL || c.config.model) setMNote('检测到已保存的模型配置；可留空直接下一步，或修改后保存。', null);
    }
  } catch (_) {}
})();
