// 阶段 2 冒烟测试：悬浮球窗口 / 缩放条 / 今日督学面板 / 设置窗口 / Obsidian 仓库选择 / 台账写入 / 关闭到托盘 / 重启持久化
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const TMP = path.join(ROOT, '.tmp-smoke2');
const USER_DATA = path.join(TMP, 'userdata');
const VAULT = path.join(TMP, 'vault');
const CDP_PORT = 9334;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); };
const cfgFile = () => path.join(USER_DATA, 'config.json');
const readCfg = () => JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
const logFile = () => path.join(USER_DATA, 'logs', 'main.log');
const stateFile = () => path.join(USER_DATA, 'data', 'state.json');
const ballWinSize = zoom => 20 + Math.round(84 * zoom / 100);

function cleanTmp() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(path.join(VAULT, '10-索引层', '记录'), { recursive: true });
  fs.mkdirSync(USER_DATA, { recursive: true });
  // 预置已迁移标记：跳过旧版导入（避免导入真实仓库路径/真实模型配置），从干净状态验证阶段 2 能力
  fs.writeFileSync(cfgFile(), JSON.stringify({ version: 1, legacyImported: true, general: { onboarded: true } }, null, 2));
}

function launch() {
  const env = { ...process.env, SPUA_USER_DATA: USER_DATA };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.OBSIDIAN_VAULT; // 本测试要求「未配置仓库」为干净的未配置态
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
      const d = r.result.exceptionDetails;
      throw new Error('页面 JS 异常: ' + ((d.exception && d.exception.description) || d.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  return { ws, evalJS, url: target.url };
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
  cleanTmp();
  let cp = launch();
  let errBuf = '';
  cp.stderr.on('data', d => { errBuf += String(d); });
  const clients = [];
  let main = null, ball = null, panel = null, zoom = null, settings = null;
  const kill = async () => { try { cp.kill(); } catch (_) {} await sleep(600); };

  try {
    // ---------- 0. 主窗口 & 悬浮球窗口 ----------
    main = await attach(u => u.endsWith('/renderer/main/index.html'));
    clients.push(main);
    const ready = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && KB.length===10 && typeof sessions!=='undefined' && sessions.length>0 && document.querySelectorAll('#feed .msg').length>0`), 15000);
    check('主窗口启动就绪（干净配置，无旧版导入）', ready);
    if (!ready) throw new Error('主窗口未就绪: ' + errBuf.slice(-600));

    ball = await attach(u => u.endsWith('/renderer/ball/index.html'));
    clients.push(ball);
    const b0 = await until(() => ball.evalJS(`document.readyState==='complete' && typeof window.ballApi==='object' ? {w:innerWidth,h:innerHeight,pct:document.getElementById('val').textContent,req:typeof window.require} : null`), 8000);
    check('悬浮球独立窗口已创建（默认 74% 档位，无 Node 能力）', b0 && b0.w === b0.h && b0.w >= 70 && b0.w <= 96 && b0.req === 'undefined' && /^\d+%$/.test(b0.pct), b0);
    const mpct = await main.evalJS(`(()=>{const d=state.simDate,b=budget(d),done=sessions.filter(s=>s.date===d&&s.status==='done').reduce((a,s)=>a+s.dur,0);return (b?Math.min(100,Math.round(done/b*100)):0)+'%'})()`);
    const bSync = await until(() => ball.evalJS(`document.getElementById('val').textContent===${JSON.stringify(mpct)} ? ${JSON.stringify(mpct)} : null`), 5000);
    check('悬浮球进度与主窗口同口径（已完成/当日额度）并随保存实时联动', bSync === mpct, { ball: bSync, main: mpct });

    // ---------- 1. 单击悬浮球 → 今日督学面板 ----------
    await ball.evalJS(`(()=>{const b=document.getElementById('ball');const o={bubbles:true,button:0,screenX:500,screenY:500,pointerId:1};
      b.dispatchEvent(new PointerEvent('pointerdown',o));b.dispatchEvent(new PointerEvent('pointerup',o));return true})()`);
    panel = await attach(u => u.endsWith('/renderer/ball/panel.html'), 6000);
    clients.push(panel);
    const p1 = await until(() => panel.evalJS(`document.readyState==='complete' && document.querySelectorAll('#list .fp-item').length>0 ? {stats:document.getElementById('stats').textContent, sub:document.getElementById('sub').textContent, n:document.querySelectorAll('#list .fp-item').length, wrapH:document.getElementById('wrap').offsetHeight, ih:innerHeight} : null`), 6000);
    const mCount = await main.evalJS(`sessions.filter(s=>s.date===state.simDate&&s.status!=='overdue').length`);
    check('点击悬浮球弹出今日督学面板（统计 + 今日清单条目数一致）', p1 && /已完成/.test(p1.stats) && /欠账/.test(p1.stats) && /额度/.test(p1.sub) && p1.n === mCount, { ...p1, mCount });
    await sleep(400);
    const pFit = await until(() => panel.evalJS(`Math.abs(innerHeight - document.getElementById('wrap').offsetHeight) <= 2 ? innerHeight : 0`), 4000);
    check('面板窗口高度随内容自适应', !!pFit, { fitH: pFit });
    const active1 = await until(() => ball.evalJS(`document.getElementById('ball').classList.contains('active')`), 3000);
    check('面板展开时悬浮球显示激活态', !!active1, active1 ? undefined : await ball.evalJS(`document.getElementById('ball').className`));

    // Esc 收起
    await panel.evalJS(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true`);
    const deact = await until(() => ball.evalJS(`!document.getElementById('ball').classList.contains('active')`), 3000);
    check('面板 Esc 收起（悬浮球取消激活态）', !!deact);

    // ---------- 2. 面板「打开任务」→ 主窗口详情 ----------
    await ball.evalJS(`window.ballApi.click(); true`);
    await until(() => panel.evalJS(`document.querySelectorAll('#list .fp-item').length>0`), 4000);
    const firstItem = await panel.evalJS(`(()=>{const el=document.querySelector('#list .fp-item');el.click();return {id:el.dataset.id,title:el.querySelector('.n').textContent}})()`);
    const md = await until(() => main.evalJS(`document.querySelector('#modal-root').classList.contains('show') ? {t:document.querySelector('#md-title').textContent,shown:true} : null`), 5000);
    check('面板点击任务 → 主窗口打开详情弹窗', md && md.shown && md.t === firstItem.title, { ...md, item: firstItem });
    await main.evalJS(`closeModal(); true`);

    // ---------- 3. 面板「催我一下」→ 主窗口消息 +1 ----------
    const feedBefore = await main.evalJS(`feed.length`);
    await ball.evalJS(`window.ballApi.click(); true`);
    await until(() => panel.evalJS(`document.querySelectorAll('#list .fp-item').length>0`), 4000);
    await panel.evalJS(`document.getElementById('urge').click(); true`);
    const ur = await until(() => main.evalJS(`feed.length > ${feedBefore} ? {n:feed.length} : null`), 5000);
    check('悬浮球面板「催我一下」→ 主窗口督学频道新增消息', !!ur, ur);

    // ---------- 4. 缩放条：右键呼出 → ＋/− 档位（74 → 84 → 74），窗口与配置同步 ----------
    await ball.evalJS(`window.ballApi.context(); true`);
    zoom = await attach(u => u.endsWith('/renderer/ball/zoom.html'), 6000);
    clients.push(zoom);
    const z0 = await until(() => zoom.evalJS(`document.readyState==='complete' && document.getElementById('pct').textContent==='74%' ? {pct:document.getElementById('pct').textContent,out:document.getElementById('out').disabled,inn:document.getElementById('in').disabled} : null`), 5000);
    check('右键悬浮球呼出缩放条（当前 74%，可增可减）', z0 && z0.pct === '74%' && z0.out === false && z0.inn === false, z0);
    await zoom.evalJS(`document.getElementById('in').click(); true`);
    const z1 = await until(() => zoom.evalJS(`document.getElementById('pct').textContent==='84%' ? {pct:'84%'} : null`), 4000);
    const b1 = await until(() => ball.evalJS(`innerWidth > ${b0.w} ? {w:innerWidth} : null`), 4000);
    const cfgZ = readCfg();
    check('缩放＋ → 84%：缩放条/悬浮球窗口/配置同步', !!z1 && !!b1 && cfgZ.ball.zoom === 84 && Number.isFinite(cfgZ.ball.x) && Number.isFinite(cfgZ.ball.y), { b1, ball: cfgZ.ball });
    await zoom.evalJS(`document.getElementById('out').click(); true`);
    const b2 = await until(() => ball.evalJS(`Math.abs(innerWidth - ${b0.w}) <= 3 ? {w:innerWidth} : null`), 4000);
    check('缩放− → 回到 74% 档位并持久化', !!b2 && readCfg().ball.zoom === 74, { b2, zoom: readCfg().ball.zoom });

    // ---------- 5. 设置窗口：打开、分区、通用设置 ----------
    await main.evalJS(`window.spua.settings.open('model'); true`);
    settings = await attach(u => /renderer\/settings\/index\.html/.test(u), 6000);
    clients.push(settings);
    const s0 = await until(() => settings.evalJS(`document.readyState==='complete' && document.getElementById('p-userData').textContent.length>3 ? {ver:document.getElementById('ver').textContent, vault:document.getElementById('vault-status').textContent, close:document.getElementById('st-close').value, ball:document.getElementById('st-ball').checked, auto:document.getElementById('st-auto').checked, state:document.getElementById('p-state').textContent} : null`), 6000);
    check('设置窗口加载（版本/未配置仓库/关闭到托盘默认开/悬浮球显示）', s0 && /^v\d/.test(s0.ver) && /未配置/.test(s0.vault) && s0.close === '1' && s0.ball === true && s0.auto === false && /state\.json$/.test(s0.state), s0);
    const mdFields = await settings.evalJS(`({url:document.getElementById('md-url').value, ph:document.getElementById('md-key').placeholder, presets:document.getElementById('md-preset').options.length, note:document.getElementById('md-note').textContent})`);
    check('设置窗口模型分区（预设/掩码占位/凭据说明）', mdFields.presets === 6 && /已保存|sk-/.test(mdFields.ph) && /DPAPI/.test(mdFields.note), mdFields);

    // 通用：关闭行为切换并还原
    await settings.evalJS(`(()=>{const el=document.getElementById('st-close');el.value='0';el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => readCfg().general.closeToTray === false, 3000);
    check('通用设置：关闭行为切换为「退出程序」已持久化', readCfg().general.closeToTray === false);
    await settings.evalJS(`(()=>{const el=document.getElementById('st-close');el.value='1';el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => readCfg().general.closeToTray === true, 3000);
    check('通用设置：还原为「最小化到托盘」', readCfg().general.closeToTray === true);

    // 悬浮球显隐开关
    await settings.evalJS(`(()=>{const el=document.getElementById('st-ball');el.checked=false;el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => readCfg().ball.visible === false, 3000);
    check('通用设置：隐藏悬浮球已持久化（config.ball.visible=false）', readCfg().ball.visible === false);
    await settings.evalJS(`(()=>{const el=document.getElementById('st-ball');el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => readCfg().ball.visible === true, 3000);
    check('通用设置：重新显示悬浮球', readCfg().ball.visible === true);

    // ---------- 6. Obsidian 仓库：设置窗口保存路径 → 主窗口状态行同步 ----------
    await settings.evalJS(`(()=>{const el=document.getElementById('vault-path');el.value=${JSON.stringify(VAULT)};el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('vault-save').click();return true})()`);
    const vs = await until(() => settings.evalJS(`/已连接/.test(document.getElementById('vault-status').textContent) ? document.getElementById('vault-status').textContent : null`), 5000);
    check('设置窗口保存 Obsidian 仓库路径 → 显示已连接与台账相对路径', !!vs && /掌握度台账\.md/.test(vs), vs);
    const mainFoot = await until(() => main.evalJS(`/已连接/.test(document.getElementById('obs-foot').textContent) ? document.getElementById('obs-foot').textContent : null`), 4000);
    check('主窗口底部状态行实时同步 Obsidian 已连接', !!mainFoot && /掌握度台账\.md/.test(mainFoot), mainFoot);
    // 非法路径被拒绝
    const bad = await settings.evalJS(`window.spua.obsidian.setVault('Z:\\\\不存在的目录\\\\x')`);
    check('无效仓库路径被拒绝并返回错误', bad && bad.ok === false && /目录不存在/.test(bad.error || ''), bad);

    // ---------- 7. 提交反馈 → 写台账（仓库由用户选择） ----------
    const fb = await main.evalJS(`(async()=>{
      const s = sessions.find(x=>x.status!=='done' && x.date===state.simDate) || sessions.find(x=>x.status!=='done');
      const kb = byId(s.kb), old = kb.mastery;
      openDetail(s.id);
      const setVal=(el,v)=>{el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));};
      setVal(qs('#f-done'),'80'); setVal(qs('#f-actual'),'40'); setVal(qs('#f-level'),'4'); setVal(qs('#f-q'),'阶段2冒烟疑问');
      qs('#f-sub').click();
      const t0=Date.now(); let toast='';
      while(Date.now()-t0<8000){ toast=[...document.querySelectorAll('#toast-root .toast')].map(x=>x.textContent).join(' | '); if(/Obsidian|失败|回写/.test(toast)) break; await new Promise(r=>setTimeout(r,100)); }
      await new Promise(r=>setTimeout(r,700));
      return {sid:s.id, kbTitle:kb.title, now:kb.mastery, toast};
    })()`);
    const ledgerFile = path.join(VAULT, '10-索引层', '记录', '掌握度台账.md');
    const ledger = fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, 'utf8') : '';
    check('反馈提交 → 写入用户所选仓库的掌握度台账', /回写 Obsidian 台账/.test(fb.toast) && ledger.includes(fb.kbTitle) && ledger.includes('阶段2冒烟疑问'), { toast: fb.toast, has: ledger.includes(fb.kbTitle) });
    const st1 = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    check('state.json 落盘（掌握度更新）', st1.KB.find(k => k.title === fb.kbTitle).mastery === fb.now);

    // 清除仓库路径 → 反馈只更新本地并提示写入失败
    await settings.evalJS(`document.getElementById('vault-clear').click(); true`);
    const cleared = await until(() => settings.evalJS(`/未配置/.test(document.getElementById('vault-status').textContent) ? true : false`), 4000);
    const cfgCleared = readCfg();
    check('设置窗口清除仓库路径（config.obsidian.vaultPath 清空）', !!cleared && cfgCleared.obsidian.vaultPath === '' && cfgCleared.ball.zoom === 74, { vaultPath: cfgCleared.obsidian.vaultPath });
    const footCleared = await until(() => main.evalJS(`/未配置/.test(document.getElementById('obs-foot').textContent) ? true : false`), 3000);
    check('主窗口状态行同步为 Obsidian 未配置', !!footCleared);
    const fb2 = await main.evalJS(`(async()=>{
      const s = sessions.find(x=>x.status!=='done' && x.id!==${JSON.stringify(fb.sid)} && x.date===state.simDate) || sessions.find(x=>x.status!=='done' && x.id!==${JSON.stringify(fb.sid)});
      const kb = byId(s.kb), old = kb.mastery;
      document.getElementById('toast-root').innerHTML = '';
      openDetail(s.id);
      const setVal=(el,v)=>{el.value=v; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));};
      setVal(qs('#f-done'),'100'); setVal(qs('#f-actual'),'30'); setVal(qs('#f-level'),'3'); setVal(qs('#f-q'),'');
      qs('#f-sub').click();
      const t0=Date.now(); let toast='';
      while(Date.now()-t0<6000){ toast=[...document.querySelectorAll('#toast-root .toast')].map(x=>x.textContent).join(' | '); if(/Obsidian|失败|回写|未配置/.test(toast)) break; await new Promise(r=>setTimeout(r,100)); }
      await new Promise(r=>setTimeout(r,600));
      return {kbTitle:kb.title, old, now:kb.mastery, status:s.status, toast};
    })()`);
    check('未配置仓库时：反馈不阻塞，本地掌握度照常更新并给出提示', fb2.status === 'done' && fb2.now !== fb2.old && /写入失败|未配置/.test(fb2.toast), fb2);

    // 重新设置仓库（供重启后校验持久化）
    await settings.evalJS(`(()=>{const el=document.getElementById('vault-path');el.value=${JSON.stringify(VAULT)};el.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('vault-save').click();return true})()`);
    await until(() => readCfg().obsidian.vaultPath !== '', 4000);

    // ---------- 8. 关闭主窗口 → 最小化到托盘（进程继续运行，悬浮球仍在） ----------
    // 说明：Electron 45 中渲染进程 window.close() 会绕过 BrowserWindow 'close' 事件直接销毁窗口；
    // 这里用 WM_CLOSE 模拟用户点击标题栏关闭按钮（真实路径，走 close 事件 → 可被拦截）。
    const { closeByTitle } = require('./_winclose');
    const wm = closeByTitle(cp.pid, '自我 PUA 督学');
    await sleep(900);
    const logNow = fs.readFileSync(logFile(), 'utf8');
    const alive = await targets();
    check('关闭主窗口 → 最小化到托盘（进程存活、悬浮球窗口仍在）', /SENT=True/.test(wm) && /main window hidden to tray/.test(logNow) && alive.some(t => /renderer\/ball\/index\.html/.test(t.url || '')), { wm: wm.split('\n').slice(-1)[0], targets: alive.filter(t => t.type === 'page').map(t => (t.url || '').split('/renderer/')[1]) });
    // 托盘/悬浮球通道唤醒隐藏的主窗口：面板「催我一下」仍能驱动主窗口
    const feedBefore2 = await main.evalJS(`feed.length`);
    await ball.evalJS(`window.ballApi.click(); true`);
    await until(() => panel.evalJS(`document.querySelectorAll('#list .fp-item').length>0`), 4000);
    await panel.evalJS(`document.getElementById('urge').click(); true`);
    const ur2 = await until(() => main.evalJS(`feed.length > ${feedBefore2} ? true : false`), 5000);
    check('主窗口隐藏到托盘后，悬浮球面板仍可驱动主窗口（唤醒+催我）', !!ur2);

    // ---------- 9. 托盘与图标（日志） ----------
    check('系统托盘已创建且图标有效（无 empty 警告）', /tray created/.test(logNow) && !/tray icon image empty/.test(logNow));

    // ---------- 10. 退出并重启：窗口/配置/数据恢复 ----------
    const zoomBefore = await ball.evalJS(`innerWidth`);
    await kill();
    for (const c of clients) { try { c.ws.close(); } catch (_) {} }
    clients.length = 0;

    cp = launch();
    errBuf = '';
    cp.stderr.on('data', d => { errBuf += String(d); });
    main = await attach(u => u.endsWith('/renderer/main/index.html'));
    clients.push(main);
    const ready2 = await until(() => main.evalJS(`document.readyState==='complete' && typeof KB!=='undefined' && KB.length===10 && document.querySelectorAll('#feed .msg').length>0`), 15000);
    ball = await attach(u => u.endsWith('/renderer/ball/index.html'));
    clients.push(ball);
    const b3 = await until(() => ball.evalJS(`document.readyState==='complete' && innerWidth>0 ? {w:innerWidth,pct:document.getElementById('val').textContent} : null`), 8000);
    check('重启后悬浮球恢复（大小与上次一致、进度已更新）', ready2 && b3 && Math.abs(b3.w - zoomBefore) <= 3, { before: zoomBefore, after: b3 });
    const restored = await main.evalJS(`(async()=>{const k=KB.find(x=>x.title===${JSON.stringify(fb.kbTitle)});const j=await window.spua.obsidian.status();return {mastery:k&&k.mastery, vaultReady:j&&j.ready, vault:j&&j.vault, foot:document.getElementById('obs-foot').textContent}})()`);
    check('重启后数据与仓库配置恢复（掌握度/仓库路径/状态行）', restored.mastery === fb.now && restored.vaultReady === true && restored.vault === VAULT && /已连接/.test(restored.foot), restored);

    // 日志
    const log2 = fs.readFileSync(logFile(), 'utf8');
    check('主进程日志含悬浮球/托盘/设置窗口记录', /ball window created/.test(log2) && /tray created/.test(log2) && /settings window opened/.test(log2), log2.split('\n').filter(l => /ball|tray|settings|hidden/.test(l)).slice(0, 6));

    try { main.ws.close(); ball.ws.close(); } catch (_) {}
    await kill();

    const fail = results.filter(r => !r.ok);
    console.log('\n===== 结果: ' + (results.length - fail.length) + '/' + results.length + ' 通过 =====');
    process.exit(fail.length ? 1 : 0);
  } catch (e) {
    console.error('SMOKE2 ERROR:', (e && e.stack) || e);
    if (errBuf) console.error('electron stderr tail:', errBuf.slice(-1500));
    for (const c of clients) { try { c.ws.close(); } catch (_) {} }
    try { cp.kill(); } catch (_) {}
    process.exit(2);
  }
})();
