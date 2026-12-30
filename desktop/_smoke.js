// 临时冒烟测试：启动 Electron 桌面版，经 CDP 驱动界面验证 启动/模型配置导入/测试连接/对话/反馈写入台账/持久化/重启恢复
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const TMP = path.join(ROOT, '.tmp-smoke');
const USER_DATA = path.join(TMP, 'userdata');
const VAULT = path.join(TMP, 'vault');
const CDP_PORT = 9333;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: !!ok, extra: extra === undefined ? '' : extra }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); };

function cleanTmp() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(path.join(VAULT, '10-索引层', '记录'), { recursive: true });
  // 跳过首次引导窗口（阶段 3 新增；本测试只验证阶段 1 能力）
  fs.mkdirSync(USER_DATA, { recursive: true });
  fs.writeFileSync(path.join(USER_DATA, 'config.json'), JSON.stringify({ version: 1, general: { onboarded: true } }, null, 2));
}

function launch() {
  const env = { ...process.env, SPUA_USER_DATA: USER_DATA, OBSIDIAN_VAULT: VAULT };
  delete env.ELECTRON_RUN_AS_NODE; // 当前终端环境带了这个变量，会让 Electron 退化成纯 Node
  return spawn(ELECTRON, ['.', '--remote-debugging-port=' + CDP_PORT], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function connect() {
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
      target = list.find(t => t.type === 'page' && /renderer\/main\/index\.html/.test(t.url || ''));
    } catch (_) {}
    if (!target) await sleep(250);
  }
  if (!target) throw new Error('未找到页面目标（CDP）');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0; const pending = new Map();
  ws.onmessage = ev => { const j = JSON.parse(ev.data); if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } };
  const send = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJS = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('页面 JS 异常: ' + ((d.exception && d.exception.description) || d.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  return { ws, evalJS, send };
}

async function waitReady(evalJS) {
  for (let i = 0; i < 80; i++) {
    try {
      const ok = await evalJS(`document.readyState==='complete' && typeof window.spua==='object' && typeof KB!=='undefined' && Array.isArray(KB) && KB.length===10 && typeof sessions!=='undefined' && sessions.length>0 && document.querySelectorAll('#feed .msg').length>0`);
      if (ok) return true;
    } catch (_) {}
    await sleep(250);
  }
  return false;
}

(async () => {
  cleanTmp();
  let cp = launch();
  let errBuf = '';
  cp.stderr.on('data', d => { errBuf += String(d); });
  let cdp = null;
  try {
    cdp = await connect();
    const ready = await waitReady(cdp.evalJS);
    check('页面启动就绪（渲染进程 + preload 桥）', ready);
    if (!ready) throw new Error('页面未就绪: ' + errBuf.slice(-800));

    // 1. 环境与隔离
    const env = await cdp.evalJS(`({title:document.title, plat:window.spua.platform, req:typeof window.require, proc:typeof window.process, node:typeof window.module, nav:location.protocol})`);
    check('窗口标题与安全隔离（无 node/require）', env.title === '自我 PUA 督学' && env.req === 'undefined' && env.node === 'undefined' && env.nav === 'file:', env);

    // 2. 旧版模型配置导入（.workbuddy/model-config.json → config.json + DPAPI secret.bin）
    const cfg = await cdp.evalJS(`window.spua.config.get()`);
    check('旧版模型配置一次性导入（baseURL/model/hasKey）', cfg.ok && cfg.config.hasKey === true && cfg.config.model === 'deepseek-flash' && /babelark/.test(cfg.config.baseURL), cfg);
    check('页面不持有 API Key（modelCfg.apiKey 为空）', await cdp.evalJS(`modelCfg.apiKey==='' && modelConfigured()===true`));
    const foot = await cdp.evalJS(`document.querySelector('#model-foot').textContent`);
    check('状态行显示模型已配置', /deepseek-flash/.test(foot) && !/本地代理/.test(foot), foot);

    // 3. 测试连接 & 对话（真实模型）
    const t = await cdp.evalJS(`window.spua.config.test({baseURL: modelCfg.baseURL, model: modelCfg.model, apiKey:''})`);
    check('测试连接成功（推理模型兼容）', t.ok === true, t);
    const c = await cdp.evalJS(`window.spua.chat({sys:'你是督学，只回一句话，≤30字。', user:'用一句话催我立刻开始学习。', maxTokens:80})`);
    check('模型对话返回正文', c.ok === true && typeof c.content === 'string' && c.content.length > 0, c);

    // 4. 提交反馈（走界面），验证台账写入与持久化
    const fb = await cdp.evalJS(`(async()=>{
      const s = sessions.find(x=>x.status!=='done' && x.date===state.simDate) || sessions.find(x=>x.status!=='done');
      const kb = byId(s.kb), old = kb.mastery;
      openDetail(s.id);
      const setVal=(el,v)=>{el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));};
      setVal(qs('#f-done'),'80'); setVal(qs('#f-actual'),'40'); setVal(qs('#f-level'),'4'); setVal(qs('#f-q'),'冒烟测试疑问');
      qs('#f-sub').click();
      const t0=Date.now(); let toast='';
      while(Date.now()-t0<8000){ toast=[...document.querySelectorAll('#toast-root .toast')].map(x=>x.textContent).join(' | '); if(/Obsidian|失败|回写/.test(toast)) break; await new Promise(r=>setTimeout(r,100)); }
      await new Promise(r=>setTimeout(r,700)); // 等持久化防抖落盘
      return {sid:s.id, kbTitle:kb.title, old, now:kb.mastery, status:s.status, toast};
    })()`);
    check('反馈提交 → toast 提示已回写 Obsidian 台账', /回写 Obsidian 台账/.test(fb.toast), fb);
    const ledger = fs.readFileSync(path.join(VAULT, '10-索引层', '记录', '掌握度台账.md'), 'utf8');
    check('台账文件已写入（当前掌握度 + 反馈流水）', ledger.includes(fb.kbTitle) && ledger.includes('反馈流水') && ledger.includes('冒烟测试疑问'), ledger.split('\n').filter(l => l.includes(fb.kbTitle)).length + ' 行含知识点');
    const stateFile = path.join(USER_DATA, 'data', 'state.json');
    await sleep(400);
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const stKb = st.KB.find(k => k.title === fb.kbTitle);
    check('state.json 已落盘且数据为最新', st.v === 1 && stKb && stKb.mastery === fb.now && st.sessions.find(s => s.id === fb.sid).status === 'done', { mastery: stKb && stKb.mastery, now: fb.now });

    // 5. 关闭窗口（触发 beforeunload 同步保存）并重启，验证恢复
    await cdp.evalJS(`window.close(); true`).catch(() => {});
    cdp.ws.close();
    await sleep(1200);
    try { cp.kill(); } catch (_) {}
    await sleep(500);

    cp = launch();
    errBuf = '';
    cp.stderr.on('data', d => { errBuf += String(d); });
    cdp = await connect();
    const ready2 = await waitReady(cdp.evalJS);
    check('二次启动就绪', ready2);
    const restored = await cdp.evalJS(`(async()=>{const k=KB.find(x=>x.title===${JSON.stringify(fb.kbTitle)});const s=sessions.find(x=>x.id===${JSON.stringify(fb.sid)});return {mastery:k&&k.mastery, status:s&&s.status, feedLen:feed.length, model:modelConfigured()};})()`);
    check('重启后恢复上次进度（掌握度/已完成状态/模型配置）', restored.mastery === fb.now && restored.status === 'done' && restored.model === true, restored);
    const bootMsg = await cdp.evalJS(`[...document.querySelectorAll('#feed .msg')].some(m=>/督学官上线/.test(m.textContent))`);
    check('上线消息已渲染', bootMsg === true);

    // 6. 重置回示例数据并持久化
    const reset = await cdp.evalJS(`(async()=>{qs('#act-reset').click(); await new Promise(r=>setTimeout(r,700)); const k=KB.find(x=>x.title===${JSON.stringify(fb.kbTitle)}); return {mastery:k&&k.mastery, dom:document.querySelectorAll('#feed .msg').length};})()`);
    check('重置为示例数据并渲染', reset.dom > 0, reset);
    const st2 = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const k2 = st2.KB.find(x => x.title === fb.kbTitle);
    check('重置结果已落盘（掌握度回到示例值 12）', k2 && k2.mastery === 12, { mastery: k2 && k2.mastery });

    // 7. 主进程日志
    const log = fs.readFileSync(path.join(USER_DATA, 'logs', 'main.log'), 'utf8');
    check('主进程日志存在且含启动记录', /app start/.test(log) && /model config saved|legacy model config imported/.test(log), log.split('\n').slice(0, 3).join(' | '));

    await cdp.evalJS(`window.close(); true`).catch(() => {});
    try { cdp.ws.close(); } catch (_) {}
    await sleep(800);
    try { cp.kill(); } catch (_) {}

    const fail = results.filter(r => !r.ok);
    console.log('\n===== 结果: ' + (results.length - fail.length) + '/' + results.length + ' 通过 =====');
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.error('SMOKE ERROR:', e && e.stack || e);
    if (errBuf) console.error('electron stderr tail:', errBuf.slice(-1200));
    try { if (cdp) cdp.ws.close(); } catch (_) {}
    try { cp.kill(); } catch (_) {}
    process.exit(2);
  }
})();
