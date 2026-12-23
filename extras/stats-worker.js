/**
 * 全站统计接口的参考实现（Cloudflare Workers + KV）
 *
 * 前台默认把阅读 / 点赞 / 分享保存在访客自己的浏览器里（shared.js 中 stats.provider = 'local'）。
 * 如果希望所有访客共享同一份数据，可以把这个文件部署成一个 HTTP 服务，
 * 再把 shared.js 里的 stats.provider 改成 'custom'、stats.endpoint 填成服务地址。
 *
 * 部署到 Cloudflare Workers 的步骤：
 *   1. 新建一个 Worker，在 Settings → Variables → KV Namespace Bindings 里绑定一个名为 STATS 的命名空间
 *   2. 把本文件内容粘贴进 Worker 并部署
 *   3. 把 Worker 的地址填到 shared.js 的 stats.endpoint
 *
 * 任意语言 / 平台只要实现下面的接口约定即可，不限于 Cloudflare：
 *   GET  {endpoint}/stats?ids=a,b,c      -> { "a": {views, likes, shares}, "b": {...} }
 *   GET  {endpoint}/stats/{id}           -> {views, likes, shares}
 *   POST {endpoint}/stats/{id}  {field, delta}  -> 累加后的 {views, likes, shares}
 *   PUT  {endpoint}/stats/{id}  {field, value}  -> 设置后的 {views, likes, shares}
 *   需要允许跨域：Access-Control-Allow-Origin: *，并响应 OPTIONS 预检
 *
 * 注意：KV 为最终一致存储，并发写入可能丢失个別计数，个人博客的流量规模下可以接受。
 */

const FIELDS = ['views', 'likes', 'shares'];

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
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    }, extraHeaders || {})
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return json(null, 204);

    const match = url.pathname.match(/^\/stats(?:\/([^/]+))?$/);
    if (!match) return json({ error: 'not found' }, 404);

    /* 批量读取 */
    if (!match[1]) {
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
      const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
      const out = {};
      await Promise.all(ids.map(async (id) => {
        out[id] = normalize(await env.STATS.get('stat:' + id, 'json'));
      }));
      return json(out);
    }

    const id = decodeURIComponent(match[1]);
    const key = 'stat:' + id;
    const current = normalize(await env.STATS.get(key, 'json'));

    if (request.method === 'GET') return json(current);

    if (request.method === 'POST' || request.method === 'PUT') {
      const body = await request.json().catch(() => null);
      if (!body || !FIELDS.includes(body.field)) return json({ error: 'bad field' }, 400);
      if (request.method === 'POST') {
        current[body.field] = Math.max(0, current[body.field] + (Number(body.delta) || 1));
      } else {
        current[body.field] = Math.max(0, Math.floor(Number(body.value) || 0));
      }
      await env.STATS.put(key, JSON.stringify(current));
      return json(current);
    }

    return json({ error: 'method not allowed' }, 405);
  }
};
