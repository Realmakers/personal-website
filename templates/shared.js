/* ============================================================
 * 站点公共配置 + 统计客户端
 * 前台（index.html）与后台（admin.html）共用这一份文件。
 * ============================================================ */
window.BLOG_CONFIG = {
  /* 文章以 Markdown 形式存放在这个 GitHub 仓库里，后台通过 GitHub API 直接读写 */
  owner: 'Realmakers',
  repo: 'personal-website',
  branch: 'main',
  /* 站长的 GitHub 用户名。登录时只有该账号的 Token 才能进入后台 */
  adminLogin: 'Realmakers',
  postsDir: 'content/posts',
  imagesDir: 'content/images',

  /* 文章统计数据（阅读 / 点赞 / 分享）存在哪里
   *   'local'  —— 只保存在当前浏览器，开箱即用，但不是全站访客的真实汇总
   *   'custom' —— 自托管统计接口，所有访客共享数据，接口约定见 extras/stats-worker.js */
  stats: {
    provider: 'local',
    endpoint: ''
  },

  /* 文章与作品页的评论区。GitHub Pages 不能存储访客提交的内容，所以需要一个外部存储：
   *   ''        —— 关闭评论区（默认，页面上不显示）
   *   'custom'  —— 自托管接口，支持匿名评论，接口约定见 extras/stats-worker.js（与统计共用一个服务）
   *   'giscus'  —— 基于 GitHub Discussions，无需部署，但评论者需要登录 GitHub；
   *                到 https://giscus.app 生成 repoId / categoryId 填到下面 */
  comments: {
    provider: '',
    endpoint: '',
    giscus: { repo: 'Realmakers/personal-website', repoId: '', categoryId: '' }
  }
};

/* ------------------------------------------------------------
 * 统计客户端
 *   BlogStats.getMany([id, ...])        -> Promise<{ id: {views, likes, shares} }>
 *   BlogStats.incr(id, 'views', 1)      -> Promise<{views, likes, shares} | null>
 *   BlogStats.set(id, 'likes', 100)     -> Promise<{views, likes, shares} | null>
 *   BlogStats.markViewed(id)            -> boolean  本次会话是否首次打开（用于去重计数）
 *   BlogStats.hasLiked(id) / setLiked() -> 点赞状态，按浏览器记忆
 * ------------------------------------------------------------ */
window.BlogStats = (function () {
  'use strict';

  var FIELDS = ['views', 'likes', 'shares'];
  var STORE_KEY = 'blog:stats:v1';
  var cfg = (window.BLOG_CONFIG && window.BLOG_CONFIG.stats) || {};

  function blank() {
    return { views: 0, likes: 0, shares: 0 };
  }

  function normalize(obj) {
    var out = blank();
    if (!obj || typeof obj !== 'object') return out;
    FIELDS.forEach(function (f) {
      var n = Number(obj[f]);
      out[f] = isFinite(n) && n > 0 ? Math.floor(n) : 0;
    });
    return out;
  }

  /* 本地实现：localStorage，键为文章 id */
  var local = {
    name: 'local',
    _load: function () {
      try {
        return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {};
      } catch (e) {
        return {};
      }
    },
    _save: function (data) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(data));
      } catch (e) {
        /* 存储空间不足时静默忽略，不影响页面 */
      }
    },
    getMany: function (ids) {
      var data = this._load();
      var out = {};
      ids.forEach(function (id) {
        out[id] = normalize(data[id]);
      });
      return Promise.resolve(out);
    },
    incr: function (id, field, delta) {
      var data = this._load();
      var row = normalize(data[id]);
      row[field] = Math.max(0, row[field] + (delta || 1));
      data[id] = row;
      this._save(data);
      return Promise.resolve(row);
    },
    set: function (id, field, value) {
      var data = this._load();
      var row = normalize(data[id]);
      row[field] = Math.max(0, Math.floor(Number(value) || 0));
      data[id] = row;
      this._save(data);
      return Promise.resolve(row);
    }
  };

  /* 远程实现：任意实现了 stats-worker 接口约定的服务 */
  var custom = {
    name: 'custom',
    _json: function (url, init) {
      var options = {
        method: (init && init.method) || 'GET',
        headers: { 'Content-Type': 'application/json' }
      };
      if (init && init.body) options.body = init.body;
      return fetch(url, options).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      });
    },
    getMany: function (ids) {
      if (!ids.length) return Promise.resolve({});
      return this._json(cfg.endpoint + '/stats?ids=' + encodeURIComponent(ids.join(',')))
        .then(function (map) {
          var out = {};
          ids.forEach(function (id) {
            out[id] = normalize(map && map[id]);
          });
          return out;
        })
        .catch(function () {
          var out = {};
          ids.forEach(function (id) {
            out[id] = blank();
          });
          return out;
        });
    },
    incr: function (id, field, delta) {
      return this._json(cfg.endpoint + '/stats/' + encodeURIComponent(id), {
        method: 'POST',
        body: JSON.stringify({ field: field, delta: delta || 1 })
      }).then(normalize).catch(function () {
        return null;
      });
    },
    set: function (id, field, value) {
      return this._json(cfg.endpoint + '/stats/' + encodeURIComponent(id), {
        method: 'PUT',
        body: JSON.stringify({ field: field, value: value })
      }).then(normalize).catch(function () {
        return null;
      });
    }
  };

  var impl = cfg.provider === 'custom' && cfg.endpoint ? custom : local;

  return {
    provider: impl.name,
    isLocal: impl === local,
    getMany: function (ids) {
      return impl.getMany(ids);
    },
    incr: function (id, field, delta) {
      if (FIELDS.indexOf(field) === -1) return Promise.resolve(null);
      return impl.incr(id, field, delta);
    },
    set: function (id, field, value) {
      if (FIELDS.indexOf(field) === -1) return Promise.resolve(null);
      return impl.set(id, field, value);
    },

    /* 本次会话首次打开该文章返回 true，之后为 false，避免刷新重复计数 */
    markViewed: function (id) {
      var key = 'blog:viewed:' + id;
      try {
        if (sessionStorage.getItem(key)) return false;
        sessionStorage.setItem(key, '1');
        return true;
      } catch (e) {
        return true;
      }
    },
    hasLiked: function (id) {
      try {
        return localStorage.getItem('blog:liked:' + id) === '1';
      } catch (e) {
        return false;
      }
    },
    setLiked: function (id, on) {
      try {
        if (on) localStorage.setItem('blog:liked:' + id, '1');
        else localStorage.removeItem('blog:liked:' + id);
      } catch (e) {
        /* ignore */
      }
    }
  };
})();

/* ------------------------------------------------------------
 * 登录凭证存取（Token 只保存在浏览器里，不会进入仓库）
 * ------------------------------------------------------------ */
window.BlogAuth = {
  KEY: 'blog:gh:token',
  get: function () {
    try {
      return localStorage.getItem(this.KEY) || sessionStorage.getItem(this.KEY) || '';
    } catch (e) {
      return '';
    }
  },
  set: function (token, remember) {
    try {
      this.clear();
      if (remember) localStorage.setItem(this.KEY, token);
      else sessionStorage.setItem(this.KEY, token);
    } catch (e) {
      /* ignore */
    }
  },
  clear: function () {
    try {
      localStorage.removeItem(this.KEY);
      sessionStorage.removeItem(this.KEY);
    } catch (e) {
      /* ignore */
    }
  }
};

/* ------------------------------------------------------------
 * 评论客户端
 *   BlogComments.enabled          -> 是否显示评论区
 *   BlogComments.provider         -> 'custom' | 'giscus'
 *   BlogComments.list(id)         -> Promise<[{cid, name, text, time}]>
 *   BlogComments.add(id, {name, text, hp}) -> Promise<评论对象 | null>（hp 为蜜罐字段，必须为空）
 *   BlogComments.remove(id, cid)  -> Promise<boolean>，需要 BlogComments.adminKey
 *   BlogComments.listAll()        -> Promise<[{id, cid, name, text, time}]>，需要 adminKey
 * ------------------------------------------------------------ */
window.BlogComments = (function () {
  'use strict';
  var cfg = (window.BLOG_CONFIG && window.BLOG_CONFIG.comments) || {};
  /* 以下三个值在读取时才计算，方便在运行时调整配置 */
  function provider() { return cfg.provider || ''; }
  function endpoint() { return cfg.endpoint || ((window.BLOG_CONFIG.stats && window.BLOG_CONFIG.stats.endpoint) || ''); }
  var KEY = 'blog:admin:key';

  function adminKey() {
    try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }
  function json(url, init) {
    var options = { method: (init && init.method) || 'GET', headers: Object.assign({ 'Content-Type': 'application/json' }, (init && init.headers) || {}) };
    if (init && init.body) options.body = init.body;
    return fetch(url, options).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }
  function normalize(c) {
    return { cid: String(c.cid || ''), name: String(c.name || '访客'), text: String(c.text || ''), time: Number(c.time) || 0, id: c.id ? String(c.id) : undefined };
  }

  var custom = {
    list: function (id) {
      return json(endpoint() + '/comments?id=' + encodeURIComponent(id)).then(function (r) {
        return (r.comments || []).map(normalize);
      });
    },
    listAll: function () {
      return json(endpoint() + '/comments?all=1', { headers: { 'X-Admin-Key': adminKey() } }).then(function (r) {
        return (r.comments || []).map(normalize);
      });
    },
    add: function (id, data) {
      return json(endpoint() + '/comments', { method: 'POST', body: JSON.stringify({ id: id, name: data.name, text: data.text, hp: data.hp || '' }) }).then(normalize);
    },
    remove: function (id, cid) {
      return json(endpoint() + '/comments/' + encodeURIComponent(id) + '/' + encodeURIComponent(cid), { method: 'DELETE', headers: { 'X-Admin-Key': adminKey() } }).then(function () { return true; });
    }
  };

  var api = {
    giscus: cfg.giscus || {},
    adminKey: adminKey,
    setAdminKey: function (k) {
      try { if (k) localStorage.setItem(KEY, k); else localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    },
    list: function (id) { return custom.list(id); },
    listAll: function () { return custom.listAll(); },
    add: function (id, data) { return custom.add(id, data); },
    remove: function (id, cid) { return custom.remove(id, cid); }
  };
  Object.defineProperty(api, 'provider', { get: provider });
  Object.defineProperty(api, 'endpoint', { get: endpoint });
  Object.defineProperty(api, 'enabled', {
    get: function () {
      if (provider() === 'giscus') return !!(cfg.giscus && cfg.giscus.repoId && cfg.giscus.categoryId);
      return provider() === 'custom' && !!endpoint();
    }
  });
  return api;
})();
