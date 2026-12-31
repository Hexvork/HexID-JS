/* Hexvork Cloud · HexID (Artalk 二改) — no account token, page query, article body or user ID. */
(() => {
  'use strict';
  const script = document.currentScript;
  const id = script?.dataset.site;
  if (!id || !/^[a-f0-9]{32}$/.test(id)) return;
  const base = script.dataset.baseUrl || 'https://api.hexvork.com';
  if (base !== 'https://api.hexvork.com' && base !== 'http://localhost:23366') return;
  const path = script.dataset.page || location.pathname;
  if (!path.startsWith('/') || path.startsWith('//') || /[?#\\\x00-\x1f]|:\/\//.test(path)) return;
  const page = new URL(path, base).pathname;
  if (page.startsWith('//') || page.length > 255) return;
  const endpoint = `${base}/api/services/cloud/embed/${id}`;
  const root = document.getElementById(
    script.dataset.target || 'hexvork-cloud',
  ) || (script.dataset.target ? null : document.getElementById('hexwork-cloud'));
  const showSummary = script.dataset.mode !== 'comments';
  const showComments = script.dataset.mode !== 'summary';
  if (root) {
    if (root.dataset.hexworkMounted) return;
    root.dataset.hexworkMounted = '1';
  } else {
    const installed = globalThis.__hexCloudWithoutTarget ||= new Set();
    if (installed.has(id)) return;
    installed.add(id);
  }
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function track(website) {
    if (!script.src || typeof website !== 'string' || !/^[a-f0-9]{48}$/.test(website)) return;
    if (globalThis.navigator?.doNotTrack === '1' || globalThis.navigator?.globalPrivacyControl) return;
    if (globalThis.__hexAnalyticsSites?.has(website) ||
        document.querySelector(`script[data-website-id="${website}"][src*="/tracker.js"]`)) return;
    // Resolve relative to the installed script (including its pinned CDN revision), never the page or API response.
    if (!/^https?:\/\//.test(script.src)) return;
    const src = new URL('tracker.js', script.src);
    if (src.username || src.password) return;
    const tracker = el('script');
    tracker.src = src.href;
    tracker.async = true;
    tracker.referrerPolicy = 'no-referrer';
    if (script.nonce) tracker.nonce = script.nonce;
    tracker.dataset.websiteId = website;
    tracker.dataset.collectUrl = base + '/api/services/analytics/collect';
    document.head.append(tracker);
  }
  const view = root?.attachShadow({ mode: 'open' });
  const style = root && el(
    'style',
    `:host{display:block;color:inherit;font:inherit;overflow-wrap:anywhere}section{border:1px solid #60948350;border-radius:20px;padding:1.15em;background:#70ceac0a}article{padding:1em 0;border-top:1px solid #60948350}p{white-space:pre-wrap;line-height:1.65;margin:.45em 0}h3{font-size:1.1em;margin:.3em 0 1em}form{display:grid;gap:.6em;margin:1em 0}textarea,input,button{font:inherit;color:inherit;border:1px solid #61998580;padding:.55em .8em;border-radius:12px;background:transparent;box-sizing:border-box;min-width:0}textarea{resize:vertical}button{cursor:pointer;justify-self:start;font-size:.9em}button[type=submit]{background:#086247;color:white}button:disabled{opacity:.6}small{opacity:.8}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #16a275;outline-offset:2px}`,
  );
  const status = root && el('p', '正在读取…');
  if (root) {
    status.setAttribute('role', 'status');
    view.append(style, status);
  }
  let parked = false;
  function parking(data) {
    if (data.parked === true && !parked) {
      parked = true;
      const panel = el('section');
      panel.append(el('h3', '域名已停放'), el('p', location.hostname), el('p', '当前站点暂未开放'));
      const host = root || el('div');
      if (!root) {
        host.id = script.dataset.target || 'hexvork-cloud';
        host.dataset.hexworkMounted = '1';
        document.body.append(host);
      }
      (view || host.attachShadow({ mode: 'open' })).replaceChildren(
        el('style', ':host{display:block;overflow-wrap:anywhere;color:inherit;font-family:system-ui,sans-serif}section{max-width:32rem;margin:2rem auto;padding:2rem;border:1px solid #60948350;border-radius:20px;text-align:center}h3{font-size:1.3em}p{line-height:1.6}'),
        panel,
      );
    }
    return parked;
  }
  async function request(body, before) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const url = new URL(endpoint);
      if (!body) {
        url.searchParams.set('page_key', page);
        if (before) url.searchParams.set('before', String(before));
      }
      const res = await fetch(url.href, {
        method: body ? 'POST' : 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        ...(body
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }
          : {}),
      });
      if (!res.ok) throw new Error('服务不可用');
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
  const button = (name, fn) => {
    const b = el('button', name);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  function mount(data) {
    const container = el('section');
    const summary = el('div');
    const talk = el('div');
    status.textContent = '';
    container.append(summary, talk, status);
    view.replaceChildren(style, container);
    if (showSummary && data.summary)
      summary.append(el('h3', 'AI 文章摘要'), el('p', data.summary));
    container.hidden = !(showSummary && data.summary) && !(showComments && data.hosting);
    if (!showComments || !data.hosting) return;
    const form = el('form');
    const nick = el('input');
    const text = el('textarea');
    nick.required = text.required = true;
    nick.maxLength = 40;
    text.maxLength = 1500;
    text.rows = 4;
    nick.placeholder = '昵称';
    text.placeholder = '写下你的留言';
    nick.setAttribute('aria-label', '昵称');
    text.setAttribute('aria-label', '留言');
    const send = el('button', '提交留言');
    send.type = 'submit';
    let rid = 0;
    const cancel = button('取消回复', () => {
      rid = 0;
      cancel.hidden = true;
    });
    cancel.hidden = true;
    form.append(
      nick,
      text,
      el(
        'small',
        data.spam
          ? '昵称和留言将提交给 AI 辅助审核，审核通过后公开。请勿填写隐私信息。'
          : '留言经站长审核后公开。请勿填写隐私信息。',
      ),
      cancel,
      send,
    );
    const list = el('div');
    let cursor = 0;
    const more = button('更早的留言', async () => {
      more.disabled = true;
      try {
        const next = await request(null, cursor);
        if (parking(next)) return;
        append(next.comments);
        status.textContent = '';
      } catch {
        status.textContent = '读取失败，请重试。';
      } finally {
        more.disabled = false;
      }
    });
    function append(rows) {
      for (const item of rows) {
        const article = el('article');
        cursor = item.id;
        const reply = button('回复', () => {
          rid = item.id;
          cancel.hidden = false;
          cancel.textContent = `取消回复 #${rid}`;
          text.focus();
        });
        article.append(
          el('strong', item.nick),
          el(
            'small',
            ` · #${item.id}${item.rid ? ' 回复 #' + item.rid : ''} · ${new Date(item.created_at).toLocaleDateString()}`,
          ),
          el('p', item.content),
          reply,
        );
        list.append(article);
      }
      more.hidden = rows.length < 30;
    }
    append(data.comments || []);
    talk.append(el('h3', 'HexID · 留言'), form, list, more);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (parked || send.disabled || !text.value.trim() || !nick.value.trim()) return;
      send.disabled = true;
      status.textContent = '提交中…';
      try {
        await request({
          page_key: page,
          nick: nick.value.trim(),
          content: text.value.trim(),
          rid,
        });
        text.value = '';
        cancel.click();
        status.textContent = '已收下，审核通过后显示。';
        try {
          const next = await request();
          if (parking(next)) return;
          list.replaceChildren();
          append(next.comments || []);
        } catch {
          /* submission succeeded; do not invite a duplicate */
        }
      } catch {
        status.textContent = '未确认提交结果，请稍后刷新查看。';
      } finally {
        send.disabled = false;
      }
    });
  }
  async function load() {
    try {
      const data = await request();
      if (!parking(data) && root) mount(data);
      track(data.analytics_id);
    } catch {
      if (status) status.replaceChildren('暂时无法读取。', button('重试', load));
    }
  }
  void load();
})();
