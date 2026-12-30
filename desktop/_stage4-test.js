// 阶段 4 验收（免安装，直接用 dist/win-unpacked 的安装版形态运行）：
// 1) generic 更新源 latest.yml 格式兼容：本地 HTTP 源提供“0.2.1”假升级包，验证 检查→后台下载→downloaded/重启并安装按钮
// 2) 版本核对、日志与凭据隐私核对（哨兵 API Key 不出现在日志/配置/状态/secret.bin 明文）
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const ROOT = __dirname;
const EXE = process.env.SPUA_EXE || path.join(ROOT, 'dist', 'win-unpacked', '自我PUA督学.exe');
const TMP = path.join(ROOT, '.tmp-s4');
const UD = path.join(TMP, 'userdata');
const FEED = path.join(TMP, 'feed');
const CDP_PORT = 9342;
const FEED_PORT = 9351;
const SENTINEL = 'sk-SENTINEL-STAGE4-9f3a7c';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); };

function prep() {
  fs.mkdirSync(UD, { recursive: true });
  fs.mkdirSync(FEED, { recursive: true });
  const src = path.join(ROOT, 'dist', '自我PUA督学-Setup-0.2.0.exe');
  const dstName = '自我PUA督学-Setup-0.2.1.exe';
  const dst = path.join(FEED, dstName);
  fs.copyFileSync(src, dst);
  const buf = fs.readFileSync(dst);
  const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
  const yml = [
    'version: 0.2.1',
    'files:',
    "  - url: '" + dstName + "'",
    "    sha512: '" + sha512 + "'",
    '    size: ' + buf.length,
    "path: '" + dstName + "'",
    "sha512: '" + sha512 + "'",
    "releaseDate: '" + new Date().toISOString() + "'",
    '',
  ].join('\n');
  fs.writeFileSync(path.join(FEED, 'latest.yml'), yml, 'utf8');
  fs.writeFileSync(path.join(UD, 'config.json'), JSON.stringify({ version: 1, general: { onboarded: true }, update: { autoCheck: false, feedURL: '' } }, null, 2));
}
const reqs = [];
function startFeed() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
      reqs.push(req.method + ' /' + p);
      const f = path.join(FEED, p);
      if (!p || !fs.existsSync(f)) { res.writeHead(404); res.end('not found'); return; }
      const st = fs.statSync(f);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(FEED_PORT, '127.0.0.1', () => resolve(srv));
  });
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
    await sleep(interval || 200);
  }
  return null;
}

(async () => {
  if (!fs.existsSync(EXE)) { console.error('未找到可执行文件: ' + EXE); process.exit(2); }
  prep();
  const srv = await startFeed();
  const cp = launch();
  let errBuf = ''; cp.stderr.on('data', d => { errBuf += String(d); });
  const clients = [];
  try {
    const main = await attach(u => /renderer\/main\/index\.html/.test(u), 20000);
    clients.push(main);
    const rdy = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && Array.isArray(KB) && KB.length===10`), 15000);
    const us0 = await main.evalJS(`window.spua.update.state()`);
    check('S1 安装版形态启动：版本 0.2.0、packaged=true', !!rdy && us0 && us0.packaged === true && us0.current === '0.2.0', { rdy: !!rdy, current: us0 && us0.current, packaged: us0 && us0.packaged });

    await main.evalJS(`window.spua.settings.open('about'); true`);
    const st = await attach(u => /renderer\/settings\/index\.html/.test(u), 8000);
    clients.push(st);
    await until(() => st.evalJS(`document.readyState==='complete' && document.getElementById('p-userData').textContent.length>3`), 8000);
    // 通过界面配置更新源并点击检查更新
    await st.evalJS(`(()=>{const el=document.getElementById('up-feed');el.value='http://127.0.0.1:${FEED_PORT}/';el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('up-feed-save').click();return true})()`);
    await until(() => (JSON.parse(fs.readFileSync(path.join(UD, 'config.json'), 'utf8')).update || {}).feedURL === 'http://127.0.0.1:' + FEED_PORT, 3000);
    await sleep(300);
    await st.evalJS(`document.getElementById('up-check').click(); true`);
    const dl = await until(() => main.evalJS(`window.spua.update.state()`).then(u => (u && (u.state === 'downloaded' || u.state === 'error' || u.state === 'none')) ? u : null), 90000);
    const ui = await until(() => st.evalJS(`(()=>{const i=document.getElementById('up-install');return { hidden:i.hidden, status:document.getElementById('up-status').textContent };})()`), 5000);
    check('S2 generic 更新源（latest.yml + 中文文件名安装包）：检查到 v0.2.1 并后台下载完成', dl && dl.state === 'downloaded' && dl.version === '0.2.1' && dl.canInstall === true, { state: dl && dl.state, version: dl && dl.version, canInstall: dl && dl.canInstall, msg: dl && dl.message, reqs: reqs.slice(0, 6) });
    check('S3 设置页显示已下载状态并出现「重启并安装」按钮', ui && ui.hidden === false && /0\.2\.1/.test(ui.status) && /重启并安装|已下载/.test(ui.status), ui);
    const served = reqs.some(r => /latest\.yml/.test(r)) && reqs.some(r => /0\.2\.1\.exe/.test(decodeURIComponent(r)) && !/blockmap/.test(r));
    check('S4 更新源请求记录包含 latest.yml 与安装包本体', served, reqs.filter(r => !/blockmap/.test(r)).slice(0, 5));

    // 版本 / 日志与凭据隐私核对：写入哨兵 Key
    const saved = await main.evalJS(`window.spua.config.save({ baseURL: 'https://api.sentinel.invalid/v1', model: 'sentinel-model', apiKey: ${JSON.stringify(SENTINEL)} })`);
    await sleep(500);
    const logFile = path.join(UD, 'logs', 'main.log');
    const logTxt = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    const cfgTxt = fs.readFileSync(path.join(UD, 'config.json'), 'utf8');
    const secPath = path.join(UD, 'secret.bin');
    const secBuf = fs.existsSync(secPath) ? fs.readFileSync(secPath) : Buffer.alloc(0);
    const leakLog = logTxt.includes(SENTINEL), leakCfg = cfgTxt.includes(SENTINEL), leakSec = secBuf.includes(Buffer.from(SENTINEL, 'utf8'));
    check('S5 哨兵 API Key 已保存且仅加密存在（hasKey=true）', saved && saved.ok === true && saved.config && saved.config.hasKey === true, saved && { ok: saved.ok, hasKey: saved.config && saved.config.hasKey });
    check('S6 日志/配置/secret.bin 均不含明文 API Key；日志含启动与更新检查记录', !leakLog && !leakCfg && !leakSec && /app start v0\.2\.0/.test(logTxt) && /update/.test(logTxt), { leakLog, leakCfg, leakSec, updLog: (logTxt.match(/.*update.*/gi) || []).slice(0, 4) });
    const stateTxt = fs.existsSync(path.join(UD, 'data', 'state.json')) ? fs.readFileSync(path.join(UD, 'data', 'state.json'), 'utf8') : '';
    check('S7 学习数据 state.json 不含 API Key / 模型凭据', !stateTxt.includes(SENTINEL) && !/apiKey/i.test(stateTxt), { len: stateTxt.length });

    try { main.ws.close(); st.ws.close(); } catch (_) {}
    try { cp.kill(); } catch (_) {}
    srv.close();
    await sleep(600);
    const fail = results.filter(r => !r.ok);
    console.log('\n===== 阶段 4 结果: ' + (results.length - fail.length) + '/' + results.length + ' 通过 =====');
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.error('STAGE4 TEST ERROR:', (e && e.stack) || e);
    try { cp && cp.kill(); } catch (_) {}
    try { srv.close(); } catch (_) {}
    process.exit(2);
  }
})();
