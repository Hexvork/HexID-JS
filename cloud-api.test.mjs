import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const sdkSource = readFileSync(new URL('./cloud-api.js', import.meta.url), 'utf8');
const site = 'a'.repeat(32);
const website = 'b'.repeat(48);
const key = 'hck_' + 'X'.repeat(43);
const token = 'test.owner.token';
const baseURL = 'http://localhost:23366';
const api = 'https://api.hexvork.com/api/services';
const ownerURL = `${api}/cloud/sites/${site}`;
const publicComment = { id: 3, rid: 0, nick: '作者', content: '谢谢', created_at: '2026-01-02' };
const ownerComment = { ...publicComment, page_key: '/article/', is_pending: false, review: 'pass' };
const stats = { daily_pv: 4, daily_uv: 0, total_pv: 51, total_uv: 17 };
const failure = status => ({ name: 'HexvorkCloudError', status });

function sdkFor(handler, { browser = false, expire = false } = {}) {
  const calls = [], deadlines = [];
  const context = {
    AbortController, URL, clearTimeout,
    setTimeout(fn, ms) {
      deadlines.push(ms);
      if (expire) queueMicrotask(fn);
      else return setTimeout(fn, ms);
    },
    async fetch(url, init) {
      calls.push({ url, init });
      const result = await handler(url, init);
      return result instanceof Response ? result : new Response(JSON.stringify(result));
    },
  };
  if (browser) {
    context.window = context;
    context.location = { pathname: '/article/', search: '?secret=value', hash: '#private' };
  } else {
    context.module = { exports: {} };
    context.process = { release: process.release };
  }
  runInNewContext(sdkSource, context);
  return { sdk: browser ? context.HexvorkCloud : context.module.exports, calls, deadlines };
}

test('CommonJS clients keep bearer secrets out of globals, serialized instances and validation errors', () => {
  const sdk = createRequire(import.meta.url)('./cloud-api.js');
  assert.equal(globalThis.HexvorkCloud, undefined);
  assert(!JSON.stringify(sdk.create({ site, key })).includes(key));
  assert.throws(() => sdk.create({ site, token: key }), error =>
    error instanceof sdk.HexvorkCloudError && !error.stack.includes(key));
});

test('browser methods never accept server credentials, leak page queries, or return moderation data', async () => {
  const { sdk, calls, deadlines } = sdkFor((url, init) => {
    if (init.method === 'POST') return { ok: true, review: 'manual' };
    if (url.includes('/analytics/stats')) return { ...stats, visitor: 'private' };
    return { hosting: true, spam: true, summary: '摘要', analytics_id: website, comments: [ownerComment], keys: {} };
  }, { browser: true });
  assert.throws(() => sdk.create({ site, token }), failure(403));
  assert.throws(() => sdk.create({ site, key }), failure(403));
  const cloud = sdk.create({ site, baseURL });
  await assert.rejects(cloud.monitor(), failure(403));
  await assert.rejects(cloud.summarize({ body: '正文' }), failure(403));
  assert.deepEqual(structuredClone(await cloud.embed()), {
    hosting: true, spam: true, summary: '摘要', analytics_id: website, comments: [publicComment],
  });
  assert.deepEqual(structuredClone(await cloud.postComment({ nick: ' 名 ', content: ' 文 ', token })), { ok: true });
  assert.deepEqual(structuredClone(await sdk.stats(website, { baseURL })), stats);
  assert.deepEqual(calls.map(c => c.url), [
    `${baseURL}/api/services/cloud/embed/${site}?page_key=%2Farticle%2F`,
    `${baseURL}/api/services/cloud/embed/${site}`,
    `${baseURL}/api/services/analytics/stats?website_id=${website}`,
  ]);
  assert.deepEqual(JSON.parse(calls[1].init.body), { page_key: '/article/', nick: '名', content: '文', rid: 0 });
  for (const { init } of calls) {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(new Headers(init.headers).has('Authorization'), false);
  }
  assert.deepEqual(deadlines, [15000, 35000, 15000]);
});

test('credential scopes stay separate and server clients can perform an anonymous embed', async () => {
  const { sdk, calls } = sdkFor(() => ({
    parked: true, analytics_id: website, hosting: true, spam: true, summary: '隐藏', comments: [publicComment],
  }));
  const scoped = sdk.create({ site, key });
  const owner = sdk.create({ site, token });
  assert.throws(() => sdk.create({ site, key, token }), failure(400));
  assert.throws(() => sdk.create({ site, token: key }), failure(400));
  await assert.rejects(scoped.comments(), failure(403));
  await assert.rejects(owner.exportBackup({ source: 'talk' }), failure(403));
  await assert.rejects(sdk.create({ site }).backup(), failure(401));
  const result = await scoped.embed({ page_key: '/文章/', before: 3 });
  assert.deepEqual(structuredClone(result), { parked: true, hosting: false, spam: false, analytics_id: website, summary: '', comments: [] });
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.searchParams.get('page_key'), '/%E6%96%87%E7%AB%A0/');
  assert.equal(url.searchParams.get('before'), '3');
  assert.equal(new Headers(calls[0].init.headers).has('Authorization'), false);
});

test('invalid destinations, paths, page cursors and request bodies fail before any network traffic', async () => {
  const { sdk, calls } = sdkFor(() => ({}));
  for (const baseURL of ['https://other.example', 'https://api.hexvork.com@other.example', 'http://localhost:23366/path', 'http://api.hexvork.com', 'https://api.hexvork.com?redirect=1']) {
    assert.throws(() => sdk.create({ site, baseURL, key }), failure(400));
    await assert.rejects(sdk.stats(website, { baseURL }), failure(400));
  }
  for (const config of [{ site: 'bad/id' }, { site, token: token + '\r\nX: y' }, { site, key: token }]) {
    assert.throws(() => sdk.create(config), failure(400));
  }
  const owner = sdk.create({ site, token });
  for (const page_key of ['//host', '/path?private', '/path#secret', '/\\other', 'https://host/', '/' + '中'.repeat(29)]) {
    await assert.rejects(owner.embed({ page_key }), failure(400));
  }
  for (const before of [-1, 1.1, '1', 2 ** 53]) await assert.rejects(owner.comments({ before }), failure(400));
  await assert.rejects(owner.analytics({ days: '7' }), failure(400));
  await assert.rejects(owner.downloadBackup({ id: '../copy.bin' }), failure(400));
  await assert.rejects(owner.postComment({ page_key: '/', nick: 'a', content: 'b', rid: -1 }), failure(400));
  const scoped = sdk.create({ site, key });
  await assert.rejects(scoped.exportBackup({ source: 'talk/../pg' }), failure(400));
  await assert.rejects(scoped.checkSpam({ nick: '名'.repeat(41), content: '文' }), failure(400));
  await assert.rejects(scoped.checkSpam({ nick: '名', content: '文'.repeat(1501) }), failure(400));
  await assert.rejects(scoped.summarize({ body: ' ' }), failure(400));
  await assert.rejects(scoped.summarize({ body: '文'.repeat(8001) }), failure(400));
  assert.equal(calls.length, 0);
});

test('AI requests send a single bearer, no Origin or arbitrary fields, and count Unicode code points', async () => {
  const { sdk, calls, deadlines } = sdkFor(url => url.endsWith('/spam')
    ? { spam: true, review: 'suspect', debug: key } : { summary: '摘要', debug: key });
  const cloud = sdk.create({ site, key });
  const nick = '𠮷'.repeat(40);
  assert.deepEqual(structuredClone(await cloud.checkSpam({ nick, content: ' 文 ', page_key: '/private/' })), { spam: true, review: 'suspect' });
  assert.deepEqual(structuredClone(await cloud.summarize({ body: ' 正文 ', draft: true })), { summary: '摘要' });
  assert.deepEqual(calls.map(c => c.url), [`${ownerURL}/ai/spam`, `${ownerURL}/ai/summary`]);
  assert.deepEqual(calls.map(c => JSON.parse(c.init.body)), [{ nick, content: '文' }, { body: '正文' }]);
  assert.deepEqual(deadlines, [35000, 35000]);
  for (const { init } of calls) {
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Authorization'), `Bearer ${key}`);
    assert.equal(headers.has('Origin'), false);
    assert.equal(headers.get('Content-Type'), 'application/json');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
  }
});

const state = {
  active: true, interval: 300, backup_ready: true, spam_ready: true, spam_used: 9, spam_limit: 100,
  summary_ready: true, summary_limit: 10,
  sites: [{ id: 'c'.repeat(32) }, {
    id: site, proof: 'owner-only', verified_until: 4102444800, checked: 20, talk_checked: 18,
    failures: 0, talk_failures: 0, status: 204, ssl: 42, issuer: 'CA', domain: 0, manual: '',
    backup: true, backup_at: 17, backup_failed: false, hosting: true, spam: true,
  }],
};
const detail = {
  analytics_id: website, checks: [{ at: 20, status: 204, ms: 250, talk: null }],
  pg: false, copies: null, comments: [{ ...ownerComment, site_name: site }], articles: null, keys: { spam: 'suffix' },
};

test('owner views select this verified site, isolate features, and retain nullable checks and empty lists', async () => {
  const { sdk, calls } = sdkFor(url => url === `${api}/cloud/state` ? state : detail);
  const cloud = sdk.create({ site, token });
  assert.deepEqual(structuredClone(await cloud.ssl()), { checked: 20, ssl: 42, issuer: 'CA' });
  assert.deepEqual(structuredClone(await cloud.domain()), { domain: 0, manual: '' });
  assert.deepEqual(structuredClone(await cloud.monitor()), {
    interval: 300, checked: 20, talk_checked: 18, failures: 0, talk_failures: 0, status: 204, checks: detail.checks,
  });
  assert.deepEqual(structuredClone(await cloud.comments({ before: 42 })), { hosting: true, comments: [ownerComment] });
  assert.deepEqual(structuredClone(await cloud.spam()), {
    hosting: true, spam: true, spam_ready: true, spam_used: 9, spam_limit: 100, comments: [ownerComment],
  });
  assert.deepEqual(structuredClone(await cloud.summary()), { summary_ready: true, summary_limit: 10, articles: [] });
  assert.deepEqual(structuredClone(await cloud.backup()), {
    backup_ready: true, backup: true, backup_failed: false, backup_at: 17, pg: false, copies: [],
  });
  assert(calls.some(c => c.url === `${ownerURL}?before=42`));
  assert(calls.every(({ init }) => init.headers.Authorization === `Bearer ${token}` && init.redirect === 'error'));
});

test('analytics verifies the linked ID before requesting the dashboard, never using the Cloud ID as a website ID', async () => {
  const metrics = { pv: 4, uv: 2, sessions: 3, active: 1, bounce_rate: 33.3, duration_seconds: 1.2 };
  const { sdk, calls } = sdkFor(url => url === ownerURL ? detail : {
    ...metrics, trend: [{ date: '2026-01-02', pv: 4, uv: 2 }], pages: [{ name: '/', count: 3 }],
    referrers: null, browsers: null, devices: null, os: null, countries: null, languages: null, screens: null, recent: null,
  });
  const cloud = sdk.create({ site, token });
  const result = await cloud.analytics();
  assert.equal(result.pv, 4);
  assert.equal(result.pages[0].count, 3);
  assert.deepEqual(structuredClone(result.recent), []);
  assert.deepEqual(calls.map(c => c.url), [ownerURL, `${api}/analytics/sites/${website}/dashboard?days=7`]);
  assert(calls.every(c => c.init.headers.Authorization === `Bearer ${token}`));
  for (const [data, status] of [[{}, 404], [{ analytics_error: true }, 503], [{ analytics_id: '../secret' }, 502]]) {
    const invalid = sdkFor(() => data);
    await assert.rejects(invalid.sdk.create({ site, token }).analytics(), failure(status));
    assert.equal(invalid.calls.length, 1);
  }
});

test('a missing subscription, expired verification and unreadable directory are not mistaken for empty data', async () => {
  const owner = data => sdkFor(url => url === ownerURL ? { copies_error: true } : data).sdk.create({ site, token });
  await assert.rejects(owner({ active: false }).ssl(), failure(403));
  await assert.rejects(owner({ active: true, sites: [] }).domain(), failure(404));
  await assert.rejects(owner({ active: true, sites: [{ id: site, verified_until: 0 }] }).ssl(), failure(403));
  await assert.rejects(owner(state).backup(), failure(503));
});

test('backup transfers use separate routes and credential types and reject partial or mislabeled bodies', async () => {
  const file = `pg-${site}-${'1'.repeat(19)}-${'a'.repeat(64)}.bin`;
  const { sdk, calls, deadlines } = sdkFor(() => new Response('bytes', { headers: { 'Content-Type': 'application/gzip' } }));
  const exported = await sdk.create({ site, key }).exportBackup({ source: 'pg' });
  const downloaded = await sdk.create({ site, token }).downloadBackup({ id: file });
  for (const stream of [exported, downloaded]) {
    assert(stream instanceof ReadableStream);
    assert.equal(await new Response(stream).text(), 'bytes');
  }
  assert.deepEqual(deadlines, [120000, 120000]);
  assert.deepEqual(calls.map(c => c.url), [`${ownerURL}/export/pg`, `${ownerURL}/copies/${file}/download`]);
  assert.deepEqual(calls.map(c => c.init.headers.Authorization), [`Bearer ${key}`, `Bearer ${token}`]);
  for (const response of [new Response('html'), new Response('part', { status: 206, headers: { 'Content-Type': 'application/gzip' } })]) {
    const bad = sdkFor(() => response).sdk.create({ site, key });
    await assert.rejects(bad.exportBackup({ source: 'talk' }), failure(502));
  }
});

test('errors preserve status without echoing server bodies, credentials or low-level connection messages', async () => {
  for (const [handler, status] of [
    [() => new Response(key, { status: 429 }), 429],
    [() => new Response('invalid json'), 502],
    [() => ({ spam: true, review: 'pass' }), 502],
    [() => { throw new TypeError(key); }, 0],
    [(_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))), 408],
  ]) {
    const { sdk } = sdkFor(handler, { expire: status === 408 });
    await assert.rejects(sdk.create({ site, key }).checkSpam({ nick: '名', content: '文' }), error => {
      assert(error instanceof sdk.HexvorkCloudError);
      assert.equal(error.status, status);
      assert(!error.stack.includes(key));
      return true;
    });
  }
});
