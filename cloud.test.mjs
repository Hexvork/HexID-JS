import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('./cloud.js', import.meta.url), 'utf8');
class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.events = {};
    this.textContent = '';
  }
  setAttribute() {}
  attachShadow() {
    return (this.shadowRoot = new Element('shadow'));
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  addEventListener(name, fn) {
    this.events[name] = fn;
  }
  click() {
    return this.events.click();
  }
  find(tag) {
    return this.tag === tag
      ? this
      : this.children.map((x) => x.find?.(tag)).find(Boolean);
  }
  focus() {}
}
const site = 'a'.repeat(32);
const website = 'b'.repeat(48);
const cdn = 'https://cdn.jsdmirror.com/gh/Hexvork/HexID-JS@36bc435';
async function mount(id = site, {
  target = 'hexvork-cloud', dataset, response, installed = [], pending = false, navigator = {},
} = {}) {
  const root = target ? new Element('div') : null;
  const calls = [];
  const head = new Element('head');
  const body = new Element('body');
  const context = {
    navigator,
    __hexAnalyticsSites: new Set(installed),
    document: {
      head, body,
      currentScript: { src: `${cdn}/cloud.js`, dataset: { site: id, ...dataset } },
      getElementById: name => name === target ? root : null,
      createElement: tag => new Element(tag),
      querySelector: selector => pending && selector.includes(website) && selector.includes('tracker.js'),
    },
    location: { hostname: 'customer.example', pathname: '/post/', search: '?private=1' },
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          hosting: true,
          spam: true,
          summary: '<img src=x>',
          comments: [
            {
              id: 1,
              nick: '<script>',
              content: '<a href="x">',
              created_at: '2026-01-02',
            },
          ],
          ...(typeof response === 'function' ? response(calls.length) : response),
        }),
      };
    },
  };
  vm.runInNewContext(source, context);
  vm.runInNewContext(source, context);
  await new Promise((r) => setImmediate(r));
  return { root: root?.shadowRoot, calls, head, body };
}
test('invalid ID aborts, no request', async () => {
  assert.equal((await mount('bad/site')).calls.length, 0);
});
test('isolated visitor endpoint; no credentials, query strings or HTML interpretation', async () => {
  const { root, calls } = await mount();
  assert.equal(calls.length, 1);
  const { url, options } = calls[0];
  assert.equal(
    url,
    'https://api.hexvork.com/api/services/cloud/embed/' +
      'a'.repeat(32) +
      '?page_key=%2Fpost%2F',
  );
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.redirect, 'error');
  assert.equal(root.find('img'), undefined);
  assert.equal(root.find('strong').textContent, '<script>');
  assert(!source.includes('innerHTML'));
  const form = root.find('form');
  root.find('input').value = ' Lake ';
  root.find('textarea').value = ' Hello ';
  await form.events.submit({ preventDefault() {} });
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    nick: 'Lake',
    content: 'Hello',
    page_key: '/post/',
    rid: 0,
  });
  assert.equal(calls[1].options.credentials, 'omit');
  assert.equal(calls.length, 3);
});

test('the single snippet loads its sibling tracker once, including on an analytics-only page', async () => {
  for (const target of ['hexvork-cloud', null]) {
    const { calls, head, body } = await mount(site, {
      target, response: { analytics_id: website, tracker_url: 'https://other.example/track.js' },
      dataset: { collectUrl: 'https://other.example/collect' },
    });
    assert.equal(calls.length, 1);
    assert.equal(head.children.length, 1);
    const tracker = head.find('script');
    assert.equal(tracker.src, `${cdn}/tracker.js`);
    assert.equal(tracker.dataset.websiteId, website);
    assert.equal(tracker.dataset.collectUrl, 'https://api.hexvork.com/api/services/analytics/collect');
    assert.equal(tracker.referrerPolicy, 'no-referrer');
    assert.equal(body.children.length, 0);
  }
});

test('existing and pending trackers, privacy preferences and invalid analytics IDs do not trigger an install', async () => {
  for (const options of [
    { installed: [website] }, { pending: true }, { navigator: { doNotTrack: '1' } },
    { navigator: { globalPrivacyControl: true } }, { response: { analytics_id: 'bad/id' } },
  ]) {
    const { head, root } = await mount(site, { response: { analytics_id: website }, ...options });
    assert.equal(head.children.length, 0);
    assert(root.find('form'));
  }
});

test('legacy container, modes, page override and explicit localhost work together without custom API hosts', async () => {
  const baseUrl = 'http://localhost:23366';
  const { root, calls, head } = await mount(site, {
    target: 'hexwork-cloud', dataset: { baseUrl, mode: 'summary', page: '/中文/' },
    response: { analytics_id: website },
  });
  assert.equal(new URL(calls[0].url).origin, baseUrl);
  assert.equal(new URL(calls[0].url).searchParams.get('page_key'), '/%E4%B8%AD%E6%96%87/');
  assert.equal(head.find('script').dataset.collectUrl, baseUrl + '/api/services/analytics/collect');
  assert.equal(root.find('form'), undefined);
  assert.equal(root.find('h3').textContent, 'AI 文章摘要');
  const comments = await mount(site, { target: 'custom', dataset: { target: 'custom', mode: 'comments' } });
  assert.equal(comments.root.find('h3').textContent, 'HexID · 留言');
  for (const dataset of [
    { baseUrl: 'https://api.hexvork.com@other.example' }, { baseUrl: 'http://localhost:23366/path' },
    { baseUrl: 'https://other.example' }, { page: '/x?private=value' }, { page: '//other.example' },
  ]) assert.equal((await mount(site, { dataset })).calls.length, 0);
});

test('parked sites show only the hostname and status even without a container; analytics stays independent', async () => {
  for (const target of ['hexvork-cloud', null]) {
    const { root, calls, head, body } = await mount(site, {
      target, response: { parked: true, analytics_id: website },
    });
    const view = root || body.find('div').shadowRoot;
    assert.deepEqual(view.find('section').children.map(node => node.textContent), [
      '域名已停放', 'customer.example', '当前站点暂未开放',
    ]);
    assert.equal(view.find('form'), undefined);
    assert.equal(view.find('article'), undefined);
    assert.equal(head.find('script').dataset.websiteId, website);
    assert.equal(calls.length, 1);
    assert.equal(body.children.length, target ? 0 : 1);
  }
});

test('a subsequent parked response closes the form and prevents a stale second submission', async () => {
  const { root, calls } = await mount(site, { response: n => ({ parked: n >= 3 }) });
  const form = root.find('form');
  form.find('input').value = 'Lake';
  form.find('textarea').value = 'Hello';
  await form.events.submit({ preventDefault() {} });
  assert.equal(root.find('h3').textContent, '域名已停放');
  form.find('textarea').value = 'Another';
  await form.events.submit({ preventDefault() {} });
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
});
