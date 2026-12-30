// 安装版验收（需先安装 dist 里的安装包）：首启引导 / 安装版更新状态（未配置更新源 → 错误提示）/ 设置页版本标识
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const EXE = process.env.SPUA_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'self-pua-coach', '自我PUA督学.exe');
const TMP = path.join(ROOT, '.tmp-pkg');
const UD = path.join(TMP, 'userdata');
const CDP_PORT = 9341;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); };

function prep() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(UD, { recursive: true });
}
function launch() {
  const env = { ...process.env, SPUA_USER_DATA: UD, SPUA_SKIP_LEGACY: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.OBSIDIAN_VAULT;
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
    await sleep(interval || 150);
  }
  return null;
}

(async () => {
  if (!fs.existsSync(EXE)) { console.error('安装版可执行文件不存在: ' + EXE); process.exit(2); }
  prep();
  let cp = launch();
  const clients = [];
  try {
    const main = await attach(u => /renderer\/main\/index\.html/.test(u), 20000);
    clients.push(main);
    const m1 = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && KB.length===10`), 15000);
    check('P1 安装版启动，主窗口就绪（示例数据）', !!m1);
    const info = await main.evalJS(`window.spua.appInfo ? window.spua.appInfo() : window.spua.update.state()`);
    const us0 = await main.evalJS(`window.spua.update.state()`);
    check('P2 运行在安装版（packaged=true，版本 0.2.0，无内置更新源）', us0 && us0.packaged === true && us0.current === '0.2.0' && us0.hasBuildFeed === false, us0);

    const welcome = await attach(u => /renderer\/welcome\/index\.html/.test(u), 15000);
    clients.push(welcome);
    const w0 = await until(() => welcome.evalJS(`document.readyState==='complete' && document.getElementById('ob-ver').textContent!=='v—' ? { ver: document.getElementById('ob-ver').textContent, s1: !document.getElementById('step-1').hidden } : null`), 8000);
    check('P3 全新安装首次启动自动弹出引导（版本 v0.2.0）', w0 && w0.ver === 'v0.2.0' && w0.s1 === true, w0);
    // 完成引导：不载入示例数据（跳过模型与仓库）
    await welcome.evalJS(`(()=>{const c=document.getElementById('ob-sample');c.checked=false;document.getElementById('ob-next').click();return true})()`);
    await until(() => welcome.evalJS(`!document.getElementById('step-2').hidden`), 3000);
    await welcome.evalJS(`document.getElementById('ob-skip').click(); true`);
    await until(() => welcome.evalJS(`!document.getElementById('step-3').hidden`), 3000);
    await welcome.evalJS(`document.getElementById('ob-skip').click(); true`);
    const closed = await until(async () => !(await targets()).some(t => t.type === 'page' && /welcome\/index\.html/.test(t.url || '')), 6000);
    const m2 = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && KB.length===0 && sessions.length===0 && document.querySelectorAll('#feed .msg').length>0 ? { kb: KB.length, feed: document.querySelectorAll('#feed .msg').length } : null`), 12000);
    check('P4 安装版引导完成，不载入示例数据时主窗口重载为空白（KB 0）', !!closed && m2 && m2.kb === 0 && m2.feed > 0, { closed: !!closed, m2 });

    // 设置窗口 → 更新与关于
    await main.evalJS(`window.spua.settings.open('about'); true`);
    const st = await attach(u => /renderer\/settings\/index\.html/.test(u), 8000);
    clients.push(st);
    const s0 = await until(() => st.evalJS(`document.readyState==='complete' && document.getElementById('p-userData').textContent.length>3 ? { ver: document.getElementById('ab-ver').textContent, status: document.getElementById('up-status').textContent } : null`), 8000);
    check('P5 设置「更新与关于」显示安装版标识（无「开发运行」）', s0 && /0\.2\.0/.test(s0.ver) && /桌面版/.test(s0.ver) && !/开发运行/.test(s0.ver), s0);
    await st.evalJS(`document.getElementById('up-feed').value=''; document.getElementById('up-check').click(); true`);
    const s1 = await until(() => st.evalJS(`/未配置更新源/.test(document.getElementById('up-status').textContent) ? { text: document.getElementById('up-status').textContent, cls: document.getElementById('up-status').className } : null`), 6000);
    check('P6 安装版未配置更新源时检查更新 → 提示手动下载安装包覆盖安装（不报错崩溃）', s1 && /覆盖安装/.test(s1.text) && /err/.test(s1.cls), s1);

    // 配置一个不可达的更新源 → 检查更新返回失败提示（state=error）
    await st.evalJS(`(()=>{const el=document.getElementById('up-feed');el.value='http://127.0.0.1:9/updates/';el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('up-feed-save').click();return true})()`);
    await until(() => (JSON.parse(require('fs').readFileSync(path.join(UD, 'config.json'), 'utf8')).update || {}).feedURL === 'http://127.0.0.1:9/updates', 3000);
    await sleep(300);
    await st.evalJS(`document.getElementById('up-check').click(); true`);
    const s2 = await until(() => st.evalJS(`/检查更新失败/.test(document.getElementById('up-status').textContent) ? { text: document.getElementById('up-status').textContent, cls: document.getElementById('up-status').className } : null`), 15000);
    const us1 = await main.evalJS(`window.spua.update.state()`);
    check('P7 配置不可达更新源后检查更新 → 状态 error 并给出失败原因', !!s2 && /err/.test(s2.cls) && us1 && us1.state === 'error', { s2, state: us1 && us1.state, feed: us1 && us1.feedURL });

    try { main.ws.close(); welcome.ws.close(); st.ws.close(); } catch (_) {}
    try { cp.kill(); } catch (_) {}
    await sleep(800);
    const fail = results.filter(r => !r.ok);
    console.log('\n===== 安装版结果: ' + (results.length - fail.length) + '/' + results.length + ' 通过 =====');
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.error('PKG TEST ERROR:', (e && e.stack) || e);
    try { cp && cp.kill(); } catch (_) {}
    process.exit(2);
  }
})();
