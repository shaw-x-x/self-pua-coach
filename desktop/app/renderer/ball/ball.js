'use strict';
/* 悬浮球窗口：进度环 + 百分比 + 欠账点；左键单击开面板、按住拖动、右键缩放条（逻辑与窗口移动均经主进程） */
const api = window.ballApi;
const ball = document.getElementById('ball');
const val = document.getElementById('val');
const arc = document.getElementById('arc');
const dot = document.getElementById('dot');
const CIRC = 150.8;

function render(s) {
  if (!s || s.empty) return;
  const pct = Math.max(0, Math.min(100, +s.pct || 0));
  val.textContent = pct + '%';
  arc.style.strokeDashoffset = (CIRC * (1 - pct / 100)).toFixed(1);
  dot.classList.toggle('on', (+s.debt || 0) > 0);
  ball.title = `今日督学 ${pct}% · 单击打开 · 按住拖动 · 右键缩放`;
}
if (api) {
  api.onSummary(render);
  api.onActive(on => ball.classList.toggle('active', !!on));
  api.summary().then(render).catch(() => {});
}

let down = false, moved = false, sx = 0, sy = 0, pid = null;

ball.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  e.preventDefault();
  down = true; moved = false; sx = e.screenX; sy = e.screenY; pid = e.pointerId;
  try { ball.setPointerCapture(pid); } catch (_) {}
  if (api) api.dragStart();
});
ball.addEventListener('pointermove', e => {
  if (!down || moved) return;
  if (Math.hypot(e.screenX - sx, e.screenY - sy) > 4) {
    moved = true;
    ball.classList.add('dragging');
    if (api) api.dragMove();
  }
});
function up(e) {
  if (!down) return;
  down = false;
  ball.classList.remove('dragging');
  try { ball.releasePointerCapture(pid); } catch (_) {}
  if (api) { api.dragEnd(); if (!moved) api.click(); }
}
ball.addEventListener('pointerup', up);
ball.addEventListener('pointercancel', () => {
  if (!down) return;
  down = false; ball.classList.remove('dragging');
  if (api) api.dragEnd();
});
ball.addEventListener('contextmenu', e => { e.preventDefault(); if (api) api.context(); });
ball.addEventListener('pointerenter', () => { if (api) api.hover(); });
ball.addEventListener('pointerleave', () => { if (api) api.hoverEnd(); });
