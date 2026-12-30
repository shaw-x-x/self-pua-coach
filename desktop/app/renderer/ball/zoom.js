'use strict';
/* 缩放条窗口：− / 百分比 / ＋（档位 64–100%，步进 10）；窗口由主进程定位与显隐 */
const api = window.ballApi;
const out = document.getElementById('out');
const inn = document.getElementById('in');
const pct = document.getElementById('pct');

function render(s) {
  if (!s) return;
  const z = +s.zoom || 74;
  pct.textContent = z + '%';
  out.disabled = z <= 64;
  inn.disabled = z >= 100;
}
if (api) {
  api.onSummary(render);
  api.summary().then(render).catch(() => {});
  out.addEventListener('click', () => api.zoomStep(-1));
  inn.addEventListener('click', () => api.zoomStep(1));
}
