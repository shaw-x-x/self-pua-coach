'use strict';
/* =====================================================================
   自我 PUA 督学 Agent · 桌面版渲染进程（主窗口）
   核心：知识库薄弱点 → 今日清单 → 日历排程（拖拽+约束）→ 反馈闭环 → 督促
   桌面壳：原生窗口（系统标题栏与缩放）；模型、凭据、数据与 Obsidian 台账由主进程经 window.spua（IPC）提供
   ★ 个人知识库接入预留：KB_ADAPTER（正式版替换 scan / writeBack 实现）
===================================================================== */
const KB_ADAPTER = {
  mode: 'sample',   // 'sample' 示例数据 | 'live' 个人知识库
  live: { kind:'obsidian', endpoint:'', scanAt:'每日 08:00' },
  /* scan(): Promise<[{id,title,type,source,mastery,last}]> · writeBack(id,mastery): Promise<void> */
};

/* =====================================================================
   模型接入（经 preload 暴露的 window.spua 调主进程 → OpenAI 兼容 /chat/completions）
   - 催我 / 反馈督学语气 / 清单五要素：模型负责文案与出题；排程、额度、校验、掌握度仍由本地规则引擎保证
   - 未配置或调用失败：自动回退本地模板，并在消息上标注来源
   - API Key 只保存在主进程的系统凭据存储中，页面只拿到 hasKey 与是否配置
===================================================================== */
let modelCfg={baseURL:'',apiKey:'',hasKey:false,model:''};  // 页面只保留非敏感字段
const modelConfigured=()=>!!(modelCfg.baseURL&&modelCfg.model&&(modelCfg.hasKey||modelCfg.apiKey));
function applyPubCfg(c){modelCfg={baseURL:(c&&c.baseURL)||'',model:(c&&c.model)||'',hasKey:!!(c&&c.hasKey),apiKey:''};}
/* 打开设置窗口的指定分区（模型 / 知识库仓库 / 数据 / 通用 / 关于） */
function openSettings(sec){if(window.spua&&window.spua.settings)window.spua.settings.open(sec||'model');}
function syncModelFoot(){
  const el=qs('#model-foot');if(!el)return;
  const on=modelConfigured();
  el.innerHTML=`模型：${on?`<b>${esc(modelCfg.model)}</b>（${esc(modelCfg.baseURL)}）· Key 已存入系统凭据`:'本地规则（未配置）'} <button class="btn mini" id="model-open">模型设置</button>`;
  const b=qs('#model-open');if(b)b.onclick=openModelCfg;
}
/* 底部状态行：Obsidian 台账状态（仓库路径在设置窗口选择/清除） */
async function syncObsFoot(){
  const el=qs('#obs-foot');if(!el||!window.spua||!window.spua.obsidian)return;
  let st=null;try{const j=await window.spua.obsidian.status();if(j&&j.ok)st=j;}catch(_){}
  el.innerHTML=`Obsidian 台账：${st&&st.ready?`<b>已连接</b>（${esc(st.file)}）`:'未配置（反馈只更新本地掌握度）'} <button class="btn mini" id="obs-open">仓库设置</button>`;
  const b=qs('#obs-open');if(b)b.onclick=()=>openSettings('vault');
}
/* 从主进程读取已保存的模型配置（不含 Key，只有 hasKey） */
async function initModel(){
  try{
    const j=await window.spua.config.get();
    if(j&&j.ok&&j.config)applyPubCfg(j.config);
  }catch(_){}
  syncModelFoot();
  return modelConfigured();
}
/* 统一调用：经主进程请求模型，返回文本；任何失败返回 null（调用方回退本地） */
async function askModel(sys,user,maxTokens){
  if(!modelConfigured())return null;
  try{
    const j=await window.spua.chat({sys,user,maxTokens:maxTokens||400});
    if(!j||!j.ok)throw new Error((j&&j.error)||'模型调用失败');
    const t=j.content;
    return t?String(t).trim():null;
  }catch(e){modelLastError=e&&e.message||'模型调用失败';return null;}
}
let modelLastError='';
function tryParseJSON(t){
  if(!t)return null;
  try{return JSON.parse(t);}catch(_){}
  const a=t.indexOf('{'),b=t.lastIndexOf('}');
  if(a>=0&&b>a){try{return JSON.parse(t.slice(a,b+1));}catch(_){}}
  return null;
}
/* ---- 系统提示：督学人设 + 语气红线 ---- */
const COACH_SYS=`你是「自我 PUA 督学官」，语气严格、持续督促、不留情面，用结果和数字说话。
硬性规则：
1. 禁止任何侮辱、贬损人格、人身攻击、歧视、威胁伤害的表达，不爆粗口，不涉及外貌/性别/地域/家庭攻击；
2. 严格可以体现在：指出拖延、拿数字说明差距、要求现在就完成、要求提交反馈；
3. 中文，简短有力，≤70 字，1–2 句，不说教长篇，不加表情符号，不要用双引号以外的引号包裹整段；
4. 只输出正文，不要解释、不要 Markdown、不要序号。`;
const FEEDBACK_SYS=COACH_SYS+`\n你收到一份学习反馈，要把系统给的多条「本地文案」逐条改写成更有力度的督学口吻，保留每条的关键事实（任务名、完成度、实耗、自评、掌握度变化、疑问、复习加排），不得与事实矛盾。仅输出 JSON 数组，元素为改写后的字符串，顺序与输入一致。`;
const GEN_SYS=`你是「自我 PUA 督学官」兼排程助手，性格严格、务实。根据知识库薄弱点与候选时段，为每个时段写出可执行的学习计划。
要求：每个时段必须明确「学习内容 / 学习材料与方法 / 学习目标 / 预期成效 / 可量化验收标准」五要素；内容具体到知识库文件与实际动作（如复述、手写代码、做题、输出笔记）；验收标准必须可量化。
仅输出 JSON：{"items":[{"title":"简短任务标题（≤14字）","material":"材料与方法，一句话","goal":"学习目标，一句话","expect":"预期成效，含掌握度目标，如 35% → ≥55%（若给出现有掌握度）","accept":["量化验收1","量化验收2","量化验收3"]}]}，items 数量等于候选时段数量，顺序一一对应；不要额外文字。`;

/* ---- 生成今日清单：规则引擎先选出候选任务与时段，模型负责写五要素，失败回退模板 ---- */
function genDaily(auto){
  const d=state.simDate,b=budget(d);let free=b-usedMin(d);
  if(free<30){push('info',`今日额度只剩 ${free}′。先做完手头的、交齐反馈。`);return Promise.resolve();}
  const cands=KB.filter(k=>k.mastery<85&&!sessions.some(s=>s.date===d&&s.kb===k.id&&s.status!=='overdue'))
    .sort((a,x)=>a.mastery-x.mastery||a.last.localeCompare(x.last));
  if(!cands.length){push('info','知识库暂无 <85% 的薄弱点可加排。把已排的做完更有用。');return Promise.resolve();}
  const maxN=isWe(d)?6:2;const plan=[];
  for(const k of cands){
    if(plan.length>=maxN||free<30)break;
    let du=free>=90?90:(free>=60?60:30);if(!isWe(d)&&du>60)du=60;
    const t=freeSlot(d,du);if(t<0)continue;
    plan.push({k,dur:du,start:t});free-=du;
  }
  if(!plan.length){push('info','今天找不到连续空档，先完成现有任务块。');return Promise.resolve();}
  const s0=plan.map(p=>mkS(p.k,d,p.start,p.dur)); // 本地模板兜底
  sessions.push(...s0);
  const render=()=>renderAll();
  render();
  if(!modelConfigured()){
    push(auto?'urge':'info',`已扫描知识库：为今天生成 ${s0.length} 节 / 共 ${usedMin(d)}′ 清单（额度 ${b}′）。从最弱的「${cands[0].title}」开始。`);
    return Promise.resolve();
  }
  const lvl=`今天 ${d} ${WD[pd(d).getDay()]}（${isWe(d)?'周末':'工作日'}），当日额度 ${b}′，已排 ${usedMin(d)}′。`;
  const user=`${lvl}\n候选时段（按最弱优先）：\n`+plan.map((p,i)=>`${i+1}. ${HHmm(p.start)}–${HHmm(p.start+p.dur)}（${p.dur}′）「${p.k.title}」· 类型 ${p.k.type} · 掌握度 ${p.k.mastery}% · 来源 ${p.k.source}`).join('\n');
  return (async()=>{
    const out=await askModel(GEN_SYS,user,900);
    const j=tryParseJSON(out);
    let usedModel=false;
    if(j&&Array.isArray(j.items)&&j.items.length===plan.length){
      j.items.forEach((it,i)=>{
        if(!it||typeof it!=='object')return;
        const s=s0[i];
        if(it.title)s.title=String(it.title).slice(0,24);
        if(it.material)s.material=String(it.material);
        if(it.goal)s.goal=String(it.goal);
        if(it.expect)s.expect=String(it.expect);
        if(Array.isArray(it.accept)&&it.accept.filter(a=>typeof a==='string'&&a.trim()).length>=2)s.accept=it.accept.map(a=>String(a)).slice(0,4);
        s.src='model';usedModel=true;
      });
    }
    render();
    const node=push(auto?'urge':'info',`已扫描知识库：为今天生成 ${s0.length} 节 / 共 ${usedMin(d)}′ 清单（额度 ${b}′）。从最弱的「${cands[0].title}」开始。`,usedModel);
    const msgIdx=node?+node.dataset.i:-1;
    if(usedModel){
      /* 清单说明也交给模型更有力地说一遍（失败保留本地文案） */
      const r=await askModel(COACH_SYS,`刚为今天生成学习清单（${s0.length} 节，共 ${usedMin(d)}′，额度 ${b}′，${lvl}），任务：${s0.map(s=>s.title).join('；')}。请用一句严格督促的话让用户从最弱项「${cands[0].title}」开始。`,180);
      if(r&&msgIdx>=0){const n=qs('#feed .msg[data-i="'+msgIdx+'"]');if(n)replaceMsgText(n,r,true);else{feed[msgIdx].m=r;feed[msgIdx].model=true;renderFeed();}}
    }else{
      modelLastError=modelLastError||'模型返回格式不符或条数不一致';
    }
    render();
  })();
}
function nextDay(){
  const prev=state.simDate;
  const today=sessions.filter(s=>s.date===prev&&s.status!=='overdue');
  const dn=today.filter(s=>s.status==='done').length;
  if(today.length&&dn===today.length)state.streak++;
  else if(today.length&&dn===0)state.streak=0;
  let dd=0,n=0;
  today.filter(s=>s.status!=='done').forEach(s=>{s.status='overdue';dd+=s.dur;carry(s,prev);n++;});
  state.simDate=addDays(prev,1);viewOffset=0;
  const msg=`日期推进至 ${state.simDate.slice(5)}（${WD[pd(state.simDate).getDay()]}）。`+
    (dd?`昨日逾期 ${n} 节共 ${dd}′，已全部顺延置顶。欠账不会蒸发，今天先还账。`:
     (today.length&&dn===today.length?`昨日清单全清，连续 ${state.streak} 天。今天保持节奏。`:'新的一天，清单已就位，别让它变成装饰品。'));
  const node=push('urge',msg);
  if(modelConfigured())llmRewrite(node,`日期推进了：${msg}请针对今天（${state.simDate}）说一句督促的话，重点强调先还欠账、马上开工。`);
  genDaily(true);renderAll();
}

const SNAP=15, HOUR_H=48, DAY_START=8*60, DAY_END=24*60, WEEKEND=480;
const WD=['周日','周一','周二','周三','周四','周五','周六'];
const LVL=['没掌握','有点印象','基本理解','比较熟练','完全掌握'];

let state,KB,sessions,feed,seq,viewOffset=0;

/* ---- 五要素模板（按知识类型精简） ---- */
const TPL={
  '技术':k=>[`材料：${k.source}｜方法：复述原理 → 跑通示例 → 1 次改造练习`,
    `能脱稿讲清核心机制并完成动手改造`,`掌握度 ${k.mastery}% → ≥${Math.min(95,k.mastery+25)}%`,
    ['自测 5 题 ≥4 对','完成 1 个改造练习','输出 ≥200 字笔记入库']],
  '概念':k=>[`材料：${k.source}｜方法：费曼复述 → 对照补漏 → 举 2 个例子`,
    `用自己的话讲清是什么、为什么、何时用`,`掌握度 ${k.mastery}% → ≥${Math.min(95,k.mastery+25)}%`,
    ['3 分钟脱稿复述','举出 2 个应用实例','自测 5 题 ≥4 对']],
  '论文':k=>[`材料：${k.source}｜方法：三遍读法：摘要结论 → 图表实验 → 批判笔记`,
    `说清问题、贡献与局限`,`掌握度 ${k.mastery}% → ≥${Math.min(95,k.mastery+20)}%`,
    ['3 句话复述贡献','列出 ≥2 个局限','输出 ≥200 字笔记']],
  '技能':k=>[`材料：${k.source}｜方法：先做后看：直接做题 → 归因 → 错题重做`,
    `不查资料独立完成典型任务`,`掌握度 ${k.mastery}% → ≥${Math.min(95,k.mastery+30)}%`,
    ['完成 ≥3 道典型题','错题重做至正确','输出 1 页速查清单']],
  '语言':k=>[`材料：${k.source}｜方法：精读 → 摘抄 → 仿写 3 句 → 自查`,
    `能在写作中自然使用相关表达`,`掌握度 ${k.mastery}% → ≥${Math.min(95,k.mastery+25)}%`,
    ['3 句仿写自查','积累 ≥5 个表达','说明适用语境']],
};
const REV='先补完未完成部分；材料：原笔记 + 费曼复述｜方法：合书讲一遍 → 对照补漏 → 重做错题';

const qs=s=>document.querySelector(s),qsa=s=>[...document.querySelectorAll(s)];
/* 手机形态开关（与 CSS @media max-width:768px 同阈值）：决定窗口物理操作是否短路 */
const mqMobile=matchMedia('(max-width:768px)');
const isMobile=()=>mqMobile.matches;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const fmtD=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const pd=s=>{const[a,b,c]=s.split('-').map(Number);return new Date(a,b-1,c);};
const addDays=(s,n)=>fmtD(new Date(pd(s).getTime()+n*864e5));
const isWe=s=>{const w=pd(s).getDay();return w===0||w===6;};
const HHmm=m=>pad(Math.floor(m/60))+':'+pad(m%60);
const snap=v=>Math.round(v/SNAP)*SNAP;
const mondayOf=d=>{const x=new Date(d);x.setDate(x.getDate()-((x.getDay()+6)%7));x.setHours(0,0,0,0);return x;};
const nowHM=()=>{const d=new Date();return pad(d.getHours())+':'+pad(d.getMinutes());};
const byId=id=>KB.find(k=>k.id===id);
const budget=d=>isWe(d)?WEEKEND:state.weekdayBudget;
const tagTxt=s=>(s.status==='todo'&&s.date<state.simDate)?'逾期':({todo:'待学习',carried:'欠账',done:'已完成',overdue:'逾期'})[s.status];

function mkS(kb,date,start,dur,status,prefix){
  status=status||'todo';prefix=prefix||'';
  const t=(TPL[kb.type]||TPL['概念'])(kb);
  return {id:'s'+(++seq),kb:kb.id,date,start,dur,status,title:prefix+kb.title,
    material:t[0],goal:t[1],expect:t[2],accept:t[3],feedback:null,note:null};
}
const usedMin=(d,x)=>sessions.filter(s=>s.date===d&&s.status!=='overdue'&&s.id!==x).reduce((a,s)=>a+s.dur,0);
const overlap=(d,st,du,x)=>!sessions.some(s=>s.date===d&&s.id!==x&&s.status!=='overdue'&&st<s.start+s.dur&&s.start<st+du);
function validate(d,st,du,x){
  if(st<DAY_START||st+du>DAY_END)return{ok:false,reason:'超出 08:00–24:00'};
  if(d<state.simDate)return{ok:false,reason:'不能排到过去'};
  if(!overlap(d,st,du,x))return{ok:false,reason:'与当日任务重叠'};
  const u=usedMin(d,x),b=budget(d);
  if(u+du>b)return{ok:false,reason:`超出当日额度（已排 ${u}′/额度 ${b}′）`};
  return{ok:true,reason:''};
}
function freeSlot(d,du){
  const prefs=isWe(d)?[[9*60,11*60+45],[14*60,17*60+45],[19*60,21*60+45]]:[[19*60,22*60+45]];
  for(const[a,b]of prefs)for(let t=a;t+du<=b;t+=SNAP)if(validate(d,t,du,null).ok)return t;
  for(let t=DAY_START;t+du<=23*60+45;t+=SNAP)if(validate(d,t,du,null).ok)return t;
  return -1;
}
function carry(src,from){
  for(let i=1;i<=14;i++){
    const d=addDays(from,i),t=freeSlot(d,src.dur);
    if(t>=0){const n=mkS(byId(src.kb),d,t,src.dur,'carried','顺延：');
      n.material=REV;sessions.push(n);return;}
  }
}
const debt=()=>sessions.filter(s=>s.status==='carried').reduce((a,s)=>a+s.dur,0);
const URGE=[
  '数据不会陪你演戏。每块任务都要以「提交反馈」收尾，不是「我看了」。下一块。',
  '现在开始还来得及。等会儿再说第 5 次，今天的额度就烧完了。',
  '掌握度不会因为你焦虑而上涨，只会因为你今天坐下来而上涨。开始。',
  ()=>{const w=[...KB].sort((a,b)=>a.mastery-b.mastery)[0];return `别把「收藏了」当「学会了」。「${w.title}」才 ${w.mastery}%，排入今天，现在开啃。`;},
  ()=>`欠账 ${debt()}′ 还挂着。先还账，再开新内容。`];

/* ---- 示例数据 ---- */
function seed(){
  state={simDate:'2026-12-28',weekdayBudget:120,streak:3};seq=0;viewOffset=0;
  KB=[
    {id:'k1',title:'Transformer 注意力机制',type:'技术',source:'知识库/AI/transformer-notes.md',mastery:35,last:'2026-12-20'},
    {id:'k2',title:'RAG 检索优化策略',type:'技术',source:'知识库/AI/rag-tuning.md',mastery:52,last:'2026-12-18'},
    {id:'k3',title:'SQL 窗口函数',type:'技能',source:'知识库/数据/sql-window.md',mastery:38,last:'2026-12-28'},
    {id:'k4',title:'HNSW 向量索引原理',type:'技术',source:'知识库/AI/hnsw.md',mastery:12,last:'2026-12-08'},
    {id:'k5',title:'假设检验与 p 值',type:'概念',source:'知识库/统计/hypothesis-test.md',mastery:18,last:'2026-12-15'},
    {id:'k6',title:'Chain-of-Thought 论文精读',type:'论文',source:'知识库/论文/cot-2201.11903.md',mastery:60,last:'2026-12-22'},
    {id:'k7',title:'Python asyncio 并发模型',type:'技术',source:'知识库/Python/asyncio.md',mastery:42,last:'2026-12-19'},
    {id:'k8',title:'MVP 假设验证方法',type:'概念',source:'知识库/产品/mvp.md',mastery:78,last:'2026-12-10'},
    {id:'k9',title:'学术写作衔接与过渡',type:'语言',source:'知识库/写作/academic-linking.md',mastery:30,last:'2026-12-12'},
    {id:'k10',title:'费曼学习法实操',type:'概念',source:'知识库/方法/feynman.md',mastery:86,last:'2026-12-05'},
  ];
  sessions=[];
  const a=mkS(byId('k3'),'2026-12-28',19*60,45,'done');
  a.feedback={done:100,actual:70,level:3,q:'RANGE 与 ROWS 帧的区别还没完全吃透。'};a.note='掌握度 20% → 38%';
  sessions.push(a,
    mkS(byId('k4'),'2026-12-28',20*60+15,45),
    mkS(byId('k5'),'2026-12-28',21*60,30,'carried','顺延：'),
    mkS(byId('k1'),'2026-12-29',19*60+30,60),
    mkS(byId('k2'),'2027-01-02',9*60,90),
    mkS(byId('k7'),'2027-01-02',10*60+45,75),
    mkS(byId('k5'),'2027-01-02',14*60,90),
    mkS(byId('k1'),'2027-01-02',15*60+45,75));
  feed=[
    {t:'12-28 08:00',k:'urge',m:'今天额度 120′，已排满：SQL 窗口函数 + HNSW + 1 笔旧账。额度是你自己定的，执行也是。'},
    {t:'12-28 19:47',k:'praise',m:'「SQL 窗口函数」反馈已收录：完成度 100%，实耗 70′，掌握度 20% → 38%。遗留疑问已记入周六复习。'},
    {t:'12-28 20:05',k:'urge',m:'20:15 的 HNSW 马上开始。先读 15 分钟再说。'}];
  if(state.simDate===fmtD(new Date())){
    const nm=new Date().getHours()*60+new Date().getMinutes();
    sessions.filter(s=>s.date===state.simDate&&s.status!=='done'&&s.start+s.dur<nm)
      .forEach(s=>feed.push({t:nowHM(),k:'urge',m:`「${s.title}」原定 ${HHmm(s.start)} 已过点。提交反馈，或立刻开工。`}));
  }
}
function push(k,m,model){
  feed.push({t:state.simDate.slice(5).replace('-','/')+' '+nowHM(),k,m,model:!!model});
  if(feed.length>60)feed.shift();
  const f=qs('#feed'),idx=feed.length-1;
  renderFeed();renderFab();persistSoon();
  const sr=qs('#sr-feed');if(sr)sr.textContent=m;
  /* 返回当前 DOM 中对应那条 .msg（renderFeed 每次 innerHTML 重建，不能依赖旧引用） */
  return f.querySelector('.msg[data-i="'+idx+'"]');
}

/* ---- 渲染 ---- */
function renderCal(){
  const mon=mondayOf(pd(state.simDate));mon.setDate(mon.getDate()+viewOffset*7);
  const ds=[];for(let i=0;i<7;i++){const x=new Date(mon);x.setDate(x.getDate()+i);ds.push(fmtD(x));}
  qs('#cal-range').textContent=ds[0].replace(/-/g,'/')+' – '+ds[6].replace(/-/g,'/');
  const sub=qs('.win-title .sub');
  if(sub)sub.textContent=`模拟日 ${state.simDate} ${WD[pd(state.simDate).getDay()]} · ${viewOffset===0?'本周':'所选周'} ${ds[0].slice(5).replace('-','/')}–${ds[6].slice(5).replace('-','/')}`;
  qs('#day-heads').innerHTML='<div></div>'+ds.map(d=>{
    const u=usedMin(d),b=budget(d),cls=u>=b&&u>0?'full':'';
    return `<div class="dh ${d===state.simDate?'today':''}"${d===state.simDate?' aria-current="date"':''}><div class="wd">${WD[pd(d).getDay()]}</div>
      <div class="dt">${d.slice(8)}/${d.slice(5,7)}</div><span class="chip ${cls}">${u}/${b}′</span></div>`;}).join('');
  let h='<div class="gutter">';
  for(let x=8;x<24;x++)h+=`<span style="top:${(x-8)*HOUR_H}px">${pad(x)}:00</span>`;
  h+='</div>';
  for(const d of ds){
    h+=`<div class="day-col${isWe(d)?' we':''}${d===state.simDate?' today':''}" data-date="${d}">`;
    if(viewOffset===0&&d===state.simDate){const n=new Date(),nm=n.getHours()*60+n.getMinutes();
      if(nm>=DAY_START&&nm<=DAY_END)h+=`<div class="now-line" style="top:${(nm-DAY_START)/60*HOUR_H}px"></div>`;}
    for(const s of sessions.filter(x=>x.date===d)){
      const ov=(s.status==='todo'&&d<state.simDate);
      const cls=ov?'st-overdue':'st-'+s.status;
      h+=`<div class="blk ${cls}${(d>=state.simDate&&s.status!=='done')?' draggable':''}" data-id="${s.id}"
        role="button" tabindex="0" aria-label="${esc(tagTxt(s))} ${esc(s.title)}"
        style="top:${(s.start-DAY_START)/60*HOUR_H}px;height:${s.dur/HOUR_H*60-2}px">
        <div class="bt">${HHmm(s.start)}–${HHmm(s.start+s.dur)} · ${s.dur}′</div><div class="bb">${esc(s.title)}</div>
        <div class="bc">${tagTxt(s)}</div><div class="blk-rz"></div></div>`;}
    h+='</div>';}
  qs('#grid-body').innerHTML=h;
  qsa('#grid-body .blk').forEach(b=>b.addEventListener('keydown',e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();openDetail(b.dataset.id);}}));
}
function renderAgent(){
  const d=state.simDate,b=budget(d),pl=usedMin(d);
  const done=sessions.filter(s=>s.date===d&&s.status==='done').reduce((a,s)=>a+s.dur,0);
  qs('#ag-date').textContent=`${d} ${WD[pd(d).getDay()]}${isWe(d)?' · 周末 8h':''}`;
  {
    const pct=pl?Math.min(100,Math.round(done/pl*100)):0;
    const left=Math.max(0,b-pl);
    const ov=done>pl;
    qs('#ag-stats').innerHTML=`
      <div class="st-grid">
        <div class="st is-done"><span class="k">已完成</span><span class="v">${done}<small>′</small></span></div>
        <div class="st is-plan"><span class="k">计划</span><span class="v">${pl}<small>′</small></span></div>
        <div class="st is-debt${debt()?'':' is-zero'}"><span class="k">欠账</span><span class="v">${debt()}<small>′</small></span></div>
        <div class="st is-streak"><span class="k">连续</span><span class="v">${state.streak}<small>天</small></span></div>
      </div>
      <div class="st-bar${ov?' over':''}" role="img"
           aria-label="今日进度：已完成 ${done} 分钟，计划 ${pl} 分钟，额度 ${b} 分钟">
        <u style="width:${b?Math.min(100,pl/b*100):0}%"></u>
        <i class="${pct>=100?'full':''}" style="width:${pct}%"></i>
      </div>
      <div class="st-cap">${pl?`<b>${pct}%</b> · 剩余可排 ${left}′（额度 ${b}′）`:`今日暂无安排，点下方「生成今日清单」`}</div>`;
  }
  const list=sessions.filter(s=>s.date===d&&s.status!=='overdue').sort((x,y)=>x.start-y.start);
  const tlCnt=qs('#today-list').parentElement.querySelector('h4 .h4-cnt');
  if(tlCnt)tlCnt.textContent=list.length?list.length+' 项':'0 项';
  qs('#today-list').innerHTML=list.length?list.map(s=>{
      const noteShort=s.status==='done'&&s.note?s.note.replace(/^掌握度\s*/,''):'';
      return `<div class="tl-item" data-id="${s.id}" role="button" tabindex="0">
      <span class="t">${HHmm(s.start)}</span><span class="n"><span class="tt">${esc(s.title)}</span>${
        noteShort?`<em class="tl-note" title="本次反馈后的掌握度">${esc(noteShort)}</em>`:''}</span>
      <span class="t">${s.dur}′</span><span class="tag ${s.status}">${tagTxt(s)}</span></div>`;}).join('')
    :`<div class="empty" role="status"><b>今日暂无安排</b><span>点下方「生成今日清单」，按知识库薄弱点排今天</span></div>`;
  qsa('#today-list .tl-item').forEach(el=>{el.onclick=()=>openDetail(el.dataset.id);
    el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openDetail(el.dataset.id);}};});
  const mon=mondayOf(pd(d)),ds=[];for(let i=0;i<7;i++){const x=new Date(mon);x.setDate(x.getDate()+i);ds.push(fmtD(x));}
  const wk=sessions.filter(s=>ds.includes(s.date)&&s.status!=='overdue');
  const wp=wk.reduce((a,s)=>a+s.dur,0),wd=wk.filter(s=>s.status==='done').reduce((a,s)=>a+s.dur,0);
  const r=wp?Math.round(wd/wp*100):0;
  qs('#week-review').innerHTML=`<div class="review-bar"><i class="${r>=90?'':r>=60?'mid':'low'}" style="width:${r}%"></i></div>`+
    `本周计划 <b>${wp}′</b> · 完成 <b>${wd}′</b> · 清账率 <b>${r}%</b><br>`+
    (wp===0?'<em class="review-idle">本周还没有排任务。先「生成今日清单」。</em>'
      :r>=90?'合格，保持。':r>=60?'及格但不体面，明天把第一块提前到黄金时段。':'计划不是许愿池，今天开始逐块清偿。');
  const kbWeak=KB.filter(k=>k.mastery<85).sort((a,b2)=>a.mastery-b2.mastery);
  qs('#kb-list').innerHTML=kbWeak.length?kbWeak.slice(0,3).map(k=>
      `<div class="kb-row"><span class="n">${esc(k.title)}</span><span class="m">${k.mastery}%</span>
     <button class="btn mini" data-add="${k.id}">排入今天</button>
     <span class="kb-bar"><i class="${k.mastery>=60?'good':k.mastery<30?'weak':''}" style="width:${k.mastery}%"></i></span></div>`).join('')
    :`<div class="empty" role="status"><b>知识库已无 &lt;85% 的薄弱点</b><span>把已排的做完，或到「接入配置」扫描更多内容</span></div>`;
  qsa('#kb-list [data-add]').forEach(x=>x.onclick=()=>{
    const kb=byId(x.dataset.add),t=freeSlot(state.simDate,30);
    if(t<0){toast('今天无空档或额度不足','warn');return;}
    sessions.push(mkS(kb,state.simDate,t,30));
    push('info',`已把「${kb.title}」排入今天 ${HHmm(t)}（30′）。现在它没有借口了，你也是。`);
    renderAll();toast('已排入今天','ok');});
  qsa('.budget').forEach(x=>{const on=+x.dataset.b===state.weekdayBudget;
    x.classList.toggle('on',on);x.setAttribute('aria-pressed',on?'true':'false');});
}
let feedSeen=0;
function renderFeed(){
  const f=qs('#feed');
  if(feed.length<feedSeen)feedSeen=0;
  const cnt=f.parentElement.querySelector('h4 .h4-cnt');
  if(cnt)cnt.textContent=feed.length?feed.length+' 条':'0 条';
  if(!feed.length){feedSeen=0;
    f.innerHTML='<div class="empty sm" role="status"><b>暂无消息</b><span>点「催我一下」，让督学官先开口</span></div>';return;}
  const nearBottom=f.scrollHeight-f.scrollTop-f.clientHeight<28;
  const hasNew=feed.length>feedSeen;
  f.classList.toggle('model-is-on',modelConfigured());
  f.innerHTML=feed.map((m,i)=>`<div class="msg k-${m.k}" data-i="${i}" data-model="${m.model?1:0}"><div class="msg-t">${esc(m.t||'')}</div>${esc(m.m)}</div>`).join('');
  if(nearBottom){f.scrollTop=f.scrollHeight;feedSeen=feed.length;}
  else if(hasNew){
    f.insertAdjacentHTML('beforeend','<button class="new-pill" id="feed-new" type="button">↓ 新消息</button>');
    const pill=qs('#feed-new');
    pill.onclick=()=>{f.scrollTop=f.scrollHeight;feedSeen=feed.length;pill.remove();};
  }
}
function renderAll(){renderCal();renderAgent();renderFeed();renderFab();persistSoon();}

/* ---- 详情 + 反馈闭环 ---- */
function openDetail(id){
  const s=sessions.find(x=>x.id===id);if(!s)return;const kb=byId(s.kb);
  const ov=(s.status==='todo'&&s.date<state.simDate);
  let html=`<div class="md-title" id="md-title">${esc(s.title)}</div>
    <div class="md-sub">${s.date} ${WD[pd(s.date).getDay()]} · ${HHmm(s.start)}–${HHmm(s.start+s.dur)} · ${s.dur}′ · ${kb.type} · 来源 ${esc(kb.source)} · <span class="tag ${ov?'overdue':s.status}">${tagTxt(s)}</span></div>
    <div class="md-row"><label>学习内容</label><p>「${esc(kb.title)}」· 知识库当前掌握度 ${kb.mastery}%，本次专项攻克。</p></div>
    <div class="md-row"><label>材料/方法</label><p>${esc(s.material)}</p></div>
    <div class="md-row"><label>学习目标</label><p>${esc(s.goal)}</p></div>
    <div class="md-row"><label>预期成效</label><p>${esc(s.expect)}</p></div>
    <div class="md-row"><label>验收标准</label><ul>${s.accept.map(a=>`<li>${esc(a)}</li>`).join('')}</ul></div>`;
  if(s.status==='done'&&s.feedback){const f=s.feedback;
    html+=`<div class="md-row"><label>已交反馈</label><p>完成度 <b>${f.done}%</b> · 实耗 <b>${f.actual}′</b> · 掌握 <b>${LVL[f.level-1]}</b><br>疑问：${f.q?esc(f.q):'无'}<br><span class="fb-ok">✓ <b class="fb-delta">${esc(s.note||'')}</b>，已回写知识库，后续清单已调整。</span></p></div>`;
  }else if(ov||s.status==='overdue'){
    html+=`<div class="md-row"><label>状态</label><p>已逾期。剩余部分自动顺延为「欠账」（日历中琥珀色斜条块），到新块上完成并提交反馈。</p></div>`;
  }else{
    html+=`<div class="md-row"><label>提交反馈</label>
      <div class="fb-form">
      <div class="fb-row"><span>完成度</span><input type="range" id="f-done" aria-label="完成度" aria-valuetext="100%" min="0" max="100" step="5" value="100"><b id="f-done-v">100%</b></div>
      <div class="fb-row"><span>实际耗时′</span><input type="number" id="f-actual" aria-label="实际耗时（分钟）" min="1" max="600" value="${s.dur}"></div>
      <div class="fb-row"><span>掌握程度</span><select id="f-level" aria-label="掌握程度">${LVL.map((t,i)=>`<option value="${i+1}">${i+1} · ${t}</option>`).join('')}</select></div>
      <div class="fb-row"><span>疑问遗留</span><textarea id="f-q" aria-label="疑问遗留" rows="2" placeholder="没吃透的点（可空）"></textarea></div>
      <button class="btn primary block" id="f-sub">提交反馈（掌握度回写知识库）</button></div></div>`;}
  openModal(html);
  const r=qs('#f-done');
  if(r){
    r.focus({preventScroll:true});
    r.oninput=()=>{qs('#f-done-v').textContent=r.value+'%';r.setAttribute('aria-valuetext',r.value+'%');};
    const act=qs('#f-actual');
    const clearErr=()=>{act.classList.remove('field-err');act.removeAttribute('aria-invalid');act.removeAttribute('aria-describedby');
      const e=qs('#err-actual');if(e)e.remove();};
    act.oninput=clearErr;
    qs('#f-sub').onclick=()=>{
      const fb={done:+r.value,actual:+act.value,level:+qs('#f-level').value,q:qs('#f-q').value.trim()};
      if(!Number.isFinite(fb.done)||fb.done<0||fb.done>100){toast('完成度需在 0–100%','warn');return;}
      if(!(fb.actual>0&&fb.actual<=600)){
        act.classList.add('field-err');act.setAttribute('aria-invalid','true');act.setAttribute('aria-describedby','err-actual');
        if(!qs('#err-actual'))act.closest('.fb-row').insertAdjacentHTML('afterend','<div class="err-text" id="err-actual">实耗需在 1–600 分钟，填整数</div>');
        act.focus();toast('实耗需在 1–600 分钟','warn');return;}
      apply(s,fb);closeModal();renderAll();if(!window.spua)toast('反馈已提交','ok');};
  }else{const c=qs('#modal .md-close');if(c)c.focus({preventScroll:true});}
}
/* 反馈闭环：本地规则先算掌握度/顺延/复习，再按顺序用模型改写督学语气（失败回退本地文案） */
function apply(s,fb){
  const kb=byId(s.kb),old=kb.mastery;
  let gain=Math.round(fb.level/5*(fb.done/100)*45);if(fb.done<50)gain=Math.round(gain*.6);
  kb.mastery=Math.min(100,old+gain);kb.last=state.simDate;
  s.status='done';s.feedback=fb;s.note=`掌握度 ${old}% → ${kb.mastery}%`;
  obsRecord(s,kb,old,kb.mastery,fb); // 掌握度回写 Obsidian 台账（经本地代理，异步，失败不影响本地提交）
  const lv=LVL[fb.level-1];
  const fbMsgs=[]; // 本次反馈产生的消息（按顺序），模型可改写
  if(fb.done>=100){
    if(fb.level>=4)fbMsgs.push({k:'praise',m:`「${s.title}」反馈已收录：完成度 100%，实耗 ${fb.actual}′，自评「${lv}」。${s.note}。下一块继续。`});
    else fbMsgs.push({k:'urge',m:`「${s.title}」做完了，但自评只有「${lv}」——这是「看了」，不是「学会」。已加排复习巩固。`});
  }else{
    fbMsgs.push({k:'urge',m:`「${s.title}」完成度 ${fb.done}%，剩余自动顺延。欠账又厚一层：明天先还账。`});
    carry(s,state.simDate);
  }
  let rev=null;
  if(fb.level<=2&&kb.mastery<70){
    const d=addDays(state.simDate,2),t=freeSlot(d,30);
    if(t>=0){sessions.push(mkS(kb,d,t,30,'todo','复习巩固：'));rev={m:`已加排「${kb.title}」复习：${d.slice(5)} ${HHmm(t)}。疑问不清零，掌握度就是假的。`};}
  }
  if(fb.q)fbMsgs.push({k:'info',m:`「${s.title}」疑问已记入遗留问题：${fb.q}。将在复习块中清零。`});
  if(s.title.startsWith('顺延：')&&fb.done>=100)fbMsgs.push({k:'praise',m:'旧账清了一笔。照这个节奏，本周欠账可归零。继续。'});
  // 本地文案先入队（界面立即更新）；已配置模型时再就地替换同一条消息
  const nodes=fbMsgs.map(m=>push(m.k,m.m));
  const revNode=rev?push('info',rev.m):null;
  llmFeedback(s,fb,kb,old,fbMsgs,nodes,rev,revNode);
}
/* 掌握度回写 Obsidian：经主进程写台账（10-索引层/记录/掌握度台账.md），异步执行，失败不影响本地反馈提交 */
function obsRecord(s,kb,old,now,fb){
  if(!window.spua)return;
  window.spua.obsidian.record({kb:{title:kb.title,type:kb.type||'',source:kb.source||''},task:{title:s.title},
      fb:{done:fb.done,actual:fb.actual,level:LVL[fb.level-1]},mastery:{old,now},q:fb.q||''})
    .then(j=>{
      if(j&&j.ok)toast('反馈已提交，掌握度已回写 Obsidian 台账（'+j.file+'）','ok');
      else toast('反馈已提交（掌握度已更新），但知识库写入失败：'+((j&&j.error)||'未知错误'),'warn');
      syncObsFoot();
    })
    .catch(()=>{toast('反馈已提交（掌握度已更新），但知识库写入失败：主进程异常','warn');syncObsFoot();});
}
/* 用模型改写本次反馈产生的督学语气：改写对应消息；未配置/失败时保留本地文案并标注 */
async function llmFeedback(s,fb,kb,old,fbMsgs,nodes,rev,revNode){
  if(!modelConfigured())return;
  const idxs=[...nodes,revNode].filter(Boolean).map(n=>+n.dataset.i);
  const ctx={title:s.title,mastery:`${old}% → ${kb.mastery}%`,done:fb.done,actual:fb.actual,level:LVL[fb.level-1],q:fb.q};
  const items=fbMsgs.map(m=>m.m);
  if(rev)items.push(rev.m);
  const out=await askModel(FEEDBACK_SYS,`学习反馈：${JSON.stringify(ctx)}\n请逐条改写以下 ${items.length} 条本地文案（仅输出 JSON 字符串数组，顺序一致）：\n`+items.map((t,i)=>`${i+1}. ${t}`).join('\n'),400);
  const arr=(()=>{try{const j=JSON.parse(out);return Array.isArray(j)?j:null;}catch(_){const a=out&&out.indexOf('['),b=out&&out.lastIndexOf(']');if(a>=0&&b>a){try{const j=JSON.parse(out.slice(a,b+1));return Array.isArray(j)?j:null;}catch(_){}}return null;}})();
  const cur=i=>qs('#feed .msg[data-i="'+i+'"]');
  // 失败：把对应消息标回本地（重绘后自然显示标注）
  if(!arr){idxs.forEach(i=>{const n=cur(i);if(n)replaceMsgText(n,feed[i].m,false);});return;}
  // 成功：模型可能在等待期间被再次渲染，统一按 data-i 当前节点替换，并同步 feed
  idxs.forEach((i,k)=>{const n=cur(i);if(typeof arr[k]==='string'&&arr[k].trim()){feed[i].m=arr[k].trim();feed[i].model=true;}
    if(n)replaceMsgText(n,feed[i].m,feed[i].model?true:false);});
}
/* .msg 结构：<div class="msg"><div class="msg-t">..</div>正文</div>；替换时保留时间行，并按 data-i 同步回 feed 数据模型 */
function replaceMsgText(n,text,model){
  const t=n.querySelector('.msg-t');if(!t)return;
  [...n.childNodes].forEach(c=>{if(c!==t)n.removeChild(c);});
  n.appendChild(document.createTextNode(text));
  if(typeof model==='boolean')n.dataset.model=model?'1':'0';
  const i=+n.dataset.i;
  if(Number.isInteger(i)&&feed[i]){feed[i].m=text;if(typeof model==='boolean')feed[i].model=model;}
  persistSoon();
}
/* 单条消息模型改写（催我 / 推进到明天 / 上线）：按 data-i 定位当前节点，成功替换文本，失败保留本地并标注 */
async function llmRewrite(node,user,sys){
  if(!node||!modelConfigured())return;
  const i=+node.dataset.i;if(!Number.isInteger(i)||!feed[i])return;
  const r=await askModel(sys||COACH_SYS,user,180);
  if(r){feed[i].m=r;feed[i].model=true;}
  else feed[i].model=false;
  const n=qs('#feed .msg[data-i="'+i+'"]');
  if(n)replaceMsgText(n,feed[i].m,feed[i].model);
}
function urgePrompt(){
  const d=state.simDate,b=budget(d),pl=usedMin(d);
  const done=sessions.filter(s=>s.date===d&&s.status==='done').reduce((a,s)=>a+s.dur,0);
  const pend=sessions.filter(s=>s.date===d&&s.status!=='done'&&s.status!=='overdue');
  const w=[...KB].sort((a,b2)=>a.mastery-b2.mastery)[0];
  const today=pend.map(s=>`${HHmm(s.start)} ${s.title}${s.status==='carried'?'（欠账顺延）':''}`).join('；')||'暂无未开始任务';
  return `现在催用户学习。今日日期 ${d}，额度 ${b}′，已排 ${pl}′，已完成 ${done}′，欠账 ${debt()}′，连续学习 ${state.streak} 天。今日未完成：${today}。最薄弱知识：「${w.title}」掌握度 ${w.mastery}%。请说一句严格督促的话，点出差距并指定下一步动作。`;
}

/* ---- 弹窗 / 提示 / 接入配置 ---- */
let modalOpener=null;
function openModal(h){
  const m=qs('#modal');
  modalOpener=document.activeElement;
  m.innerHTML='<button class="md-close" type="button" aria-label="关闭" title="关闭">×</button>'+h;
  m.setAttribute('aria-labelledby','md-title');
  m.querySelector('.md-close').onclick=closeModal;
  qs('#modal-root').classList.add('show');
}
function closeModal(){
  qs('#modal-root').classList.remove('show');
  const o=modalOpener;modalOpener=null;
  if(o&&o.focus){try{o.focus({preventScroll:true});}catch(_){}}
}
function toast(t,ty){const el=document.createElement('div');el.className='toast '+(ty||'');el.textContent=t;
  qs('#toast-root').appendChild(el);setTimeout(()=>el.remove(),ty==='warn'?3200:2400);}
/* ---- 设置入口：知识库仓库、模型配置均在独立设置窗口中完成（window.spua.settings.open） ---- */
function openConnect(){openSettings('vault');}
function openModelCfg(){openSettings('model');}

/* ---- 任务块：拖拽换时间/日期 · 拖底边改时长（约束校验） ---- */
let drag=null,colRects=null;
const hint=qs('#drag-hint');
function showHint(e,text,ok){hint.style.display='block';hint.textContent=text;hint.className=ok?'ok':'bad';
  hint.style.left=Math.min(e.clientX+14,innerWidth-300)+'px';hint.style.top=Math.min(e.clientY+16,innerHeight-46)+'px';}
qs('.grid-scroll').addEventListener('pointerdown',e=>{
  const blk=e.target.closest('.blk');if(!blk)return;
  const s=sessions.find(x=>x.id===blk.dataset.id);if(!s)return;
  const locked=(s.date<state.simDate)||s.status==='done';
  if(locked&&e.target.classList.contains('blk-rz'))return;
  const gb=qs('#grid-body').getBoundingClientRect();
  drag={s,el:blk,mode:e.target.classList.contains('blk-rz')?'resize':'move',
    startX:e.clientX,startY:e.clientY,moved:false,locked,ok:true,reason:'',
    origStart:s.start,origDur:s.dur,newStart:s.start,newDur:s.dur,newDate:s.date,
    grabOff:(DAY_START+(e.clientY-gb.top)/HOUR_H*60)-s.start};
  colRects=qsa('.day-col').map(el=>({el,date:el.dataset.date,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}));
  if(!locked){blk.classList.add('dragging');document.body.classList.add('dragging');}
  else showHint(e,'已封存，只读（点开查看）',false);
  e.preventDefault();
});
window.addEventListener('pointermove',e=>{
  if(!drag)return;
  if(!drag.moved&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)>6)drag.moved=true;
  if(!drag.moved||drag.locked)return;
  e.preventDefault();
  if(drag.mode==='resize'){
    let want=Math.max(15,drag.origDur+Math.round((e.clientY-drag.startY)/HOUR_H*60/SNAP)*SNAP);
    const others=sessions.filter(x=>x.date===drag.s.date&&x.id!==drag.s.id&&x.status!=='overdue');
    const nextStart=Math.min(DAY_END,...others.filter(x=>x.start>=drag.s.start).map(x=>x.start));
    const maxDur=Math.max(15,Math.min(nextStart,DAY_END)-drag.s.start);
    const byBudget=Math.max(15,budget(drag.s.date)-usedMin(drag.s.date,drag.s.id));
    drag.newDur=Math.max(15,Math.min(want,maxDur,byBudget));
    drag.el.style.height=(drag.newDur/HOUR_H*60-2)+'px';
    const v2=validate(drag.s.date,drag.s.start,drag.newDur,drag.s.id);
    showHint(e,`${HHmm(drag.s.start)}–${HHmm(drag.s.start+drag.newDur)} · ${drag.newDur}′ ${v2.ok?'✓ 可放置':'✕ '+v2.reason}`,v2.ok);
    drag.el.classList.toggle('bad',!v2.ok);
  }else{
    const gb=qs('#grid-body').getBoundingClientRect();
    let start=snap(DAY_START+(e.clientY-gb.top)/HOUR_H*60-drag.grabOff);
    start=Math.max(DAY_START,Math.min(start,DAY_END-drag.origDur));
    const col=colRects.find(c=>e.clientX>=c.left&&e.clientX<c.right)||colRects[0];
    const v=validate(col.date,start,drag.origDur,drag.s.id);
    drag.newDate=col.date;drag.newStart=start;drag.ok=v.ok;drag.reason=v.reason;
    if(drag.el.parentNode!==col.el)col.el.appendChild(drag.el);
    drag.el.style.top=((start-DAY_START)/60*HOUR_H)+'px';
    drag.el.classList.toggle('bad',!v.ok);
    showHint(e,`${col.date.slice(5)} ${HHmm(start)}–${HHmm(start+drag.origDur)} ${v.ok?'✓ 可放置':'✕ '+v.reason}`,v.ok);
  }
});
window.addEventListener('pointerup',()=>{
  if(!drag)return;
  const d=drag;hint.style.display='none';document.body.classList.remove('dragging');
  if(!d.moved){d.el.classList.remove('dragging');drag=null;openDetail(d.s.id);return;}
  if(d.mode==='resize'){
    const v=validate(d.s.date,d.s.start,d.newDur,d.s.id);
    if(!v.ok){renderCal();toast(v.reason,'warn');}
    else if(d.newDur!==d.origDur){d.s.dur=d.newDur;renderAll();
      push('info',`已调整：「${d.s.title}」时长改为 ${d.newDur}′（${HHmm(d.s.start)}–${HHmm(d.s.start+d.newDur)}），校验通过。`);toast('时长已调整','ok');}
    else renderCal();
  }else{
    if(!d.ok){renderCal();toast(d.reason,'warn');
      if(d.reason.includes('额度'))push('urge','额度就那么大，挪个位置不会变多。先把当天的做完。');}
    else if(d.newDate!==d.s.date||d.newStart!==d.s.start){
      d.s.date=d.newDate;d.s.start=d.newStart;renderAll();
      push('info',`排程已更新：「${d.s.title}」→ ${d.s.date.slice(5)} ${HHmm(d.s.start)}，无重叠、额度内。`);toast('已调整','ok');}
    else renderCal();
  }
  drag=null;
});

/* ---- 主窗口：拖动 · 八向缩放 · 最大化/还原 · 最小化 · 最小尺寸 ---- */
const app=qs('#app');
const MINW=560, MINH=460, GAP=8;
const win={max:false,min:false,prev:null};
function setRect(l,t,w,h){
  const W=innerWidth,H=innerHeight;
  const mw=Math.max(200,W-2*GAP), mh=Math.max(160,H-2*GAP);
  w=Math.max(Math.min(MINW,mw),Math.min(w,mw));
  h=Math.max(Math.min(MINH,mh),Math.min(h,mh));
  l=Math.max(GAP,Math.min(l,W-w-GAP));
  t=Math.max(GAP,Math.min(t,H-h-GAP));
  Object.assign(app.style,{left:l+'px',top:t+'px',width:w+'px',height:h+'px'});
}
function setMaxIcon(){
  qs('#ico-max').innerHTML=win.max
    ?'<rect x="2" y="3.5" width="6.5" height="6.5" rx="1"/><path d="M4 3.5V2.5a1 1 0 0 1 1-1h4.5a1 1 0 0 1 1 1V7a1 1 0 0 1-1 1H9.5"/>'
    :'<rect x="2" y="2" width="8" height="8" rx="1"/>';
  qs('#wc-max').title=win.max?'还原':'最大化';
  qs('#wc-max').setAttribute('aria-label',win.max?'还原':'最大化');
}
function toggleMax(){
  if(win.max){ win.max=false; app.classList.remove('max'); setRect(win.prev.l,win.prev.t,win.prev.w,win.prev.h); }
  else {
    const r=app.getBoundingClientRect(); win.prev={l:r.left,t:r.top,w:r.width,h:r.height};
    win.max=true; app.classList.add('max');
    Object.assign(app.style,{left:'0px',top:'0px',width:innerWidth+'px',height:innerHeight+'px'});
  }
  setMaxIcon();
}
function toggleMin(){
  win.min=!win.min; app.classList.toggle('min',win.min);
  const tip=win.min?'还原窗口':'最小化（收起为标题栏）';
  qs('#wc-min').title=tip; qs('#wc-min').setAttribute('aria-label',tip);
}
qs('#wc-min').onclick=e=>{e.stopPropagation();toggleMin();};
qs('#wc-max').onclick=e=>{e.stopPropagation();toggleMax();};
// 标题栏拖动（最大化时不可拖，双击切换最大化/还原）
const bar=qs('#app-bar');
bar.addEventListener('pointerdown',e=>{
  if(isMobile()||e.target.closest('button')||win.max)return;
  const r=app.getBoundingClientRect(),ox=e.clientX-r.left,oy=e.clientY-r.top;
  document.body.classList.add('dragging');
  const mv=ev=>{
    app.style.left=Math.max(GAP,Math.min(ev.clientX-ox,innerWidth-r.width-GAP))+'px';
    app.style.top=Math.max(GAP,Math.min(ev.clientY-oy,innerHeight-r.height-GAP))+'px';};
  const up=()=>{removeEventListener('pointermove',mv);removeEventListener('pointerup',up);document.body.classList.remove('dragging');};
  addEventListener('pointermove',mv);addEventListener('pointerup',up);
  e.preventDefault();
});
bar.addEventListener('dblclick',e=>{if(isMobile()||e.target.closest('button'))return;toggleMax();});
// 四边 + 四角缩放
qsa('.rz').forEach(h=>h.addEventListener('pointerdown',e=>{
  if(isMobile()||win.max||win.min)return;
  e.preventDefault();e.stopPropagation();
  const dir=h.dataset.dn,r=app.getBoundingClientRect(),sx=e.clientX,sy=e.clientY;
  const cur=getComputedStyle(h).cursor;
  document.body.classList.add('dragging');document.body.style.cursor=cur;
  const mv=ev=>{
    const dx=ev.clientX-sx,dy=ev.clientY-sy,W=innerWidth,H=innerHeight;
    let l=r.left,t=r.top,w=r.width,hh=r.height;
    if(dir.includes('e')){w=Math.min(W-GAP-l,Math.max(Math.min(MINW,W-GAP-l),r.width+dx));}
    if(dir.includes('s')){hh=Math.min(H-GAP-t,Math.max(Math.min(MINH,H-GAP-t),r.height+dy));}
    if(dir.includes('w')){l=Math.max(GAP,Math.min(r.left+dx,r.right-Math.min(MINW,r.right-GAP)));w=r.right-l;}
    if(dir.includes('n')){t=Math.max(GAP,Math.min(r.top+dy,r.bottom-Math.min(MINH,r.bottom-GAP)));hh=r.bottom-t;}
    setRect(l,t,w,hh);
  };
  const up=()=>{removeEventListener('pointermove',mv);removeEventListener('pointerup',up);
    document.body.classList.remove('dragging');document.body.style.cursor='';};
  addEventListener('pointermove',mv);addEventListener('pointerup',up);
}));
addEventListener('resize',()=>{
  if(isMobile())return;
  if(win.max){app.style.left='0px';app.style.top='0px';app.style.width=innerWidth+'px';
    if(!win.min)app.style.height=innerHeight+'px';return;}
  const r=app.getBoundingClientRect();
  if(win.min){app.style.left=Math.max(GAP,Math.min(r.left,innerWidth-r.width-GAP))+'px';
    app.style.top=Math.max(GAP,Math.min(r.top,innerHeight-r.height-GAP))+'px';return;}
  setRect(r.left,r.top,r.width,r.height);
});

/* ---- 悬浮入口：拖动保持位置 · 点击弹出/收起内容 · 拖拽与点击互不冲突 ---- */
const fab=qs('#fab'),fabPanel=qs('#fab-panel'),fabZoom=qs('#fab-zoom');
let fabOpen=false,fabSize='md';
const FAB_SIZES=['sm','md','lg','xl'];
function setFabPos(x,y){
  const W=innerWidth,H=innerHeight,G=8,fw=fab.offsetWidth||56,fh=fab.offsetHeight||56;
  x=Math.max(G,Math.min(x,W-fw-G));y=Math.max(G,Math.min(y,H-fh-G));
  fab.style.left=x+'px';fab.style.top=y+'px';
  placeZoom();
  if(fabOpen)placePanel();
}
/* 缩放按钮：贴球上方居中，空间不足时放下方；始终在视口内 */
function placeZoom(){
  if(!fabZoom.classList.contains('show'))return;
  const r=fab.getBoundingClientRect(),W=innerWidth,H=innerHeight,G=6,zw=fabZoom.offsetWidth,zh=fabZoom.offsetHeight;
  let x=r.left+(r.width-zw)/2;
  x=Math.max(G,Math.min(x,W-zw-G));
  let y=r.top-G-zh;            // 默认在球的正上方
  if(y<G)y=Math.min(r.bottom+G,H-zh-G); // 顶部放不下（球在最顶）时翻到球下方
  fabZoom.style.left=x+'px';fabZoom.style.top=y+'px';
}
function showZoom(on){
  fabZoom.classList.toggle('show',on);
  if(on)placeZoom();
}
function setFabSize(size){
  const maxIdx=isMobile()?FAB_SIZES.length-2:FAB_SIZES.length-1; // 手机最大 lg（68px），桌面到 xl（84px）
  let i=FAB_SIZES.indexOf(size);if(i<0)i=1;
  i=Math.max(0,Math.min(maxIdx,i));
  const prev=size||fabSize;fabSize=FAB_SIZES[i];
  fab.dataset.size=fabSize;
  qs('#fab-zout').disabled=i===0;
  qs('#fab-zin').disabled=i===maxIdx;
  const fsPx=fab.offsetWidth,pct=Math.round(fsPx/84*100);
  qs('#fab-zpct').textContent=pct+'%';
  fab.title=`今日督学 ${qs('#fab-val').textContent} · 点击打开 · 拖动移动 · 悬停缩放`;
  // 拖到任意位置后缩放：以球心为基准放大/缩小，贴边时自动钳制，不会因放大冲出视口
  const r=fab.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,nw=fab.offsetWidth,nh=fab.offsetHeight;
  setFabPos(cx-nw/2,cy-nh/2);
  if(prev===fabSize)return; // 初始化/被动收紧不弹提示
  if(prev!==fabSize)toast(fabSize==='sm'?'悬浮球已缩到最小':fabSize==='xl'?'悬浮球已放到最大':`悬浮球大小：${nw}px`,'ok');
}
function placePanel(){
  if(isMobile()){
    fabPanel.style.left='12px';fabPanel.style.right='12px';fabPanel.style.width='auto';
    fabPanel.style.top='auto';fabPanel.style.bottom='calc(86px + env(safe-area-inset-bottom))';return;}
  fabPanel.style.right='';fabPanel.style.bottom='';fabPanel.style.width='';
  const r=fab.getBoundingClientRect(),W=innerWidth,H=innerHeight,G=10,pw=fabPanel.offsetWidth,ph=fabPanel.offsetHeight;
  const rightOK=r.right+G+pw<=W,leftOK=r.left-G-pw>=0;
  let x=rightOK?r.right+G:(leftOK?r.left-G-pw:W-pw-G);
  const belowOK=r.bottom+G+ph<=H,aboveOK=r.top-G-ph>=0;
  let y=belowOK?r.bottom+G:(aboveOK?r.top-G-ph:H-ph-G);
  x=Math.max(G,Math.min(x,W-pw-G));y=Math.max(G,Math.min(y,H-ph-G));
  fabPanel.style.left=x+'px';fabPanel.style.top=y+'px';
}
function toggleFab(force){
  fabOpen=typeof force==='boolean'?force:!fabOpen;
  if(fabOpen){fabPanel.classList.add('show');renderFab();placePanel();}
  else{
    fabPanel.classList.remove('show');
    if(fabPanel.contains(document.activeElement))fab.focus({preventScroll:true});
  }
  fab.classList.toggle('active',fabOpen);
  fab.setAttribute('aria-expanded',fabOpen?'true':'false');
}
function renderFab(){
  const d=state.simDate,b=budget(d),pl=usedMin(d);
  const done=sessions.filter(s=>s.date===d&&s.status==='done').reduce((a,s)=>a+s.dur,0);
  const pct=b?Math.min(100,Math.round(done/b*100)):0;
  qs('#fab-val').textContent=pct+'%';
  qs('#fab-arc').style.strokeDashoffset=(150.8*(1-pct/100)).toFixed(1);
  qs('#fab-dot').classList.toggle('on',debt()>0);
  if(!fabOpen)return;
  const list=sessions.filter(s=>s.date===d&&s.status!=='overdue').sort((x,y)=>x.start-y.start);
  fabPanel.innerHTML=`<div class="fp-head"><b>今日督学</b>
      <span class="fp-sub">${d.slice(5)} ${WD[pd(d).getDay()]} · 额度 ${b}′</span>
      <button class="fp-x" id="fp-close" title="收起" aria-label="收起">×</button></div>
    <div class="fp-body">
      <div class="fp-stats">已完成 <b>${done}′</b> · 计划 <b>${pl}′</b> · 欠账 <span class="w">${debt()}′</span> · 连续 <b>${state.streak}</b> 天</div>
      <div class="fp-sec">今日清单 · 点开提交反馈</div>
      <div class="fp-list">${list.length?list.map(s=>`<div class="fp-item" data-id="${s.id}" role="button" tabindex="0">
        <span class="tag ${s.status}">${tagTxt(s)}</span><span class="t">${HHmm(s.start)}</span><span class="n">${esc(s.title)}</span></div>`).join('')
        :'<div class="fp-empty" role="status"><b>今日暂无安排</b><span>点下方「生成今日清单」</span></div>'}</div>
      <div class="fp-ops"><button class="btn primary" id="fp-urge">催我一下</button><button class="btn" id="fp-gen">生成今日清单</button></div>
    </div>`;
  qs('#fp-close').onclick=e=>{e.stopPropagation();toggleFab(false);};
  qs('#fp-urge').onclick=urgeNow;
  qs('#fp-gen').onclick=()=>runGen(qs('#fp-gen'),false);
  qsa('.fp-item').forEach(el=>{el.onclick=()=>{toggleFab(false);openDetail(el.dataset.id);};
    el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleFab(false);openDetail(el.dataset.id);}};});
}
fab.addEventListener('pointerdown',e=>{
  if(e.button)return;
  e.preventDefault();
  const r=fab.getBoundingClientRect(),sx=e.clientX,sy=e.clientY,ox=e.clientX-r.left,oy=e.clientY-r.top;
  let moved=false;
  const mv=ev=>{
    if(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)>5){moved=true;if(fabOpen)toggleFab(false);fab.classList.add('dragging');}
    if(moved)setFabPos(ev.clientX-ox,ev.clientY-oy);
  };
  const up=()=>{removeEventListener('pointermove',mv);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
    fab.classList.remove('dragging');if(!moved)toggleFab();};
  addEventListener('pointermove',mv);addEventListener('pointerup',up);addEventListener('pointercancel',up);
});
fab.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleFab();}});
// 缩放按钮：悬停/聚焦球、或右键时出现；移出后淡出（点击按钮本身不会触发收起）
let zoomTimer=0;
const armZoom=delay=>{clearTimeout(zoomTimer);zoomTimer=setTimeout(()=>showZoom(true),delay||0);};
const disarmZoom=delay=>{clearTimeout(zoomTimer);zoomTimer=setTimeout(()=>{
  if(fab.matches(':hover')||fabZoom.matches(':hover')||fabZoom.contains(document.activeElement))return;showZoom(false);},delay||180);};
fab.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')armZoom(60);});
fab.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')disarmZoom();});
fab.addEventListener('focus',()=>armZoom(0));
fab.addEventListener('blur',()=>{if(!fabZoom.matches(':hover'))disarmZoom(120);});
fab.addEventListener('contextmenu',e=>{e.preventDefault();showZoom(true);});
fabZoom.addEventListener('pointerenter',()=>{clearTimeout(zoomTimer);});
fabZoom.addEventListener('pointerleave',()=>disarmZoom());
fabZoom.addEventListener('focusout',()=>disarmZoom(120));
fabZoom.addEventListener('pointerdown',e=>e.stopPropagation()); // 不触发 document 捕获层的"点外部收起"
qs('#fab-zin').onclick=e=>{e.stopPropagation();setFabSize(FAB_SIZES[Math.min(FAB_SIZES.length-1,FAB_SIZES.indexOf(fabSize)+1)]);};
qs('#fab-zout').onclick=e=>{e.stopPropagation();setFabSize(FAB_SIZES[Math.max(0,FAB_SIZES.indexOf(fabSize)-1)]);};
document.addEventListener('pointerdown',e=>{if(fabOpen&&!e.target.closest('#fab')&&!e.target.closest('#fab-panel')&&!e.target.closest('#fab-zoom'))toggleFab(false);
  if(!e.target.closest('#fab')&&!e.target.closest('#fab-zoom'))showZoom(false);},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')showZoom(false);});
addEventListener('resize',()=>{
  if(isMobile()&&fabSize==='xl'){fabSize='';setFabSize('lg');}
  const r=fab.getBoundingClientRect();setFabPos(r.left,r.top);placeZoom();
  if(fabOpen)placePanel();
});

/* ---- 其余事件 ---- */
qs('#w-prev').onclick=()=>{viewOffset--;renderCal();};
qs('#w-next').onclick=()=>{viewOffset++;renderCal();};
qs('#w-today').onclick=()=>{viewOffset=0;renderCal();};
/* 生成今日清单：外包 480ms 异步「扫描」loading（genDaily 本体不改） */
let genBusy=false;
function lastGenReason(){ // 只读探测，与 genDaily 的三个早退分支一一对应
  const d=state.simDate,b=budget(d),free=b-usedMin(d);
  if(free<30)return `今日额度只剩 ${free}′，先做完手头的`;
  const cands=KB.filter(k=>k.mastery<85&&!sessions.some(s=>s.date===d&&s.kb===k.id&&s.status!=='overdue'));
  if(!cands.length)return '知识库暂无 <85% 的薄弱点可加排';
  return '今天找不到连续空档，先完成现有任务块';
}
function runGen(btn,auto){
  if(genBusy)return;
  genBusy=true;btn.disabled=true;btn.classList.add('loading');btn.setAttribute('aria-busy','true');
  const n0=sessions.length;
  const finish=()=>{genBusy=false;btn.disabled=false;btn.classList.remove('loading');btn.removeAttribute('aria-busy');};
  if(modelConfigured()){
    /* 接入模型：等模型返回五要素再收尾；失败则已回退模板 */
    (async()=>{
      try{const p=genDaily(auto);if(p)await p;}
      catch(e){modelLastError=e&&e.message||'调用失败';}
      finally{
        finish();
        const added=sessions.length-n0;
        const ok=added>0&&sessions.slice(n0).some(s=>s.src==='model');
        if(added>0)toast(`已生成 ${added} 节，共 ${usedMin(state.simDate)}′`,ok?'ok':'warn');
        else toast(lastGenReason(),'warn');
        if(added>0&&!ok)toast(`模型不可用（${modelLastError||'返回格式不符'}），已用本地模板生成`,'warn');
      }
    })();
    return;
  }
  setTimeout(()=>{
    try{genDaily(auto);}
    finally{
      finish();
      const added=sessions.length-n0;
      if(added>0)toast(`已生成 ${added} 节，共 ${usedMin(state.simDate)}′`,'ok');
      else toast(lastGenReason(),'warn');
    }
  },480);
}
qs('#act-gen').onclick=()=>runGen(qs('#act-gen'),false);
qs('#act-next').onclick=nextDay;
function urgeNow(){
  const u=URGE[Math.floor(Math.random()*URGE.length)];
  const m=typeof u==='function'?u():u;
  const node=push('urge',m);
  if(modelConfigured())llmRewrite(node,urgePrompt());
}
qs('#act-urge').onclick=urgeNow;
qs('#act-reset').onclick=()=>{seed();renderAll();toast('已重置为示例数据','ok');};
qsa('.budget').forEach(b=>b.onclick=()=>{
  const v=+b.dataset.b;
  const dates=[...new Set(sessions.map(s=>s.date))].filter(d=>!isWe(d));
  if(dates.some(d=>usedMin(d)>v)){
    const maxUsed=Math.max(...dates.map(usedMin));
    toast(`已有日程超出 ${v}′，无法调低（当前最满一天 ${maxUsed}′）`,'warn');return;}
  state.weekdayBudget=v;renderAll();
  push('info',`工作日额度调整为 ${v}′（1–2h 内）。额度定多低，成长就多慢。`);
});
qs('#kb-connect').onclick=openConnect;
qs('#model-open').onclick=openModelCfg;
qs('#modal-root').addEventListener('click',e=>{if(e.target.id==='modal-root')closeModal();});
/* 弹窗内 Tab 循环（K4）：焦点不跑到背景 */
qs('#modal-root').addEventListener('keydown',e=>{
  if(e.key!=='Tab')return;
  const f=[...qs('#modal').querySelectorAll('button,input,select,textarea,[href],[tabindex]:not([tabindex="-1"])')]
    .filter(el=>!el.disabled&&el.getClientRects().length);
  if(!f.length)return;
  const first=f[0],last=f[f.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeModal();if(fabOpen)toggleFab(false);}});

/* ---- 初始布局 & 启动 ---- */
function place(){
  setFabSize(isMobile()?'lg':'md');   // 初始尺寸 + 默认停右下（手机 68px，桌面 56px）
  const W=innerWidth,H=innerHeight,G=8;
  if(isMobile()){setMaxIcon();setFabPos(W-fab.offsetWidth-G-6,H-fab.offsetHeight-G-6);return;}   // 手机全屏由 CSS 接管，不写 inline 尺寸
  const w=Math.min(1240,W-2*GAP), h=Math.min(840,H-2*GAP);
  setRect(Math.round((W-w)/2),Math.round((H-h)/2),w,h);
  setMaxIcon();
  const fr=fab.getBoundingClientRect();
  setFabPos(W-fr.width-20,H-fr.height-20);
}
/* 跨越 768 阈值：清掉窗口 max/min 状态，避免回到桌面时残留 .win.min 把内容藏起来 */
mqMobile.addEventListener('change',e=>{
  win.max=false;win.min=false;app.classList.remove('max','min');
  if(!e.matches){setMaxIcon();place();}
});
/* ---- 本地数据持久化（经 IPC 读写用户数据目录 data/state.json；原子写与备份由主进程完成） ---- */
let saveTimer=0;
function snapshot(){return {v:1,KB,sessions,feed,state,seq,viewOffset};}
function persistSoon(){
  if(!window.spua||!window.spua.store)return;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{window.spua.store.save(snapshot()).catch(()=>{});},200);
}
function hydrate(d){
  KB=d.KB;sessions=d.sessions;
  feed=Array.isArray(d.feed)?d.feed.slice(-60):[];
  state={simDate:'2026-12-28',weekdayBudget:120,streak:3,...(d.state||{})};
  seq=+d.seq||0;viewOffset=+d.viewOffset||0;
}
addEventListener('beforeunload',()=>{try{if(window.spua&&window.spua.store)window.spua.store.saveSync(snapshot());}catch(_){}});

/* ---- 启动：优先恢复本地数据（上次退出时的进度）；无数据时载入示例数据 ---- */
async function boot(){
  let saved=null,restored=false;
  try{const j=await window.spua.store.load();saved=j&&j.ok?j.data:null;}catch(_){}
  if(saved&&saved.v===1&&Array.isArray(saved.KB)&&Array.isArray(saved.sessions)&&saved.state){hydrate(saved);restored=true;}
  else{seed();}
  place();renderAll();syncModelFoot();
  await initModel();
  const bootText='督学官上线。规则：每天从知识库挑最弱的打；工作日 1–2h、周末 8h 额度既定；每块任务以「提交反馈」收尾，完不成的自动顺延记账。';
  if(modelConfigured()){
    push('urge',bootText,true);
    const bootNode=qs('#feed').lastElementChild;
    llmRewrite(bootNode,`督学官刚上线。请向用户说明规则（每天从知识库挑最弱的内容；工作日 1–2 小时、周末 8 小时的额度既定；每块任务以提交反馈收尾，未完成自动顺延记账）并督促立刻开始。`);
  }else{
    push('urge',bootText);
  }
  if(restored)persistSoon();
  syncObsFoot();
  /* 托盘 / 悬浮球面板发来的命令：在完成启动后统一执行 */
  booted=true;
  const q=cmdQueue;cmdQueue=[];
  q.forEach(execCommand);
}
/* ---- 外部命令（托盘「立即催我」、悬浮球面板「催我一下 / 生成今日清单 / 打开任务」） ---- */
let booted=false,cmdQueue=[];
function execCommand(cmd){
  if(!cmd||!cmd.type||!state)return;
  try{
    if(cmd.type==='urge')urgeNow();
    else if(cmd.type==='gen'){const b=qs('#act-gen');if(b)runGen(b,false);}
    else if(cmd.type==='open-task'&&cmd.id)openDetail(String(cmd.id));
  }catch(_){}
}
if(window.spua&&window.spua.onCommand){
  window.spua.onCommand(cmd=>{
    if(!booted){cmdQueue.push(cmd);return;}
    execCommand(cmd);
  });
}
/* 设置窗口里保存/清除模型配置、更改/清除仓库路径后，主窗口状态行即时同步 */
if(window.spua&&window.spua.config&&window.spua.config.onChanged){
  window.spua.config.onChanged(c=>{applyPubCfg(c);syncModelFoot();renderFeed();});
}
if(window.spua&&window.spua.obsidian&&window.spua.obsidian.onChanged){
  window.spua.obsidian.onChanged(()=>syncObsFoot());
}
boot();
