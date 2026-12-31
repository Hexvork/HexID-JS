import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { gzipSync } from 'node:zlib';

const command = new Script(await readFile(new URL('./backup.cjs', import.meta.url), 'utf8'));
const site = 'a'.repeat(32);
const key = 'hck_' + 'X'.repeat(43);
const archive = body => new Response(body, { headers: { 'Content-Type': 'application/gzip' } });

async function deploy(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hexvork-cloud-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const vault = join(dir, 'mount');
  await mkdir(vault);
  await copyFile(new URL('./cloud-api.js', import.meta.url), join(dir, 'cloud-api.cjs'));
  const load = createRequire(join(dir, 'backup.cjs'));
  async function run(fetch, overrides, collision = false) {
    const env = { HEX_CLOUD_SITE: site, HEX_CLOUD_KEY: key, HEX_CLOUD_DIR: vault, HEX_CLOUD_SOURCE: 'talk', ...overrides };
    const process = { env, exitCode: 0 };
    const logs = [];
    const log = (...args) => logs.push(args.join(' '));
    const original = globalThis.fetch;
    globalThis.fetch = fetch;
    try {
      const context = { process, require: load, console: { log, error: log } };
      if (collision) {
        context.Date = class extends Date { constructor() { super(0); } };
        context.require = name => name === 'node:crypto' ? { randomUUID: () => 'same-name' } : load(name);
      }
      await command.runInNewContext(context);
    } finally {
      globalThis.fetch = original;
    }
    assert(!logs.join('\n').includes(key), 'the command must not print a key, even on failure');
    return process.exitCode;
  }
  return { vault, run };
}

test('saves the original gzip bytes with private permissions and never sends the mount path to HexID', async t => {
  const { vault, run } = await deploy(t);
  const sent = [];
  const files = [];
  for (const [source, extension, content] of [['talk', '.json.gz', '{"comments":[]}'], ['pg', '.sql.gz', 'SELECT 1;']]) {
    const gzip = gzipSync(content);
    const status = await run(async (url, init) => {
      sent.push({ url, init, visible: (await readdir(vault)).filter(name => name.endsWith('.gz')) });
      return archive(new ReadableStream({
        start(controller) {
          controller.enqueue(gzip.subarray(0, 7));
          controller.enqueue(gzip.subarray(7));
          controller.close();
        },
      }));
    }, { HEX_CLOUD_SOURCE: source, HEX_CLOUD_BASE_URL: 'http://localhost:23366' });
    assert.equal(status, 0);
    const request = sent.at(-1);
    assert.deepEqual(request.visible, files);
    assert.equal(request.url, `http://localhost:23366/api/services/cloud/sites/${site}/export/${source}`);
    assert.equal(request.init.headers.Authorization, `Bearer ${key}`);
    assert.equal(request.init.body, undefined);
    assert(!JSON.stringify(request.init).includes(vault));
    const saved = (await readdir(vault)).find(name => name.endsWith(extension));
    files.push(saved);
    assert.deepEqual(await readFile(join(vault, saved)), gzip);
    if (process.platform !== 'win32') assert.equal((await stat(join(vault, saved))).mode & 0o077, 0);
  }
  assert.deepEqual((await readdir(vault)).sort(), files.sort());
});

test('refuses to publish over an existing backup even when the timestamp and identifier collide', async t => {
  const { vault, run } = await deploy(t);
  const original = gzipSync('{"version":1}');
  assert.equal(await run(() => archive(original), {}, true), 0);
  assert.equal(await run(() => archive(gzipSync('{"version":2}')), {}, true), 1);
  const files = await readdir(vault);
  assert.equal(files.length, 1);
  assert.deepEqual(await readFile(join(vault, files[0])), original);
});

test('transfer failures, invalid gzip, bad CRC, empty payloads and truncated trailers leave no partial files', async t => {
  const { vault, run } = await deploy(t);
  const gzip = gzipSync('{"comments":[]}');
  const corrupt = Buffer.from(gzip);
  corrupt[corrupt.length - 8] ^= 1;
  for (const fetch of [
    () => new Response(key, { status: 403 }),
    () => archive(new ReadableStream({ start(controller) { controller.error(new Error(key)); } })),
    () => archive('not a gzip file'),
    () => archive(corrupt),
    () => archive(gzipSync('')),
    () => archive(gzip.subarray(0, -2)),
  ]) {
    assert.equal(await run(fetch), 1);
    assert.deepEqual(await readdir(vault), []);
  }
});

test('configuration errors and missing mounts fail before contacting any service', async t => {
  const { vault, run } = await deploy(t);
  let contacted = false;
  for (const env of [
    { HEX_CLOUD_SOURCE: 'unknown' }, { HEX_CLOUD_KEY: '' }, { HEX_CLOUD_SITE: '../site' },
    { HEX_CLOUD_DIR: 'relative' }, { HEX_CLOUD_DIR: join(vault, 'not-mounted') },
    { HEX_CLOUD_BASE_URL: 'https://other.example' },
  ]) assert.equal(await run(() => { contacted = true; }, env), 1);
  assert.equal(contacted, false);
  assert.deepEqual(await readdir(vault), []);
});
