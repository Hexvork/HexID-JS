/* Hexvork Cloud · 浏览器使用 HexvorkCloud，Node.js 18+ 使用 require('./cloud-api.cjs')。 */
(() => {
  'use strict';

  const server = typeof module === 'object' && module?.exports &&
    typeof process === 'object' && process?.release?.name === 'node' &&
    typeof window === 'undefined' && typeof document === 'undefined';
  const production = 'https://api.hexvork.com';
  const local = 'http://localhost:23366';
  const websiteID = /^[0-9a-f]{48}$/;
  const fileID = /^(?:talk|pg-[0-9a-f]{32})-[0-9]{19}-[0-9a-f]{64}\.bin$/;

  class HexvorkCloudError extends Error {
    constructor(status, message) {
      super(message);
      this.name = 'HexvorkCloudError';
      this.status = status;
    }
  }

  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const text = v => typeof v === 'string';
  const flag = v => typeof v === 'boolean';
  const count = v => Number.isSafeInteger(v) && v >= 0;
  const optional = rule => v => v === undefined || rule(v);

  function input(ok, message) {
    if (!ok) throw new HexvorkCloudError(400, message);
  }
  function expect(ok) {
    if (!ok) throw new HexvorkCloudError(502, '服务响应格式异常');
  }
  function options(value = {}) {
    input(record(value), '请传入参数对象');
    return value;
  }
  function services(baseURL = production) {
    // Validate the entire value, not just the hostname. Never send credentials to a custom host.
    if (baseURL === production || baseURL === production + '/') return production + '/api/services';
    if (baseURL === local || baseURL === local + '/') return local + '/api/services';
    throw new HexvorkCloudError(400, '服务地址无效');
  }
  function pageKey(raw = globalThis.location?.pathname) {
    input(text(raw) && raw.startsWith('/') && !raw.startsWith('//') && !/[?#\\\x00-\x1f]|:\/\//.test(raw), '页面路径无效');
    const path = new URL(raw, production).pathname;
    input(!path.startsWith('//') && path.length <= 255, '页面路径无效或过长');
    return path;
  }
  function cursor(before = 0) {
    input(count(before), 'before 必须是非负安全整数');
    return before ? 'before=' + before : '';
  }
  function trimmed(value, max, field) {
    const result = text(value) && value.trim();
    input(result && !result.includes('\0'), field + '不能为空或含空字符');
    let left = max;
    for (const char of result) {
      if (--left < 0 || /[\ud800-\udfff]/u.test(char)) throw new HexvorkCloudError(400, field + '无效或过长');
    }
    return result;
  }
  function comment({ nick, content }) {
    return { nick: trimmed(nick, 40, '昵称'), content: trimmed(content, 1500, '正文') };
  }

  // A detail response contains unrelated private fields. Return only the documented projection.
  function fields(data, schema) {
    expect(record(data));
    const result = {};
    for (const name of Object.keys(schema)) {
      const value = data[name];
      expect(schema[name](value));
      if (value !== undefined) result[name] = value;
    }
    return result;
  }
  function rows(data, schema) {
    if (data === null) return [];
    expect(Array.isArray(data));
    return data.map(row => fields(row, schema));
  }
  const publicComment = { id: count, rid: count, nick: text, content: text, created_at: text };
  const ownerComment = { ...publicComment, page_key: text, is_pending: flag, review: text };

  async function request(url, { auth, body, stream = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), stream ? 120000 : body ? 35000 : 15000);
    try {
      const headers = { Accept: stream ? 'application/gzip' : 'application/json' };
      if (auth) headers.Authorization = 'Bearer ' + auth;
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(url, {
        method: body ? 'POST' : 'GET', headers,
        body: body && JSON.stringify(body),
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) {
        // Transport/provider errors may echo credentials, input text or private server paths.
        controller.abort();
        throw new HexvorkCloudError(response.status, `请求失败（HTTP ${response.status}）`);
      }
      if (stream) {
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (response.status !== 200 || mime !== 'application/gzip' || !response.body?.getReader) {
          controller.abort();
          throw new HexvorkCloudError(502, '备份流格式异常');
        }
        return response.body;
      }
      const data = await response.json();
      expect(record(data));
      return data;
    } catch (error) {
      if (error instanceof HexvorkCloudError) throw error;
      if (controller.signal.aborted || error.name === 'AbortError') throw new HexvorkCloudError(408, '请求超时');
      if (error.name === 'SyntaxError') throw new HexvorkCloudError(502, '服务响应格式异常');
      throw new HexvorkCloudError(0, '无法连接服务');
    } finally {
      clearTimeout(timer);
    }
  }

  async function stats(websiteId, config) {
    input(text(websiteId) && websiteID.test(websiteId), '统计 ID 无效');
    const api = services(options(config).baseURL);
    const data = await request(`${api}/analytics/stats?website_id=${websiteId}`);
    return fields(data, { daily_pv: count, daily_uv: count, total_pv: count, total_uv: count });
  }

  function create(config) {
    const { site, baseURL, key, token } = options(config);
    input(text(site) && /^[0-9a-f]{32}$/.test(site), '站点 ID 无效');
    const api = services(baseURL);
    const cloud = api + '/cloud';
    const ownerURL = `${cloud}/sites/${site}`;
    const publicURL = `${cloud}/embed/${site}`;
    if (key !== undefined || token !== undefined) {
      if (!server) throw new HexvorkCloudError(403, '请仅在 Node.js 服务端使用凭据');
      input(key === undefined || token === undefined, '登录令牌与功能 Key 不能混用');
      if (key !== undefined) input(text(key) && /^hck_[\w-]{43}$/.test(key), '功能 Key 格式无效');
      if (token !== undefined) input(text(token) && !token.startsWith('hck_') && /^[\w.~+/-]+=*$/.test(token), '登录令牌格式无效');
    }
    function credential(value) {
      if (!server) throw new HexvorkCloudError(403, '请仅在 Node.js 服务端调用');
      if (!value) throw new HexvorkCloudError(key || token ? 403 : 401, '请使用对应的服务端凭据');
      return value;
    }
    function detail(before) {
      const query = cursor(before);
      return request(ownerURL + (query ? '?' + query : ''), { auth: credential(token) });
    }
    async function state() {
      const account = await request(cloud + '/state', { auth: credential(token) });
      if (account.active === false) throw new HexvorkCloudError(403, '需要有效的 Plus 订阅');
      expect(account.active === true && Array.isArray(account.sites));
      const current = account.sites.find(row => row?.id === site);
      if (!current) throw new HexvorkCloudError(404, '站点不存在');
      expect(count(current.verified_until));
      if (current.verified_until * 1000 <= Date.now()) throw new HexvorkCloudError(403, '请先验证站点');
      return { account, current };
    }
    async function overview(before) {
      const [data, { account, current }] = await Promise.all([detail(before), state()]);
      return { account, current, data };
    }
    async function comments(params, moderation) {
      const { before } = options(params);
      const { account, current, data } = await overview(before);
      const result = fields(current, { hosting: flag });
      result.comments = rows(data.comments, ownerComment);
      if (moderation) {
        Object.assign(result, fields(current, { spam: flag }), fields(account, {
          spam_ready: flag, spam_used: optional(count), spam_limit: count,
        }));
      }
      return result;
    }

    return Object.freeze({
      async embed(params) {
        const { page_key, before } = options(params);
        const page = pageKey(page_key);
        const query = cursor(before);
        const data = await request(`${publicURL}?page_key=${encodeURIComponent(page)}${query ? '&' + query : ''}`);
        const result = fields(data, { parked: optional(flag) });
        if (data.analytics_id) {
          expect(text(data.analytics_id) && websiteID.test(data.analytics_id));
          result.analytics_id = data.analytics_id;
        }
        if (data.parked) return { ...result, hosting: false, spam: false, summary: '', comments: [] };
        Object.assign(result, fields(data, { hosting: flag, spam: flag, summary: text }));
        result.comments = data.hosting ? rows(data.comments, publicComment) : [];
        return result;
      },
      async postComment(params) {
        const value = options(params);
        const { page_key, rid = 0 } = value;
        input(count(rid), 'rid 必须是非负安全整数');
        const body = { page_key: pageKey(page_key), ...comment(value), rid };
        const data = await request(publicURL, { body });
        expect(data.ok === true);
        return { ok: true };
      },
      async analytics(params) {
        const { days = 7 } = options(params);
        input([1, 7, 30, 90].includes(days), 'days 仅支持 1、7、30 或 90');
        const { analytics_id: id, analytics_error } = await detail();
        if (analytics_error) throw new HexvorkCloudError(503, '暂时无法查询统计关联');
        if (!id) throw new HexvorkCloudError(404, '站点尚未关联访问统计');
        expect(text(id) && websiteID.test(id));
        const data = await request(`${api}/analytics/sites/${id}/dashboard?days=${days}`, { auth: token });
        const result = fields(data, {
          pv: count, uv: count, sessions: count, active: count,
          bounce_rate: Number.isFinite, duration_seconds: Number.isFinite,
        });
        result.trend = rows(data.trend, { date: text, pv: count, uv: count });
        for (const field of ['pages', 'referrers', 'browsers', 'devices', 'os', 'countries', 'languages', 'screens']) {
          result[field] = rows(data[field], { name: text, count });
        }
        result.recent = rows(data.recent, {
          path: text, title: text, referrer: text, browser: text, os: text,
          device: text, country: text, language: text, screen: text, created_at: text,
        });
        return result;
      },
      async monitor() {
        const { account, current, data } = await overview();
        return {
          ...fields(account, { interval: count }),
          ...fields(current, { checked: count, talk_checked: count, failures: count, talk_failures: count, status: count,
            monitor_off: optional(flag), schedule: optional(text) }),
          checks: rows(data.checks, { at: count, status: count, ms: count, talk: v => v === null || count(v) }),
        };
      },
      async ssl() {
        const { current } = await state();
        return fields(current, { checked: count, issuer: optional(text), valid_from: optional(count), ssl: count,
          ssl_off: optional(flag), ssl_invalid: optional(flag) });
      },
      async domain() {
        const { current } = await state();
        return fields(current, { domain_at: optional(count), domain: count, manual: text, parked: optional(flag),
          domain_off: optional(flag), registered: optional(count), nameservers: optional(text), domain_status: optional(text) });
      },
      async backup() {
        const { account, current, data } = await overview();
        if (data.copies_error) throw new HexvorkCloudError(503, '备份目录暂不可用');
        return {
          ...fields(account, { backup_ready: flag }),
          ...fields(current, { backup: flag, backup_failed: flag, backup_at: count, backup_started: optional(count),
            manual_backup: optional(count), backup_target: optional(text) }),
          ...fields(data, { pg: flag }),
          copies: rows(data.copies, { id: text, bytes: count, at: count }),
        };
      },
      comments: params => comments(params, false),
      spam: params => comments(params, true),
      async summary() {
        const { account, data } = await overview();
        return {
          ...fields(account, { summary_ready: flag, summary_mode: optional(text), summary_used: optional(count), summary_limit: count }),
          articles: rows(data.articles, { id: count, page: text, draft: text, published: text }),
        };
      },
      async checkSpam(params) {
        const body = comment(options(params));
        const data = await request(ownerURL + '/ai/spam', { auth: credential(key), body });
        expect(flag(data.spam) && data.review === (data.spam ? 'suspect' : 'pass'));
        return { spam: data.spam, review: data.review };
      },
      async summarize(params) {
        const body = { body: trimmed(options(params).body, 8000, '正文') };
        const data = await request(ownerURL + '/ai/summary', { auth: credential(key), body });
        expect(text(data.summary) && data.summary.trim());
        return { summary: data.summary };
      },
      async exportBackup(params) {
        const { source } = options(params);
        input(source === 'talk' || source === 'pg', '备份来源须为 talk 或 pg');
        return request(`${ownerURL}/export/${source}`, { auth: credential(key), stream: true });
      },
      async downloadBackup(params) {
        const { id } = options(params);
        input(text(id) && fileID.test(id), '备份文件 ID 无效');
        return request(`${ownerURL}/copies/${id}/download`, { auth: credential(token), stream: true });
      },
    });
  }

  const sdk = Object.freeze({ create, stats, HexvorkCloudError });
  if (server) module.exports = sdk;
  else globalThis.HexvorkCloud = sdk;
})();
