// 阶段 4 发布源验收：用 dist/win-unpacked（含内置 app-update.yml → GitHub Releases）验证
// 「设置 → 更新与关于」未填更新源时直接走 GitHub 更新源检查更新（当前已是最新 0.2.0，或发现更新的版本）
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const EXE = path.join(ROOT, 'dist', 'win-unpacked', '自我PUA督学.exe');
const TMP = path.join(ROOT, '.tmp-gh');
const UD = path.join(TMP, 'userdata');
const CDP_PORT = 9343;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); };
const slug = 'self-pua-coach';

function prep() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(UD, { recursive: true });
  fs.writeFileSync(path.join(UD, 'config.json'), JSON.stringify({ version: 1, general: { onboarded: true }, update: { autoCheck: false, feedURL: '' } }, null, 2));
}
function launch() {
  const env = { ...process.env, SPUA_USER_DATA: UD, SPUA_SKIP_LEGACY: '1' };
  delete env.ELECTRON_RUN_AS_NODE; delete env.OBSIDIAN_VAULT;
  return spawn(EXE, ['--remote-debugging-port=' + CDP_PORT], { cwd: TMP, env, stdio: ['ignore', 'pipe', 'pipe'] });
}
async function targets() { try { return await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); } catch (_) { return []; } }
async function attach(match, timeoutMs) {
  const t0 = Date.now(); let target = null;
  while (Date.now() - t0 < (timeoutMs || 15000)) {
    const list = await targets();
    target = list.find(t => t.type === 'page' && match(t.url || ''));
    if (target) break;
    await sleep(120);
  }
  if (!target) throw new Error('未找到页面目标: ' + match);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0; const pending = new Map();
  ws.onmessage = ev => { const j = JSON.parse(ev.data); if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  ws.onclose = () => { for (const res of pending.values()) res({ result: { exceptionDetails: { exception: { description: 'target closed' } } } }); pending.clear(); };
  const send = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJS = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      const dd = r.result.exceptionDetails;
      throw new Error('页面 JS 异常: ' + ((dd.exception && dd.exception.description) || dd.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  return { ws, evalJS };
}
async function until(fn, timeoutMs, interval) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 8000)) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(interval || 200);
  }
  return null;
}

(async () => {
  if (!fs.existsSync(EXE)) { console.error('未找到可执行文件: ' + EXE); process.exit(2); }
  const au = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app-update.yml');
  const auTxt = fs.existsSync(au) ? fs.readFileSync(au, 'utf8') : '';
  check('G1 安装版内置 GitHub 更新源（resources/app-update.yml）', /provider:\s*github/.test(auTxt) && /owner:\s*shaw-x-x/.test(auTxt) && /repo:\s*self-pua-coach/.test(auTxt), auTxt.trim().split(/\r?\n/).slice(0, 4));
  prep();
  const cp = launch();
  const clients = [];
  try {
    const main = await attach(u => /renderer\/main\/index\.html/.test(u), 20000);
    clients.push(main);
    const rdy = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && Array.isArray(KB) && KB.length===10`), 15000);
    const us0 = await main.evalJS(`window.spua.update.state()`);
    check('G2 安装版启动：packaged=true、hasBuildFeed=true、未填自定义更新源', !!rdy && us0 && us0.packaged === true && us0.hasBuildFeed === true && us0.feedURL === '', { packaged: us0 && us0.packaged, hasBuildFeed: us0 && us0.hasBuildFeed, feedURL: us0 && us0.feedURL });
    await main.evalJS(`window.spua.settings.open('about'); true`);
    const st = await attach(u => /renderer\/settings\/index\.html/.test(u), 8000);
    clients.push(st);
    await until(() => st.evalJS(`document.readyState==='complete' && document.getElementById('p-userData').textContent.length>3`), 8000);
    await st.evalJS(`document.getElementById('up-check').click(); true`);
    const us = await until(() => main.evalJS(`window.spua.update.state()`).then(u => (u && ['none', 'available', 'downloaded', 'error'].includes(u.state)) ? u : null), 60000);
    const ui = await until(() => st.evalJS(`document.getElementById('up-status').textContent`), 4000);
    const okState = us && ((us.state === 'none' && /已是最新/.test(us.message || '')) || us.state === 'available' || us.state === 'downloaded' || us.state === 'downloading');
    check('G3 不填更新源直接「检查更新」→ 走内置 GitHub Releases 源（最新版本 / 发现新版并下载）', !!okState, { state: us && us.state, message: us && us.message, version: us && us.version, ui });
    try { main.ws.close(); st.ws.close(); } catch (_) {}
    try { cp.kill(); } catch (_) {}
    await sleep(500);
    const fail = results.filter(r => !r.ok);
    console.log('\n===== GitHub 更新源验收: ' + (results.length - fail.length) + '/' + results.length + ' 通过 =====');
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.error('GH TEST ERROR:', (e && e.stack) || e);
    try { cp && cp.kill(); } catch (_) {}
    process.exit(2);
  }
})();
