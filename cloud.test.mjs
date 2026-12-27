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
async function mount(id = 'a'.repeat(32)) {
  const root = new Element('div'),
    calls = [];
  const context = {
    document: {
      currentScript: { dataset: { site: id } },
      getElementById: () => root,
      createElement: (tag) => new Element(tag),
    },
    location: { pathname: '/post/', search: '?private=1' },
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
        }),
      };
    },
  };
  vm.runInNewContext(source, context);
  vm.runInNewContext(source, context);
  await new Promise((r) => setImmediate(r));
  return { root: root.shadowRoot, calls };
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
