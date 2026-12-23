/**
 * 站点接口的参考实现（Cloudflare Workers + KV）：阅读 / 点赞 / 分享统计 + 访客评论
 *
 * 前台默认把统计数据保存在访客自己的浏览器里（shared.js 中 stats.provider = 'local'），
 * 评论则必须有服务端存储，默认关闭（comments.provider = ''）。
 * 把这个文件部署成一个 HTTP 服务后，可以：
 *   - 在 shared.js 中把 stats.provider 改成 'custom'，所有访客共享统计数据
 *   - 把 comments.provider 改成 'custom'，打开匿名评论
 *   两个功能共用同一个服务地址 stats.endpoint。
 *
 * 部署到 Cloudflare Workers：
 *   1. 新建一个 Worker，Settings → Variables：
 *        - 添加 KV Namespace Binding，变量名 STATS
 *        - 添加加密变量 ADMIN_KEY，自定义一串随机字符串，用于在后台删除评论
 *   2. 把本文件内容粘贴进 Worker 并部署
 *   3. 把 Worker 地址填到 shared.js 的 stats.endpoint
 *   注意：*.workers.dev 域名在中国大陆访问不稳定，如有自己的域名，建议给 Worker 绑定自定义域名。
 *
 * 接口约定（任意语言 / 平台实现同样约定即可）：
 *   GET    {endpoint}/stats?ids=a,b,c            -> { "a": {views, likes, shares}, ... }
 *   GET    {endpoint}/stats/{id}                 -> {views, likes, shares}
 *   POST   {endpoint}/stats/{id}  {field, delta} -> 累加后的 {views, likes, shares}
 *   PUT    {endpoint}/stats/{id}  {field, value} -> 设置后的 {views, likes, shares}
 *   GET    {endpoint}/comments?id=pageId         -> {comments: [{cid, name, text, time}]}
 *   GET    {endpoint}/comments?all=1   (X-Admin-Key) -> {comments: [{id, cid, name, text, time}]}
 *   POST   {endpoint}/comments {id, name, text, hp}  -> 新建的评论；hp 必须为空（蜜罐）
 *   DELETE {endpoint}/comments/{id}/{cid}  (X-Admin-Key) -> {ok: true}
 *   需要允许跨域：Access-Control-Allow-Origin: *，并响应 OPTIONS 预检
 *
 * 已知限制：KV 为最终一致存储，并发写入可能丢失个别计数或评论，个人博客流量下可以接受。
 */

const FIELDS = ['views', 'likes', 'shares'];
const PAGE_ID_RE = /^[\w-]{1,80}$/;

function normalize(obj) {
  const out = { views: 0, likes: 0, shares: 0 };
  if (!obj || typeof obj !== 'object') return out;
  for (const f of FIELDS) {
    const n = Number(obj[f]);
    out[f] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  return out;
}

function json(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key',
      'Access-Control-Max-Age': '86400'
    }, extraHeaders || {})
  });
}

function cid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return json(null, 204);
    const path = url.pathname;

    /* ---------- 统计 ---------- */
    const stat = path.match(/^\/stats(?:\/([^/]+))?$/);
    if (stat) return handleStats(request, env, stat[1], url);

    /* ---------- 评论 ---------- */
    if (path === '/comments') return handleCommentsRoot(request, env, url);
    const del = path.match(/^\/comments\/([^/]+)\/([^/]+)$/);
    if (del && request.method === 'DELETE') return handleCommentDelete(request, env, del[1], del[2]);

    return json({ error: 'not found' }, 404);
  }
};

async function handleStats(request, env, id, url) {
  if (!id) {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    const out = {};
    await Promise.all(ids.map(async (k) => {
      out[k] = normalize(await env.STATS.get('stat:' + k, 'json'));
    }));
    return json(out);
  }
  const key = 'stat:' + decodeURIComponent(id);
  const current = normalize(await env.STATS.get(key, 'json'));
  if (request.method === 'GET') return json(current);
  if (request.method === 'POST' || request.method === 'PUT') {
    const body = await request.json().catch(() => null);
    if (!body || !FIELDS.includes(body.field)) return json({ error: 'bad field' }, 400);
    if (request.method === 'POST') current[body.field] = Math.max(0, current[body.field] + (Number(body.delta) || 1));
    else current[body.field] = Math.max(0, Math.floor(Number(body.value) || 0));
    await env.STATS.put(key, JSON.stringify(current));
    return json(current);
  }
  return json({ error: 'method not allowed' }, 405);
}

function isAdmin(request, env) {
  return !!env.ADMIN_KEY && request.headers.get('X-Admin-Key') === env.ADMIN_KEY;
}

/* 简单限流：同一 IP 每分钟最多 5 条评论（KV 最终一致，仅作尽力而为的限制） */
async function overRateLimit(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const minute = Math.floor(Date.now() / 60000);
  const key = 'rl:' + ip + ':' + minute;
  const n = Number(await env.STATS.get(key)) || 0;
  if (n >= 5) return true;
  await env.STATS.put(key, String(n + 1), { expirationTtl: 180 });
  return false;
}

async function handleCommentsRoot(request, env, url) {
  /* 列出全部评论（后台管理用） */
  if (request.method === 'GET' && url.searchParams.get('all') === '1') {
    if (!isAdmin(request, env)) return json({ error: 'unauthorized' }, 401);
    const out = [];
    let cursor = null;
    do {
      const page = await env.STATS.list({ prefix: 'comments:', cursor });
      for (const k of page.keys) {
        const id = k.name.slice('comments:'.length);
        const items = await env.STATS.get(k.name, 'json');
        (items || []).forEach((c) => out.push({ id, cid: c.cid, name: c.name, text: c.text, time: c.time }));
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    out.sort((a, b) => b.time - a.time);
    return json({ comments: out });
  }
  /* 列出某一页的评论 */
  if (request.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    if (!PAGE_ID_RE.test(id)) return json({ comments: [] });
    const items = await env.STATS.get('comments:' + id, 'json');
    return json({ comments: (items || []).map(({ cid, name, text, time }) => ({ cid, name, text, time })) });
  }
  /* 发表评论 */
  if (request.method === 'POST') {
    const body = await request.json().catch(() => null);
    if (!body || !PAGE_ID_RE.test(String(body.id || ''))) return json({ error: 'bad id' }, 400);
    if (body.hp) return json({ ok: true });                       /* 蜜罐被填了：假装成功，不落库 */
    const text = String(body.text || '').trim().slice(0, 1000);
    if (!text) return json({ error: 'empty' }, 400);
    const name = String(body.name || '').trim().slice(0, 30) || '访客';
    if (await overRateLimit(request, env)) return json({ error: 'rate limited' }, 429);
    const key = 'comments:' + body.id;
    const items = (await env.STATS.get(key, 'json')) || [];
    const item = { cid: cid(), name, text, time: Date.now() };
    items.push(item);
    await env.STATS.put(key, JSON.stringify(items));
    return json(item);
  }
  return json({ error: 'method not allowed' }, 405);
}

async function handleCommentDelete(request, env, id, commentCid) {
  if (!isAdmin(request, env)) return json({ error: 'unauthorized' }, 401);
  const key = 'comments:' + decodeURIComponent(id);
  const items = (await env.STATS.get(key, 'json')) || [];
  const next = items.filter((c) => c.cid !== decodeURIComponent(commentCid));
  await env.STATS.put(key, JSON.stringify(next));
  return json({ ok: true });
}
