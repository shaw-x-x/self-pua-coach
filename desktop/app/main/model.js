// 模型调用：OpenAI 兼容 POST {baseURL}/chat/completions（由主进程发起，渲染进程不直接联网）
// 兼容推理模型：正文为空但存在 reasoning 字段时，放宽 token 额度重试一次
const logger = require('./logger');

const TIMEOUT = 30000;       // 对话超时
const EXEC_TIMEOUT = 15000;  // 测试连接超时

async function callModel(c, messages, maxTokens, timeout) {
  const url = String(c.baseURL || '').replace(/\/+$/, '') + '/chat/completions';
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.apiKey },
      body: JSON.stringify({ model: c.model, temperature: 0.7, max_tokens: maxTokens, messages }),
    });
    const text = await res.text();
    if (!res.ok) {
      logger.warn('model HTTP ' + res.status + ' · ' + String(text || '').slice(0, 160).replace(/\s+/g, ' '));
      return { ok: false, err: 'HTTP ' + res.status + (text ? ' · ' + text.slice(0, 160) : '') };
    }
    let j;
    try { j = JSON.parse(text); } catch (_) { return { ok: false, err: '模型服务返回的不是 JSON' }; }
    const msg = j && j.choices && j.choices[0] && j.choices[0].message;
    if (!msg) return { ok: false, err: '响应缺少 choices/message，可能不是 OpenAI 兼容接口' };
    const content = typeof msg.content === 'string' ? msg.content.trim() : '';
    const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content.trim()
      : (typeof msg.reasoning === 'string' ? msg.reasoning.trim() : '');
    if (!content && !reasoning) return { ok: false, err: '模型返回内容为空' };
    return { ok: true, content, reasoning };
  } catch (e) {
    const m = e && e.name === 'AbortError'
      ? '请求超时（' + Math.round(timeout / 1000) + 's）'
      : ((e && e.message) || '网络错误');
    logger.warn('model call failed: ' + m);
    return { ok: false, err: m };
  } finally { clearTimeout(tm); }
}

/* 测试连接：只用传入的临时配置（apiKey 为空时由 ipc 层回退为已保存的 Key） */
async function testConnection(c) {
  const r = await callModel(c, [{ role: 'system', content: 'reply ok' }, { role: 'user', content: 'ping' }], 64, EXEC_TIMEOUT);
  return r.ok ? { ok: true, text: r.content || 'ok' } : { ok: false, error: r.err };
}

/* 对话：推理模型可能把额度花在思考上导致正文为空 → 放宽额度重试一次 */
async function chat(c, { sys, user, maxTokens }) {
  const msgs = [{ role: 'system', content: sys }, { role: 'user', content: user }];
  let r = await callModel(c, msgs, maxTokens, TIMEOUT);
  if (r.ok && !r.content && r.reasoning) r = await callModel(c, msgs, Math.min(2000, maxTokens * 4), TIMEOUT);
  if (!r.ok) return { ok: false, error: r.err };
  if (!r.content) return { ok: false, error: '模型只返回了推理内容，未给出正文' };
  return { ok: true, content: r.content };
}

module.exports = { callModel, testConnection, chat };
