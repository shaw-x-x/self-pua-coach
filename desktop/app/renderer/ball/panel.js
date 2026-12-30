'use strict';
/* 今日督学面板：今日统计 + 清单概要 + 催我一下 / 生成今日清单；数据来自主进程广播的同一份 store 摘要 */
const api = window.ballApi;
const $ = s => document.getElementById(s);
const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = n => String(n).padStart(2, '0');
const HHmm = m => pad(Math.floor((+m || 0) / 60)) + ':' + pad((+m || 0) % 60);
const TAG = { todo: '待学习', carried: '欠账', done: '已完成', overdue: '逾期' };

let lastSummary = null;

function resize() {
  if (!api) return;
  const h = document.getElementById('wrap').offsetHeight;
  api.resizePanel(h);
}

function render(s) {
  if (!s || s.empty) return;
  lastSummary = s;
  $('sub').textContent = (s.simDate ? s.simDate.slice(5) + ' ' + (WD[s.dow] || '') : '') + ' · 额度 ' + (s.budget || 0) + '′';
  $('stats').innerHTML = `已完成 <b>${s.done || 0}′</b> · 计划 <b>${s.plan || 0}′</b> · 欠账 <span class="w">${s.debt || 0}′</span> · 连续 <b>${s.streak || 0}</b> 天`;
  const list = s.items || [];
  $('list').innerHTML = list.length
    ? list.map(x => `<div class="fp-item" data-id="${esc(x.id)}" role="button" tabindex="0">
        <span class="tag ${esc(x.status)}">${TAG[x.status] || esc(x.status)}</span><span class="t">${HHmm(x.start)}</span><span class="n">${esc(x.title)}</span></div>`).join('')
    : '<div class="fp-empty" role="status"><b>今日暂无安排</b><span>点下方「生成今日清单」</span></div>';
  [...document.querySelectorAll('.fp-item')].forEach(el => {
    const open = () => { if (api) api.command({ type: 'open-task', id: el.dataset.id }); };
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
  requestAnimationFrame(() => requestAnimationFrame(resize));
}

if (api) {
  api.onSummary(render);
  api.summary().then(render).catch(() => {});
  $('close').addEventListener('click', () => api.hidePanel());
  $('urge').addEventListener('click', () => api.command({ type: 'urge' }));
  $('gen').addEventListener('click', () => api.command({ type: 'gen' }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') api.hidePanel(); });
  window.addEventListener('resize', resize);
}
