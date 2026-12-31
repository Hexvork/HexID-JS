#!/usr/bin/env node
'use strict';

// Run once from the owner's scheduler. The destination is a pre-existing local or mounted directory.
const { create, HexvorkCloudError } = require('./cloud-api.cjs');
const { randomUUID } = require('node:crypto');
const { link, open, unlink } = require('node:fs/promises');
const { isAbsolute, join } = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createGunzip } = require('node:zlib');

async function backup() {
  const {
    HEX_CLOUD_DIR: dir, HEX_CLOUD_SITE: site, HEX_CLOUD_KEY: key,
    HEX_CLOUD_SOURCE: source, HEX_CLOUD_BASE_URL: baseURL,
  } = process.env;
  if (!dir || !isAbsolute(dir) || !site || !key || (source !== 'talk' && source !== 'pg')) {
    throw new HexvorkCloudError(400, '请设置 HEX_CLOUD_SITE、HEX_CLOUD_KEY、HEX_CLOUD_DIR（绝对路径）和 HEX_CLOUD_SOURCE（talk 或 pg）');
  }
  const cloud = create({ site, key, baseURL });
  const extension = source === 'talk' ? 'json.gz' : 'sql.gz';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${site}-${source}-${timestamp}-${randomUUID()}.${extension}`;
  const partial = join(dir, `.${name}.part`);
  const file = await open(partial, 'wx', 0o600);
  try {
    try {
      const stream = await cloud.exportBackup({ source });
      // Hold at most one write in flight. Gunzip verifies every member's CRC and trailer;
      // never collect the uncompressed database in memory or write it to disk.
      await pipeline(
        Readable.fromWeb(stream),
        async function* save(chunks) {
          for await (const chunk of chunks) {
            await file.writeFile(chunk);
            yield chunk;
          }
        },
        createGunzip(),
        async function consume(chunks) {
          let bytes = 0;
          for await (const chunk of chunks) bytes += chunk.length;
          if (!bytes) throw new HexvorkCloudError(502, '备份内容为空');
        },
      );
      await file.sync();
    } finally {
      await file.close();
    }
    // Unlike rename(), link() publishes atomically without ever replacing an existing copy.
    await link(partial, join(dir, name));
    return name;
  } finally {
    await unlink(partial);
  }
}

backup().then(
  name => console.log(`已保存备份：${name}`),
  error => {
    const message = error instanceof HexvorkCloudError ? error.message
      : error.code?.startsWith('Z_') ? 'gzip 校验失败'
      : '传输或写入失败，请检查网络、挂载目录、写入权限及硬链接支持';
    console.error(`备份失败：${message}`);
    process.exitCode = 1;
  },
);
