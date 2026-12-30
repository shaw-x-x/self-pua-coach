// 阶段 3 冒烟测试（开发运行）：首启引导（载入示例 / 空白数据两种路径）/ 引导持久化 / 更新与关于分区
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const TMP = path.join(ROOT, '.tmp-smoke3');
const CDP_PORT = 9336;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); };

function dirs(tag) {
  const base = path.join(TMP, tag);
  return { base, userData: path.join(base, 'userdata'), vault: path.join(base, 'vault'), cfg: path.join(base, 'userdata', 'config.json'), log: path.join(base, 'userdata', 'logs', 'main.log'), state: path.join(base, 'userdata', 'data', 'state.json') };
}
function prep(d) {
  try { fs.rmSync(d.base, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(path.join(d.vault, '10-索引层', '记录'), { recursive: true });
  fs.mkdirSync(d.userData, { recursive: true });
  // 注意：不预置 config.json —— 模拟全新首次启动
}
const readCfg = d => JSON.parse(fs.readFileSync(d.cfg, 'utf8'));

function launch(d) {
  const env = { ...process.env, SPUA_USER_DATA: d.userData, SPUA_SKIP_LEGACY: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.OBSIDIAN_VAULT;
  return spawn(ELECTRON, ['.', '--remote-debugging-port=' + CDP_PORT], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function targets() {
  try { return await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); } catch (_) { return []; }
}
async function attach(match, timeoutMs) {
  const t0 = Date.now();
  let target = null;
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
const pageUrls = async () => (await targets()).filter(t => t.type === 'page').map(t => t.url || '');

(async () => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  const A = dirs('a'), B = dirs('b');
  prep(A); prep(B);
  const clients = [];
  const closeAll = () => { for (const c of clients) { try { c.ws.close(); } catch (_) {} } clients.length = 0; };
  let cp = null;
  const kill = async () => { try { cp && cp.kill(); } catch (_) {} await sleep(700); };

  try {
    /* ============ 场景 A：首次启动 → 引导（示例数据 + 跳过模型 + 填写仓库） ============ */
    cp = launch(A);
    let errBuf = '';
    cp.stderr.on('data', d => { errBuf += String(d); });
    const main = await attach(u => /renderer\/main\/index\.html/.test(u));
    clients.push(main);
    const mReady = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && KB.length===10`), 15000);
    check('A1 主窗口就绪（全新配置）', !!mReady);
    const welcome = await attach(u => /renderer\/welcome\/index\.html/.test(u), 15000);
    clients.push(welcome);
    const w0 = await until(() => welcome.evalJS(`document.readyState==='complete' && document.getElementById('ob-ver').textContent!=='v—' ? {
      ver: document.getElementById('ob-ver').textContent, s1: !document.getElementById('step-1').hidden, s2: document.getElementById('step-2').hidden, s3: document.getElementById('step-3').hidden,
      sample: document.getElementById('ob-sample').checked, back: document.getElementById('ob-back').hidden, skip: document.getElementById('ob-skip').hidden, next: document.getElementById('ob-next').textContent } : null`), 8000);
    check('A2 首次启动自动弹出引导窗口（第 1 步：默认载入示例数据）', w0 && w0.s1 && w0.s2 && w0.s3 && w0.sample === true && w0.back === true && w0.skip === true && w0.next === '下一步' && /^v\d+\.\d+/.test(w0.ver), w0);

    // 下一步 → 第 2 步模型（预设 / 校验）
    await welcome.evalJS(`document.getElementById('ob-next').click(); true`);
    const w1 = await until(() => welcome.evalJS(`!document.getElementById('step-2').hidden ? {
      s1: document.getElementById('step-1').hidden, presets: document.getElementById('ob-preset').options.length,
      back: document.getElementById('ob-back').hidden, skipHidden: document.getElementById('ob-skip').hidden, skipText: document.getElementById('ob-skip').textContent,
      navDone: document.querySelector('#ob-steps li[data-s="1"]').classList.contains('done'), navOn: document.querySelector('#ob-steps li[data-s="2"]').classList.contains('on') } : null`), 4000);
    check('A3 第 2 步模型配置（预设 6 项 / 上一步可用 / 可跳过）', w1 && w1.s1 && w1.presets === 6 && w1.back === false && w1.skipHidden === false && w1.skipText === '跳过此步' && w1.navDone && w1.navOn, w1);
    // 选择预设自动填入 URL/模型；未填 Key 点下一步 → 校验拦截
    await welcome.evalJS(`(()=>{const s=document.getElementById('ob-preset');s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('ob-next').click();return true})()`);
    const w2 = await until(() => welcome.evalJS(`document.getElementById('ob-key').classList.contains('field-err') && !document.getElementById('step-2').hidden ? {
      url: document.getElementById('ob-url').value, model: document.getElementById('ob-model').value, err: document.getElementById('ob-key').classList.contains('field-err'), toast: document.getElementById('toasts').textContent } : null`), 4000);
    check('A4 模型预设自动填充；缺少 API Key 时校验拦截并停留在第 2 步', w2 && w2.url === 'https://api.deepseek.com/v1' && w2.model === 'deepseek-chat' && w2.err && /请先填写|跳过/.test(w2.toast), w2);
    // 跳过模型 → 第 3 步
    await welcome.evalJS(`document.getElementById('ob-skip').click(); true`);
    const w3 = await until(() => welcome.evalJS(`!document.getElementById('step-3').hidden ? { next: document.getElementById('ob-next').textContent, skip: document.getElementById('ob-skip').textContent } : null`), 4000);
    check('A5 跳过模型进入第 3 步（知识库）；末步按钮为「开始使用」', w3 && w3.next === '开始使用' && /跳过/.test(w3.skip), w3);
    // 先填无效仓库路径 → 拦截，不完成引导
    await welcome.evalJS(`(()=>{const el=document.getElementById('ob-vault');el.value='Z:\\\\不存在的仓库\\\\x';el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('ob-next').click();return true})()`);
    const w4 = await until(() => welcome.evalJS(`document.getElementById('ob-vault').classList.contains('field-err') ? { err: true, toast: document.getElementById('toasts').textContent } : null`), 4000);
    const stillOpen = (await pageUrls()).some(u => /welcome\/index\.html/.test(u));
    const cfgMid = fs.existsSync(A.cfg) ? readCfg(A) : {};
    check('A6 无效仓库路径被拦截（引导未结束、未写 onboarded）', !!w4 && stillOpen && !(cfgMid.general && cfgMid.general.onboarded === true), { w4, stillOpen, gen: cfgMid.general });

    // 填有效仓库 → 完成引导
    await welcome.evalJS(`(()=>{const el=document.getElementById('ob-vault');el.value=${JSON.stringify(A.vault)};el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('ob-next').click();return true})()`);
    const wClosed = await until(async () => !(await pageUrls()).some(u => /welcome\/index\.html/.test(u)), 6000);
    const cfgA = readCfg(A);
    check('A7 填写有效仓库后完成引导：窗口关闭、onboarded=true、仓库路径已保存', !!wClosed && cfgA.general && cfgA.general.onboarded === true && cfgA.obsidian.vaultPath === A.vault, { onboarded: cfgA.general && cfgA.general.onboarded, vault: cfgA.obsidian.vaultPath });
    const mA = await until(() => main.evalJS(`({kb: KB.length, sess: sessions.length, vaultReady: true, foot: document.getElementById('obs-foot').textContent})`), 5000);
    const mStatus = await main.evalJS(`window.spua.obsidian.status()`);
    check('A8 主窗口保持示例数据（10 个知识点），底部状态行显示 Obsidian 已连接', mA && mA.kb === 10 && mStatus && mStatus.ready === true && /已连接/.test(mA.foot), { kb: mA && mA.kb, ready: mStatus && mStatus.ready, foot: mA && mA.foot });

    /* ============ 设置窗口「更新与关于」 ============ */
    await main.evalJS(`window.spua.settings.open('about'); true`);
    const st = await attach(u => /renderer\/settings\/index\.html/.test(u), 8000);
    clients.push(st);
    const s0 = await until(() => st.evalJS(`document.readyState==='complete' && document.getElementById('p-userData').textContent.length>3 ? {
      ver: document.getElementById('ab-ver').textContent, auto: document.getElementById('up-auto').checked, status: document.getElementById('up-status').textContent,
      installHidden: document.getElementById('up-install').hidden, feed: document.getElementById('up-feed').value } : null`), 8000);
    check('A9 设置「更新与关于」分区加载（版本/自动检查默认开/尚无更新状态）', s0 && /0\.2\.0/.test(s0.ver) && /开发运行/.test(s0.ver) && s0.auto === true && /尚未检查更新/.test(s0.status) && s0.installHidden === true, s0);
    // 开发模式点检查更新 → 明确提示不生效，不报错
    await st.evalJS(`document.getElementById('up-check').click(); true`);
    const s1 = await until(() => st.evalJS(`/开发运行模式/.test(document.getElementById('up-status').textContent) ? { text: document.getElementById('up-status').textContent, cls: document.getElementById('up-status').className, toast: document.getElementById('toasts').textContent } : null`), 5000);
    check('A10 开发运行模式检查更新 → 提示「自动更新仅在安装版生效」', s1 && /安装版/.test(s1.text) && /err/.test(s1.cls), s1);
    // 自动检查开关持久化
    await st.evalJS(`(()=>{const el=document.getElementById('up-auto');el.checked=false;el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => readCfg(A).update && readCfg(A).update.autoCheck === false, 3000);
    check('A11 关闭自动检查更新已持久化（config.update.autoCheck=false）', readCfg(A).update.autoCheck === false);
    await st.evalJS(`(()=>{const el=document.getElementById('up-auto');el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => readCfg(A).update && readCfg(A).update.autoCheck === true, 3000);
    check('A12 重新开启自动检查更新', readCfg(A).update.autoCheck === true);
    // 更新源地址校验 / 保存 / 清空
    await st.evalJS(`(()=>{const el=document.getElementById('up-feed');el.value='ftp://bad.example/x';el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('up-feed-save').click();return true})()`);
    const s2 = await until(() => st.evalJS(`document.getElementById('up-feed').classList.contains('field-err') ? true : false`), 3000);
    check('A13 非 http/https 更新源被拒绝', !!s2 && (readCfg(A).update.feedURL || '') === '');
    await st.evalJS(`(()=>{const el=document.getElementById('up-feed');el.value='https://updates.example.com/spua/';el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('up-feed-save').click();return true})()`);
    await until(() => (readCfg(A).update || {}).feedURL === 'https://updates.example.com/spua', 3000);
    check('A14 保存更新源地址并去掉末尾斜杠', readCfg(A).update.feedURL === 'https://updates.example.com/spua');
    await st.evalJS(`(()=>{const el=document.getElementById('up-feed');el.value='';el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('up-feed-save').click();return true})()`);
    await until(() => (readCfg(A).update || {}).feedURL === '', 3000);
    check('A15 清空更新源地址（回退为安装包内置更新源）', readCfg(A).update.feedURL === '');
    // 无已下载更新时点安装按钮（直接调 API）→ 明确错误
    const inst = await main.evalJS(`window.spua.update.install()`);
    check('A16 无已下载更新时安装请求被拒绝并返回错误', inst && inst.ok === false && /没有已下载/.test(inst.error || ''), inst);

    /* ============ 重启：不再弹出引导 ============ */
    await kill(); closeAll();
    cp = launch(A);
    cp.stderr.on('data', () => {});
    const main2 = await attach(u => /renderer\/main\/index\.html/.test(u));
    clients.push(main2);
    const rdy = await until(() => main2.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && KB.length===10`), 15000);
    await sleep(1200);
    const urls2 = await pageUrls();
    const logA = fs.readFileSync(A.log, 'utf8');
    check('A17 重启后不再弹出引导窗口（onboarded 已持久化）', !!rdy && !urls2.some(u => /welcome\/index\.html/.test(u)) && (logA.match(/welcome window opened/g) || []).length === 1, { urls: urls2.map(u => u.split('/renderer/')[1]), opened: (logA.match(/welcome window opened/g) || []).length });
    await kill(); closeAll();

    /* ============ 场景 B：全新配置，引导中选择「不载入示例数据」 ============ */
    cp = launch(B);
    cp.stderr.on('data', d => { errBuf += String(d); });
    const mb = await attach(u => /renderer\/main\/index\.html/.test(u));
    clients.push(mb);
    const wb = await attach(u => /renderer\/welcome\/index\.html/.test(u), 15000);
    clients.push(wb);
    await until(() => wb.evalJS(`document.readyState==='complete' && document.getElementById('ob-ver').textContent!=='v—'`), 8000);
    await wb.evalJS(`(()=>{const c=document.getElementById('ob-sample');c.checked=false;document.getElementById('ob-next').click();return true})()`);
    await until(() => wb.evalJS(`!document.getElementById('step-2').hidden`), 3000);
    await wb.evalJS(`document.getElementById('ob-skip').click(); true`);
    await until(() => wb.evalJS(`!document.getElementById('step-3').hidden`), 3000);
    await wb.evalJS(`document.getElementById('ob-skip').click(); true`);
    const wClosed2 = await until(async () => !(await pageUrls()).some(u => /welcome\/index\.html/.test(u)), 6000);
    const cfgB = readCfg(B);
    check('B1 不载入示例数据 + 跳过模型与仓库 → 引导完成并关闭', !!wClosed2 && cfgB.general && cfgB.general.onboarded === true && cfgB.obsidian.vaultPath === '' && cfgB.model.baseURL === '', { gen: cfgB.general, vault: cfgB.obsidian.vaultPath, model: cfgB.model });
    const mbAfter = await until(() => mb.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && Array.isArray(KB) && KB.length===0 && Array.isArray(sessions) && sessions.length===0 ? {
      kb: KB.length, sess: sessions.length, feed: document.querySelectorAll('#feed .msg').length, cal: (document.getElementById('cal-range') || {}).textContent || '', weak: (document.querySelector('#weak-list') || document.getElementById('weak') || {}).textContent || '' } : null`), 12000);
    const stB = fs.existsSync(B.state) ? JSON.parse(fs.readFileSync(B.state, 'utf8')) : null;
    check('B2 主窗口重新载入为空白知识库（KB 0 / 任务 0），界面无崩溃', mbAfter && mbAfter.kb === 0 && mbAfter.sess === 0 && mbAfter.feed > 0 && !!mbAfter.cal, { mbAfter, savedKb: stB && stB.KB.length, simDate: stB && stB.state && stB.state.simDate });
    // 悬浮球摘要同步为 0%
    const ballB = await attach(u => /renderer\/ball\/index\.html/.test(u), 6000);
    clients.push(ballB);
    const b0 = await until(() => ballB.evalJS(`document.getElementById('val').textContent === '0%' ? '0%' : null`), 5000);
    check('B3 悬浮球进度同步为 0%（空白数据）', b0 === '0%', b0);
    // 空白数据下点「生成今日清单」不应报错（无薄弱点提示）
    const genB = await mb.evalJS(`(()=>{try{const b=document.getElementById('act-gen');b.click();return 'ok';}catch(e){return 'ERR '+e.message}})()`);
    const genMsg = await until(() => mb.evalJS(`/暂无|没有|薄弱点/.test(document.getElementById('feed').textContent) ? document.getElementById('feed').textContent.slice(-80) : null`), 5000);
    check('B4 空白知识库下「生成今日清单」给出无薄弱点提示而非报错', genB === 'ok' && !!genMsg, { genB, genMsg });

    try { mb.ws.close(); wb.ws.close(); ballB.ws.close(); } catch (_) {}
    await kill();

    const fail = results.filter(r => !r.ok);
    console.log('\n===== 结果: ' + (results.length - fail.length) + '/' + results.length + ' 通过 =====');
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.error('SMOKE3 ERROR:', (e && e.stack) || e);
    closeAll();
    try { cp && cp.kill(); } catch (_) {}
    process.exit(2);
  }
})();
