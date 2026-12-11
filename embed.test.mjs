import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./embed.js', import.meta.url), 'utf8');
const websiteID = 'a'.repeat(48);
const stats = { daily_pv: 7, daily_uv: 0, total_pv: 25, total_uv: 12 };
const flush = () => new Promise(resolve => setImmediate(resolve));

function run({ id = websiteID, endpoint, protocol = 'https:', readyState = 'complete' } = {}) {
  const requests = [];
  const timers = [];
  const listeners = new Map();
  const nodes = new Map();
  const context = {
    URL,
    location: { protocol },
    document: {
      currentScript: {
        src: 'https://cdn.jsdmirror.com/gh/Hexvork/HexID-JS@main/embed.js',
        getAttribute: name => ({ 'data-website-id': id, 'data-stats-url': endpoint })[name] ?? null,
      },
      readyState,
      hidden: false,
      addEventListener: (event, callback) => listeners.set(event, callback),
      querySelectorAll: selectors => selectors.split(', ').flatMap(selector => nodes.has(selector) ? [nodes.get(selector)] : []),
    },
    addEventListener: (event, callback) => listeners.set(event, callback),
    setInterval: (callback, delay) => timers.push({ callback, delay }),
    fetch: async (url, options) => {
      requests.push({ url: String(url), credentials: options.credentials });
      return { ok: true, json: async () => stats };
    },
  };
  context.window = context;
  const execute = () => runInNewContext(source, context);
  execute();
  return { requests, timers, listeners, nodes, context, execute };
}

test('one public read fills all four metrics and legacy markers', async () => {
  const { requests, listeners, nodes } = run({ readyState: 'loading' });
  const expected = {
    '[data-hex-analytics="daily_pv"]': '7',
    '[data-hex-analytics="daily_uv"]': '0',
    '[data-hex-analytics="total_pv"]': '25',
    '[data-hex-analytics="total_uv"]': '12',
    '[data-hex-daily-pv]': '7',
    '[data-hex-site-uv]': '12',
    '#busuanzi_value_site_pv': '25',
  };
  for (const selector of Object.keys(expected)) nodes.set(selector, { textContent: '—' });
  assert.equal(requests.length, 0);
  await listeners.get('DOMContentLoaded')();
  assert.deepEqual(requests, [{
    url: `https://api.hexvork.com/api/services/analytics/stats?website_id=${websiteID}`,
    credentials: 'omit',
  }]);
  for (const [selector, value] of Object.entries(expected)) assert.equal(nodes.get(selector).textContent, value);
});

test('local override refreshes once per minute and ignores duplicate installs', async () => {
  const { requests, timers, listeners, context, execute } = run({
    endpoint: 'http://localhost:23366/api/services/analytics/stats?metric=total_pv', protocol: 'http:',
  });
  execute();
  listeners.get('pageshow')({ persisted: false });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, `http://localhost:23366/api/services/analytics/stats?website_id=${websiteID}`);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 60000);
  await flush();
  context.document.hidden = true;
  timers[0].callback();
  assert.equal(requests.length, 1);
  context.document.hidden = false;
  timers[0].callback();
  assert.equal(requests.length, 2);
  await flush();
  listeners.get('pageshow')({ persisted: true });
  assert.equal(requests.length, 3);
});

test('invalid website IDs and URLs do not start requests', () => {
  assert.equal(run({ id: 'invalid' }).requests.length, 0);
  for (const endpoint of ['http://[', 'mailto:stats@example.com', 'https://name@example.com/stats', 'http://api.hexvork.com/stats']) {
    const { requests, timers } = run({ endpoint });
    assert.equal(requests.length, 0, endpoint);
    assert.equal(timers.length, 0, endpoint);
  }
});
